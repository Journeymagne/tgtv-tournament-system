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
const clean = () => pool.query(`TRUNCATE accounts.users, tournaments.table_games, tournaments.games, tournaments.tournaments,
  tournaments.notification_messages, tournaments.notification_outbox, resource_budgets RESTART IDENTITY CASCADE`);
test.after(async () => { await clean(); await pool.end(); });
test.beforeEach(async () => {
  client = await pool.connect();
  await clean();
  alpha = await user("Alpha"); beta = await user("Beta"); stranger = await user("Stranger");
});
test.afterEach(() => client.release());

const check = body => tx(() => api.check({ client, body, req: { headers: {}, socket: { remoteAddress: "203.0.113.6" } } })).then(result => result.body);
const notice = async person => (await client.query(
  "SELECT payload->>'state' AS state FROM tournaments.notification_messages WHERE user_id=$1 ORDER BY created_at DESC", [person.id])).rows.map(row => row.state);
const undoable = async person => (await list(person)).undoable;

test("an unrated game is saved at once for both players and changes no rating", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const before = [await rating(alpha), await rating(beta)];
  const answer = (await send(sent())).body;
  assert.deepEqual([answer.status, answer.rated, answer.tournament, answer.red.linked, answer.blue.linked], ["saved", false, false, true, true]);
  assert.deepEqual([await notice(alpha), await notice(beta)], [["saved"], ["saved"]]);
  assert.deepEqual([await rating(alpha), await rating(beta)], before);
  assert.equal((await client.query("SELECT count(*)::int AS count FROM tournaments.games")).rows[0].count, 0);
  for (const [person, outcome, own, other] of [[alpha, "wins", 18, 8], [beta, "losses", 8, 18]]) {
    const [entry] = (await history(person, "source=table")).games;
    const stats = user => require("../../src/api/player-statistics").get({ client, user, params: { id: person.id } });
    assert.deepEqual((await stats(person)).recentGames, [{ outcome, playedAt: entry.playedAt }]);
    assert.deepEqual((await stats(null)).recentGames, []);
    assert.deepEqual((await stats(stranger)).recentGames, []);
    assert.deepEqual([entry.source, entry.venue, entry.outcome, entry.own.total, entry.other.total, entry.critOp, entry.killzone, entry.layout],
      ["table", "tts", outcome, own, other, "Unlock Archeotech", "Volkus 2026", 2]);
    const [item] = await undoable(person);
    assert.deepEqual([item.gameId, entry.gameId < 0], [entry.gameId, true]);
  }
  assert.deepEqual([(await list(alpha)).waiting, (await undoable(stranger)).length], [[], 0]);
});

test("a private note can be written for a game from the table, and only by its players", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  await send(sent());
  const [{ gameId }] = (await history(alpha)).games;
  const write = person => gamelog.actions.note({ client, user: person, params: { id: String(gameId) }, body: { note: "Good game" } });
  await write(alpha);
  assert.equal((await history(alpha)).games[0].note, "Good game");
  assert.equal((await history(beta)).games[0].note, "");
  await assert.rejects(async () => write(stranger), status(404));
});

test("a rated game becomes an ordinary game, and either player can take it back for a day", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const before = [await rating(alpha), await rating(beta)];
  await send(sent({ rated: true }));
  assert.ok((await rating(alpha)).rating_tts > 1000); assert.ok((await rating(beta)).rating_tts < 1000);
  const log = await history(alpha), [item] = await undoable(beta);
  assert.deepEqual([log.total, log.games[0].gameId, item.rated], [1, item.gameId, true]);
  await send(sent({ rated: true }));
  await assert.rejects(act("reject", stranger, item.id, item.revision), status(404));
  await assert.rejects(act("reject", beta, item.id, item.revision + 1), status(409));
  await act("reject", beta, item.id, item.revision);
  assert.equal((await history(alpha)).total, 1);
  assert.ok((await notice(alpha)).includes("removed"));
  const [last] = await undoable(alpha);
  await act("reject", alpha, last.id, last.revision);
  assert.deepEqual([await rating(alpha), await rating(beta)], before);
  await assert.rejects(act("reject", alpha, last.id, last.revision), status(404));
  await require("../helpers/rating-history").assertRatingHistorySettled(client, "undo");
});

