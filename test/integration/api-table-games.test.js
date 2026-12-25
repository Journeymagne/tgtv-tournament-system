const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { migrate } = require("../../src/db/migrate");
const users = require("../../src/db/repositories/users");
const games = require("../../src/db/repositories/games");
const api = require("../../src/api/table-games");
const gamelog = require("../../src/api/gamelog");

const RED = "76561198000000001", BLUE = "76561198000000002";
let pool, client, alpha, beta, stranger, serial = 0;
const user = name => users.insert(client, { name, passwordHash: "test-only", registerNickname: "", telegramContact: "", rating: 1000, isAdmin: false });
const link = (person, steamId) => client.query("INSERT INTO tournaments.steam_links(user_id, steam_id) VALUES($1, $2)", [person.id, steamId]);
const rating = async person => (await client.query("SELECT rating, rating_tts FROM accounts.users WHERE id=$1", [person.id])).rows[0];
const notices = async person => (await client.query(
  "SELECT count(*)::int AS count FROM tournaments.notification_outbox WHERE user_id=$1", [person.id])).rows[0].count;
async function tx(fn) {
  await client.query("BEGIN");
  try { const value = await fn(); await client.query("COMMIT"); return value; }
  catch (error) { await client.query("ROLLBACK"); throw error; }
}
const key = () => "test-table-game-key-0000-" + ++serial;
const sent = (overrides = {}) => ({ key: key(), approvedOpsId: "approved-ops-2026", critOp: "8. Archeotech", killzone: "Volkus 2026", layout: 2,
  red: { steamId: RED, name: "Red Steam", team: "Imperial Navy Breachers", crit: 6, tac: 4, kill: 5, primary: "crit", tacOp: "Sabotage" },
  blue: { steamId: BLUE, name: "Blue Steam", team: "Kommandos", crit: 1, tac: 2, kill: 3, primary: "kill", tacOp: "Flare Signal" }, ...overrides });
const send = (body, address = "203.0.113.5") => tx(() => api.receive({ client, body, req: { headers: {}, socket: { remoteAddress: address } } }));
const list = async person => (await api.list({ client, user: person })).body;
const act = (name, person, id, revision) => tx(() => api[name]({ client, user: person, params: { id: String(id) }, body: { revision } }));
const status = code => error => error.status === code;
const history = (person, query = "") => {
  const req = { headers: { cookie: "sid=table-" + person.id, host: "localhost:3000" }, socket: {} };
  return gamelog.list({ client, user: person, req, params: {}, query: new URLSearchParams(query) }).then(result => result.body);
};

test.before(async () => {
  pool = new Pool(require("../helpers/schema").poolOptions);
  await require("../helpers/schema").resetSchemas(pool); await migrate(pool);
});
test.after(() => pool.end());
test.beforeEach(async () => {
  client = await pool.connect();
  await client.query("TRUNCATE accounts.users, tournaments.table_games, resource_budgets RESTART IDENTITY CASCADE");
  alpha = await user("Alpha"); beta = await user("Beta"); stranger = await user("Stranger");
});
test.afterEach(() => client.release());

test("an unrated game waits for both players, then joins their history and changes no rating", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const answer = (await send(sent())).body;
  assert.deepEqual([answer.rated, answer.red.linked, answer.blue.linked, answer.blue.confirmed], [false, true, true, false]);
  assert.ok(await notices(alpha) > 0); assert.ok(await notices(beta) > 0);
  const [game] = (await list(alpha)).games;
  assert.deepEqual([game.own.team, game.own.total, game.other.total, game.critOp, game.killzone, game.layout, game.opponent.name],
    ["Navy Breachers", 18, 8, "Unlock Archeotech", "Volkus 2026", 2, "Beta"]);
  assert.equal((await list(stranger)).games.length, 0);
  await assert.rejects(act("confirm", stranger, game.id, 1), status(404));
  assert.equal((await act("confirm", alpha, game.id, 1)).body.status, "pending");
  assert.equal((await history(alpha)).total, 0);
  const before = [await rating(alpha), await rating(beta)];
  assert.deepEqual((await act("confirm", beta, game.id, 1)).body, { status: "confirmed", rated: false, gameId: null });
  assert.deepEqual([await rating(alpha), await rating(beta)], before);
  assert.equal((await client.query("SELECT count(*)::int AS count FROM tournaments.games")).rows[0].count, 0);
  for (const [person, outcome, own, other] of [[alpha, "wins", 18, 8], [beta, "losses", 8, 18]]) {
    const [entry] = (await history(person, "source=table")).games;
    assert.deepEqual([entry.source, entry.venue, entry.outcome, entry.own.total, entry.other.total], ["table", "tts", outcome, own, other]);
    assert.ok(entry.gameId < 0);
  }
  assert.equal((await list(alpha)).games.length, 0);
});

