const test = require('node:test');
const assert = require('node:assert/strict');
const games = require('../../src/api/games');
const { gameView } = require('../../src/api/views');
const { gameDetail, changeResult } = require('../../src/api/game-results');

for (const action of ['confirm-result', 'reject-result']) {
  test(`Mini App ${action} refuses a second submission of the same tournament score`, async t => {
    const game = {
      id: 12, sourceType: 'tournament_match', sourceId: 21, status: 'pending_confirmation',
      playerIds: [1, 2], players: [{ id: 1 }, { id: 2 }], tournament: { id: 3, status: 'in_progress' },
      submittedBy: 1, submittedAt: '2026-12-10T12:00:00.000Z', result: null,
      pendingResult: { submittedBy: 1, result: { scores: { 1: { total: 9 }, 2: { total: 6 } } } }
    };
    const ctx = { client: { query: async () => ({ rowCount: 1 }) }, user: { id: 2 }, params: { id: '12', action } };
    t.mock.method(games, 'getOne', async () => ({ game: gameView(game, [], ctx.user.id) }));
    t.mock.method(games, 'lockGame', async () => game);
    const respond = t.mock.method(games, 'respondToResult', async () => {});
    const { game: reviewed } = await gameDetail(ctx);
    await assert.rejects(changeResult({ ...ctx, body: {} }), { status: 409 });
    game.submittedAt = '2026-12-10T12:03:00.000Z';
    await assert.rejects(changeResult({ ...ctx, body: { revision: reviewed.revision } }), { status: 409 });
    assert.equal(respond.mock.callCount(), 0);
    const { game: current } = await gameDetail(ctx);
    await changeResult({ ...ctx, body: { revision: current.revision } });
    assert.equal(respond.mock.callCount(), 1);
  });
}

test('Mini App locks the team pairing before the game and checks the locked revision', async t => {
  const game = { id: 19, sourceType: 'team_match_game', sourceId: 74, tournament: { id: 3 },
    playerIds: [1, 2], players: [{ id: 1 }, { id: 2 }], status: 'open' };
  const locks = [];
  const client = { query: async (sql, values) => {
    if (sql.includes('FOR UPDATE')) locks.push([sql.match(/FROM (\w+)/)[1], values[0]]);
    return { rowCount: 1 };
  } };
  const initial = gameView(game, [], 1);
  t.mock.method(games, 'getOne', async () => ({ game: initial }));
  t.mock.method(games, 'lockGame', async () => {
    locks.push(['games', game.id]);
    return { ...game, status: 'pending_confirmation' };
  });
  t.mock.method(games, 'submitResult', () => assert.fail('the game changed during lock acquisition'));
  await assert.rejects(changeResult({ client, user: { id: 1 }, params: { id: '19', action: 'result' },
    body: { revision: initial.resultRevision } }), { status: 409 });
  assert.deepEqual(locks, [['tournament_providers', 3], ['tournaments', 3], ['tournament_team_matches', 74], ['games', 19]]);
});
