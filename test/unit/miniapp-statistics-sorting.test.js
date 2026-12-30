const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const sorting = require('../../public/miniapp/sorting');
const { resolveTournamentOrder } = require('../../src/domain/leagues/rules');

const source = fs.readFileSync(require.resolve('../../public/miniapp/app'), 'utf8');
function appFunction(name, context) {
  const plain = source.indexOf('  function ' + name + '(');
  const start = plain < 0 ? source.indexOf('  async function ' + name + '(') : plain;
  const rest = source.slice(start);
  const next = rest.slice(1).search(/\n  (?:async )?function /);
  const end = next < 0 ? start + rest.indexOf('\n  }\n') + 5 : start + next + 1;
  return vm.runInNewContext(source.slice(start, end) + '\n' + name, context);
}

test('every Mini App standings column sorts numerically or by name without changing official ranks', () => {
  assert.deepEqual(Object.keys(sorting.columns.standings), ['rank', 'name', 'points', 'totalVp', 'strengthOfSchedule', 'totalPrimary',
    'individualWins', 'vpDiff', 'tacOpPoints']);
  assert.deepEqual(Object.keys(sorting.columns), ['standings']);
  for (const [surface, fields] of Object.entries(sorting.columns)) {
    if (surface !== 'standings') continue;
    for (const [key, type] of Object.entries(fields)) {
      const rows = [{ rank: 8, [key]: type === 'text' ? 'Zulu' : '12' }, { rank: 3, [key]: type === 'text' ? 'Alpha' : '2' }];
      const original = JSON.stringify(rows);
      assert.equal(sorting.sortRows(rows, { key, direction: 'asc' }, fields)[0], rows[1], surface + ':' + key);
      assert.equal(sorting.sortRows(rows, { key, direction: 'desc' }, fields)[0], rows[0]);
      assert.equal(JSON.stringify(rows), original);
    }
  }
  const rows = [{ rank: 8, name: 'Zulu' }, { rank: 3, name: 'Alpha' }];
  assert.deepEqual(sorting.sortRows(rows, { key: 'name', direction: 'asc' }, sorting.columns.standings).map(r => r.rank), [3, 8]);
});

test('table headers expose every column, current direction and keyboard buttons', () => {
  const context = { state: { detail: { tournament: { participantMode: 'solo' } } }, ordering: sorting,
    sortView: () => ({ key: 'points', direction: 'desc' }), esc: String, tr: key => key };
  context.sortHeading = appFunction('sortHeading', context);
  context.standingsMetrics = appFunction('standingsMetrics', context);
  const render = appFunction('standingsHead', context);
  assert.ok(!render().includes('data-sort-key="totalPrimary"'));
  context.state.detail.tournament.tiebreakerOrder = ['total_primary'];
  const html = render();
  assert.ok(html.includes('data-sort-key="totalPrimary"'));
  for (const key of ['rank', 'name', 'points', 'totalVp', 'strengthOfSchedule']) assert.ok(html.includes('data-sort-key="' + key + '"'));
  assert.ok(html.includes('aria-sort="descending"'));
  assert.ok(html.includes('type="button"'));
  assert.ok(html.includes(' ↓'));
});