test("a private note can be written for a game from the table, and only by its players", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  await send(sent());
  const [{ id }] = (await list(alpha)).games;
  await act("confirm", alpha, id, 1); await act("confirm", beta, id, 1);
  const write = person => gamelog.actions.note({ client, user: person, params: { id: String(-id) }, body: { note: "Good game" } });
  await write(alpha);
  assert.equal((await history(alpha)).games[0].note, "Good game");
  assert.equal((await history(beta)).games[0].note, "");
  await assert.rejects(async () => write(stranger), status(404));
});

test("a rated game becomes an ordinary game and moves both ratings once", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  await send(sent({ rated: true }));
  const [{ id }] = (await list(beta)).games;
  await act("confirm", beta, id, 1);
  const { gameId } = (await act("confirm", alpha, id, 1)).body;
  assert.ok(gameId > 0);
  assert.ok((await rating(alpha)).rating_tts > 1000); assert.ok((await rating(beta)).rating_tts < 1000);
  const log = await history(alpha);
  assert.equal(log.total, 1); assert.equal(log.games[0].gameId, gameId);
  await assert.rejects(act("confirm", alpha, id, 1), status(409));
});

test("a rated game completes the open game of the pair and refuses one that waits for confirmation", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const open = await games.insert(client, { approvedOpsId: "approved-ops-2026", challengeId: null, playerIds: [alpha.id, beta.id], venueMode: "tts" });
  await send(sent({ rated: true }));
  let [{ id }] = (await list(alpha)).games;
  await act("confirm", alpha, id, 1);
  assert.equal((await act("confirm", beta, id, 1)).body.gameId, open.id);
  const busy = await games.insert(client, { approvedOpsId: "approved-ops-2026", challengeId: null, playerIds: [alpha.id, beta.id], venueMode: "tts" });
  await client.query("UPDATE tournaments.games SET status='pending_confirmation' WHERE id=$1", [busy.id]);
  await send(sent({ rated: true }));
  [{ id }] = (await list(alpha)).games;
  await act("confirm", alpha, id, 1);
  await assert.rejects(act("confirm", beta, id, 1), status(409));
  assert.equal((await list(beta)).games[0].confirmed, false);
});

test("an incomplete score is refused with the list of gaps, and Force send keeps the gaps empty", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const gaps = { killzone: "", critOp: "", blue: { steamId: BLUE, name: "Blue", team: "", crit: 0, tac: 0, kill: 0, primary: "", tacOp: "" } };
  await assert.rejects(send(sent(gaps)), error => error.status === 422
    && ["the Crit Op card", "the killzone", "Blue: kill team", "Blue: Crit Op points", "Blue: Primary Op", "Blue: Tac Op"].every(text => error.message.includes(text)));
  await assert.rejects(send(sent({ ...gaps, force: true, rated: true })), status(422));
  await send(sent({ ...gaps, force: true }));
  const [game] = (await list(beta)).games;
  assert.deepEqual([game.own.total, game.own.team, game.own.primary, game.killzone, game.critOp], [0, "", "", "", ""]);
  await act("confirm", alpha, game.id, 1); await act("confirm", beta, game.id, 1);
  const [entry] = (await history(beta)).games;
  assert.deepEqual([entry.outcome, entry.own.total, entry.other.total, entry.killzone], ["losses", 0, 18, ""]);
});

