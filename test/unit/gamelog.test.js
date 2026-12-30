const test = require('node:test');
const assert = require('node:assert/strict');
const domain = require('../../src/domain/gamelog');
const api = require('../../src/api/gamelog');
const routes = require('../../src/api/routes-gamelog');
const { playerStatistics } = require('../../src/domain/player-statistics');
const invalid = fn => assert.throws(fn, error => error.status === 400);
const all = domain.filters(new URLSearchParams());
const { defaultPack, packs, killzones } = domain.catalog();
const pack = packs.find(item => item.id === defaultPack);
const body = (overrides = {}) => ({ playedOn: '2026-12-01', venueMode: 'tts', approvedOpsId: defaultPack, team: 'Kommandos',
  opponentTeam: 'Pathfinders', opponentName: ' Friend ', killzone: killzones[0], critOp: pack.critOpOptions[0], tacOp: pack.tacOpOptions[0],
  crit: 4, tac: 3, kill: 5, primary: 'kill', opponentScore: 10, note: '', ...overrides });
const row = (id, overrides = {}) => {
  const game = domain.manualPayload(body(overrides), { now: Date.parse('2026-12-24T00:00:00Z') });
  return { id, user_id: 7, played_on: game.playedOn, venue_mode: game.venueMode, approved_ops_id: game.approvedOpsId, team: game.team,
    opponent_team: game.opponentTeam, opponent_name: game.opponentName, opponent_user_id: game.opponentUserId, created_at: new Date('2026-12-20T10:00:00Z'), killzone: game.killzone, crit_op: game.critOp, tac_op: game.tacOp,
    crit: game.crit, tac: game.tac, kill: game.kill, primary_op: game.primary, opponent_score: game.opponentScore, note: game.note, revision: 1 };
};
const companion = (id, overrides = {}) => domain.companionGame({ game_id: id, source_type: 'tournament_match', venue_mode: 'irl',
  played_at: new Date('2026-12-10T10:00:00Z'), approved_ops_id: defaultPack, note: null, tournament_id: 3, tournament_slug: 'cup',
  tournament_name: 'Cup', round_number: 2, own_key: 7, user_id: 7, own_faction: 'Kommandos', opponent_key: 8, opponent_user_id: 8,
  opponent_name: 'Rival', opponent_faction: 'Pathfinders',
  result: { winnerId: 7, scores: { 7: { total: 15 }, 8: { total: 9 } } }, ...overrides });

test('a manual game gets its total and outcome from the shared Approved Ops scoring', () => {
  const log = domain.gameLog([domain.manualGame(row('a'))], 7, all), [game] = log.games;
  // 4 + 3 + 5 and half of the primary Kill Op, rounded up.
  assert.equal(game.own.total, 15); assert.equal(game.other.total, 10);
  assert.equal(game.outcome, 'wins'); assert.equal(game.source, 'manual');
  assert.equal(game.opponent.name, 'Friend'); assert.equal(game.opponent.userId, null);
  assert.equal(game.playedOn, '2026-12-01'); assert.equal(game.revision, 1);
  assert.equal(log.statistics.own.primary, 3);
  const outcome = opponentScore => domain.gameLog([domain.manualGame(row('a', { opponentScore }))], 7, all).games[0].outcome;
  assert.equal(outcome(15), 'draws'); assert.equal(outcome(16), 'losses');
});

test('statistics of Companion games match the public profile', () => {
  const games = [companion(2), companion(1, { result: { winnerId: 8, scores: { 7: { total: 5 }, 8: { total: 12 } } } })];
  const log = domain.gameLog(games, 7, all).statistics, profile = playerStatistics(games, 7);
  for (const key of ['games', 'wins', 'draws', 'losses', 'score', 'bestStreak', 'recent', 'rivals']) assert.deepEqual(log[key], profile[key], key);
  assert.deepEqual(log.teams.map(({ best, own, matchups, ...team }) => team), profile.teams);
});

