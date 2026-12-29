const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { TEST_DATABASE_URL } = require("../helpers/db");
const { migrate } = require("../../src/db/migrate");
const cups = require("../../src/api/tournaments");
const teams = require("../../src/api/team-tournaments");
const users = require("../../src/db/repositories/users");
const clubs = require("../../src/db/repositories/player-teams");
const matches = require("../../src/db/repositories/team-matches");
const games = require("../../src/db/repositories/games");
const gamesApi = require("../../src/api/games");
const live = require("../../src/api/tournament-live");
const { saveTableImage } = require("../../src/api/tournament-table-images");
const { pngImage } = require("../helpers/png");
let pool, client, admin, otherAdmin;
const PNG = `data:image/png;base64,${pngImage(300, 200).toString("base64")}`;
const tableSetup = [{ killzone: "Volkus", deployment: 1, imageData: PNG }, { killzone: "Gallowdark", deployment: 2 }, { killzone: "Octarius", deployment: 3 }];
const context = (cup, body = {}, user = admin) => ({ client, user, params: { id: cup.id }, body });
test.before(async () => { pool = new Pool(require("../helpers/schema").poolOptions); await migrate(pool); });
test.after(async () => { await pool.end(); });
test.beforeEach(async () => {
  client = await pool.connect();
  await client.query("TRUNCATE games, tournaments, player_teams, users RESTART IDENTITY CASCADE");
  admin = await person("Live Admin", true);
  otherAdmin = await person("Other Admin", true);
});
test.afterEach(() => client.release());
async function person(name, isAdmin = false) { return users.insert(client, { name, passwordHash: "s:h", isAdmin, rating: 1000 }); }
async function club(n) {
  const people = await Promise.all([0, 1, 2].map(slot => person(`Player ${n} ${slot}`)));
  const team = await clubs.insert(client, { name: `Club ${n}`, nameKey: `club ${n}`, slug: `club-${n}`, leaderUserId: people[0].id, logoData: PNG });
  for (const [index, player] of people.entries()) await clubs.addMembership(client, team.id, player, index ? "member" : "leader");
  return { team, people, body: { teamId: team.id, captainUserId: people[0].id, members: people.map(player => ({ userId: player.id, faction: "Kommandos" })) } };
}
async function cup(limit = null) {
  const { body: { tournament } } = await cups.createAdmin({ client, user: admin, body: {
    name: "Live cup", description: "Tournament live tests", startsAt: "2026-09-19T12:00:00Z", format: "swiss", swissRoundCount: 3,
    participantMode: "team", teamSize: 3, registrationLimit: limit, logoData: PNG
  } });
  await cups.publishAdmin(context(tournament, { status: "registration_open" }));
  return tournament;
}

test("reserved rosters occupy capacity and are filled in place before start", async () => {
  const tournament = await cup(1);
  const group = await club(1);
  await assert.rejects(() => teams.registerRoster(context(tournament, { reserve: true, name: "Slot" }, group.people[1])), error => error.status === 403);
  const { body: { roster } } = await teams.registerRoster(context(tournament, { reserve: true, name: "Reserved slot" }));
  assert.equal(roster.isReserve, true);
  assert.equal(roster.members.length, 0);
  assert.equal((await cups.getPublic({ ...context(tournament), params: { slug: tournament.slug } })).rosters[0].id, roster.id);
  await assert.rejects(() => teams.registerRoster(context(tournament, group.body)), /Registration limit/);
  await cups.closeRegistration(context(tournament));
  await assert.rejects(() => cups.generateNextRoundAdmin(context(tournament, { tables: tableSetup })), /Incomplete/);
  await client.query("UPDATE tournament_team_rosters SET paid=TRUE WHERE id=$1", [roster.id]);
  const filled = await teams.updateRoster({ ...context(tournament, group.body, otherAdmin), params: { id: tournament.id, rosterId: roster.id } });
  assert.equal(filled.roster.id, roster.id);
  assert.equal(filled.roster.seed, roster.seed);
  assert.equal(filled.roster.paid, true);
  assert.equal(filled.roster.isReserve, false);
  assert.equal(filled.roster.members.length, 3);
});