test("sending again: the same score changes nothing, a new score asks both players again", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const body = sent();
  await send(body);
  const [{ id }] = (await list(alpha)).games;
  await act("confirm", alpha, id, 1);
  assert.equal((await send(body)).body.updated, false);
  assert.equal((await list(alpha)).games[0].confirmed, true);
  assert.equal((await send({ ...body, red: { ...body.red, kill: 6 } })).body.updated, true);
  const [game] = (await list(alpha)).games;
  assert.deepEqual([game.id, game.revision, game.confirmed, game.own.kill], [id, 2, false, 6]);
  await assert.rejects(act("confirm", beta, id, 1), status(409));
  await act("confirm", alpha, id, 2); await act("confirm", beta, id, 2);
  await assert.rejects(send(body), status(409));
  assert.equal((await history(alpha)).total, 1);
});

test("a rejected game disappears for both players, and an expired one cannot be confirmed", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  await send(sent());
  let [{ id }] = (await list(alpha)).games;
  await act("reject", beta, id, 1);
  assert.deepEqual([(await list(alpha)).games.length, (await list(beta)).games.length], [0, 0]);
  await assert.rejects(act("confirm", alpha, id, 1), status(409));
  await send(sent());
  [{ id }] = (await list(alpha)).games;
  await client.query("UPDATE tournaments.table_games SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1", [id]);
  assert.equal((await list(alpha)).games.length, 0);
  await assert.rejects(act("confirm", alpha, id, 1), status(409));
});

test("a game sent before Steam is linked appears after linking", async () => {
  const answer = (await send(sent())).body;
  assert.deepEqual([answer.red.linked, answer.blue.linked], [false, false]);
  assert.deepEqual(await list(alpha), { linked: false, games: [] });
  await link(alpha, RED);
  assert.equal((await list(alpha)).games.length, 1);
});

test("a one-time code links Steam, the latest code wins, and a code works once", async () => {
  const claim = (code, steamId) => tx(() => api.linkFromTable({ client, req: { headers: {}, socket: { remoteAddress: "203.0.113.7" } }, body: { code, steamId, name: "Red Steam" } }));
  const code = person => tx(() => api.createCode({ client, user: person })).then(result => result.body.code);
  await send(sent());
  const first = await code(alpha);
  assert.match(first, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.deepEqual((await claim(first.toLowerCase().replace("-", " "), RED)).body, { linked: true, account: "Alpha" });
  assert.equal((await claim(first, RED)).status, 404);
  assert.equal((await list(alpha)).games.length, 1); assert.ok(await notices(alpha) > 0);
  await claim(await code(beta), RED);
  assert.equal((await api.steamStatus({ client, user: alpha })).body.link, null);
  assert.equal((await api.steamStatus({ client, user: beta })).body.link.steamId, RED);
  const late = await code(alpha);
  await client.query("UPDATE tournaments.steam_link_codes SET expires_at=NOW()-INTERVAL '1 second'");
  assert.equal((await claim(late, BLUE)).status, 404);
  await tx(() => api.unlink({ client, user: beta }));
  assert.equal((await api.steamStatus({ client, user: beta })).body.link, null);
});

test("the open endpoint refuses malformed and excessive requests", async () => {
  const good = sent();
  for (const body of [{ ...good, key: "short" }, { ...good, blue: { ...good.blue, steamId: RED } }, { ...good, red: { ...good.red, steamId: "1" } },
    { ...good, red: { ...good.red, crit: 7 } }, { ...good, red: null }, { ...good, approvedOpsId: "approved-ops-2024" }]) {
    await assert.rejects(send(body), status(400));
  }
  for (let i = 0; i < 20; i++) await send(sent(), "203.0.113." + i);
  await assert.rejects(send(sent(), "203.0.113.99"), status(409));
});

test("the history of a player survives the deletion of the opponent's account", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  await send(sent());
  const [{ id }] = (await list(alpha)).games;
  await act("confirm", alpha, id, 1); await act("confirm", beta, id, 1);
  await client.query("DELETE FROM accounts.users WHERE id=$1", [beta.id]);
  const [entry] = (await history(alpha)).games;
  assert.deepEqual([entry.outcome, entry.own.total, entry.opponent.userId, entry.opponent.name], ["wins", 18, null, "Blue Steam"]);
});
