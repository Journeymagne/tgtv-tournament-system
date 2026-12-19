const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../../public/portal-help-provider.js'), 'utf8');
const gateway = 'https://killteamcompanion.com/portal-model';
const answer = { kind: 'answer', answer: 'Open the event and select its participants tab.', sourceIds: [2, 1] };
const messages = [{ role: 'system', content: 'Use the portal guide.' }, { role: 'user', content: 'Where are the participants?' }];
const personal = { baseUrl: 'https://provider.example.com/v1', model: 'chat-model', key: 'sample-provider-credential' };

function createWorker(handler) {
  const requests = [];
  let lastMessage, id = 0;
  const self = { location: new URL('https://ktcompanion.ru/portal-help-provider.js'), postMessage: value => { lastMessage = structuredClone(value); } };
  const fetch = async (url, options) => {
    requests.push({ url, options });
    return handler(url, options);
  };
  vm.runInNewContext(source, { self, URL, fetch, TextEncoder, TextDecoder, AbortController, setTimeout, clearTimeout });
  return {
    requests,
    async send(op, data = {}) {
      await self.onmessage({ data: { id: ++id, op, ...data } });
      assert.equal(lastMessage.id, id);
      return lastMessage;
    }
  };
}

function completion(data) {
  return Response.json({ choices: [{ message: { role: 'assistant', content: JSON.stringify(data) } }] });
}

test('official requests check the browser connection, then send only the one-question grant', async () => {
  let allowed = true;
  const worker = createWorker((url) => url.endsWith('/access') ? Response.json({ official: allowed }) : Response.json(answer));
  const input = { mode: 'official', sourceCount: 2, grant: 'one-question-grant', messages };
  assert.deepEqual((await worker.send('generate', input)).result, answer);
  allowed = false;
  assert.equal((await worker.send('generate', input)).error, 'regionUnavailable');
  assert.deepEqual(worker.requests.map(({ url, options }) => [url, options.method]), [
    [gateway + '/access', 'GET'], [gateway + '/answer', 'POST'], [gateway + '/access', 'GET']
  ]);
  assert.deepEqual(JSON.parse(worker.requests[1].options.body), { grant: input.grant });
  for (const { options } of worker.requests) {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers?.Authorization, undefined);
  }
});

test('official service errors distinguish region, configuration, authorization and rate limits', async () => {
  for (const [access, reply, expected] of [
    [{ official: false, reason: 'provider_unavailable' }, null, 'officialUnavailable'],
    [{ official: true }, Response.json({ code: 'region_unavailable' }, { status: 403 }), 'regionUnavailable'],
    [{ official: true }, Response.json({ code: 'invalid_grant' }, { status: 403 }), 'officialAuth'],
    [{ official: true }, Response.json({ code: 'grant_used' }, { status: 409 }), 'officialAuth'],
    [{ official: true }, Response.json({}, { status: 401 }), 'officialAuth'],
    [{ official: true }, Response.json({}, { status: 429 }), 'providerLimit'],
    [{ official: true }, Response.json({ code: 'invalid_model_response' }, { status: 502 }), 'invalidReply']
  ]) {
    const worker = createWorker(url => url.endsWith('/access') ? Response.json(access) : reply);
    assert.equal((await worker.send('generate', { mode: 'official', grant: 'grant', sourceCount: 2 })).error, expected);
    assert.equal(worker.requests.length, reply ? 2 : 1);
  }
});

test('personal Chat Completions uses the chosen destination and sends only model input there', async () => {
  for (const baseUrl of [personal.baseUrl, personal.baseUrl + '/chat/completions/']) {
    const worker = createWorker(() => completion(answer));
    const setup = await worker.send('configure', { ...personal, baseUrl });
    assert.deepEqual(setup.result, { host: 'provider.example.com' });
    assert.equal(worker.requests.length, 0);
    const reply = await worker.send('generate', { mode: 'personal', messages, sourceCount: 2, grant: 'portal-only' });
    assert.deepEqual(reply.result, answer);
    assert.equal(worker.requests.length, 1);
    const [{ url, options }] = worker.requests;
    assert.equal(url, personal.baseUrl + '/chat/completions');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer ' + personal.key);
    assert.deepEqual(JSON.parse(options.body), { model: personal.model, messages, max_tokens: 2000 });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'error');
    assert.equal(options.targetAddressSpace, 'public');
  }
});

