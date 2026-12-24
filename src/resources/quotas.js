const crypto = require('node:crypto');
const { HttpError, rateLimited } = require('../http/io');
const { DEFAULTS, CATALOG, RATES } = require('./policy');

async function limits(client, userId) {
  const { rows: [row] } = await client.query('SELECT limits FROM accounts.resource_quotas WHERE user_id=$1', [userId]);
  return { ...DEFAULTS, ...row?.limits };
}
async function lock(client, userId) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['resource-quota:' + userId]);
}
function exceeded(key, limit, usage) {
  const title = CATALOG.find(item => item.key === key)?.ru || key;
  const error = new HttpError(409, `${title}: лимит ${limit}. Освободите место или обратитесь к superadmin для повышения квоты.`);
  error.quota = { key, limit, usage };
  return error;
}
function check(key, limit, current, next) {
  // Grandfather existing data: shrinking or unchanged usage remains allowed.
  if (next > limit && next > current) throw exceeded(key, limit, current);
}
// Zero when the budget allowed one more, otherwise the seconds until it frees up.
async function spendBudget(client, key, budget, seconds) {
  const { rows: [row] } = await client.query('SELECT accounts.spend_resource_budget($1,$2,$3,$4) AS retry', [key, budget, seconds, 1]);
  return row.retry;
}
async function spendKey(client, key, budget, seconds, label) {
  const retry = await spendBudget(client, key, budget, seconds);
  if (retry > 0) throw rateLimited(`${label}: лимит ${budget}. Повторите через ${retry} сек.`, retry);
}
// Limits from the RATES list. A subject is an account id, or any other value,
// which is stored only as a hash: addresses, emails and tokens are private.
function rateKey(name, subject) {
  return Number.isSafeInteger(subject) ? `user:${subject}:${name}:`
    : `rate:${name}:` + crypto.createHash('sha256').update(String(subject)).digest('hex');
}
async function tryRate(client, name, subject) {
  return spendBudget(client, rateKey(name, subject), RATES[name].max, RATES[name].seconds);
}
async function spendRate(client, name, subject, message, headers) {
  const retry = await tryRate(client, name, subject);
  if (retry > 0) throw rateLimited(message, retry, headers);
}
async function spend(client, userId, key, seconds, suffix = '', effective = null) {
  effective ||= await limits(client, userId);
  await spendKey(client, `user:${userId}:${key}:${suffix}`, effective[key], seconds, CATALOG.find(item => item.key === key).ru);
}
async function studioUsage(client, owner) {
  const { rows: [row] } = await client.query('SELECT projects, bytes, tts_storage FROM studio.project_usage($1)', [owner]);
  return { projects: row.projects, bytes: Number(row.bytes), ttsBytes: Number(row.tts_storage) };
}
module.exports = { limits, lock, check, exceeded, spend, rateKey, tryRate, spendRate, studioUsage };
