const { createHash } = require('node:crypto');
const { HttpError, sessionToken } = require('../http/io');
const { MiB } = require('./policy');
function busy(message = 'Слишком много одновременных запросов. Повторите через 2 сек.') {
  const error = new HttpError(429, message); error.headers = { 'Retry-After': '2' }; return error;
}
function createAdmission({ maxRequests = 64, maxBytes = 128 * MiB, maxKeys = 10000, clock = Date.now } = {}) {
  let requests = 0, bytes = 0;
  const buckets = new Map();
  function rate(key, max, seconds) {
    const now = clock();
    if (buckets.size >= maxKeys) for (const [id, bucket] of buckets) if (bucket.until <= now) buckets.delete(id);
    let bucket = buckets.get(key);
    if (!bucket || bucket.until <= now) {
      if (!bucket && buckets.size >= maxKeys) throw busy();
      bucket = { hits: 0, until: now + seconds * 1000 }; buckets.set(key, bucket);
    }
    if (++bucket.hits > max) {
      const retry = Math.max(1, Math.ceil((bucket.until - now) / 1000));
      const error = new HttpError(429, `Слишком частые запросы. Повторите через ${retry} сек.`);
      error.headers = { 'Retry-After': String(retry) }; throw error;
    }
  }
  function enter(weight = 0) {
    if (requests >= maxRequests || bytes + weight > maxBytes) throw busy();
    requests++; bytes += weight; let released = false;
    return () => { if (!released) { released = true; requests--; bytes -= weight; } };
  }
  return { enter, rate };
}
// Which request budget a request spends: the account's when its credential was
// validated against the database a short while ago, otherwise the address's.
// Only a credential that passed that validation is remembered, so a made-up
// cookie or token stays on the address budget. This only picks a budget: it
// never says who the user is and must not be read to authenticate anyone.
function createValidatedSessions({ ttlMs = 10 * 60 * 1000, maxEntries = 10000, clock = Date.now } = {}) {
  const entries = new Map();
  const keyOf = (credential) => createHash('sha256').update(String(credential)).digest('base64');
  function remember(credential, userId) {
    if (!credential || userId == null) return;
    const key = keyOf(credential), now = clock();
    entries.delete(key);
    if (entries.size >= maxEntries) for (const [id, entry] of entries) if (entry.until <= now) entries.delete(id);
    // Map order is the order of last validation, so the first key is the oldest.
    if (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
    entries.set(key, { userId, until: now + ttlMs });
  }
  function lookup(credential) {
    if (!credential) return null;
    const key = keyOf(credential), entry = entries.get(key);
    if (!entry) return null;
    if (entry.until <= clock()) { entries.delete(key); return null; }
    return entry.userId;
  }
  const forget = (credential) => { if (credential) entries.delete(keyOf(credential)); };
  return { remember, lookup, forget, keys: () => entries.keys() };
}
// The credentials a request carries, as keys for createValidatedSessions.
function requestCredentials(req) {
  const found = [];
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string' && authorization.length <= 2048 && authorization.startsWith('Bearer ')) {
    found.push('bearer:' + authorization);
  }
  let sid;
  // A cookie header that cannot be decoded belongs to a guest.
  try { sid = sessionToken(req); } catch { sid = null; }
  if (typeof sid === 'string' && sid && sid.length <= 512) found.push('sid:' + sid);
  return found;
}
const positiveSetting = (value, fallback) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
const admission = createAdmission({
  maxRequests: positiveSetting(process.env.API_MAX_INFLIGHT, 64),
  maxBytes: positiveSetting(process.env.UPLOAD_MEMORY_BUDGET_MIB, 128) * MiB
});
const validatedSessions = createValidatedSessions();
module.exports = { createAdmission, admission, busy, createValidatedSessions, validatedSessions, requestCredentials };
