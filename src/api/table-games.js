const { createHash, randomInt } = require("node:crypto");
const { HttpError, clientKey } = require("../http/io");
const { TRUST_PROXY } = require("../config");
const { spendRate } = require("../resources/quotas");
const { isDeepStrictEqual } = require("node:util");
const { publish, retract } = require("../notifications/publish");
const { acquireRatingWriteLock, withRatingWriteLock } = require("../db/rating-write-lock");
const gamesRepo = require("../db/repositories/games");
const store = require("../db/repositories/table-games");
const { listApprovedKillTeams } = require("../db/repositories/approved-kill-teams");
const { display } = require("../../public/custom-kill-teams");
const domain = require("../domain/table-games");
const { findMatches, saveMatch } = require("./table-matches");
const { requirePositiveIntId } = require("./params");

const MAX_PENDING = 20;
const PAGE = "/tournament#/games";
const noStore = (body, status = 200) => ({ status, body, headers: { "Cache-Control": "no-store" } });
const hash = value => createHash("sha256").update("kt-table-game:" + value).digest("hex");
const notificationId = id => "table_game:" + id;

async function notify(client, row, userId, state) {
  await publish(client, "tournaments", userId, { id: notificationId(row.id), type: "table_game", state, sourceId: row.id,
    revision: row.revision, createdAt: new Date().toISOString(), href: "#/games" });
}

// A rated game becomes an ordinary Companion game through the same functions
// that confirm a challenge result, so ratings have one implementation. An open
// rated TTS challenge of the pair is the game they have just played.
async function saveRated(client, row, result, redId, blueId) {
  const games = require("./games");
  const active = await gamesRepo.findActiveBetween(client, redId, blueId);
  const reuse = active && active.approvedOpsId === row.payload.approvedOpsId && active.venueMode === "tts" && active.ratingPolicy !== "unranked";
  const game = reuse ? await games.lockGame(client, active.id) : await gamesRepo.insert(client, {
    challengeId: null, approvedOpsId: row.payload.approvedOpsId, playerIds: [redId, blueId], venueMode: "tts" });
  const pending = await gamesRepo.savePendingResult(client, game.id, { submittedBy: redId,
    pendingResult: { submittedBy: redId, submittedAt: new Date().toISOString(), result } });
  return (await games.finalizeResult(client, pending, blueId)).id;
}

// Ratings and tournaments need both accounts. Any other game needs only one, and
// the side without an account is named by a key that no account has.
const MISSING_KEY = { red: -1, blue: -2 };
const canSave = (linked, needsBoth) => linked.size >= (needsBoth ? 2 : 1);
const rowNeedsBoth = row => row.rated || Boolean(row.payload.match);

// Whatever had to be agreed was agreed at the table, so nothing is confirmed here.
async function save(client, row, linked) {
  const redId = linked.get(row.red_steam_id) || null, blueId = linked.get(row.blue_steam_id) || null, tournament = Boolean(row.payload.match);
  const redKey = redId || MISSING_KEY.red, blueKey = blueId || MISSING_KEY.blue;
  let result = domain.tableResult(row.payload, redKey, blueKey), gameId = null;
  if (tournament) ({ gameId, result } = await saveMatch(client, row.payload, redId, blueId));
  else if (row.rated) gameId = await saveRated(client, row, result, redId, blueId);
  const saved = await store.finish(client, row.id, { redId, blueId, redKey, blueKey, result, gameId, tournament });
  for (const userId of [redId, blueId]) if (userId) await notify(client, saved, userId, "saved");
  return saved;
}

// Takes a saved game back. Ratings return to what they would be without it.
async function undo(client, row) {
  await retract(client, "tournaments", notificationId(row.id));
  if (!row.rated || !row.game_id) return;
  const games = require("./games"), before = await games.lockGame(client, row.game_id);
  if (before.status !== "completed") return;
  await games.reverseElo(client, before);
  if (before.challengeId) await gamesRepo.clearResult(client, before.id);
  else await gamesRepo.cancel(client, before.id);
  await require("./rating-replay").recalculateRatingsAfter(client, [before]);
}

const lockPlayers = async (client, steamIds) => {
  for (const id of [...steamIds].sort()) await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["table-game:" + id]);
};
const steamIdsOf = sent => domain.SIDES.map(color => sent.players[color].steamId);

// The approved custom teams are read only for a team that is not an official one.
async function readPayload(client, body) {
  const needed = domain.SIDES.some(color => domain.unknownTeam(body[color]?.team));
  return domain.tablePayload(body, needed ? await listApprovedKillTeams(client) : []);
}