test("non-owner admin restores first-round pairs and images; all roster members can follow pairing", async () => {
  const tournament = await cup();
  const groups = [];
  for (let n = 0; n < 4; n++) { const group = await club(n); groups.push(group); await teams.registerRoster(context(tournament, group.body)); }
  await cups.closeRegistration(context(tournament, {}, otherAdmin));
  const generated = await cups.generateNextRoundAdmin(context(tournament, { tables: tableSetup }, otherAdmin));
  await cups.startAdmin(context(tournament, {}, otherAdmin));
  const snapshot = await live.logo({ client, params: { kind: "roster", id: generated.rosters[0].id } });
  assert.deepEqual(snapshot.buffer, pngImage(300, 200), "starting must retain the stored logo, not save its display URL");
  for (const player of groups[0].people) assert.equal((await matches.listActivePairingsForCaptain(client, player.id)).length, 1);
  assert.equal((await matches.listActivePairingsForCaptain(client, otherAdmin.id)).length, 0);
  const first = generated.teamMatches[0];
  await assert.rejects(() => teams.roll({ ...context(tournament, {}, groups[0].people[1]), params: { id: tournament.id, matchId: first.id } }), error => error.status === 403);
  const rolled = await cups.rollbackLatestRoundAdmin(context(tournament, {}, otherAdmin));
  assert.equal(rolled.rounds.length, 0);
  assert.equal(rolled.tournament.roundDraft.tables[0].imageId, generated.tables[0].imageId);
  await assert.rejects(() => cups.rollbackLatestRoundAdmin(context(tournament)), /Finish editing the restored round/);
  const restored = await cups.generateNextRoundAdmin(context(tournament, {}, otherAdmin));
  assert.deepEqual(restored.teamMatches.map(m => [m.rosterAId, m.rosterBId]), generated.teamMatches.map(m => [m.rosterAId, m.rosterBId]));
  assert.equal(restored.tables[0].imageId, generated.tables[0].imageId);
  assert.equal(restored.tournament.roundDraft, null);
  const match = restored.teamMatches[0];
  const game = await games.insert(client, { sourceType: "team_match_game", sourceSlot: 1, sourceId: match.id, playerIds: [match.rosterA.members[0].userId, match.rosterB.members[0].userId] });
  await matches.insertGameLink(client, { teamMatchId: match.id, gameId: game.id, slot: 1, rosterAMemberId: match.rosterA.members[0].id, rosterBMemberId: match.rosterB.members[0].id, mission: {} });
  await client.query("UPDATE games SET status='pending_confirmation', pending_result='{}' WHERE id=$1", [game.id]);
  await assert.rejects(() => cups.rollbackLatestRoundAdmin(context(tournament)), /submitted team-match results/);
  assert.ok(await games.findById(client, game.id));
});

test("images survive terrain changes; compact replies do not repeat image data or match rosters", async () => {
  const tournament = await cup();
  const group = await club(1);
  await teams.registerRoster(context(tournament, group.body));
  const imageId = await saveTableImage(client, tournament.id, tableSetup[0]);
  assert.equal(await saveTableImage(client, tournament.id, { killzone: "Octarius", deployment: 6 }, { imageId, killzone: "Volkus", deployment: 1 }), imageId);
  assert.equal(await saveTableImage(client, tournament.id, { killzone: "Octarius", deployment: 6, imageId: null }, { imageId }), null);
  const full = await cups.getAdmin(context(tournament));
  const compact = await cups.getAdmin({ ...context(tournament), query: new URLSearchParams("compact=1") });
  assert.equal(compact.compactTeamTournament, true);
  assert.ok(!JSON.stringify(compact).includes("data:image"));
  assert.deepEqual(full.auditEvents, []);
  const image = await live.logo({ client, params: { kind: "tournament", id: tournament.id }, user: null });
  assert.deepEqual(image.buffer, pngImage(300, 200));
  const cached = await live.logo({ client, params: { kind: "tournament", id: tournament.id }, req: { headers: { "if-none-match": image.headers.ETag } } });
  assert.equal(cached.status, 304);
});

test("team Swap preserves original factions on a legacy game and restores the registration on round rollback", async () => {
  const tournament = await cup();
  const registration = require("../../src/api/my-registration");
  const swapRounds = require("../../src/db/repositories/tournament-swap-rounds");
  const gameParticipants = require("../../src/db/repositories/game-participants");
  await cups.updateAdmin(context(tournament, { swapLimit: 2, swapRequiredLosses: 0 }));
  for (const n of [1, 2, 3, 4]) {
    const group = await club(n);
    await teams.registerRoster(context(tournament, group.body));
  }
  await cups.closeRegistration(context(tournament));
  await cups.generateNextRoundAdmin(context(tournament, { tables: tableSetup }));
  const started = await cups.startAdmin(context(tournament));
  const match = started.teamMatches[0];
  const [a, b] = [match.rosterA.members[0], match.rosterB.members[0]];
  const owner = context(tournament, {}, { id: a.userId });
  const game = await games.insert(client, { sourceType: "team_match_game", sourceId: match.id,
    sourceSlot: 1, playerIds: [a.userId, b.userId] });
  await matches.insertGameLink(client, { teamMatchId: match.id, gameId: game.id, slot: 1,
    rosterAMemberId: a.id, rosterBMemberId: b.id, mission: {} });
  const form = await registration.get(owner);
  await registration.swap({ ...owner, body: { version: form.version, factions: ["Kasrkin"] } });
  await swapRounds.changeRoundFactions(client, tournament.id, 2);
  const entrant = await client.query("SELECT factions FROM tournament_team_roster_members WHERE id=$1", [a.id]);
  assert.deepEqual(entrant.rows[0].factions, ["Kasrkin"]);
  const [recorded] = await gameParticipants.listByGameIds(client, [game.id]);
  assert.equal(recorded.factionSnapshot, "Kommandos");
  assert.deepEqual(recorded.factions, ["Kommandos"]);
  const compact = await cups.getAdmin({ ...context(tournament), query: new URLSearchParams("compact=1") });
  const historical = compact.teamMatches.find(row => row.id === match.id);
  assert.deepEqual(historical.rosterA.members.find(member => member.id === a.id).factions, ["Kommandos"]);
  assert.equal(historical.rosterB, undefined);
  const [detail] = await teams.attachTeamGameDetails(client, [game]);
  assert.deepEqual(detail.players[0].factions, ["Kommandos"]);
  await swapRounds.changeRoundFactions(client, tournament.id, 2, true);
  const restored = await registration.get(owner);
  assert.deepEqual(restored.swap.currentFactions, ["Kommandos"]);
  assert.deepEqual(restored.factions, ["Kasrkin"]);
  assert.equal(restored.swap.remaining, 1);
});

