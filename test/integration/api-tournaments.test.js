const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");

const { assertRatingHistorySettled } = require("../helpers/rating-history");
const { TEST_DATABASE_URL } = require("../helpers/db");
const { migrate } = require("../../src/db/migrate");
const authApi = require("../../src/api/auth");
const tournamentsApi = transactionalApi(require("../../src/api/tournaments"));
const gamesApi = transactionalApi(require("../../src/api/games"));
const usersApi = require("../../src/api/users");
const playerTeamsApi = require("../../src/api/player-teams");
const teamTournamentsApi = require("../../src/api/team-tournaments");
const usersRepo = require("../../src/db/repositories/users");
const gamesRepo = require("../../src/db/repositories/games");
const { DEFAULT_APPROVED_OPS, approvedOpsPacks } = require("../../public/game-data");
const CRIT_OPS = approvedOpsPacks[DEFAULT_APPROVED_OPS].critOpOptions;

// Direct handler calls must have the same atomic boundary as production routes.
// In particular, deferred result guards run after both game and match writes.
function transactionalApi(api) {
  return Object.fromEntries(Object.entries(api).map(([key, fn]) => [key, typeof fn !== 'function' ? fn : async (...args) => {
    const client = args[0]?.client;
    if (!client) return fn(...args);
    return inTransaction(client, () => fn(...args));
  }]));
}

async function inTransaction(client, action) {
  await client.query('BEGIN');
  try {
    const result = await action();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

let pool;
let client;
let root;

test.before(async () => {
  pool = new Pool(require("../helpers/schema").poolOptions);
  await require("../helpers/schema").resetSchemas(pool);
  await migrate(pool);
});

test.after(async () => {
  await pool.end();
});

test.beforeEach(async () => {
  await pool.query(`
    TRUNCATE tournament_audit_events, tournament_matches, tournament_rounds,
      tournament_participants, tournaments, sessions, feedback, games, challenges, users
    RESTART IDENTITY CASCADE
  `);
  client = await pool.connect();
  root = await createUser("Root", { isAdmin: true });
});

test.afterEach(async (t) => {
  try {
    if (t.passed !== false) await assertRatingHistorySettled(client, t.name);
  } finally { client.release(); }
});

async function createUser(name, overrides = {}) {
  return usersRepo.insert(client, {
    name,
    passwordHash: "s:h",
    registerNickname: "",
    telegramContact: `@${name.toLowerCase()}`,
    rating: 1000,
    isAdmin: false,
    ...overrides
  });
}

function tournamentBody(overrides = {}) {
  return {
    name: "August Cup",
    tacOpChoice: false,
    description: "A test tournament with enough public data to publish.",
    gameSystem: "Warhammer 40k Kill Team",
    startsAt: "2026-08-10T10:00:00.000Z",
    rulesSummary: "Approved Ops result payload. Win 3, draw 1, loss 0.",
    rulesLink: "https://example.com/tournament-rules.pdf",
    format: "single_elimination",
    singleEliminationSize: 8,
    ...overrides
  };
}

async function createPublishedTournament(overrides = {}) {
  const created = await tournamentsApi.createAdmin({
    client,
    user: root,
    body: tournamentBody(overrides)
  });
  const tournament = created.body.tournament;
  await tournamentsApi.publishAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { status: "registration_open" }
  });
  return tournament;
}

async function addUserParticipant(tournament, user) {
  const result = await tournamentsApi.addParticipant({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { userId: user.id }
  });
  return result.body.participant;
}

async function addUnregisteredParticipant(tournament, displayName) {
  const result = await tournamentsApi.addParticipant({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { displayName }
  });
  return result.body.participant;
}

async function reviewSoloCup(count = 4, overrides = {}, factions = []) {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 3, ...overrides });
  for (let index = 0; index < count; index++) {
    const player = await createUser(`Review ${tournament.id} ${index}`);
    await tournamentsApi.addParticipant({ client, user: root, params: { id: String(tournament.id) },
      body: { userId: player.id, ...(factions.length ? { factions } : {}) } });
  }
  return { tournament, started: await closeAndStart(tournament), params: { id: String(tournament.id) } };
}

test("Swap settings persist at creation and can be edited in progress by the organizer and administrator", async () => {
  const { tournament, started, params } = await reviewSoloCup(4, { swapLimit: 5, swapRequiredLosses: 0 });
  assert.equal(started.tournament.swapLimit, 5);
  assert.equal(started.tournament.swapRequiredLosses, 0);
  const owner = await createUser("Swap organizer");
  const outsider = await createUser("Swap spectator");
  await client.query("UPDATE tournaments SET owner_user_id=$2 WHERE id=$1", [tournament.id, owner.id]);
  const change = (user, body) => tournamentsApi.updateAdmin({ client, params, user, body });
  await assert.rejects(change(outsider, { swapLimit: 3 }), { status: 403 });
  await change(owner, { swapLimit: 3, swapRequiredLosses: 2 });
  const detail = await tournamentsApi.getPublic({ client, user: outsider, params: { slug: tournament.slug } });
  assert.equal(detail.tournament.swapLimit, 3);
  assert.equal(detail.tournament.swapRequiredLosses, 2);
  const disabled = await change(root, { swapLimit: 0 });
  assert.equal(disabled.tournament.swapLimit, 0);
  assert.equal(disabled.tournament.swapRequiredLosses, 2);
});

test("the organizer level changes the number of Swiss rounds while a tournament is running", async () => {
  const { tournament, started, params } = await reviewSoloCup(4, { swissRoundCount: 3 });
  const [owner, judge, outsider] = [await createUser("Rounds organizer"), await createUser("Rounds judge"), await createUser("Rounds spectator")];
  await client.query("UPDATE tournaments SET owner_user_id=$2 WHERE id=$1", [tournament.id, owner.id]);
  const assignedJudge = { ...judge, managedTournamentIds: [tournament.id], organizedTournamentIds: [] };
  const change = (user, body) => tournamentsApi.updateAdmin({ client, params, user, body });
  const count = async () => (await client.query("SELECT swiss_round_count AS n FROM tournaments WHERE id=$1", [tournament.id])).rows[0].n;

  await assert.rejects(change(outsider, { swissRoundCount: 2 }), { status: 403 });
  await assert.rejects(change(assignedJudge, { swissRoundCount: 2 }), { status: 403 });
  assert.equal(await count(), 3);
  // A judge's settings form may repeat the current value next to an allowed edit.
  await change(assignedJudge, { swissRoundCount: 3, swapLimit: 1 });
  await assert.rejects(change(owner, { swissRoundCount: 0 }), { status: 400 });
  await assert.rejects(change(owner, { format: "single_elimination" }), { status: 409 });

  assert.equal((await change(owner, { swissRoundCount: 4 })).tournament.swissRoundCount, 4);
  assert.equal((await change(root, { swissRoundCount: 5 })).tournament.swissRoundCount, 5);
  assert.equal((await change({ ...root, isAdmin: false, isSuperAdmin: true }, { swissRoundCount: 3 })).tournament.swissRoundCount, 3);

  const finish = async round => {
    for (const match of round.matches) await tournamentsApi.saveMatchResultAdmin({ client, user: root,
      params: { ...params, matchId: String(match.id) }, body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
  };
  await finish(started.rounds[0]);
  const second = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  await assert.rejects(change(owner, { swissRoundCount: 1 }), { status: 409 });
  // The rolled-back second round is kept as a draft, so it still counts.
  await tournamentsApi.rollbackLatestRoundAdmin({ client, user: root, params });
  await assert.rejects(change(owner, { swissRoundCount: 1 }), { status: 409 });
  const restored = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  assert.equal(restored.rounds.length, second.rounds.length);
  await finish(restored.rounds[1]);

  await assert.rejects(tournamentsApi.publishFinalStandingsAdmin({ client, user: owner, params, body: {} }), { status: 409 });
  await change(owner, { swissRoundCount: 2 });
  const { participants } = await tournamentsApi.getAdmin({ client, user: root, params });
  await assert.rejects(tournamentsApi.generateNextRoundAdmin({ client, user: root, params }), { status: 409 });
  const published = await tournamentsApi.publishFinalStandingsAdmin({ client, user: owner, params,
    body: { participantIds: participants.map(entry => entry.id) } });
  assert.equal(published.tournament.status, "completed");
  await assert.rejects(change(owner, { swissRoundCount: 3 }), { status: 409 });
});

test("a running team tournament accepts a new round count and a running bracket does not", async () => {
  const team = await reviewTeamCup();
  const changed = await tournamentsApi.updateAdmin({ client, user: root, params: team.params, body: { swissRoundCount: 1 } });
  assert.equal(changed.tournament.swissRoundCount, 1);
  const bracket = await reviewSoloCup(8, { format: "single_elimination", swissRoundCount: undefined, singleEliminationSize: 8 });
  await assert.rejects(tournamentsApi.updateAdmin({ client, user: root, params: bracket.params, body: { swissRoundCount: 4 } }), { status: 409 });
});

test("Approved Ops 2026 conceals both choices through concurrent confirmations and binds the revealed choices to the score", async () => {
  const preMatch = require("../../src/api/pre-match");
  const { started } = await reviewSoloCup(4, { tacOpChoice: true });
  const match = started.rounds[0].matches[0];
  const alpha = await usersRepo.findById(client, match.participantA.userId);
  const bravo = await usersRepo.findById(client, match.participantB.userId);
  const params = { id: String(match.gameId) };
  const change = async (user, body) => {
    const connection = await pool.connect();
    try {
      return await inTransaction(connection, () => preMatch.change({ client: connection, user, params, body }));
    } finally {
      connection.release();
    }
  };
  const submit = () => gamesApi.submitResult({ client, user: alpha, params,
    body: { scores: scores(alpha.id, bravo.id) } });
  const alphaChoice = { action: "confirm", faction: "Nobz Mob", tacOp: "Ritual", primary: "kill", passOpponent: true };
  const bravoChoice = { action: "confirm", faction: "Blades of Khaine", tacOp: "Scout Ahead", primary: "tac", aspectArchetype: "Recon" };
  assert.equal((await preMatch.get({ client, user: alpha, params })).body.phase, "choosing");
  await assert.rejects(submit(), { status: 409 });
  await assert.rejects(change(alpha, { ...alphaChoice, tacOp: "Scout Ahead" }), { status: 400 });
  await assert.rejects(change(bravo, { ...bravoChoice, aspectArchetype: "Security" }), { status: 400 });
  await assert.rejects(change(alpha, { action: "reveal" }), { status: 409 });
  const outsider = await usersRepo.insert(client, { name: "Other", passwordHash: "s:h", rating: 1000 });
  await assert.rejects(change(outsider, { action: "pass" }), { status: 403 });
  const hidden = await Promise.all([change(alpha, alphaChoice), change(bravo, bravoChoice)]);
  for (const response of hidden) assert.deepEqual(response.body.choices, {});
  const sealed = (await preMatch.get({ client, user: bravo, params })).body;
  assert.equal(sealed.phase, "ready");
  assert.deepEqual(sealed.ready, [alpha.id, bravo.id]);
  assert.deepEqual(sealed.choices, {});
  assert.equal(JSON.stringify((await gamesApi.getOne({ client, user: bravo, params })).game).includes("Ritual"), false);
  await assert.rejects(change(alpha, { action: "pass" }), { status: 409 });
  await assert.rejects(submit(), { status: 409 });
  const opened = await Promise.all([change(alpha, { action: "reveal" }), change(bravo, { action: "reveal" })]);
  for (const response of opened) {
    assert.equal(response.body.choices[alpha.id].tacOp, "Ritual");
    assert.equal(response.body.choices[bravo.id].tacOp, "Scout Ahead");
  }
  const saved = (await submit()).game.result;
  assert.equal(saved.scores[alpha.id].primary, "kill");
  assert.equal(saved.scores[alpha.id].primaryBonus, 3);
  assert.equal(saved.scores[bravo.id].faction, "Blades of Khaine");
  assert.deepEqual((await preMatch.get({ client, user: bravo, params })).body.choices, opened[0].body.choices);
});

test("an already confirmed player can pass for a missing opponent; manual scoring remains available for that side", async () => {
  const preMatch = require("../../src/api/pre-match");
  const { started } = await reviewSoloCup(4, { tacOpChoice: true });
  const match = started.rounds[0].matches[0];
  const alpha = await usersRepo.findById(client, match.participantA.userId);
  const bravo = await usersRepo.findById(client, match.participantB.userId);
  const params = { id: String(match.gameId) };
  const change = body => inTransaction(client, () => preMatch.change({ client, user: alpha, params, body }));
  await change({ action: "confirm", faction: "Kasrkin", tacOp: "Ritual", primary: "tac" });
  await change({ action: "pass-opponent" });
  const revealed = (await change({ action: "reveal" })).body;
  assert.equal(revealed.choices[alpha.id].passed, false);
  assert.equal(revealed.choices[bravo.id].passed, true);
  const submitted = scores(alpha.id, bravo.id);
  submitted[bravo.id].tacOp = "Sabotage";
  submitted[bravo.id].primary = "kill";
  const result = await gamesApi.submitResult({ client, user: alpha, params, body: { scores: submitted } });
  assert.equal(result.game.result.scores[bravo.id].tacOp, "Sabotage");
  assert.equal(result.game.result.scores[bravo.id].primary, "kill");
});

test("tournament pre-match checks registered factions and guards both match result routes until reveal", async () => {
  const preMatch = require("../../src/api/pre-match");
  const { tournament, started } = await reviewSoloCup(6, { tacOpChoice: true, factionCount: 2 }, ["Kasrkin", "Legionaries"]);
  const match = started.rounds[0].matches[0];
  const a = await usersRepo.findById(client, match.participantA.userId);
  const b = await usersRepo.findById(client, match.participantB.userId);
  const params = { id: tournament.id, matchId: match.id };
  const toggle = tacOpChoice => tournamentsApi.updateAdmin({ client, user: root, params: { id: tournament.id }, body: { tacOpChoice } });
  const inspect = gameId => preMatch.get({ client, user: root, params: { id: gameId } });
  const body = { scores: scores(a.id, b.id) };
  const change = (user, choice) => inTransaction(client, () => preMatch.change({ client, user, params: { id: match.gameId }, body: choice }));
  const confirm = { action: "confirm", faction: "Blades of Khaine", tacOp: "Ritual", primary: "kill", aspectArchetype: "Security" };
  await assert.rejects(change(a, confirm), { status: 400 });
  await change(a, { ...confirm, faction: "Kasrkin" });
  await toggle(false);
  assert.equal((await inspect(match.gameId)).body.phase, "off");
  await toggle(true);
  assert.deepEqual((await inspect(match.gameId)).body.ready, []);
  await change(a, { ...confirm, faction: "Kasrkin" });
  await change(b, { action: "pass" });
  await assert.rejects(tournamentsApi.submitResult({ client, user: a, params, body }), { status: 409 });
  await assert.rejects(tournamentsApi.saveMatchResultAdmin({ client, user: root, params, body }), { status: 409 });
  await change(b, { action: "reveal" });
  await toggle(false);
  assert.equal((await inspect(match.gameId)).body.phase, "revealed");
  await tournamentsApi.submitResult({ client, user: a, params, body });
  const manual = started.rounds[0].matches[1];
  const manualParams = { id: tournament.id, matchId: manual.id };
  const manualScores = scores(manual.participantA.userId, manual.participantB.userId);
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: manualParams, body: { scores: manualScores } });
  await toggle(true);
  assert.equal((await inspect(manual.gameId)).body.phase, "off");
  manualScores[manual.participantA.userId].kill = 3;
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: manualParams, body: { scores: manualScores } });
  const saved = (await gamesRepo.findById(client, match.gameId)).result;
  assert.equal(saved.scores[a.id].tacOp, "Ritual");
  assert.equal(saved.scores[a.id].primary, "kill");
});

async function approvedStudioTeam() {
  const id = require("node:crypto").randomUUID();
  const published = { team: { name: "Studio squad" }, selectionCards: [{ archetypes: ["SECURITY"] }] };
  await client.query(`INSERT INTO studio.studio_projects
    (owner_id, project_id, project, revision, publication_id, published, published_at, published_revision, approved_at)
    VALUES ($1, 'scoring-test', $2::jsonb, 1, $3, $2::jsonb, NOW(), 1, NOW())`, [root.id, published, id]);
  return { id, value: `studio:${id}:Studio squad`, supplied: `studio:${id}:Caller-supplied title` };
}

test("Classified only checks existing registrations, new players, administrative edits and my registration", async () => {
  const tournament = await createPublishedTournament({ factionCount: 2 });
  assert.equal(tournament.classifiedOnly, false);
  const params = { id: tournament.id };
  const user = await createUser("Classified player");
  const own = { client, params, user };
  const admin = { client, params, user: root };
  const update = classifiedOnly => tournamentsApi.updateAdmin({ ...admin, body: { classifiedOnly } });
  await assert.rejects(tournamentsApi.updateAdmin({ ...own, body: { classifiedOnly: true } }), { status: 403 });
  await tournamentsApi.join({ ...own, body: { factions: ["Deathwatch", "Kasrkin"] } });
  await assert.rejects(update(true), { status: 409 });
  const registration = require("../../src/api/my-registration");
  const form = await registration.get(own);
  assert.deepEqual(form.factions, ["Deathwatch", "Kasrkin"]);
  const edit = (version, factions) => inTransaction(client, () => registration.update({ ...own,
    body: { version, factions, registrationAnswers: {} } }));
  await edit(form.version, ["Deathwatch"]);
  const previous = await registration.get(own);
  assert.equal((await update(true)).tournament.classifiedOnly, true);
  const detail = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  assert.equal(detail.tournament.classifiedOnly, true);
  await assert.rejects(edit(previous.version, ["Ratlings"]), { status: 409 });
  await assert.rejects(edit((await registration.get(own)).version, ["Deathwatch", "Legionaries"]), { status: 400 });
  await assert.rejects(tournamentsApi.addParticipant({ ...admin, body: { displayName: "Guest", faction: "Death Korps" } }), { status: 400 });
  const newcomer = await createUser("Newcomer");
  const join = () => tournamentsApi.join({ ...own, user: newcomer, body: { faction: "Kasrkin" } });
  await assert.rejects(join(), { status: 400 });
  assert.equal((await update(false)).tournament.classifiedOnly, false);
  await join();
});

test("Classified only also checks unrestricted game pickers, pre-match choices and results after start", async () => {
  const { started, params } = await reviewSoloCup(4, { classifiedOnly: true, tacOpChoice: true });
  assert.equal(started.tournament.classifiedOnly, true);
  await assert.rejects(tournamentsApi.updateAdmin({ client, user: root, params, body: { classifiedOnly: false } }), { status: 409 });
  const match = started.rounds[0].matches[0];
  const a = await usersRepo.findById(client, match.participantA.userId);
  const b = await usersRepo.findById(client, match.participantB.userId);
  const gameParams = { id: match.gameId };
  const game = (await gamesApi.getOne({ client, user: a, params: gameParams, compactTournament: true })).game;
  assert.equal(game.tournament.classifiedOnly, true);
  const preMatch = require("../../src/api/pre-match");
  const change = (user, body) => inTransaction(client, () => preMatch.change({ client, user, params: gameParams, body }));
  await assert.rejects(change(a, { action: "confirm", faction: "Kasrkin", tacOp: "Ritual", primary: "kill" }), /Classified/);
  await change(a, { action: "pass" });
  await change(b, { action: "pass" });
  await change(a, { action: "reveal" });
  const body = { scores: scores(a.id, b.id) };
  const submit = () => tournamentsApi.submitResult({ client, user: a, params: { ...params, matchId: match.id }, body });
  body.scores[b.id].faction = "Ratlings";
  await assert.rejects(submit(), /Classified/);
  body.scores[a.id].faction = "Deathwatch";
  await submit();
});

test("Classified only rejects a Non-Classified Swap without spending the player's allowance", async () => {
  const { started, params } = await reviewSoloCup(4, {
    classifiedOnly: true, swapLimit: 1, swapRequiredLosses: 0
  }, ["Deathwatch"]);
  const registration = transactionalApi(require("../../src/api/my-registration"));
  const user = await usersRepo.findById(client, started.rounds[0].matches[0].participantA.userId);
  const { version } = await registration.get({ client, user, params });
  const swap = team => registration.swap({ client, user, params, body: { version, factions: [team] } });
  await assert.rejects(swap("Navy Breachers"), /Classified/);
  const saved = await swap("Ratlings");
  assert.equal(saved.swap.remaining, 0);
  assert.deepEqual(saved.factions, ["Ratlings"]);
});

test("Classified only checks every active roster member and prevents incompatible roster changes", async () => {
  const players = [];
  for (const name of ["Classified captain", "Classified mate", "Classified reserve"]) players.push(await createUser(name));
  const team = await createThreePlayerTeam("Classified club", players);
  const settings = { participantMode: "team", format: "swiss", swissRoundCount: 3 };
  const body = { teamId: team.id, captainUserId: players[0].id, members: players.map((p, i) => ({
    userId: p.id, faction: i === 2 ? "Hierotek Circle" : "Deathwatch"
  })) };
  const register = tournament => inTransaction(client, () => teamTournamentsApi.registerRoster({
    client, user: players[0], params: { id: tournament.id }, body }));
  const restricted = await createPublishedTournament({ ...settings, classifiedOnly: true });
  await assert.rejects(register(restricted), /Classified/);
  const ordinary = await createPublishedTournament(settings);
  await register(ordinary);
  await assert.rejects(tournamentsApi.updateAdmin({ client, user: root, params: { id: ordinary.id },
    body: { classifiedOnly: true } }), { status: 409 });
  body.members[2].faction = "Ratlings";
  const { body: { roster } } = await register(restricted);
  await assert.rejects(inTransaction(client, () => teamTournamentsApi.updateRoster({ client, user: root,
    params: { id: restricted.id, rosterId: roster.id },
    body: { memberFactions: [{ memberId: roster.members[0].id, factions: ["Kommandos"] }] } })), /Classified/);
});

test("a registered Studio team carries its approved name and archetype through pre-match and game results", async () => {
  const preMatch = require("../../src/api/pre-match");
  const { id, value, supplied } = await approvedStudioTeam();
  const ordinary = await createPublishedTournament();
  const player = await createUser("Studio player");
  await assert.rejects(tournamentsApi.join({ client, user: player, params: { id: ordinary.id }, body: { faction: supplied } }), { status: 400 });
  const settings = { client, params: { id: ordinary.id }, body: { customAllowed: true } };
  await assert.rejects(tournamentsApi.updateAdmin({ ...settings, user: player }), { status: 403 });
  await assert.rejects(tournamentsApi.updateAdmin({ ...settings, user: root, body: { customAllowed: "true" } }), { status: 400 });
  await tournamentsApi.updateAdmin({ ...settings, user: root, body: { customAllowed: true, factionCount: 2 } });
  const myRegistration = require("../../src/api/my-registration");
  const own = { client, user: player, params: settings.params };
  await tournamentsApi.join({ ...own, body: { faction: "Kasrkin" } });
  const edit = async factions => {
    const form = await myRegistration.get(own);
    return inTransaction(client, () => myRegistration.update({ ...own, body: { version: form.version, factions, registrationAnswers: {} } }));
  };
  await edit(["Kasrkin", supplied]);
  assert.deepEqual((await myRegistration.get(own)).factions, ["Kasrkin", value]);
  const disable = () => tournamentsApi.updateAdmin({ ...settings, user: root, body: { customAllowed: false } });
  await assert.rejects(disable(), { status: 409 });

  const { tournament, started } = await reviewSoloCup(4, { customAllowed: true, tacOpChoice: true }, [supplied]);
  assert.equal(started.tournament.customAllowed, true);
  await assert.rejects(tournamentsApi.updateAdmin({ ...settings, user: root, params: { id: tournament.id },
    body: { customAllowed: false } }), { status: 409 });
  const match = started.rounds[0].matches[0];
  const a = await usersRepo.findById(client, match.participantA.userId);
  const b = await usersRepo.findById(client, match.participantB.userId);
  const params = { id: match.gameId };
  const game = (await gamesApi.getOne({ client, user: a, params, compactTournament: true })).game;
  assert.equal(game.tournament.customAllowed, true);
  assert.deepEqual(game.players.find(side => side.id === a.id).factions, [value]);
  assert.deepEqual((await preMatch.get({ client, user: a, params })).body.customArchetypes[id], ["Security"]);
  await client.query(`UPDATE studio.studio_projects SET
    published = jsonb_set(published, '{selectionCards,0,archetypes}', '["RECON"]'::jsonb) WHERE publication_id = $1`, [id]);
  assert.deepEqual((await preMatch.get({ client, user: a, params })).body.customArchetypes[id], ["Security"]);
  await client.query("UPDATE studio.studio_projects SET approved_at = NULL WHERE publication_id = $1", [id]);
  assert.deepEqual((await preMatch.get({ client, user: a, params })).body.customArchetypes[id], ["Security"]);
  const change = (user, body) => inTransaction(client, () => preMatch.change({ client, user, params, body }));
  await change(a, { action: "confirm", faction: value, tacOp: "Ritual", primary: "kill" });
  await change(b, { action: "pass" });
  await change(b, { action: "reveal" });
  const body = { scores: scores(a.id, b.id) };
  body.scores[b.id].faction = value;
  await tournamentsApi.submitResult({ client, user: a, params: { id: tournament.id, matchId: match.id }, body });
  const result = (await gamesRepo.findById(client, match.gameId)).result;
  assert.equal(result.scores[a.id].faction, value);
  assert.equal(result.scores[a.id].tacOp, "Ritual");
  assert.equal(result.scores[b.id].faction, value);
  await edit(["Kasrkin", value]);
  await edit(["Kasrkin"]);
  await assert.rejects(edit(["Kasrkin", value]), { status: 400 });
  assert.equal((await disable()).tournament.customAllowed, false);
  const next = await createPublishedTournament({ customAllowed: true });
  await assert.rejects(tournamentsApi.join({ client, user: player, params: { id: next.id }, body: { faction: value } }), { status: 400 });
});

test("roster members keep previously selected custom factions after approval is withdrawn", async () => {
  const { id, value, supplied } = await approvedStudioTeam();
  const players = [];
  for (const name of ["Studio captain", "Studio teammate", "Studio reserve"]) players.push(await createUser(name));
  const team = await createThreePlayerTeam("Studio club", players);
  const settings = { participantMode: "team", format: "swiss", swissRoundCount: 3 };
  const body = { teamId: team.id, captainUserId: players[0].id, members: players.map((p, i) => ({
    userId: p.id, faction: i === 0 ? supplied : "Kasrkin"
  })) };
  const ordinary = await createPublishedTournament(settings);
  const register = tournament => teamTournamentsApi.registerRoster({ client, user: players[0], params: { id: tournament.id }, body });
  await assert.rejects(register(ordinary), { status: 400 });
  const tournament = await createPublishedTournament({ ...settings, customAllowed: true });
  const { body: { roster } } = await register(tournament);
  const params = { id: tournament.id, rosterId: roster.id };
  const [captain, teammate] = roster.members;
  assert.equal(captain.factionSnapshot, value);
  await assert.rejects(tournamentsApi.updateAdmin({ client, user: root, params, body: { customAllowed: false } }), { status: 409 });
  await client.query("UPDATE studio.studio_projects SET approved_at = NULL WHERE publication_id = $1", [id]);
  const update = memberId => teamTournamentsApi.updateRoster({ client, user: root, params, body: {
    memberFactions: [{ memberId, factions: [value] }]
  } });
  await update(captain.id);
  await assert.rejects(update(teammate.id), { status: 400 });
});

test("a tournament manager can record a manual result while pre-match choices are sealed", async () => {
  const { tournament, started } = await reviewSoloCup(4, { tacOpChoice: true });
  const owner = await createUser("Tournament organizer");
  await client.query("UPDATE tournaments SET owner_user_id=$2 WHERE id=$1", [tournament.id, owner.id]);
  const preMatch = require("../../src/api/pre-match");
  for (const [index, match] of started.rounds[0].matches.entries()) {
    const player = await usersRepo.findById(client, match.participantA.userId);
    const params = { id: tournament.id, matchId: match.id };
    const gameParams = { id: match.gameId };
    const body = { scores: scores(player.id, match.participantB.userId), skipPreMatch: true };
    await inTransaction(client, () => preMatch.change({ client, user: player, params: gameParams,
      body: { action: "confirm", faction: "Nobz Mob", tacOp: "Trophies", primary: "kill", passOpponent: index === 1 } }));
    await assert.rejects(tournamentsApi.submitResult({ client, user: player, params, body }), { status: 409 });
    await assert.rejects(tournamentsApi.saveMatchResultAdmin({ client, user: player, params, body }), { status: 403 });
    const manager = index === 0 ? owner : root;
    assert.deepEqual((await preMatch.get({ client, user: manager, params: gameParams })).body.choices, {});
    await tournamentsApi.saveMatchResultAdmin({ client, user: manager, params, body });
    const saved = await gamesRepo.findById(client, match.gameId);
    assert.equal(saved.status, "completed");
    assert.equal(saved.result.scores[player.id].primary, "crit");
    assert.equal(saved.result.scores[player.id].tacOp, "");
    assert.deepEqual((await preMatch.get({ client, user: manager, params: gameParams })).body.choices, {});
  }
});

test("IRL preparation rejects shared physical tables and reserves later explicit assignments", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 3, venueMode: "irl" });
  for (const name of ["Table One", "Table Two", "Table Three", "Table Four"]) {
    await addUserParticipant(tournament, await createUser(name));
  }
  const context = { client, user: root, params: { id: String(tournament.id) } };
  await tournamentsApi.closeRegistration(context);
  const preview = await tournamentsApi.previewNextRoundAdmin(context);
  const tableId = preview.tables[0].id;
  const matchups = preview.round.matches.map(match => ({ participantAId: match.participantAId,
    participantBId: match.participantBId, tableId }));
  await assert.rejects(tournamentsApi.generateNextRoundAdmin({ ...context, body: { matchups } }), { status: 400 });
  assert.equal((await client.query("SELECT count(*)::int AS count FROM tournament_rounds WHERE tournament_id=$1", [tournament.id])).rows[0].count, 0);
  matchups[0].tableId = null;
  const saved = await tournamentsApi.generateNextRoundAdmin({ ...context, body: { matchups } });
  const assigned = saved.rounds[0].matches.filter(match => !match.isBye).map(match => match.tableId);
  assert.equal(new Set(assigned).size, 2);
  assert.equal(assigned[1], tableId);
});

test("active IRL pairing edits reject table conflicts with editable and completed matches without changing games", async () => {
  const { started, params } = await reviewSoloCup(4, { venueMode: "irl" });
  const context = { client, user: root, params: { ...params, roundId: String(started.rounds[0].id) } };
  const preview = await tournamentsApi.getActivePairingsAdmin(context);
  const body = editablePairingBody(preview);
  body.matchups[1].tableId = body.matchups[0].tableId;
  const before = (await client.query("SELECT id, status, result FROM games ORDER BY id")).rows;
  await assert.rejects(tournamentsApi.updateActivePairingsAdmin({ ...context, body }), { status: 400 });
  assert.deepEqual((await client.query("SELECT id, status, result FROM games ORDER BY id")).rows, before);
  const first = started.rounds[0].matches[0];
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(first.id) },
    body: { scores: scores(first.participantA.userId, first.participantB.userId) } });
  const withLockedMatch = await tournamentsApi.getActivePairingsAdmin(context);
  const edit = editablePairingBody(withLockedMatch);
  edit.matchups[0].tableId = first.tableId;
  const afterResult = (await client.query("SELECT id, status, result FROM games ORDER BY id")).rows;
  await assert.rejects(tournamentsApi.updateActivePairingsAdmin({ ...context, body: edit }), { status: 400 });
  assert.deepEqual((await client.query("SELECT id, status, result FROM games ORDER BY id")).rows, afterResult);
});

test("a legacy rolled-back draft with duplicate tables remains editable but cannot be saved unchanged", async () => {
  const { started, params } = await reviewSoloCup(4, { venueMode: "irl" });
  const context = { client, user: root, params };
  const tableId = started.rounds[0].matches[0].tableId;
  await tournamentsApi.rollbackLatestRoundAdmin(context);
  await client.query("UPDATE tournaments SET round_draft=jsonb_set(round_draft, '{matchups,1,tableId}', to_jsonb($2::int)) WHERE id=$1", [Number(params.id), tableId]);
  const preview = await tournamentsApi.previewNextRoundAdmin(context);
  assert.equal(preview.restoredDraft, true);
  assert.equal(preview.round.matches[0].tableId, tableId);
  assert.equal(preview.round.matches[1].tableId, tableId);
  const matchups = preview.round.matches.map(match => ({ participantAId: match.participantAId,
    participantBId: match.participantBId, tableId: match.tableId }));
  await assert.rejects(tournamentsApi.generateNextRoundAdmin({ ...context, body: { matchups } }), { status: 400 });
  matchups[1].tableId = preview.tables.find(table => table.id !== tableId).id;
  const repaired = await tournamentsApi.generateNextRoundAdmin({ ...context, body: { matchups } });
  assert.equal((await client.query('SELECT round_draft FROM tournaments WHERE id=$1',[Number(params.id)])).rows[0].round_draft,null);
  assert.equal(new Set(repaired.rounds[0].matches.map(match => match.tableId)).size, 2);
});

for (const format of ["swiss", "single_elimination"]) {
  for (const role of ["administrator", "assigned judge"]) {
    test(`${role} can reject and confirm a pending ${format} result while player restrictions remain`, async () => {
      const { tournament, started, params } = await reviewSoloCup(format === "swiss" ? 4 : 8, { format, singleEliminationSize: 8, requireResultConfirmation: true });
      const match = started.rounds[0].matches[0];
      const submitter = await usersRepo.findById(client, match.participantA.userId);
      const judge = await createUser(`Review judge ${tournament.id}`);
      const reviewer = role === "administrator" ? root : { ...judge, managedTournamentIds: [tournament.id] };
      const unrelated = { ...judge, managedTournamentIds: [tournament.id + 1000] };
      const matchParams = { ...params, matchId: String(match.id) };
      const body = { scores: scores(match.participantA.userId, match.participantB.userId) };
      const seedPending = () => tournamentsApi.submitResult({ client, user: submitter, params: matchParams, body });
      await seedPending();
      for (const user of [submitter, unrelated]) {
        for (const action of ["confirmResult", "rejectResult"]) {
          await assert.rejects(tournamentsApi[action]({ client, user, params: matchParams }), { status: 403 });
        }
      }
      await tournamentsApi.rejectResult({ client, user: reviewer, params: matchParams });
      assert.equal((await gamesRepo.findById(client, match.gameId)).status, "open");
      await seedPending();
      await tournamentsApi.confirmResult({ client, user: reviewer, params: matchParams });
      assert.equal((await gamesRepo.findById(client, match.gameId)).status, "completed");
      await assert.rejects(tournamentsApi.confirmResult({ client, user: reviewer, params: matchParams }), { status: 409 });
    });
  }
}

async function homeMatch(user) {
  return (await authApi.me({ client, user, query: new URLSearchParams("view=current-match") })).match;
}

