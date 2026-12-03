const { HttpError } = require('../http/io');
const { DEFAULTS, CATALOG } = require('./policy');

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
async function spendKey(client, key, budget, seconds, label, amount = 1) {
  const { rows: [row] } = await client.query('SELECT accounts.spend_resource_budget($1,$2,$3,$4) AS retry', [key, budget, seconds, amount]);
  if (row.retry > 0) {
    const error = new HttpError(429, `${label}: лимит ${budget}. Повторите через ${row.retry} сек.`);
    error.headers = { 'Retry-After': String(row.retry) };
    throw error;
  }
}
async function spend(client, userId, key, seconds, suffix = '', effective = null) {
  effective ||= await limits(client, userId);
  await spendKey(client, `user:${userId}:${key}:${suffix}`, effective[key], seconds, CATALOG.find(item => item.key === key).ru);
}
async function studioUsage(client, owner) {
  const { rows: [row] } = await client.query('SELECT projects, bytes, tts_storage FROM studio.project_usage($1)', [owner]);
  return { projects: row.projects, bytes: Number(row.bytes), ttsBytes: Number(row.tts_storage) };
}
module.exports = { limits, lock, check, exceeded, spend, spendKey, studioUsage };
