const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const i18n = require('../../public/miniapp/i18n');
const filename = path.join(__dirname, '../../public/miniapp/link-flow.js');
const challenge = 'c'.repeat(43), proof = 'p'.repeat(43), password = 'private-test-password';
const telegram = { id: '123', username: 'verified_person', displayName: '<Verified Telegram>' };
const account = { id: 42, name: '<Verified Companion>' };
const expiresAt = '2026-11-14T12:05:00.000Z';
const unlinked = () => ({ authenticated: false, reason: 'not_linked', locale: 'en', link: { challenge, telegram, expiresAt } });
const prepared = () => ({ account, telegram, proof, expiresAt });
const authenticated = (id = 42) => ({ authenticated: true, user: { id, name: 'Companion' }, accessToken: 'miniapp-token', locale: 'en' });
const response = (body, status = 200, type = 'application/json') => ({ ok: status < 400, status, headers: { get: () => type }, json: async () => body });
function harness(replies = []) {
  // A missing implementation fails the named behavior below, never module loading.
  assert.ok(fs.existsSync(filename), 'A cookie-independent Mini App linking controller must implement this behavior');
  const context = { module: { exports: {} }, AbortSignal, Date, JSON, setTimeout, clearTimeout };
  for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(context, name, { get() { throw Error('Storage is unavailable'); } });
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  assert.equal(typeof context.module.exports.create, 'function', 'link-flow exports create');
  const calls = [], updates = [], successes = [], timers = [];
  let clears = 0, now = Date.parse('2026-11-14T12:00:00Z');
  const flow = context.module.exports.create({
    initData: 'signed-telegram-launch',
    fetch: async (url, options) => {
      calls.push({ url, ...options });
      assert.ok(replies.length, 'Unexpected linking HTTP request');
      const next = replies.shift();
      if (typeof next === 'function') return next();
      if (next instanceof Error) throw next;
      return next;
    },
    onChange: value => updates.push(JSON.parse(JSON.stringify(value))),
    onAuthenticated: value => successes.push(value),
    clearPassword: () => { clears++; },
    now: () => now,
    setTimer: callback => { timers.push(callback); return timers.length; },
    clearTimer: () => {}
  });
  flow.start(unlinked());
  return { flow, calls, updates, successes, timers, clears: () => clears, advance: ms => { now += ms; } };
}

test('credentials use the accounts endpoint without cookies and require a separate explicit confirmation', async () => {
  const h = harness([response(prepared()), response(authenticated())]);
  await h.flow.submit('player@example.test', password);
  assert.equal(h.calls.length, 1, 'Password submission must not confirm automatically');
  assert.equal(h.calls[0].url, '/api/auth/telegram-link');
  assert.equal(h.calls[0].credentials, 'omit');
  assert.equal(h.calls[0].cache, 'no-store');
  assert.equal(h.calls[0].method, 'POST');
  assert.equal(h.calls[0].headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(h.calls[0].body), { challenge, name: 'player@example.test', password });
  assert.equal(h.flow.snapshot().stage, 'confirm');
  assert.equal(h.flow.snapshot().account.name, account.name);
  assert.equal(h.flow.snapshot().telegram.displayName, telegram.displayName);
  assert.ok(h.clears() >= 1);
  assert.equal(h.successes.length, 0);
  await h.flow.confirm('en');
  assert.equal(h.calls[1].url, '/api/miniapp/link/confirm');
  assert.equal(h.calls[1].credentials, 'omit');
  assert.deepEqual(JSON.parse(h.calls[1].body), { challenge, proof, initData: 'signed-telegram-launch', locale: 'en' });
  assert.equal(h.successes.length, 1);
  assert.equal(h.flow.snapshot().account, null, 'Successful flow drops prepared identity and secrets');
});

test('wrong password stays on credentials, clears the raw input, and never appears in observable state', async () => {
  const h = harness([response({ error: 'Invalid name or password' }, 401)]);
  await h.flow.submit('player', password);
  assert.equal(h.flow.snapshot().stage, 'credentials');
  assert.equal(h.flow.snapshot().error, 'Invalid name or password');
  assert.ok(h.clears() >= 1);
  assert.doesNotMatch(JSON.stringify(h.updates), /private-test-password|"proof"|"challenge"/);
  assert.equal(h.successes.length, 0);
});