test("solo confirmation uses the opposing player and keeps a submitted score pending when the flag changes", async () => {
  const { tournament, started } = await reviewSoloCup(4, { requireResultConfirmation: true });
  const [match, immediateMatch] = started.rounds[0].matches;
  const user = { id: match.participantA.userId };
  const opponent = { id: match.participantB.userId };
  const params = { id: String(match.gameId) };
  const body = { scores: scores(user.id, opponent.id) };
  const report = () => gamesApi.submitResult({ client, user, params, body });
  assert.equal(await homeMatch(root), null, "an organizer has no personal game");
  assert.equal((await homeMatch(user)).gameId, match.gameId);
  assert.equal((await report()).game.status, "pending_confirmation");
  const ownSubmission = await homeMatch(user);
  assert.equal(ownSubmission.mode, "result");
  assert.equal(ownSubmission.pending, true);
  assert.equal((await homeMatch(opponent)).mode, "review");
  await assert.rejects(gamesApi.submitResult({ client, user: opponent, params, body }), { status: 409 });
  await assert.rejects(gamesApi.respondToResult({ client, user, params: { ...params, action: "confirm-result" } }), { status: 403 });
  await tournamentsApi.updateAdmin({ client, user: root, params: { id: tournament.id }, body: { requireResultConfirmation: false } });
  assert.equal((await report()).game.status, "pending_confirmation");
  const confirmed = await gamesApi.respondToResult({ client, user: opponent, params: { ...params, action: "confirm-result" } });
  assert.equal(confirmed.game.result.confirmedBy, opponent.id);
  assert.equal(confirmed.game.submittedBy, user.id);
  assert.equal(confirmed.game.status, "completed");
  assert.equal(await homeMatch(user), null);
  assert.equal(await homeMatch(opponent), null);
  const immediate = await gamesApi.submitResult({ client, user: { id: immediateMatch.participantA.userId },
    params: { id: String(immediateMatch.gameId) }, body: { scores: scores(immediateMatch.participantA.userId, immediateMatch.participantB.userId) } });
  assert.equal(immediate.game.status, "completed");
  const roster = (await tournamentsApi.getAdmin({ client, user: root, params: { id: tournament.id } })).participants;
  assert.deepEqual(roster.find(p => p.id === immediateMatch.participantBId).factions, []);
});

test("confirmed and judge-saved kill teams follow the player into the next Swiss pairing and game", async () => {
  const { started, params } = await reviewSoloCup(4, { requireResultConfirmation: true }, ["Deathwatch"]);
  const ctx = { client, params, user: root };
  const [first, other] = started.rounds[0].matches;
  const a = first.participantA.userId, b = first.participantB.userId;
  const report = { scores: scores(a, b) };
  report.scores[a].faction = "Scout Squad";
  const pending = await gamesApi.submitResult({ client, user: { id: b }, params: { id: String(first.gameId) }, body: report });
  assert.equal(pending.game.status, "pending_confirmation");
  const detail = () => tournamentsApi.getAdmin(ctx);
  const registration = (view, id) => view.participants.find(p => p.userId === id).factions;
  assert.deepEqual(registration(await detail(), a), ["Deathwatch"]);
  const confirmed = await gamesApi.respondToResult({ client, user: { id: a }, params: { id: String(first.gameId), action: "confirm-result" } });
  assert.equal(confirmed.game.players.find(p => p.id === a).faction, "Scout Squad");
  assert.deepEqual(registration(await detail(), a), ["Scout Squad"]);
  const save = (match, body) => tournamentsApi.saveMatchResultAdmin({ ...ctx, params: { ...params, matchId: String(match.id) }, body });
  await save(other, { scores: scores(other.participantA.userId, other.participantB.userId) });
  const next = await tournamentsApi.generateNextRoundAdmin(ctx);
  const pairing = (round, id) => round.matches.find(m => [m.participantA.userId, m.participantB.userId].includes(id));
  const side = (round, id) => {
    const match = pairing(round, id);
    return [match.participantA, match.participantB].find(p => p.userId === id);
  };
  for (const [id, faction] of [[a, "Scout Squad"], [b, "Legionaries"], [other.participantA.userId, "Kasrkin"]]) {
    const round = next.rounds[1];
    assert.deepEqual(side(round, id).factions, [faction]);
    const { game } = await gamesApi.getOne({ client, user: { id }, params: { id: String(pairing(round, id).gameId) } });
    assert.equal(game.players.find(p => p.id === id).faction, faction);
  }
  for (const match of next.rounds[1].matches) {
    const body = { scores: scores(match.participantA.userId, match.participantB.userId) };
    if (body.scores[a]) body.scores[a].faction = "Deathwatch";
    await save(match, body);
  }
  const third = await tournamentsApi.generateNextRoundAdmin(ctx);
  assert.deepEqual(third.rounds.map(round => side(round, a).faction), ["Scout Squad", "Deathwatch", "Deathwatch"]);
  assert.equal(pairing(third.rounds[0], a).result.scores[a].faction, "Scout Squad");
});

test("judge corrections follow the winner into the bracket, while a score edit preserves a newer registration", async () => {
  const { started, params } = await reviewSoloCup(8, { format: "single_elimination", singleEliminationSize: 8 }, ["Deathwatch"]);
  const [first, second] = started.rounds[0].matches;
  const save = (m, body) => tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(m.id) }, body });
  const winner = first.participantA;
  const body = { scores: scores(winner.userId, first.participantB.userId) };
  await save(first, body);
  body.scores[winner.userId].faction = "Scout Squad";
  await save(first, body);
  await tournamentsApi.updateParticipant({ client, user: root, params: { ...params, participantId: String(first.participantBId) },
    body: { factions: ["Kommandos"] } });
  body.scores[winner.userId].kill = 5;
  const edited = await save(first, body);
  assert.equal(edited.participants.find(p => p.id === first.participantBId).faction, "Kommandos");
  const next = await save(second, { scores: scores(second.participantA.userId, second.participantB.userId) });
  const child = next.rounds[1].matches.find(m => [m.participantAId, m.participantBId].includes(winner.id));
  const { game } = await gamesApi.getOne({ client, user: root, params: { id: String(child.gameId) } });
  assert.equal(game.players.find(p => p.id === winner.userId).faction, "Scout Squad");
});

test("result factions do not overwrite replacement players, registered choices or Swap restrictions", async () => {
  const { started, params } = await reviewSoloCup(4, { requireResultConfirmation: true }, ["Deathwatch"]);
  const [match, other] = started.rounds[0].matches;
  const ctx = { client, params: { ...params, matchId: String(match.id) } };
  const a = match.participantA, b = match.participantB;
  await tournamentsApi.submitResult({ ...ctx, user: { id: a.userId }, body: { scores: scores(a.userId, b.userId) } });
  const replacement = await createUser("Next player");
  await tournamentsApi.updateParticipant({ client, user: root, params: { ...params, participantId: String(a.id) },
    body: { userId: replacement.id, factions: ["Kommandos"] } });
  const confirmed = await tournamentsApi.confirmResult({ ...ctx, user: { id: b.userId } });
  assert.deepEqual(confirmed.participants.find(p => p.id === a.id).factions, ["Kommandos"]);
  assert.deepEqual(confirmed.participants.find(p => p.id === b.id).factions, ["Legionaries"]);
  assert.equal(confirmed.rounds[0].matches.find(m => m.id === match.id).participantA.faction, "Kasrkin");
  const technical = await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(other.id) },
    body: { technicalWinnerId: other.participantA.userId } });
  assert.deepEqual(technical.participants.find(p => p.id === other.participantAId).factions, ["Deathwatch"]);
  for (const options of [{ factionCount: 2 }, { swapLimit: 1 }]) {
    const factions = options.swapLimit ? ["Deathwatch"] : ["Kasrkin", "Legionaries"];
    const cup = await reviewSoloCup(4, options, factions);
    const game = cup.started.rounds[0].matches[0];
    const save = tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...cup.params, matchId: String(game.id) },
      body: { scores: scores(game.participantA.userId, game.participantB.userId) } });
    if (options.swapLimit) await assert.rejects(save, { status: 400 });
    else for (const p of (await save).participants) assert.deepEqual(p.factions, factions);
  }
});

test("tournament match routes confirm, reject, judge save and publish only the reviewed revision", async () => {
  const { tournament, started, params } = await reviewSoloCup(4, { requireResultConfirmation: true, swissRoundCount: 1 });
  const [match, other] = started.rounds[0].matches;
  const a = { id: match.participantA.userId }, b = { id: match.participantB.userId };
  const route = (handler, user, matchId, body = {}) => tournamentsApi[handler]({ client, user, params: { ...params, matchId: String(matchId) }, body });
  const close = (winnerId, loserId) => ({
    [winnerId]: { crit: 4, kill: 4, tac: 4, primary: "crit", faction: "Kasrkin", tacOp: "" },
    [loserId]: { crit: 3, kill: 3, tac: 3, primary: "crit", faction: "Legionaries", tacOp: "" }
  });
  const revisionOf = async (id) => (await tournamentsApi.getAdmin({ client, user: root, params }))
    .rounds[0].matches.find(item => item.id === id).resultRevision;

  await route("submitResult", a, match.id, { scores: close(a.id, b.id) });
  const firstSubmission = await revisionOf(match.id);
  // The same score can be submitted twice. A decision must still target the latest submission.
  await route("submitResult", a, match.id, { scores: close(a.id, b.id) });
  const reviewed = await revisionOf(match.id);
  await assert.rejects(route("rejectResultRoute", b, match.id, { expectedMatchRevision: firstSubmission }), { status: 409 });
  await assert.rejects(route("confirmResultRoute", b, match.id, { expectedMatchRevision: firstSubmission }), { status: 409 });
  await assert.rejects(route("saveMatchResultAdminRoute", root, match.id, {
    expectedMatchRevision: firstSubmission, scores: scores(b.id, a.id)
  }), { status: 409 });
  await route("submitResult", a, match.id, { scores: scores(a.id, b.id) });
  await assert.rejects(route("confirmResultRoute", b, match.id), { status: 400 });
  await assert.rejects(route("rejectResultRoute", b, match.id), { status: 400 });
  await assert.rejects(route("confirmResultRoute", b, match.id, { expectedMatchRevision: reviewed }), { status: 409 });
  await assert.rejects(route("rejectResultRoute", b, match.id, { expectedMatchRevision: reviewed }), { status: 409 });
  const confirmed = await route("confirmResultRoute", b, match.id, { expectedMatchRevision: await revisionOf(match.id) });
  const completed = confirmed.rounds[0].matches.find(item => item.id === match.id);
  assert.equal(completed.status, "completed");
  assert.equal(completed.result.scores[a.id].total, 21);

  // A judge form opened while the other match was still active.
  const judgeForm = await revisionOf(other.id);
  const c = { id: other.participantA.userId }, d = { id: other.participantB.userId };
  await route("submitResult", c, other.id, { scores: scores(c.id, d.id) });
  await route("confirmResultRoute", d, other.id, { expectedMatchRevision: await revisionOf(other.id) });
  await assert.rejects(route("saveMatchResultAdminRoute", root, other.id, { scores: scores(d.id, c.id) }), { status: 400 });
  await assert.rejects(route("saveMatchResultAdminRoute", root, other.id, { scores: scores(d.id, c.id), expectedMatchRevision: judgeForm }), { status: 409 });
  const kept = (await tournamentsApi.getAdmin({ client, user: root, params })).rounds[0].matches.find(item => item.id === other.id);
  assert.equal(kept.winnerParticipantId, other.participantAId);

  // Publishing the table the organizer reviewed before a correction is refused.
  const before = await tournamentsApi.getAdmin({ client, user: root, params });
  await route("saveMatchResultAdminRoute", root, other.id, { scores: scores(d.id, c.id), expectedMatchRevision: kept.resultRevision });
  const stale = { participantIds: before.standings.map(row => row.participantId), standingsRevision: before.standingsRevision };
  await assert.rejects(tournamentsApi.publishFinalStandingsAdminRoute({ client, user: root, params, body: stale }), { status: 409 });
  await assert.rejects(tournamentsApi.publishFinalStandingsAdminRoute({ client, user: root, params,
    body: { participantIds: stale.participantIds } }), { status: 409 });
  const current = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.notEqual(current.standingsRevision, before.standingsRevision);
  const published = await tournamentsApi.publishFinalStandingsAdminRoute({ client, user: root, params,
    body: { participantIds: current.standings.map(row => row.participantId), standingsRevision: current.standingsRevision } });
  assert.equal(published.tournament.status, "completed");
  assert.equal(tournament.id, published.tournament.id);
});

test("a stale result form cannot score a replacement opponent", async () => {
  const { started, params } = await reviewSoloCup();
  const [first, second] = started.rounds[0].matches;
  const stale = { scores: scores(first.participantA.userId, first.participantB.userId), expectedGameId: first.gameId };
  const roundParams = { ...params, roundId: String(started.rounds[0].id) };
  const preview = await tournamentsApi.getActivePairingsAdmin({ client, user: root, params: roundParams });
  const edited = editablePairingBody(preview);
  [edited.matchups[0].participantBId, edited.matchups[1].participantBId] =
    [edited.matchups[1].participantBId, edited.matchups[0].participantBId];
  await tournamentsApi.updateActivePairingsAdmin({ client, user: root, params: roundParams, body: edited });
  const before = (await client.query("SELECT id, status, result, elo FROM games ORDER BY id")).rows;
  const request = { client, user: { id: first.participantA.userId }, params: { ...params, matchId: String(first.id) } };
  await assert.rejects(tournamentsApi.submitResult({ ...request, body: stale }), { status: 409 });
  await assert.rejects(tournamentsApi.submitResult({ ...request, body: { scores: stale.scores } }), { status: 400 });
  assert.deepEqual((await client.query("SELECT id, status, result, elo FROM games ORDER BY id")).rows, before);
  assert.ok((await usersRepo.findByIds(client, [first.participantA.userId, first.participantB.userId,
    second.participantA.userId, second.participantB.userId])).every(p => p.ratings.combined === 1000));
});

test("a recreated game rejects its stale form even with unchanged players", async () => {
  const { started, params } = await reviewSoloCup(4, { venueMode: "irl" });
  const match = started.rounds[0].matches[0];
  const roundParams = { ...params, roundId: String(started.rounds[0].id) };
  const preview = await tournamentsApi.getActivePairingsAdmin({ client, user: root, params: roundParams });
  const body = editablePairingBody(preview);
  [body.matchups[0].tableId, body.matchups[1].tableId] = [body.matchups[1].tableId, body.matchups[0].tableId];
  const changed = await tournamentsApi.updateActivePairingsAdmin({ client, user: root, params: roundParams, body });
  const current = changed.rounds[0].matches.find(m => m.id === match.id);
  assert.notEqual(current.gameId, match.gameId);
  const submission = { scores: scores(match.participantA.userId, match.participantB.userId), expectedGameId: match.gameId };
  await assert.rejects(tournamentsApi.submitResult({ client, user: { id: match.participantA.userId },
    params: { ...params, matchId: String(match.id) }, body: submission }), { status: 409 });
  assert.equal((await gamesRepo.findById(client, current.gameId)).status, "open");
});

for (const deletedSide of ["participantA", "participantB"]) for (const replaced of [false, true]) {
  test(`result correction retains recorded keys after deleting ${deletedSide}${replaced ? " with a replacement snapshot" : ""}`, async () => {
    const { started, params } = await reviewSoloCup();
    const match = started.rounds[0].matches[0];
    const body = { scores: scores(match.participantA.userId, match.participantB.userId) };
    await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) }, body });
    const original = await gamesRepo.findById(client, match.gameId);
    if (replaced) {
      const replacement = await createUser("Historical replacement");
      const previous = match[deletedSide];
      await tournamentsApi.updateParticipant({ client, user: root, params: { ...params, participantId: String(previous.id) },
        body: { userId: replacement.id, expectedIdentity: { userId: previous.userId, displayName: previous.displayName, isProxy: false } } });
    }
    await client.query("DELETE FROM users WHERE id=$1", [match[deletedSide].userId]);
    const detail = await tournamentsApi.getAdmin({ client, user: root, params });
    assert.equal(detail.rounds[0].matches.find(m => m.id === match.id)[deletedSide].resultKey, match[deletedSide].userId);
    await inTransaction(client, () => require("../../src/api/admin").saveGameResult({ client, user: root,
      params: { id: String(match.gameId) }, body }));
    const updated = await gamesRepo.findById(client, match.gameId);
    assert.deepEqual(updated.result.scores, original.result.scores);
    assert.equal(updated.result.winnerId, original.result.winnerId);
    const recorded = await require("../../src/db/repositories/game-participants").listByGameIds(client, [match.gameId]);
    assert.deepEqual(recorded.map(p => p.resultKey), [match.participantA.userId, match.participantB.userId]);
    assert.equal(recorded.find(p => p.resultKey === match[deletedSide].userId).userId, null);
  });
}

test("a bye recipient cannot also play a regular pairing", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2 });
  for (let index = 0; index < 5; index++) await addUserParticipant(tournament, await createUser(`Bye ${index}`));
  const params = { id: String(tournament.id) };
  await tournamentsApi.closeRegistration({ client, user: root, params });
  const preview = await tournamentsApi.previewNextRoundAdmin({ client, user: root, params });
  const bye = preview.round.matches.find(m => m.isBye);
  const matchups = preview.round.matches.map(m => m.isBye ? {} : {
    participantAId: m.participantAId, participantBId: m.participantBId
  });
  matchups[1].participantAId = bye.participantAId;
  await assert.rejects(tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: { matchups } }), { status: 400 });
  assert.equal((await client.query("SELECT count(*)::int AS n FROM tournament_rounds")).rows[0].n, 0);
});

for (const legacyDraft of [false, true]) {
  test(`odd Swiss rollback restores pairings, bye and deadline (${legacyDraft ? "legacy" : "current"} draft)`, async () => {
    const { tournament, started, params } = await reviewSoloCup(5, { venueMode: "irl" });
    const original = started.rounds[0];
    const deadline = "2026-12-01T12:00:00.000Z";
    await client.query("UPDATE tournament_rounds SET metadata=metadata || $2::jsonb WHERE id=$1", [original.id, JSON.stringify({ endsAt: deadline })]);
    await tournamentsApi.rollbackLatestRoundAdmin({ client, user: root, params });
    if (legacyDraft) {
      const compact = original.matches.filter(m => !m.isBye).map(m => ({ participantAId: m.participantAId, participantBId: m.participantBId, tableId: m.tableId }));
      await client.query("UPDATE tournaments SET round_draft=jsonb_set(round_draft - 'byeParticipantId', '{matchups}', $2::jsonb) WHERE id=$1", [tournament.id, JSON.stringify(compact)]);
    }
    const restored = await tournamentsApi.previewNextRoundAdmin({ client, user: root, params });
    assert.equal(restored.round.endsAt, deadline);
    const slots = matches => matches.map(m => [m.participantAId, m.participantBId, Boolean(m.isBye), m.tableId || null]);
    assert.deepEqual(slots(restored.round.matches), slots(original.matches));
    const regenerated = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
    assert.deepEqual(slots(regenerated.rounds[0].matches), slots(original.matches));
    assert.equal(regenerated.rounds[0].metadata.endsAt, deadline);
  });
}

async function reviewTeamCup(pairingType = "shield_sword", captainPairingEnabled = true) {
  const tournament = await createPublishedTournament({ format: "swiss", participantMode: "team", pairingType,
    swissRoundCount: 3, captainPairingEnabled });
  const params = { id: String(tournament.id) };
  const peopleByRoster = new Map();
  for (let index = 0; index < 4; index++) {
    const people = [];
    for (let slot = 0; slot < 4; slot++) people.push(await createUser(`Team review ${index} ${slot}`));
    const team = await createThreePlayerTeam(`Review team ${index}`, people);
    const response = await teamTournamentsApi.registerRoster({ client, user: root, params, body: {
      teamId: team.id, captainUserId: people[0].id, members: people.slice(0, 3).map(p => ({ userId: p.id, faction: "Kasrkin" }))
    } });
    peopleByRoster.set(response.body.roster.id, people);
  }
  await tournamentsApi.closeRegistration({ client, user: root, params });
  const tables = Array.from({ length: pairingType === "sword_shield_classic" ? 6 : 3 }, (_, index) => ({
    killzone: ["Volkus", "Gallowdark", "Tomb World"][index % 3], deployment: index % 3 + 1
  }));
  await tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: { tables } });
  const started = await tournamentsApi.startAdmin({ client, user: root, params });
  return { tournament, params, started, peopleByRoster, tables };
}

test("Swiss proxy match uses a playable one-round opponent and rotates after a loss and rollback", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2, proxyMatch: true, venueMode: "irl" });
  const params = { id: String(tournament.id) };
  const ctx = { client, user: root, params };
  for (let n = 1; n <= 5; n++) await addUserParticipant(tournament, await createUser("Proxy Cup " + n));
  await tournamentsApi.closeRegistration(ctx);
  const countProxies = async () => (await client.query(
    "SELECT id FROM tournament_participants WHERE tournament_id=$1 AND source='round_proxy'", [tournament.id])).rowCount;
  const preview = await tournamentsApi.previewNextRoundAdmin(ctx);
  const odd = preview.round.matches.find(m => m.isProxyMatch);
  assert.ok(odd.tableId);
  assert.equal(odd.isBye, false);
  assert.equal(await countProxies(), 0);
  const body = { byeParticipantId: odd.participantAId, matchups: preview.round.matches.map(m => ({
    participantAId: m.participantAId, participantBId: m.participantBId || "", tableId: m.tableId
  })) };
  await tournamentsApi.generateNextRoundAdmin({ ...ctx, body });
  await tournamentsApi.generateNextRoundAdmin({ ...ctx, body });
  assert.equal(await countProxies(), 1);
  const started = await tournamentsApi.startAdmin(ctx);
  assert.equal(started.tournament.proxyMatch, true);
  assert.equal(started.participants.length, 5);
  assert.equal(started.standings.length, 5);
  assert.equal(new Set(started.rounds[0].matches.map(m => m.tableId)).size, 3);
  const match = started.rounds[0].matches.find(m => m.isProxyMatch);
  assert.equal(match.status, "active");
  assert.equal(match.winnerParticipantId, null);
  assert.equal(match.participantB.isProxy, true);
  assert.equal(match.participantB.userId, null);
  assert.ok(match.gameId);
  assert.ok(started.standings.every(row => !row.byes && !row.matchPoints));
  const player = { id: match.participantA.userId };
  const report = { client, user: player, params: { id: String(match.gameId) },
    body: { scores: scores(-match.participantBId, player.id) } };
  const missing = scores(-match.participantBId, player.id);
  missing[-match.participantBId].faction = "";
  await assert.rejects(gamesApi.submitResult({ ...report, body: { scores: missing } }), /proxy opponent/);
  await assert.rejects(tournamentsApi.submitResult({ ...report, user: await createUser("Outside"),
    params: { ...params, matchId: String(match.id) } }), { status: 403 });
  const { game } = await gamesApi.submitResult(report);
  assert.equal(game.status, "completed");
  assert.equal(game.result.scores[-match.participantBId].faction, "Kasrkin");
  assert.equal(game.elo, null);
  for (const other of started.rounds[0].matches.filter(m => !m.isProxyMatch)) {
    await tournamentsApi.saveMatchResultAdmin({ ...ctx, params: { ...params, matchId: String(other.id) },
      body: { scores: scores(other.participantA.userId, other.participantB.userId) } });
  }
  const first = await tournamentsApi.getAdmin(ctx);
  const row = first.standings.find(r => r.participantId === match.participantAId);
  assert.deepEqual([row.matchPoints, row.losses, row.byes], [0, 1, 0]);
  assert.ok(row.totalVp > 0 && row.vpDiff < 0);
  const next = await tournamentsApi.previewNextRoundAdmin(ctx);
  const recipient = next.round.matches.find(m => m.isProxyMatch).participantAId;
  assert.notEqual(recipient, match.participantAId);
  const second = await tournamentsApi.generateNextRoundAdmin({ ...ctx, body: { byeParticipantId: recipient } });
  const later = second.rounds[1].matches.find(m => m.isProxyMatch);
  assert.equal(later.participantAId, recipient);
  assert.notEqual(later.participantBId, match.participantBId);
  assert.equal(await countProxies(), 2);
  await tournamentsApi.rollbackLatestRoundAdmin(ctx);
  assert.equal(await countProxies(), 1);
  const restored = await tournamentsApi.generateNextRoundAdmin(ctx);
  assert.equal(restored.rounds[1].matches.find(m => m.isProxyMatch).participantAId, recipient);
  assert.equal(restored.standings.length, 5);
  assert.equal(restored.participants.length, 5);
  assert.equal(await countProxies(), 2);
});

test("Swiss proxy match respects faction locks and organizer confirmation", async () => {
  const { started, params } = await reviewSoloCup(5, {
    proxyMatch: true, lockFactions: true, requireResultConfirmation: true
  }, ["Kasrkin"]);
  const match = started.rounds[0].matches.find(m => m.isProxyMatch);
  const user = { id: match.participantA.userId };
  const ctx = { client, params: { ...params, matchId: String(match.id) } };
  const body = { scores: scores(user.id, -match.participantBId) };
  const view = await tournamentsApi.submitResult({ ...ctx, user, body });
  assert.equal(view.rounds[0].matches.find(m => m.isProxyMatch).status, "pending_confirmation");
  await assert.rejects(tournamentsApi.confirmResult({ ...ctx, user }), { status: 403 });
  const saved = await tournamentsApi.confirmResult({ ...ctx, user: root });
  assert.equal(saved.standings.find(row => row.participantId === match.participantAId).matchPoints, 3);
  const reset = await tournamentsApi.previewMatchResetAdmin({ ...ctx, user: root });
  const cleared = await tournamentsApi.resetMatchResultAdmin({ ...ctx, user: root,
    body: { expectedRevision: reset.revision, confirmResultsReset: true } });
  assert.equal(cleared.rounds[0].matches.find(m => m.isProxyMatch).status, "active");
});

for (const legacyDraft of [false, true]) test(`a later odd Swiss draft preserves its selected bye recipient (${legacyDraft ? "legacy" : "current"})`, async () => {
  const { tournament, started, params } = await reviewSoloCup(5, { pairingMode: "by_tp" });
  const played = started.rounds[0].matches.filter(match => !match.isBye);
  for (const match of played) await tournamentsApi.saveMatchResultAdmin({ client, user: root,
    params: { ...params, matchId: String(match.id) }, body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
  const byeParticipantId = played[0].participantBId;
  const second = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params,
    body: { byeParticipantId, endsAt: "2026-12-01T12:00:00.000Z" } });
  const original = second.rounds.at(-1).matches.map(m => [m.participantAId, m.participantBId, m.isBye]);
  assert.equal(second.rounds.at(-1).matches.find(m => m.isBye).participantAId, byeParticipantId);
  await tournamentsApi.rollbackLatestRoundAdmin({ client, user: root, params });
  if (legacyDraft) {
    const compact = second.rounds.at(-1).matches.filter(m => !m.isBye).map(m => ({
      participantAId: m.participantAId, participantBId: m.participantBId, tableId: m.tableId
    }));
    await client.query("UPDATE tournaments SET round_draft=jsonb_set(round_draft - 'byeParticipantId', '{matchups}', $2::jsonb) WHERE id=$1", [tournament.id, JSON.stringify(compact)]);
  }
  const preview = await tournamentsApi.previewNextRoundAdmin({ client, user: root, params });
  assert.deepEqual(preview.round.matches.map(m => [m.participantAId, m.participantBId, Boolean(m.isBye)]), original);
  const participantIds = original.filter(([, , bye]) => !bye).flatMap(([a, b]) => [a, b]);
  const draw = await tournamentsApi.previewRoundShuffleAdmin({ client, user: root, params, body: { roundNumber: 2, participantIds } });
  assert.deepEqual(draw.pairs, original.filter(([, , bye]) => !bye).map(([a, b]) => [a, b]));
  assert.ok(!draw.pairs.flat().includes(byeParticipantId));
  const restored = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  assert.deepEqual(restored.rounds.at(-1).matches.map(m => [m.participantAId, m.participantBId, m.isBye]), original);
});

for (const deletedSide of ["participantA", "participantB"]) for (const replaced of [false, true]) test(`deleted ${deletedSide} retains its secondary registered faction${replaced ? " through replacement" : ""}`, async () => {
  const { started, params } = await reviewSoloCup(4, { factionCount: 2 }, ["Kasrkin", "Legionaries"]);
  const match = started.rounds[0].matches[0];
  const body = { scores: scores(match.participantA.userId, match.participantB.userId) };
  body.scores[match.participantA.userId].faction = "Legionaries";
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) }, body });
  const original = await gamesRepo.findById(client, match.gameId);
  if (replaced) {
    const replacement = await createUser("Secondary faction replacement");
    const previous = match[deletedSide];
    await tournamentsApi.updateParticipant({ client, user: root, params: { ...params, participantId: String(previous.id) },
      body: { userId: replacement.id, factions: ["Kommandos"], expectedIdentity: {
        userId: previous.userId, displayName: previous.displayName, isProxy: false
      } } });
    await client.query("DELETE FROM users WHERE id=$1", [replacement.id]);
  }
  await client.query("DELETE FROM users WHERE id=$1", [match[deletedSide].userId]);
  const detail = await gamesApi.getOne({ client, user: root, params: { id: String(match.gameId) } });
  assert.deepEqual(detail.game.players.find(p => p.id === match[deletedSide].userId).factions, ["Kasrkin", "Legionaries"]);
  await inTransaction(client, () => require("../../src/api/admin").saveGameResult({ client, user: root,
    params: { id: String(match.gameId) }, body }));
  const updated = await gamesRepo.findById(client, match.gameId);
  assert.deepEqual(updated.result.scores, original.result.scores);
  assert.equal(updated.result.winnerId, original.result.winnerId);
  assert.equal(updated.result.scores[match[deletedSide].userId].faction, "Legionaries");
});