test("a saved game older than a day stays", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const body = sent({ rated: true });
  await send(body);
  const [item] = await undoable(alpha);
  await client.query("UPDATE tournaments.table_games SET saved_at=NOW()-INTERVAL '25 hours'");
  assert.deepEqual(await undoable(alpha), []);
  await assert.rejects(act("reject", alpha, item.id, item.revision), status(409));
  await assert.rejects(send({ ...body, rated: false }), status(409));
  assert.equal((await history(alpha)).total, 1);
});

test("a rated game completes the active game of the pair, and taking it back reopens a challenge", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const { rows: [challenge] } = await client.query(
    "INSERT INTO tournaments.challenges(from_user_id, to_user_id, status) VALUES($1, $2, 'accepted') RETURNING id", [alpha.id, beta.id]);
  const open = await games.insert(client, { approvedOpsId: "approved-ops-2026", challengeId: challenge.id, playerIds: [alpha.id, beta.id], venueMode: "tts" });
  await send(sent({ rated: true }));
  const [item] = await undoable(alpha);
  assert.equal(item.gameId, open.id);
  await act("reject", alpha, item.id, item.revision);
  assert.equal((await games.findById(client, open.id)).status, "open");
});

test("a rated game leaves an unranked challenge and a challenge in person alone", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  for (const [venueMode, ratingPolicy] of [["tts", "unranked"], ["irl", "ranked"]]) {
    const open = await games.insert(client, { approvedOpsId: "approved-ops-2026", challengeId: null, playerIds: [alpha.id, beta.id], venueMode, ratingPolicy });
    const before = await rating(alpha);
    await send(sent({ rated: true }));
    assert.notDeepEqual(await rating(alpha), before);
    assert.equal((await games.findById(client, open.id)).status, "open");
    await games.cancel(client, open.id);
  }
  assert.deepEqual((await history(alpha, "rating=ranked")).games.map(game => game.rating), ["ranked", "ranked"]);
  await send(sent());
  assert.deepEqual((await history(alpha, "rating=unranked")).games.map(game => game.source), ["table"]);
});

test("an incomplete score is refused with the list of gaps, and Force send keeps the gaps empty", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const gaps = { killzone: "", critOp: "", blue: { steamId: BLUE, name: "Blue", team: "", crit: 0, tac: 0, kill: 0, primary: "", tacOp: "" } };
  await assert.rejects(send(sent(gaps)), error => error.status === 422
    && ["the Crit Op card", "the killzone", "Blue: kill team", "Blue: Crit Op points", "Blue: Primary Op", "Blue: Tac Op"].every(text => error.message.includes(text)));
  await assert.rejects(send(sent({ ...gaps, force: true, rated: true })), status(422));
  await send(sent({ ...gaps, force: true }));
  const [entry] = (await history(beta)).games;
  assert.deepEqual([entry.outcome, entry.own.total, entry.other.total, entry.killzone], ["losses", 0, 18, ""]);
});

test("sending again: the same game changes nothing, a corrected one takes its place", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const body = sent({ rated: true });
  await send(body);
  const first = await rating(alpha);
  assert.deepEqual([(await send(body)).body.updated, await rating(alpha)], [false, first]);
  assert.equal((await send({ ...body, red: { ...body.red, crit: 0 }, blue: { ...body.blue, crit: 6, tac: 6 } , force: true })).body.updated, true);
  assert.ok((await rating(alpha)).rating_tts < 1000);
  assert.equal((await history(alpha)).total, 1);
  await send({ ...body, rated: false });
  assert.equal((await rating(alpha)).rating_tts, 1000);
  assert.deepEqual([(await history(alpha)).total, (await history(alpha)).games[0].source], [1, "table"]);
  await require("../helpers/rating-history").assertRatingHistorySettled(client, "replace");
});

const claim = async (person, steamId) => tx(async () => {
  const { code } = (await api.createCode({ client, user: person })).body;
  return api.linkFromTable({ client, req: { headers: {}, socket: { remoteAddress: "203.0.113.8" } }, body: { code, steamId, name: "Steam" } });
});

