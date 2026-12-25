const { createHash, randomInt } = require("node:crypto");
const { HttpError, clientKey } = require("../http/io");
const { TRUST_PROXY } = require("../config");
const { spendRate } = require("../resources/quotas");
const { publish, retract } = require("../notifications/publish");
const { withRatingWriteLock } = require("../db/rating-write-lock");
const gamesRepo = require("../db/repositories/games");
const store = require("../db/repositories/table-games");
const domain = require("../domain/table-games");
const { requirePositiveIntId } = require("./params");

const MAX_PENDING = 20;
const PAGE = "/tournament#/games";
const noStore = (body, status = 200) => ({ status, body, headers: { "Cache-Control": "no-store" } });
const hash = value => createHash("sha256").update("kt-table-game:" + value).digest("hex");
const notificationId = id => "table_game:" + id;

async function notify(client, row, userIds) {
  for (const userId of userIds) {
    await publish(client, "tournaments", userId, { id: notificationId(row.id), type: "table_game", sourceId: row.id,
      revision: row.revision, createdAt: new Date(row.sent_at).toISOString(), href: "#/games" });
  }
}

// The table has no account. Whatever it sends waits for the two players.
async function receive({ client, req, body }) {
  const sent = domain.tablePayload(body);
  await spendRate(client, "tableGame", clientKey(req, TRUST_PROXY) || "unknown", "Too many games were sent. Try again later.");
  const steamIds = domain.SIDES.map(color => sent.players[color].steamId);
  // One lock per player, always in the same order, keeps the limit exact.
  for (const id of [...steamIds].sort()) await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["table-game:" + id]);
  const keyHash = hash(sent.key);
  let row = await store.findByKey(client, keyHash), changed = null;
  if (row?.status === "confirmed") throw new HttpError(409, "Both players have already confirmed this game. Reset the scoreboard to start a new one.");
  if (!row) {
    for (const id of steamIds) {
      if (await store.pendingCount(client, id) >= MAX_PENDING) throw new HttpError(409, "Too many games of this player wait for confirmation in Companion.");
    }
    changed = await store.insert(client, keyHash, sent);
    if (!changed) throw new HttpError(409, "This game is being sent already. Try again.");
  } else changed = await store.replace(client, row.id, sent);
  row = changed || row;
  const linked = await store.linkedUsers(client, steamIds);
  if (changed) {
    await retract(client, "tournaments", notificationId(row.id));
    await notify(client, row, linked.values());
  }
  const player = color => ({ linked: linked.has(row[color + "_steam_id"]), confirmed: row[color + "_confirmed_by"] !== null });
  return noStore({ status: "pending", updated: Boolean(changed), rated: row.rated, red: player("red"), blue: player("blue"), page: PAGE });
}

