const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createPortalServer } = require('../../services/portal-help-inference/server');
const { issueGrant } = require('../../src/portal-help/grant');

// The small, synthetic MMDB has US IPv4/IPv6, NL, RU, BY and UA records. It also deliberately
// labels private and documentation networks US, to exercise the independent public-address check.
const dbFixture = path.resolve(__dirname, '../../services/portal-help-inference/test-fixtures/countries.mmdb');
const builtAt = Date.parse('2026-12-01T00:00:00Z');
const secret = randomBytes(32).toString('hex');
const origin = 'https://ktcompanion.ru';
const otherOrigin = 'https://killteamcompanion.com';
const us = '8.8.8.8';
const usV6 = '2001:4860:4860::8888';
const nl = '145.100.185.1';
const ru = '77.88.8.8';
const messages = [
  { role: 'system', content: 'Answer questions about the supplied tournament guide.' },
  { role: 'user', content: 'Where can I find the tournament calendar?' }
];
const answer = { kind: 'answer', answer: 'Open the tournament calendar.', sourceIds: [1] };

function completed(data) {
  return { status: 'completed', output: [{
    type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: JSON.stringify(data) }]
  }] };
}

function sendModel(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function listen(t, server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

function call(base, route, { method = 'GET', headers = {}, body, localAddress } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + route, { method, headers, localAddress, agent: false }, async res => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        const text = Buffer.concat(chunks).toString();
        resolve({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : null });
      } catch (err) { reject(err); }
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function setup(t, settings = {}) {
  const state = {
    time: settings.startAt ?? builtAt + 1000,
    calls: [], endpoints: [],
    respond: res => sendModel(res, completed(answer))
  };
  const provider = await listen(t, http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    state.calls.push({ path: req.url, method: req.method, headers: req.headers,
      body: JSON.parse(Buffer.concat(chunks).toString()) });
    state.respond(res);
  }));
  const edge = createPortalServer({
    apiKey: 'fixture-key', countryDb: dbFixture, ...settings, secret, now: () => state.time,
    request(endpoint, options, callback) {
      state.endpoints.push(endpoint);
      return http.request(provider + '/v1/responses', { ...options, agent: false }, callback);
    }
  });
  const base = await listen(t, edge);
  state.time += 7000;
  state.issue = (overrides, time = state.time) => issueGrant({
    userId: 7, clientIp: us, locale: 'en', origin, sourceCount: 2, messages, ...overrides
  }, secret, time);
  state.access = (headers = {}) => call(base, '/portal-model/access', {
    headers: { origin, 'X-KT-Client-IP': us, ...headers }
  });
  state.post = (grant, headers = {}, body = JSON.stringify({ grant })) => call(base, '/portal-model/answer', {
    method: 'POST', headers: { origin, 'X-KT-Client-IP': us, 'Content-Type': 'application/json', ...headers }, body
  });
  state.call = (route, options) => call(base, route, options);
  return state;
}

test('access uses the regional MMDB record for the single nginx connection address', async t => {
  const s = await setup(t);
  for (const ip of [us, usV6, nl, '::ffff:8.8.8.8', '::ffff:808:808']) {
    const result = await s.access({ 'X-KT-Client-IP': ip });
    assert.deepEqual(result.body, { official: true });
    assert.equal(result.headers['access-control-allow-origin'], origin);
    assert.equal(result.headers['access-control-allow-credentials'], undefined);
    assert.match(result.headers['cache-control'], /no-store/);
  }
  for (const ip of [ru, '82.209.200.1', '91.211.16.1', '9.9.9.9', 'invalid', '127.0.0.1',
    '10.1.2.3', '2001:db8::42', '::ffff:127.0.0.1', '::1', 'fe80::1%eth0', [us, ru]]) {
    const result = await s.access({
      'X-KT-Client-IP': ip, 'X-Forwarded-For': us, 'X-Real-IP': us, 'CF-IPCountry': 'US'
    });
    assert.deepEqual(result.body, { official: false, reason: 'region_unavailable' });
  }
  const absent = await s.call('/portal-model/access', { headers: { origin, 'X-Forwarded-For': us } });
  assert.deepEqual(absent.body, { official: false, reason: 'region_unavailable' });
  const nonProxy = await s.call('/portal-model/access', {
    localAddress: '127.0.0.2', headers: { origin, 'X-KT-Client-IP': us }
  });
  assert.equal(nonProxy.status, 403);
  assert.equal(s.endpoints.length, 0);
});