test('cancel clears prepared state, omits cookies, and bootstraps a fresh challenge', async () => {
  const fresh = unlinked(); fresh.link.challenge = 'n'.repeat(43);
  const h = harness([response(prepared()), response({ ok: true }), response(fresh), response(prepared())]);
  await h.flow.submit('player', password);
  await h.flow.cancel();
  assert.equal(h.calls[1].url, '/api/miniapp/link/cancel');
  assert.equal(h.calls[1].credentials, 'omit');
  assert.deepEqual(JSON.parse(h.calls[1].body), { challenge, initData: 'signed-telegram-launch' });
  assert.equal(h.calls[2].url, '/api/miniapp/session');
  assert.equal(h.calls[2].credentials, 'omit');
  assert.equal(h.flow.snapshot().stage, 'credentials');
  assert.equal(h.flow.snapshot().account, null);
  await h.flow.submit('other-player', password);
  assert.equal(JSON.parse(h.calls[3].body).challenge, fresh.link.challenge);
});

test('a late password response cannot restore a cancelled confirmation', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const h = harness([() => pending, response({ ok: true }), response(unlinked())]);
  const submission = h.flow.submit('player', password);
  await h.flow.cancel();
  resolve(response(prepared())); await submission;
  assert.equal(h.flow.snapshot().stage, 'credentials');
  assert.equal(h.flow.snapshot().account, null);
  assert.equal(h.successes.length, 0);
});

test('an identity change discards a previous launch response', async () => {
  let resolve;
  const h = harness([() => new Promise(done => { resolve = done; })]);
  const submission = h.flow.submit('player', password);
  const next = unlinked(); next.link.telegram = { ...telegram, id: '999', displayName: 'Other Telegram' };
  h.flow.start(next);
  resolve(response(prepared())); await submission;
  assert.equal(h.flow.snapshot().telegram.id, '999');
  assert.equal(h.flow.snapshot().stage, 'credentials');
  assert.equal(h.flow.snapshot().account, null);
});

test('confirmation in flight cannot be cancelled or submitted twice', async () => {
  let resolve;
  const h = harness([response(prepared()), () => new Promise(done => { resolve = done; })]);
  await h.flow.submit('player', password);
  const pending = h.flow.confirm('ru');
  assert.equal(h.flow.snapshot().stage, 'submitting');
  await h.flow.confirm('ru'); await h.flow.cancel();
  assert.equal(h.calls.length, 2);
  resolve(response(authenticated())); await pending;
  assert.equal(h.successes.length, 1);
});

for (const expected of [true, false]) test(`lost confirmation response ${expected ? 'recovers the expected account' : 'rejects another account'}`, async () => {
  const h = harness([response(prepared()), Error('connection lost'), response(authenticated(expected ? 42 : 99))]);
  await h.flow.submit('player', password); await h.flow.confirm('en');
  assert.equal(h.calls[2].url, '/api/miniapp/session');
  assert.equal(h.calls[2].credentials, 'omit');
  assert.equal(h.successes.length, expected ? 1 : 0);
  assert.equal(h.flow.snapshot().account, null);
  if (!expected) assert.ok(h.flow.snapshot().error, 'A mismatched session must require safe repetition');
});

test('an unresolved confirmation keeps its expected account through mismatched restart sessions', async () => {
  const h = harness([response(prepared()), Error('connection lost'), response(authenticated(99)),
    response(authenticated(99)), response(authenticated(42))]);
  await h.flow.submit('player', password); await h.flow.confirm('en');
  await h.flow.cancel();
  assert.equal(h.successes.length, 0, 'Restart must not silently adopt the rejected account');
  assert.equal(h.flow.snapshot().restartRequired, true);
  assert.ok(h.flow.snapshot().error);
  await h.flow.cancel();
  assert.equal(h.successes.length, 1, 'A later retry can still recover the expected account');
  assert.equal(h.successes[0].user.id, 42);
});

