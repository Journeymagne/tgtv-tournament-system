const test = require('node:test');
const assert = require('node:assert/strict');
const { createCheck, requestUpdate, start, RETRY } = require('../../src/studio/spawner-updates');
const { sanitizeServiceEnvironment } = require('../../scripts/service-environment');

function harness() {
  const h = { state: 'a', time: 0, requests: 0, failure: null };
  h.check = createCheck({ read: async () => h.state, now: () => h.time,
    request: async () => { if (h.failure) throw h.failure; h.requests++; } });
  return h;
}

test('asks once after a start and once for each settled change', async () => {
  const h = harness();
  for (let i = 0; i < 4; i++) await h.check();
  assert.equal(h.requests, 1);
  h.state = 'b'; await h.check();
  h.state = 'c'; await h.check();
  assert.equal(h.requests, 1, 'a series of saves is still going on');
  for (let i = 0; i < 3; i++) await h.check();
  assert.equal(h.requests, 2);
});

test('a refused request is repeated later, not every minute', async () => {
  const h = harness();
  h.failure = Error('GitHub answered 401');
  await h.check();
  await assert.rejects(h.check(), /401/);
  h.failure = null;
  assert.equal(await h.check(), false);
  h.time = RETRY;
  assert.equal(await h.check(), true);
});

test('starts the workflow on main and reports a refusal without the token', async () => {
  let call;
  await requestUpdate('secret', async (url, options) => { call = { url, ...options }; return { ok: true }; });
  assert.match(call.url, /tgtv-killteam-library\/actions\/workflows\/studio-cards\.yml\/dispatches$/);
  assert.equal(call.method, 'POST');
  assert.deepEqual(JSON.parse(call.body), { ref: 'main' });
  assert.equal(call.headers.Authorization, 'Bearer secret');
  await assert.rejects(requestUpdate('secret', async () => ({ ok: false, status: 403 })), error => /403/.test(error.message) && !/secret/.test(error.message));
});

test('stays off without a token, and only Studio receives it', async () => {
  await start('')();
  const base = { SPAWNER_UPDATE_TOKEN: 'secret' };
  assert.equal(sanitizeServiceEnvironment(base, 'studio').SPAWNER_UPDATE_TOKEN, 'secret');
  for (const service of ['gateway', 'accounts', 'tournaments']) assert.equal(sanitizeServiceEnvironment(base, service).SPAWNER_UPDATE_TOKEN, undefined);
});