for (const [color, steamId, outcome, own, other] of [["red", RED, "wins", 18, 8], ["blue", BLUE, "losses", 8, 18]]) {
  test(`an unrated game is saved when only ${color} has linked Steam`, async () => {
    await link(alpha, steamId);
    const body = sent(), answer = (await send(body)).body;
    assert.deepEqual([answer.status, answer.red.linked, answer.blue.linked], ["saved", color === "red", color === "blue"]);
    const entry = (await history(alpha)).games[0];
    assert.deepEqual([entry.outcome, entry.own.total, entry.other.total, entry.opponent.name, entry.opponent.userId],
      [outcome, own, other, color === "red" ? "Blue Steam" : "Red Steam", null]);
    assert.deepEqual([(await list(alpha)).waiting, await notice(alpha), (await send(body)).body.updated], [[], ["saved"], false]);
    await send({ ...body, red: { ...body.red, crit: 0 }, blue: { ...body.blue, crit: 6, tac: 6 }, force: true });
    assert.deepEqual([(await history(alpha)).total, (await history(alpha)).games[0].outcome === outcome], [1, false]);
    const [item] = await undoable(alpha);
    await act("reject", alpha, item.id, item.revision);
    assert.equal((await history(alpha)).total, 0);
  });
}

test("the opponent who links Steam within the week gets the unrated game and can take it back", async () => {
  await link(alpha, RED);
  await send(sent());
  await client.query("UPDATE tournaments.table_games SET saved_at=NOW()-INTERVAL '25 hours'");
  await claim(beta, BLUE);
  const [mine] = (await history(alpha)).games, [theirs] = (await history(beta)).games;
  assert.deepEqual([mine.outcome, mine.opponent.userId, mine.opponent.name, theirs.outcome, theirs.own.total, theirs.opponent.userId],
    ["wins", beta.id, "Beta", "losses", 8, alpha.id]);
  assert.deepEqual([await notice(alpha), await notice(beta)], [["saved"], ["saved"]]);
  const [item] = await undoable(beta);
  await act("reject", beta, item.id, item.revision);
  assert.deepEqual([(await history(alpha)).total, (await history(beta)).total], [0, 0]);
});

test("a late Steam link does not take over old games or games of a deleted account", async () => {
  await link(alpha, RED);
  await send(sent());
  await client.query("UPDATE tournaments.table_games SET expires_at=NOW()-INTERVAL '1 minute'");
  await claim(beta, BLUE);
  assert.equal((await history(beta)).total, 0);
  await send(sent());
  assert.equal((await history(beta)).total, 1);
  await client.query("DELETE FROM accounts.users WHERE id=$1", [beta.id]);
  await claim(stranger, BLUE);
  assert.deepEqual([(await history(stranger)).total, (await history(alpha)).total], [0, 2]);
});

test("an unrated game without any linked player waits for the first of them", async () => {
  assert.equal((await send(sent())).body.status, "waiting");
  await claim(beta, BLUE);
  assert.deepEqual([(await history(beta)).total, (await list(beta)).waiting.length], [1, 0]);
});

test("a rated game with one linked player still waits for the other", async () => {
  await link(alpha, RED);
  assert.equal((await send(sent({ rated: true }))).body.status, "waiting");
  assert.deepEqual([(await history(alpha)).total, (await list(alpha)).waiting.length], [0, 1]);
});

test("a game waits for the missing Steam link and is saved when it appears", async () => {
  const answer = (await send(sent({ rated: true }))).body;
  assert.deepEqual([answer.status, answer.red.linked, answer.blue.linked], ["waiting", false, false]);
  assert.deepEqual(await list(alpha), { linked: false, waiting: [], undoable: [] });
  await claim(alpha, RED);
  const [game] = (await list(alpha)).waiting;
  assert.deepEqual([game.own.team, game.own.total, game.other.total, game.critOp, game.killzone, game.layout, game.opponent.name],
    ["Navy Breachers", 18, 8, "Unlock Archeotech", "Volkus 2026", 2, "Blue Steam"]);
  assert.equal((await history(alpha)).total, 0);
  await claim(beta, BLUE);
  assert.deepEqual([(await list(alpha)).waiting.length, (await history(alpha)).total, (await history(beta)).total], [0, 1, 1]);
  assert.ok((await rating(alpha)).rating_tts > 1000);
});