test('CORS allows just the two portal origins and the JSON answer preflight', async t => {
  const s = await setup(t);
  for (const value of [origin, otherOrigin]) {
    const preflight = await s.call('/portal-model/answer', { method: 'OPTIONS', headers: {
      origin: value, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Content-Type'
    } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers['access-control-allow-origin'], value);
    assert.equal(preflight.headers['access-control-allow-credentials'], undefined);
  }
  for (const value of ['http://ktcompanion.ru', 'https://ktcompanion.ru.example', 'null', 'http://localhost:3000']) {
    const denied = await s.access({ origin: value });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers['access-control-allow-origin'], undefined);
  }
  const forbiddenHeader = await s.call('/portal-model/answer', { method: 'OPTIONS', headers: {
    origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-kt-client-ip'
  } });
  assert.equal(forbiddenHeader.status, 403);
  const sameOrigin = await s.call('/portal-model/access', { headers: { 'X-KT-Client-IP': us } });
  assert.deepEqual(sameOrigin.body, { official: true });
  assert.equal(sameOrigin.headers['access-control-allow-origin'], undefined);
  const noOrigin = await s.call('/portal-model/answer', { method: 'POST', headers: { 'X-KT-Client-IP': us } });
  assert.equal(noOrigin.status, 403);
  assert.equal(s.endpoints.length, 0);
});

test('MMDB replacements, file removal, bad data and freshness apply while serving requests', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'kt-portal-mmdb-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const countryDb = path.join(temp, 'country.mmdb');
  const s = await setup(t, { countryDb });
  const denied = { official: false, reason: 'region_unavailable' };
  assert.deepEqual((await s.access()).body, denied);
  await fs.copyFile(dbFixture, countryDb);
  assert.deepEqual((await s.access()).body, { official: true });
  for (const time of [builtAt - 1000, builtAt + 46 * 86400000]) {
    s.time = time;
    assert.deepEqual((await s.access()).body, denied);
    assert.deepEqual((await s.post(s.issue())).body, { code: 'region_unavailable' });
  }
  s.time = builtAt + 86400000;
  assert.deepEqual((await s.access()).body, { official: true });
  const next = path.join(temp, 'new.mmdb');
  await fs.writeFile(next, 'invalid database');
  await fs.rename(next, countryDb);
  assert.deepEqual((await s.access()).body, denied);
  await fs.copyFile(dbFixture, next);
  await fs.rename(next, countryDb);
  assert.deepEqual((await s.access()).body, { official: true });
  await fs.unlink(countryDb);
  assert.deepEqual((await s.access()).body, denied);
  assert.equal(s.endpoints.length, 0);
});

test('an unconfigured provider starts safely and preserves geographical denials', async t => {
  const s = await setup(t, { apiKey: '' });
  assert.deepEqual((await s.access()).body, { official: false, reason: 'provider_unavailable' });
  const unavailable = await s.post(s.issue());
  assert.equal(unavailable.status, 503);
  assert.deepEqual(unavailable.body, { code: 'provider_unavailable' });
  assert.deepEqual((await s.access({ 'X-KT-Client-IP': ru })).body, { official: false, reason: 'region_unavailable' });
  assert.equal((await s.post(s.issue(), { 'X-KT-Client-IP': ru })).status, 403);
  assert.equal(s.endpoints.length, 0);
});