// The table asks this before the players agree: who is linked, and whether the
// game can go straight to a tournament they are playing now.
async function check({ client, req, body }) {
  const sent = await readPayload(client, { ...body, match: null });
  await spendRate(client, "tableCheck", clientKey(req, TRUST_PROXY) || "unknown", "Too many requests. Try again later.");
  const linked = await store.linkedUsers(client, steamIdsOf(sent));
  const [red, blue] = steamIdsOf(sent).map(id => linked.get(id));
  const matches = red && blue ? await findMatches(client, sent.game, red, blue) : [];
  const fits = matches.find(match => !match.problem), complete = !domain.missing(sent.game).length;
  const shown = fits || matches[0];
  return noStore({ red: { linked: Boolean(red) }, blue: { linked: Boolean(blue) },
    tournament: shown ? { type: shown.type, id: shown.id, name: shown.tournament.name, round: shown.round,
      problem: shown.problem || (complete ? null : "score") } : null });
}

// The table has no account. It sends a rated or tournament game after both seated
// players agreed to it and any other game when one of them did. Either player can
// take the saved game back for a day.
async function receive({ client, req, body }) {
  const key = domain.tableKey(body.key), sent = await readPayload(client, body), steamIds = steamIdsOf(sent);
  await spendRate(client, "tableGame", clientKey(req, TRUST_PROXY) || "unknown", "Too many games were sent. Try again later.");
  // Ratings are locked before everything else, as in every other result handler.
  await acquireRatingWriteLock(client);
  await lockPlayers(client, steamIds);
  const keyHash = hash(key);
  let row = await store.findByKey(client, keyHash);
  const same = row && row.rated === sent.rated && row.red_steam_id === steamIds[0] && row.blue_steam_id === steamIds[1]
    && isDeepStrictEqual(row.payload, JSON.parse(JSON.stringify(sent.game)));
  const done = same && row.status === "confirmed";
  if (row?.status === "confirmed" && !done) {
    if (row.tournament) throw new HttpError(409, "The tournament already has a result of this game. Ask the organizer to correct it.");
    if (!row.undoable) throw new HttpError(409, "This game was saved more than a day ago. Reset the scoreboard to start a new one.");
    await undo(client, row);
  }
  const linked = await store.linkedUsers(client, steamIds), ready = canSave(linked, sent.rated || Boolean(sent.game.match));
  if (sent.game.match && !ready) throw new HttpError(409, "Both players must link Steam before a result can go to a tournament.");
  if (!row) {
    for (const id of steamIds) {
      if (!ready && await store.pendingCount(client, id) >= MAX_PENDING) throw new HttpError(409, "Too many games of this player wait for a linked Steam profile.");
    }
    row = await store.insert(client, keyHash, sent);
    if (!row) throw new HttpError(409, "This game is being sent already. Try again.");
  } else if (!done) row = await store.replace(client, row.id, sent);
  if (ready && !done) row = await save(client, row, linked);
  return noStore({ status: row.status === "confirmed" ? "saved" : "waiting", updated: !done, rated: row.rated, tournament: row.tournament,
    red: { linked: linked.has(steamIds[0]) }, blue: { linked: linked.has(steamIds[1]) }, page: PAGE });
}