test("team deadlines persist through prepared rounds and rollback; roster search uses the existing public contact", async () => {
  const tournament = await cup();
  const groups = [await club(1), await club(2), await club(3), await club(4)];
  for (const group of groups) await teams.registerRoster(context(tournament, group.body));
  const player = groups[0].people[0];
  await client.query("UPDATE users SET telegram_contact = '@public_contact' WHERE id = $1", [player.id]);
  await cups.closeRegistration(context(tournament));
  const endsAt = "2026-10-30T19:30:00.000Z";
  await assert.rejects(() => cups.generateNextRoundAdmin(context(tournament, { tables: tableSetup, endsAt: "invalid" })), error => error.status === 400);
  assert.equal((await cups.getAdmin(context(tournament))).rounds.length, 0);
  const prepared = await cups.generateNextRoundAdmin(context(tournament, { tables: tableSetup, endsAt }));
  assert.equal(prepared.rounds[0].metadata.endsAt, endsAt);
  assert.equal((await cups.previewNextRoundAdmin(context(tournament))).round.endsAt, endsAt);
  await cups.startAdmin(context(tournament));
  const publicData = await cups.getPublic({ client, user: null, params: { slug: tournament.slug } });
  assert.equal(publicData.rounds[0].metadata.endsAt, endsAt);
  assert.equal(publicData.rosters.flatMap(roster => roster.members).find(member => member.userId === player.id).user.telegramContact, '@public_contact');
  await cups.rollbackLatestRoundAdmin(context(tournament));
  assert.equal((await cups.previewNextRoundAdmin(context(tournament))).round.endsAt, endsAt);
  assert.equal((await cups.generateNextRoundAdmin(context(tournament))).rounds[0].metadata.endsAt, endsAt);
  await cups.rollbackLatestRoundAdmin(context(tournament));
  assert.equal((await cups.generateNextRoundAdmin(context(tournament, { endsAt: null }))).rounds[0].metadata.endsAt, null);
});

test("revision observes committed changes and stale admin edits are rejected", async () => {
  const tournament = await cup();
  const before = await live.revision({ client });
  const writer = await pool.connect();
  try {
    await writer.query("BEGIN");
    await writer.query("UPDATE tournaments SET name='Pending name' WHERE id=$1", [tournament.id]);
    const pending = await live.revision({ client });
    await writer.query("COMMIT");
    const committed = await live.revision({ client });
    assert.notEqual(before.revision, committed.revision);
    assert.notEqual(pending.revision, committed.revision, "a revision fetched before commit must not hide the subsequent commit");
  } finally { await writer.query("ROLLBACK"); writer.release(); }
  const current = await cups.getAdmin(context(tournament));
  await cups.updateAdmin(context(tournament, { name: "Other edit", expectedUpdatedAt: current.tournament.updatedAt }, otherAdmin));
  await assert.rejects(() => cups.updateAdmin(context(tournament, { name: "Stale edit", expectedUpdatedAt: current.tournament.updatedAt })), error => error.status === 409);
});

const roundTables = require("../../src/api/round-tables");
const rounds = require("../../src/db/repositories/tournament-rounds");
const roundTableInput = selected => selected.map(({ id, tableNumber, killzone, deployment, imageId }) => ({ id, tableNumber, killzone, deployment, imageId }));
async function preparedRound(rosterCount = 4) {
  const tournament = await cup();
  for (let n = 0; n < rosterCount; n++) { const group = await club(n); await teams.registerRoster(context(tournament, group.body)); }
  await cups.closeRegistration(context(tournament));
  const data = await cups.generateNextRoundAdmin(context(tournament, { tables: tableSetup }));
  const request = { ...context(tournament, {}, otherAdmin), params: { id: tournament.id, roundId: data.rounds[0].id } };
  const preview = await roundTables.getAdmin(request);
  return { tournament, data, request, preview };
}

test("team round previews draw within TP groups and generating preserves the selected preview", async (t) => {
  const { tournament, data } = await preparedRound(8);
  await cups.startAdmin(context(tournament));
  const winners = new Set();
  for (const match of data.teamMatches) {
    winners.add(match.rosterAId);
    await matches.update(client, match.id, { phase: "completed", teamTournamentPointsA: 2, teamTournamentPointsB: 0,
      teamGamePointsA: 40, teamGamePointsB: 20, completedAt: new Date().toISOString() });
  }
  await rounds.update(client, data.rounds[0].id, { status: "completed", completedAt: new Date().toISOString() });
  let randomState = 1;
  t.mock.method(Math, "random", () => {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return randomState / 0x100000000;
  });
  const signatures = new Set();
  let selected;
  for (let seed = 1; seed <= 12; seed++) {
    randomState = seed;
    const preview = await cups.previewNextRoundAdmin(context(tournament));
    const pairs = preview.round.matches;
    selected ||= pairs.map(({ rosterAId, rosterBId }) => ({ rosterAId, rosterBId }));
    assert.ok(pairs.every(pair => winners.has(pair.rosterAId) === winners.has(pair.rosterBId)));
    signatures.add(pairs.map(pair => [pair.rosterAId, pair.rosterBId].sort((a, b) => a - b).join(":")).sort().join("|"));
  }
  assert.ok(signatures.size > 1, "fresh previews must draw different opponents");
  assert.equal((await rounds.listByTournament(client, tournament.id)).length, 1, "preview must not persist or alter rounds");
  randomState = 999;
  await cups.generateNextRoundAdmin(context(tournament, { matchups: selected, tables: data.tables }));
  const saved = await cups.getAdmin(context(tournament));
  const actual = saved.teamMatches.filter(match => match.roundNumber === 2)
    .map(({ rosterAId, rosterBId }) => ({ rosterAId, rosterBId }));
  assert.deepEqual(actual, selected, "saving must preserve the reviewed pairs, not draw again");
});