test('an eligible signed question uses the fixed Responses API and returns only its validated answer', async t => {
  const s = await setup(t);
  const grant = s.issue({ origin: otherOrigin }, s.time + 1000);
  const result = await s.post(grant, {
    origin: otherOrigin, 'X-KT-Client-IP': usV6, Authorization: 'client-supplied', Cookie: 'private-cookie=value'
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, answer);
  assert.equal(result.headers['access-control-allow-origin'], otherOrigin);
  assert.deepEqual(s.endpoints, ['https://api.openai.com/v1/responses']);
  const outgoing = s.calls[0];
  assert.equal(outgoing.path, '/v1/responses');
  assert.equal(outgoing.method, 'POST');
  assert.equal(outgoing.headers.authorization, 'Bearer fixture-key');
  for (const header of ['cookie', 'origin', 'x-kt-client-ip', 'x-forwarded-for']) {
    assert.equal(outgoing.headers[header], undefined);
  }
  assert.deepEqual(outgoing.body.input, messages);
  assert.deepEqual(Object.keys(outgoing.body).sort(),
    ['input', 'max_output_tokens', 'model', 'store', 'text', 'tool_choice', 'tools']);
  assert.equal(outgoing.body.model, 'gpt-4.1-mini');
  assert.equal(outgoing.body.store, false);
  assert.deepEqual(outgoing.body.tools, []);
  assert.equal(outgoing.body.tool_choice, 'none');
  assert.equal(outgoing.body.text.format.strict, true);
  assert.equal(outgoing.body.text.format.type, 'json_schema');
  const replay = await s.post(grant, { origin: otherOrigin });
  assert.equal(replay.status, 409);
  assert.equal(s.endpoints.length, 1);
});

test('signature, session country, browser country, origin and expiry are checked before inference', async t => {
  const s = await setup(t);
  const validGrant = s.issue();
  const [data, signature] = validGrant.split('.');
  const tampered = data + '.' + (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
  for (const [token, headers, code] of [
    [tampered, {}, 'invalid_grant'],
    [validGrant, { origin: otherOrigin }, 'invalid_grant'],
    [s.issue({}, s.time - 95000), {}, 'invalid_grant'],
    [s.issue({}, s.time + 6000), {}, 'invalid_grant'],
    [s.issue({ clientIp: ru }), {}, 'region_unavailable'],
    [s.issue({ clientIp: '9.9.9.9' }), {}, 'region_unavailable'],
    [s.issue({ clientIp: nl }), {}, 'region_unavailable'],
    [s.issue({ clientIp: '10.0.0.1' }), {}, 'region_unavailable'],
    [validGrant, { 'X-KT-Client-IP': ru, 'X-Forwarded-For': us, 'CF-IPCountry': 'US' }, 'region_unavailable']
  ]) {
    const result = await s.post(token, headers);
    assert.equal(result.status, 403);
    assert.deepEqual(result.body, { code });
  }
  assert.equal((await s.post(validGrant, {}, JSON.stringify({ grant: validGrant, model: 'other' }))).status, 400);
  assert.equal((await s.post(validGrant, {}, JSON.stringify({ messages }))).status, 400);
  assert.equal((await s.post(validGrant, {}, ' '.repeat(70000))).status, 413);
  assert.equal((await s.post(validGrant, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal(s.endpoints.length, 0);
});

test('provider refusals, quota, redirects and invalid answers return only their public status', async t => {
  const s = await setup(t);
  for (const [status, response, expected] of [
    [403, { error: { code: 'unsupported_country_region_territory' } }, 'region_unavailable'],
    [403, { error: { code: 'model_access_denied', message: 'private provider detail' } }, 'model_unavailable'],
    [400, { error: { code: 'unsupported_country_region_territory' } }, 'region_unavailable'],
    [429, { error: { message: 'private quota detail' } }, 'rate_limited'],
    [200, completed({ ...answer, sourceIds: [0] }), 'invalid_model_response'],
    [200, completed({ ...answer, sourceIds: [3] }), 'invalid_model_response'],
    [200, completed({ ...answer, sourceIds: [] }), 'invalid_model_response'],
    [200, completed({ ...answer, sourceIds: [1, 1] }), 'invalid_model_response'],
    [200, completed({ ...answer, kind: 'off_topic' }), 'invalid_model_response'],
    [200, completed({ ...answer, answer: 'a'.repeat(2401) }), 'invalid_model_response'],
    [200, { ...completed(answer), status: 'incomplete' }, 'invalid_model_response'],
    [200, { status: 'completed', output: [{ type: 'function_call' }] }, 'invalid_model_response']
  ]) {
    s.time += 61000;
    s.respond = res => sendModel(res, response, status);
    const result = await s.post(s.issue());
    assert.deepEqual(result.body, { code: expected });
    assert.equal(result.status, { region_unavailable: 403, invalid_model_response: 502,
      model_unavailable: 503, rate_limited: 429 }[expected]);
  }
  s.respond = res => { res.writeHead(307, { Location: '/elsewhere' }); res.end(); };
  const count = s.endpoints.length;
  assert.equal((await s.post(s.issue())).status, 503);
  assert.equal(s.calls.length, count + 1);
  for (const kind of ['clarify', 'off_topic']) {
    const reply = { kind, answer: 'Уточните, в каком разделе возник вопрос.', sourceIds: [] };
    s.respond = res => sendModel(res, completed(reply));
    assert.deepEqual((await s.post(s.issue({ locale: 'ru', sourceCount: 0 }))).body, reply);
  }
});

test('outstanding requests consume grants once and respect the simultaneous-call ceiling', { timeout: 10000 }, async t => {
  const s = await setup(t);
  const first = Promise.withResolvers();
  const full = Promise.withResolvers();
  const blocked = [];
  s.respond = res => {
    blocked.push(res);
    if (blocked.length === 1) first.resolve();
    if (blocked.length === 4) full.resolve();
  };
  const grant = s.issue();
  const calls = [s.post(grant)];
  await first.promise;
  assert.deepEqual((await s.post(grant)).body, { code: 'grant_used' });
  for (let userId = 10; userId < 13; userId++) calls.push(s.post(s.issue({ userId })));
  await full.promise;
  const next = s.issue({ userId: 20 });
  assert.equal((await s.post(next)).status, 429);
  assert.equal(s.endpoints.length, 4);
  for (const res of blocked) sendModel(res, completed(answer));
  for (const result of await Promise.all(calls)) assert.equal(result.status, 200);
  s.respond = res => sendModel(res, completed(answer));
  assert.equal((await s.post(next)).status, 200);
});

test('account and IP windows expire and a restarted process refuses previous grants', async t => {
  const s = await setup(t);
  for (let i = 0; i < 5; i++) assert.equal((await s.post(s.issue())).status, 200);
  assert.equal((await s.post(s.issue(), { 'X-KT-Client-IP': usV6 })).status, 429);
  for (let userId = 100; userId < 107; userId++) assert.equal((await s.post(s.issue({ userId }))).status, 200);
  assert.equal((await s.post(s.issue({ userId: 110 }))).status, 429);
  s.time += 61000;
  const issuedBeforeRestart = s.issue();
  assert.equal((await s.post(issuedBeforeRestart)).status, 200);
  const restarted = await setup(t, { startAt: s.time + 1000 });
  assert.deepEqual((await restarted.post(issuedBeforeRestart)).body, { code: 'invalid_grant' });
  assert.equal((await restarted.post(restarted.issue())).status, 200);
});

const { issueSettingsGrant } = require('../../src/portal-help/grant');
const profile = { baseUrl: 'https://provider.example.com/v1', model: 'vendor/chat:free',
  apiKey: 'test-key-without-required-prefix', style: 'chat_completions' };
function settings(s, action, candidate, token, ip = us) {
  const grant = token || issueSettingsGrant({ userId: 7, origin, clientIp: ip, action }, secret, s.time);
  return s.call('/portal-model/settings', { method: 'POST', headers: {
    origin, 'X-KT-Client-IP': ip, 'Content-Type': 'application/json'
  }, body: JSON.stringify({ grant, profile: candidate }) });
}
function chatReply(data = answer) {
  return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(data) } }] };
}

test('settings and question grants cannot be interchanged or reused', async t => {
  const s = await setup(t);
  const token = issueSettingsGrant({ userId: 7, origin, clientIp: us, action: 'read' }, secret, s.time);
  assert.equal((await s.post(token)).status, 403);
  assert.equal((await settings(s, 'save', profile, s.issue())).status, 403);
  const result = await settings(s, 'save', profile, token);
  assert.equal(result.status, 200);
  assert.equal(result.body.style, 'responses');
  assert.equal(result.body.apiKey, undefined);
  assert.equal((await settings(s, 'read', null, token)).status, 409);
  assert.equal((await settings(s, 'save', profile, null, ru)).status, 403);
  assert.equal(s.calls.length, 0);
});

test('a tested shared profile survives restart, keeps keys on NL and supports disabling', async t => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kt-profile-'));
  t.after(() => fs.rm(stateDir, { recursive: true, force: true }));
  const s = await setup(t, { stateDir, apiKey: '' });
  s.respond = res => sendModel(res, chatReply());
  assert.deepEqual((await settings(s, 'test', profile)).body, { tested: true });
  assert.equal((await s.access()).body.official, false);
  const saved = await settings(s, 'save', profile);
  assert.equal(saved.body.enabled, true);
  assert.equal(saved.body.configured, true);
  assert.ok(!JSON.stringify(saved).includes(profile.apiKey));
  assert.equal(s.endpoints[0], profile.baseUrl + '/chat/completions');
  assert.equal(s.calls[0].headers.authorization, 'Bearer ' + profile.apiKey);
  assert.equal(s.calls[0].body.model, profile.model);
  const restarted = await setup(t, { stateDir });
  restarted.respond = res => sendModel(res, chatReply());
  assert.deepEqual((await restarted.post(restarted.issue())).body, answer);
  assert.deepEqual(restarted.calls[0].body.messages, messages);
  assert.equal(restarted.calls[0].headers.authorization, 'Bearer ' + profile.apiKey);
  assert.equal((await settings(restarted, 'save', { ...profile, baseUrl: 'https://other.example.com', apiKey: '' })).status, 400);
  assert.equal(restarted.calls.length, 1);
  restarted.respond = res => sendModel(res, chatReply({ ...answer, answer: profile.apiKey }));
  assert.equal((await restarted.post(restarted.issue())).status, 502);
  restarted.respond = res => sendModel(res, { choices: [{ ...chatReply().choices[0], finish_reason: 'length' }] });
  assert.equal((await restarted.post(restarted.issue())).status, 502);
  assert.equal((await settings(restarted, 'disable')).body.enabled, false);
  const disabled = await setup(t, { stateDir });
  assert.equal((await disabled.access()).body.official, false);
  disabled.respond = res => sendModel(res, chatReply());
  assert.equal((await settings(disabled, 'save', { ...profile, apiKey: '' })).body.enabled, true);
  assert.equal(disabled.calls[0].headers.authorization, 'Bearer ' + profile.apiKey);
});