test('a Studio team and an official team with the same name keep separate matchups and game links', () => {
  const key = 'studio:409920c5-14a8-4646-8ad8-65c419c4dec1', value = key + ':Kommandos';
  const games = [companion(1, { own_faction: value }), companion(2, { opponent_faction: value })];
  for (const profile of [true, false]) {
    const log = domain.gameLog(games, 7, all, { profile });
    assert.equal(log.games[0].teamKey, key);
    assert.equal(log.games[1].opponentTeamKey, key);
    assert.equal(log.games[1].opponentTeam, 'Kommandos');
    const studio = log.statistics.teams.find(team => team.value === value);
    const official = log.statistics.teams.find(team => !team.value);
    assert.deepEqual(studio.matchups.map(team => team.name), ['Pathfinders']);
    assert.deepEqual(official.matchups.map(team => team.value), [value]);
    if (profile) assert.ok(log.games.every(game => !('manualId' in game) && !('note' in game)));
  }
});

test('filters narrow games and statistics while every choice stays available', () => {
  const games = [companion(2), domain.manualGame(row('a', { team: 'Legionaries' }))];
  const filtered = domain.gameLog(games, 7, domain.filters(new URLSearchParams('source=manual')));
  assert.equal(filtered.total, 2); assert.deepEqual(filtered.games.map(game => game.id), ['ma']);
  assert.equal(filtered.statistics.games, 1);
  assert.deepEqual(filtered.options.teams.map(team => team.name).sort(), ['Kommandos', 'Legionaries']);
  assert.deepEqual(domain.gameLog(games, 7, { ...all, team: filtered.options.teams.find(team => team.name === 'Kommandos').id }).games.map(game => game.id), ['c2']);
  assert.equal(domain.gameLog(games, 7, { ...all, venue: 'irl' }).games.length, 1);
  for (const query of ['source=other', 'venue=moon', 'season=never', 'rating=unknown']) invalid(() => domain.filters(new URLSearchParams(query)));
});

test('a best operation needs three games and does not reward one lucky streak', () => {
  const [steady, lucky, rare] = pack.tacOpOptions;
  const games = [
    ...Array.from({ length: 12 }, (_, i) => row('s' + i, { tacOp: steady, tac: 5 })),
    ...Array.from({ length: 3 }, (_, i) => row('l' + i, { tacOp: lucky, tac: i ? 5 : 6 })),
    ...Array.from({ length: 2 }, (_, i) => row('r' + i, { tacOp: rare, tac: 6 })),
    ...Array.from({ length: 12 }, (_, i) => row('z' + i, { tacOp: pack.tacOpOptions[3], tac: 0 }))
  ].map(domain.manualGame);
  const stats = domain.gameLog(games, 7, all).statistics;
  const { best, own } = stats.teams[0];
  assert.deepEqual(stats.best, best);
  assert.deepEqual(stats.own, own);
  assert.equal(best.tacOp.name, steady); assert.equal(best.tacOp.games, 12);
});