test("confirming a team game in a later Elo season keeps the submission date and author", async () => {
  const { tournament, data } = await preparedRound();
  await cups.startAdmin(context(tournament));
  const match = data.teamMatches[0];
  await matches.update(client, match.id, { phase: "in_progress" });
  const a = match.rosterA.members[1], b = match.rosterB.members[1];
  const game = await games.insert(client, { sourceType: "team_match_game", sourceSlot: 1, sourceId: match.id,
    venueMode: tournament.venueMode, playerIds: [a.userId, b.userId] });
  await matches.insertGameLink(client, { teamMatchId: match.id, gameId: game.id, slot: 1,
    rosterAMemberId: a.id, rosterBMemberId: b.id, mission: {} });
  const score = n => ({ crit: n, tac: n, kill: n, primary: "crit", faction: "Kommandos" });
  const submittedAt = "2025-09-19T19:59:59.000Z";
  await games.savePendingResult(client, game.id, { submittedBy: a.userId, pendingResult: {
    submittedBy: a.userId, submittedAt, submittedAs: "player",
    result: { winnerId: a.userId, scores: { [a.userId]: score(6), [b.userId]: score(1) } }
  } });
  await client.query("UPDATE games SET submitted_at=$2 WHERE id=$1", [game.id, submittedAt]);
  const { game: confirmed } = await gamesApi.respondToResult({ client, user: { id: b.userId },
    params: { id: String(game.id), action: "confirm-result" } });
  assert.equal(confirmed.submittedAt, submittedAt);
  assert.equal(confirmed.submittedBy, a.userId);
  assert.equal(confirmed.result.confirmedBy, b.userId);
  assert.equal(confirmed.elo.combined[a.userId].after, 1016);
  assert.equal((await users.findById(client, a.userId)).ratings.combined, 1000);
});

test("correcting a team game after account deletion preserves its original date and opponent ratings", async () => {
  const { tournament, data } = await preparedRound();
  await cups.startAdmin(context(tournament));
  const match = data.teamMatches[0];
  await matches.update(client, match.id, { phase: "in_progress" });
  const a = match.rosterA.members[1], b = match.rosterB.members[1];
  const game = await games.insert(client, { sourceType: "team_match_game", sourceSlot: 1, sourceId: match.id,
    venueMode: tournament.venueMode, playerIds: [a.userId, b.userId] });
  await matches.insertGameLink(client, { teamMatchId: match.id, gameId: game.id, slot: 1,
    rosterAMemberId: a.id, rosterBMemberId: b.id, mission: {} });
  // Replay starts at 1000. The administrator's dated change must precede the
  // game so the two frozen ratings remain reproducible after account deletion.
  await require("../helpers/access").grantOwner(client, admin);
  await require("../../src/api/admin").updateUser({
    client, user: admin, params: { id: String(b.userId) },
    body: { ratingTts: 1400, ratingIrl: 1400, ratingCombined: 1200 }
  });
  const score = n => ({ crit: n, tac: n, kill: n, primary: "crit", faction: "Kommandos" });
  const save = (left, right) => teams.handleGameRequest({ client, user: admin, params: { id: String(game.id) },
    body: { skipPreMatch: true, scores: { [a.userId]: score(left), [b.userId]: score(right) } } }, "admin-save");
  const original = await save(6, 1);
  assert.equal(original.elo[b.userId].before, 1400);
  assert.equal(original.elo.combined[b.userId].before, 1200);
  assert.equal(original.elo[a.userId].delta, 29);
  await client.query("DELETE FROM users WHERE id=$1", [b.userId]);
  const corrected = await save(1, 6);
  assert.equal(corrected.submittedAt, original.submittedAt);
  assert.equal(corrected.result.winnerId, b.userId);
  assert.equal(corrected.elo[a.userId].delta, -3);
  assert.deepEqual(corrected.elo[b.userId], { before: 1400, after: 1403, delta: 3 });
  assert.deepEqual(corrected.elo.combined[b.userId], { before: 1200, after: 1208, delta: 8 });
  assert.equal((await users.findById(client, a.userId)).ratings.combined, 992);
});

