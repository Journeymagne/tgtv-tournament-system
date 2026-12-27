const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
require('../helpers/db');
const { migrate } = require('../../src/db/migrate');
const users = require('../../src/db/repositories/users');
const teams = require('../../src/db/repositories/player-teams');
const rosters = require('../../src/db/repositories/team-rosters');
const tournaments = require('../../src/db/repositories/tournaments');
const rounds = require('../../src/db/repositories/tournament-rounds');
const matches = require('../../src/db/repositories/team-matches');
const games = require('../../src/db/repositories/games');
const api = require('../../src/api/tournaments');
let pool, client, owner, a, b, zero, cup, rosterA, rosterB, round;
const user = name => users.insert(client, { name, passwordHash: 'test', rating: 1000, isAdmin: false });

test.before(async () => {
  pool = new Pool(require('../helpers/schema').poolOptions);
  await require('../helpers/schema').resetSchemas(pool);
  await migrate(pool);
});
test.after(async () => pool.end());
test.beforeEach(async () => {
  client = await pool.connect();
  await client.query('BEGIN');
  await client.query('TRUNCATE accounts.users RESTART IDENTITY CASCADE');
  owner = await user('Owner'); a = await user('Alice'); b = await user('Bob'); zero = await user('Zero');
  cup = await tournaments.insert(client, { ownerUserId: owner.id, slug: 'personal-cup', name: 'Personal Cup',
    format: 'swiss', swissRoundCount: 3, participantMode: 'team', teamSize: 3, pairingType: 'shield_sword' });
  await client.query("UPDATE tournaments SET status='in_progress' WHERE id=$1", [cup.id]);
  const team = await teams.insert(client, { slug: 'personal-team', name: 'Team', nameKey: 'team', leaderUserId: a.id });
  const makeRoster = (name, members) => rosters.insert(client, { tournamentId: cup.id, teamId: team.id, name,
    nameKey: name.toLowerCase(), captainUserId: members[0].id, registeredByUserId: owner.id, teamNameSnapshot: 'Team' },
    members.map((item, index) => ({ userId: item.id, slot: index + 1, displayNameSnapshot: item.name, factionSnapshot: 'Kommandos' })));
  rosterA = await makeRoster('Alpha', [a, zero]); rosterB = await makeRoster('Beta', [b]);
  round = await rounds.insert(client, { tournamentId: cup.id, roundNumber: 1, status: 'active' });
  await client.query('COMMIT');
});
test.afterEach(() => client.release());