test('manual game fields are validated and unknown fields are rejected', () => {
  const now = Date.parse('2026-12-24T00:00:00Z'), check = overrides => () => domain.manualPayload(body(overrides), { now });
  assert.doesNotThrow(check({}));
  const bare = domain.manualPayload({ opponentName: 'Friend', critOp: pack.critOpOptions[0], tacOp: pack.tacOpOptions[0], primary: 'tac',
    crit: 1, tac: 2, kill: 3, opponentScore: 4 }, { now });
  assert.deepEqual([bare.playedOn, bare.venueMode, bare.approvedOpsId, bare.team, bare.opponentTeam, bare.killzone, bare.note, bare.opponentUserId],
    [null, '', defaultPack, '', '', '', '', null]);
  assert.equal(check({ opponentUserId: 8 })().opponentUserId, 8);
  for (const required of ['opponentName', 'critOp', 'tacOp', 'primary', 'crit', 'tac', 'kill', 'opponentScore']) {
    invalid(check({ [required]: undefined })); invalid(check({ [required]: '' }));
  }
  for (const opponentUserId of [0, -1, 1.5, '8', 2 ** 31]) invalid(check({ opponentUserId }));
  for (const overrides of [{ userId: 9 }, { playedOn: '2026-02-30' }, { playedOn: '2027-01-02' }, { playedOn: '2017-12-31' }, { venueMode: 'both' },
    { approvedOpsId: '__proto__' }, { team: 'Nobody' }, { opponentTeam: 'Nobody' }, { killzone: 'Nowhere' }, { critOp: 'Nothing' }, { tacOp: 'Nothing' },
    { crit: 7 }, { tac: -1 }, { kill: 1.5 }, { kill: '5' }, { primary: '' }, { opponentScore: 22 }, { note: 'x'.repeat(2001) },
    { opponentName: 'x'.repeat(81) }, { revision: 1 }]) invalid(check(overrides));
  invalid(() => domain.manualPayload(body(), { now, update: true }));
  assert.equal(domain.manualPayload(body({ revision: 2 }), { now, update: true }).revision, 2);
  assert.equal(domain.note({ note: ' line\r\nnext ' }).note, 'line\nnext');
  invalid(() => domain.note({ note: 'ok', gameId: 1 }));
  assert.deepEqual(domain.note({ note: '', team: '' }), { note: '', team: '' });
  for (const team of ['No such team', null, 1]) invalid(() => domain.note({ note: '', team }));
});

test('a game without a date, venue or teams counts in the record but not in seasons and months', () => {
  const log = domain.gameLog([domain.manualGame(row('a', { playedOn: '', venueMode: '', team: '', opponentTeam: '' }))], 7, all), [game] = log.games;
  assert.deepEqual([game.playedAt, game.playedOn, game.season, game.venue, game.team, game.opponentTeam], [null, null, '', '', '', '']);
  assert.deepEqual([log.statistics.games, log.statistics.wins, log.statistics.months, log.statistics.teams], [1, 1, [], []]);
  assert.deepEqual(log.options.seasons, []);
  const { statistics, games } = log, keys = ['TELEGRAM_MODE', 'SITE_URL', 'TELEGRAM_BOT_USERNAME'], saved = keys.map(key => process.env[key]);
  Object.assign(process.env, { TELEGRAM_MODE: 'local', SITE_URL: 'http://localhost:3000', TELEGRAM_BOT_USERNAME: 'test_bot' });
  let text;
  try { text = require('../../src/telegram/game-log').render({ statistics, games }, 'ru').text; }
  finally { keys.forEach((key, index) => { if (saved[index] === undefined) delete process.env[key]; else process.env[key] = saved[index]; }); }
  assert.doesNotMatch(text, /1970|null|undefined|Invalid/);
});

test('writes require the account, the session token and the same origin', () => {
  const context = (change = () => {}) => {
    const req = { headers: { cookie: 'sid=session-a', host: 'localhost:3000', origin: 'http://localhost:3000', 'x-gamelog-account': '7' }, socket: {} };
    req.headers['x-csrf-token'] = api.csrfToken(req);
    change(req.headers);
    return { user: { id: 7 }, req, body: { note: '' }, params: { id: '0' } };
  };
  const status = async (ctx, expected) => assert.rejects(() => api.note(ctx), error => error.status === expected);
  return Promise.all([
    status(context(), 404), status({ ...context(), user: null }, 401), status({ ...context(), user: { id: 8 } }, 401),
    status(context(headers => { headers.cookie = 'sid=session-b'; }), 403),
    status(context(headers => { headers.origin = 'https://attacker.example'; }), 403)
  ]);
});

test('every personal route requires an account and writes are transactional and bounded', () => {
  for (const route of routes) {
    if (route.path === '/api/gamelog/catalog') { assert.equal(route.method, 'GET'); continue; }
    assert.equal(route.auth, 'user');
    if (route.method !== 'GET') { assert.equal(route.tx, true); assert.ok(route.maxBodyBytes <= 16384); }
  }
});