test("statistics expose each confirmed personal game before its team match finishes, with a new live revision", async () => {
  const { tournament, data } = await preparedRound();
  await cups.startAdmin(context(tournament));
  const match = data.teamMatches[0];
  await matches.update(client, match.id, { phase: "in_progress" });
  const personal = [];
  for (let index = 0; index < 3; index++) {
    const a = match.rosterA.members[index];
    const b = match.rosterB.members[index];
    const game = await games.insert(client, { sourceType: "team_match_game", sourceSlot: index + 1, sourceId: match.id, playerIds: [a.userId, b.userId] });
    await matches.insertGameLink(client, { teamMatchId: match.id, gameId: game.id, slot: index + 1,
      rosterAMemberId: a.id, rosterBMemberId: b.id, mission: {} });
    personal.push(game);
  }
  const [a, b] = personal[0].playerIds;
  const result = { winnerId: a, scores: { [a]: { total: 16 }, [b]: { total: 12 } } };
  const before = await live.revision({ client });
  await games.saveFinalResult(client, personal[0].id, { result, elo: null });
  await client.query("UPDATE games SET status='pending_confirmation', pending_result=$2::jsonb WHERE id=$1",
    [personal[1].id, JSON.stringify({ result })]);
  assert.notEqual((await live.revision({ client })).revision, before.revision);
  for (const query of [new URLSearchParams(), new URLSearchParams("compact=1")]) {
    for (const view of [await cups.getAdmin({ ...context(tournament), query }),
      await cups.getPublic({ ...context(tournament, {}, null), params: { slug: tournament.slug }, query })]) {
      assert.equal(view.teamMatches.find(item => item.id === match.id).phase, "in_progress");
      const completed = view.tournamentGames.filter(game => game.status === "completed" && game.result);
      assert.deepEqual(completed.map(game => game.id), [personal[0].id]);
      assert.deepEqual(completed[0].result, result);
      assert.equal(completed[0].players.length, 2);
      assert.ok(completed[0].players.every(player => player.faction === "Kommandos"));
    }
  }
  const gameParams = { id: String(personal[0].id) };
  assert.deepEqual((await gamesApi.getOne({ client, user: admin, params: gameParams })).game.players.map(player => player.faction),
    ["Kommandos", "Kommandos"], "the game page also restores legacy factions from the original roster members");
  await client.query("UPDATE game_participants SET faction_snapshot='Kasrkin' WHERE game_id=$1 AND slot=1", [personal[0].id]);
  const saved = await cups.getPublic({ ...context(tournament, {}, null), params: { slug: tournament.slug } });
  assert.deepEqual(saved.tournamentGames.find(game => game.id === personal[0].id).players.map(player => player.faction),
    ["Kasrkin", "Kommandos"], "a saved game faction takes precedence over the roster faction");
  assert.deepEqual((await gamesApi.getOne({ client, user: admin, params: gameParams })).game.players.map(player => player.faction),
    ["Kasrkin", "Kommandos"]);
  await games.clearResult(client, personal[0].id);
  const reopened = await cups.getAdmin(context(tournament));
  assert.equal(reopened.tournamentGames.filter(game => game.status === "completed" && game.result).length, 0);
});

test("editing prepared tables retains the round and pairings; Undo restores an editable numbered draft", async () => {
  const { tournament, data, request, preview } = await preparedRound();
  const selected = roundTableInput(preview.tables).map((table, index) => ({ ...table, tableNumber: 10 + index, deployment: 6 - index }));
  const saved = await roundTables.updateAdmin({ ...request, body: { tables: [...selected].reverse(), expectedUpdatedAt: preview.round.updatedAt } });
  assert.equal(saved.round.id, data.rounds[0].id);
  assert.deepEqual(saved.tables.map(table => table.tableNumber), [10, 11, 12]);
  assert.equal(saved.tables[0].imageId, preview.tables[0].imageId);
  const unchanged = await cups.getAdmin(context(tournament));
  assert.deepEqual(unchanged.teamMatches.map(match => [match.id, match.rosterAId, match.rosterBId, match.phase]),
    data.teamMatches.map(match => [match.id, match.rosterAId, match.rosterBId, match.phase]));
  assert.equal(unchanged.tournament.roundDraft, null);
  await assert.rejects(() => cups.rollbackLatestRoundAdmin(context(tournament, { roundId: 999999 })), error => error.status === 409);
  const undone = await cups.rollbackLatestRoundAdmin(context(tournament, { roundId: saved.round.id }, otherAdmin));
  assert.equal(undone.rounds.length, 0);
  assert.deepEqual(undone.tournament.roundDraft.tables.map(table => table.tableNumber), [10, 11, 12]);
  assert.equal(undone.tournament.roundDraft.tables[0].imageId, preview.tables[0].imageId);
  const resumed = await cups.previewNextRoundAdmin(context(tournament));
  assert.equal(resumed.restoredDraft, true);
  assert.deepEqual(resumed.tables.map(table => table.tableNumber), [10, 11, 12]);
  const [a, b] = data.teamMatches;
  const matchups = [{ rosterAId: a.rosterAId, rosterBId: b.rosterBId }, { rosterAId: b.rosterAId, rosterBId: a.rosterBId }];
  const regenerated = await cups.generateNextRoundAdmin(context(tournament, { matchups,
    tables: selected.map((table, index) => ({ ...table, tableNumber: 20 + index })) }));
  assert.deepEqual(regenerated.teamMatches.map(match => ({ rosterAId: match.rosterAId, rosterBId: match.rosterBId })), matchups);
  assert.deepEqual(regenerated.tables.map(table => table.tableNumber), [20, 21, 22]);
  assert.equal(regenerated.tables[0].imageId, preview.tables[0].imageId);
  await cups.startAdmin(context(tournament));
  const restored = await cups.getAdmin(context(tournament));
  assert.deepEqual(restored.teamMatches.map(match => match.id), regenerated.teamMatches.map(match => match.id));
});