test('a team table shows the tie-breakers its tournament ranks by, in the order the server applies them', () => {
  const field = { individual_wins: 'individualWins', vp_diff: 'vpDiff', total_primary: 'totalPrimary', total_vp: 'totalVp',
    strength_of_schedule: 'strengthOfSchedule', average_sos: 'strengthOfSchedule', tac_op: 'tacOpPoints' };
  const orders = [null, ['total_vp', 'individual_wins'], ['vp_diff', 'total_primary', 'tac_op'], ['strength_of_schedule', 'total_vp']];
  for (const pairingType of [null, 'sword_shield_classic', 'doubles', 'wtc_doubles']) for (const teamTiebreakerOrder of orders) {
    const tournament = { participantMode: 'team', pairingType, teamTiebreakerOrder };
    const ranked = resolveTournamentOrder(tournament).map(key => field[key]);
    // The classic format adds the figures of its player scoring that the order left out, as the website table does.
    const shown = pairingType === 'sword_shield_classic'
      ? [...ranked, ...['individualWins', 'vpDiff', 'totalVp', 'tacOpPoints'].filter(key => !ranked.includes(key))] : ranked;
    assert.deepEqual(sorting.standingsMetrics(tournament), shown, JSON.stringify(tournament));
    for (const key of sorting.standingsMetrics(tournament)) assert.equal(sorting.columns.standings[key], 'number', key);
  }
  // A 3x3 roster has no strength of schedule: the column of zeros is gone.
  assert.deepEqual(sorting.standingsMetrics({ participantMode: 'team' }), ['individualWins', 'totalVp', 'tacOpPoints']);
  assert.deepEqual(sorting.standingsMetrics({ participantMode: 'solo' }), ['totalVp', 'strengthOfSchedule']);

  const detail = { tournament: { participantMode: 'team', pairingType: 'wtc_doubles' } };
  const context = { state: { detail, onlyMine: false, query: '' }, ordering: sorting, locale: 'ru', esc: String, tr: key => key,
    sortView: () => ({ key: null, direction: 'asc' }),
    standingsRows: () => [{ rank: 1, name: 'Alpha', points: 4, individualWins: 3, strengthOfSchedule: 2.3333333, totalVp: 61, tacOpPoints: 9 }] };
  context.standingsMetrics = appFunction('standingsMetrics', context);
  context.metricValue = appFunction('metricValue', context);
  const body = appFunction('tableBody', context)();
  assert.ok(body.includes('>2.33<') && !body.includes('2.3333333'));
  assert.ok(body.indexOf('>3<') < body.indexOf('>2.33<') && body.indexOf('>2.33<') < body.indexOf('>61<') && body.indexOf('>61<') < body.indexOf('>9<'));
});

test('missing scores stay last in both directions, ties are stable, and resetting preserves source order', () => {
  const rows = [{ points: null }, { points: '2' }, { points: '' }, { points: 2 }, { points: 12 }, { points: undefined }];
  for (const direction of ['asc', 'desc']) {
    const ordered = sorting.sortRows(rows, { key: 'points', direction }, sorting.columns.standings);
    assert.deepEqual(ordered.slice(-3), [rows[0], rows[2], rows[5]]);
    assert.ok(ordered.indexOf(rows[1]) < ordered.indexOf(rows[3]));
  }
  const standings = { key: null, direction: 'asc' }, operations = { key: null, direction: 'asc' };
  sorting.toggle(standings, 'points', sorting.columns.standings);
  assert.equal(standings.direction, 'desc');
  assert.equal(operations.key, null);
  sorting.toggle(standings, 'points', sorting.columns.standings);
  assert.equal(standings.direction, 'asc');
  standings.key = null;
  assert.deepEqual(sorting.sortRows(rows, standings, sorting.columns.standings), rows);
});

test('standings render preserves published place and sorts filtered rows using raw scores', () => {
  const rows = [{ rank: 1, name: 'A', points: 2 }, { rank: 7, name: 'B', points: 12 }, { rank: 9, name: 'C', points: null }];
  const tableBody = appFunction('tableBody', { standingsMetrics: () => [], standingsRows: () => rows, state: { query: '', onlyMine: false }, locale: 'en',
    sortView: () => ({ key: 'points', direction: 'desc' }), ordering: sorting, esc: value => String(value ?? ''), tr: x => x });
  const html = tableBody();
  assert.ok(html.indexOf('>7</span>') < html.indexOf('>1</span>'));
  assert.ok(html.indexOf('>1</span>') < html.indexOf('>9</span>'));
});

test('sorting restores focus to the replacement column button for keyboard navigation', () => {
  let focused = false;
  const context = { document: { activeElement: { isConnected: false, dataset: { sortSurface: 'standings', sortKey: 'points' } },
    getElementById: () => ({ innerHTML: '' }), querySelector: selector => {
      assert.equal(selector, '[data-sort-surface="standings"][data-sort-key="points"]');
      return { focus() { focused = true; } };
    } }, tableBody: () => '', standingsHead: () => '' };
  appFunction('updateSortedSurface', context)('standings');
  assert.equal(focused, true);
});

