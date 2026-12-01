const { createHmac, randomBytes } = require('node:crypto');

const WINDOW_MS = 60000;
const MAX_ENTRIES = 2048;

function createAdmission() {
  const salt = randomBytes(32);
  const spent = new Map();
  const buckets = new Map();
  let nextPurge = 0;
  let active = 0;

  const rateKey = (group, value) => createHmac('sha256', salt).update(group + '/' + value).digest('base64url');

  function claim(grant, ip, nowMs) {
    if (nowMs >= nextPurge) {
      for (const [id, until] of spent) if (until <= nowMs) spent.delete(id);
      for (const [key, bucket] of buckets) if (bucket.until <= nowMs) buckets.delete(key);
      nextPurge = nowMs + 1000;
    }
    if (spent.has(grant.jti)) return 'grant_used';
    if (active >= 4 || spent.size >= MAX_ENTRIES) return 'rate_limited';

    const limits = [['global', 60], [rateKey('user', grant.sub), 5], [rateKey('ip', ip), 12]];
    let newEntries = 0;
    for (const [key, limit] of limits) {
      const bucket = buckets.get(key);
      if (!bucket) newEntries++;
      if (bucket && nowMs < bucket.until && bucket.count >= limit) return 'rate_limited';
    }
    if (buckets.size + newEntries > MAX_ENTRIES) return 'rate_limited';

    for (const [key] of limits) {
      const bucket = buckets.get(key);
      if (bucket && nowMs < bucket.until) bucket.count++;
      else buckets.set(key, { until: nowMs + WINDOW_MS, count: 1 });
    }
    // All reservations are synchronous. Failed or interrupted provider calls still consume this grant.
    spent.set(grant.jti, grant.exp * 1000);
    active++;
    return null;
  }

  return { claim, release() { active--; } };
}

module.exports = { createAdmission };