test("editing active tables preserves pending/completed results, captain choices and other rounds", async () => {
  const { tournament, data, request } = await preparedRound();
  await cups.startAdmin(context(tournament));
  const first = data.teamMatches[0];
  const table = data.tables[0];
  const mission = { critOp: "Orb", killzone: table.killzone, layout: table.deployment, imageId: table.imageId };
  const assignments = [{ slot: 1, tableId: table.id, mission }];
  await matches.update(client, first.id, {
    phase: "in_progress", rollResult: 6, attackerRosterId: first.rosterAId,
    pairings: [{ slot: 1, rosterAMemberId: first.rosterA.members[0].id, rosterBMemberId: first.rosterB.members[0].id }],
    environment: { step: "complete", assignments },
    pairingHistory: [{ action: "environment", before: { phase: "environment_selection", environment: { step: 4, assignments } } }]
  });
  for (const [index, status] of ["pending_confirmation", "completed"].entries()) {
    const game = await games.insert(client, { sourceType: "team_match_game", sourceSlot: index + 1, sourceId: first.id, playerIds: [first.rosterA.members[index].userId, first.rosterB.members[index].userId] });
    await matches.insertGameLink(client, { teamMatchId: first.id, gameId: game.id, slot: index + 1,
      rosterAMemberId: first.rosterA.members[index].id, rosterBMemberId: first.rosterB.members[index].id, tableId: table.id, mission });
    await client.query("UPDATE games SET status=$2, pending_result=$3::jsonb, result=$4::jsonb, elo=$5::jsonb WHERE id=$1",
      [game.id, status, status === "pending_confirmation" ? '{"result":{"winner":"a"}}' : null,
        status === "completed" ? '{"winner":"b"}' : null, status === "completed" ? '{"delta":15}' : null]);
  }
  const before = await matches.findById(client, first.id);
  const gameRows = (await client.query("SELECT * FROM games ORDER BY id")).rows;
  const secondRound = await rounds.insert(client, { tournamentId: tournament.id, roundNumber: 2, status: "active", metadata: { tables: data.tables, missions: first.missions } });
  const later = await matches.insert(client, { tournamentId: tournament.id, roundId: secondRound.id, roundNumber: 2, bracketPosition: 1,
    rosterAId: first.rosterAId, rosterBId: first.rosterBId, tableIds: first.tableIds, missions: first.missions });
  const preview = await roundTables.getAdmin(request);
  const imageData = "data:image/png;base64," + pngImage(200, 300, [40, 100, 200]).toString("base64");
  const saved = await roundTables.updateAdmin({ ...request, body: { expectedUpdatedAt: preview.round.updatedAt,
    tables: roundTableInput(preview.tables).map((value, index) => ({ ...value, tableNumber: index + 50,
      deployment: 6, ...(index === 0 ? { killzone: "Tomb World", imageData } : {}) })) } });
  const after = await matches.findById(client, first.id);
  for (const field of ["id", "phase", "rollResult", "pairings", "attackerRosterId", "pairingRevision", "shieldAConfirmed", "tableIds"]) {
    assert.deepEqual(after[field], before[field], field + " must be preserved");
  }
  assert.deepEqual((await client.query("SELECT * FROM games ORDER BY id")).rows, gameRows);
  assert.equal(after.environment.assignments[0].mission.critOp, "Orb");
  assert.equal(after.environment.assignments[0].mission.killzone, "Tomb World");
  assert.equal(after.pairingHistory[0].before.environment.assignments[0].mission.killzone, "Tomb World");
  for (const link of after.games) {
    assert.equal(link.table.tableNumber, 50);
    assert.equal(link.mission.critOp, "Orb");
    assert.equal(link.mission.imageId, saved.tables[0].imageId);
    assert.equal(link.table.killzone, "Tomb World");
  }
  assert.notEqual(saved.tables[0].imageId, table.imageId);
  assert.deepEqual((await rounds.listByTournament(client, tournament.id)).find(round => round.id === secondRound.id), secondRound);
  assert.deepEqual(await matches.findById(client, later.id), { ...later, games: [] });
  const rosterView = await teams.getRoster({ ...context(tournament), params: { rosterId: first.rosterAId } });
  assert.equal(rosterView.teamMatches.find(match => match.id === first.id).games[0].table.tableNumber, 50);
  const imageRemoved = await roundTables.updateAdmin({ ...request, body: { expectedUpdatedAt: saved.round.updatedAt,
    tables: roundTableInput(saved.tables).map(value => ({ ...value, imageId: null })) } });
  assert.equal(imageRemoved.tables[0].imageId, null);
  assert.equal((await matches.findById(client, first.id)).games[0].mission.imageId, undefined);
  assert.equal((await rounds.listByTournament(client, tournament.id))[1].metadata.tables[0].imageId, table.imageId);
});