test("a waiting game can be removed, and an expired one is never saved", async () => {
  await link(alpha, RED);
  await send(sent({ rated: true }));
  const [game] = (await list(alpha)).waiting;
  await act("reject", alpha, game.id, game.revision);
  assert.equal((await list(alpha)).waiting.length, 0);
  await send(sent({ rated: true }));
  await client.query("UPDATE tournaments.table_games SET expires_at=NOW()-INTERVAL '1 minute'");
  assert.equal((await list(alpha)).waiting.length, 0);
});

async function tournament({ factions = ["Navy Breachers", "Kommandos"], ...overrides } = {}) {
  const tournaments = require("../../src/api/tournaments");
  const root = await users.insert(client, { name: "Root " + ++serial, passwordHash: "test-only", registerNickname: "", telegramContact: "", rating: 1000, isAdmin: true });
  const created = (await tx(() => tournaments.createAdmin({ client, user: root, body: { name: "Table Cup " + serial, tacOpChoice: false,
    description: "A test tournament with enough public data to publish.", gameSystem: "Warhammer 40k Kill Team", startsAt: "2026-08-10T10:00:00.000Z",
    rulesSummary: "Approved Ops result payload. Win 3, draw 1, loss 0.", rulesLink: "https://example.com/rules.pdf", format: "swiss", swissRoundCount: 1,
    venueMode: "tts", ...overrides } }))).body.tournament;
  const params = { id: String(created.id) };
  await tx(() => tournaments.publishAdmin({ client, user: root, params, body: { status: "registration_open" } }));
  // Alpha meets Beta in the first round, the other seats only fill the field.
  const elimination = created.format === "single_elimination", ids = [];
  for (let index = 0; index < (elimination ? 8 : 4); index++) {
    const person = index === 0 ? alpha : index === (elimination ? 7 : 1) ? beta : await user(`Filler ${serial} ${index}`);
    const faction = factions[person === alpha ? 0 : 1];
    ids.push((await tx(() => tournaments.addParticipant({ client, user: root, params, body: { userId: person.id, factions: [faction] } }))).body.participant.id);
  }
  await tx(() => tournaments.closeRegistration({ client, user: root, params }));
  await tx(() => tournaments.updateSeeds({ client, user: root, params, body: { participantIds: ids } }));
  await tx(() => tournaments.generateNextRoundAdmin({ client, user: root, params, body: elimination ? {}
    : { matchups: [{ participantAId: ids[0], participantBId: ids[1] }, { participantAId: ids[2], participantBId: ids[3] }] } }));
  await tx(() => tournaments.startAdmin({ client, user: root, params }));
  const { rows: [match] } = await client.query("SELECT * FROM tournaments.tournament_match_results WHERE tournament_id=$1 AND status='active' ORDER BY id LIMIT 1", [created.id]);
  return { ...created, match, reload: async () => (await client.query("SELECT * FROM tournaments.tournament_match_results WHERE id=$1", [match.id])).rows[0] };
}

for (const requireResultConfirmation of [false, true]) {
  test(`a result goes straight to the running tournament match, confirmation required: ${requireResultConfirmation}`, async () => {
    await link(alpha, RED); await link(beta, BLUE);
    const cup = await tournament({ requireResultConfirmation });
    const found = (await check(sent())).tournament;
    assert.deepEqual([found.type, found.id, found.name, found.round, found.problem], ["tournament_match", cup.match.id, cup.name, 1, null]);
    const body = sent({ match: { type: found.type, id: found.id }, rated: true });
    const answer = (await send(body)).body;
    assert.deepEqual([answer.status, answer.tournament, answer.rated], ["saved", true, false]);
    const match = await cup.reload();
    assert.equal(match.status, "completed");
    assert.deepEqual([match.result.killzone.killzone, match.result.killzone.critOp, match.result.killzone.layout], ["Volkus 2026", "Unlock Archeotech", 2]);
    const log = await history(alpha);
    assert.deepEqual([log.total, log.games[0].source, log.games[0].own.total, log.games[0].tournament.name], [1, "tournament", 18, cup.name]);
    assert.deepEqual(await undoable(alpha), []);
    assert.equal((await send(body)).body.updated, false);
    await assert.rejects(send({ ...body, red: { ...body.red, kill: 6 } }), status(409));
    const { rows: [{ id }] } = await client.query("SELECT id FROM tournaments.table_games");
    await assert.rejects(act("reject", alpha, id, 1), status(409));
    assert.equal((await check(sent())).tournament, null);
    await assert.rejects(send(sent({ match: body.match })), status(409));
  });
}