async function personalGame(vpA = 15, vpB = 8, roundNumber = 1) {
  const selectedRound = roundNumber === 1 ? round : await rounds.insert(client, { tournamentId: cup.id, roundNumber, status: 'active' });
  await client.query('BEGIN');
  try {
    const match = await matches.insert(client, { tournamentId: cup.id, roundId: selectedRound.id, roundNumber,
      bracketPosition: 1, rosterAId: rosterA.id, rosterBId: rosterB.id });
    const game = await games.insert(client, { playerIds: [a.id, b.id], sourceType: 'team_match_game', sourceId: match.id, sourceSlot: 1,
      participants: [a, b].map(item => ({ userId: item.id, resultKey: item.id, displayNameSnapshot: item.name, factionSnapshot: 'Kommandos' })) });
    await matches.insertGameLink(client, { teamMatchId: match.id, gameId: game.id, slot: 1,
      rosterAMemberId: rosterA.members[0].id, rosterBMemberId: rosterB.members[0].id });
    await games.saveFinalResult(client, game.id, { result: { winnerId: vpA === vpB ? null : vpA > vpB ? a.id : b.id,
      scores: { [a.id]: { total: vpA }, [b.id]: { total: vpB } } }, elo: null });
    await matches.update(client, match.id, { phase: 'in_progress' });
    await client.query('COMMIT');
    return { match, game };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}
test('team tables can opt in to a mandatory tiebreak without changing the VP margin', async () => {
  const {game, match} = await personalGame();
  const teamApi = require('../../src/api/team-tournaments');
  const call = (user,action,body={}) => teamApi.handleGameRequest({client,user,params:{id:game.id},body},action);
  const score = {crit:3,kill:2,tac:1,primary:'crit',faction:'Kommandos'};
  const scores = {[a.id]:score,[b.id]:score};
  await client.query('BEGIN');
  try {
    await games.clearResult(client,game.id);
    await client.query('UPDATE tournaments SET require_match_tiebreakers=true, require_result_confirmation=true WHERE id=$1',[cup.id]);
    const view = await require('../../src/api/games').getOne({client,user:a,params:{id:game.id}});
    assert.equal(view.game.tournament.requireMatchTiebreakers,true);
    await assert.rejects(call(a,'submit',{scores}),/APL/);
    await call(a,'submit',{scores,tiebreakers:{enabled:false,apl:{[a.id]:1,[b.id]:4}}});
    const pending = await games.findById(client,game.id);
    assert.equal(pending.pendingResult.result.winnerId,b.id);
    await call(b,'confirm');
    const result = (await games.findById(client,game.id)).result;
    assert.equal(result.winnerId,b.id);
    assert.equal(result.tiebreakers.decidedBy,'apl');
    const progress = require('../../src/domain/team-tournaments').teamMatchProgress(await matches.findById(client,match.id));
    assert.equal(progress.winsB,1);
    assert.equal(progress.gpA,progress.gpB);
  } finally { await client.query('ROLLBACK'); }
});

const publicView = () => api.getPublic({ client, user: null, params: { slug: cup.slug }, query: new URLSearchParams() });
const adminView = () => api.getAdmin({ client, user: { ...owner, isAdmin: true, isSuperAdmin: true }, params: { id: cup.id }, query: new URLSearchParams() });

test('team results remain live until the organizer explicitly finishes; judge, incomplete and repeated completion are rejected', async () => {
  const params = { id: cup.id };
  await assert.rejects(api.publishFinalStandingsAdmin({ client, user: owner, params, body: {} }), { status: 409 });
  const { match } = await personalGame();
  await matches.update(client, match.id, { phase: 'completed', resolution: 'forfeit', teamTournamentPointsA: 2, teamTournamentPointsB: 0 });
  await rounds.update(client, round.id, { status: 'completed' });
  await tournaments.update(client, cup.id, { swissRoundCount: 1 });
  await rosters.update(client, rosterA.id, { status: 'active' });
  await rosters.update(client, rosterB.id, { status: 'active' });
  const live = await publicView();
  assert.equal(live.tournament.status, 'in_progress');
  assert.equal(live.tournament.finalResults, null);
  const judge = { ...b, managedTournamentIds: [cup.id] };
  await assert.rejects(api.publishFinalStandingsAdmin({ client, user: judge, params, body: {} }), { status: 403 });
  const completed = await api.publishFinalStandingsAdmin({ client, user: owner, params, body: {} });
  assert.equal(completed.tournament.status, 'completed');
  assert.equal(completed.tournament.finalResults.length, 2);
  assert.equal(completed.tournament.viewer.canFinish, true);
  assert.equal((await publicView()).tournament.status, 'completed');
  const completedAt = completed.tournament.completedAt;
  await assert.rejects(api.publishFinalStandingsAdmin({ client, user: owner, params, body: {} }), { status: 409 });
  assert.equal((await publicView()).tournament.completedAt, completedAt);
});

test('completed team tiebreakers update roster places and both podiums without changing the finish time', async () => {
  const params = { id: cup.id };
  const { match } = await personalGame(8, 15);
  await matches.update(client, match.id, { phase: 'completed', teamTournamentPointsA: 1, teamTournamentPointsB: 1 });
  await rounds.update(client, round.id, { status: 'completed' });
  await tournaments.update(client, cup.id, { swissRoundCount: 1, teamTiebreakerOrder: [] });
  const secondTeam = await teams.insert(client, { slug: 'second-team', name: 'Second', nameKey: 'second', leaderUserId: b.id });
  await rosters.update(client, rosterA.id, { status: 'active', seed: 1 });
  await rosters.update(client, rosterB.id, { status: 'active', seed: 2, teamId: secondTeam.id });
  const completed = await api.publishFinalStandingsAdmin({ client, user: owner, params, body: {} });
  assert.equal(completed.finalResults[0].rosterId, rosterA.id);
  const body = { tiebreakerOrder: ['total_vp'], replacePublished: true, expectedUpdatedAt: completed.tournament.updatedAt,
    standingsRevision: completed.standingsRevision };
  const apply = (user, changes) => api.recalculateStandingsAdmin({ client, user, params, body: { ...body, ...changes } });
  const root = { ...owner, isAdmin: true, isSuperAdmin: true };
  await assert.rejects(apply({ ...owner, isAdmin: true }), { status: 403 });
  await assert.rejects(apply(root, { standingsRevision: 'stale' }), { status: 409 });
  await client.query('BEGIN');
  try {
    const changed = await apply(root);
    assert.deepEqual(changed.tournament.teamTiebreakerOrder, ['total_vp']);
    assert.equal(changed.tournament.completedAt, completed.tournament.completedAt);
    assert.deepEqual(changed.finalResults.map(row => row.rosterId), [rosterB.id, rosterA.id]);
    assert.deepEqual(changed.finalResults.map(row => row.rosterId), changed.standings.map(row => row.rosterId));
    assert.deepEqual(changed.rosters.map(r => r.finalPlace), [2, 1]);
    assert.deepEqual(changed.rosters.map(r => r.finishedAt), completed.rosters.map(r => r.finishedAt));
    const medals = await client.query(`SELECT w.team_id,w.user_id FROM achievements a JOIN achievement_awards w ON w.achievement_id=a.id
      WHERE a.tournament_id=$1 AND a.place=1 ORDER BY a.kind`, [cup.id]);
    assert.deepEqual(medals.rows, [{ team_id: null, user_id: b.id }, { team_id: secondTeam.id, user_id: null }]);
  } finally { await client.query('ROLLBACK'); }
});

test('saving the final personal game completes the last team round without publishing tournament results', async () => {
  await tournaments.update(client, cup.id, { swissRoundCount: 1 });
  const { match } = await personalGame();
  await client.query('BEGIN');
  try {
    for (const slot of [2, 3]) {
      const game = await games.insert(client, { playerIds: [a.id, b.id], sourceType: 'team_match_game', sourceId: match.id, sourceSlot: slot,
        participants: [a, b].map(item => ({ userId: item.id, resultKey: item.id, displayNameSnapshot: item.name, factionSnapshot: 'Kommandos' })) });
      await matches.insertGameLink(client, { teamMatchId: match.id, gameId: game.id, slot, rosterAMemberId: rosterA.members[0].id, rosterBMemberId: rosterB.members[0].id });
      await games.saveFinalResult(client, game.id, { result: { winnerId: a.id, scores: { [a.id]: { total: 15 }, [b.id]: { total: 8 } } }, elo: null });
    }
    await require('../../src/api/team-tournaments').recomputeTeamMatch(client, match.id);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  const view = await publicView();
  assert.equal(view.teamMatches[0].phase, 'completed');
  assert.equal(view.rounds[0].status, 'completed');
  assert.equal(view.tournament.status, 'in_progress');
  assert.equal(view.tournament.completedAt, null);
  assert.equal(view.tournament.finalResults, null);
});

test('public and administrator payloads expose the same solo-style personal GP standings during a live team match', async () => {
  await personalGame();
  const before = await client.query('SELECT final_results FROM tournaments WHERE id=$1', [cup.id]);
  const guest = await publicView(), admin = await adminView();
  assert.deepEqual(guest.individualStandings, admin.individualStandings);
  const alice = guest.individualStandings.find(row => row.userId === a.id);
  assert.deepEqual([alice.matchPoints, alice.totalGp, alice.gpDiff, alice.gamesPlayed], [3, 17, 14, 1]);
  assert.equal(guest.individualStandings.find(row => row.userId === b.id).gpDiff, -14);
  assert.equal(guest.individualStandings.find(row => row.userId === zero.id).gamesPlayed, 0);
  assert.equal(guest.teamMatches[0].phase, 'in_progress');
  assert.equal(guest.standings[0].teamTournamentPoints, 0);
  assert.deepEqual((await client.query('SELECT final_results FROM tournaments WHERE id=$1', [cup.id])).rows, before.rows);
  const compact = await api.getPublic({ client, params: { slug: cup.slug }, query: new URLSearchParams({ compact: '1' }) });
  assert.deepEqual(compact.individualStandings, guest.individualStandings);
});

test('reopening a game removes its personal score; subsequent confirmations recalculate it', async () => {
  const { game } = await personalGame();
  await games.clearResult(client, game.id);
  let row = (await publicView()).individualStandings.find(item => item.userId === a.id);
  assert.deepEqual([row.matchPoints, row.totalGp, row.gpDiff], [0, 0, 0]);
  await games.saveFinalResult(client, game.id, { result: { winnerId: null, scores: { [a.id]: { total: 5 }, [b.id]: { total: 5 } } }, elo: null });
  row = (await publicView()).individualStandings.find(item => item.userId === a.id);
  assert.deepEqual([row.matchPoints, row.totalGp, row.gpDiff], [1, 10, 0]);
});

test('historical members keep their result without exposing history or hidden factions in the public roster payload', async () => {
  await personalGame();
  await client.query('UPDATE tournament_team_roster_members SET ended_at=NOW() WHERE id=$1', [rosterA.members[0].id]);
  const replacement = await user('Replacement');
  await rosters.insertMember(client, rosterA, { userId: replacement.id, slot: 1, displayNameSnapshot: replacement.name, factionSnapshot: 'Kasrkin' }, owner.id);
  const guest = await publicView();
  assert.equal(guest.individualStandings.find(row => row.userId === a.id).matchPoints, 3);
  assert.equal(guest.individualStandings.find(row => row.userId === replacement.id).matchPoints, 0);
  assert.equal(guest.rosters.find(row => row.id === rosterA.id).members.some(member => member.userId === a.id), false);
  assert.doesNotMatch(JSON.stringify(guest.individualStandings), /faction|telegramContact|passwordHash/);
});