test("round table editor rejects pairings, invalid slots/numbers, non-admins, stale edits and foreign images", async () => {
  const { tournament, request, preview } = await preparedRound();
  const selected = roundTableInput(preview.tables);
  const body = { tables: selected, expectedUpdatedAt: preview.round.updatedAt };
  const spectator = await person("Spectator");
  await assert.rejects(() => roundTables.getAdmin({ ...request, user: spectator }), error => error.status === 403);
  await assert.rejects(() => roundTables.updateAdmin({ ...request, user: null, body }), error => error.status === 403);
  await assert.rejects(() => roundTables.getAdmin({ ...request, params: { ...request.params, roundId: 999999 } }), error => error.status === 404);
  for (const invalid of [
    { ...body, matchups: [] }, { ...body, expectedUpdatedAt: "stale" }, { tables: selected },
    { ...body, tables: selected.slice(1) },
    { ...body, tables: selected.map(value => ({ ...value, tableNumber: 1 })) },
    ...[0, -1, 1.2, true, 2147483648].map(tableNumber => ({ ...body, tables: selected.map((value, index) => index ? value : { ...value, tableNumber }) })),
    { ...body, tables: selected.map((value, index) => index ? value : { ...value, id: 999999 }) },
    { ...body, tables: selected.map(value => ({ ...value, rosterAId: 123 })) }
  ]) await assert.rejects(() => roundTables.updateAdmin({ ...request, body: invalid }));
  const other = await cup();
  const foreignImage = await saveTableImage(client, other.id, tableSetup[0]);
  await assert.rejects(() => roundTables.updateAdmin({ ...request, body: { ...body,
    tables: selected.map(value => ({ ...value, imageId: foreignImage })) } }), /does not belong/);
  assert.deepEqual(await roundTables.getAdmin(request), preview);
  const beforeImageCount = (await client.query("SELECT COUNT(*) FROM tournament_table_images")).rows;
  await client.query("BEGIN");
  try {
    const imageData = "data:image/png;base64," + pngImage(200, 200).toString("base64");
    await assert.rejects(() => roundTables.updateAdmin({ ...request, body: { ...body,
      tables: selected.map((value, index) => ({ ...value, imageData: index === 0 ? imageData : "invalid" })) } }));
  } finally { await client.query("ROLLBACK"); }
  assert.deepEqual((await client.query("SELECT COUNT(*) FROM tournament_table_images")).rows, beforeImageCount);
  const saved = await roundTables.updateAdmin({ ...request, body });
  await assert.rejects(() => roundTables.updateAdmin({ ...request, body }), error => error.status === 409);
  assert.deepEqual((await roundTables.getAdmin(request)).round, saved.round);
  await client.query("UPDATE tournaments SET status='completed' WHERE id=$1", [tournament.id]);
  await assert.rejects(() => roundTables.updateAdmin({ ...request, body: { ...body, expectedUpdatedAt: saved.round.updatedAt } }), error => error.status === 409);
});

const scoped = async (tournament) => (await live.revision({ client,
  query: new URLSearchParams({ tournament: String(tournament.id) }) })).revision;

test("a tournament's own revision moves on its committed changes and on nothing else", async () => {
  const first = await cup(), second = await cup();
  const group = await club(1);
  await teams.registerRoster(context(first, group.body));
  let a = await scoped(first), b = await scoped(second);
  assert.match(a, /^t\d+:\d+:\d+$/);
  assert.notEqual(a, b);
  const step = async (label, change, moves) => {
    await change();
    const [nextA, nextB] = [await scoped(first), await scoped(second)];
    assert.equal(nextA !== a, moves, label);
    assert.equal(nextB, b, `${label}: the other tournament`);
    a = nextA;
  };

  const writer = await pool.connect();
  try {
    await writer.query("BEGIN");
    await writer.query("UPDATE tournaments SET name='Pending name' WHERE id=$1", [first.id]);
    await writer.query("UPDATE tournaments SET description='Twice in one transaction' WHERE id=$1", [first.id]);
    await step("a change that is not committed yet", async () => {}, false);
    await writer.query("COMMIT");
  } finally { await writer.query("ROLLBACK"); writer.release(); }
  await step("the commit", async () => {}, true);
  const rows = async () => (await client.query("SELECT count(*)::int AS n FROM tournament_feed_changes WHERE tournament_id=$1", [first.id])).rows[0].n;
  const counted = await rows();

  await step("a new account", () => person("Stranger"), false);
  await step("a challenge game between strangers", async () => {
    const [x, y] = [await person("Left"), await person("Right")];
    const game = await games.insert(client, { challengeId: null, playerIds: [x.id, y.id] });
    await games.saveFinalResult(client, game.id, { result: { winnerId: x.id, scores: {} }, elo: null });
  }, false);
  const player = group.people[1];
  await step("a roster player's new name", () => client.query("UPDATE users SET name='Renamed', name_key='renamed' WHERE id=$1", [player.id]), true);
  await step("a roster player's rating", () => users.setRatings(client, player.id, { tts: 1010, irl: 1000, combined: 1010 }), true);
  await step("a roster player's password", () => client.query("UPDATE users SET password_hash='s:other' WHERE id=$1", [player.id]), false);
  await step("the team's new name", () => client.query("UPDATE player_teams SET name='Renamed club', name_key='renamed club' WHERE id=$1", [group.team.id]), true);
  await step("the team's rating", () => clubs.setRating(client, group.team.id, "tts", 1100), false);
  await step("a reset of every team rating", () => client.query("UPDATE player_teams SET rating_tts = 1000, rating_irl = 1000"), false);
  await step("an update that changes nothing", () => client.query("UPDATE tournament_team_rosters SET paid = paid WHERE tournament_id=$1", [first.id]), false);
  await step("a roster edit", () => client.query("UPDATE tournament_team_rosters SET paid = NOT paid WHERE tournament_id=$1", [first.id]), true);
  await step("a judge", () => client.query("INSERT INTO tournament_judges (tournament_id, user_id, granted_by) VALUES ($1,$2,$3)", [first.id, otherAdmin.id, admin.id]), true);
  assert.equal(await rows(), counted + 5, "one row per transaction that touched the tournament");

  await client.query("UPDATE tournaments SET name='Other cup' WHERE id=$1", [second.id]);
  assert.equal(await scoped(first), a);
  assert.notEqual(await scoped(second), b);

  // Without a usable id the caller gets the platform-wide revision, as old clients do.
  const platform = /^\d+:\d+:\d+:/;
  assert.match((await live.revision({ client })).revision, platform);
  for (const value of ["", "abc", "0", "-3", "1.5", "99999999999"]) {
    assert.match((await live.revision({ client, query: new URLSearchParams({ tournament: value }) })).revision, platform, value);
  }
  const mine = await live.revision({ client, user: { id: admin.id, isAdmin: true, managedTournamentIds: [first.id] },
    query: new URLSearchParams({ tournament: String(first.id) }) });
  assert.deepEqual([mine.revision, mine.isAdmin, mine.managedTournamentIds], [a, true, [first.id]]);
});