test("miniapp cookie renewal waits before session locks during account deletion", { timeout: 20000 }, async () => {
  const { started } = await reviewSoloCup();
  const match = started.rounds[0].matches[0];
  const playerId = match.participantA.userId;
  const token = "review-miniapp-aging-session";
  await client.query("INSERT INTO platform_ownership(owner_user_id) VALUES($1)", [root.id]);
  await require("../../src/db/repositories/sessions").create(client, { token, userId: playerId,
    expiresAt: new Date(Date.now() + 60000).toISOString() });
  const worker = await pool.connect();
  const pid = (await worker.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  const server = await require("../helpers/client").startApiServer(require("../../src/http/router").createRouter(
    require("../../src/api/routes"), {
      withClient: action => action(worker),
      withTransaction: action => inTransaction(worker, () => action(worker)),
      loadUser: authApi.loadUserFromRequest
    }));
  const cookie = `sid=${token}`;
  const http = require("../helpers/client").createClient(server.baseUrl, {
    cookie, "x-telegram-account": String(playerId),
    "x-csrf-token": require("../../src/telegram/security").csrfToken({ headers: { cookie } })
  });
  let operation;
  try {
    const detail = await http.get(`/api/miniapp/games/${match.gameId}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    await client.query("UPDATE sessions SET expires_at=NOW()+interval '1 minute' WHERE token=$1", [token]);
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(847362960)");
    operation = http.post(`/api/miniapp/games/${match.gameId}/result`, {
      revision: detail.body.game.revision, scores: scores(match.participantA.userId, match.participantB.userId)
    });
    operation.catch(() => {});
    let waiting = false;
    const deadline = Date.now() + 5000;
    while (!waiting && Date.now() < deadline) {
      waiting = (await client.query("SELECT wait_event='advisory' AS waiting FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.waiting;
      if (!waiting) await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(waiting, true, "the miniapp request must reach the shared boundary");
    await client.query("SELECT token FROM sessions WHERE token=$1 FOR UPDATE NOWAIT", [token]);
    await require("../../src/api/admin").deleteUser({ client, user: root, params: { id: String(playerId) } });
    await client.query("COMMIT");
    assert.equal((await operation).status, 401, "deletion revokes the queued cookie before any result is written");
    const game = await gamesRepo.findById(client, match.gameId);
    assert.equal(game.status, "open");
    assert.equal(game.result, null);
  } finally {
    await client.query("ROLLBACK");
    await Promise.allSettled(operation ? [operation] : []);
    await server.close();
    worker.release();
  }
});

test("Swiss redraw uses the automatic draw without saving and excludes locked matches in the active editor", async () => {
  const { tournament, started, params } = await reviewSoloCup(8, { pairingMode: "by_tp" });
  const play = match => tournamentsApi.saveMatchResultAdmin({ client, user: root,
    params: { ...params, matchId: String(match.id) }, body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
  for (const match of started.rounds[0].matches) await play(match);
  const owner = await createUser("Shuffle owner");
  const spectator = await createUser("Shuffle spectator");
  await client.query("UPDATE tournaments SET owner_user_id=$2 WHERE id=$1", [tournament.id, owner.id]);
  const auto = await tournamentsApi.previewNextRoundAdmin({ client, user: root, params });
  const expected = auto.round.matches.map(m => [m.participantAId, m.participantBId]);
  const body = { roundNumber: 2, participantIds: expected.flat().reverse() };
  let viewer = null;
  const server = await require("../helpers/client").startApiServer(require("../../src/http/router").createRouter(
    require("../../src/api/routes"), {
      withClient: fn => fn(client),
      withTransaction: fn => inTransaction(client, () => fn(client)),
      loadUser: async () => viewer
    }));
  const post = data => fetch(`${server.baseUrl}/api/admin/tournaments/${tournament.id}/rounds/shuffle`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data)
  });
  try {
    assert.equal((await post(body)).status, 401);
    viewer = spectator;
    assert.equal((await post(body)).status, 403);
    viewer = owner;
    assert.deepEqual((await (await post(body)).json()).pairs, expected);
    viewer = root;
    assert.equal((await post({ ...body, roundNumber: 3 })).status, 409);
    assert.equal((await post({ ...body, participantIds: [1, 1] })).status, 400);
    assert.equal((await tournamentsApi.getAdmin({ client, user: root, params })).rounds.length, 1);

    const generated = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
    const round = generated.rounds.at(-1);
    const ctx = { client, user: root, params: { ...params, roundId: String(round.id) } };
    const before = await tournamentsApi.getActivePairingsAdmin(ctx);
    await play(round.matches[0]);
    const active = await tournamentsApi.getActivePairingsAdmin(ctx);
    const redraw = { ...body, activeRoundId: round.id, expectedRevision: active.revision };
    assert.equal((await post({ ...redraw, expectedRevision: before.revision })).status, 409);
    assert.equal((await post(redraw)).status, 409);
    const free = active.round.matches.flatMap(m => [m.participantAId, m.participantBId]);
    const result = await post({ ...redraw, participantIds: free });
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).pairs, expected.slice(1));
    assert.deepEqual(await tournamentsApi.getActivePairingsAdmin(ctx), active);
  } finally {
    await server.close();
  }
});

function leaveSwiss(params, participant) {
  const { userId, displayName, isProxy } = participant;
  return tournamentsApi.removeParticipant({ client, user: root, params: { ...params, participantId: String(participant.id) },
    body: { expectedIdentity: { userId, displayName, isProxy } } });
}

function restoreSwiss(params, participant, user = root) {
  return tournamentsApi.restoreParticipant({ client, user, params: { ...params, participantId: String(participant.id) },
    body: { expectedRemovedAt: participant.removedAt } });
}

test("Swiss judge double forfeit keeps both players active and closes the round without a game or Elo", async () => {
  const { tournament, started, params } = await reviewSoloCup(4, { ratingPolicy: "ranked", challengeCreditPolicy: "count" });
  const [match, other] = started.rounds[0].matches;
  const ctx = { client, params: { ...params, matchId: String(match.id) } };
  const payload = m => ({ doubleForfeit: true, expectedMatchRevision: m.resultRevision, expectedGameId: m.gameId });
  const save = (user, body) => tournamentsApi.saveMatchResultAdminRoute({ ...ctx, user, body });
  const player = { id: match.participantA.userId };
  await assert.rejects(save(player, payload(match)), { status: 403 });
  await assert.rejects(tournamentsApi.submitResult({ ...ctx, user: player, body: payload(match) }), { status: 403 });
  await assert.rejects(save(root, { doubleForfeit: true }), { status: 400 });
  await assert.rejects(save(root, { ...payload(match), technicalWinnerId: player.id }), { status: 400 });
  await assert.rejects(save(root, { ...payload(match), expectedGameId: other.gameId }), { status: 409 });

  const played = await save(root, { scores: scores(player.id, match.participantB.userId), expectedMatchRevision: match.resultRevision });
  const rated = played.rounds[0].matches.find(m => m.id === match.id);
  assert.notEqual((await usersRepo.findById(client, player.id)).ratings.combined, 1000);
  await assert.rejects(save(root, payload(match)), { status: 409 });
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(other.id) },
    body: { scores: scores(other.participantA.userId, other.participantB.userId) } });
  const judge = await createUser("Double forfeit judge");
  await client.query("INSERT INTO tournament_judges(tournament_id,user_id,granted_by) VALUES ($1,$2,$3)",
    [tournament.id, judge.id, root.id]);
  const { startApiServer, createClient } = require("../helpers/client");
  const server = await startApiServer(require("../../src/http/router").createRouter(require("../../src/api/routes"), {
    withClient: fn => fn(client), withTransaction: fn => inTransaction(client, () => fn(client)), loadUser: async () => judge
  }));
  try {
    const path = `/api/admin/tournaments/${tournament.id}/matches/${match.id}/result`;
    const response = await createClient(server.baseUrl).post(path, payload(rated));
    assert.equal(response.status, 200, JSON.stringify(response.body));
  } finally { await server.close(); }

  const detail = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  const closed = detail.rounds[0].matches.find(m => m.id === match.id);
  assert.equal(detail.rounds[0].status, "completed");
  assert.deepEqual([closed.status, closed.doubleForfeit, closed.judgeDoubleForfeit], ["completed", true, true]);
  assert.deepEqual([closed.winnerParticipantId, closed.gameId, closed.result, closed.elo], [null, null, null, null]);
  assert.deepEqual(closed.matchPoints, { [match.participantAId]: 0, [match.participantBId]: 0 });
  for (const side of [closed.participantA, closed.participantB]) {
    assert.equal(side.status, "active");
    const row = detail.standings.find(item => item.participantId === side.id);
    assert.deepEqual([row.wins, row.draws, row.losses, row.matchPoints, row.totalVp, row.vpDiff], [0, 0, 1, 0, 0, 0]);
    assert.equal((await usersRepo.findById(client, side.userId)).ratings.combined, 1000);
    assert.deepEqual(await gamesRepo.listCompletedForUser(client, side.userId), []);
  }
  const recalculated = await tournamentsApi.recalculateStandingsAdmin({ client, user: root, params, body: {} });
  assert.deepEqual(recalculated.standings, detail.standings);
  const next = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  const drawn = next.rounds[1].matches.flatMap(m => [m.participantAId, m.participantBId]);
  assert.ok(drawn.includes(match.participantAId) && drawn.includes(match.participantBId));
  await assert.rejects(tournamentsApi.previewMatchResetAdmin({ ...ctx, user: root }), { status: 409 });
  await assert.rejects(tournamentsApi.saveMatchResultAdminRoute({ client, user: root, params: { ...params, matchId: String(other.id) },
    body: payload(detail.rounds[0].matches.find(m => m.id === other.id)) }), { status: 409 });
});

test("Swiss judge double forfeit survives player restoration until explicitly reset", async () => {
  const { started, params } = await reviewSoloCup(4);
  const match = started.rounds[0].matches[0];
  const ctx = { client, user: root, params: { ...params, matchId: String(match.id) } };
  const body = { doubleForfeit: true, expectedMatchRevision: match.resultRevision, expectedGameId: match.gameId };
  await tournamentsApi.saveMatchResultAdminRoute({ ...ctx, body });
  await restoreSwiss(params, (await leaveSwiss(params, match.participantA)).participant);
  const preview = await tournamentsApi.previewMatchResetAdmin(ctx);
  assert.equal(preview.match.judgeDoubleForfeit, true);
  const reset = await tournamentsApi.resetMatchResultAdmin({ ...ctx, body: { expectedRevision: preview.revision, confirmResultsReset: true } });
  const reopened = reset.rounds[0].matches.find(m => m.id === match.id);
  assert.equal(reopened.status, "active");
  assert.ok(reopened.gameId && reopened.gameId !== match.gameId);
  assert.equal(reopened.matchPoints, null);
  assert.ok(reset.standings.every(row => row.losses === 0));
  await assert.rejects(tournamentsApi.saveMatchResultAdminRoute({ ...ctx, body }), { status: 409 });
});

test("Swiss double forfeit closes the unplayed pairing, with two reversible losses and no game or Elo", async () => {
  const { tournament, started, params } = await reviewSoloCup(4);
  const [match, other] = started.rounds[0].matches;
  const matchParams = { ...params, matchId: String(match.id) };
  const get = () => tournamentsApi.getAdmin({ client, user: root, params });
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(other.id) },
    body: { scores: scores(other.participantA.userId, other.participantB.userId) } });
  const played = (await get()).rounds[0].matches[1];
  const a = (await leaveSwiss(params, match.participantA)).participant;
  const single = (await get()).rounds[0].matches[0];
  assert.equal(single.participantA.status, "removed");
  assert.equal(single.participantB.id, match.participantBId);
  assert.equal(single.status, "not_ready");
  assert.equal(single.gameId, null);
  const b = (await leaveSwiss(params, match.participantB)).participant;
  const detail = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  const closed = detail.rounds[0].matches[0];
  assert.equal(detail.rounds[0].status, "completed");
  assert.equal(closed.status, "completed");
  assert.equal(closed.doubleForfeit, true);
  assert.equal(closed.winnerParticipantId, null);
  assert.deepEqual(closed.matchPoints, { [a.id]: 0, [b.id]: 0 });
  assert.equal(closed.gameId, null);
  assert.equal((await client.query("SELECT id FROM games WHERE source_type='tournament_match' AND source_id=$1", [match.id])).rowCount, 0);
  for (const side of [closed.participantA, closed.participantB]) {
    assert.equal(side.status, "removed");
    const row = detail.standings.find(item => item.participantId === side.id);
    assert.deepEqual([row.wins, row.draws, row.losses, row.matchPoints], [0, 0, 1, 0]);
    assert.equal((await usersRepo.findById(client, side.userId)).rating, 1000);
  }
  const recalculated = await tournamentsApi.recalculateStandingsAdmin({ client, user: root, params, body: {} });
  assert.deepEqual(recalculated.standings, detail.standings);
  await assert.rejects(tournamentsApi.previewMatchResetAdmin({ client, user: root, params: matchParams }), { status: 409 });
  await assert.rejects(tournamentsApi.saveMatchResultAdmin({ client, user: root, params: matchParams,
    body: { scores: scores(a.userId, b.userId) } }), { status: 409 });
  await assert.rejects(restoreSwiss(params, { ...a, removedAt: "stale" }), { status: 409 });
  const viewer = await createUser("Returning judge");
  const { startApiServer, createClient } = require("../helpers/client");
  const server = await startApiServer(require("../../src/http/router").createRouter(require("../../src/api/routes"), {
    withClient: fn => fn(client), withTransaction: fn => inTransaction(client, () => fn(client)), loadUser: async () => viewer
  }));
  try {
    const http = createClient(server.baseUrl);
    const path = `/api/admin/tournaments/${tournament.id}/participants/${b.id}/restore`;
    const payload = { expectedRemovedAt: b.removedAt };
    assert.equal((await http.post(path, payload)).status, 403);
    await client.query("INSERT INTO tournament_judges(tournament_id,user_id,granted_by) VALUES ($1,$2,$3)",
      [tournament.id, viewer.id, root.id]);
    const response = await http.post(path, payload);
    assert.equal(response.status, 200, JSON.stringify(response.body));
  } finally { await server.close(); }
  const partial = await get();
  assert.equal(partial.rounds[0].status, "active");
  assert.equal(partial.rounds[0].matches[0].status, "not_ready");
  assert.equal(partial.rounds[0].matches[0].participantA.status, "removed");
  assert.equal(partial.rounds[0].matches[0].participantB.status, "active");
  assert.equal(partial.standings.find(row => row.participantId === a.id).losses, 0);
  await restoreSwiss(params, a);
  await assert.rejects(restoreSwiss(params, a), { status: 409 });
  const restored = await get();
  assert.deepEqual(restored.removedParticipants, []);
  assert.deepEqual(restored.rounds[0].matches[1], played);
  const reopened = restored.rounds[0].matches[0];
  assert.equal(reopened.status, "active");
  assert.equal(reopened.matchPoints, null);
  assert.equal(reopened.id, match.id);
  assert.deepEqual(reopened.mission, match.mission);
  assert.deepEqual((await gamesRepo.findById(client, reopened.gameId)).playerIds, [a.userId, b.userId]);
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: matchParams, body: { scores: scores(a.userId, b.userId) } });
  assert.equal((await get()).rounds[0].status, "completed");
});

test("Swiss double forfeit stays in history when a participant returns after another draw", async () => {
  const { started, params } = await reviewSoloCup(6);
  const [match, ...others] = started.rounds[0].matches;
  const b = (await leaveSwiss(params, match.participantB)).participant;
  const a = (await leaveSwiss(params, match.participantA)).participant;
  for (const m of others) await tournamentsApi.saveMatchResultAdmin({ client, user: root,
    params: { ...params, matchId: String(m.id) }, body: { scores: scores(m.participantA.userId, m.participantB.userId) } });
  const next = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  const draw = next.rounds[1];
  assert.ok(draw.matches.every(m => ![m.participantAId, m.participantBId].some(id => [a.id, b.id].includes(id))));
  await restoreSwiss(params, a);
  const current = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.deepEqual(current.rounds[1], draw);
  assert.equal(current.rounds[0].matches[0].doubleForfeit, true);
  assert.equal(current.standings.find(row => row.participantId === a.id).losses, 1);
  assert.equal(current.participants.find(p => p.id === a.id).status, "active");
  for (const m of draw.matches) await tournamentsApi.saveMatchResultAdmin({ client, user: root,
    params: { ...params, matchId: String(m.id) }, body: { scores: scores(m.participantA.userId, m.participantB.userId) } });
  const third = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  assert.ok(third.rounds[2].matches.some(m => [m.participantAId, m.participantBId].includes(a.id)));
});

async function vacateLegacySeat(params, match, seat) {
  const matchesRepo = require("../../src/db/repositories/tournament-matches");
  const before = await matchesRepo.findById(client, match.id);
  const id = before[seat];
  await leaveSwiss(params, match.participantAId === id ? match.participantA : match.participantB);
  const after = await matchesRepo.update(client, match.id, { [seat]: null });
  await client.query("UPDATE tournament_audit_events SET metadata=$1 WHERE event_type='participant_remove' AND entity_id=$2",
    [{ changedMatches: [{ before, after }] }, id]);
  return after;
}

test("Swiss removal migration restores a cleaned-up empty match once and leaves other results intact", async () => {
  const { started, params } = await reviewSoloCup(4);
  const [match, other] = started.rounds[0].matches;
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(other.id) },
    body: { scores: scores(other.participantA.userId, other.participantB.userId) } });
  await vacateLegacySeat(params, match, "participantBId");
  const empty = await vacateLegacySeat(params, match, "participantAId");
  const repo = require("../../src/db/repositories/tournament-matches");
  const played = await repo.findById(client, other.id);
  await repo.remove(client, match.id);
  await client.query("UPDATE tournament_rounds SET status='completed', completed_at=NOW() WHERE id=$1", [empty.roundId]);
  const event = await require("../../src/db/repositories/tournament-audit-events").insert(client, {
    tournamentId: empty.tournamentId, entityType: "round", entityId: empty.roundId, eventType: "round_pairings_edit",
    before: { matches: [empty, played] }, after: { status: "completed", matches: [played] },
    metadata: { reason: "requested_empty_pairing_removal", removedMatchIds: [empty.id] }
  });
  const repair = require("../../src/db/migrations/232_swiss_double_forfeit");
  const apply = () => inTransaction(client, () => repair.up(client));
  await apply();
  assert.equal(await repo.findById(client, match.id), null);
  await client.query(`UPDATE tournament_audit_events SET metadata=metadata || '{"source":"server_maintenance"}' WHERE id=$1`, [event.id]);
  await apply();
  await apply();
  const restored = await repo.findById(client, match.id);
  assert.equal(restored.doubleForfeit, true);
  assert.deepEqual([restored.participantAId, restored.participantBId], [match.participantAId, match.participantBId]);
  assert.deepEqual(restored.matchPoints, { [match.participantAId]: 0, [match.participantBId]: 0 });
  assert.equal(restored.gameId, null);
  assert.equal(restored.bracketPosition, empty.bracketPosition);
  assert.deepEqual(restored.mission, empty.mission);
  assert.deepEqual(await repo.findById(client, other.id), played);
  const detail = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.equal(detail.rounds[0].status, "completed");
  assert.equal(detail.rounds[0].matches.length, 2);
  for (const id of [match.participantAId, match.participantBId]) {
    assert.equal(detail.standings.find(s => s.participantId === id).losses, 1);
  }
});

test("Swiss removal migration recovers only current, unchanged vacancies from the removal log", async () => {
  const { started, params } = await reviewSoloCup(6);
  const [both, single, edited] = started.rounds[0].matches;
  const vacate = (match, seat) => vacateLegacySeat(params, match, seat);
  await vacate(both, "participantBId");
  await vacate(both, "participantAId");
  await vacate(single, "participantAId");
  await vacate(edited, "participantBId");
  await client.query("UPDATE tournament_matches SET updated_at=updated_at+interval '1 minute' WHERE id=$1", [edited.id]);
  const repair = require("../../src/db/migrations/232_swiss_double_forfeit");
  await inTransaction(client, () => repair.up(client));
  const { rounds } = await tournamentsApi.getAdmin({ client, user: root, params });
  const [first, second, third] = rounds[0].matches;
  assert.equal(first.doubleForfeit, true);
  assert.deepEqual([first.participantAId, first.participantBId], [both.participantAId, both.participantBId]);
  assert.equal(second.participantAId, single.participantAId);
  assert.equal(second.status, "not_ready");
  assert.equal(third.participantBId, null);
  assert.equal(rounds[0].status, "active");
});

test("Swiss restore preserves a manual reassignment and refuses a duplicate account or a closed event", async () => {
  const { started, params } = await reviewSoloCup(4);
  const [first, second] = started.rounds[0].matches;
  const a = (await leaveSwiss(params, first.participantA)).participant;
  const b = (await leaveSwiss(params, second.participantB)).participant;
  const ctx = { client, user: root, params: { ...params, roundId: String(first.roundId) } };
  const preview = await tournamentsApi.getActivePairingsAdmin(ctx);
  assert.equal(preview.round.matches[0].participantAId, null);
  await tournamentsApi.updateActivePairingsAdmin({ ...ctx, body: editablePairingBody(preview) });
  const still = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.equal(still.rounds[0].matches[0].participantA.status, "removed");
  const form = editablePairingBody(await tournamentsApi.getActivePairingsAdmin(ctx));
  form.matchups[0].participantAId = second.participantAId;
  form.matchups[1].participantAId = null;
  const edited = await tournamentsApi.updateActivePairingsAdmin({ ...ctx, body: form });
  const original = edited.rounds[0].matches[0];
  await restoreSwiss(params, a);
  const current = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.deepEqual(current.rounds[0].matches[0], original);
  assert.equal(current.rounds[0].matches.length, 1);
  await tournamentsApi.addParticipant({ client, user: root, params, body: { userId: b.userId } });
  await assert.rejects(restoreSwiss(params, b), { status: 409 });
  await client.query("UPDATE tournaments SET status='cancelled' WHERE id=$1", [started.tournament.id]);
  await assert.rejects(restoreSwiss(params, b), { status: 409 });
});

test("Swiss keeps removed players ranked, but only pairs the remaining field", async () => {
  const { started, params } = await reviewSoloCup(6, { pairingMode: "by_tp", tiebreakerOrder: ["vp_diff"] });
  const matches = started.rounds[0].matches;
  for (const [index, match] of matches.entries()) await tournamentsApi.saveMatchResultAdmin({ client, user: root,
    params: { ...params, matchId: String(match.id) }, body: { scores: {
      [match.participantA.userId]: { crit: 4, kill: 3, tac: 3, primary: "crit" },
      [match.participantB.userId]: { crit: 2, kill: index ? 2 : 3, tac: index ? 3 : 4, primary: "crit" }
    } } });
  const before = await tournamentsApi.getAdmin({ client, user: root, params });
  for (const match of matches.slice(0, 2)) {
    const p = match.participantB;
    await tournamentsApi.removeParticipant({ client, user: root, params: { ...params, participantId: String(p.id) },
      body: { expectedIdentity: { userId: p.userId, displayName: p.displayName, isProxy: false } } });
  }
  const view = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.deepEqual(view.standings, before.standings);
  assert.notEqual(view.standingsRevision, before.standingsRevision);
  assert.equal(view.participants.length, 4);
  assert.deepEqual(view.removedParticipants.map(p => p.id), matches.slice(0, 2).map(m => m.participantBId));
  assert.deepEqual(view.standings.map(row => row.rank), [1, 1, 3, 4, 5, 5]);
  const next = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  assert.deepEqual(next.rounds.at(-1).matches.map(m => [m.participantAId, m.participantBId]), [
    [matches[1].participantAId, matches[2].participantAId], [matches[0].participantAId, matches[2].participantBId]
  ]);
});

test("By TP prepares automatic pairings with the fewest rematches once four players have met everyone", async () => {
  const { params } = await reviewSoloCup(4, { pairingMode: "by_tp", swissRoundCount: 4 });
  const playRound = async (view) => {
    for (const match of view.rounds.at(-1).matches.filter(m => !m.isBye)) {
      await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) },
        body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
    }
  };
  let view = await tournamentsApi.getAdmin({ client, user: root, params });
  for (let round = 1; round <= 3; round += 1) {
    await playRound(view);
    if (round < 3) view = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  }
  view = await tournamentsApi.getAdmin({ client, user: root, params });
  const played = new Set(view.rounds.flatMap(round => round.matches)
    .map(m => [m.participantAId, m.participantBId].sort((a, b) => a - b).join("-")));
  assert.equal(played.size, 6, "every pair of the four players has met");

  const preview = await tournamentsApi.previewNextRoundAdmin({ client, user: root, params });
  const proposed = preview.round.matches.filter(m => !m.isBye);
  assert.equal(proposed.length, 2);
  assert.ok(proposed.every(m => m.participantAId && m.participantBId));

  // The judge swaps opponents by hand before generating the round.
  const [first, second] = proposed;
  const matchups = [
    { participantAId: first.participantAId, participantBId: second.participantAId },
    { participantAId: first.participantBId, participantBId: second.participantBId }
  ];
  const next = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: { matchups } });
  assert.deepEqual(next.rounds.at(-1).matches.map(m => [m.participantAId, m.participantBId]),
    matchups.map(m => [m.participantAId, m.participantBId]));
});

test("a roster member's Swap uses personal table losses and preserves the played game's faction", async () => {
  const { params, started, tables } = await reviewTeamCup("shield_sword", false);
  const registration = transactionalApi(require("../../src/api/my-registration"));
  await tournamentsApi.updateAdmin({ client, user: root, params, body: { swapLimit: 1, swapRequiredLosses: 1 } });
  let loser, originalGameId;
  for (const match of started.teamMatches) {
    const paired = await inTransaction(client, () => teamTournamentsApi.manualPairings({ client, user: root,
      params: { ...params, matchId: String(match.id) }, body: { pairings: match.rosterA.members.map((member, index) => ({
        rosterAMemberId: member.id, rosterBMemberId: match.rosterB.members[index].id,
        tableId: match.tableIds[index], mission: match.missions[index].critOp
      })) } }));
    for (const link of paired.teamMatch.games) {
      const [winnerId, loserId] = link.game.playerIds;
      const gameScores = scores(winnerId, loserId);
      gameScores[loserId].faction = "Kasrkin";
      await inTransaction(client, () => teamTournamentsApi.handleGameRequest({ client, user: root,
        params: { id: String(link.gameId) }, body: { scores: gameScores } }, "admin-save"));
      if (loser) continue;
      originalGameId = link.gameId;
      loser = { id: loserId };
      assert.equal((await registration.get({ client, user: { id: winnerId }, params })).swap.canUse, false);
      const form = await registration.get({ client, user: loser, params });
      assert.equal(form.swap.losses, 1);
      const queued = await registration.swap({ client, user: loser, params, body: { version: form.version, factions: ["Kommandos"] } });
      assert.equal(queued.swap.remaining, 0);
      assert.deepEqual(queued.swap.currentFactions, ["Kasrkin"]);
    }
  }
  await tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: { tables } });
  assert.deepEqual((await registration.get({ client, user: loser, params })).factions, ["Kommandos"]);
  const oldGame = await gamesApi.getOne({ client, user: root, params: { id: String(originalGameId) } });
  assert.equal(oldGame.game.result.scores[loser.id].faction, "Kasrkin");
});

for (const pairingType of ["shield_sword", "sword_shield_classic"]) {
  test(`reset cannot invalidate an earlier ${pairingType} round`, async (t) => {
    const { tournament, params, started, tables } = await reviewTeamCup(pairingType, false);
    await tournamentsApi.updateAdmin({ client, user: root, params, body: { tacOpChoice: true } });
    let firstLink;
    // Counts the replays of team Elo and of personal Elo by the row locks each one opens with.
    const replays = { team: 0, personal: 0 };
    const query = client.query.bind(client);
    client.query = (sql, values) => {
      if (/FROM player_teams ORDER BY id FOR UPDATE/.test(String(sql))) replays.team++;
      if (/SELECT id, rating, rating_tts, rating_irl\b.* FROM users\b.* FOR UPDATE/.test(String(sql))) replays.personal++;
      return query(sql, values);
    };
    t.after(() => { client.query = query; });
    for (const match of started.teamMatches) {
      const paired = await inTransaction(client, () => teamTournamentsApi.manualPairings({ client, user: root,
        params: { ...params, matchId: String(match.id) }, body: { pairings: match.rosterA.members.map((a, index) => ({
          rosterAMemberId: a.id, rosterBMemberId: match.rosterB.members[index].id,
          tableId: match.tableIds[index], mission: match.missions[index].critOp
        })) } }));
      firstLink ||= paired.teamMatch.games[0];
      for (const link of paired.teamMatch.games) await inTransaction(client, () => teamTournamentsApi.handleGameRequest({ client, user: root,
        params: { id: String(link.gameId) }, body: { scores: scores(...link.game.playerIds), skipPreMatch: true } }, "admin-save"));
    }
    // Team Elo is replayed once per team match, when its last personal result decides it,
    // and personal Elo once per saved result.
    const personalResults = (await client.query("SELECT count(*)::int AS n FROM games WHERE status='completed'")).rows[0].n;
    assert.deepEqual(replays, { team: started.teamMatches.length, personal: personalResults });
    // Saving the same result again leaves the team result as it was: no team replay.
    await inTransaction(client, () => teamTournamentsApi.handleGameRequest({ client, user: root,
      params: { id: String(firstLink.gameId) }, body: { scores: scores(...firstLink.game.playerIds), skipPreMatch: true } }, "admin-save"));
    assert.deepEqual(replays, { team: started.teamMatches.length, personal: personalResults + 1 });
    await tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: { tables } });
    const before = await tournamentsApi.getAdmin({ client, user: root, params });
    const auditCount = (await client.query("SELECT count(*)::int AS n FROM player_team_audit_events WHERE tournament_id=$1", [tournament.id])).rows[0].n;
    await assert.rejects(inTransaction(client, () => teamTournamentsApi.resetMatchAdmin({ client, user: root,
      params: { ...params, matchId: String(started.teamMatches[0].id) }, body: { confirmResultsReset: true } })), { status: 409 });
    const after = await tournamentsApi.getAdmin({ client, user: root, params });
    assert.deepEqual(after.rounds, before.rounds);
    assert.deepEqual(after.tournamentGames, before.tournamentGames);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM player_team_audit_events WHERE tournament_id=$1", [tournament.id])).rows[0].n, auditCount);

    // A result of an earlier round follows the rule of individual tournaments:
    // the next round was paired from it, so it is corrected only after that round is rolled back.
    const [winnerId, loserId] = firstLink.game.playerIds;
    const correct = () => inTransaction(client, () => teamTournamentsApi.handleGameRequest({ client, user: root,
      params: { id: String(firstLink.gameId) }, body: { scores: scores(loserId, winnerId), skipPreMatch: true } }, "admin-save"));
    const editable = async () => (await gamesApi.getOne({ client, user: root, params: { id: String(firstLink.gameId) } })).game.canEditResult;
    await assert.rejects(correct(), /Roll back later rounds/);
    const locked = await tournamentsApi.getAdmin({ client, user: root, params });
    assert.deepEqual(locked.rounds, before.rounds);
    assert.deepEqual(locked.tournamentGames, before.tournamentGames);
    assert.deepEqual(locked.standings, before.standings);
    assert.equal((await gamesRepo.findById(client, firstLink.gameId)).result.winnerId, winnerId);
    assert.equal(await editable(), false);
    await tournamentsApi.rollbackLatestRoundAdmin({ client, user: root, params });
    assert.equal(await editable(), true);
    assert.equal((await correct()).result.winnerId, loserId);
    // A finished tournament keeps its results, as an individual one does.
    await client.query("UPDATE tournaments SET status='completed' WHERE id=$1", [tournament.id]);
    await assert.rejects(correct(), /not in progress/);
    assert.equal(await editable(), false);
  });
}

for (const phase of ["sword_selection", "environment_selection"]) {
  test(`roster replacement protects selected players during ${phase}`, async () => {
    const { params, started, peopleByRoster } = await reviewTeamCup();
    const match = started.teamMatches[0];
    const context = { client, user: root, params: { ...params, matchId: String(match.id) } };
    for (const [side, result] of [["a", 6], ["b", 1]]) await inTransaction(client, () => teamTournamentsApi.roll({ ...context, body: { side, result, rollRound: 1 } }));
    for (const [side, mission] of [["b", "Secure"], ["a", "Loot"]]) await inTransaction(client, () => teamTournamentsApi.banMission({ ...context, body: { side, mission } }));
    for (const [side, memberId] of [["a", match.rosterA.members[1].id], ["b", match.rosterB.members[1].id]]) {
      await inTransaction(client, () => teamTournamentsApi.selectShield({ ...context, body: { side, memberId } }));
    }
    if (phase === "environment_selection") {
      for (const [side, memberId] of [["a", match.rosterB.members[2].id], ["b", match.rosterA.members[2].id]]) {
        await inTransaction(client, () => teamTournamentsApi.selectSword({ ...context, body: { side, memberId } }));
      }
    }
    const roster = match.rosterA;
    const people = peopleByRoster.get(roster.id);
    const body = { members: [people[0], people[3], people[2]].map(p => ({ userId: p.id, faction: "Kasrkin" })) };
    const before = (await client.query("SELECT * FROM tournament_team_roster_members WHERE roster_id=$1 ORDER BY id", [roster.id])).rows;
    const matchBefore = await require("../../src/db/repositories/team-matches").findById(client, match.id);
    await assert.rejects(inTransaction(client, () => teamTournamentsApi.updateRoster({ client, user: root,
      params: { ...params, rosterId: String(roster.id) }, body })), { status: 409 });
    assert.deepEqual((await client.query("SELECT * FROM tournament_team_roster_members WHERE roster_id=$1 ORDER BY id", [roster.id])).rows, before);
    assert.deepEqual(await require("../../src/db/repositories/team-matches").findById(client, match.id), matchBefore);
    await inTransaction(client, () => teamTournamentsApi.resetMatchAdmin({ ...context, body: { phase: "shield_selection" } }));
    const updated = await inTransaction(client, () => teamTournamentsApi.updateRoster({ client, user: root,
      params: { ...params, rosterId: String(roster.id) }, body }));
    assert.ok(updated.roster.members.some(p => !p.endedAt && p.userId === people[3].id));
    const activeA = updated.roster.members.filter(p => !p.endedAt);
    for (const [side, memberId] of [["a", activeA.find(p => p.slot === 2).id], ["b", match.rosterB.members[1].id]]) {
      await inTransaction(client, () => teamTournamentsApi.selectShield({ ...context, body: { side, memberId } }));
    }
    for (const [side, memberId] of [["a", match.rosterB.members[2].id], ["b", activeA.find(p => p.slot === 3).id]]) {
      await inTransaction(client, () => teamTournamentsApi.selectSword({ ...context, body: { side, memberId } }));
    }
    const steps = [{ side: "a", tableId: match.tableIds[0] }, { side: "b", mission: "Transmission" },
      { side: "b", tableId: match.tableIds[1] }, { side: "a", mission: CRIT_OPS[3] }, { side: "b", mission: CRIT_OPS[4] }];
    for (const [step, body] of steps.entries()) await inTransaction(client, () => teamTournamentsApi.selectEnvironment({ ...context, body: { ...body, step } }));
    const ready = await teamTournamentsApi.getPairingMatch(context);
    assert.equal(ready.teamMatch.games.length, 3);
  });
}

for (const throughRouter of [false, true]) test(`independent tournament results wait before business locks and commit exactly once (${throughRouter ? "HTTP" : "handler"})`, { timeout: 20000 }, async () => {
  const fixtures = [await reviewSoloCup(), await reviewSoloCup()];
  const workers = await Promise.all([pool.connect(), pool.connect()]);
  const pids = (await Promise.all(workers.map(c => c.query("SELECT pg_backend_pid() AS pid")))).map(r => r.rows[0].pid);
  const operations = [];
  let server;
  if (throughRouter) {
    let nextWorker = 0;
    server = await require("../helpers/client").startApiServer(require("../../src/http/router").createRouter(
      require("../../src/api/routes"), {
        withClient: action => action(client),
        withTransaction: action => {
          const worker = workers[nextWorker++];
          return inTransaction(worker, () => action(worker));
        },
        loadUser: async () => root
      }));
  }
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(847362960)");
    for (const [index, worker] of workers.entries()) {
      const match = fixtures[index].started.rounds[0].matches[0];
      const body = { scores: scores(match.participantA.userId, match.participantB.userId), expectedMatchRevision: match.resultRevision };
      const operation = throughRouter
        ? require("../helpers/client").createClient(server.baseUrl).post(
          `/api/admin/tournaments/${fixtures[index].tournament.id}/matches/${match.id}/result`, body
        ).then(response => { assert.equal(response.status, 200, JSON.stringify(response.body)); })
        : inTransaction(worker, () => require("../../src/api/tournaments").saveMatchResultAdmin({ client: worker, user: root,
        params: { ...fixtures[index].params, matchId: String(match.id) },
        body }));
      operation.catch(() => {}); // Collect failures below without an unhandled-rejection race.
      operations.push(operation);
    }
    // Observe the actual PostgreSQL wait, rather than racing arbitrary delays.
    const deadline = Date.now() + 5000;
    let waiting = 0;
    while (waiting < 2 && Date.now() < deadline) {
      const result = await client.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid=ANY($1::int[]) AND wait_event='advisory'", [pids]);
      waiting = result.rows[0].n;
      if (waiting < 2) await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(waiting, 2, "both rating writes must wait at the shared boundary before locking their games/users");
    for (const fixture of fixtures) await client.query("SELECT id FROM tournaments WHERE id=$1 FOR UPDATE NOWAIT", [fixture.tournament.id]);
    await client.query("COMMIT");
    await Promise.all(operations);
    for (const { started } of fixtures) {
      const match = started.rounds[0].matches[0];
      const players = await usersRepo.findByIds(client, [match.participantA.userId, match.participantB.userId]);
      assert.equal(players.find(p => p.id === match.participantA.userId).ratings.combined, 1016);
      assert.equal(players.find(p => p.id === match.participantB.userId).ratings.combined, 984);
      assert.equal((await gamesRepo.findById(client, match.gameId)).status, "completed");
    }
  } finally {
    await client.query("ROLLBACK");
    await Promise.allSettled(operations);
    await server?.close();
    workers.forEach(c => c.release());
  }
});

test("rating replay and result correction commit without a game-user lock inversion", { timeout: 20000 }, async () => {
  const { started, params } = await reviewSoloCup();
  const match = started.rounds[0].matches[0];
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) },
    body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
  const workers = await Promise.all([pool.connect(), pool.connect()]);
  const adminApi = require("../../src/api/admin");
  try {
    await Promise.all([
      inTransaction(workers[0], () => adminApi.saveGameResult({ client: workers[0], user: root,
        params: { id: String(match.gameId) }, body: { scores: scores(match.participantB.userId, match.participantA.userId) } })),
      inTransaction(workers[1], () => adminApi.recalculateGameRating({ client: workers[1], user: root, params: { id: String(match.gameId) } }))
    ]);
    const game = await gamesRepo.findById(client, match.gameId);
    assert.equal(game.result.winnerId, match.participantB.userId);
    const players = await usersRepo.findByIds(client, [match.participantA.userId, match.participantB.userId]);
    assert.equal(players.find(p => p.id === match.participantA.userId).ratings.combined, 984);
    assert.equal(players.find(p => p.id === match.participantB.userId).ratings.combined, 1016);
    await inTransaction(client, () => adminApi.recalculateGameRating({ client, user: root, params: { id: String(match.gameId) } }));
    assert.deepEqual((await usersRepo.findByIds(client, players.map(p => p.id))).map(p => p.ratings), players.map(p => p.ratings));
  } finally { workers.forEach(c => c.release()); }
});

test("upcoming tournaments are ordered by start across public and admin pages", async () => {
  const early = await createPublishedTournament({ name: "December Cup", startsAt: "2026-12-06T10:00:00Z" });
  const late = await createPublishedTournament({ name: "June Cup", startsAt: "2027-06-24T10:00:00Z" });
  const undated = await createPublishedTournament({ name: "Undated Cup" });
  await client.query("UPDATE tournaments SET starts_at=NULL WHERE id=$1", [undated.id]);
  await client.query("UPDATE tournaments SET status='registration_closed' WHERE id=$1", [early.id]);
  for (const list of [tournamentsApi.listPublic, tournamentsApi.listAdmin]) {
    const ids = [];
    for (const page of ["1", "2", "3"]) {
      const result = await list({ client, user: root, query: new URLSearchParams({ page, limit: "1" }) });
      ids.push(result.tournaments[0].id);
    }
    assert.deepEqual(ids, [early.id, late.id, undated.id]);
  }
});

test("my tournaments includes ownership, assigned management and participation with independent pagination", async () => {
  const player = await createUser("My Cup Player");
  const played = await createPublishedTournament({ name: "Played Cup" });
  const participant = await addUserParticipant(played, player);
  const owned = (await tournamentsApi.createAdmin({ client, user: root,
    body: tournamentBody({ name: "Owned Cup" }) })).body.tournament;
  await client.query("UPDATE tournaments SET owner_user_id=$1, status='registration_closed' WHERE id=$2", [player.id, owned.id]);
  const assigned = (await tournamentsApi.createAdmin({ client, user: root,
    body: tournamentBody({ name: "Assigned Cup" }) })).body.tournament;
  await client.query("UPDATE tournaments SET status='in_progress' WHERE id=$1", [assigned.id]);
  const unrelated = await createPublishedTournament({ name: "Unrelated Cup" });
  const user = { ...player, managedTournamentIds: [assigned.id] };
  const mine = (page = 1) => tournamentsApi.listPublic({ client, user,
    query: new URLSearchParams({ scope: "mine", page: String(page), limit: "1" }) });

  const first = await mine();
  assert.equal(first.pagination.total, 3);
  assert.equal(first.pagination.totalPages, 3);
  const ids = [];
  for (let page = 1; page <= 3; page++) ids.push((await mine(page)).tournaments[0].id);
  assert.deepEqual(ids, [assigned.id, owned.id, played.id]);
  assert.ok(!ids.includes(unrelated.id));
  assert.equal((await mine(2)).tournaments[0].viewer.canAdmin, true);

  for (const status of ["withdrawn", "removed"]) {
    await client.query("UPDATE tournament_participants SET status=$1 WHERE id=$2", [status, participant.id]);
    assert.equal((await mine()).pagination.total, 2);
  }
  const adminOnly = await tournamentsApi.listPublic({ client, user: { ...player, isAdmin: true },
    query: new URLSearchParams({ scope: "mine" }) });
  assert.deepEqual(adminOnly.tournaments.map(t => t.id), [owned.id]);
  const publicList = await tournamentsApi.listPublic({ client, user });
  assert.deepEqual(publicList.tournaments.map(t => t.id), [assigned.id, unrelated.id, owned.id, played.id]);
  await assert.rejects(tournamentsApi.listPublic({ client, query: new URLSearchParams({ scope: "mine" }) }),
    /You need to sign in/);
});

test("my tournaments filters finished, cancelled and draft events before pagination for every relationship", async () => {
  const player = await createUser("Status Player");
  const tournament = await createPublishedTournament({ name: "Status Cup" });
  await addUserParticipant(tournament, player);
  const viewers = [root, player, { id: 999999, managedTournamentIds: [tournament.id] }];
  for (const status of ["registration_open", "registration_closed", "in_progress", "completed", "cancelled", "draft"]) {
    await client.query("UPDATE tournaments SET status=$1 WHERE id=$2", [status, tournament.id]);
    const expected = ["registration_open", "registration_closed", "in_progress"].includes(status) ? 1 : 0;
    for (const user of viewers) {
      const result = await tournamentsApi.listPublic({ client, user, query: new URLSearchParams({ scope: "mine", limit: "1" }) });
      assert.equal(result.pagination.total, expected, `${status}: ${user.id}`);
      assert.equal(result.tournaments.length, expected);
    }
    if (["completed", "cancelled"].includes(status)) {
      const publicList = await tournamentsApi.listPublic({ client });
      assert.deepEqual(publicList.tournaments.map(t => t.id), [tournament.id]);
    }
  }
});

test("my tournaments includes team captains and current roster members, excluding withdrawn rosters and private drafts", async () => {
  const players = await Promise.all(["My Captain", "My Member", "My Third"].map(name => createUser(name)));
  const team = await createThreePlayerTeam("My Tournament Team", players);
  const tournament = await createPublishedTournament({ name: "My Team Cup", format: "swiss", participantMode: "team",
    teamSize: 3, pairingType: "shield_sword", swissRoundCount: 1, singleEliminationSize: null });
  const registered = await teamTournamentsApi.registerRoster({ client, user: root,
    params: { id: String(tournament.id) }, body: { teamId: team.id, name: "My Roster", captainUserId: players[0].id,
      members: players.map((player, index) => ({ userId: player.id, faction: ["Kasrkin", "Legionaries", "Novitiates"][index] })) } });
  const rosterId = registered.body.roster.id;
  const mine = user => tournamentsApi.listPublic({ client, user, query: new URLSearchParams({ scope: "mine" }) });
  for (const player of players) assert.deepEqual((await mine(player)).tournaments.map(t => t.id), [tournament.id]);
  for (const status of ["completed", "cancelled"]) {
    await client.query("UPDATE tournaments SET status=$1 WHERE id=$2", [status, tournament.id]);
    for (const player of players) assert.equal((await mine(player)).pagination.total, 0);
  }
  await client.query("UPDATE tournaments SET status='registration_open' WHERE id=$1", [tournament.id]);
  await client.query("UPDATE tournament_team_roster_members SET ended_at=NOW() WHERE roster_id=$1 AND user_id=$2", [rosterId, players[1].id]);
  assert.equal((await mine(players[1])).pagination.total, 0);
  await client.query("UPDATE tournaments SET status='draft' WHERE id=$1", [tournament.id]);
  assert.equal((await mine(players[0])).pagination.total, 0);
  await client.query("UPDATE tournaments SET status='registration_open' WHERE id=$1", [tournament.id]);
  await client.query("UPDATE tournament_team_rosters SET status='withdrawn' WHERE id=$1", [rosterId]);
  assert.equal((await mine(players[0])).pagination.total, 0);
  assert.equal((await mine(players[2])).pagination.total, 0);
});

async function fillSingleEliminationTournament(tournament, currentCount = 0) {
  const fillers = [];
  for (let index = currentCount + 1; index <= 8; index += 1) {
    const user = await createUser(`Filler ${index}`);
    await addUserParticipant(tournament, user);
    fillers.push(user);
  }
  return fillers;
}

async function closeAndStart(tournament) {
  await tournamentsApi.closeRegistration({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  await tournamentsApi.generateNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  return tournamentsApi.startAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
}

function activeMatchForUser(view, userId) {
  return view.rounds[0].matches.find((match) =>
    match.status === "active" &&
    [match.participantA?.userId, match.participantB?.userId].includes(userId)
  );
}

function matchOpponentUserId(match, userId) {
  return match.participantA.userId === userId ? match.participantB.userId : match.participantA.userId;
}

function scores(winnerId, loserId) {
  return {
    [winnerId]: { crit: 6, kill: 6, tac: 6, primary: "crit", faction: "Kasrkin", tacOp: "" },
    [loserId]: { crit: 1, kill: 1, tac: 1, primary: "crit", faction: "Legionaries", tacOp: "" }
  };
}

test("individual publication preserves shared places, all medals and the same ranks on recalculation", async () => {
  const { tournament, started, params } = await reviewSoloCup(4, { swissRoundCount: 1 });
  assert.deepEqual(tournament.tiebreakerOrder, ["head_to_head", "strength_of_schedule", "total_vp", "vp_diff"]);
  for (const match of started.rounds[0].matches) {
    await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) },
      body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
  }
  const { standings, standingsRevision } = await tournamentsApi.getAdmin({ client, user: root, params });
  const participantIds = standings.map(row => row.participantId);
  assert.deepEqual(standings.map(row => row.rank), [1, 1, 3, 3]);
  const published = await tournamentsApi.publishFinalStandingsAdminRoute({ client, user: root, params, body: { participantIds, standingsRevision } });
  assert.deepEqual(published.finalResults, standings);
  const { rows } = await client.query(`SELECT a.place, p.id FROM achievements a
    JOIN achievement_awards w ON w.achievement_id=a.id
    JOIN tournament_participants p ON p.user_id=w.user_id AND p.tournament_id=a.tournament_id
    WHERE a.tournament_id=$1 ORDER BY p.id`, [tournament.id]);
  assert.deepEqual(rows, standings.map(row => ({ place: row.rank, id: row.participantId })).sort((a, b) => a.id - b.id));
  const recalculated = await tournamentsApi.recalculateStandingsAdmin({ client, user: root, params, body: { replacePublished: true, standingsRevision: published.standingsRevision } });
  assert.deepEqual(recalculated.finalResults, published.finalResults);
});

test("a removed Swiss winner retains their place through publication and recalculation", async () => {
  const { tournament, started, params } = await reviewSoloCup(4, { swissRoundCount: 1 });
  for (const match of started.rounds[0].matches) {
    await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) },
      body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
  }
  const before = await tournamentsApi.getAdmin({ client, user: root, params });
  const p = started.rounds[0].matches[0].participantA;
  await tournamentsApi.removeParticipant({ client, user: root, params: { ...params, participantId: String(p.id) },
    body: { expectedIdentity: { userId: p.userId, displayName: p.displayName, isProxy: false } } });
  const participantIds = before.standings.map(row => row.participantId);
  await assert.rejects(tournamentsApi.publishFinalStandingsAdminRoute({ client, user: root, params,
    body: { participantIds, standingsRevision: before.standingsRevision } }), { status: 409 });
  const current = await tournamentsApi.getAdmin({ client, user: root, params });
  const published = await tournamentsApi.publishFinalStandingsAdminRoute({ client, user: root, params,
    body: { participantIds, standingsRevision: current.standingsRevision } });
  assert.deepEqual(published.finalResults, before.standings);
  const recalculated = await tournamentsApi.recalculateStandingsAdmin({ client, user: root, params,
    body: { replacePublished: true, standingsRevision: published.standingsRevision } });
  assert.deepEqual(recalculated.finalResults, before.standings);
  const detail = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  assert.equal(detail.participants.some(player => player.id === p.id), false);
  assert.equal(detail.removedParticipants[0].status, "removed");
  assert.equal(detail.removedParticipants[0].displayName, p.displayName);
  assert.equal(detail.finalResults.find(row => row.participantId === p.id).rank, 1);
  assert.equal(Object.hasOwn(detail.removedParticipants[0], "paid"), false);
  const medals = await client.query(`SELECT a.place FROM achievements a
    JOIN achievement_awards w ON w.achievement_id=a.id WHERE a.tournament_id=$1 AND w.user_id=$2`, [tournament.id, p.userId]);
  assert.deepEqual(medals.rows, [{ place: 1 }]);
});

test("individual Excel export uses persisted results, is admin-only and rejects team events", async () => {
  const { createRouter } = require("../../src/http/router");
  const routes = require("../../src/api/routes");
  const { startApiServer } = require("../helpers/client");
  const { unzipSync, strFromU8 } = require("../../public/studio/vendor/fflate");
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 1, venueMode: "irl", tacOpChoice: true });
  for (const name of ["Альфа", "Браво", "Чарли", "Дельта"]) await addUnregisteredParticipant(tournament, name);
  const started = await closeAndStart(tournament);
  for (const match of started.rounds[0].matches) {
    const preMatch = await require("../../src/api/pre-match").get({ client, user: root, params: { id: match.gameId } });
    assert.equal(preMatch.body.phase, "revealed");
    assert.equal(preMatch.body.mine, null);
    assert.ok(preMatch.body.choices[-match.participantAId].passed && preMatch.body.choices[-match.participantBId].passed);
    await tournamentsApi.saveMatchResultAdmin({ client, user: root,
      params: { id: String(tournament.id), matchId: String(match.id) },
      body: { scores: scores(-match.participantAId, -match.participantBId) }
    });
  }
  const current = await tournamentsApi.getAdmin({ client, user: root, params: { id: String(tournament.id) } });
  const participantIds = current.standings.map(row => row.participantId).reverse();
  const published = await tournamentsApi.publishFinalStandingsAdmin({ client, user: root, params: { id: String(tournament.id) }, body: { participantIds } });
  assert.deepEqual(published.finalResults.map(row => row.rank), [1, 2, 3, 4]);
  let viewer = null;
  const server = await startApiServer(createRouter(routes, {
    withClient: fn => fn(client), withTransaction: fn => fn(client), loadUser: async () => viewer
  }));
  try {
    const url = `${server.baseUrl}/api/admin/tournaments/${tournament.id}/export.xlsx`;
    assert.equal((await fetch(url)).status, 401);
    viewer = await createUser("Export spectator");
    assert.equal((await fetch(url)).status, 403);
    viewer = root;
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.match(response.headers.get("content-disposition"), /attachment;.*\.xlsx/);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
    const first = current.participants.find(p => p.id === participantIds[0]);
    assert.ok(sheet.includes(`<c r="C3" s="0" t="inlineStr"><is><t xml:space="preserve">${first.displayName}</t>`));
    assert.match(sheet, /<c r="B3" s="4" t="b"><v>0<\/v>/);
    assert.match(sheet, /<v>21<\/v>/);
    assert.equal((await fetch(`${server.baseUrl}/api/admin/tournaments/999999/export.xlsx`)).status, 404);
    const team = await tournamentsApi.createAdmin({ client, user: root,
      body: tournamentBody({ name: "Team Cup", participantMode: "team", format: "swiss" }) });
    assert.equal((await fetch(`${server.baseUrl}/api/admin/tournaments/${team.body.tournament.id}/export.xlsx`)).status, 400);
  } finally {
    await server.close();
  }
});

for (const viaAdmin of [false, true]) {
  test(`winner identity collision is handled through ${viaAdmin ? "admin" : "player game"} result submission`, async () => {
    const loser = await createUser("Tony Te Amo");
    const winner = await createUser("corias");
    const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 1, venueMode: "irl" });
    // Deliberately overlap the losing participant ID with the winner's user ID.
    await client.query("SELECT setval('tournament_participants_id_seq', $1, false)", [winner.id]);
    const a = await addUserParticipant(tournament, loser);
    await addUserParticipant(tournament, await createUser("Seed Two"));
    const b = await addUserParticipant(tournament, winner);
    await addUserParticipant(tournament, await createUser("Seed Four"));
    assert.equal(a.id, winner.id);
    const started = await closeAndStart(tournament);
    const match = activeMatchForUser(started, loser.id);
    assert.equal(match.participantAId, a.id);
    assert.equal(match.participantBId, b.id);
    const body = { scores: scores(winner.id, loser.id) };
    if (viaAdmin) {
      await tournamentsApi.saveMatchResultAdmin({ client, user: root,
        params: { id: String(tournament.id), matchId: String(match.id) }, body });
    } else {
      await gamesApi.submitResult({ client, user: winner, params: { id: String(match.gameId) }, body });
    }
    const view = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
    const completed = view.rounds[0].matches.find(row => row.id === match.id);
    assert.equal(completed.status, "completed");
    assert.equal(completed.result.winnerId, winner.id);
    assert.equal(completed.winnerParticipantId, b.id);
    assert.deepEqual(completed.matchPoints, { [a.id]: 0, [b.id]: 3 });
    assert.equal(view.standings.find(row => row.participantId === a.id).wins, 0);
    assert.equal(view.standings.find(row => row.participantId === b.id).wins, 1);
    assert.equal((await gamesRepo.findById(client, match.gameId)).result.winnerId, winner.id);
  });
}

test("single elimination: результат игрока сразу завершает матч и применяет Elo", async () => {
  const alpha = await createUser("Alpha");
  const tournament = await createPublishedTournament();
  await addUserParticipant(tournament, alpha);
  await fillSingleEliminationTournament(tournament, 1);

  const started = await closeAndStart(tournament);
  const match = activeMatchForUser(started, alpha.id);
  assert.ok(match);
  const opponent = await usersRepo.findById(client, matchOpponentUserId(match, alpha.id));

  const openedForMobile = await gamesApi.getOne({ client, user: alpha, params: { id: String(match.gameId) } });
  const submittedThroughGames = await gamesApi.submitResult({
    client,
    user: alpha,
    params: { id: String(match.gameId) },
    body: { scores: scores(alpha.id, opponent.id), expectedResultRevision: openedForMobile.game.resultRevision }
  });
  assert.equal(submittedThroughGames.game.status, "completed");
  const submitted = await tournamentsApi.getAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  const finalMatch = submitted.rounds[0].matches.find((item) => item.id === match.id);
  assert.equal(finalMatch.status, "completed");
  assert.equal(finalMatch.pendingResult, null);

  await assert.rejects(
    () => gamesApi.submitResult({
      client,
      user: alpha,
      params: { id: String(finalMatch.gameId) },
      body: { scores: scores(alpha.id, opponent.id) }
    }),
    /already completed/
  );

  assert.equal(submitted.tournament.status, "in_progress");
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1016);
  assert.equal((await usersRepo.findById(client, opponent.id)).rating, 984);

  assert.equal(finalMatch.result.challengeCredit, true);
  assert.equal(finalMatch.result.confirmedBy, alpha.id);
  assert.equal(finalMatch.elo[alpha.id].delta, 16);

  const linkedGame = await gamesRepo.findById(client, finalMatch.gameId);
  assert.equal(linkedGame.status, "completed");
  assert.equal(linkedGame.sourceType, "tournament_match");
  assert.equal(linkedGame.sourceId, match.id);
  assert.equal(linkedGame.result.winnerId, alpha.id);

  const completedGames = await gamesApi.listCompleted({ client });
  const completedGame = completedGames.games.find((game) => game.id === linkedGame.id);
  assert.ok(completedGame);
  assert.equal(completedGame.status, "completed");
  assert.equal(completedGame.tournament.slug, tournament.slug);
  assert.equal(completedGame.tournamentMatch.id, match.id);
  assert.equal(completedGame.tournamentMatch.status, "completed");

  const resolvedLegacyGame = await gamesApi.getByTournamentMatch({
    client,
    user: alpha,
    params: { matchId: String(match.id) }
  });
  assert.equal(resolvedLegacyGame.game.id, linkedGame.id);
  assert.equal(resolvedLegacyGame.game.tournamentMatch.id, match.id);

  const alphaProfile = await usersApi.profile({
    client,
    user: alpha,
    params: { id: String(alpha.id) }
  });
  assert.equal(alphaProfile.stats.matches, 1);
  assert.equal(alphaProfile.stats.wins, 1);
  assert.equal(alphaProfile.stats.eloDelta, 16);
  assert.equal(alphaProfile.recentGames[0].id, linkedGame.id);
  assert.equal(alphaProfile.recentGames[0].sourceType, "tournament_match");
  assert.equal(alphaProfile.recentGames[0].tournamentMatch.id, match.id);
  assert.equal(alphaProfile.challengeProgress.completedCount, 1);

  const publicPage = await tournamentsApi.getPublic({
    client,
    user: null,
    params: { slug: tournament.slug }
  });
  assert.equal(publicPage.tournament.slug, tournament.slug);
  assert.equal(publicPage.tournament.rulesLink, "https://example.com/tournament-rules.pdf");
  assert.equal(publicPage.tournament.singleEliminationSize, 8);
  assert.equal(publicPage.tournament.viewer.role, "spectator");
});

test("tournament rules are optional and every admin can manage another admin's tournament", async () => {
  const secondAdmin = await createUser("Second Admin", { isAdmin: true });
  const tournament = await createPublishedTournament({
    description: "",
    rulesSummary: "",
    rulesLink: ""
  });

  const updated = await tournamentsApi.updateAdmin({
    client,
    user: secondAdmin,
    params: { id: String(tournament.id) },
    body: { name: "Updated by another admin" }
  });

  assert.equal(updated.tournament.name, "Updated by another admin");
  const adminView = await tournamentsApi.getAdmin({
    client,
    user: secondAdmin,
    params: { id: String(tournament.id) }
  });
  assert.equal(adminView.tournament.ownerUserId, root.id);
  assert.equal(adminView.tournament.name, "Updated by another admin");
});

test("admin can delete a tournament with linked games and replay ratings", async () => {
  const alpha = await createUser("Alpha");
  const tournament = await createPublishedTournament();
  await addUserParticipant(tournament, alpha);
  await fillSingleEliminationTournament(tournament, 1);

  const started = await closeAndStart(tournament);
  const startedGameIds = started.rounds
    .flatMap((round) => round.matches)
    .map((item) => item.gameId)
    .filter(Number.isInteger);
  const match = activeMatchForUser(started, alpha.id);
  const opponent = await usersRepo.findById(client, matchOpponentUserId(match, alpha.id));

  const submitted = await tournamentsApi.submitResult({
    client,
    user: alpha,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(alpha.id, opponent.id) }
  });
  const completedMatch = submitted.rounds[0].matches.find((item) => item.id === match.id);
  assert.equal(completedMatch.status, "completed");
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1016);
  assert.ok(await gamesRepo.findById(client, completedMatch.gameId));

  const deleted = await tournamentsApi.deleteAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });

  assert.equal(deleted.ok, true);
  assert.equal(deleted.deletedGames, startedGameIds.length);
  for (const gameId of startedGameIds) assert.equal(await gamesRepo.findById(client, gameId), null);
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1000);
  assert.equal((await usersRepo.findById(client, opponent.id)).rating, 1000);
  assert.equal((await tournamentsApi.listAdmin({ client })).tournaments.length, 0);
});

test("single elimination activates child matches and closes with the computed standings", async () => {
  const tournament = await createPublishedTournament({
    tiebreakerOrder: ["total_vp", "vp_diff"]
  });
  for (let index = 1; index <= 8; index += 1) {
    await addUserParticipant(tournament, await createUser(`Bracket ${index}`));
  }

  let view = await closeAndStart(tournament);
  const completeActiveMatches = async () => {
    const active = view.rounds
      .flatMap((round) => round.matches)
      .filter((match) => match.status === "active" && !match.isBye);
    for (const match of active) {
      view = await tournamentsApi.saveMatchResultAdmin({
        client,
        user: root,
        params: { id: String(tournament.id), matchId: String(match.id) },
        body: { scores: scores(match.participantA.userId, match.participantB.userId) }
      });
    }
    return active.length;
  };

  assert.equal(await completeActiveMatches(), 4);
  const secondRound = view.rounds.find((round) => round.roundNumber === 2);
  assert.equal(secondRound.status, "active");
  assert.equal(secondRound.matches.length, 2);
  assert.equal(secondRound.matches.every((match) => match.status === "active"), true);
  assert.equal(secondRound.matches.every((match) => match.participantAId && match.participantBId), true);

  assert.equal(await completeActiveMatches(), 2);
  const finalRound = view.rounds.find((round) => round.roundNumber === 3);
  assert.equal(finalRound.status, "active");
  assert.equal(finalRound.matches[0].status, "active");
  assert.equal(Boolean(finalRound.matches[0].participantAId && finalRound.matches[0].participantBId), true);

  assert.equal(await completeActiveMatches(), 1);
  assert.equal(view.tournament.status, "in_progress");
  assert.equal(
    view.rounds.flatMap((round) => round.matches).every((match) => match.status === "completed"),
    true
  );

  const computedOrder = view.standings.map((row) => row.participantId);
  const published = await tournamentsApi.publishFinalStandingsAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { participantIds: computedOrder }
  });

  assert.equal(published.tournament.status, "completed");
  assert.equal(published.tournament.finalResults.length, 8);
  const medals = await client.query("SELECT place, emoji FROM achievements WHERE tournament_id=$1 ORDER BY place", [tournament.id]);
  assert.deepEqual(medals.rows.map((row) => row.emoji), ["🥇", "🥈", "🥉"]);
  const podiumAwards = await client.query(
    "SELECT a.place, p.id AS participant_id FROM achievements a JOIN achievement_awards w ON w.achievement_id=a.id JOIN tournament_participants p ON p.user_id=w.user_id AND p.tournament_id=a.tournament_id WHERE a.tournament_id=$1 ORDER BY p.id", [tournament.id]);
  // Identical semi-final losses leave both players in third place.
  assert.deepEqual(view.standings.map(row => row.rank), [1, 2, 3, 3, 5, 5, 5, 5]);
  assert.deepEqual(podiumAwards.rows,
    view.standings.filter(row => row.rank <= 3).map(row => ({ place: row.rank, participant_id: row.participantId }))
      .sort((a, b) => a.participant_id - b.participant_id));

  assert.deepEqual(
    published.tournament.finalResults.map((row) => row.participantId),
    computedOrder
  );
});

test("unranked tournament сохраняет Approved Ops результат без Elo и challenge-credit", async () => {
  const alpha = await createUser("Alpha");
  const tournament = await createPublishedTournament({
    ratingPolicy: "unranked",
    challengeCreditPolicy: "none"
  });
  await addUserParticipant(tournament, alpha);
  await fillSingleEliminationTournament(tournament, 1);
  const started = await closeAndStart(tournament);
  const match = activeMatchForUser(started, alpha.id);
  const opponent = await usersRepo.findById(client, matchOpponentUserId(match, alpha.id));

  const completed = await tournamentsApi.saveMatchResultAdmin({
    client,
    user: root,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(alpha.id, opponent.id) }
  });

  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1000);
  assert.equal((await usersRepo.findById(client, opponent.id)).rating, 1000);
  const finalMatch = completed.rounds[0].matches.find((item) => item.id === match.id);
  assert.equal(finalMatch.elo, null);
  assert.equal(finalMatch.result.challengeCredit, false);

  const game = await gamesRepo.findById(client, finalMatch.gameId);
  assert.equal(game.result.challengeCredit, false);
});

test("unregistered participant можно привязать к TGTV user, после чего игрок сам отправляет результат", async () => {
  const alpha = await createUser("Alpha");
  const tournament = await createPublishedTournament();
  const unregistered = await addUnregisteredParticipant(tournament, "Unregistered Alpha");
  await fillSingleEliminationTournament(tournament, 1);

  const linked = await tournamentsApi.updateParticipant({
    client,
    user: root,
    params: { id: String(tournament.id), participantId: String(unregistered.id) },
    body: { userId: alpha.id }
  });
  assert.equal(linked.participant.userId, alpha.id);
  assert.equal(linked.participant.displayName, "Alpha");

  const started = await closeAndStart(tournament);
  const match = activeMatchForUser(started, alpha.id);
  assert.ok(match);
  const opponent = await usersRepo.findById(client, matchOpponentUserId(match, alpha.id));

  const completed = await tournamentsApi.submitResult({
    client,
    user: alpha,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(alpha.id, opponent.id) }
  });
  const finalMatch = completed.rounds[0].matches.find((item) => item.id === match.id);
  assert.equal(finalMatch.status, "completed");
  assert.equal(finalMatch.winnerParticipantId, unregistered.id);

  const publicView = await tournamentsApi.getPublic({
    client,
    user: alpha,
    params: { slug: tournament.slug }
  });
  assert.equal(publicView.tournament.viewer.participantId, unregistered.id);
});

test("registered player can submit result against unregistered tournament participant", async () => {
  const alpha = await createUser("Alpha");
  const tournament = await createPublishedTournament();
  const alphaParticipant = await addUserParticipant(tournament, alpha);
  for (const name of ["Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"]) {
    await addUserParticipant(tournament, await createUser(name));
  }
  const unregistered = await addUnregisteredParticipant(tournament, "Walk-in Player");

  const started = await closeAndStart(tournament);
  const match = activeMatchForUser(started, alpha.id);
  assert.ok(match);
  assert.equal(match.participantAId, alphaParticipant.id);
  assert.equal(match.participantBId, unregistered.id);

  const submitted = await tournamentsApi.submitResult({
    client,
    user: alpha,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(alpha.id, -unregistered.id) }
  });
  const submittedMatch = submitted.rounds[0].matches.find((item) => item.id === match.id);
  assert.equal(submittedMatch.status, "completed");
  assert.equal(submittedMatch.result.winnerId, alpha.id);
  assert.ok(Number.isInteger(submittedMatch.gameId));

  const completed = await tournamentsApi.saveMatchResultAdmin({
    client,
    user: root,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(alpha.id, -unregistered.id) }
  });
  const completedMatch = completed.rounds[0].matches.find((item) => item.id === match.id);
  assert.equal(completedMatch.status, "completed");
  assert.equal(completedMatch.gameId, submittedMatch.gameId);
  assert.equal(completedMatch.elo.k, 32);
  assert.equal(completedMatch.elo[-unregistered.id].fixed, true);
  assert.equal(completedMatch.elo[alpha.id].delta, 16);
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1016);

  const completedGames = await gamesApi.listCompleted({ client });
  const tournamentGame = completedGames.games.find((game) => game.id === completedMatch.gameId);
  assert.ok(tournamentGame);
  assert.equal(tournamentGame.status, "completed");
  assert.equal(tournamentGame.result.winnerId, alpha.id);
  assert.equal(tournamentGame.tournament.slug, tournament.slug);
  assert.equal(tournamentGame.tournamentMatch.id, match.id);
  assert.ok(tournamentGame.players.some((player) => player.id === alpha.id));
  assert.ok(tournamentGame.players.some((player) => player.id === -unregistered.id));

  const alphaProfile = await usersApi.profile({
    client,
    user: alpha,
    params: { id: String(alpha.id) }
  });
  assert.equal(alphaProfile.stats.matches, 1);
  assert.equal(alphaProfile.stats.wins, 1);
  assert.equal(alphaProfile.stats.eloDelta, 16);
  assert.equal(alphaProfile.recentGames[0].id, completedMatch.gameId);
  assert.equal(alphaProfile.recentGames[0].tournamentMatch.id, match.id);

  await tournamentsApi.saveMatchResultAdmin({
    client,
    user: root,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(alpha.id, -unregistered.id) }
  });
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1016);

  await tournamentsApi.deleteAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1000);
});

test("один TGTV user не может быть привязан к двум активным участникам одного турнира", async () => {
  const alpha = await createUser("Alpha");
  const tournament = await createPublishedTournament();
  const first = await addUnregisteredParticipant(tournament, "Unregistered Alpha");
  const second = await addUnregisteredParticipant(tournament, "Alpha Stand-in");

  await tournamentsApi.updateParticipant({
    client,
    user: root,
    params: { id: String(tournament.id), participantId: String(first.id) },
    body: { userId: alpha.id }
  });

  await assert.rejects(
    () =>
      tournamentsApi.updateParticipant({
        client,
        user: root,
        params: { id: String(tournament.id), participantId: String(second.id) },
        body: { userId: alpha.id }
      }),
    /already participates/
  );
});

test("закрытие регистрации автоматически уплотняет сиды без изменения порядка", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  const participants = [];
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    participants.push(await addUserParticipant(tournament, await createUser(name)));
  }
  await tournamentsApi.removeParticipant({
    client,
    user: root,
    params: { id: String(tournament.id), participantId: String(participants[1].id) }
  });

  await tournamentsApi.closeRegistration({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });

  const view = await tournamentsApi.getAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.deepEqual(
    view.participants.map((participant) => [participant.id, participant.seed]),
    [
      [participants[0].id, 1],
      [participants[2].id, 2],
      [participants[3].id, 3]
    ]
  );
  assert.deepEqual(view.removedParticipants, []);
  assert.equal(view.standings.some(row => row.participantId === participants[1].id), false);
});

test("администратор может вручную перегенерировать contiguous-сиды до старта", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  const participants = [];
  for (const name of ["Alpha", "Bravo", "Charlie"]) {
    participants.push(await addUserParticipant(tournament, await createUser(name)));
  }
  await tournamentsApi.removeParticipant({
    client,
    user: root,
    params: { id: String(tournament.id), participantId: String(participants[0].id) }
  });

  const regenerated = await tournamentsApi.regenerateSeeds({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });

  assert.deepEqual(
    regenerated.participants.map((participant) => [participant.id, participant.seed]),
    [
      [participants[1].id, 1],
      [participants[2].id, 2]
    ]
  );
});

test("single elimination start requires the selected bracket size", async () => {
  const tournament = await createPublishedTournament();
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"]) {
    await addUserParticipant(tournament, await createUser(name));
  }

  await tournamentsApi.closeRegistration({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });

  await assert.rejects(
    () =>
      tournamentsApi.startAdmin({
        client,
        user: root,
        params: { id: String(tournament.id) }
      }),
    /exactly 8 active participants/
  );
});

test("a TTS tournament switched to IRL can prepare and start without a scheduled date", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2,
    venueMode: "tts",
    startsAt: null
  });
  const context = { client, user: root, params: { id: String(tournament.id) } };
  const updated = await tournamentsApi.updateAdmin({ ...context, body: { venueMode: "irl" } });
  assert.equal(updated.tournament.venueMode, "irl");
  assert.equal(updated.tournament.startsAt, null);
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }
  await tournamentsApi.closeRegistration(context);

  const prepared = await tournamentsApi.generateNextRoundAdmin(context);
  assert.equal(prepared.tournament.status, "registration_closed");
  assert.equal(prepared.rounds[0].status, "not_ready");
  assert.equal(prepared.rounds[0].matches.length, 2);

  const started = await tournamentsApi.startAdmin(context);
  assert.equal(started.tournament.status, "in_progress");
  assert.equal(started.tournament.startsAt, null);
  assert.ok(started.tournament.startedAt);
  assert.equal(started.rounds[0].status, "active");
});

test("preparing the first round preserves its pairings until an explicit tournament start", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }

  await tournamentsApi.closeRegistration({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  await assert.rejects(() => tournamentsApi.startAdmin({ client, user: root, params: { id: String(tournament.id) } }), /Generate the first round/);

  const preview = await tournamentsApi.previewNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(preview.round.roundNumber, 1);
  assert.equal(preview.round.matches.filter((match) => match.status === "active").length, 2);

  const generated = await tournamentsApi.generateNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(generated.rounds.length, 1);
  assert.equal(generated.rounds[0].roundNumber, 1);
  assert.equal(generated.rounds[0].status, "not_ready");
  assert.equal(generated.tournament.status, "registration_closed");
  assert.equal(generated.rounds[0].startedAt, null);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM games")).rows[0].n, 0);
  const started = await tournamentsApi.startAdmin({ client, user: root, params: { id: String(tournament.id) } });
  assert.equal(started.rounds[0].status, "active");
  assert.equal(started.rounds[0].id, generated.rounds[0].id);
  assert.deepEqual(started.rounds[0].matches.map((match) => match.id), generated.rounds[0].matches.map((match) => match.id));
  assert.ok(started.participants.every((participant) => participant.status === "active"));
  assert.equal((await client.query("SELECT count(*)::int AS n FROM games")).rows[0].n, 2);
});

test("Swiss preparation saves removed pair rows without restoring them and preserves a bye", async () => {
  for (const playerCount of [4, 5]) {
    const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2, venueMode: "irl" });
    const context = { client, user: root, params: { id: String(tournament.id) } };
    for (let index = 0; index < playerCount; index++) {
      await addUserParticipant(tournament, await createUser(`Player ${playerCount} ${index}`));
    }
    await tournamentsApi.closeRegistration(context);
    const preview = await tournamentsApi.previewNextRoundAdmin(context);
    const kept = preview.round.matches.find(match => !match.isBye);
    const bye = preview.round.matches.find(match => match.isBye);
    const matchups = preview.round.matches.filter(match => match === kept || match.isBye).map(match => match.isBye ? {} : {
      participantAId: kept.participantAId, participantBId: kept.participantBId
    });
    const saved = await tournamentsApi.generateNextRoundAdmin({ ...context, body: { matchups } });
    const matches = saved.rounds[0].matches;
    assert.equal(matches.length, bye ? 2 : 1);
    const pair = matches.find(match => !match.isBye);
    assert.deepEqual([pair.participantAId, pair.participantBId], [kept.participantAId, kept.participantBId]);
    assert.equal(saved.participants.length, playerCount);
    if (bye) {
      assert.equal(matches.find(match => match.isBye).participantAId, bye.participantAId);
      assert.equal(matches.find(match => match.isBye).bracketPosition,1);
    }
    const reopened = await tournamentsApi.previewNextRoundAdmin(context);
    assert.equal(reopened.round.matches.length, matches.length);
    await assert.rejects(() => tournamentsApi.generateNextRoundAdmin({ ...context, body: { matchups: [] } }), /at least one pairing/);
  }
});

test("round setup rejects duplicate players and Empty really frees a pairing slot", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }
  await tournamentsApi.closeRegistration({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  const preview = await tournamentsApi.previewNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  const duplicateMatchups = preview.round.matches.map((match) => ({
    participantAId: match.participantAId,
    participantBId: match.participantBId
  }));
  duplicateMatchups[1].participantAId = duplicateMatchups[0].participantAId;

  await assert.rejects(
    () => tournamentsApi.generateNextRoundAdmin({
      client,
      user: root,
      params: { id: String(tournament.id) },
      body: { matchups: duplicateMatchups }
    }),
    /Each player can appear only once/
  );

  const generated = await tournamentsApi.generateNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: {
      matchups: preview.round.matches.map((match, index) => ({
        participantAId: index === 0 ? "" : match.participantAId,
        participantBId: match.participantBId
      }))
    }
  });
  const firstMatch = generated.rounds[0].matches.find((match) => match.bracketPosition === 1);
  assert.equal(firstMatch.participantAId, null);
  assert.equal(firstMatch.status, "not_ready");
});

test("single elimination participant list is capped by bracket size", async () => {
  const tournament = await createPublishedTournament();
  await fillSingleEliminationTournament(tournament, 0);
  const extra = await createUser("Extra");

  await assert.rejects(
    () => addUserParticipant(tournament, extra),
    (err) => err.status === 409 && /limited to 8 participants/.test(err.message)
  );
});

test("Swiss tournament accepts arbitrary positive round count", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 100
  });
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }

  const started = await closeAndStart(tournament);

  assert.equal(started.tournament.swissRoundCount, 100);
  assert.equal(started.rounds.length, 1);
  assert.equal(started.rounds[0].roundNumber, 1);
});

test("public tournament list includes participant and round summary counts", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }

  let list = await tournamentsApi.listPublic({ client });
  let listed = list.tournaments.find((item) => item.id === tournament.id);
  assert.equal(listed.participantCount, 4);
  assert.equal(listed.roundCount, 0);

  await closeAndStart(tournament);
  list = await tournamentsApi.listPublic({ client });
  listed = list.tournaments.find((item) => item.id === tournament.id);
  assert.equal(listed.participantCount, 4);
  assert.equal(listed.roundCount, 1);
});

test("withdrawn tournament participants are hidden from rosters and counts", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  const alpha = await createUser("Alpha");
  const bravo = await createUser("Bravo");

  await addUserParticipant(tournament, alpha);
  await tournamentsApi.join({
    client,
    user: bravo,
    params: { id: String(tournament.id) },
    body: { faction: "Kasrkin" }
  });
  await tournamentsApi.withdraw({
    client,
    user: bravo,
    params: { id: String(tournament.id) }
  });

  const publicView = await tournamentsApi.getPublic({
    client,
    user: bravo,
    params: { slug: tournament.slug }
  });
  assert.deepEqual(publicView.participants.map((participant) => participant.displayName), ["Alpha"]);
  assert.equal(publicView.standings.length, 1);
  assert.equal(publicView.tournament.viewer.participantId, null);

  const adminView = await tournamentsApi.getAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.deepEqual(adminView.participants.map((participant) => participant.displayName), ["Alpha"]);

  const list = await tournamentsApi.listPublic({ client });
  const listed = list.tournaments.find((item) => item.id === tournament.id);
  assert.equal(listed.participantCount, 1);
});

test("two new Swiss players start a game immediately without changing existing pairings or a replacement", async () => {
  const { tournament, started, params } = await reviewSoloCup(4, { venueMode: "tts" });
  const [played, open] = started.rounds[0].matches;
  const deadline = "2027-01-15T14:00:00.000Z";
  await tournamentsApi.updateRoundDeadlineAdmin({ client, user: root,
    params: { ...params, roundId: String(open.roundId) }, body: { endsAt: deadline, expectedEndsAt: null } });
  const score = match => tournamentsApi.saveMatchResultAdmin({ client, user: root,
    params: { ...params, matchId: String(match.id) },
    body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
  await score(played);
  const first = await addUserParticipant(tournament, await createUser("Late One"));
  assert.equal(first.status, "pending_placement");
  const replacement = await createUser("Replacement");
  await tournamentsApi.updateParticipant({ client, user: root, params: { ...params, participantId: String(open.participantAId) },
    body: { userId: replacement.id } });
  const before = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.equal(before.rounds[0].matches.length, 2);
  assert.equal(before.rounds[0].matches[1].participantA.userId, replacement.id);
  assert.equal(before.rounds[0].matches[1].gameId, open.gameId);
  assert.equal(before.participants.find(p => p.id === first.id).status, "pending_placement");

  const second = await addUserParticipant(tournament, await createUser("Late Two"));
  assert.equal(second.status, "active");
  const current = await tournamentsApi.getAdmin({ client, user: root, params });
  const [round] = current.rounds;
  assert.equal(current.rounds.length, 1);
  assert.equal(round.metadata.endsAt, deadline);
  assert.deepEqual(round.metadata.activatedParticipantIds, [first.id, second.id]);
  assert.equal(round.matches.length, 3);
  assert.deepEqual(round.matches.slice(0, 2), before.rounds[0].matches);
  const pair = round.matches[2];
  assert.equal(pair.status, "active");
  assert.equal(pair.roundNumber, 1);
  assert.equal(pair.roundId, open.roundId);
  assert.deepEqual([pair.participantAId, pair.participantBId], [first.id, second.id]);
  assert.deepEqual((await gamesRepo.findById(client, pair.gameId)).playerIds, [first.userId, second.userId]);
  for (const player of [first, second]) {
    const placed = current.participants.find(p => p.id === player.id);
    assert.equal(placed.status, "active");
    assert.ok(placed.placedAt);
    assert.equal(current.standings.find(row => row.participantId === player.id).matchPoints, 0);
  }
  assert.equal((await score(round.matches[1])).rounds[0].status, "active");
  const finished = await score(pair);
  assert.equal(finished.rounds[0].status, "completed");
  assert.equal(finished.standings.find(row => row.participantId === first.id).matchPoints, 3);
  await assert.rejects(addUnregisteredParticipant(tournament, "Between rounds"), { status: 409 });
  const next = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  const seats = next.rounds[1].matches.flatMap(m => [m.participantAId, m.participantBId]);
  for (const player of [first, second]) assert.equal(seats.filter(id => id === player.id).length, 1);
});

test("new Swiss pairs can join the final active round and get separate tables without changing the bye", async () => {
  const { tournament, started, params } = await reviewSoloCup(5, { venueMode: "irl", swissRoundCount: 1 });
  const first = await addUnregisteredParticipant(tournament, "New guest");
  const second = await addUserParticipant(tournament, await createUser("New player"));
  const third = await addUnregisteredParticipant(tournament, "Third guest");
  const fourth = await addUnregisteredParticipant(tournament, "Fourth guest");
  const view = await tournamentsApi.getAdmin({ client, user: root, params });
  const [round] = view.rounds;
  assert.deepEqual(round.matches.slice(0, 3), started.rounds[0].matches);
  assert.deepEqual(round.matches.slice(3).map(m => [m.participantAId, m.participantBId]),
    [[first.id, second.id], [third.id, fourth.id]]);
  assert.deepEqual(round.metadata.activatedParticipantIds, [first.id, second.id, third.id, fourth.id]);
  const games = round.matches.filter(m => !m.isBye);
  assert.ok(games.every(m => m.gameId && m.tableId && m.status === "active"));
  assert.equal(new Set(games.map(m => m.tableId)).size, games.length);
});

test("a single unpaired Swiss entrant remains eligible for the next generated round", async () => {
  const users = [];
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta", "Echo"]) {
    users.push(await createUser(name));
  }
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2,
    tiebreakerOrder: ["total_vp", "vp_diff"]
  });
  for (const person of users.slice(0, 4)) await addUserParticipant(tournament, person);

  const started = await closeAndStart(tournament);
  const firstRound = started.rounds[0];
  const firstRoundParticipantIds = firstRound.matches.flatMap((match) =>
    [match.participantAId, match.participantBId].filter(Boolean)
  );

  const late = await addUserParticipant(tournament, users[4]);
  assert.equal(late.status, "pending_placement");
  assert.equal(firstRoundParticipantIds.includes(late.id), false);

  let view = started;
  for (const match of firstRound.matches.filter((item) => item.status === "active")) {
    view = await tournamentsApi.saveMatchResultAdmin({
      client,
      user: root,
      params: { id: String(tournament.id), matchId: String(match.id) },
      body: {
        scores: scores(match.participantA.userId, match.participantB.userId)
      }
    });
  }

  assert.equal(view.tournament.status, "in_progress");
  assert.equal(view.rounds.length, 1);
  assert.equal(view.rounds[0].status, "completed");
  assert.equal(view.participants.find((participant) => participant.id === late.id).status, "pending_placement");

  view = await tournamentsApi.generateNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });

  assert.equal(view.tournament.status, "in_progress");
  assert.equal(view.rounds.length, 2);
  const secondRound = view.rounds.find((round) => round.roundNumber === 2);
  const secondRoundParticipantIds = secondRound.matches.flatMap((match) =>
    [match.participantAId, match.participantBId].filter(Boolean)
  );
  const placedLate = view.participants.find((participant) => participant.id === late.id);
  assert.equal(placedLate.status, "active");
  assert.equal(secondRoundParticipantIds.includes(late.id), true);
});

test("Swiss bulk add is blocked after tournament start", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }

  await closeAndStart(tournament);
  const late = await addUserParticipant(tournament, await createUser("Echo"));
  assert.equal(late.status, "pending_placement");

  await assert.rejects(
    () => tournamentsApi.bulkParticipants({
      client,
      user: root,
      params: { id: String(tournament.id) },
      body: { names: "Foxtrot\nGolf" }
    }),
    (err) => err.status === 409 && /Bulk add is available only before tournament start/.test(err.message)
  );
});

test("Swiss late participant can be removed before placement after tournament start", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  const users = [];
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta", "Echo"]) {
    users.push(await createUser(name));
  }
  for (const person of users.slice(0, 4)) await addUserParticipant(tournament, person);

  const started = await closeAndStart(tournament);
  const activeParticipant = started.participants.find((participant) => participant.userId === users[0].id);
  const late = await addUserParticipant(tournament, users[4]);

  assert.equal(late.status, "pending_placement");

  const removed = await tournamentsApi.removeParticipant({
    client,
    user: root,
    params: { id: String(tournament.id), participantId: String(late.id) }
  });
  assert.equal(removed.participant.status, "removed");

  const view = await tournamentsApi.getAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(view.participants.some((participant) => participant.id === late.id), false);
  assert.equal(view.standings.some(row => row.participantId === late.id), false);

  await assert.rejects(
    () =>
      tournamentsApi.removeParticipant({
        client,
        user: root,
        params: { id: String(tournament.id), participantId: String(activeParticipant.id) }
      }),
    (err) => err.status === 409 && /Participant changed/.test(err.message)
  );
});

test("admin can edit a completed Swiss match before generating the next round", async () => {
  const alpha = await createUser("Alpha");
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  await addUserParticipant(tournament, alpha);
  for (const name of ["Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }

  const started = await closeAndStart(tournament);
  const match = activeMatchForUser(started, alpha.id);
  const opponent = await usersRepo.findById(client, matchOpponentUserId(match, alpha.id));

  const saved = await tournamentsApi.saveMatchResultAdmin({
    client,
    user: root,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(alpha.id, opponent.id) }
  });
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1016);
  assert.equal((await usersRepo.findById(client, opponent.id)).rating, 984);
  const savedMatch = saved.rounds[0].matches.find((item) => item.id === match.id);
  const savedGame = await gamesRepo.findById(client, savedMatch.gameId);
  assert.equal(savedGame.result.winnerId, alpha.id);

  const edited = await tournamentsApi.saveMatchResultAdmin({
    client,
    user: root,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(opponent.id, alpha.id) }
  });

  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 984);
  assert.equal((await usersRepo.findById(client, opponent.id)).rating, 1016);
  const finalMatch = edited.rounds[0].matches.find((item) => item.id === match.id);
  assert.equal(finalMatch.status, "completed");
  assert.equal(finalMatch.winnerParticipantId, match.participantA.userId === opponent.id ? match.participantAId : match.participantBId);
  assert.equal(finalMatch.elo[alpha.id].delta, -16);

  const editedGame = await gamesRepo.findById(client, finalMatch.gameId);
  assert.equal(editedGame.result.winnerId, opponent.id);
  assert.equal(editedGame.elo[alpha.id].delta, -16);

  const alphaProfile = await usersApi.profile({
    client,
    user: alpha,
    params: { id: String(alpha.id) }
  });
  assert.equal(alphaProfile.stats.matches, 1);
  assert.equal(alphaProfile.stats.wins, 0);
  assert.equal(alphaProfile.stats.losses, 1);
  assert.equal(alphaProfile.stats.eloDelta, -16);
  assert.equal(alphaProfile.recentGames[0].result.winnerId, opponent.id);
  assert.equal(alphaProfile.challengeProgress.completedCount, 0);

  const opponentProfile = await usersApi.profile({
    client,
    user: opponent,
    params: { id: String(opponent.id) }
  });
  assert.equal(opponentProfile.stats.wins, 1);
  assert.equal(opponentProfile.challengeProgress.completedCount, 1);
});

test("admin tournament match edit replays Elo for later completed games", async () => {
  const alpha = await createUser("Alpha");
  const laterOpponent = await createUser("Outside");
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2
  });
  await addUserParticipant(tournament, alpha);
  for (const name of ["Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }

  const started = await closeAndStart(tournament);
  const match = activeMatchForUser(started, alpha.id);
  const opponent = await usersRepo.findById(client, matchOpponentUserId(match, alpha.id));

  const saved = await tournamentsApi.saveMatchResultAdmin({
    client,
    user: root,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(alpha.id, opponent.id) }
  });
  // The later challenge must fall within this same Elo period. The game ID
  // breaks ties when both submissions use this transaction's timestamp.
  assert.ok(saved.rounds[0].matches.find((item) => item.id === match.id).gameId);

  const laterGame = await gamesRepo.insert(client, {
    challengeId: null,
    approvedOpsId: "approved-ops-2025",
    playerIds: [alpha.id, laterOpponent.id]
  });
  await gamesApi.submitResult({
    client,
    user: alpha,
    params: { id: String(laterGame.id) },
    body: { scores: scores(alpha.id, laterOpponent.id) }
  });
  await gamesApi.respondToResult({
    client,
    user: laterOpponent,
    params: { id: String(laterGame.id), action: "confirm-result" }
  });

  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1031);
  assert.equal((await gamesRepo.findById(client, laterGame.id)).elo[alpha.id].delta, 15);

  const edited = await tournamentsApi.saveMatchResultAdmin({
    client,
    user: root,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(opponent.id, alpha.id) }
  });
  const editedMatch = edited.rounds[0].matches.find((item) => item.id === match.id);
  const tournamentGame = await gamesRepo.findById(client, editedMatch.gameId);
  const replayedLaterGame = await gamesRepo.findById(client, laterGame.id);

  assert.equal(tournamentGame.elo[alpha.id].delta, -16);
  assert.equal(editedMatch.elo[alpha.id].delta, -16);
  assert.equal(replayedLaterGame.elo[alpha.id].before, 984);
  assert.equal(replayedLaterGame.elo[alpha.id].delta, 17);
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1001);
  assert.equal((await usersRepo.findById(client, opponent.id)).rating, 1016);
  assert.equal((await usersRepo.findById(client, laterOpponent.id)).rating, 983);
});

test("api me replaces an active tournament card with its completed Game after submit", async () => {
  const alpha = await createUser("Alpha");
  const tournament = await createPublishedTournament();
  await addUserParticipant(tournament, alpha);
  await fillSingleEliminationTournament(tournament, 1);

  const started = await closeAndStart(tournament);
  const match = activeMatchForUser(started, alpha.id);
  const opponent = await usersRepo.findById(client, matchOpponentUserId(match, alpha.id));

  const activeSummary = await authApi.me({ client, user: alpha });
  const activeCards = activeSummary.games.filter((game) => game.sourceType === "tournament_match");
  assert.equal(activeCards.length, 1);
  assert.equal(activeCards[0].sourceId, match.id);
  assert.equal(activeCards[0].status, "open");
  assert.equal(activeCards[0].tournament.name, "August Cup");
  assert.equal(activeCards[0].tournamentMatch.roundNumber, match.roundNumber);
  assert.ok(activeCards[0].players.some((player) => player.id === alpha.id));

  await tournamentsApi.submitResult({
    client,
    user: alpha,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: { scores: scores(alpha.id, opponent.id) }
  });

  const completedSummary = await authApi.me({ client, user: alpha });
  const completedCards = completedSummary.games.filter((game) => game.sourceType === "tournament_match");
  assert.equal(completedCards.length, 1);
  assert.equal(completedCards[0].sourceId, match.id);
  assert.equal(completedCards[0].status, "completed");
  assert.equal(completedCards[0].pendingResult, null);
});

test("table map pools save their last layout and keep the selected edition on reload", async () => {
  const tournament = await createPublishedTournament({ venueMode: "irl" });
  const context = { client, user: root, params: { id: String(tournament.id) } };
  for (const [killzone, deployment, edition] of [
    ["Volkus Any", 18, "Volkus 2026"], ["Tomb World Any", 12, "Tomb World 2026"]
  ]) {
    const added = await tournamentsApi.addTableAdmin({ ...context, body: { killzone, deployment } });
    const view = await tournamentsApi.getAdmin(context);
    const saved = view.tables.find(table => table.id === added.body.table.id);
    assert.equal(saved.killzone, killzone);
    const map = require("../../public/map-catalog").find(saved);
    assert.equal(map.set, edition);
    assert.equal(map.number, "6");
  }
});

test("IRL Swiss tournament stores season, manages tables, and uses round setup payload", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2,
    seasonId: "2026-q2-dataslate",
    venueMode: "irl"
  });
  const players = [];
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    const user = await createUser(name);
    players.push(user);
    await addUserParticipant(tournament, user);
  }

  const firstTable = await tournamentsApi.addTableAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { tableNumber: 1, killzone: "Volkus", deployment: 1 }
  });
  const secondTable = await tournamentsApi.addTableAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { tableNumber: 2, killzone: "Gallowdark", deployment: 2 }
  });

  const context = { client, user: root, params: { id: String(tournament.id) } };
  await tournamentsApi.closeRegistration(context);
  const prepared = await tournamentsApi.generateNextRoundAdmin({
    ...context,
    body: { mission: { critOp: "Loot" } }
  });
  const tableContext = {
    ...context,
    params: { ...context.params, tableId: String(firstTable.body.table.id) }
  };
  await tournamentsApi.updateTableAdmin({
    ...tableContext,
    body: { killzone: "Tomb World", deployment: 4 }
  });
  const savedRound = (await tournamentsApi.getAdmin(context)).rounds[0];
  const pairings = (round) => round.matches.map(({ id, participantAId, participantBId, tableId }) =>
    ({ id, participantAId, participantBId, tableId }));
  assert.equal(savedRound.id, prepared.rounds[0].id);
  assert.equal(savedRound.status, "not_ready");
  assert.deepEqual(pairings(savedRound), pairings(prepared.rounds[0]));
  for (const match of savedRound.matches) {
    const previous = prepared.rounds[0].matches.find(item => item.id === match.id);
    assert.deepEqual(match.mission, match.tableId === firstTable.body.table.id
      ? { ...previous.mission, killzone: "Tomb World", layout: 4 }
      : previous.mission);
  }

  let view = await tournamentsApi.startAdmin(context);
  assert.equal(view.tournament.seasonId, "2026-q2-dataslate");
  assert.equal(view.tournament.venueMode, "irl");
  assert.equal(view.tables.length, 2);
  assert.deepEqual(view.rounds[0].matches.map((match) => match.table?.tableNumber).sort(), [1, 2]);
  assert.deepEqual(pairings(view.rounds[0]), pairings(savedRound));
  assert.deepEqual(view.rounds[0].matches.map((match) => match.mission?.layout).sort(), [2, 4]);
  assert.ok(view.rounds[0].matches.every(match => match.mission.critOp === "Loot" && match.gameId));

  await tournamentsApi.updateTableAdmin({
    ...tableContext,
    body: { killzone: "Tomb World", deployment: 5 }
  });
  view = await tournamentsApi.getAdmin(context);
  assert.equal(view.rounds[0].matches.find(match => match.tableId === firstTable.body.table.id).mission.layout, 4);

  for (const match of view.rounds[0].matches.filter((item) => item.status === "active")) {
    view = await tournamentsApi.saveMatchResultAdmin({
      client,
      user: root,
      params: { id: String(tournament.id), matchId: String(match.id) },
      body: {
        scores: scores(match.participantA.userId, match.participantB.userId),
        killzone: match.mission
      }
    });
  }

  assert.equal(view.tournamentGames.length, 2);
  assert.equal(view.tournamentGames.every((game) => game.venueMode === "irl"), true);
  const venueRatings = await usersRepo.findByIds(client, players.map((player) => player.id));
  assert.equal(venueRatings.every((player) => player.ratings.tts === 1000), true);
  assert.equal(venueRatings.some((player) => player.ratings.irl !== 1000), true);
  assert.equal(venueRatings.some((player) => player.ratings.combined !== 1000), true);
  const preview = await tournamentsApi.previewNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(preview.round.roundNumber, 2);
  assert.equal(preview.tables.length, 2);

  view = await tournamentsApi.generateNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: {
      mission: { critOp: "Loot" },
      matchups: preview.round.matches.map((match, index) => ({
        participantAId: match.participantAId,
        participantBId: match.participantBId,
        tableId: index === 0 ? secondTable.body.table.id : firstTable.body.table.id
      }))
    }
  });

  const secondRound = view.rounds.find((round) => round.roundNumber === 2);
  assert.equal(secondRound.status, "active");
  assert.equal(secondRound.matches.every((match) => match.mission?.critOp === "Loot"), true);
  assert.equal(secondRound.matches.every((match) => match.tableId), true);
});

test("admin can roll back an unplayed Swiss round and regenerate its saved pairings and tables", async () => {
  const tournament = await createPublishedTournament({
    format: "swiss",
    swissRoundCount: 2,
    venueMode: "irl"
  });
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }
  const firstTable = await tournamentsApi.addTableAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { tableNumber: 1, killzone: "Volkus", deployment: 1 }
  });
  const secondTable = await tournamentsApi.addTableAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { tableNumber: 2, killzone: "Gallowdark", deployment: 2 }
  });

  await tournamentsApi.closeRegistration({ client, user: root, params: { id: String(tournament.id) } });
  const initialPreview = await tournamentsApi.previewNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  const savedMatchups = initialPreview.round.matches.filter((match) => !match.isBye).map((match, index) => ({
    participantAId: match.participantAId,
    participantBId: match.participantBId,
    tableId: index === 0 ? secondTable.body.table.id : firstTable.body.table.id
  }));
  await tournamentsApi.generateNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { mission: { critOp: "Loot" }, matchups: savedMatchups }
  });
  const generated = await tournamentsApi.startAdmin({ client, user: root, params: { id: String(tournament.id) } });
  const originalRound = generated.rounds[0];

  const rolledBack = await tournamentsApi.rollbackLatestRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(rolledBack.rounds.length, 0);
  const { rows: remainingGames } = await client.query(
    "SELECT id FROM games WHERE source_type = 'tournament_match'"
  );
  assert.equal(remainingGames.length, 0);

  const restored = await tournamentsApi.previewNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(restored.restoredDraft, true);
  assert.equal(restored.round.mission.critOp, "Loot");
  assert.deepEqual(
    restored.round.matches.filter((match) => !match.isBye).map((match) => ({
      participantAId: match.participantAId,
      participantBId: match.participantBId,
      tableId: match.tableId
    })),
    savedMatchups
  );

  const regenerated = await tournamentsApi.generateNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(regenerated.rounds.length, 1);
  assert.notEqual(regenerated.rounds[0].id, originalRound.id);
  assert.deepEqual(
    regenerated.rounds[0].matches.filter((match) => !match.isBye).map((match) => ({
      participantAId: match.participantAId,
      participantBId: match.participantBId,
      tableId: match.tableId
    })),
    savedMatchups
  );
});

test("round rollback is blocked after a match result is submitted", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2 });
  for (const name of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }
  const view = await closeAndStart(tournament);
  const match = view.rounds[0].matches.find((item) => !item.isBye);
  await tournamentsApi.saveMatchResultAdmin({
    client,
    user: root,
    params: { id: String(tournament.id), matchId: String(match.id) },
    body: {
      scores: scores(match.participantA.userId, match.participantB.userId),
      killzone: match.mission
    }
  });

  await assert.rejects(
    () => tournamentsApi.rollbackLatestRoundAdmin({
      client,
      user: root,
      params: { id: String(tournament.id) }
    }),
    (err) => err.status === 409 && /before any match result/.test(err.message)
  );
});

test("redrawing a rolled back semifinal keeps the winners in their bracket slots", async () => {
  const { started, params } = await reviewSoloCup(8, { format: "single_elimination", singleEliminationSize: 8 });
  const context = { client, user: root, params };
  let view = started;
  for (const match of started.rounds[0].matches) {
    view = await tournamentsApi.saveMatchResultAdmin({
      ...context, params: { ...params, matchId: String(match.id) },
      body: { scores: scores(match.participantA.userId, match.participantB.userId) }
    });
  }
  const expected = view.rounds[1].matches.map(m => [m.participantAId, m.participantBId]);
  await tournamentsApi.rollbackLatestRoundAdmin(context);
  const draw = await tournamentsApi.previewRoundShuffleAdmin({ ...context, body: { roundNumber: 2 } });
  assert.deepEqual(draw.pairs, expected);
});

test("single-elimination round can be returned to draft and activated again", async () => {
  const tournament = await createPublishedTournament();
  await fillSingleEliminationTournament(tournament, 0);
  const generated = await closeAndStart(tournament);
  const originalRound = generated.rounds.find((round) => round.roundNumber === 1);
  const originalPairings = originalRound.matches.map((match) => [
    match.participantAId,
    match.participantBId
  ]);

  const rolledBack = await tournamentsApi.rollbackLatestRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(rolledBack.rounds.find((round) => round.roundNumber === 1).status, "not_ready");

  const restored = await tournamentsApi.previewNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(restored.restoredDraft, true);
  assert.deepEqual(
    restored.round.matches.map((match) => [match.participantAId, match.participantBId]),
    originalPairings
  );

  const regenerated = await tournamentsApi.generateNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(regenerated.rounds.find((round) => round.roundNumber === 1).status, "active");
  assert.deepEqual(
    regenerated.rounds.find((round) => round.roundNumber === 1).matches.map((match) => [
      match.participantAId,
      match.participantBId
    ]),
    originalPairings
  );
});

async function createThreePlayerTeam(name, players) {
  const created = await playerTeamsApi.create({
    client,
    user: players[0],
    body: { name, description: `${name} integration-test team` }
  });
  const team = created.body.team;
  for (const player of players.slice(1)) {
    const invited = await playerTeamsApi.invite({
      client,
      user: players[0],
      params: { id: String(team.id) },
      body: { userId: player.id }
    });
    await playerTeamsApi.acceptInvitation({
      client,
      user: player,
      params: { id: String(invited.body.invitation.id) }
    });
  }
  return team;
}

test("administrator can add a team roster while the tournament is still a draft", async () => {
  const players = [
    await createUser("Draft Team Player 1"),
    await createUser("Draft Team Player 2"),
    await createUser("Draft Team Player 3")
  ];
  const team = await createThreePlayerTeam("Draft Integration Team", players);
  const created = await tournamentsApi.createAdmin({
    client,
    user: root,
    body: tournamentBody({
      name: "Draft WTC Team Cup",
      format: "swiss",
      participantMode: "team",
      teamSize: 3,
      pairingType: "shield_sword",
      swissRoundCount: 1,
      singleEliminationSize: null
    })
  });
  const tournament = created.body.tournament;
  assert.equal(tournament.status, "draft");

  const registered = await teamTournamentsApi.registerRoster({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: {
      teamId: team.id,
      name: "Admin Added Roster",
      captainUserId: players[0].id,
      members: players.map((player, index) => ({
        userId: player.id,
        faction: ["Kasrkin", "Legionaries", "Novitiates"][index]
      }))
    }
  });

  assert.equal(registered.status, 201);
  assert.equal(registered.body.roster.registeredByUserId, root.id);
  assert.deepEqual(
    registered.body.roster.members.map((member) => member.userId),
    players.map((player) => player.id)
  );
});

test("captains enter external dice, undo every pairing step, and confirm each other's three results", async () => {
  const tournament = await createPublishedTournament({ name: "Captain Workflow Cup", requireResultConfirmation: true, format: "swiss", participantMode: "team",
    teamSize: 3, pairingType: "shield_sword", swissRoundCount: 1, singleEliminationSize: null, venueMode: "tts" });
  const tournamentParams = { id: String(tournament.id) };
  const people = new Map();
  for (let index = 0; index < 4; index += 1) {
    const players = [];
    for (let slot = 0; slot < 3; slot += 1) {
      const player = await createUser(`Captain Fixture ${index} ${slot}`);
      people.set(player.id, player);
      players.push(player);
    }
    const team = await createThreePlayerTeam(`Captain Team ${index}`, players);
    await teamTournamentsApi.registerRoster({ client, user: players[0], params: tournamentParams, body: {
      teamId: team.id, name: team.name, captainUserId: players[0].id,
      members: players.map((player, slot) => ({ userId: player.id, faction: ["Kasrkin", "Legionaries", "Novitiates"][slot] }))
    } });
  }
  await tournamentsApi.closeRegistration({ client, user: root, params: tournamentParams });
  await tournamentsApi.generateNextRoundAdmin({ client, user: root, params: tournamentParams,
    body: { tables: ["Volkus", "Gallowdark", "Tomb World"].map((killzone, index) => ({ killzone, deployment: index + 1 })) } });
  const started = await tournamentsApi.startAdmin({ client, user: root, params: tournamentParams });
  const original = started.teamMatches[0];
  const params = { ...tournamentParams, matchId: String(original.id) };
  const captainA = people.get(original.rosterA.captainUserId);
  const captainB = people.get(original.rosterB.captainUserId);
  const outsider = people.get(started.teamMatches[1].rosterA.captainUserId);
  const read = async (user = root) => (await teamTournamentsApi.getPairingMatch({ client, user, params })).teamMatch;
  for (const result of [0, 7, 1.5, "4"]) {
    await assert.rejects(() => teamTournamentsApi.roll({ client, user: captainA, params, body: { rollRound: 1, result } }), /D6 result/);
  }
  const readLog = async (user = null) => (await teamTournamentsApi.getPairingMatch({ client, user, params })).eventLog;
  assert.deepEqual(await readLog(), [], "rejected actions must not enter the log");
  const rolled = await teamTournamentsApi.roll({ client, user: captainA, params, body: { rollRound: 1, result: 4, side: "b" } });
  assert.deepEqual(rolled.teamMatch.rollHistory, [{ a: 4, b: null }]);
  assert.equal(rolled.teamMatch.pairingHistory, undefined);
  assert.equal((await readLog())[0].actorName, captainA.name);
  assert.equal((await readLog())[0].result, 4);
  await assert.rejects(() => teamTournamentsApi.undoPairing({ client, user: outsider, params, body: { revision: rolled.teamMatch.pairingRevision } }), { status: 403 });
  const undone = await teamTournamentsApi.undoPairing({ client, user: captainB, params, body: { revision: rolled.teamMatch.pairingRevision } });
  assert.deepEqual(undone.teamMatch.rollHistory, []);
  await assert.rejects(() => teamTournamentsApi.undoPairing({ client, user: captainA, params, body: { revision: rolled.teamMatch.pairingRevision } }), /Refresh/);
  await teamTournamentsApi.roll({ client, user: captainA, params, body: { rollRound: 1, result: 4 } });
  const tied = await teamTournamentsApi.roll({ client, user: captainB, params, body: { rollRound: 1, result: 4 } });
  assert.equal(tied.teamMatch.rollRound, 2);
  await teamTournamentsApi.undoPairing({ client, user: captainA, params, body: { revision: tied.teamMatch.pairingRevision } });
  assert.equal((await read()).rollRound, 1);
  await teamTournamentsApi.roll({ client, user: captainB, params, body: { rollRound: 1, result: 2 } });

  const checkStep = async (handler, user, body) => {
    const before = await read();
    await handler({ client, user, params, body: { ...body, revision: before.pairingRevision } });
    const after = await read();
    const actionLog = await readLog();
    if (actionLog[0].type === "shield_select" || actionLog[0].type === "sword_select") {
      assert.equal(actionLog[0].choice, null);
      assert.equal(actionLog[0].choiceHidden, true);
      assert.ok((await readLog(user))[0].choice.playerName);
      assert.equal((await readLog(outsider))[0].choice, null);
    }
    if (["shields_reveal", "swords_reveal"].includes(actionLog[0].type)) {
      assert.equal(actionLog[0].revealedChoices.length, 2);
      assert.ok(actionLog[0].revealedChoices.every(item => item.choice.playerName && item.choice.faction));
    }
    assert.equal(after.canUndo, true);
    assert.equal((await read(outsider)).canUndo, false);
    assert.equal(JSON.stringify(await read(null)).includes('"pairingHistory"'), false);
    await teamTournamentsApi.undoPairing({ client, user: user.id === captainA.id ? captainB : captainA, params, body: { revision: after.pairingRevision } });
    const restored = await read();
    const undoLog = await readLog();
    assert.equal(undoLog[0].type, "team_pairing_undo");
    assert.ok(actionLog.every(event => undoLog.some(saved => saved.id === event.id)), "undo must retain event history");
    for (const key of ["phase", "rollHistory", "missionBans", "shieldAMemberId", "shieldBMemberId", "swordAMemberId", "swordBMemberId", "pairings", "environment"]) {
      assert.deepEqual(restored[key], before[key], key);
    }
    assert.equal(restored.games.length, before.games.length);
    await handler({ client, user, params, body: { ...body, revision: restored.pairingRevision } });
  };
  await checkStep(teamTournamentsApi.banMission, captainB, { mission: CRIT_OPS[0] });
  await checkStep(teamTournamentsApi.banMission, captainA, { mission: CRIT_OPS[1] });
  await checkStep(teamTournamentsApi.selectShield, captainA, { memberId: original.rosterA.members[0].id });
  await checkStep(teamTournamentsApi.selectShield, captainB, { memberId: original.rosterB.members[0].id });
  await checkStep(teamTournamentsApi.selectSword, captainA, { memberId: original.rosterB.members[1].id });
  await checkStep(teamTournamentsApi.selectSword, captainB, { memberId: original.rosterA.members[1].id });
  for (const [step, [user, choice]] of [
    [captainA, { tableId: started.tables[0].id }], [captainB, { mission: CRIT_OPS[2] }],
    [captainB, { tableId: started.tables[1].id }], [captainA, { mission: CRIT_OPS[3] }], [captainB, { mission: CRIT_OPS[4] }]
  ].entries()) await checkStep(teamTournamentsApi.selectEnvironment, user, { step, ...choice });

  const ready = await read(captainA);
  assert.equal(ready.games.length, 3);
  const readyLog = await readLog();
  assert.ok(readyLog.some(event => event.type === "team_match_roll" && event.tied));
  assert.ok(readyLog.some(event => event.type === "environment_select" && event.kind === "table" && event.assignments.length === 2));
  const created = readyLog.find(event => event.type === "personal_games_create");
  assert.equal(created.assignments.length, 3);
  assert.ok(created.assignments.every(item => item.playerA && item.playerB && item.table));
  assert.deepEqual(readyLog.map(item => item.id), readyLog.map(item => item.id).sort((a, b) => b - a));
  const otherLog = (await teamTournamentsApi.getPairingMatch({ client, user: null, params: { ...tournamentParams, matchId: String(started.teamMatches[1].id) } })).eventLog;
  assert.deepEqual(otherLog, []);
  assert.equal((await authApi.buildUserSummary(client, captainA)).teamPairings.some((match) => match.id === original.id), true);
  const preview = async (user) => (await authApi.myTeamPairings({ client, user })).teamPairings.find((match) => match.id === original.id);
  assert.deepEqual((await preview(captainA)).progress, { completed: 0, total: 3, details: [], winsA: 0, winsB: 0, tpA: 0, tpB: 0, gpA: 0, gpB: 0 });
  assert.equal(await preview(outsider), undefined);
  let confirmedGames = 0;
  for (const link of ready.games) {
    const gameParams = { id: String(link.gameId) };
    const submitter = link.slot === 2 ? captainB : captainA;
    const confirmer = submitter.id === captainA.id ? captainB : captainA;
    assert.equal((await gamesApi.getOne({ client, user: submitter, params: gameParams })).game.resultPermissions.canSubmit, true);
    const publicGame = (await gamesApi.getOne({ client, user: outsider, params: gameParams })).game;
    assert.equal(publicGame.resultPermissions.canSubmit, false);
    assert.equal(publicGame.resultPermissions.canReview, false);
    await assert.rejects(() => gamesApi.submitResult({ client, user: outsider, params: gameParams, body: { scores: scores(...link.game.playerIds) } }), { status: 403 });
    const submitted = await gamesApi.submitResult({ client, user: submitter, params: gameParams, body: { scores: scores(...link.game.playerIds) } });
    assert.equal(submitted.game.status, "pending_confirmation");
    const ownGame = link.game.playerIds.includes(submitter.id);
    assert.equal(submitted.game.pendingResult.submittedAs, ownGame ? "player" : "captain");
    assert.equal(submitted.game.pendingResult.submittedBy, submitter.id);
    assert.equal((await preview(captainA)).progress.completed, confirmedGames, "pending results must not count in the preview");
    await assert.rejects(() => gamesApi.respondToResult({ client, user: submitter, params: { ...gameParams, action: "confirm-result" } }), { status: 403 });
    const ordinaryPlayer = people.get(link.game.playerIds.find((id) => id !== captainA.id && id !== captainB.id));
    const current = await homeMatch(ordinaryPlayer);
    assert.equal(current.gameId, link.gameId);
    assert.equal(current.tableNumber, link.table.tableNumber);
    assert.equal(current.mission, link.mission.critOp);
    assert.equal(current.mode, ownGame ? "review" : "", "a captain's submission requires another captain");
    if (ownGame) {
      // Results saved before this change marked a captain's own game as captain-reported.
      await gamesRepo.savePendingResult(client, link.gameId, { submittedBy: submitter.id,
        pendingResult: { ...submitted.game.pendingResult, submittedAs: "captain" } });
      assert.equal((await gamesApi.getOne({ client, user: ordinaryPlayer, params: gameParams })).game.resultPermissions.canReview, true);
      assert.equal((await gamesApi.getOne({ client, user: confirmer, params: gameParams })).game.resultPermissions.canReview, true);
      await gamesApi.respondToResult({ client, user: ordinaryPlayer, params: { ...gameParams, action: "reject-result" } });
      await gamesApi.submitResult({ client, user: submitter, params: gameParams, body: { scores: scores(...link.game.playerIds) } });
    } else {
      for (const action of ["confirm-result", "reject-result"]) {
        await assert.rejects(() => gamesApi.respondToResult({ client, user: ordinaryPlayer, params: { ...gameParams, action } }), { status: 403 });
      }
    }
    await assert.rejects(() => gamesApi.submitResult({ client, user: confirmer, params: gameParams, body: { scores: scores(...link.game.playerIds) } }), /waiting for confirmation/);
    if (link.slot === 1) {
      await gamesApi.respondToResult({ client, user: confirmer, params: { ...gameParams, action: "reject-result" } });
      await gamesApi.submitResult({ client, user: submitter, params: gameParams, body: { scores: scores(...link.game.playerIds) } });
    }
    if (!confirmedGames) {
      // A result that still waits for confirmation is not a completed game: both captains keep undo.
      for (const captain of [captainA, captainB]) assert.equal((await read(captain)).canUndo, true);
    }
    await gamesApi.respondToResult({ client, user: ownGame && link.slot === 1 ? ordinaryPlayer : confirmer, params: { ...gameParams, action: "confirm-result" } });
    await assert.rejects(() => gamesApi.respondToResult({ client, user: confirmer, params: { ...gameParams, action: "confirm-result" } }), { status: 409 });
    confirmedGames += 1;
    if (confirmedGames === 1) {
      // The first completed game hands undo over to the organizer.
      const locked = await read(captainA);
      assert.equal(locked.canUndo, false);
      assert.equal(locked.undoRequiresOrganizer, true);
      assert.equal((await read(captainB)).canUndo, false);
      const organizerView = await read();
      assert.equal(organizerView.canUndo, true);
      assert.equal(organizerView.undoRequiresOrganizer, false);
      for (const captain of [captainA, captainB]) {
        await assert.rejects(() => teamTournamentsApi.undoPairing({ client, user: captain, params,
          body: { revision: locked.pairingRevision, confirmResultsReset: true } }), { status: 403 });
      }
      assert.equal((await gamesRepo.findById(client, link.gameId)).status, "completed");
      assert.equal((await read()).pairingRevision, locked.pairingRevision);
    }
    if (confirmedGames < 3) {
      const expectedProgress = {
        completed: confirmedGames, total: 3, gpA: confirmedGames * 20, gpB: 0,
        winsA: confirmedGames, winsB: 0, tpA: confirmedGames * 3, tpB: 0,
        details: Array.from({ length: confirmedGames }, (_, index) => ({
          slot: index + 1, a: 20, b: 0, primaryA: 3, primaryB: 1, tacA: 6, tacB: 1, vpA: 21, vpB: 4, winnerSide: "a"
        }))
      };
      assert.deepEqual((await read()).progress, expectedProgress);
      for (const captain of [captainA, captainB]) {
        const shown = await preview(captain);
        assert.deepEqual(shown.progress, expectedProgress);
        assert.equal(shown.games, undefined, "preview exposes the score without loading private game reports");
      }
    }
  }
  assert.equal(await preview(captainA), undefined, "completed matches leave the active captain list");
  const completed = await read(captainB);
  assert.equal(completed.phase, "completed");
  assert.equal(completed.progress.completed, 3);
  assert.equal(completed.undoResetsResults, true);
  assert.equal(completed.canUndo, false);
  for (const body of [{ revision: completed.pairingRevision }, { revision: completed.pairingRevision, confirmResultsReset: true }]) {
    await assert.rejects(() => teamTournamentsApi.undoPairing({ client, user: captainA, params, body }), { status: 403 });
  }
  // The organizer still confirms that completed results are removed.
  await assert.rejects(() => teamTournamentsApi.undoPairing({ client, user: root, params, body: { revision: completed.pairingRevision } }), /Confirm removal/);
  // Matches created before this update did not store pairing snapshots.
  await client.query("UPDATE tournament_team_matches SET pairing_history = '[]'::jsonb WHERE id = $1", [original.id]);
  assert.equal((await read(captainB)).canUndo, false, "a legacy match follows the same rule");
  const reset = await teamTournamentsApi.undoPairing({ client, user: root, params, body: { revision: completed.pairingRevision, confirmResultsReset: true } });
  assert.equal(reset.teamMatch.phase, "environment_selection");
  assert.equal(reset.teamMatch.environment.step, 4);
  assert.equal(reset.teamMatch.games.length, 0);
  assert.deepEqual((await preview(captainB)).progress, { completed: 0, total: 3, details: [], winsA: 0, winsB: 0, tpA: 0, tpB: 0, gpA: 0, gpB: 0 });
  for (const link of ready.games) assert.equal(await gamesRepo.findById(client, link.gameId), null);
  const resultLog = await readLog();
  assert.equal(resultLog.filter(event => event.type === "team_game_result_submit").length, 6);
  assert.equal(resultLog.filter(event => event.type === "team_game_result_reject").length, 3);
  assert.equal(resultLog.filter(event => event.type === "team_game_result_confirm").length, 3);
  assert.deepEqual(resultLog.filter(event => event.type === "team_game_result_confirm").map(event => event.slot).sort(), [1, 2, 3]);
  for (const id of [...original.rosterA.members, ...original.rosterB.members].map((member) => member.userId)) {
    assert.equal((await usersRepo.findById(client, id)).ratings.tts, 1000);
  }
  const audit = await client.query("SELECT metadata FROM player_team_audit_events WHERE tournament_id = $1 AND event_type = 'team_match_roll'", [tournament.id]);
  assert.ok(audit.rows.every((row) => row.metadata.manual));
  let legacy = reset.teamMatch;
  const phases = new Set();
  for (let index = 0; legacy.canUndo && index < 20; index += 1) {
    phases.add(legacy.phase);
    legacy = (await teamTournamentsApi.undoPairing({ client, user: index % 2 ? captainA : captainB, params, body: { revision: legacy.pairingRevision } })).teamMatch;
  }
  assert.equal(legacy.canUndo, false);
  assert.equal(legacy.phase, "awaiting_roll");
  assert.deepEqual(legacy.rollHistory, []);
  for (const phase of ["environment_selection", "sword_selection", "shield_selection", "mission_ban", "awaiting_roll"]) assert.ok(phases.has(phase));
});

test("non-captain admin can run both captain sides, edit pairs and reset a completed team match", async (t) => {
  let rollNumber = 0;
  t.mock.method(require("node:crypto"), "randomInt", () => rollNumber++ % 2 === 0 ? 6 : 2);
  const tournament = await createPublishedTournament({ name: "Admin Team Cup", format: "swiss", participantMode: "team",
    teamSize: 3, pairingType: "shield_sword", swissRoundCount: 1, singleEliminationSize: null, venueMode: "tts",
    challengeCreditPolicy: "none" });
  const tournamentParams = { id: String(tournament.id) };
  const playersById = new Map();
  for (let index = 0; index < 4; index += 1) {
    const players = [];
    for (let slot = 0; slot < 3; slot += 1) {
      const player = await createUser(`Admin Fixture ${index} ${slot}`);
      players.push(player);
      playersById.set(player.id, player);
    }
    const team = await createThreePlayerTeam(`Admin Fixture Team ${index}`, players);
    await teamTournamentsApi.registerRoster({ client, user: players[0], params: tournamentParams, body: {
      teamId: team.id, name: team.name, captainUserId: players[0].id,
      members: players.map((player, slot) => ({ userId: player.id, faction: ["Kasrkin", "Legionaries", "Novitiates"][slot] }))
    } });
  }
  await tournamentsApi.closeRegistration({ client, user: root, params: tournamentParams });
  await tournamentsApi.generateNextRoundAdmin({ client, user: root, params: tournamentParams,
    body: { tables: ["Volkus", "Gallowdark", "Tomb World"].map((killzone, index) => ({ killzone, deployment: index + 1 })) } });
  const generated = await tournamentsApi.startAdmin({ client, user: root, params: tournamentParams, body: {} });
  const outsider = await createUser("Pairing Observer");
  for (const match of generated.teamMatches) {
    const params = { ...tournamentParams, matchId: String(match.id) };
    const adminView = await teamTournamentsApi.getPairingMatch({ client, user: root, params });
    assert.deepEqual(adminView.tournament.viewer.captainRosterIds, []);
    assert.equal(adminView.tournament.viewer.canAdmin, true);
    await assert.rejects(() => teamTournamentsApi.roll({ client, user: outsider, params, body: { side: "a", rollRound: 1 } }), { status: 403 });
    await assert.rejects(() => teamTournamentsApi.roll({ client, user: root, params, body: { rollRound: 1 } }), /side a or b/);
    const captain = playersById.get(match.rosterA.captainUserId);
    const spoof = await teamTournamentsApi.roll({ client, user: captain, params, body: { side: "b", rollRound: 1 } });
    assert.ok(spoof.teamMatch.rollHistory[0].a);
    assert.equal(spoof.teamMatch.rollHistory[0].b, null, "captain cannot impersonate the other side");
    await assert.rejects(() => teamTournamentsApi.resetMatchAdmin({ client, user: captain, params, body: {} }), { status: 403 });
    await teamTournamentsApi.resetMatchAdmin({ client, user: root, params, body: {} });
    for (const side of ["a", "b"]) await teamTournamentsApi.roll({ client, user: root, params, body: { side, rollRound: 1 } });
    const rolled = (await teamTournamentsApi.getPairingMatch({ client, user: root, params })).teamMatch;
    const attacker = rolled.attackerRosterId === match.rosterAId ? "a" : "b";
    const defender = attacker === "a" ? "b" : "a";
    await assert.rejects(() => teamTournamentsApi.banMission({ client, user: root, params, body: { side: attacker, mission: CRIT_OPS[0] } }), { status: 403 });
    for (const [index, side] of [defender, attacker].entries()) await teamTournamentsApi.banMission({ client, user: root, params, body: { side, mission: CRIT_OPS[index] } });
    const a = match.rosterA.members;
    const b = match.rosterB.members;
    await teamTournamentsApi.selectShield({ client, user: root, params, body: { side: "a", memberId: a[2].id } });
    await teamTournamentsApi.selectShield({ client, user: root, params, body: { side: "a", memberId: a[0].id } });
    await teamTournamentsApi.selectShield({ client, user: root, params, body: { side: "b", memberId: b[0].id } });
    await teamTournamentsApi.selectSword({ client, user: root, params, body: { side: "a", memberId: b[1].id } });
    const paired = await teamTournamentsApi.selectSword({ client, user: root, params, body: { side: "b", memberId: a[1].id } });
    await teamTournamentsApi.overridePairingsAdmin({ client, user: root, params, body: { pairings: paired.teamMatch.pairings } });
    const steps = [
      { side: attacker, tableId: match.tableIds[0] }, { side: defender, mission: CRIT_OPS[2] },
      { side: defender, tableId: match.tableIds[1] }, { side: attacker, mission: CRIT_OPS[3] }, { side: defender, mission: CRIT_OPS[4] }
    ];
    for (const [step, body] of steps.entries()) await teamTournamentsApi.selectEnvironment({ client, user: root, params, body: { ...body, step } });
    const ready = (await teamTournamentsApi.getPairingMatch({ client, user: root, params })).teamMatch;
    assert.equal(ready.games.length, 3);
    for (const link of ready.games) await teamTournamentsApi.handleGameRequest({ client, user: root,
      params: { id: String(link.gameId) }, body: { scores: scores(...link.game.playerIds) } }, "admin-save");
    const audit = (await client.query("SELECT metadata FROM player_team_audit_events WHERE tournament_id = $1 AND actor_user_id = $2 AND event_type = 'team_match_roll'", [tournament.id, root.id])).rows;
    assert.ok(audit.some(row => row.metadata.side === "a"));
    assert.ok(audit.some(row => row.metadata.side === "b"));
  }
  const completed = await tournamentsApi.getAdmin({ client, user: root, params: tournamentParams });
  assert.equal(completed.rounds[0].status, "completed");
  const params = { ...tournamentParams, matchId: String(generated.teamMatches[0].id) };
  // A correction keeps the game where it was played in rating history, and the
  // tournament's challenge setting applies to team games as it does to solo ones.
  const edited = completed.teamMatches[0].games[0];
  await client.query("UPDATE games SET submitted_at = '2026-01-01T10:00:00Z' WHERE id = $1", [edited.gameId]);
  const beforeEdit = await gamesRepo.findById(client, edited.gameId);
  assert.equal(beforeEdit.result.challengeCredit, false);
  await teamTournamentsApi.handleGameRequest({ client, user: root, params: { id: String(edited.gameId) },
    body: { scores: scores(...[...edited.game.playerIds].reverse()) } }, "admin-save");
  const afterEdit = await gamesRepo.findById(client, edited.gameId);
  assert.notEqual(afterEdit.result.winnerId, beforeEdit.result.winnerId);
  assert.equal(afterEdit.submittedAt, beforeEdit.submittedAt, "an organizer's correction must not re-date a played game");
  assert.equal(afterEdit.result.challengeCredit, false);
  const current = (await teamTournamentsApi.getPairingMatch({ client, user: root, params })).teamMatch;
  await assert.rejects(() => teamTournamentsApi.resetMatchAdmin({ client, user: root, params,
    body: { phase: "shield_selection", revision: current.pairingRevision - 1, confirmResultsReset: true } }), /Refresh/);
  await assert.rejects(() => teamTournamentsApi.resetMatchAdmin({ client, user: root, params, body: { phase: "shield_selection" } }), /Confirm removal/);
  await teamTournamentsApi.resetMatchAdmin({ client, user: root, params, body: { phase: "shield_selection", confirmResultsReset: true } });
  const reset = await tournamentsApi.getAdmin({ client, user: root, params: tournamentParams });
  assert.equal(reset.rounds[0].status, "active");
  assert.equal(reset.teamMatches[0].games.length, 0);
  assert.equal(reset.teamMatches[0].teamTournamentPointsA, null);
});

for (const venueMode of ["tts", "irl"]) test(`team round tables are editable per round and preserve history (${venueMode})`, async (t) => {
  const imageApi = require("../../src/api/tournament-table-images");
  const { pngImage } = require("../helpers/png");
  const firstImage = `data:image/png;base64,${pngImage(300, 200).toString("base64")}`;
  const nextImage = `data:image/png;base64,${pngImage(200, 400).toString("base64")}`;
  let rollNumber = 0;
  t.mock.method(require("node:crypto"), "randomInt", () => rollNumber++ % 2 === 0 ? 6 : 2);
  const tournament = await createPublishedTournament({ name: "Round Terrain Cup", format: "swiss", participantMode: "team",
    teamSize: 3, pairingType: "shield_sword", swissRoundCount: 3, singleEliminationSize: null, venueMode });
  const params = { id: String(tournament.id) };
  for (let index = 0; index < 4; index += 1) {
    const players = [];
    for (let slot = 0; slot < 3; slot += 1) players.push(await createUser(`Terrain ${index} ${slot}`));
    const team = await createThreePlayerTeam(`Terrain Team ${index}`, players);
    await teamTournamentsApi.registerRoster({ client, user: players[0], params, body: {
      teamId: team.id, name: team.name, captainUserId: players[0].id,
      members: players.map((player, slot) => ({ userId: player.id, faction: ["Kasrkin", "Legionaries", "Novitiates"][slot] }))
    } });
  }
  const terrain = (values) => values.map(({ killzone, deployment }) => ({ killzone, deployment }));
  const tableCount = venueMode === "tts" ? 3 : 6;
  const firstTables = Array.from({ length: tableCount }, (_, index) => ({ killzone: "Volkus", deployment: index % 3 + 1 }));
  const secondTables = Array.from({ length: tableCount }, (_, index) => ({ killzone: ["Tomb World", "Tomb World", "Volkus"][index % 3], deployment: 6 - index % 3 }));
  await tournamentsApi.closeRegistration({ client, user: root, params });
  await tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: { tables: firstTables.map(table => ({ ...table, ...(venueMode === "tts" ? { imageData: firstImage } : {}) })) } });
  const started = await tournamentsApi.startAdmin({ client, user: root, params });
  if (venueMode === "tts") {
    assert.ok(started.tables.every(table => table.imageId === started.tables[0].imageId));
    const picture = await imageApi.image({ client, user: null, params: { id: started.tables[0].imageId } });
    assert.deepEqual(picture.buffer, pngImage(300, 200));
    assert.equal(picture.contentType, "image/png");
    assert.doesNotMatch(JSON.stringify(started), /data:image\/png/);
  }
  const defaultIds = started.tables.map((table) => table.id);
  const finishRound = async (round, expected) => {
    for (const match of round.matches) {
      const expectedLine = venueMode === "tts" ? expected : expected.slice((match.lineNumber - 1) * 3, match.lineNumber * 3);
      const lineIds = venueMode === "tts" ? defaultIds : defaultIds.slice((match.lineNumber - 1) * 3, match.lineNumber * 3);
      assert.deepEqual(terrain(match.tables), expectedLine);
      assert.deepEqual(match.tableIds, lineIds);
      const matchParams = { ...params, matchId: String(match.id) };
      const anonymous = await teamTournamentsApi.getPairingMatch({ client, user: null, params: matchParams });
      assert.deepEqual(terrain(anonymous.tables), expectedLine);
      for (const side of ["a", "b"]) await teamTournamentsApi.roll({ client, user: root, params: matchParams, body: { side, rollRound: 1 } });
      for (const [index, side] of ["b", "a"].entries()) await teamTournamentsApi.banMission({ client, user: root, params: matchParams, body: { side, mission: CRIT_OPS[index] } });
      for (const side of ["a", "b"]) await teamTournamentsApi.selectShield({ client, user: root, params: matchParams,
        body: { side, memberId: (side === "a" ? match.rosterA : match.rosterB).members[0].id } });
      for (const side of ["a", "b"]) await teamTournamentsApi.selectSword({ client, user: root, params: matchParams,
        body: { side, memberId: (side === "a" ? match.rosterB : match.rosterA).members[1].id } });
      const choices = [{ side: "a", tableId: lineIds[0] }, { side: "b", mission: CRIT_OPS[2] },
        { side: "b", tableId: lineIds[1] }, { side: "a", mission: CRIT_OPS[3] }, { side: "b", mission: CRIT_OPS[4] }];
      for (const [step, body] of choices.entries()) await teamTournamentsApi.selectEnvironment({ client, user: root, params: matchParams, body: { ...body, step } });
      const ready = (await teamTournamentsApi.getPairingMatch({ client, user: null, params: matchParams })).teamMatch;
      for (const link of ready.games) {
        const table = expectedLine[lineIds.indexOf(link.tableId)];
        assert.equal(link.mission.killzone, table.killzone);
        assert.equal(link.mission.layout, table.deployment);
        assert.deepEqual(terrain([link.table]), [table]);
        assert.equal(link.mission.imageId || null, match.tables[lineIds.indexOf(link.tableId)].imageId);
        assert.equal(link.table.imageId || null, link.mission.imageId || null);
        const game = await teamTournamentsApi.handleGameRequest({ client, user: root, params: { id: String(link.gameId) },
          body: { scores: scores(...link.game.playerIds) } }, "admin-save");
        assert.equal(game.teamTournamentGame.mission.killzone, table.killzone);
        assert.equal(game.result.killzone.layout, table.deployment);
      }
    }
  };
  let view = started;
  assert.deepEqual(terrain(view.rounds[0].metadata.tables), firstTables);
  // Legacy rounds without snapshots also predate image storage. Keep TTS image
  // snapshots intact and exercise the terrain fallback with the image-free IRL round.
  if (venueMode === "irl") {
    await client.query("UPDATE tournament_rounds SET metadata = metadata - 'tables' WHERE id = $1", [view.rounds[0].id]);
  }
  await finishRound(view.rounds[0], firstTables);
  view = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  const originalRound = view.rounds[0];
  const originalGames = view.tournamentGames.map((game) => ({ id: game.id, result: game.result, mission: game.teamTournamentGame.mission }));
  const preview = await tournamentsApi.previewNextRoundAdmin({ client, user: root, params });
  assert.equal(preview.round.roundNumber, 2);
  assert.deepEqual(terrain(preview.tables), firstTables);
  const redraw = await tournamentsApi.previewRoundShuffleAdmin({ client, user: root, params, body: { roundNumber: 2 } });
  const rosterPairs = preview.round.matches.map(m => [m.rosterAId, m.rosterBId]);
  assert.deepEqual(redraw.pairs.flat().sort((a, b) => a - b), rosterPairs.flat().sort((a, b) => a - b));
  assert.ok(redraw.pairs.every(([a, b]) => !started.teamMatches.some(m =>
    [m.rosterAId, m.rosterBId].includes(a) && [m.rosterAId, m.rosterBId].includes(b))));
  for (const invalid of [null, firstTables.slice(0, 2),
    firstTables.map((table, index) => ({ ...table, deployment: index === 0 ? 7 : table.deployment }))]) {
    await assert.rejects(() => tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: { tables: invalid } }), /three|deployment/i);
  }
  assert.equal((await tournamentsApi.getAdmin({ client, user: root, params })).rounds.length, 1);
  await assert.rejects(() => tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: {
    tables: secondTables.map(table => ({ ...table, imageData: "data:image/png;base64,bm90LWFuLWltYWdl" }))
  } }), venueMode === "tts" ? /valid resized PNG/ : /only available for TTS/);
  view = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: {
    tables: secondTables.map(table => ({ ...table, ...(venueMode === "tts" ? { imageData: nextImage } : {}) }))
  } });
  const savedImageId = view.tables[0].imageId;
  if (venueMode === "tts") {
    assert.ok(view.tables.every(table => table.imageId && table.imageUrl === `/api/tournament-table-images/${table.imageId}`));
    assert.equal(new Set(view.tables.map(table => table.imageId)).size, 1, "identical uploads are stored once per tournament");
    assert.equal(await imageApi.saveTableImage(client, tournament.id, { ...secondTables[0], imageId: savedImageId }, null), savedImageId);
    assert.equal(await imageApi.saveTableImage(client, tournament.id, { ...secondTables[0], imageId: null }, { ...secondTables[0], imageId: savedImageId }), null);
    await assert.rejects(() => imageApi.saveTableImage(client, tournament.id + 100, { ...secondTables[0], imageId: savedImageId }, null), /does not belong/);
  } else {
    assert.ok(view.tables.every(table => !table.imageId && !table.imageUrl));
  }
  const publicAfterGeneration = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  assert.deepEqual(publicAfterGeneration.rounds[0], originalRound);
  assert.deepEqual(terrain(view.tables), secondTables);
  assert.deepEqual(terrain(view.rounds[1].tables), secondTables);
  assert.deepEqual(terrain(view.rounds[1].metadata.tables), secondTables);
  const oldPairing = await teamTournamentsApi.getPairingMatch({ client, user: null, params: { matchId: String(originalRound.matches[0].id) } });
  assert.deepEqual(terrain(oldPairing.tables), firstTables.slice(0, 3));
  assert.deepEqual(view.tournamentGames.map((game) => ({ id: game.id, result: game.result, mission: game.teamTournamentGame.mission })), originalGames);
  await finishRound(view.rounds[1], secondTables);
  const thirdPreview = await tournamentsApi.previewNextRoundAdmin({ client, user: root, params });
  assert.deepEqual(terrain(thirdPreview.tables), secondTables);
  assert.ok(thirdPreview.tables.every(table => table.imageId === savedImageId));
  const third = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: {} });
  assert.ok(third.tables.every(table => table.imageId === savedImageId), "omitting tables inherits the previous round images");
  assert.deepEqual(terrain(third.rounds[2].tables), secondTables, "older API clients inherit the previous round's terrain");
  assert.deepEqual(terrain(third.rounds[0].tables), firstTables);
  const baseTables = (await client.query("SELECT killzone, deployment FROM tournament_tables WHERE tournament_id = $1 ORDER BY table_number", [tournament.id])).rows;
  assert.deepEqual(baseTables, firstTables, "the original table records are never overwritten");
  const audit = (await client.query("SELECT metadata FROM player_team_audit_events WHERE tournament_id = $1 AND event_type = 'team_round_generate' AND entity_id = $2", [tournament.id, view.rounds[1].id])).rows[0];
  assert.deepEqual(terrain(audit.metadata.tables), secondTables);
});

for (const venueMode of ["tts", "irl"]) test(`team Swiss completes revised Shield-Sword round (${venueMode})`, async (t) => {
  const dice = [3, 3, 6, 2, 4, 4, 1, 5];
  t.mock.method(require("node:crypto"), "randomInt", (min, max) => {
    assert.equal(min, 1);
    assert.equal(max, 7);
    assert.ok(dice.length);
    return dice.shift();
  });
  const usersById = new Map();
  const teamFixtures = [];
  for (let teamIndex = 1; teamIndex <= 4; teamIndex += 1) {
    const players = [];
    for (let playerIndex = 1; playerIndex <= 3; playerIndex += 1) {
      const player = await createUser(`Team ${teamIndex} Player ${playerIndex}`);
      usersById.set(player.id, player);
      players.push(player);
    }
    const team = await createThreePlayerTeam(`Integration Team ${teamIndex}`, players);
    teamFixtures.push({ team, players });
  }

  const tournament = await createPublishedTournament({
    name: `Shield-Sword Team Cup ${venueMode}`,
    requireResultConfirmation: true,
    format: "swiss",
    participantMode: "team",
    teamSize: 3,
    pairingType: "shield_sword",
    swissRoundCount: 1,
    singleEliminationSize: null,
    venueMode
  });
  assert.equal(tournament.participantMode, "team");
  assert.equal(tournament.pairingType, "shield_sword");
  assert.equal(tournament.teamSize, 3);

  const factions = ["Kasrkin", "Legionaries", "Novitiates"];
  for (const { team, players } of teamFixtures) {
    const registered = await teamTournamentsApi.registerRoster({
      client,
      user: players[0],
      params: { id: String(tournament.id) },
      body: {
        teamId: team.id,
        name: `${team.name} Roster`,
        captainUserId: players[0].id,
        members: players.map((player, index) => ({ userId: player.id, faction: factions[index] }))
      }
    });
    assert.equal(registered.body.roster.members.length, 3);
  }

  await tournamentsApi.closeRegistration({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  await assert.rejects(() => tournamentsApi.generateNextRoundAdmin({ client, user: root, params: { id: String(tournament.id) } }), /three tables|three Killzones/);
  const tables = [
    { killzone: "Volkus", deployment: 1 },
    { killzone: "Gallowdark", deployment: 2 },
    { killzone: "Tomb World", deployment: 6 },
    { killzone: "Volkus", deployment: 1 },
    { killzone: "Gallowdark", deployment: 2 },
    { killzone: "Tomb World", deployment: 6 }
  ];
  const sharedTables = venueMode === "tts" ? tables.slice(0, 3) : tables;
  const preview = await tournamentsApi.previewNextRoundAdmin({ client, user: root, params: { id: String(tournament.id) } });
  assert.equal(preview.tables.length, sharedTables.length);
  assert.equal(preview.lines, venueMode === "irl");
  if (venueMode === "tts") {
    assert.ok(preview.round.matches.every(match => match.lineNumber === null));
    await assert.rejects(() => tournamentsApi.generateNextRoundAdmin({ client, user: root, params: { id: String(tournament.id) }, body: { tables } }), /three tables/);
  }
  await tournamentsApi.generateNextRoundAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: { tables: sharedTables }
  });
  const started = await tournamentsApi.startAdmin({ client, user: root, params: { id: String(tournament.id) } });
  assert.equal(started.tournament.status, "in_progress");
  assert.equal(started.tournament.teamTablesLocked, true);
  assert.equal(started.tables.length, sharedTables.length);
  assert.equal(started.rounds[0].metadata.lines, venueMode === "irl");
  await assert.rejects(() => tournamentsApi.addTableAdmin({ client, user: root, params: { id: String(tournament.id) }, body: sharedTables[0] }), /locked/i);
  assert.equal(started.rosters.filter((roster) => roster.status === "active").length, 4);

  let view = started;
  assert.equal(view.rounds.length, 1);
  assert.equal(view.rounds[0].matches.length, 2);
  assert.equal(view.rounds[0].matches.some((match) => match.isBye), false);

  const firstPairing = view.rounds[0].matches[0];
  const firstCaptain = usersById.get(firstPairing.rosterA.captainUserId);
  const matchmaking = await authApi.buildUserSummary(client, firstCaptain);
  assert.equal(matchmaking.teamPairings.some((match) => match.id === firstPairing.id), true);
  const pairingScreen = await teamTournamentsApi.getPairingMatch({
    client,
    user: firstCaptain,
    params: { matchId: String(firstPairing.id) }
  });
  assert.equal(pairingScreen.teamMatch.id, firstPairing.id);
  assert.equal(pairingScreen.tournament.id, tournament.id);
  assert.equal(pairingScreen.teamMatch.rosterA.members.length, 3);

  for (const originalMatch of view.rounds[0].matches) {
    assert.equal(originalMatch.pairingVersion, 2);
    assert.deepEqual(originalMatch.missions.map((mission) => mission.critOp), CRIT_OPS);
    const expectedTables = venueMode === "tts" ? started.tables : started.tables.slice((originalMatch.lineNumber - 1) * 3, originalMatch.lineNumber * 3);
    assert.deepEqual(originalMatch.tableIds, expectedTables.map(table => table.id));
    if (venueMode === "tts") assert.equal(originalMatch.lineNumber, null);
    const params = { id: String(tournament.id), matchId: String(originalMatch.id) };
    const captainA = usersById.get(originalMatch.rosterA.captainUserId);
    const captainB = usersById.get(originalMatch.rosterB.captainUserId);
    const membersA = originalMatch.rosterA.members.filter((member) => !member.endedAt);
    const membersB = originalMatch.rosterB.members.filter((member) => !member.endedAt);

    const firstRoll = await teamTournamentsApi.roll({ client, user: captainA, params, body: { rollRound: 1 } });
    assert.equal(firstRoll.teamMatch.rollHistory[0].b, null);
    assert.equal(firstRoll.teamMatch.phase, "awaiting_roll");
    await assert.rejects(() => teamTournamentsApi.roll({ client, user: captainA, params, body: { rollRound: 1 } }), /already rolled/);
    const tie = await teamTournamentsApi.roll({ client, user: captainB, params, body: { rollRound: 1 } });
    assert.equal(tie.teamMatch.rollHistory[0].a, tie.teamMatch.rollHistory[0].b);
    assert.equal(tie.teamMatch.phase, "awaiting_roll");
    assert.equal(tie.teamMatch.rollRound, 2);
    await assert.rejects(() => teamTournamentsApi.roll({ client, user: captainA, params, body: { rollRound: 1 } }), /Refresh/);
    await teamTournamentsApi.roll({ client, user: captainB, params, body: { rollRound: 2 } });
    const rolled = await teamTournamentsApi.roll({ client, user: captainA, params, body: { rollRound: 2 } });
    assert.equal(rolled.teamMatch.phase, "mission_ban");
    const lastRoll = rolled.teamMatch.rollHistory[1];
    assert.equal(rolled.teamMatch.attackerRosterId, lastRoll.a > lastRoll.b ? originalMatch.rosterAId : originalMatch.rosterBId);
    const attacker = rolled.teamMatch.attackerRosterId === originalMatch.rosterAId ? captainA : captainB;
    const defender = attacker.id === captainA.id ? captainB : captainA;
    await assert.rejects(() => teamTournamentsApi.banMission({ client, user: attacker, params, body: { mission: CRIT_OPS[0] } }), /other captain/);
    await assert.rejects(() => teamTournamentsApi.selectShield({ client, user: captainA, params, body: { memberId: membersA[0].id } }), /phase/);
    const banned = await teamTournamentsApi.banMission({ client, user: defender, params, body: { mission: CRIT_OPS[0] } });
    assert.equal(banned.teamMatch.phase, "mission_ban");
    await assert.rejects(() => teamTournamentsApi.banMission({ client, user: defender, params, body: { mission: CRIT_OPS[1] } }), /other captain/);
    await assert.rejects(() => teamTournamentsApi.banMission({ client, user: attacker, params, body: { mission: CRIT_OPS[0] } }), /available Crit Op/);
    const banComplete = await teamTournamentsApi.banMission({ client, user: attacker, params, body: { mission: CRIT_OPS[1] } });
    assert.equal(banComplete.teamMatch.phase, "shield_selection");
    assert.equal(banComplete.teamMatch.missions.length - banComplete.teamMatch.missionBans.length, 7);
    await assert.rejects(() => teamTournamentsApi.banMission({ client, user: defender, params, body: { mission: CRIT_OPS[2] } }), /phase/);
    await assert.rejects(() => teamTournamentsApi.resetMatchAdmin({ client, user: root, params, body: { phase: "environment_selection" } }), /cannot skip/);
    const resetBans = await teamTournamentsApi.resetMatchAdmin({ client, user: root, params, body: { phase: "mission_ban" } });
    assert.deepEqual(resetBans.teamMatch.missionBans, []);
    assert.deepEqual(resetBans.teamMatch.rollHistory, rolled.teamMatch.rollHistory);
    await teamTournamentsApi.banMission({ client, user: defender, params, body: { mission: CRIT_OPS[0] } });
    await teamTournamentsApi.banMission({ client, user: attacker, params, body: { mission: CRIT_OPS[1] } });
    await teamTournamentsApi.selectShield({
      client,
      user: captainA,
      params: { id: String(tournament.id), matchId: String(originalMatch.id) },
      body: { memberId: membersA[0].id }
    });

    const hiddenFromOpponent = await tournamentsApi.getPublic({
      client,
      user: captainB,
      params: { slug: tournament.slug }
    });
    const hiddenMatch = hiddenFromOpponent.teamMatches.find((match) => match.id === originalMatch.id);
    assert.equal(hiddenMatch.shieldAMemberId, null);
    assert.deepEqual(hiddenMatch.rollHistory, rolled.teamMatch.rollHistory);
    assert.deepEqual(hiddenMatch.missionBans, banComplete.teamMatch.missionBans);
    const hiddenPairingScreen = await teamTournamentsApi.getPairingMatch({
      client,
      user: captainB,
      params: { matchId: String(originalMatch.id) }
    });
    assert.equal(hiddenPairingScreen.teamMatch.shieldAMemberId, null);
    assert.equal(hiddenPairingScreen.teamMatch.shieldAConfirmed, true);
    const adminCaptainB = { ...captainB, isAdmin: true };
    const adminPairing = await teamTournamentsApi.getPairingMatch({ client, user: adminCaptainB, params });
    assert.equal(adminPairing.teamMatch.shieldAMemberId, null);
    assert.equal(adminPairing.eventLog.find(event => event.type === "shield_select").choice, null);
    const adminAudit = await teamTournamentsApi.tournamentData(client, tournament, adminCaptainB, { includeAudit: true });
    const privateEvent = adminAudit.auditEvents.find(event => event.entity_id === originalMatch.id && event.event_type === "shield_select");
    assert.equal(privateEvent.metadata.choice, null);
    assert.equal(privateEvent.before, null);
    assert.equal(privateEvent.after, null);
    assert.equal((await teamTournamentsApi.getPairingMatch({ client, user: root, params })).teamMatch.shieldAMemberId, membersA[0].id);
    await assert.rejects(() => teamTournamentsApi.selectShield({ client, user: adminCaptainB, params,
      body: { side: "a", memberId: membersA[0].id } }), /current player/);
    await assert.rejects(() => teamTournamentsApi.selectShield({ client, user: { ...captainA, isAdmin: true }, params,
      body: { memberId: membersA[1].id } }), /already confirmed/);
    const anonymousPairing = await teamTournamentsApi.getPairingMatch({ client, user: null, params });
    assert.equal(anonymousPairing.teamMatch.shieldAMemberId, null);
    assert.deepEqual(anonymousPairing.tournament.viewer.captainRosterIds, []);
    assert.equal(anonymousPairing.tournament.viewer.canAdmin, false);
    await client.query("UPDATE tournaments SET status = 'draft' WHERE id = $1", [tournament.id]);
    await assert.rejects(() => teamTournamentsApi.getPairingMatch({ client, user: null, params }), { status: 404 });
    assert.equal((await teamTournamentsApi.getPairingMatch({ client, user: root, params })).teamMatch.id, originalMatch.id);
    await client.query("UPDATE tournaments SET status = 'in_progress' WHERE id = $1", [tournament.id]);

    await teamTournamentsApi.selectShield({
      client,
      user: captainB,
      params: { id: String(tournament.id), matchId: String(originalMatch.id) },
      body: { memberId: membersB[0].id }
    });
    await teamTournamentsApi.selectSword({
      client,
      user: captainA,
      params: { id: String(tournament.id), matchId: String(originalMatch.id) },
      body: { memberId: membersB[1].id }
    });
    const spectator = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
    const spectatorMatch = spectator.teamMatches.find((match) => match.id === originalMatch.id);
    assert.equal(spectatorMatch.shieldAMemberId, membersA[0].id);
    assert.equal(spectatorMatch.swordAMemberId, null);
    assert.equal(spectatorMatch.swordAConfirmed, true);
    const hiddenSword = await teamTournamentsApi.getPairingMatch({ client, user: adminCaptainB, params });
    assert.equal(hiddenSword.teamMatch.shieldAMemberId, membersA[0].id);
    assert.equal(hiddenSword.teamMatch.swordAMemberId, null);
    assert.equal(hiddenSword.eventLog.find(event => event.type === "sword_select").choice, null);
    const paired = await teamTournamentsApi.selectSword({
      client,
      user: captainB,
      params: { id: String(tournament.id), matchId: String(originalMatch.id) },
      body: { memberId: membersA[1].id }
    });
    assert.equal(paired.teamMatch.phase, "environment_selection");
    assert.equal(new Set(paired.teamMatch.pairings.map((pairing) => pairing.rosterAMemberId)).size, 3);
    assert.equal(new Set(paired.teamMatch.pairings.map((pairing) => pairing.rosterBMemberId)).size, 3);

    const choose = (user, body) => teamTournamentsApi.selectEnvironment({ client, user, params, body });
    await assert.rejects(() => choose(defender, { step: 0, tableId: originalMatch.tableIds[0] }), /other captain/);
    const firstTable = await choose(attacker, { step: 0, tableId: originalMatch.tableIds[0] });
    assert.equal(firstTable.teamMatch.games.length, 0);
    const publicChoice = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
    assert.deepEqual(publicChoice.teamMatches.find((match) => match.id === originalMatch.id).environment, firstTable.teamMatch.environment);
    await assert.rejects(() => choose(defender, { step: 0, mission: CRIT_OPS[2] }), /Refresh/);
    await assert.rejects(() => choose(defender, { step: 1, mission: CRIT_OPS[0] }), /unbanned/);
    await choose(defender, { step: 1, mission: CRIT_OPS[2] });
    await assert.rejects(() => choose(defender, { step: 2, tableId: originalMatch.tableIds[0] }), /unused table/);
    const lastTable = await choose(defender, { step: 2, tableId: originalMatch.tableIds[1] });
    assert.equal(lastTable.teamMatch.environment.assignments.length, 3);
    assert.equal(lastTable.teamMatch.environment.assignments.find((item) => item.slot === 3).tableId, originalMatch.tableIds[2]);
    await assert.rejects(() => choose(attacker, { step: 3, mission: CRIT_OPS[2] }), /unused/);
    await choose(attacker, { step: 3, mission: CRIT_OPS[3] });
    const ready = await choose(defender, { step: 4, mission: CRIT_OPS[4] });
    assert.equal(ready.teamMatch.phase, "in_progress");
    assert.equal(ready.teamMatch.games.length, 3);
    assert.equal(new Set(ready.teamMatch.games.map((link) => link.mission.critOp)).size, 3);
    assert.equal(new Set(ready.teamMatch.games.map((link) => link.tableId)).size, 3);
    await assert.rejects(() => choose(defender, { step: 4, mission: CRIT_OPS[5] }), /phase/);

    let playerReviewChecked = false;
    for (const link of ready.teamMatch.games) {
      const [playerAId, playerBId] = link.game.playerIds;
      const assignedTable = started.tables.find((table) => table.id === link.tableId);
      assert.equal(link.mission.killzone, assignedTable.killzone);
      assert.equal(String(link.mission.layout), String(assignedTable.deployment));
      const detail = await gamesApi.viewOf(client, await gamesRepo.findById(client, link.gameId));
      assert.equal(detail.teamTournamentGame.missionLocked, true);
      const gameParams = { id: String(link.gameId) };
      const invalidBody = { scores: scores(playerAId, playerBId), tiebreakers: { enabled: true } };
      await assert.rejects(() => gamesApi.submitResult({ client, user: usersById.get(playerAId), params: gameParams, body: invalidBody }), /Individual tiebreakers/);
      await assert.rejects(() => teamTournamentsApi.handleGameRequest({ client, user: root, params: gameParams, body: invalidBody }, "admin-save"), /Individual tiebreakers/);
      let submitter = usersById.get(playerAId);
      if (link.slot === 3) {
        const onBehalf = playerAId !== captainA.id ? captainA : captainB;
        assert.equal(link.game.playerIds.includes(onBehalf.id), false);
        const otherCaptain = onBehalf.id === captainA.id ? captainB : captainA;
        const reported = await gamesApi.submitResult({ client, user: onBehalf, params: gameParams,
          body: { scores: scores(playerAId, playerBId) } });
        assert.equal(reported.game.status, "pending_confirmation", "reporting a teammate's game needs captain review in TTS and IRL");
        assert.equal(reported.game.pendingResult.submittedAs, "captain");
        submitter = { ...onBehalf, isAdmin: true };
        const ordinaryOpponent = usersById.get(onBehalf.id === captainA.id ? playerBId : playerAId);
        if (ordinaryOpponent.id !== otherCaptain.id) {
          for (const action of ["confirm-result", "reject-result"]) {
            await assert.rejects(() => gamesApi.respondToResult({ client, user: ordinaryOpponent, params: { ...gameParams, action } }), { status: 403 });
          }
        }
        await gamesApi.respondToResult({ client, user: otherCaptain, params: { ...gameParams, action: "reject-result" } });
      }
      // List and detail views must use the same canonical game revision, including
      // submission metadata. Mobile clients can safely act on either representation.
      const openList = await tournamentsApi.getPublic({ client, user: usersById.get(playerAId), params: { slug: tournament.slug } });
      const openListedGame = openList.tournamentGames.find((game) => game.id === link.gameId);
      const openDetail = await gamesApi.getOne({ client, user: usersById.get(playerAId), params: gameParams });
      assert.equal(openListedGame.resultRevision, openDetail.game.resultRevision, "open list/detail revisions agree after any rejected submission");
      const submitted = await gamesApi.submitResult({
        client,
        user: submitter,
        params: { id: String(link.gameId) },
        body: { expectedResultRevision: openListedGame.resultRevision, scores: scores(playerAId, playerBId), killzone: { killzone: "Octarius", layout: 4, critOp: CRIT_OPS[8] } }
      });
      assert.equal(submitted.game.status, venueMode === "tts" && link.slot !== 3 ? "pending_confirmation" : "completed");
      if (submitted.game.status === "pending_confirmation") assert.equal(submitted.game.pendingResult.submittedAs, "player", "playing captains submit as players");
      if (submitted.game.status === "pending_confirmation") {
        const pendingList = await tournamentsApi.getPublic({ client, user: usersById.get(playerBId), params: { slug: tournament.slug } });
        const pendingListedGame = pendingList.tournamentGames.find((game) => game.id === link.gameId);
        assert.equal(pendingListedGame.resultRevision, submitted.game.resultRevision, "pending list/detail revisions include the same submission metadata");
        const pending = (await teamTournamentsApi.getPairingMatch({ client, user: null, params })).teamMatch;
        assert.equal(pending.progress.completed, link.slot - 1);
        assert.equal(pending.progress.gpA, (link.slot - 1) * 20);
        assert.equal(pending.games[link.slot - 1].game.status, "pending_confirmation");
        assert.equal(pending.games[link.slot - 1].gamePointsA, null);
        assert.equal(pending.teamTournamentPointsA, null);
        if (submitted.game.pendingResult.submittedAs === "player" && captainB.id !== playerBId) {
          playerReviewChecked = true;
          const captainView = await gamesApi.getOne({ client, user: captainB, params: gameParams });
          assert.equal(captainView.game.resultPermissions.canReview, true);
          await gamesApi.respondToResult({ client, user: captainB, params: { ...gameParams, action: "reject-result" } });
          await gamesApi.submitResult({ client, user: usersById.get(playerAId), params: gameParams,
            body: { scores: scores(playerAId, playerBId) } });
        }
      }
      const reviewList = await tournamentsApi.getPublic({ client, user: usersById.get(playerBId), params: { slug: tournament.slug } });
      const reviewListedGame = reviewList.tournamentGames.find((game) => game.id === link.gameId);
      const confirmed = submitted.game.status === "completed" ? submitted : await gamesApi.respondToResult({
        client,
        user: submitted.game.pendingResult?.submittedAs === "captain" ? captainB : usersById.get(playerBId),
        params: { id: String(link.gameId), action: "confirm-result" },
        body: { expectedResultRevision: reviewListedGame.resultRevision }
      });
      assert.equal(confirmed.game.status, "completed");
      assert.equal(confirmed.game.result.killzone.killzone, link.mission.killzone);
      assert.equal(confirmed.game.result.killzone.critOp, link.mission.critOp);
      assert.equal(String(confirmed.game.result.killzone.layout), String(link.mission.layout));
      assert.equal(Boolean(confirmed.game.result.tiebreakers?.enabled), false);
      const live = (await teamTournamentsApi.getPairingMatch({ client, user: null, params })).teamMatch;
      assert.equal(live.progress.completed, link.slot);
      assert.equal(live.progress.gpA, link.slot * 20);
      assert.equal(live.teamGamePointsA, link.slot * 20);
      assert.equal(live.games[link.slot - 1].gamePointsA, 20);
      assert.equal(live.games[link.slot - 1].gamePointsB, 0);
      assert.equal(live.teamTournamentPointsA, link.slot === 3 ? 2 : null);
      const liveTournament = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
      assert.equal(liveTournament.tournamentGames.find((game) => game.id === link.gameId).resultRevision, confirmed.game.resultRevision,
        "completed list/detail revisions remain identical after confirmation or IRL submission");
      const teamRow = liveTournament.standings.find((row) => row.rosterId === originalMatch.rosterAId);
      assert.equal(teamRow.individualWins, link.slot);
      assert.equal(teamRow.totalVp, link.slot * 21);
      assert.equal(teamRow.tacOpPoints, link.slot * 6);
      if (link.slot === 1) {
        const tiedScores = scores(playerAId, playerBId);
        tiedScores[playerBId] = { ...tiedScores[playerAId] };
        const tied = await teamTournamentsApi.handleGameRequest({ client, user: root, params: gameParams, body: { scores: tiedScores } }, "admin-save");
        assert.equal(tied.result.winnerId, null);
        const drawn = (await teamTournamentsApi.getPairingMatch({ client, user: null, params })).teamMatch;
        assert.equal(drawn.progress.gpA, 10);
        assert.equal(drawn.progress.gpB, 10);
        const tiedView = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
        assert.equal(tiedView.standings.find((row) => row.rosterId === originalMatch.rosterAId).individualWins, 0);
        // Editing replaces the counted result; it must not accumulate another game's VP/Tac/GP.
        await teamTournamentsApi.handleGameRequest({ client, user: root, params: gameParams, body: { scores: scores(playerAId, playerBId) } }, "admin-save");
      }
    }
    assert.equal(playerReviewChecked, venueMode === "tts");
  }

  view = await tournamentsApi.getAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) }
  });
  assert.equal(view.rounds[0].status, "completed");
  assert.equal(view.teamMatches.every((match) => match.phase === "completed"), true);
  assert.equal(view.teamMatches.every((match) => match.games.length === 3), true);
  assert.equal(view.teamMatches.every((match) => match.teamGamePointsA === 60), true);
  assert.equal(view.teamMatches.every((match) => match.teamTournamentPointsA === 2), true);
  assert.equal(view.tournamentGames.length, 6);
  assert.equal(view.tournamentGames.every((game) => game.sourceType === "team_match_game"), true);
  const completedMatchmaking = await authApi.buildUserSummary(client, firstCaptain);
  assert.equal(completedMatchmaking.teamPairings.length, 0);

  const published = await tournamentsApi.publishFinalStandingsAdmin({
    client,
    user: root,
    params: { id: String(tournament.id) },
    body: {}
  });
  assert.equal(published.tournament.status, "completed");
  assert.equal(published.finalResults.length, 4);
  assert.deepEqual(published.finalResults.map((row) => row.rank), [1, 2, 3, 4]);
  assert.equal(published.finalResults[0].individualWins, 3);
  assert.equal(published.finalResults[0].totalVp, 63);
  assert.equal(published.finalResults[0].tacOpPoints, 18);
  const teamAwards = await client.query("SELECT a.place, a.kind, w.team_id, r.id AS roster_id FROM achievements a JOIN achievement_awards w ON w.achievement_id=a.id JOIN tournament_team_rosters r ON r.team_id=w.team_id AND r.tournament_id=a.tournament_id WHERE a.tournament_id=$1 ORDER BY a.place", [tournament.id]);
  assert.equal(teamAwards.rows.length, 3);
  for (const row of teamAwards.rows) {
    assert.equal(row.kind, "team");
    assert.equal(row.roster_id, published.finalResults[row.place - 1].rosterId);
  }

  assert.equal(dice.length, 0);
  const resultGames = (await gamesApi.listCompleted({ client })).games.filter(game => game.tournament?.id === tournament.id);
  assert.equal(resultGames.length, 6);
  assert.ok(resultGames.every(game => game.tournament.seasonId === published.tournament.seasonId));
  const gameRows = (await client.query("SELECT * FROM games ORDER BY id")).rows;
  const teamRows = (await client.query("SELECT * FROM tournament_team_matches ORDER BY id")).rows;
  await tournamentsApi.updateAdmin({ client, user: { ...root, isSuperAdmin: true }, params: { id: String(tournament.id) },
    body: { seasonId: "2026-q2-dataslate", expectedUpdatedAt: published.tournament.updatedAt } });
  const movedGames = (await gamesApi.listCompleted({ client })).games.filter(game => game.tournament?.id === tournament.id);
  assert.ok(movedGames.every(game => game.tournament.seasonId === "2026-q2-dataslate"));
  assert.deepEqual((await client.query("SELECT * FROM games ORDER BY id")).rows, gameRows);
  const afterSeason = await tournamentsApi.getAdmin({ client, user: root, params: { id: String(tournament.id) } });
  assert.deepEqual(afterSeason.finalResults, published.finalResults);
  assert.deepEqual((await client.query("SELECT * FROM tournament_team_matches ORDER BY id")).rows, teamRows);
});


test("running solo replacement keeps standings and historical identity while new games use the replacement", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 3 });
  for (const name of ["Original", "Second", "Third", "Fourth"]) await addUserParticipant(tournament, await createUser(name));
  const replacement = await createUser("Replacement");
  const judge = { ...(await createUser("Judge")), managedTournamentIds: [tournament.id] };
  const params = { id: String(tournament.id) };
  let view = await closeAndStart(tournament);
  const first = view.rounds[0].matches[0];
  const seatId = first.participantAId;
  const originalId = first.participantA.userId;
  const matchParams = { ...params, matchId: String(first.id) };
  view = await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: matchParams,
    body: { scores: scores(originalId, first.participantB.userId) } });
  const originalRating = (await usersRepo.findById(client, originalId)).ratings;
  const oldGame = await gamesRepo.findById(client, first.gameId);
  await tournamentsApi.updateParticipant({ client, user: judge, params: { ...params, participantId: String(seatId) }, body: { userId: replacement.id } });
  view = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.equal(view.participants.find(p => p.id === seatId).userId, replacement.id);
  assert.equal(view.standings.find(row => row.participantId === seatId).matchPoints, 3);
  assert.equal(view.rounds[0].matches[0].participantA.userId, originalId);
  assert.deepEqual((await gamesRepo.findById(client, first.gameId)).playerIds, oldGame.playerIds);
  assert.deepEqual((await usersRepo.findById(client, originalId)).ratings, originalRating);
  assert.equal((await gamesRepo.listCompletedForUser(client, replacement.id)).length, 0);
  // Correcting a historical result still affects the original accounts.
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: matchParams,
    body: { scores: scores(originalId, first.participantB.userId) } });
  assert.equal((await usersRepo.findById(client, replacement.id)).rating, 1000);
  const other = view.rounds[0].matches[1];
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(other.id) },
    body: { scores: scores(other.participantA.userId, other.participantB.userId) } });
  view = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  const next = view.rounds[1].matches.find(m => [m.participantAId, m.participantBId].includes(seatId));
  assert.ok([next.participantA.userId, next.participantB.userId].includes(replacement.id));
  assert.ok((await gamesRepo.findById(client, next.gameId)).playerIds.includes(replacement.id));
});

test("a Swiss proxy keeps one ranked seat, opponents and points for its eventual successor", async () => {
  const { tournament, started, params } = await reviewSoloCup(4);
  const first = started.rounds[0].matches[0];
  const player = first.participantA;
  const seat = { ...params, participantId: String(player.id) };
  const get = () => tournamentsApi.getAdmin({ client, user: root, params });
  for (const match of started.rounds[0].matches) {
    await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) },
      body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
  }
  const before = (await get()).standings.find(row => row.participantId === player.id);
  const judge = { ...(await createUser("Proxy judge")), managedTournamentIds: [tournament.id] };
  const { participant: proxy } = await tournamentsApi.updateParticipant({ client, user: judge, params: seat, body: { proxy: true } });
  const view = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  const [owner] = view.removedParticipants;
  assert.equal(owner.userId, player.userId);
  assert.equal(owner.proxySeatId, proxy.id);
  assert.equal(owner.status, "removed");
  assert.equal(proxy.status, "active");
  assert.equal(proxy.seed, player.seed);
  assert.equal(view.participants.length, 4);
  assert.equal(view.standings.length, 4);
  assert.ok(!view.standings.some(row => row.participantId === proxy.id));
  assert.deepEqual(view.standings.find(row => row.participantId === owner.id), { ...before, participantId: owner.id });
  assert.equal(view.rounds[0].matches[0].participantA.userId, player.userId);
  const next = await tournamentsApi.generateNextRoundAdmin({ client, user: root, params });
  const match = next.rounds[1].matches.find(m => m.participantA.isProxy || m.participantB.isProxy);
  const opponent = match.participantA.isProxy ? match.participantB : match.participantA;
  assert.notEqual(opponent.id, first.participantB.id);
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) },
    body: { scores: scores(-proxy.id, opponent.userId) } });
  const successor = await createUser("Permanent successor");
  await tournamentsApi.updateParticipant({ client, user: judge, params: seat, body: { userId: successor.id } });
  const after = await get();
  assert.deepEqual(after.removedParticipants, []);
  assert.equal(after.participants.length, 4);
  assert.ok(!after.participants.some(p => p.isProxy || p.userId === player.userId));
  assert.equal(after.participants.find(p => p.id === proxy.id).userId, successor.id);
  assert.equal(after.standings.find(row => row.participantId === proxy.id).matchPoints, 6);
  assert.equal(after.rounds[0].matches[0].participantA.userId, player.userId);
  const played = after.rounds[1].matches.find(m => m.id === match.id);
  assert.ok([played.participantA, played.participantB].some(p => p.isProxy && p.userId === null));
  assert.equal((await gamesRepo.listCompletedForUser(client, successor.id)).length, 0);
  assert.equal((await gamesRepo.listCompletedForUser(client, player.userId)).length, 1);
  await assert.rejects(() => restoreSwiss(params, owner), err => err.status === 404);
  await assert.rejects(() => leaveSwiss(params, proxy), err => err.status === 409);
});

test("returning replaces the proxy at capacity, with the original private registration and no duplicate draw", async () => {
  const { started, params } = await reviewSoloCup(4, { registrationLimit: 4 });
  const match = started.rounds[0].matches[0], player = match.participantA;
  const seat = { ...params, participantId: String(player.id) };
  const registration = transactionalApi(require("../../src/api/tournament-registration"));
  const answers = id => registration.getAnswers({ client, user: root, params: { ...params, kind: "participants", entryId: String(id) } });
  const get = () => tournamentsApi.getAdmin({ client, user: root, params });
  const swap = body => tournamentsApi.updateParticipant({ client, user: root, params: seat, body });
  const form = [{ label: "Contact", value: "private" }];
  await client.query("UPDATE tournament_participants SET paid=true, registration_answers=$2 WHERE id=$1", [player.id, JSON.stringify(form)]);
  const { participant: proxy } = await swap({ proxy: true });
  const view = await get();
  const [owner] = view.removedParticipants;
  assert.equal(owner.paid, true);
  assert.deepEqual((await answers(owner.id)).answers, form);
  assert.deepEqual((await answers(proxy.id)).answers, []);
  assert.equal(view.participants.find(p => p.isProxy).paid, undefined);
  await assert.rejects(() => registration.participantPayment({ client, user: root, params: seat, body: { paid: true } }), err => err.status === 409);
  for (const body of [{ proxy: true }, { faction: "Kasrkin" }, { userId: match.participantB.userId }]) {
    await assert.rejects(() => swap(body), err => err.status === 409);
  }
  await assert.rejects(() => restoreSwiss(params, owner, { id: player.userId }), err => err.status === 403);
  const { participant: returned } = await restoreSwiss(params, owner);
  assert.equal(returned.paid, true);
  assert.equal(returned.userId, player.userId);
  assert.equal(returned.id, player.id);
  assert.deepEqual((await answers(returned.id)).answers, form);
  assert.deepEqual((await get()).removedParticipants, []);
  assert.deepEqual((await gamesRepo.findById(client, match.gameId)).playerIds, [player.userId, match.participantB.userId]);
  await swap({ proxy: true });
  const { participant: successor } = await swap({ userId: (await createUser("Fresh registration")).id });
  assert.equal(successor.paid, false);
  assert.deepEqual((await answers(successor.id)).answers, []);
});

test("a guest can return via their proxy before start and deleting a proxy never restores it as a player", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2 });
  const guest = await addUnregisteredParticipant(tournament, "Local guest");
  const params = { id: String(tournament.id) };
  const get = () => tournamentsApi.getAdmin({ client, user: root, params });
  const substitute = () => tournamentsApi.updateParticipant({ client, user: root,
    params: { ...params, participantId: String(guest.id) }, body: { proxy: true } });
  await substitute();
  await assert.rejects(() => addUnregisteredParticipant(tournament, guest.displayName), err => err.status === 409);
  const { participant } = await restoreSwiss(params, (await get()).removedParticipants[0]);
  assert.equal(participant.displayName, guest.displayName);
  assert.equal(participant.status, "joined");
  for (const name of ["Red", "Blue", "Green"]) await addUserParticipant(tournament, await createUser(name));
  const started = await closeAndStart(tournament);
  const match = started.rounds[0].matches.find(m => [m.participantAId, m.participantBId].includes(guest.id));
  const { participant: proxy } = await substitute();
  await leaveSwiss(params, proxy);
  const after = await get();
  assert.equal(after.participants.length, 3);
  assert.equal(after.removedParticipants.length, 1);
  assert.equal(after.removedParticipants[0].displayName, guest.displayName);
  assert.equal(after.removedParticipants[0].isProxy, false);
  assert.equal(after.rounds[0].matches.find(m => m.id === match.id).status, "not_ready");
  await restoreSwiss(params, after.removedParticipants[0]);
  assert.equal((await get()).rounds[0].matches.find(m => m.id === match.id).status, "active");
});

test("an unreplaced proxy has no separate place in published results or the round export", async () => {
  const { tournament, started, params } = await reviewSoloCup(4, { swissRoundCount: 1 });
  const player = started.rounds[0].matches[0].participantA;
  await tournamentsApi.updateParticipant({ client, user: root, params: { ...params, participantId: String(player.id) },
    body: { proxy: true } });
  const current = await tournamentsApi.getAdmin({ client, user: root, params });
  for (const match of current.rounds[0].matches) {
    const winner = match.participantA.userId ?? -match.participantAId;
    const matchParams = { ...params, matchId: String(match.id) };
    const body = { scores: scores(winner, match.participantB.userId) };
    if (match.participantA.isProxy) {
      await assert.rejects(() => tournamentsApi.submitResult({ client, user: { id: player.userId }, params: matchParams, body }),
        err => err.status === 403);
    }
    await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: matchParams, body });
  }
  const view = await tournamentsApi.getAdmin({ client, user: root, params });
  const published = await tournamentsApi.publishFinalStandingsAdminRoute({ client, user: root, params,
    body: { participantIds: view.standings.map(r => r.participantId), standingsRevision: view.standingsRevision } });
  assert.equal(published.finalResults.length, 4);
  assert.ok(!published.finalResults.some(r => r.participantId === player.id));
  assert.equal(published.participants.find(p => p.isProxy).status, "finished");
  const exported = require("../../src/domain/tournaments/export").tournamentExportTable({
    tournament: { ...tournament, finalResults: published.finalResults },
    participants: [...published.participants, ...published.removedParticipants], rounds: published.rounds,
    matches: published.rounds[0].matches
  });
  assert.equal(exported.rows.length, 4);
  const position = exported.rows.findIndex(row => row[2] === player.displayName);
  assert.ok(exported.removedRows.has(position));
  assert.equal(exported.rows[position][4], 3);
  assert.equal(exported.rows[position].at(-1), 3);
});

test("legacy proxy recovery needs a matching audit event and does not duplicate a recovered player", async () => {
  const { started, params } = await reviewSoloCup();
  const { recoverProxyOwners } = require("../../src/db/migrations/236_individual_proxy_seats");
  const [first, second] = started.participants;
  for (const player of [first, second]) {
    await tournamentsApi.updateParticipant({ client, user: root,
      params: { ...params, participantId: String(player.id) }, body: { proxy: true } });
  }
  // Simulate earlier versions that only overwrote the competitive seat.
  await client.query("DELETE FROM tournament_participants WHERE proxy_seat_id IS NOT NULL");
  await client.query("UPDATE tournament_participants SET display_name = 'Different proxy' WHERE id=$1", [second.id]);
  assert.equal((await recoverProxyOwners(client)).rowCount, 1);
  assert.equal((await recoverProxyOwners(client)).rowCount, 0);
  const view = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.deepEqual(view.removedParticipants.map(p => p.userId), [first.userId]);
  assert.equal(view.standings.length, 3);
  assert.ok(view.standings.every(row => ![first.id, second.id].includes(row.participantId)));
  const { participant } = await restoreSwiss(params, view.removedParticipants[0]);
  assert.equal(participant.userId, first.userId);
});

test("legacy removed proxies recover only verified former players without replaying matches", async () => {
  const repair = require("../../src/db/migrations/239_removed_proxy_players");
  const { started, params } = await reviewSoloCup();
  const match = started.rounds[0].matches[0];
  const first = match.participantA, second = match.participantB;
  const get = () => tournamentsApi.getAdmin({ client, user: root, params });
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) },
    body: { scores: scores(first.userId, second.userId) } });
  const original = await get();
  for (const p of [first, second]) {
    const { participant } = await tournamentsApi.updateParticipant({ client, user: root,
      params: { ...params, participantId: String(p.id) }, body: { proxy: true } });
    // Legacy replacements overwrote the player, before separate owners or faction arrays.
    await client.query("DELETE FROM tournament_participants WHERE proxy_seat_id=$1", [p.id]);
    await client.query("UPDATE tournament_audit_events SET before=before-'factions' WHERE entity_id=$1 AND event_type='participant_replace'", [p.id]);
    await leaveSwiss(params, participant);
  }
  await client.query("UPDATE tournament_audit_events SET after=after-'displayName' WHERE entity_id=$1 AND event_type='participant_remove'", [second.id]);
  const history = async () => (await client.query(`SELECT to_jsonb(m) AS match, to_jsonb(g) AS game
    FROM tournament_matches m LEFT JOIN games g ON g.id=m.game_id WHERE m.tournament_id=$1 ORDER BY m.id`, [params.id])).rows;
  const before = await history();
  assert.equal((await repair.up(client)).rowCount, 1);
  assert.equal((await repair.up(client)).rowCount, 0);
  const after = await get();
  assert.deepEqual(await history(), before);
  assert.equal(after.rounds[0].matches.find(m => m.id === match.id).participantA.userId, first.userId);
  assert.deepEqual(after.removedParticipants.map(p => p.userId), [first.userId]);
  assert.equal(after.removedParticipants[0].isProxy, false);
  assert.equal(after.removedParticipants[0].id, first.id);
  assert.equal(after.standings.find(r => r.participantId === first.id).matchPoints,
    original.standings.find(r => r.participantId === first.id).matchPoints);
  await restoreSwiss(params, after.removedParticipants[0]);
  assert.ok((await get()).participants.some(p => p.userId === first.userId && p.status === "active"));
});

test("proxy replacements preserve win-only personal Elo after later linking and replay", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2 });
  for (const name of ["Proxy A", "Proxy B", "Proxy C", "Proxy D"]) await addUserParticipant(tournament, await createUser(name));
  const replacement = await createUser("After Proxy");
  const params = { id: String(tournament.id) };
  let view = await closeAndStart(tournament);
  const originalMatches = view.rounds[0].matches;
  const count = (await client.query("SELECT count(*)::int AS n FROM users")).rows[0].n;
  const proxies = [];
  for (const match of originalMatches) {
    const updated = await tournamentsApi.updateParticipant({ client, user: root,
      params: { ...params, participantId: String(match.participantAId) }, body: { proxy: true } });
    proxies.push(updated.participant);
    assert.equal(updated.participant.userId, null);
    assert.equal(updated.participant.isProxy, true);
    const game = await gamesRepo.findById(client, match.gameId);
    assert.ok(!game.playerIds.includes(match.participantA.userId));
  }
  assert.notEqual(proxies[0].displayName, proxies[1].displayName);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM users")).rows[0].n, count);
  for (const [index, match] of originalMatches.entries()) {
    const playerId = match.participantB.userId;
    const proxyId = -match.participantAId;
    view = await tournamentsApi.saveMatchResultAdmin({ client, user: root,
      params: { ...params, matchId: String(match.id) },
      body: { scores: index ? scores(playerId, proxyId) : scores(proxyId, playerId) } });
    const { elo } = await gamesRepo.findById(client, match.gameId);
    if (index) assert.equal(elo.combined[playerId].delta, 16);
    else assert.equal(elo, null);
    assert.equal((await usersRepo.findById(client, playerId)).rating, index ? 1016 : 1000);
  }
  const seat = proxies[0];
  await tournamentsApi.updateParticipant({ client, user: root,
    params: { ...params, participantId: String(seat.id) }, body: { userId: replacement.id } });
  await require("../../src/api/rating-replay").recalculateCompletedGameRatings(client);
  view = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.equal(view.standings.find(row => row.participantId === seat.id).matchPoints, 3);
  assert.equal(view.rounds[0].matches[0].participantA.isProxy, true);
  assert.equal(view.rounds[0].matches[0].participantA.userId, null);
  assert.equal((await gamesRepo.listCompletedForUser(client, replacement.id)).length, 0);
  assert.equal((await gamesRepo.findById(client, originalMatches[0].gameId)).elo, null);
  const win = await gamesRepo.findById(client, originalMatches[1].gameId);
  assert.equal(win.elo.combined[originalMatches[1].participantB.userId].delta, 16);
});

test("solo replacement rejects outsiders, duplicate players and stale organizer forms", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2 });
  for (const name of ["Access A", "Access B", "Access C", "Access D"]) await addUserParticipant(tournament, await createUser(name));
  const replacement = await createUser("Allowed Replacement");
  const outsider = await createUser("Outside Judge");
  const view = await closeAndStart(tournament);
  const participant = view.participants[0];
  const params = { id: String(tournament.id), participantId: String(participant.id) };
  await assert.rejects(() => tournamentsApi.updateParticipant({ client, user: outsider, params, body: { proxy: true } }), err => err.status === 403);
  await assert.rejects(() => tournamentsApi.updateParticipant({ client, user: root, params, body: { userId: view.participants[1].userId } }), err => err.status === 409);
  const expectedIdentity = { userId: participant.userId, displayName: participant.displayName, isProxy: false };
  const owner = { id: root.id, isAdmin: false };
  await tournamentsApi.updateParticipant({ client, user: owner, params, body: { userId: replacement.id, expectedIdentity } });
  await assert.rejects(() => tournamentsApi.updateParticipant({ client, user: root, params, body: { proxy: true, expectedIdentity } }), err => err.status === 409);
});


test("pending submissions preserve the original player when a replacement occupies the seat", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2 });
  for (const name of ["Pending A", "Pending B", "Pending C", "Pending D"]) await addUserParticipant(tournament, await createUser(name));
  const replacement = await createUser("Pending Replacement");
  const params = { id: String(tournament.id) };
  const started = await closeAndStart(tournament);
  const match = started.rounds[0].matches[0];
  const originalId = match.participantA.userId;
  const result = require("../../src/domain/scoring").calculateSubmittedResult({ scores: scores(originalId, match.participantB.userId) }, originalId, match.participantB.userId);
  const pending = { result, submittedBy: originalId };
  await inTransaction(client, async () => {
    await gamesRepo.savePendingResult(client, match.gameId, { submittedBy: originalId, pendingResult: pending });
    await require("../../src/db/repositories/tournament-matches").update(client, match.id, { status: "pending_confirmation", pendingResult: pending, submittedByUserId: originalId });
  });
  await assert.rejects(() => tournamentsApi.updateParticipant({ client, user: root,
    params: { ...params, participantId: String(match.participantAId) }, body: { proxy: true } }), err => err.status === 409);
  await tournamentsApi.updateParticipant({ client, user: root,
    params: { ...params, participantId: String(match.participantAId) }, body: { userId: replacement.id } });
  const view = await tournamentsApi.confirmResult({ client, user: { id: match.participantB.userId }, params: { ...params, matchId: String(match.id) } });
  const completed = view.rounds[0].matches.find(item => item.id === match.id);
  assert.equal(completed.participantA.userId, originalId);
  assert.equal(completed.winnerParticipantId, match.participantAId);
  assert.equal(view.participants.find(p => p.id === match.participantAId).userId, replacement.id);
  assert.equal(view.standings.find(row => row.participantId === match.participantAId).matchPoints, 3);
  assert.equal((await usersRepo.findById(client, replacement.id)).rating, 1000);
  assert.ok((await gamesRepo.findById(client, match.gameId)).playerIds.includes(originalId));
});

function editablePairingBody(preview) {
  return { expectedRevision: preview.revision, matchups: preview.round.matches.map(match => ({
    matchId: match.id, participantAId: match.participantAId, participantBId: match.participantBId, tableId: match.tableId
  })) };
}

test("active Swiss mission edits reach every open pairing, including unchanged and late games", async () => {
  const { tournament, started, params } = await reviewSoloCup(6, { venueMode: "tts" });
  const round = started.rounds[0];
  const context = { client, user: root, params: { ...params, roundId: String(round.id) } };
  const preview = () => tournamentsApi.getActivePairingsAdmin(context);
  const save = body => tournamentsApi.updateActivePairingsAdmin({ ...context, body });
  const form = editablePairingBody(await preview());
  const mission = { critOp: "Loot", killzone: "Volkus Any", layout: 14 };
  const endsAt = "2027-01-01T12:00:00.000Z";
  for (const invalid of [null, [], { status: "completed" }, { critOp: ["Loot"] }, { critOp: "Reboot" },
    { killzone: "Unknown" }, { killzone: "Volkus 2026", layout: 14 }]) {
    await assert.rejects(save({ ...form, mission: invalid }), { status: 400 });
  }
  const saved = await save({ ...form, mission, endsAt });
  assert.deepEqual(saved.rounds[0].matches.map(m => m.gameId), round.matches.map(m => m.gameId));
  assert.deepEqual(saved.rounds[0].metadata.mission, mission);
  for (const match of saved.rounds[0].matches) assert.deepEqual(match.mission, mission);
  await assert.rejects(save(form), { status: 409 });
  const reopened = await preview();
  assert.deepEqual(reopened.round.mission, mission);
  const edit = editablePairingBody(reopened);
  const [a, b] = edit.matchups;
  [a.participantBId, b.participantBId] = [b.participantBId, a.participantBId];
  const next = { critOp: "Secure", killzone: "Gallowdark", layout: 3 };
  const paired = await save({ ...edit, mission: next });
  assert.equal(paired.rounds[0].metadata.endsAt, endsAt);
  for (const match of paired.rounds[0].matches) assert.deepEqual(match.mission, next);
  await addUserParticipant(tournament, await createUser("Late A"));
  await addUserParticipant(tournament, await createUser("Late B"));
  const publicView = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  assert.equal(publicView.rounds[0].matches.length, 4);
  for (const match of publicView.rounds[0].matches) assert.deepEqual(match.mission, next);
  const untouched = await save(editablePairingBody(await preview()));
  for (const match of untouched.rounds[0].matches) assert.deepEqual(match.mission, next);
  const cleared = await save({ ...editablePairingBody(await preview()), mission: { critOp: "", killzone: "", layout: "" } });
  assert.ok(cleared.rounds[0].matches.every(m => m.mission === null));
});

test("active IRL mission edits preserve table layouts unless a shared map is selected", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2, venueMode: "irl" });
  const context = { client, user: root, params: { id: String(tournament.id) } };
  for (const name of ["One", "Two", "Three", "Four"]) await addUserParticipant(tournament, await createUser(name));
  for (const [index, killzone] of ["Volkus", "Gallowdark"].entries()) {
    await tournamentsApi.addTableAdmin({ ...context, body: { tableNumber: index + 1, killzone, deployment: index + 1 } });
  }
  const started = await closeAndStart(tournament);
  const round = started.rounds[0];
  context.params.roundId = String(round.id);
  const edit = async mission => tournamentsApi.updateActivePairingsAdmin({ ...context, body: {
    ...editablePairingBody(await tournamentsApi.getActivePairingsAdmin(context)), mission
  } });
  const changed = await edit({ critOp: "Secure" });
  for (const [index, match] of changed.rounds[0].matches.entries()) {
    assert.deepEqual(match.mission, { ...round.matches[index].mission, critOp: "Secure" });
  }
  const shared = await edit({ killzone: "Tomb World 2026", layout: 4 });
  for (const match of shared.rounds[0].matches) {
    assert.deepEqual(match.mission, { critOp: "Secure", killzone: "Tomb World 2026", layout: 4 });
  }
  assert.deepEqual(shared.tables, started.tables);
  const restored = await edit({ killzone: "", layout: "" });
  assert.deepEqual(restored.rounds[0].matches, changed.rounds[0].matches);
});

test("an organizer can edit automatic pairings, place a waiting player and roll back all late entrants", async () => {
  const { tournament, started, params } = await reviewSoloCup();
  const round = started.rounds[0];
  const lateA = await addUserParticipant(tournament, await createUser("Late Alpha"));
  const lateB = await addUserParticipant(tournament, await createUser("Late Bravo"));
  const waiting = await addUserParticipant(tournament, await createUser("Late Charlie"));
  // A later seat with an earlier seed makes preview order differ from row-lock order.
  await client.query("UPDATE tournament_participants SET seed = NULL WHERE id = $1", [lateA.id]);
  const context = { client, user: root, params: { ...params, roundId: String(round.id) } };
  const preview = await tournamentsApi.getActivePairingsAdmin(context);
  assert.ok([lateA, lateB, waiting].every(p => preview.participants.some(option => option.id === p.id)));
  assert.equal(preview.participants.at(-1).id, lateA.id);
  const body = editablePairingBody(preview);
  const removed = body.matchups.shift();
  body.removedMatchIds = [removed.matchId];
  const saved = await tournamentsApi.updateActivePairingsAdmin({ ...context, body });
  await assert.rejects(() => tournamentsApi.updateActivePairingsAdmin({ ...context, body }), { status: 409 });
  const players = new Map(saved.participants.map(p => [p.id, p]));
  assert.equal(players.get(waiting.id).status, "pending_placement");
  for (const p of [lateA, lateB]) {
    assert.equal(players.get(p.id).status, "active");
    assert.ok(players.get(p.id).placedAt);
  }
  assert.equal(players.get(removed.participantAId).status, "active");
  assert.equal(players.get(removed.participantBId).status, "active");
  const matches = saved.rounds[0].matches;
  assert.ok(!matches.some(m => m.id === removed.matchId));
  assert.ok(!await gamesRepo.findById(client, round.matches.find(m => m.id === removed.matchId).gameId));
  assert.ok(matches.some(m => m.participantAId === lateA.id && m.participantBId === lateB.id && m.gameId));
  const reopened = await tournamentsApi.getActivePairingsAdmin(context);
  const placement = editablePairingBody(reopened);
  placement.matchups.push({ participantAId: waiting.id, participantBId: removed.participantAId });
  const edited = await tournamentsApi.updateActivePairingsAdmin({ ...context, body: placement });
  assert.equal(edited.participants.find(p => p.id === waiting.id).status, "active");
  assert.ok(edited.rounds[0].matches.some(m => m.participantAId === waiting.id && m.gameId));
  await tournamentsApi.rollbackLatestRoundAdmin({ client, user: root, params, body: { roundId: round.id } });
  const restored = await tournamentsApi.getAdmin({ client, user: root, params });
  for (const p of [lateA, lateB, waiting]) assert.equal(restored.participants.find(player => player.id === p.id).status, "pending_placement");
});

test("Swiss proxies can leave after start and remaining players can be paired without losing history", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 3, ratingPolicy: "unranked" });
  for (const name of ["Repair A", "Repair B", "Proxy Seat A", "Proxy Seat B"]) {
    await addUserParticipant(tournament, await createUser(name));
  }
  const params = { id: String(tournament.id) };
  const started = await closeAndStart(tournament);
  for (const participant of started.participants.slice(2)) {
    await tournamentsApi.updateParticipant({ client, user: root,
      params: { ...params, participantId: String(participant.id) }, body: { proxy: true } });
  }
  const first = await tournamentsApi.getAdmin({ client, user: root, params });
  for (const match of first.rounds[0].matches) {
    const key = participant => participant.userId ?? -participant.id;
    await tournamentsApi.saveMatchResultAdmin({ client, user: root,
      params: { ...params, matchId: String(match.id) }, body: { scores: scores(key(match.participantA), key(match.participantB)) } });
  }
  await tournamentsApi.generateNextRoundAdmin({ client, user: root, params, body: {} });
  const before = await tournamentsApi.getAdmin({ client, user: root, params });
  const history = before.rounds[0];
  const historyMatches = await require("../../src/db/repositories/tournament-matches").listByRound(client, history.id);
  const historyGames = await gamesRepo.listByIds(client, history.matches.map(match => match.gameId));
  const active = before.rounds.at(-1);
  params.roundId = String(active.id);
  const stale = await tournamentsApi.getActivePairingsAdmin({ client, user: root, params });
  for (const participant of before.participants.filter(p => p.isProxy)) {
    await tournamentsApi.removeParticipant({ client, user: root,
      params: { ...params, participantId: String(participant.id) }, body: { expectedIdentity: {
        userId: participant.userId, displayName: participant.displayName, isProxy: true
      } } });
  }
  await assert.rejects(() => tournamentsApi.updateActivePairingsAdmin({ client, user: root, params,
    body: editablePairingBody(stale) }), error => error.status === 409);
  const preview = await tournamentsApi.getActivePairingsAdmin({ client, user: root, params });
  const body = editablePairingBody(preview);
  body.matchups = body.matchups.map(match => ({ ...match, participantAId: null, participantBId: null }));
  body.matchups[0].participantAId = preview.participants[0].id;
  body.matchups[0].participantBId = preview.participants[1].id;
  const saved = await tournamentsApi.updateActivePairingsAdmin({ client, user: root, params, body });
  assert.equal(saved.participants.length, 2);
  assert.deepEqual(await require("../../src/db/repositories/tournament-matches").listByRound(client, history.id), historyMatches);
  assert.deepEqual(await gamesRepo.listByIds(client, history.matches.map(match => match.gameId)), historyGames);
  const kept = saved.rounds.at(-1).matches;
  const forfeits = active.matches.filter(m => m.participantA.isProxy && m.participantB.isProxy);
  assert.deepEqual(kept.filter(m => m.doubleForfeit).map(m => m.id), forfeits.map(m => m.id));
  assert.equal(kept.length, 1 + forfeits.length);
  const match = kept.find(m => !m.doubleForfeit);
  assert.equal(match.status, "active");
  assert.equal(match.isBye, false);
  assert.deepEqual([match.participantAId, match.participantBId], preview.participants.map(p => p.id));
  const game = await gamesRepo.findById(client, match.gameId);
  assert.deepEqual(game.playerIds, [match.participantA.userId, match.participantB.userId]);
  const gameParticipants = (await client.query("SELECT tournament_participant_id,is_proxy FROM game_participants WHERE game_id=$1 ORDER BY slot", [game.id])).rows;
  assert.deepEqual(gameParticipants, [match.participantAId, match.participantBId].map(id => ({ tournament_participant_id: id, is_proxy: false })));
  assert.ok((await gamesRepo.listByIds(client, active.matches.map(m => m.gameId))).every(old => old.id === game.id));
});

test("active Swiss editor protects submitted results, player coverage, scope and unchanged canonical games", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2 });
  for (let index = 0; index < 8; index += 1) await addUserParticipant(tournament, await createUser(`Protected ${index}`));
  const started = await closeAndStart(tournament);
  const params = { id: String(tournament.id), roundId: String(started.rounds[0].id) };
  const [completed, pending] = started.rounds[0].matches;
  const killzone = { critOp: "Loot", killzone: "Gallowdark", layout: 1 };
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(completed.id) },
    body: { killzone, scores: scores(completed.participantA.userId, completed.participantB.userId) } });
  const result = require("../../src/domain/scoring").calculateSubmittedResult({ killzone, scores: scores(pending.participantA.userId, pending.participantB.userId) }, pending.participantA.userId, pending.participantB.userId);
  const pendingResult = { result, submittedBy: pending.participantA.userId };
  await inTransaction(client, async () => {
    await gamesRepo.savePendingResult(client, pending.gameId, { submittedBy: pending.participantA.userId, pendingResult });
    await require("../../src/db/repositories/tournament-matches").update(client, pending.id, { status: "pending_confirmation", pendingResult });
  });
  const preview = await tournamentsApi.getActivePairingsAdmin({ client, user: root, params });
  assert.equal(preview.lockedMatches.length, 2);
  assert.equal(preview.round.matches.length, 2);
  const gamesBefore = (await client.query("SELECT * FROM games ORDER BY id")).rows;
  const ratingsBefore = (await client.query("SELECT id,rating,rating_tts,rating_irl FROM users ORDER BY id")).rows;
  await assert.rejects(() => tournamentsApi.getActivePairingsAdmin({ client, user: { id: pending.participantA.userId }, params }), error => error.status === 403);
  await assert.rejects(() => tournamentsApi.getActivePairingsAdmin({ client, user: root, params: { ...params, roundId: "999999" } }), error => error.status === 404);
  const valid = editablePairingBody(preview);
  await assert.rejects(() => tournamentsApi.updateActivePairingsAdmin({ client, user: root, params,
    body: { ...valid, matchups: [...valid.matchups, { matchId: completed.id }] } }), error => error.status === 400);
  await assert.rejects(() => tournamentsApi.updateActivePairingsAdmin({ client, user: root, params,
    body: { ...valid, matchups: valid.matchups.map((m, i) => i ? m : { ...m, participantAId: pending.participantAId }) } }), error => error.status === 400);
  await assert.rejects(() => tournamentsApi.updateActivePairingsAdmin({ client, user: root, params,
    body: { ...valid, matchups: valid.matchups.map((m, i) => i ? m : { ...m, participantAId: null }) } }), error => error.status === 400);
  await assert.rejects(() => tournamentsApi.removeParticipant({ client, user: root,
    params: { ...params, participantId: String(pending.participantAId) }, body: { expectedIdentity: {
      userId: pending.participantA.userId, displayName: pending.participantA.displayName, isProxy: false
    } } }), error => error.status === 409);
  const saved = await tournamentsApi.updateActivePairingsAdmin({ client, user: root, params, body: valid });
  assert.deepEqual(saved.rounds[0].matches.map(m => m.gameId), started.rounds[0].matches.map(m => m.gameId));
  const fresh = await tournamentsApi.getActivePairingsAdmin({ client, user: root, params });
  const mission = { critOp: "Transmission", killzone: "Volkus 2026", layout: 5 };
  await assert.rejects(tournamentsApi.updateActivePairingsAdmin({ client, user: { id: pending.participantA.userId }, params,
    body: { ...editablePairingBody(fresh), mission } }), { status: 403 });
  const updated = await tournamentsApi.updateActivePairingsAdmin({ client, user: root, params,
    body: { ...editablePairingBody(fresh), mission } });
  assert.deepEqual(updated.rounds[0].matches, saved.rounds[0].matches.map(match => ({ ...match, mission })));
  assert.deepEqual(updated.standings, saved.standings);
  const reopened = await tournamentsApi.getActivePairingsAdmin({ client, user: root, params });
  assert.deepEqual(reopened.lockedMatches, fresh.lockedMatches.map(match => ({ ...match, mission })));
  assert.deepEqual((await client.query("SELECT * FROM games ORDER BY id")).rows, gamesBefore);
  assert.deepEqual((await client.query("SELECT id,rating,rating_tts,rating_irl FROM users ORDER BY id")).rows, ratingsBefore);
});

test("resetting one Swiss result against a removed proxy restores an editable slot and preserves other results", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2, ratingPolicy: "unranked", venueMode: "irl" });
  for (const name of ["Max", "Other A", "Proxy Seat", "Other B"]) await addUserParticipant(tournament, await createUser(name));
  const params = { id: String(tournament.id) };
  const started = await closeAndStart(tournament);
  const target = started.rounds[0].matches[0];
  await tournamentsApi.updateParticipant({ client, user: root,
    params: { ...params, participantId: String(target.participantBId) }, body: { proxy: true } });
  const current = await tournamentsApi.getAdmin({ client, user: root, params });
  for (const match of current.rounds[0].matches) {
    const key = participant => participant.userId ?? -participant.id;
    await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(match.id) },
      body: { scores: scores(key(match.participantA), key(match.participantB)) } });
  }
  const proxy = current.participants.find(p => p.isProxy);
  await tournamentsApi.removeParticipant({ client, user: root, params: { ...params, participantId: String(proxy.id) },
    body: { expectedIdentity: { userId: null, displayName: proxy.displayName, isProxy: true } } });
  const publicView = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  assert.equal(publicView.participants.some(p => p.id === proxy.id), false);
  assert.equal(publicView.rounds[0].matches.find(m => m.id === target.id).participantB.displayName, proxy.displayName);
  const adminView = await tournamentsApi.getAdmin({ client, user: root, params });
  const other = adminView.rounds[0].matches.find(m => m.id !== target.id);
  const otherGame = await gamesRepo.findById(client, other.gameId);
  params.matchId = String(target.id);
  const preview = await tournamentsApi.previewMatchResetAdmin({ client, user: root, params });
  assert.equal(preview.match.participantB.displayName, proxy.displayName);
  await assert.rejects(() => tournamentsApi.resetMatchResultAdmin({ client, user: root, params,
    body: { expectedRevision: preview.revision } }), error => error.status === 400);
  await assert.rejects(() => tournamentsApi.resetMatchResultAdmin({ client, user: root, params,
    body: { expectedRevision: "stale", confirmResultsReset: true } }), error => error.status === 409);
  const saved = await tournamentsApi.resetMatchResultAdmin({ client, user: root, params,
    body: { expectedRevision: preview.revision, confirmResultsReset: true } });
  const reset = saved.rounds[0].matches.find(m => m.id === target.id);
  assert.equal(saved.rounds[0].status, "active");
  assert.equal(reset.status, "not_ready");
  assert.equal(reset.participantAId, target.participantAId);
  assert.equal(reset.participantBId, null);
  assert.equal(reset.gameId, null);
  assert.equal(reset.result, null);
  assert.equal(reset.winnerParticipantId, null);
  assert.equal(reset.tableId, target.tableId);
  assert.deepEqual(reset.mission, target.mission);
  assert.equal(saved.standings.find(row => row.participantId === target.participantAId).matchPoints, 0);
  assert.equal(saved.standings.find(row => row.participantId === proxy.id).matchPoints, 0);
  assert.equal(saved.removedParticipants[0].id, proxy.id);
  assert.deepEqual(saved.rounds[0].matches.find(m => m.id === other.id), other);
  assert.deepEqual(await gamesRepo.findById(client, other.gameId), otherGame);
  assert.equal(await gamesRepo.findById(client, target.gameId), null);
  const audit = (await client.query("SELECT * FROM tournament_audit_events WHERE event_type='match_result_reset'")).rows;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].before.match.id, target.id);
  assert.ok(audit[0].before.match.result);
  await assert.rejects(() => tournamentsApi.previewMatchResetAdmin({ client, user: root, params }), error => error.status === 409);
});

test("Swiss result reset replays later Elo and rejects old rounds and unauthorized callers", async () => {
  const alpha = await createUser("Reset Alpha");
  const outside = await createUser("Reset Outside");
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 2 });
  await addUserParticipant(tournament, alpha);
  for (const name of ["Reset Bravo", "Reset Charlie", "Reset Delta"]) await addUserParticipant(tournament, await createUser(name));
  const started = await closeAndStart(tournament);
  const match = activeMatchForUser(started, alpha.id);
  const opponentId = matchOpponentUserId(match, alpha.id);
  const params = { id: String(tournament.id), matchId: String(match.id) };
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params, body: { scores: scores(alpha.id, opponentId) } });
  const later = await gamesRepo.insert(client, { approvedOpsId: "approved-ops-2025", playerIds: [alpha.id, outside.id] });
  await gamesApi.submitResult({ client, user: alpha, params: { id: String(later.id) }, body: { scores: scores(alpha.id, outside.id) } });
  await gamesApi.respondToResult({ client, user: outside, params: { id: String(later.id), action: "confirm-result" } });
  const resultBefore = (await gamesRepo.findById(client, later.id)).result;
  await assert.rejects(() => tournamentsApi.previewMatchResetAdmin({ client, user: alpha, params }), error => error.status === 403);
  await assert.rejects(() => tournamentsApi.resetMatchResultAdmin({ client, user: alpha, params, body: {} }), error => error.status === 403);
  const preview = await tournamentsApi.previewMatchResetAdmin({ client, user: root, params });
  const saved = await tournamentsApi.resetMatchResultAdmin({ client, user: root, params,
    body: { expectedRevision: preview.revision, confirmResultsReset: true } });
  const reset = saved.rounds[0].matches.find(m => m.id === match.id);
  assert.equal(reset.status, "active");
  assert.notEqual(reset.gameId, match.gameId);
  assert.equal((await gamesRepo.findById(client, reset.gameId)).status, "open");
  assert.equal((await usersRepo.findById(client, alpha.id)).rating, 1016);
  assert.equal((await usersRepo.findById(client, opponentId)).rating, 1000);
  assert.equal((await usersRepo.findById(client, outside.id)).rating, 984);
  assert.equal((await gamesRepo.findById(client, later.id)).elo[alpha.id].before, 1000);
  assert.deepEqual((await gamesRepo.findById(client, later.id)).result, resultBefore);
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params, body: { scores: scores(alpha.id, opponentId) } });
  await client.query("INSERT INTO tournament_rounds (tournament_id,round_number,status) VALUES ($1,2,'active')", [tournament.id]);
  await assert.rejects(() => tournamentsApi.previewMatchResetAdmin({ client, user: root, params }), error => error.status === 409);
  await assert.rejects(() => tournamentsApi.resetMatchResultAdmin({ client, user: root, params,
    body: { expectedRevision: preview.revision, confirmResultsReset: true } }), error => error.status === 409);
});

test("only a super administrator can move an event and its existing results to another season", async () => {
  const tournament = await createPublishedTournament({ format: "swiss", swissRoundCount: 1, seasonId: "2026-q2-dataslate" });
  const params = { id: String(tournament.id) };
  const superAdmin = { ...root, isSuperAdmin: true };
  for (const name of ["Season Alpha", "Season Bravo", "Season Charlie", "Season Delta"]) {
    await addUserParticipant(tournament, await createUser(name));
  }
  const started = await closeAndStart(tournament);
  for (const match of started.rounds[0].matches) {
    await tournamentsApi.saveMatchResultAdmin({ client, user: root,
      params: { ...params, matchId: String(match.id) }, body: { scores: scores(match.participantA.userId, match.participantB.userId) } });
  }
  const before = await tournamentsApi.getAdmin({ client, user: root, params });
  const beforeGames = (await client.query("SELECT * FROM games ORDER BY id")).rows;
  const beforeMatches = (await client.query("SELECT * FROM tournament_matches ORDER BY id")).rows;
  const beforeRatings = (await client.query("SELECT id,rating,rating_tts,rating_irl FROM users ORDER BY id")).rows;
  assert.ok((await gamesApi.listCompleted({ client })).games.every(game => game.tournament.seasonId === "2026-q2-dataslate"));
  const body = { seasonId: "2026-q3-dataslate", expectedUpdatedAt: before.tournament.updatedAt };
  await assert.rejects(() => tournamentsApi.updateAdmin({ client, user: root, params, body }), error => error.status === 403);
  await assert.rejects(() => tournamentsApi.updateAdmin({ client, user: { id: 999 }, params, body }), error => error.status === 403);
  await assert.rejects(() => tournamentsApi.updateAdmin({ client, user: superAdmin, params,
    body: { seasonId: body.seasonId } }), error => error.status === 409);
  await assert.rejects(() => tournamentsApi.updateAdmin({ client, user: superAdmin, params,
    body: { ...body, expectedUpdatedAt: "stale" } }), error => error.status === 409);
  await assert.rejects(() => tournamentsApi.updateAdmin({ client, user: superAdmin, params,
    body: { ...body, seasonId: "unknown-season" } }), error => error.status === 400);

  await tournamentsApi.updateAdmin({ client, user: superAdmin, params, body });
  const after = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.equal(after.tournament.seasonId, "2026-q3-dataslate");
  assert.deepEqual(after.rounds, before.rounds);
  assert.deepEqual(after.standings, before.standings);
  assert.deepEqual((await client.query("SELECT * FROM games ORDER BY id")).rows, beforeGames);
  assert.deepEqual((await client.query("SELECT * FROM tournament_matches ORDER BY id")).rows, beforeMatches);
  assert.deepEqual((await client.query("SELECT id,rating,rating_tts,rating_irl FROM users ORDER BY id")).rows, beforeRatings);
  assert.ok((await gamesApi.listCompleted({ client })).games.every(game => game.tournament.seasonId === "2026-q3-dataslate"));
  const events = (await client.query("SELECT * FROM tournament_audit_events WHERE event_type='season_changed'")).rows;
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].before, { seasonId: "2026-q2-dataslate" });
  assert.deepEqual(events[0].after, { seasonId: "2026-q3-dataslate" });

  const published = await tournamentsApi.publishFinalStandingsAdmin({ client, user: root, params,
    body: { participantIds: after.standings.map(row => row.participantId) } });
  assert.equal(published.tournament.status, "completed");
  await assert.rejects(() => tournamentsApi.updateAdmin({ client, user: superAdmin, params,
    body: { seasonId: "2026-q2-dataslate", name: "Changed after completion", expectedUpdatedAt: published.tournament.updatedAt } }), error => error.status === 409);
  await tournamentsApi.updateAdmin({ client, user: superAdmin, params,
    body: { seasonId: "2026-q2-dataslate", expectedUpdatedAt: published.tournament.updatedAt } });
  const moved = await tournamentsApi.getAdmin({ client, user: root, params });
  assert.deepEqual(moved.finalResults, published.finalResults);
  assert.equal(moved.tournament.status, "completed");
  assert.ok((await gamesApi.listCompleted({ client })).games.every(game => game.tournament.seasonId === "2026-q2-dataslate"));
});

test("IRL venue addresses persist in public lists, remain optional and can change after start", async () => {
  const withoutAddress = await createPublishedTournament({ venueMode: "irl", startsAt: "2030-01-01T10:00:00Z" });
  assert.equal(withoutAddress.venueAddress, "");
  const tournament = await createPublishedTournament({ venueMode: "irl", venueAddress: "  Ереван, улица 1  " });
  const params = { id: String(tournament.id) };
  assert.equal(tournament.venueAddress, "Ереван, улица 1");
  const listed = await tournamentsApi.listPublic({ client });
  assert.deepEqual(listed.tournaments.map(item => item.id), [tournament.id, withoutAddress.id]);
  assert.equal(listed.tournaments[0].venueAddress, "Ереван, улица 1");
  const detail = await tournamentsApi.getPublic({ client, params: { slug: tournament.slug }, query: new URLSearchParams() });
  assert.equal(detail.tournament.venueAddress, "Ереван, улица 1");
  await tournamentsApi.updateAdmin({ client, user: root, params, body: { venueMode: "tts" } });
  assert.equal((await tournamentsApi.listPublic({ client })).tournaments[0].venueAddress, "");
  await tournamentsApi.updateAdmin({ client, user: root, params, body: { venueMode: "irl", venueAddress: "New venue" } });
  await client.query("UPDATE tournaments SET status = 'in_progress' WHERE id = $1", [tournament.id]);
  const changed = await tournamentsApi.updateAdmin({ client, user: root, params, body: { venueAddress: "Ереван, улица 2" } });
  assert.equal(changed.tournament.status, "in_progress");
  assert.equal(changed.tournament.venueAddress, "Ереван, улица 2");
  const cleared = await tournamentsApi.updateAdmin({ client, user: root, params, body: { venueAddress: "" } });
  assert.equal(cleared.tournament.venueAddress, "");
  assert.equal((await client.query("SELECT venue_address FROM tournaments WHERE id = $1", [tournament.id])).rows[0].venue_address, "");
  await client.query("UPDATE tournaments SET status = 'completed' WHERE id = $1", [tournament.id]);
  await assert.rejects(tournamentsApi.updateAdmin({ client, user: root, params, body: { venueAddress: "Read-only" } }), /read-only/);
});

test("registration questions keep private, labelled answers after the organizer changes the form", async () => {
  const fields = [
    { id: "city", title: "Travelling from", type: "text", required: true },
    { id: "level", title: "Experience", type: "select", choices: ["First tournament", "Returning"] },
    { id: "consent", title: "Accept rules", type: "checkbox", required: true },
    { id: "internal", title: "Hidden question", type: "textarea", visible: false, required: true }
  ];
  const tournament = await createPublishedTournament({ registrationFields: fields });
  const params = { id: String(tournament.id) };
  const player = await createUser("Solo applicant");
  const publicPage = () => tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  assert.deepEqual((await publicPage()).tournament.registrationFields.map(f => f.id), ["city", "level", "consent"]);
  const join = registrationAnswers => tournamentsApi.join({ client, user: player, params, body: { faction: "Kasrkin", registrationAnswers } });
  const answers = { city: "Private test answer", level: "Returning", consent: true };
  for (const invalid of [{ ...answers, city: " " }, { ...answers, consent: false }, { ...answers, level: "Unknown" }, { ...answers, internal: "hidden" }]) {
    await assert.rejects(join(invalid), { status: 400 });
  }
  const { participant } = await join(answers);
  await tournamentsApi.updateAdmin({ client, user: root, params, body: { registrationFields: [] } });
  const route = require("../../src/api/routes-tournaments").find(r => r.path.endsWith("/registration-answers/:kind/:entryId"));
  assert.equal(route.permission, "tournament.manage");
  const authorize = user => require("../../src/api/authorization").authorize({ client, route, user, params });
  await assert.rejects(authorize(player), { status: 403 });
  const getAnswers = tournamentId => route.handler({ client, user: root, params: { id: tournamentId, kind: "participants", entryId: participant.id } });
  await authorize(root);
  const other = await createPublishedTournament({ name: "Another registration" });
  await assert.rejects(getAnswers(other.id), { status: 404 });
  const result = await getAnswers(tournament.id);
  assert.deepEqual(result.answers, [
    { id: "city", title: "Travelling from", value: answers.city },
    { id: "level", title: "Experience", value: answers.level },
    { id: "consent", title: "Accept rules", value: true }
  ]);
  assert.ok(!JSON.stringify(await publicPage()).includes(answers.city));
});

test("team registration validates the roster's answers before creating its entry", async () => {
  const players = await Promise.all(["Captain Forms", "Second Forms", "Third Forms"].map(name => createUser(name)));
  const team = await createThreePlayerTeam("Registration team", players);
  const tournament = await createPublishedTournament({ name: "Registration team cup", participantMode: "team",
    format: "swiss", swissRoundCount: 1, singleEliminationSize: null, teamSize: 3, pairingType: "shield_sword",
    registrationFields: [{ id: "arrival", title: "Arrival notes", type: "textarea", required: true }] });
  const params = { id: String(tournament.id) };
  const register = registrationAnswers => inTransaction(client, () => teamTournamentsApi.registerRoster({
    client, params, user: players[0], body: { teamId: team.id, captainUserId: players[0].id, registrationAnswers,
      members: players.map((player, index) => ({ userId: player.id, faction: ["Kasrkin", "Legionaries", "Novitiates"][index] })) }
  }));
  await assert.rejects(register({}), { status: 400 });
  const response = await register({ arrival: "Team registration private note" });
  const route = require("../../src/api/routes-tournaments").find(r => r.path.endsWith("/registration-answers/:kind/:entryId"));
  const result = await route.handler({ client, user: root, params: { ...params, kind: "rosters", entryId: response.body.roster.id } });
  assert.deepEqual(result.answers, [
    { id: "arrival", title: "Arrival notes", value: "Team registration private note" }
  ]);
  const publicView = await tournamentsApi.getPublic({ client, user: null, params: { slug: tournament.slug } });
  assert.ok(!JSON.stringify(publicView).includes("Team registration private note"));
});

for (const side of ["participantA", "participantB"]) test(`an organizer records a 12-0 technical win for ${side}`, async () => {
  const { started, params } = await reviewSoloCup(4, { ratingPolicy: "ranked", challengeCreditPolicy: "count" });
  const match = started.rounds[0].matches[0];
  const winner = match[side], loser = match[side === "participantA" ? "participantB" : "participantA"];
  const matchParams = { ...params, matchId: String(match.id) };
  const save = (user, body) => tournamentsApi.saveMatchResultAdmin({ client, user, params: matchParams, body });
  const ratings = async () => (await client.query("SELECT id, rating_tts, rating_irl, rating_combined FROM users ORDER BY id")).rows;
  const initial = await ratings();

  // Players cannot award it, and the winner must belong to the match.
  await assert.rejects(tournamentsApi.submitResult({ client, user: { id: winner.userId }, params: matchParams,
    body: { technicalWinnerId: winner.userId } }), { status: 400 });
  await assert.rejects(save({ id: winner.userId }, { technicalWinnerId: winner.userId }), { status: 403 });
  await assert.rejects(save(root, { technicalWinnerId: root.id }), { status: 400 });

  // It also replaces a result that was already rated.
  await save(root, { scores: scores(loser.userId, winner.userId) });
  assert.notDeepEqual(await ratings(), initial);
  const saved = await save(root, { technicalWinnerId: winner.userId });
  const completed = saved.rounds[0].matches.find(item => item.id === match.id);
  assert.equal(completed.status, "completed");
  assert.equal(completed.winnerParticipantId, winner.id);
  assert.equal(completed.result.technical, true);
  assert.equal(completed.result.scores[winner.userId].total, 12);
  assert.equal(completed.result.scores[loser.userId].total, 0);
  assert.equal(completed.result.challengeCredit, false);
  assert.deepEqual([completed.elo[winner.userId].delta, completed.elo[loser.userId].delta], [16, -16]);
  const change = async id => Number((await ratings()).find(p => p.id === id).rating_combined) - Number(initial.find(p => p.id === id).rating_combined);
  assert.deepEqual([await change(winner.userId), await change(loser.userId)], [16, -16]);
  const row = id => saved.standings.find(item => item.participantId === id);
  assert.deepEqual([row(winner.id).matchPoints, row(winner.id).wins, row(winner.id).totalVp, row(winner.id).vpDiff], [3, 1, 12, 12]);
  assert.deepEqual([row(loser.id).matchPoints, row(loser.id).losses, row(loser.id).vpDiff], [0, 1, -12]);

  // A later played game replays Elo history and keeps the technical win rated.
  const other = started.rounds[0].matches[1];
  await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: { ...params, matchId: String(other.id) },
    body: { scores: scores(other.participantA.userId, other.participantB.userId) } });
  assert.deepEqual([await change(winner.userId), await change(loser.userId)], [16, -16]);

  // Correcting it back to a played result restores the ordinary scoring.
  const corrected = await save(root, { scores: scores(winner.userId, loser.userId) });
  const played = corrected.rounds[0].matches.find(item => item.id === match.id);
  assert.equal(played.result.technical, undefined);
  assert.equal(played.elo[winner.userId].delta, 16);
  assert.deepEqual([await change(winner.userId), await change(loser.userId)], [16, -16]);
});

test("a technical win does not wait for hidden pre-match choices", async () => {
  const { started, params } = await reviewSoloCup(4, { tacOpChoice: true, approvedOpsId: "approved-ops-2026" });
  const match = started.rounds[0].matches[0];
  const matchParams = { ...params, matchId: String(match.id) };
  await assert.rejects(tournamentsApi.saveMatchResultAdmin({ client, user: root, params: matchParams,
    body: { scores: scores(match.participantA.userId, match.participantB.userId) } }), { status: 409 });
  const saved = await tournamentsApi.saveMatchResultAdmin({ client, user: root, params: matchParams,
    body: { technicalWinnerId: match.participantB.userId } });
  assert.equal(saved.rounds[0].matches[0].winnerParticipantId, match.participantBId);
});

for (const pairingType of ["shield_sword", "sword_shield_classic"]) test(`a technical win counts as a 12-0 game in a ${pairingType} team match`, async () => {
  const { params, started } = await reviewTeamCup(pairingType, false);
  await tournamentsApi.updateAdmin({ client, user: root, params, body: { tacOpChoice: true } });
  const match = started.teamMatches[0];
  const paired = await inTransaction(client, () => teamTournamentsApi.manualPairings({ client, user: root,
    params: { ...params, matchId: String(match.id) }, body: { pairings: match.rosterA.members.map((member, index) => ({
      rosterAMemberId: member.id, rosterBMemberId: match.rosterB.members[index].id,
      tableId: match.tableIds[index], mission: match.missions[index].critOp
    })) } }));
  const links = paired.teamMatch.games;
  const act = (link, user, body, action) => inTransaction(client, () => teamTournamentsApi.handleGameRequest({ client, user,
    params: { id: String(link.gameId) }, body }, action));
  const [a] = links[0].game.playerIds;
  await assert.rejects(act(links[0], { id: a }, { technicalWinnerId: a }, "submit"), error => [400, 409].includes(error.status));
  await assert.rejects(act(links[0], { id: a }, { technicalWinnerId: a }, "admin-save"), { status: 403 });
  await assert.rejects(act(links[0], root, { technicalWinnerId: root.id }, "admin-save"), { status: 400 });
  for (const link of links) {
    const saved = await act(link, root, { technicalWinnerId: link.game.playerIds[0] }, "admin-save");
    assert.equal(saved.result.technical, true);
    assert.deepEqual(link.game.playerIds.map(id => saved.elo[id].delta), [16, -16]);
  }
  const data = await tournamentsApi.getAdmin({ client, user: root, params });
  const completed = data.teamMatches.find(item => item.id === match.id);
  assert.equal(completed.phase, "completed");
  assert.deepEqual([completed.teamTournamentPointsA, completed.teamTournamentPointsB], pairingType === "shield_sword" ? [2, 0] : [9, 0]);
  if (pairingType === "shield_sword") assert.deepEqual([completed.teamGamePointsA, completed.teamGamePointsB], [60, 0]);
});
