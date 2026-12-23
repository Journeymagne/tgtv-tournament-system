const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSites } = require('../../src/domain/sites');
const guards = require('../../src/http/request-guards');

const request = (host, origin, encrypted = false) => ({ headers: { host, ...(origin === undefined ? {} : { origin }) }, socket: { encrypted } });
const sites = buildSites('https://ktcompanion.example', 'https://alias.example');

test('an Origin passes when it is the configured site of the host, else SITE_URL, else the host the request reached', () => {
  const cases = [
    // host, origin, options, expected
    ['ktcompanion.example', 'https://ktcompanion.example', { sites, secure: true }, true],
    ['alias.example', 'https://alias.example', { sites, secure: true }, true],
    ['alias.example', 'https://ktcompanion.example', { sites, secure: true }, false],
    ['ktcompanion.example', 'https://evil.example', { sites, secure: true }, false],
    ['ktcompanion.example', 'null', { sites, secure: true }, false],
    // A proxy that does not pass the public host on: SITE_URL names the site.
    ['127.0.0.1:3000', 'https://ktcompanion.example', { sites: null, siteUrl: 'https://ktcompanion.example/', secure: true }, true],
    ['127.0.0.1:3000', 'https://evil.example', { sites: null, siteUrl: 'https://ktcompanion.example', secure: true }, false],
    // A host that no setting names is not this site, whatever page it served.
    ['evil.example', 'https://evil.example', { sites, siteUrl: 'https://ktcompanion.example', secure: true }, false],
    ['evil.example', 'https://ktcompanion.example', { sites, siteUrl: 'https://ktcompanion.example', secure: true }, true],
    // TLS ends at the proxy: the socket is plain, the cookie setting says HTTPS.
    ['ktcompanion.example', 'https://ktcompanion.example', { sites: null, siteUrl: '', secure: true }, true],
    ['ktcompanion.example', 'http://ktcompanion.example', { sites: null, siteUrl: '', secure: true }, false],
    ['localhost:3000', 'http://localhost:3000', { sites: null, siteUrl: '', secure: false }, true],
    ['localhost:3000', 'http://localhost:3001', { sites: null, siteUrl: '', secure: false }, false]
  ];
  for (const [host, origin, options, expected] of cases) {
    assert.equal(guards.sameOrigin(request(host, origin), options), expected, `${origin} at ${host}`);
  }
  assert.equal(guards.sameOrigin(request('ktcompanion.example', 'https://ktcompanion.example', true), { sites: null, siteUrl: '', secure: false }), true);
});

test('a request without Origin passes unless the route requires one; a foreign Origin is refused with the caller\'s message', () => {
  const options = { sites, secure: true };
  assert.doesNotThrow(() => guards.assertSameOrigin(request('ktcompanion.example'), 'no', options));
  assert.throws(() => guards.assertSameOrigin(request('ktcompanion.example'), 'no', { ...options, required: true }), { status: 403, message: 'no' });
  assert.throws(() => guards.assertSameOrigin(request('ktcompanion.example', 'https://evil.example'), 'Недопустимый источник запроса.', options),
    { status: 403, message: 'Недопустимый источник запроса.' });
  assert.doesNotThrow(() => guards.assertSameOrigin(request('ktcompanion.example', 'https://ktcompanion.example'), 'no', { ...options, required: true }));
});

test('the account and CSRF guards keep each client\'s header, status and message', () => {
  const req = { headers: { 'x-faq-account': '7', 'x-csrf-token': 'a'.repeat(64) } };
  assert.doesNotThrow(() => guards.assertAccount(req, { id: 7 }, 'x-faq-account', 409, 'changed'));
  assert.throws(() => guards.assertAccount(req, { id: 8 }, 'x-faq-account', 409, 'changed'), { status: 409, message: 'changed' });
  assert.throws(() => guards.assertAccount(req, { id: 7 }, 'x-studio-account', 401, 'changed'), { status: 401 });
  assert.doesNotThrow(() => guards.assertCsrf(req, 'a'.repeat(64), 'expired'));
  for (const expected of ['b'.repeat(64), 'a'.repeat(63), '', undefined]) {
    assert.throws(() => guards.assertCsrf(req, expected, 'expired'), { status: 403, message: 'expired' });
  }
  assert.throws(() => guards.assertCsrf({ headers: {} }, 'a'.repeat(64), 'expired'), { status: 403 });
});