test('personal credentials stay bound to a public independent provider', async () => {
  const worker = createWorker(() => { throw Error('Unexpected request'); });
  for (const baseUrl of [
    'http://provider.example.com/v1', 'https://localhost', 'https://192.168.1.1/v1', 'https://[::1]/v1',
    'https://service.internal/v1', 'https://api.openai.com/v1', 'https://openai.com./v1',
    'https://ktcompanion.ru/v1', gateway, 'https://reader@provider.example.com/v1', personal.baseUrl + '?token=x', personal.baseUrl + '#select'
  ]) assert.equal((await worker.send('configure', { ...personal, baseUrl })).error, 'invalidEndpoint');
  for (const prefix of ['sk-proj-', 'sk-svcacct-', 'sk-admin-']) {
    assert.equal((await worker.send('configure', { ...personal, key: prefix + 'sample' })).error, 'officialKey');
  }
  assert.equal((await worker.send('configure', { ...personal, model: 'sk-proj-demoNeverSend' })).error, 'privateText');
  await worker.send('configure', personal);
  assert.deepEqual((await worker.send('containsCredential', { texts: ['My key is ' + personal.key] })).result, { present: true });
  const privateMessages = [messages[0], { role: 'user', content: 'Example: sk-proj-demoNeverSend' }];
  assert.equal((await worker.send('generate', { mode: 'personal', sourceCount: 2, messages: privateMessages })).error, 'privateText');
  assert.equal((await worker.send('configure', { ...personal, key: '', baseUrl: 'https://second.example.com/v1' })).error, 'invalidKey');
  assert.equal((await worker.send('generate', { mode: 'personal', sourceCount: 2, messages })).error, 'providerSetup');
  assert.equal(worker.requests.length, 0);
});

test('personal outputs retain safe clarification options and hide unsupported advice and invalid citations', async () => {
  const run = async data => {
    const worker = createWorker(() => completion(data));
    await worker.send('configure', personal);
    return worker.send('generate', { mode: 'personal', sourceCount: 2, messages });
  };
  const question = { kind: 'clarify', answer: 'Что вы хотите откатить: один шаг, матч или весь этап?', sourceIds: [] };
  assert.deepEqual((await run(question)).result, question);
  for (const text of ['Open the admin tab.', 'Which option? Visit https://example.com/first.']) {
    assert.deepEqual((await run({ ...question, answer: text })).result, { ...question, answer: '' });
  }
  assert.deepEqual((await run({ kind: 'off_topic', answer: 'An unrelated response', sourceIds: [] })).result,
    { kind: 'off_topic', answer: '', sourceIds: [] });
  for (const badReply of [
    { ...answer, sourceIds: [0] }, { ...answer, sourceIds: [3] }, { ...answer, sourceIds: [1, 1] },
    { ...answer, sourceIds: [] }, { ...answer, answer: 'x'.repeat(2401) }, { ...answer, answer: personal.key },
    { ...answer, answer: 'Read https://example.com for the answer.' }
  ]) assert.equal((await run(badReply)).error, 'invalidReply');
});

test('personal network, authentication and oversized responses return actionable error codes', async () => {
  for (const [handler, expected] of [
    [() => { throw TypeError('Network request failed'); }, 'providerNetwork'],
    [() => Response.json({}, { status: 401 }), 'providerAuth'],
    [() => Response.json({}, { status: 429 }), 'providerLimit'],
    [() => new Response(' '.repeat(65537)), 'invalidReply']
  ]) {
    const worker = createWorker(handler);
    await worker.send('configure', personal);
    assert.equal((await worker.send('generate', { mode: 'personal', sourceCount: 2, messages })).error, expected);
  }
});

test('shared settings go only to the Dutch endpoint without session cookies', async () => {
  const worker = createWorker(() => Response.json({ tested: true }));
  const profile = { ...personal, apiKey: 'test-only' };
  const payload = { grant: 'settings-grant', profile };
  assert.deepEqual((await worker.send('settings', payload)).result, { tested: true });
  assert.equal(worker.requests.length, 1);
  const { url, options } = worker.requests[0];
  assert.equal(url, gateway + '/settings');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(JSON.parse(options.body), payload);
});
