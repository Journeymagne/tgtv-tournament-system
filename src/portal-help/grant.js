const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { isIP } = require('node:net');

const origins = ['https://ktcompanion.ru', 'https://killteamcompanion.com'];
const lifetime = 90;
const maximumMessagesBytes = 24 * 1024;
const validKey = secret => typeof secret === 'string' && /^[0-9a-f]{64}$/i.test(secret);
const mac = (data, secret) => createHmac('sha256', Buffer.from(secret, 'hex')).update(data).digest();

function canonicalIp(address) {
  if (typeof address !== 'string') return null;
  const value = address.toLowerCase();
  if (value.startsWith('::ffff:') && isIP(value.slice(7)) === 4) return value.slice(7);
  return isIP(value) && !value.includes('%') ? value : null;
}

function validPayload(p, origin, now, settings = false) {
  return p && p.v === 1 && p.aud === (settings ? 'kt-portal-settings' : 'kt-portal-help') && origins.includes(origin) && p.origin === origin &&
    typeof p.sub === 'string' && /^[1-9][0-9]{0,17}$/.test(p.sub) &&
    typeof p.jti === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(p.jti) &&
    Number.isSafeInteger(p.iat) && p.exp === p.iat + lifetime && p.iat <= now + 5 && now < p.exp &&
    canonicalIp(p.clientIp) !== null && (settings ? ['read', 'test', 'save', 'disable'].includes(p.action) :
    ['ru', 'en'].includes(p.locale) &&
    Number.isInteger(p.sourceCount) && p.sourceCount >= 0 && p.sourceCount <= 8 &&
    Array.isArray(p.messages) && p.messages.length === 2 &&
    p.messages.every((m, i) => m && m.role === (i === 0 ? 'system' : 'user') && typeof m.content === 'string' && m.content.trim()) &&
    Buffer.byteLength(JSON.stringify(p.messages)) <= maximumMessagesBytes);
}

// Accounts authorizes one specific question. The inference service verifies both
// the browser's location and the location of the session which obtained the grant.
function issueGrant({ userId, origin, clientIp, locale, messages, sourceCount }, secret, nowMs = Date.now()) {
  return sign({ userId, origin, clientIp }, { locale, messages, sourceCount }, secret, nowMs, false);
}

function issueSettingsGrant({ userId, origin, clientIp, action }, secret, nowMs = Date.now()) {
  return sign({ userId, origin, clientIp }, { action }, secret, nowMs, true);
}

function sign({ userId, origin, clientIp }, payload, secret, nowMs, settings) {
  if (!validKey(secret)) return null;
  const iat = Math.floor(nowMs / 1000);
  const p = { v: 1, aud: settings ? 'kt-portal-settings' : 'kt-portal-help', iat, exp: iat + lifetime, sub: String(userId), jti: randomUUID(),
    origin, clientIp: canonicalIp(clientIp), ...payload };
  if (!validPayload(p, origin, iat, settings)) return null;
  const data = Buffer.from(JSON.stringify(p)).toString('base64url');
  return data + '.' + mac(data, secret).toString('base64url');
}

function verifyGrant(token, secret, origin, nowMs = Date.now(), settings = false) {
  if (!validKey(secret) || typeof token !== 'string' || token.length > 65536) return null;
  const parts = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!parts) return null;
  const signature = Buffer.from(parts[2], 'base64url');
  if (signature.length !== 32 || signature.toString('base64url') !== parts[2] || !timingSafeEqual(signature, mac(parts[1], secret))) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return validPayload(p, origin, Math.floor(nowMs / 1000), settings) ? p : null;
  } catch { return null; }
}

module.exports = { issueGrant, issueSettingsGrant, verifyGrant };
