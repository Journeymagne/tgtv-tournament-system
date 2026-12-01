const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { issueGrant, verifyGrant } = require('../../src/portal-help/grant');

const key = randomBytes(32).toString('hex');
const origin = 'https://ktcompanion.ru';
const now = 1800000000000;
const request = { userId: 17, origin, locale: 'ru', clientIp: '::ffff:192.0.2.8', sourceCount: 1,
  messages: [{ role: 'system', content: 'Answer using the reference.' }, { role: 'user', content: 'Which button?' }] };

test('a help grant binds the user, client address, origin and exact question for ninety seconds', () => {
  const token = issueGrant(request, key, now);
  const result = verifyGrant(token, key, origin, now + 89999);
  assert.equal(result.sub, '17');
  assert.equal(result.clientIp, '192.0.2.8');
  assert.deepEqual(result.messages, request.messages);
  assert.equal(verifyGrant(token, key, origin, now + 90000), null);
  assert.equal(verifyGrant(token, key, 'https://killteamcompanion.com', now), null);
  assert.equal(verifyGrant(token, randomBytes(32).toString('hex'), origin, now), null);
  const changed = Buffer.from(JSON.stringify({ ...result, clientIp: '198.51.100.8' })).toString('base64url');
  assert.equal(verifyGrant(changed + '.' + token.split('.')[1], key, origin, now), null);
});

test('a grant cannot be issued without a trusted site, valid address, scoped prompt and signing key', () => {
  for (const override of [{ origin: 'https://example.com' }, { clientIp: 'unchecked' },
    { sourceCount: 9 }, { messages: [{ role: 'system', content: 'x' }] }]) {
    assert.equal(issueGrant({ ...request, ...override }, key, now), null);
  }
  assert.equal(issueGrant(request, '', now), null);
  assert.equal(verifyGrant('untrusted', key, origin, now), null);
});