test("a tournament match is refused for other kill teams, another pack, another venue, an incomplete score and an unlinked player", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const cup = await tournament({ factions: ["Kasrkin", "Kommandos"] });
  const match = { type: "tournament_match", id: cup.match.id };
  assert.equal((await check(sent())).tournament.problem, "teams");
  await assert.rejects(send(sent({ match })), error => error.status === 409 && /kill teams differ/.test(error.message));
  const fitting = overrides => { const body = sent(overrides); return { ...body, red: { ...body.red, team: "Kasrkin" } }; };
  assert.equal((await check(fitting())).tournament.problem, null);
  const partial = fitting({ force: true, killzone: "" });
  assert.equal((await check(partial)).tournament.problem, "score");
  await assert.rejects(send({ ...partial, match }), status(422));
  await client.query("UPDATE tournaments.tournaments SET approved_ops_id='approved-ops-2025' WHERE id=$1", [cup.id]);
  assert.equal((await check(fitting())).tournament.problem, "pack");
  await client.query("UPDATE tournaments.tournaments SET approved_ops_id='approved-ops-2026', venue_mode='irl' WHERE id=$1", [cup.id]);
  assert.equal((await check(fitting())).tournament, null);
  await client.query("DELETE FROM tournaments.steam_links WHERE user_id=$1", [beta.id]);
  await assert.rejects(send(fitting({ match })), error => error.status === 409 && /link Steam/.test(error.message));
  assert.equal((await cup.reload()).status, "active");
  await assert.rejects(send(fitting({ match: { type: "games", id: 1 } })), status(400));
});

test("of two running matches the one with the same kill teams is offered", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const cup = await tournament();
  await tournament({ factions: ["Kasrkin", "Kommandos"] });
  assert.equal((await check(sent())).tournament.id, cup.match.id);
});

test("a tied elimination match uses the tiebreakers the table knows and asks for the rest on the site", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const cup = await tournament({ format: "single_elimination", singleEliminationSize: 8 }), match = { type: "tournament_match", id: cup.match.id };
  const side = (steamId, team, crit, tac, kill, primary, tacOp) => ({ steamId, name: "", team, crit, tac, kill, primary, tacOp });
  const equal = sent({ match, red: side(RED, "Navy Breachers", 2, 2, 2, "crit", "Sabotage"), blue: side(BLUE, "Kommandos", 2, 2, 2, "tac", "Flare Signal") });
  await assert.rejects(send(equal), error => error.status === 409 && /tiebreakers/.test(error.message));
  await send({ ...equal, red: side(RED, "Navy Breachers", 4, 1, 2, "crit", "Sabotage"), blue: side(BLUE, "Kommandos", 2, 4, 2, "crit", "Flare Signal") });
  const saved = await cup.reload();
  assert.deepEqual([saved.status, saved.result.tiebreakers.decidedBy], ["completed", "primary"]);
});

test("a result waiting on the site is replaced by the one agreed at the table, whoever entered it", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const cup = await tournament({ requireResultConfirmation: true });
  const row = kill => ({ crit: 1, tac: 1, kill, primary: "crit" });
  await tx(() => require("../../src/api/tournaments").submitResult({ client, user: beta, params: { id: String(cup.id), matchId: String(cup.match.id) },
    body: { scores: { [alpha.id]: row(1), [beta.id]: row(5) } } }));
  await send(sent({ match: { type: "tournament_match", id: cup.match.id } }));
  const saved = await cup.reload();
  assert.deepEqual([saved.status, saved.result.scores[alpha.id].total], ["completed", 18]);
});