test('failed provider test preserves the active Responses profile and never relays provider errors', async t => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kt-profile-'));
  t.after(() => fs.rm(stateDir, { recursive: true, force: true }));
  const s = await setup(t, { stateDir });
  const candidate = { ...profile, style: 'responses', baseUrl: profile.baseUrl + '/responses' };
  assert.equal((await settings(s, 'save', candidate)).status, 200);
  s.respond = res => sendModel(res, { error: { message: 'private' } }, 401);
  const failed = await settings(s, 'save', { ...profile, apiKey: 'wrong' });
  assert.equal(failed.status, 422);
  assert.deepEqual(failed.body, { code: 'providerAuth' });
  assert.ok(!JSON.stringify(failed.body).includes('private'));
  s.respond = res => sendModel(res, completed(answer));
  assert.equal((await s.post(s.issue())).status, 200);
  assert.equal(s.endpoints.at(-1), candidate.baseUrl);
  assert.equal(s.calls.at(-1).headers.authorization, 'Bearer ' + candidate.apiKey);
});

test('shared profile refuses non-HTTPS URLs, credentials, private addresses and query parameters', () => {
  const { parseProfile } = require('../../services/portal-help-inference/profile');
  for (const baseUrl of ['http://example.net', 'https://localhost', 'https://127.0.0.1', 'https://[::1]',
    'https://server.local', 'https://user@provider.net', 'https://example.net?token=x', 'https://example.net/#fragment']) {
    assert.equal(parseProfile({ ...profile, baseUrl }), null);
  }
});