test("finishing a team match moves the revision of its tournament only", async () => {
  async function running(offset) {
    const tournament = await cup();
    for (let n = 0; n < 4; n++) { const group = await club(offset + n); await teams.registerRoster(context(tournament, group.body)); }
    await cups.closeRegistration(context(tournament));
    const data = await cups.generateNextRoundAdmin(context(tournament, { tables: tableSetup }));
    await cups.startAdmin(context(tournament));
    return { tournament, match: data.teamMatches[0] };
  }
  async function play({ tournament, match }) {
    await matches.update(client, match.id, { phase: "in_progress" });
    const score = n => ({ crit: n, tac: n, kill: n, primary: "crit", faction: "Kommandos" });
    for (let index = 0; index < 3; index++) {
      const a = match.rosterA.members[index], b = match.rosterB.members[index];
      const game = await games.insert(client, { sourceType: "team_match_game", sourceSlot: index + 1, sourceId: match.id,
        venueMode: tournament.venueMode, playerIds: [a.userId, b.userId] });
      await matches.insertGameLink(client, { teamMatchId: match.id, gameId: game.id, slot: index + 1,
        rosterAMemberId: a.id, rosterBMemberId: b.id, mission: {} });
      await teams.handleGameRequest({ client, user: admin, params: { id: String(game.id) },
        body: { skipPreMatch: true, scores: { [a.userId]: score(6), [b.userId]: score(1) } } }, "admin-save");
    }
    return matches.findById(client, match.id);
  }
  const earlier = await running(0), later = await running(10);
  const finished = await play(earlier);
  assert.equal(finished.phase, "completed");
  assert.ok(finished.teamElo);
  const [before, other] = [await scoped(later.tournament), await scoped(earlier.tournament)];
  const ratings = async () => (await client.query("SELECT id, rating_tts, rating_irl FROM player_teams ORDER BY id")).rows;
  const wonBefore = await ratings();

  const second = await play(later);
  assert.equal(second.phase, "completed");
  assert.notEqual(await scoped(later.tournament), before);
  // The replay of team ratings leaves the finished match of the other
  // tournament as it was, so the pages of that tournament have nothing to reload.
  assert.equal(await scoped(earlier.tournament), other);
  assert.deepEqual(await matches.findById(client, earlier.match.id), finished);
  const now = await ratings();
  assert.deepEqual(now.slice(0, 4), wonBefore.slice(0, 4));
  assert.equal(now.filter(row => row.rating_tts + row.rating_irl !== 2000).length, 4);
});

test("every table that carries a tournament reports its changes to that tournament", async () => {
  const { rows: carrying } = await client.query(`
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'tournaments' AND c.column_name = 'tournament_id' AND c.table_name <> 'tournament_feed_changes'`);
  const derived = ["tournaments", "games", "game_participants", "game_pre_match", "player_teams", "player_team_memberships",
    "leagues", "tournament_providers", "tournament_provider_memberships", "users"];
  const expected = [...carrying.map(row => row.table_name), ...derived].sort();
  const { rows: marked } = await client.query(`
    SELECT c.relname AS name, array_agg(t.tgname::text ORDER BY t.tgname) AS triggers FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid WHERE t.tgname LIKE 'tournament_feed_marked%' GROUP BY c.relname ORDER BY c.relname`);
  assert.deepEqual(marked.map(row => row.name), expected);
  for (const row of marked) {
    const writes = ["player_teams", "users", "leagues", "tournament_providers"].includes(row.name)
      ? ["tournament_feed_marked_update"] : ["tournament_feed_marked_update", "tournament_feed_marked_write"];
    assert.deepEqual(row.triggers, writes, row.name);
  }
});