test("a result goes to the players' own game of a team tournament and counts for the team match", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const tournaments = require("../../src/api/tournaments"), teams = require("../../src/api/team-tournaments");
  const root = await users.insert(client, { name: "Team root", passwordHash: "test-only", registerNickname: "", telegramContact: "", rating: 1000, isAdmin: true });
  const { tournament: cup } = (await tx(() => tournaments.createAdmin({ client, user: root, body: { name: "Table Team Cup", tacOpChoice: false,
    description: "A test tournament with enough public data to publish.", gameSystem: "Warhammer 40k Kill Team", startsAt: "2026-08-10T10:00:00.000Z",
    rulesSummary: "Approved Ops result payload. Win 3, draw 1, loss 0.", rulesLink: "https://example.com/rules.pdf", format: "swiss", swissRoundCount: 1,
    participantMode: "team", teamSize: 3, pairingType: "shield_sword", captainPairingEnabled: false, venueMode: "tts", requireResultConfirmation: true } }))).body;
  const params = { id: String(cup.id) };
  await tx(() => tournaments.publishAdmin({ client, user: root, params, body: { status: "registration_open" } }));
  const rosters = [];
  for (const [index, leader] of [alpha, beta, await user("Third"), await user("Fourth")].entries()) {
    const { team } = (await tx(() => require("../../src/api/player-teams").create({ client, user: leader, body: { name: "Table team " + index } }))).body;
    const faction = index ? "Kommandos" : "Navy Breachers", proxy = { proxy: true, userId: null, faction: "" };
    rosters.push((await tx(() => teams.registerRoster({ client, user: root, params, body: { teamId: team.id, captainUserId: leader.id,
      members: [{ userId: leader.id, faction }, proxy, proxy] } }))).body.roster);
  }
  await tx(() => tournaments.closeRegistration({ client, user: root, params }));
  await tx(() => tournaments.generateNextRoundAdmin({ client, user: root, params, body: {
    tables: ["Volkus", "Gallowdark", "Tomb World"].map((killzone, index) => ({ killzone, deployment: index + 1 })),
    matchups: [{ rosterAId: rosters[0].id, rosterBId: rosters[1].id }, { rosterAId: rosters[2].id, rosterBId: rosters[3].id }] } }));
  const started = await tx(() => tournaments.startAdmin({ client, user: root, params }));
  const match = started.teamMatches.find(item => [item.rosterA, item.rosterB].some(roster => roster.captainUserId === alpha.id));
  assert.ok([match.rosterA, match.rosterB].some(roster => roster.captainUserId === beta.id));
  assert.equal((await check(sent())).tournament, null);
  const paired = await tx(() => teams.manualPairings({ client, user: root, params: { ...params, matchId: String(match.id) },
    body: { pairings: match.rosterA.members.map((member, index) => ({ rosterAMemberId: member.id, rosterBMemberId: match.rosterB.members[index].id,
      tableId: match.tableIds[index], mission: match.missions[index].critOp })) } }));
  const own = paired.teamMatch.games.find(item => item.game.playerIds.includes(alpha.id));
  const found = (await check(sent())).tournament;
  assert.deepEqual([found.type, found.id, found.name, found.problem], ["team_match_game", own.gameId, "Table Team Cup", null]);
  await send(sent({ match: { type: found.type, id: found.id } }));
  const saved = await games.findById(client, own.gameId);
  assert.deepEqual([saved.status, saved.result.scores[alpha.id].total, saved.result.scores[beta.id].total], ["completed", 18, 8]);
  assert.deepEqual([(await history(alpha)).total, (await history(alpha)).games[0].teamGame], [1, true]);
  assert.equal((await check(sent())).tournament, null);
});