function view(row, steamId) {
  const color = row.red_steam_id === steamId ? "red" : "blue", other = color === "red" ? "blue" : "red";
  const player = side => ({ ...domain.sideScore(row.payload[side]), team: row.payload[side].team });
  return {
    id: row.id, revision: row.revision, rated: row.rated, sentAt: new Date(row.sent_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString(),
    approvedOpsId: row.payload.approvedOpsId, critOp: row.payload.critOp, killzone: row.payload.killzone, layout: row.payload.layout,
    own: player(color), other: player(other), opponent: { name: row.opponent_account || row[other + "_name"], linked: Boolean(row.opponent_account) },
    confirmed: row[color + "_confirmed_by"] !== null, opponentConfirmed: row[other + "_confirmed_by"] !== null
  };
}
async function list({ client, user }) {
  const link = await store.link(client, user.id);
  const rows = link ? await store.pendingFor(client, link.steam_id) : [];
  return noStore({ linked: Boolean(link), games: rows.map(row => view(row, link.steam_id)) });
}

async function ownGame({ client, user, params, body }) {
  const id = requirePositiveIntId(params.id, 404, "Игра не найдена.");
  const link = await store.link(client, user.id);
  const row = link && id <= 2147483647 ? await store.lock(client, id) : null;
  const color = row && domain.SIDES.find(side => row[side + "_steam_id"] === link.steam_id);
  if (!color) throw new HttpError(404, "Игра не найдена.");
  if (row.status !== "pending" || new Date(row.expires_at).getTime() <= Date.now()) throw new HttpError(409, "Эта игра больше не ждёт подтверждения. Обновите страницу.");
  if (body.revision !== row.revision) throw new HttpError(409, "Счёт изменили на столе. Обновите страницу и проверьте его ещё раз.");
  return { row, color };
}

// A rated game becomes an ordinary Companion game through the same functions
// that confirm a challenge result, so ratings have one implementation.
async function saveRated(client, row, result) {
  const games = require("./games");
  const active = await gamesRepo.findActiveBetween(client, row.red_confirmed_by, row.blue_confirmed_by);
  if (active && active.status !== "open") throw new HttpError(409, "У вас уже есть игра с этим соперником, которая ждёт подтверждения. Сначала завершите её.");
  const reuse = active && active.approvedOpsId === row.payload.approvedOpsId;
  const game = reuse ? await games.lockGame(client, active.id) : await gamesRepo.insert(client, {
    challengeId: null, approvedOpsId: row.payload.approvedOpsId, playerIds: [row.red_confirmed_by, row.blue_confirmed_by], venueMode: "tts" });
  const pending = await gamesRepo.savePendingResult(client, game.id, { submittedBy: row.red_confirmed_by,
    pendingResult: { submittedBy: row.red_confirmed_by, submittedAt: new Date().toISOString(), result } });
  return (await games.finalizeResult(client, pending, row.blue_confirmed_by)).id;
}

const confirm = withRatingWriteLock(async function confirmTableGame(ctx) {
  const { row, color } = await ownGame(ctx);
  const saved = await store.confirmSide(ctx.client, row.id, color, ctx.user.id);
  if (saved.red_confirmed_by === null || saved.blue_confirmed_by === null) return noStore({ status: "pending" });
  const redKey = saved.red_confirmed_by, blueKey = saved.blue_confirmed_by;
  const result = domain.tableResult(saved.payload, redKey, blueKey);
  const gameId = saved.rated ? await saveRated(ctx.client, saved, result) : null;
  await store.finish(ctx.client, row.id, { redKey, blueKey, result, gameId });
  await retract(ctx.client, "tournaments", notificationId(row.id));
  return noStore({ status: "confirmed", rated: saved.rated, gameId });
});

async function reject(ctx) {
  const { row } = await ownGame(ctx);
  await store.reject(ctx.client, row.id);
  await retract(ctx.client, "tournaments", notificationId(row.id));
  return noStore({ status: "rejected" });
}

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
async function linkFromTable({ client, req, body }) {
  await spendRate(client, "steamLink", clientKey(req, TRUST_PROXY) || "unknown", "Too many attempts. Try again later.");
  const steamId = domain.steamId(body.steamId), code = codeText(body.code);
  const userId = code.length === CODE_LENGTH ? await store.useCode(client, hash("steam:" + code)) : null;
  // Returned, not thrown: a thrown error would roll back the counted attempt.
  if (!userId) return noStore({ error: "This code is wrong or has expired. Get a new one in your Companion profile." }, 404);
  await store.saveLink(client, userId, steamId, domain.text(body.name, 80));
  for (const row of await store.pendingFor(client, steamId)) await notify(client, row, [userId]);
  const { rows: [account] } = await client.query("SELECT name FROM accounts.users WHERE id = $1", [userId]);
  return noStore({ linked: true, account: account.name });
}

module.exports = { receive, list, confirm, reject, notify, steamStatus, createCode, unlink, linkFromTable, routes: [
  { method: "POST", path: "/api/table-games", handler: receive, auth: "none", tx: true, maxBodyBytes: 8192 },
  { method: "POST", path: "/api/table-games/link", handler: linkFromTable, auth: "none", tx: true, maxBodyBytes: 1024 },
  { method: "GET", path: "/api/table-games/steam", handler: steamStatus, auth: "user" },
  { method: "POST", path: "/api/table-games/steam", handler: createCode, auth: "user", tx: true, maxBodyBytes: 1024 },
  { method: "DELETE", path: "/api/table-games/steam", handler: unlink, auth: "user", tx: true, maxBodyBytes: 1024 },
  { method: "GET", path: "/api/table-games", handler: list, auth: "user" },
  { method: "POST", path: "/api/table-games/:id/confirm", handler: confirm, auth: "user", tx: true, maxBodyBytes: 1024 },
  { method: "POST", path: "/api/table-games/:id/reject", handler: reject, auth: "user", tx: true, maxBodyBytes: 1024 }
] };