test('an independent provider uses only its configured countries on probe and answer', async t => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kt-profile-'));
  t.after(() => fs.rm(stateDir, { recursive: true, force: true }));
  const s = await setup(t, { stateDir, countryRules: 'provider.example.com=NL' });
  s.respond = res => sendModel(res, chatReply());
  assert.equal((await settings(s, 'test', profile)).status, 403);
  assert.equal(s.calls.length, 0);
  assert.equal((await settings(s, 'save', profile, null, nl)).status, 200);
  assert.equal((await s.access()).body.official, false);
  assert.equal((await s.access({ 'X-KT-Client-IP': nl })).body.official, true);
  assert.equal((await s.post(s.issue(), { 'X-KT-Client-IP': nl })).status, 403);
  assert.equal((await s.post(s.issue({ clientIp: nl }), { 'X-KT-Client-IP': nl })).status, 200);
  const { providerCountries } = require('../../services/portal-help-inference/countries');
  assert.throws(() => providerCountries('api.openai.com=NL'));
});

test('DNS lookup rejects a mixed public and private result before connecting', async t => {
  const { publicLookup } = require('../../services/portal-help-inference/profile');
  const dns = require('node:dns');
  const records = [{ address: us, family: 4 }];
  t.mock.method(dns, 'lookup', (host, options, cb) => cb(null, records));
  const lookup = () => new Promise((resolve, reject) => publicLookup('api.example.com', { all: true },
    (error, values) => error ? reject(error) : resolve(values)));
  assert.deepEqual(await lookup(), records);
  records.push({ address: '::ffff:127.0.0.1', family: 6 });
  await assert.rejects(lookup());
});