function view(row, steamId) {
  const color = row.red_steam_id === steamId ? "red" : "blue", other = color === "red" ? "blue" : "red";
  const player = side => ({ ...domain.sideScore(row.payload[side]), team: display(row.payload[side].team) });
  return {
    id: row.id, revision: row.revision, rated: row.rated, sentAt: new Date(row.sent_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString(),
    approvedOpsId: row.payload.approvedOpsId, critOp: row.payload.critOp, killzone: row.payload.killzone, layout: row.payload.layout,
    own: player(color), other: player(other), opponent: { name: row.opponent_account || row[other + "_name"] }
  };
}
// `waiting`: rated games that need the opponent's Steam link. `undoable`: saved games
// the player can still take back, by their id in the game history.
async function list({ client, user }) {
  const link = await store.link(client, user.id);
  const waiting = link ? await store.pendingFor(client, link.steam_id) : [];
  return noStore({ linked: Boolean(link), waiting: waiting.map(row => view(row, link.steam_id)),
    undoable: (await store.undoableFor(client, user.id)).map(row => ({ id: row.id, revision: row.revision, rated: row.rated, gameId: row.game_id || -row.id })) });
}

const reject = withRatingWriteLock(async function rejectTableGame({ client, user, params, body }) {
  const id = requirePositiveIntId(params.id, 404, "Игра не найдена.");
  const link = await store.link(client, user.id);
  const row = id <= 2147483647 ? await store.lock(client, id) : null;
  const color = row && domain.SIDES.find(side => row.status === "confirmed" ? row[side + "_user_id"] === user.id : row[side + "_steam_id"] === link?.steam_id);
  if (!color || row.status === "rejected") throw new HttpError(404, "Игра не найдена.");
  if (row.tournament) throw new HttpError(409, "Результат уже в турнире. Изменить его может организатор.");
  if (row.status === "confirmed" && !row.undoable) throw new HttpError(409, "Прошло больше суток, игру уже нельзя удалить.");
  if (body.revision !== row.revision) throw new HttpError(409, "Игру изменили на столе. Обновите страницу.");
  if (row.status === "confirmed") await undo(client, row);
  await store.reject(client, row.id);
  const opponent = row[(color === "red" ? "blue" : "red") + "_user_id"];
  if (row.status === "confirmed" && opponent) await notify(client, row, opponent, "removed");
  return noStore({ status: "rejected" });
});

// The player gets a code here and types it at the table, which knows the Steam
// profile of whoever typed it. Steam itself is never contacted.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", CODE_LENGTH = 8;
const codeText = value => typeof value === "string" ? value.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
async function steamStatus({ client, user }) {
  const link = await store.link(client, user.id);
  return noStore({ link: link && { steamId: link.steam_id, name: link.steam_name, linkedAt: new Date(link.linked_at).toISOString() } });
}
async function createCode({ client, user }) {
  await spendRate(client, "steamLinkCode", user.id, "Слишком много кодов. Подождите несколько минут.");
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  const expiresAt = await store.saveCode(client, user.id, hash("steam:" + code));
  return noStore({ code: code.slice(0, 4) + "-" + code.slice(4), expiresAt: new Date(expiresAt).toISOString() });
}
async function unlink({ client, user }) {
  await store.removeLink(client, user.id);
  return noStore({ link: null });
}
// Games that waited for this profile are saved as soon as they have the accounts
// they need. Games saved without this player join their history as well.
async function saveWaiting(client, steamId, userId) {
  for (const row of await store.join(client, steamId, userId)) await notify(client, row, userId, "saved");
  const rows = await store.pendingFor(client, steamId);
  if (!rows.length) return;
  await acquireRatingWriteLock(client);
  for (const { id } of rows.reverse()) {
    const row = await store.lock(client, id), linked = await store.linkedUsers(client, [row.red_steam_id, row.blue_steam_id]);
    if (row.status === "pending" && canSave(linked, rowNeedsBoth(row))) await save(client, row, linked);
  }
}
async function linkFromTable({ client, req, body }) {
  await spendRate(client, "steamLink", clientKey(req, TRUST_PROXY) || "unknown", "Too many attempts. Try again later.");
  const steamId = domain.steamId(body.steamId), code = codeText(body.code);
  const userId = code.length === CODE_LENGTH ? await store.useCode(client, hash("steam:" + code)) : null;
  // Returned, not thrown: a thrown error would roll back the counted attempt.
  if (!userId) return noStore({ error: "This code is wrong or has expired. Get a new one in your Companion profile." }, 404);
  await store.saveLink(client, userId, steamId, domain.text(body.name, 80));
  await saveWaiting(client, steamId, userId);
  const { rows: [account] } = await client.query("SELECT name FROM accounts.users WHERE id = $1", [userId]);
  return noStore({ linked: true, account: account.name });
}

module.exports = { check, receive, list, reject, steamStatus, createCode, unlink, linkFromTable, routes: [
  { method: "POST", path: "/api/table-games", handler: receive, auth: "none", tx: true, maxBodyBytes: 8192 },
  { method: "POST", path: "/api/table-games/check", handler: check, auth: "none", tx: true, maxBodyBytes: 8192 },
  { method: "POST", path: "/api/table-games/link", handler: linkFromTable, auth: "none", tx: true, maxBodyBytes: 1024 },
  { method: "GET", path: "/api/table-games/steam", handler: steamStatus, auth: "user" },
  { method: "POST", path: "/api/table-games/steam", handler: createCode, auth: "user", tx: true, maxBodyBytes: 1024 },
  { method: "DELETE", path: "/api/table-games/steam", handler: unlink, auth: "user", tx: true, maxBodyBytes: 1024 },
  { method: "GET", path: "/api/table-games", handler: list, auth: "user" },
  { method: "POST", path: "/api/table-games/:id/reject", handler: reject, auth: "user", tx: true, maxBodyBytes: 1024 }
] };