test('a verified unlinked restart permits a different account only after a new explicit confirmation', async () => {
  const other = { ...prepared(), account: { id: 99, name: 'Other Companion' } };
  const h = harness([response(prepared()), Error('connection lost'), response(authenticated(99)),
    response(unlinked()), response(other), response(authenticated(99))]);
  await h.flow.submit('player', password); await h.flow.confirm('en'); await h.flow.cancel();
  assert.equal(h.flow.snapshot().stage, 'credentials');
  await h.flow.submit('other-player', password);
  assert.equal(h.flow.snapshot().stage, 'confirm');
  assert.equal(h.successes.length, 0);
  await h.flow.confirm('en');
  assert.equal(h.successes[0].user.id, 99);
});

// This small DOM host executes the real app and controller. It models event
// delivery and rendered content, without adding a browser dependency to CI.
function appHarness(replies, url = 'https://example.test/miniapp') {
  const calls = [], opened = [], elements = new Map(), documentEvents = new Map(), windowEvents = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { id, value: '', innerHTML: '', hidden: false, disabled: false, dataset: {},
      setAttribute(name, value) { this[name] = value; }, focus() {}, querySelector: () => null, querySelectorAll: () => [],
      addEventListener(name, handler) { this[name] = handler; } });
    return elements.get(id);
  }
  const document = { documentElement: { dataset: { theme: 'dark' } },
    getElementById(id) {
      if ((id.startsWith('link-') || id === 'result-form') && !element('content').innerHTML.includes(`id="${id}"`)) return null;
      return element(id);
    },
    querySelector: () => element('brand-image'), querySelectorAll: () => [],
    addEventListener: (name, handler) => documentEvents.set(name, handler) };
  const location = new URL(url);
  const noop = () => {};
  const window = { document, KTMiniI18n: i18n, KTCustomKillTeams: require('../../public/custom-kill-teams'), KTEntityLinks: require('../../public/entity-links'),
    Telegram: { WebApp: { initData: 'signed-launch', initDataUnsafe: { user: { language_code: 'en' } }, colorScheme: 'dark',
      ready: noop, expand: noop, openLink: href => opened.push(href), BackButton: { show: noop, hide: noop, onClick: noop } } },
    addEventListener: (name, handler) => windowEvents.set(name, handler), scrollTo: noop };
  const context = vm.createContext({ window, document, location, navigator: { language: 'en' },
    history: { replaceState: (_state, _title, href) => { location.href = new URL(href, location).href; } },
    URL, URLSearchParams, AbortSignal, setTimeout: () => 1, clearTimeout: noop, setInterval: noop,
    TGTVMapCatalog: { find: noop, editionName: noop },
    fetch: async (url, options) => {
      calls.push({ url, ...options });
      assert.ok(replies.length, 'Unexpected app HTTP request: ' + url);
      const next = replies.shift();
      if (typeof next === 'function') return next();
      if (next instanceof Error) throw next;
      return next;
    } });
  vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  const sortingPath = path.join(__dirname, '../../public/miniapp/sorting.js');
  vm.runInContext(fs.readFileSync(sortingPath, 'utf8'), context, { filename: sortingPath });
  window.KTMiniSorting = context.KTMiniSorting;
  for (const name of ['gamelog.js', 'app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../../public/miniapp', name), 'utf8'), context);
  return { calls, opened, element, documentEvents, windowEvents, location,
    click: attribute => documentEvents.get('click')({ preventDefault: noop,
      target: { closest() { return this; }, hasAttribute: name => name === attribute } }),
    submit: () => documentEvents.get('submit')({ preventDefault: noop, target: { id: 'link-form' } }) };
}
const settleApp = () => new Promise(resolve => setImmediate(resolve));

function assertSeparateLinks(html) {
  let inside = false;
  for (const [tag] of html.matchAll(/<\/?a\b/g)) {
    assert.equal(inside, tag === '</a', 'A match or log link must not wrap another link');
    inside = !inside;
  }
  assert.equal(inside, false);
}