test('Mini App only enables matching tagged standings controls', () => {
  const scope = appFunction('statisticsSortScope', {});
  for (const [tag, surface, expected] of [[null, 'standings', false], ['', 'standings', false], ['operations', 'standings', false], ['standings', 'standings', true], ['operations', 'operations', false]]) {
    assert.equal(scope({ closest: () => tag === null ? null : { dataset: { statisticsTable: tag } } }, surface), expected);
  }
});

test('post-match operation breakdown shows scores in participant order without rule hints', () => {
  const render = appFunction('operationScores', { playerName: player => player.name, scores: () => ({ 1: { crit: 2 }, 2: { crit: 4 } }), esc: String, tr: String });
  for (const approvedOpsId of ['approved-ops-2025', 'approved-ops-2026']) {
    const html = render({ approvedOpsId, players: [{ id: 1, name: 'Zulu' }, { id: 2, name: 'Alpha' }] });
    assert.ok(html.indexOf('Zulu') < html.indexOf('Alpha'));
    assert.match(html, /<td>2<\/td>/);
    assert.doesNotMatch(html, /data-ao-type|data-sort-|sort-button|sort-reset|data-statistics-table/);
  }
});

test('Mini App captain pairings retain server order and ignore obsolete sort state', () => {
  const render = appFunction('pairingList', { state: { slug: 'cup', data: { teamPairings: [
    { id: 1, tournament: { slug: 'cup' }, rosterA: { name: 'Zulu' }, rosterB: { name: 'Z' } },
    { id: 2, tournament: { slug: 'cup' }, rosterA: { name: 'Alpha' }, rosterB: { name: 'A' } }
  ] } }, pairingAction: () => '', tr: String, esc: String, icon: () => '' });
  assert.match(render(), /Zulu — Z[\s\S]+Alpha — A/);
});

test('captain instructions reflect the next step, completed choices and spectator status', () => {
  const action = appFunction('pairingAction', { state: { user: { id: 42 } }, tr: String });
  const match = { rosterA: { captainUserId: 42 }, rosterB: { captainUserId: 12 } };
  const step = fields => action({ ...match, ...fields }, 'a');
  assert.match(step({ phase: 'awaiting_roll', rollRound: 1 }), /Бросьте D6/);
  assert.match(step({ phase: 'awaiting_roll', rollRound: 1, rollHistory: [{ a: 2 }] }), /Ход капитана соперника/);
  assert.match(step({ phase: 'shield_selection', shieldAConfirmed: true }), /Ход капитана соперника/);
  assert.match(step({ phase: 'sword_selection' }), /Выберите меч/);
  assert.match(step({ phase: 'environment_selection', nextAction: { side: 'b', kind: 'table' } }), /Ход капитана соперника/);
  assert.match(step({ phase: 'environment_selection', nextAction: { side: 'a', kind: 'table' } }), /Выберите стол/);
  assert.match(action({ ...match, phase: 'shield_selection' }, 'b'), /Капитаны определяют/);
});

test('old unsupported Mini App sort surfaces cannot update work lists or forms', () => {
  const update = appFunction('updateSortedSurface', { document: { get activeElement() { throw Error('Work-list sorting is disabled'); } } });
  for (const surface of ['operations', 'pairings', 'tournamentGames', 'otherGames', 'profileGames']) update(surface);
});

test('only the Mini App standings screen has an explicit statistics tag', () => {
  assert.match(source, /data-statistics-table="standings"/);
  assert.doesNotMatch(source, /gameOrderControls|orderedGames|profileSummaryPath|historySort/);
});

test('obsolete Mini App list-sort changes cannot mutate state or throw outside tagged statistics', async () => {
  const start = source.indexOf('  document.addEventListener("change", async event => {');
  const end = source.indexOf('\n  });', start) + '\n  });'.length;
  const handlers = {};
  vm.runInNewContext(source.slice(start, end), {
    document: { addEventListener: (type, callback) => { handlers[type] = callback; } },
    sortView: () => { throw Error('Obsolete sorting must not access view state'); }
  });
  for (const listSort of ['standings', 'pairings', 'tournamentGames', 'otherGames', 'profileGames']) {
    await handlers.change({ target: { dataset: { listSort }, value: 'score', matches: () => false, closest: () => null } });
  }
});