test("choices revealed on the site before the game must match the ones on the table", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const cup = await tournament({ approvedOpsId: "approved-ops-2026", tacOpChoice: true }), match = { type: "tournament_match", id: cup.match.id };
  await assert.rejects(send(sent({ match })), error => error.status === 409 && /Reveal/.test(error.message));
  const choose = (red, blue) => client.query(`INSERT INTO tournaments.game_pre_match(game_id, choices, revealed) VALUES($1, $2, TRUE)
    ON CONFLICT (game_id) DO UPDATE SET choices = EXCLUDED.choices`, [cup.match.game_id, JSON.stringify({
    [alpha.id]: { faction: "Navy Breachers", tacOp: "Sabotage", primary: red, passed: false },
    [beta.id]: { faction: "Kommandos", tacOp: blue, primary: "kill", passed: false } })]);
  for (const [primary, tacOp] of [["tac", "Flare Signal"], ["crit", "Trophies"]]) {
    await choose(primary, tacOp);
    await assert.rejects(send(sent({ match })), error => error.status === 409 && /revealed another/.test(error.message));
    assert.equal((await cup.reload()).status, "active");
  }
  await choose("crit", "Flare Signal");
  await send(sent({ match }));
  assert.equal((await cup.reload()).status, "completed");
});

test("a one-time code links Steam, the latest code wins, and a code works once", async () => {
  const claim = (code, steamId) => tx(() => api.linkFromTable({ client, req: { headers: {}, socket: { remoteAddress: "203.0.113.7" } }, body: { code, steamId, name: "Red Steam" } }));
  const code = person => tx(() => api.createCode({ client, user: person })).then(result => result.body.code);
  await send(sent({ rated: true }));
  const first = await code(alpha);
  assert.match(first, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.deepEqual((await claim(first.toLowerCase().replace("-", " "), RED)).body, { linked: true, account: "Alpha" });
  assert.equal((await claim(first, RED)).status, 404);
  assert.equal((await list(alpha)).waiting.length, 1);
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
  await client.query("DELETE FROM accounts.users WHERE id=$1", [beta.id]);
  const [entry] = (await history(alpha)).games;
  assert.deepEqual([entry.outcome, entry.own.total, entry.opponent.userId, entry.opponent.name], ["wins", 18, null, "Blue Steam"]);
});

// The table sends the Studio name of a custom team.
async function approveTeam(name, owner = alpha) {
  const id = require("node:crypto").randomUUID(), project = JSON.stringify({ team: { name } });
  await client.query(`INSERT INTO studio.studio_projects
    (owner_id, project_id, project, revision, publication_id, published, published_at, published_revision, approved_at)
    VALUES ($1, $3, $2::jsonb, 1, $4, $2::jsonb, NOW(), 1, NOW())`, [owner.id, project, "table-" + ++serial, id]);
  return require("../../public/custom-kill-teams").encode(id, name);
}
const withTeams = (red, blue, overrides) => { const body = sent(overrides); body.red.team = red; body.blue.team = blue; return body; };

test("an ordinary game with an approved custom team is saved under its Studio name", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  const value = await approveTeam("Red Corsairs");
  assert.equal((await send(withTeams("red corsairs", "Kommandos"))).body.status, "saved");
  assert.equal((await client.query("SELECT payload->'red'->>'team' AS team FROM tournaments.table_games")).rows[0].team, value);
  const [entry] = (await history(alpha)).games;
  assert.deepEqual([entry.team, entry.opponentTeam, entry.own.total], ["Red Corsairs", "Kommandos", 18]);
  assert.equal((await history(beta)).games[0].opponentTeam, "Red Corsairs");
});

test("a custom team is refused without the seal, with a shared name and in a rated game", async () => {
  await link(alpha, RED); await link(beta, BLUE);
  await assert.rejects(send(withTeams("Unknown Team", "Kommandos")), error => error.status === 422 && /Red: kill team/.test(error.message));
  await approveTeam("Greenskin");
  await assert.rejects(send(withTeams("Greenskin", "Kommandos", { rated: true })), error => error.status === 422 && /cannot be rated/.test(error.message));
  await approveTeam("GREENSKIN", beta);
  await assert.rejects(send(withTeams("Greenskin", "Kommandos")), error => error.status === 422 && /Red: kill team/.test(error.message));
});