const cup = { id: 1, slug: 'cup', name: 'Cup', status: 'in_progress', venueMode: 'tts' };
const teams = { id: 2, slug: 'teams-live', name: 'WTC', status: 'in_progress', participantMode: 'team', teamSize: 3,
  venueMode: 'irl', startsAt: '2026-12-31T22:00:00Z', calendarTimeZone: 'Europe/Moscow', entryFee: 500 };
const pairing = { id: 3, tournament: teams, roundNumber: 1, phase: 'awaiting_roll', captainSide: 'a',
  rosterA: { name: '<Alpha>', captainUserId: 42 }, rosterB: { name: 'Beta' } };
const summary = () => ({ user: authenticated().user, locale: 'en', tournaments: [cup, teams], myTournamentIds: [1, 2],
  games: [], teamPairings: [pairing] });
const teamDetail = { tournament: teams, teamMatches: [pairing] };
const launch = (data, ...replies) => [response(authenticated()), response(data), ...replies.map(body => response(body))];

test('Mini App standings link real players and visible teams, keeping clubs and hidden teams separate', async () => {
  const studio = 'studio:23a74d17-2775-4977-81dc-ec94e4f7e87e:Alpha & Beta';
  const solo = { tournament: cup, standings: [1, 2, 3].map(participantId => ({ participantId, rank: participantId })),
    participants: [
      { id: 1, userId: 86, displayName: '<Rival>', factions: ['Legionary', studio] },
      { id: 2, userId: 87, displayName: 'Proxy', isProxy: true, factionHidden: true, faction: 'Kasrkin', factions: ['Kasrkin'] },
      { id: 3, displayName: 'Guest', faction: 'Unrecognized' }
    ] };
  const h = appHarness(launch(summary(), solo), 'https://example.test/miniapp?tournament=cup#standings');
  await settleApp();
  const html = h.element('content').innerHTML;
  assert.match(html, /href="\/tournament#\/players\/86"[^>]*>&lt;Rival&gt;<\/a>/);
  assert.match(html, /href="\/tournament#\/stats\/team\/Legionaries"/);
  assert.ok(html.includes('href="/tournament#/stats/team/' + encodeURIComponent(studio) + '"'));
  assert.match(html, /Alpha &amp; Beta<\/a>/);
  assert.doesNotMatch(html, /Kasrkin|players\/(?:87|3)"|team\/Unrecognized/);
  const roster = { ...teamDetail, standings: [{ rosterId: 9 }], rosters: [{ id: 9, name: 'Group A', team: { name: 'Kommandos', slug: 'club' } }] };
  const club = appHarness(launch(summary(), roster), 'https://example.test/miniapp?tournament=teams-live#standings');
  await settleApp();
  assert.match(club.element('content').innerHTML, /href="\/teams\/club"[^>]*>Kommandos<\/a>/);
  assert.doesNotMatch(club.element('content').innerHTML, /stats\/team|players\/9/);
});

test('Mini App opens the profile on the current host and keeps match navigation and scores separate', async () => {
  const game = { id: 8, tournament: cup, sourceType: 'tournament_match', status: 'completed', resultPermissions: {},
    players: [{ id: 1, userId: 56, name: 'Opponent', faction: 'Kasrkin' }, { id: 2, name: 'Guest', faction: 'Kommandos' }],
    result: { scores: { 1: { total: 12, faction: 'Angels of Death' }, 2: { total: 9 } } } };
  const data = { ...summary(), games: [game], profile: { stats: {}, recentGames: [game], teams: [{ name: 'Club', slug: 'club' }] } };
  for (const screen of ['profile', 'tournament', 'match/8']) {
    const h = appHarness(launch(data, ...screen.startsWith('match') ? [{ game }, { tournament: cup }] : [{ tournament: cup }]),
      'https://second.example/miniapp?tournament=cup#' + screen);
    await settleApp();
    const html = h.element('content').innerHTML;
    assertSeparateLinks(html);
    assert.match(html, /data-external href="\/tournament#\/players\/56"[^>]*>Opponent<\/a>/);
    assert.doesNotMatch(html, /players\/[12]"/);
    if (screen === 'match/8') {
      assert.match(html, /\/stats\/team\/Angels%20of%20Death/);
      assert.match(html, /\/stats\/team\/Kommandos/);
      assert.doesNotMatch(html, /\/stats\/team\/Kasrkin/);
      assert.equal(html.match(/players\/56"/g).length, 2);
    } else assert.match(html, /href="#match\/8"[^>]*>12 : 9<\/a>/);
    if (screen === 'profile') {
      assert.match(html, /href="\/teams\/club"/);
      assert.match(html, /href="\/tournament#\/profile"[^>]*>Companion<\/a>/);
    }
    const href = html.match(/data-external href="([^"]*players\/56)"/)[1];
    await h.documentEvents.get('click')({ preventDefault() {}, target: { closest() { return this; }, dataset: {},
      hasAttribute: name => name === 'data-external', getAttribute: name => name === 'href' && href } });
    assert.deepEqual(h.opened, ['https://second.example/tournament#/players/56']);
    assert.equal(h.location.hash, '#' + screen);
  }
});

test('Mini App log retains the Studio publication even when it shares an official name', async () => {
  const key = 'studio:23a74d17-2775-4977-81dc-ec94e4f7e87e';
  const game = { id: 'c1', own: { total: 13 }, other: { total: 10 }, opponent: { userId: 10, name: 'Rival' },
    outcome: 'wins', source: 'challenge', team: 'Kommandos', opponentTeam: 'Kasrkin', opponentTeamKey: key };
  const guest = { ...game, id: 'm2', source: 'manual', team: '', opponentTeam: '', opponent: { name: '<Guest>' } };
  const data = { games: [game, guest], total: 2, options: { teams: [] }, statistics: { score: {} } };
  for (const screen of ['log', 'log/c1']) {
    const h = appHarness(launch(summary(), data), 'https://example.test/miniapp#' + screen);
    await settleApp();
    const html = h.element('content').innerHTML;
    assertSeparateLinks(html);
    assert.match(html, /players\/10"[^>]*>Rival<\/a>/);
    assert.match(html, /stats\/team\/Kommandos/);
    assert.ok(html.includes('stats/team/' + encodeURIComponent(key + ':Kasrkin')));
    assert.doesNotMatch(html, /stats\/team\/Kasrkin/);
    if (screen === 'log') {
      assert.match(html, /href="#log\/c1"/);
      assert.match(html, /<strong>&lt;Guest&gt;<\/strong>/);
    }
  }
});

test('an event launch survives tab changes, reload and switching tournaments when storage is blocked', async () => {
  const h = appHarness(launch({ ...summary(), tournaments: [cup] }, teamDetail, teamDetail),
    'https://example.test/miniapp/?tournament=teams-live');
  await settleApp();
  assert.equal(h.location.search + h.location.hash, '?tournament=teams-live#tournament');
  const html = h.element('content').innerHTML;
  assert.match(html, /value="teams-live" selected/);
  assert.match(html, /Open pairing[\s\S]*1 Jan 2027.*01:00 MSK[\s\S]*Entry fee · .*500/);
  assert.doesNotMatch(html, /No pairing yet|<Alpha>/);
  if (new Date(teams.startsAt).getTimezoneOffset() !== -180) assert.match(html, /your time/);
  h.location.hash = 'match'; await h.windowEvents.get('hashchange')();
  const restored = appHarness(launch(summary(), teamDetail, { tournament: cup }), h.location.href);
  await settleApp();
  assert.equal(restored.calls.at(-1).url, '/api/miniapp/tournaments/teams-live');
  assert.match(restored.element('content').innerHTML, /Roll a D6[\s\S]*team-matches\/3[\s\S]*Open pairing/);
  assert.doesNotMatch(restored.element('content').innerHTML, /No game assigned/);
  await restored.documentEvents.get('change')({ target: { matches: selector => selector === '[data-tournament]', closest: () => null, value: 'cup' } });
  assert.equal(restored.location.search + restored.location.hash, '?tournament=cup#match');
  assert.doesNotMatch(restored.element('content').innerHTML, /Open pairing/);
  const afterSwitch = appHarness(launch(summary(), { tournament: cup }), restored.location.href);
  await settleApp();
  assert.equal(afterSwitch.calls.at(-1).url, '/api/miniapp/tournaments/cup');
});

test('the Russian event card shows free and pending entry fees, with local time only for online games', async () => {
  for (const [entryFee, expected] of [[0, 'Бесплатно'], [null, 'Уточняется']]) {
    const tournament = { ...teams, entryFee };
    const h = appHarness(launch({ ...summary(), locale: 'ru' }, { ...teamDetail, tournament }));
    await settleApp();
    const html = h.element('content').innerHTML;
    assert.match(html, /Открыть паринг[\s\S]+01:00 МСК/);
    assert.ok(html.includes('Стоимость участия · ' + expected));
  }
  const online = { ...cup, startsAt: teams.startsAt, calendarTimeZone: 'Europe/Moscow' };
  const h = appHarness(launch(summary(), { tournament: online }), 'https://example.test/miniapp?tgWebAppStartParam=tournament_cup');
  await settleApp();
  assert.equal(h.location.search, '?tournament=cup');
  assert.match(h.element('content').innerHTML, /your time/);
  assert.doesNotMatch(h.element('content').innerHTML, /Entry fee|MSK|Open pairing/);
});

test('current pairing precedes a challenge, while explicit game links select their own tournament', async () => {
  const game = { id: 14, sourceType: 'challenge', players: [{ id: 42, name: 'Gamma' }], status: 'open', resultPermissions: {} };
  const h = appHarness(launch(summary(), { game }, teamDetail), 'https://example.test/miniapp?game=14');
  await settleApp();
  assert.equal(h.location.search + h.location.hash, '?tournament=teams-live#match/14');
  assert.match(h.element('content').innerHTML, /Open pairing[\s\S]+Gamma/);
  const other = appHarness(launch(summary(), { game: { ...game, sourceType: 'tournament_match', tournament: cup } }, { tournament: cup }),
    'https://example.test/miniapp?tournament=teams-live&tgWebAppStartParam=game_14');
  await settleApp();
  assert.equal(other.location.search + other.location.hash, '?tournament=cup#match/14');
  assert.match(other.element('content').innerHTML, /Gamma/);
  assert.doesNotMatch(other.element('content').innerHTML, /Open pairing/);
});

test('rendered Sign in again action rejects a different account after uncertain confirmation', async () => {
  const session = unlinked(); session.link.expiresAt = new Date(Date.now() + 300000).toISOString();
  const login = { ...prepared(), expiresAt: session.link.expiresAt };
  const h = appHarness([response(session), response(login), Error('connection lost'), response(authenticated(99)), response(authenticated(99))]);
  await settleApp();
  h.element('link-name').value = 'player'; h.element('link-password').value = password;
  await h.submit(); await h.click('data-link-confirm');
  assert.match(h.element('content').innerHTML, /Sign in again/);
  await h.click('data-link-back');
  assert.match(h.element('content').innerHTML, /Could not verify the connection/);
  assert.ok(h.calls.every(call => call.url !== '/api/miniapp/summary'), 'Wrong account must never enter the authenticated application');
});

test('obsolete bootstrap rejection after BFCache restore cannot replace the new form or unlock its operation', async () => {
  let rejectOld, resolveCredentials;
  const session = unlinked(); session.link.expiresAt = new Date(Date.now() + 300000).toISOString();
  const h = appHarness([() => new Promise((_resolve, reject) => { rejectOld = reject; }), response(session),
    () => new Promise(resolve => { resolveCredentials = resolve; })]);
  h.windowEvents.get('pagehide')({}); h.windowEvents.get('pageshow')({ persisted: true });
  await settleApp();
  assert.match(h.element('content').innerHTML, /id="link-form"/);
  h.element('link-name').value = 'player'; h.element('link-password').value = password;
  const submission = h.submit();
  assert.equal(h.element('refresh-button').disabled, true);
  const currentHTML = h.element('content').innerHTML;
  rejectOld(Error('obsolete bootstrap failed')); await settleApp();
  assert.equal(h.element('content').innerHTML, currentHTML);
  assert.equal(h.element('refresh-button').disabled, true);
  resolveCredentials(response({ ...prepared(), expiresAt: session.link.expiresAt })); await submission;
  assert.match(h.element('content').innerHTML, /data-link-confirm/);
});

test('pagehide alone invalidates an outstanding bootstrap success and its cleanup', async () => {
  let resolveOld;
  const session = unlinked(); session.link.expiresAt = new Date(Date.now() + 300000).toISOString();
  const h = appHarness([() => new Promise(resolve => { resolveOld = resolve; })]);
  const before = h.element('content').innerHTML;
  h.windowEvents.get('pagehide')({}); resolveOld(response(session)); await settleApp();
  assert.equal(h.element('content').innerHTML, before);
  assert.equal(h.element('refresh-button').disabled, true);
});

test('expired confirmation clears proof and prevents submission without extending challenge lifetime', async () => {
  const h = harness([response(prepared())]);
  await h.flow.submit('player', password);
  h.advance(300001);
  await h.flow.confirm('en');
  assert.equal(h.calls.length, 1);
  assert.equal(h.flow.snapshot().account, null);
  assert.equal(h.flow.snapshot().error, 'Telegram linking expired. Sign in again.');
});

test('link requests require JSON responses and keep secrets out of URLs and observable state with storage blocked', async () => {
  const h = harness([response(prepared(), 200, 'text/html')]);
  await h.flow.submit('player', password);
  assert.equal(h.flow.snapshot().stage, 'credentials');
  assert.ok(h.flow.snapshot().error);
  for (const call of h.calls) assert.doesNotMatch(call.url, /[?]|private-test-password|cccccccc|pppppppp/);
  assert.doesNotMatch(JSON.stringify(h.updates), /private-test-password|"proof"|"challenge"/);
  h.flow.dispose();
  assert.equal(h.flow.snapshot().account, null);
});

test('inline linking has approved Russian labels and natural English translations', () => {
  const pairs = {
    'Войти в KT Companion': 'Sign in to KT Companion',
    'Войдите в свой аккаунт, чтобы подключить Telegram': 'Sign in to your account to connect Telegram',
    'Имя или email': 'Name or email', 'Пароль': 'Password', 'Продолжить': 'Continue',
    'Подключить этот Telegram к вашему аккаунту KT Companion?': 'Connect this Telegram to your KT Companion account?',
    'Подключить Telegram': 'Connect Telegram', 'Назад': 'Back',
    'Неверное имя, email или пароль': 'Incorrect name, email or password',
    'Время подтверждения истекло. Войдите ещё раз': 'Confirmation expired. Sign in again',
    'Telegram подключён': 'Telegram connected'
  };
  for (const [ru, en] of Object.entries(pairs)) {
    assert.equal(i18n.text(ru, 'ru'), ru);
    assert.equal(i18n.text(ru, 'en'), en);
  }
});

test('a captain task has priority over membership in another pairing', async () => {
  const data = summary();
  data.teamPairings = [{ ...pairing, id: 5, tournament: cup, isCaptain: false }, { ...pairing, isCaptain: true }];
  const h = appHarness(launch(data, teamDetail));
  await settleApp();
  assert.equal(h.location.search, '?tournament=teams-live');
  assert.match(h.element('content').innerHTML, /Roll a D6/);
});

test('a challenge remains accessible after a previously selected tournament disappears', async () => {
  const game = { id: 14, sourceType: 'challenge', players: [{ id: 42, name: 'Gamma' }], status: 'open', resultPermissions: {} };
  const data = { ...summary(), tournaments: [cup], teamPairings: [] };
  const h = appHarness([...launch(data, { game }), response({}, 404), response({ game }), response({ tournament: cup })],
    'https://example.test/miniapp/?tournament=gone#match/14');
  await settleApp();
  assert.match(h.element('content').innerHTML, /Gamma/);
});
