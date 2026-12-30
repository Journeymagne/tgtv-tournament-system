const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createI18n } = require('../../public/i18n');
const source = fs.readFileSync(require.resolve('../../public/app'), 'utf8');
function functions(...names) {
  return names.map(name => {
    const body = source.match(new RegExp('function ' + name + '\\([^]*?\\r?\\n\\}'))?.[0];
    assert.ok(body, name);
    return body;
  }).join('\n');
}
const dictionaries = { ru: require('../../public/i18n/ru'), en: require('../../public/i18n/en') };
const i18n = createI18n(dictionaries);
const render = new Function('t', 'serverSortHeader', 'serverSortState', 'sortStatisticsRows', 'formatWilsonScore', 'FACTION_RANKING_MIN_GAMES',
  functions('factionPlayerTable', 'escapeHtml', 'playerProfileLink') + ';return factionPlayerTable;')(i18n.t, label => '<th>' + label + '</th>', () => ({ key: 'wilsonScore', dir: 'desc' }),
  rows => [...rows].sort((a, b) => b.wilsonScore - a.wilsonScore), value => value.toFixed(1), 10);
for (const locale of ['ru', 'en']) {
  test('provisional scores are labeled and never display a place in ' + locale, () => {
    i18n.setLocale(locale);
    const html = render([{ id: 90, userId: null, name: 'Player', games: 2, wins: 2, winRate: 100, wilsonScore: 34.238, rank: null }], true);
    assert.doesNotMatch(html, /players\/90/);
    assert.match(html, /34\.2/);
    assert.match(html, /data-provisional="true"/);
    assert.match(html, new RegExp(locale === 'ru' ? 'предв\\.' : 'prov\\.'));
    assert.doesNotMatch(html, /data-player-rank=|null\./);
  });
  test('qualified scores display their official place in ' + locale, () => {
    i18n.setLocale(locale);
    const html = render([{ id: 90, userId: 42, name: 'Player', games: 10, wins: 7, winRate: 70, wilsonScore: 39.678, rank: 1 }]);
    assert.match(html, /players\/42"/);
    assert.match(html, /data-player-rank="1"/);
    assert.match(html, /1\.<\/span>/);
    assert.doesNotMatch(html, /predv|предв\.|prov\./);
  });
}

const ui = new Function('t', 'KTTeamTotals', 'KTCustomKillTeams', 'KTMatchRules', 'state', 'window', 'canonicalKillTeamName',
  'const opLabels = {}, fmtDate = () => "";' + functions('teamRecentGameCard', 'approvedTotal', 'escapeHtml',
    'killTeamStatisticsLink', 'playerProfileLink', 'killTeamOfScore',
    'reviewScoreCard', 'formPlayerLink', 'metricRow', 'metricRowMarkup', 'eloReview', 'signed', 'resultHeadline', 'winnerScoreText') +
  ';return {teamRecentGameCard, reviewScoreCard, formPlayerLink, eloReview, resultHeadline};')(
    i18n.t, require('../../public/team-totals'), require('../../public/custom-kill-teams'), require('../../public/match-rules'),
    {view: 'gameDetail'}, {KTEntityLinks:require('../../public/entity-links')}, String);

test('latest games pair each Tac Op with its player, preserve zero and skip absent data', () => {
  const row = { game: {id: 8, sourceType: 'tournament_match'}, result: 'wins', player: {id: 91, userId: 7, name: '<A>'},
    opponent: {id: 92, isProxy: true, name: 'Guest'}, opponentTeam: 'Kommandos',
    score: {tacOp: 'Ritual', tac: 0}, opponentScore: {tacOp: 'Retrieval', tac: 4} };
  const html = ui.teamRecentGameCard(row);
  assert.match(html, /players\/7"[^>]*>&lt;A&gt;<\/a> vs Guest/);
  assert.match(html, /stats\/team\/Kommandos"/);
  assert.match(html, /href="\/tournament#\/games\/game\/8"[^>]*data-game-open="8">\d+-\d+<\/a>/);
  assert.match(html.replaceAll('&nbsp;', ' '), /Ritual \(0 VP\) vs Retrieval \(4 VP\)/);
  assert.doesNotMatch(html, /players\/9[12]/);
  row.score = {};
  assert.match(ui.teamRecentGameCard(row).replaceAll('&nbsp;', ' '), /— vs Retrieval \(4 VP\)/);
  row.opponentScore = {};
  assert.doesNotMatch(ui.teamRecentGameCard(row), /Tac Op/);
});

test('match, winner and Elo use profile IDs, and a Studio namesake keeps its own route', () => {
  const user = {id: 90, userId: 42, name: 'A & B'}, guest = {id: 88, userId: null, name: '<Guest>'};
  const faction = require('../../public/custom-kill-teams').encode('12345678-1234-4321-8321-123456789abc', 'Kommandos');
  assert.match(ui.formPlayerLink(user), /players\/42" target="_blank" rel="noopener"[^>]*>A &amp; B<\/a>/);
  assert.equal(ui.formPlayerLink(guest), '&lt;Guest&gt;');
  assert.doesNotMatch(ui.reviewScoreCard({...user, factionHidden: true}, {faction}), /Kommandos|stats\/team/);
  const html = ui.reviewScoreCard(user, {faction, tacOp: '<tag>'});
  assert.match(html, /players\/42"/);
  assert.ok(html.includes('/stats/team/' + encodeURIComponent(faction) + '"'));
  assert.match(html, /&lt;tag&gt;/);
  assert.doesNotMatch(ui.reviewScoreCard(guest, {faction: 'TBD'}), /<a /);
  const game = {players: [user, guest], elo: {90: {delta: 3}, 88: {fixed: true, before: 1000}}};
  const elo = ui.eloReview(game);
  assert.match(elo, /players\/42"[^>]*>A &amp; B<\/a>/);
  assert.doesNotMatch(elo, /players\/88|<Guest>/);
  const result = {winnerId: 90, scores: {90: {total: 10}, 88: {total: 3}}};
  assert.match(ui.resultHeadline(game, result, {links:true}), /players\/42"/);
  assert.doesNotMatch(ui.resultHeadline(game, result), /<a /);
});
