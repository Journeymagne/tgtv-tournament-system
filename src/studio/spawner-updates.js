const { withClient } = require('../db/pool');
const { logError, logInfo } = require('../http/logger');
// The TTS Kill Team Spawner copies teams with the Seal Of Approval from the public library.
// GitHub draws the copy; this asks it to when an approved team changes. See docs/studio-approval.md.
const WORKFLOW = 'https://api.github.com/repos/Journeymagne/tgtv-killteam-library/actions/workflows/studio-cards.yml/dispatches';
const INTERVAL = 60000, RETRY = 600000;

// Covers publishing, renaming, withdrawal, deletion and the seal, whichever route or tool changed them.
async function approvedTeams(client) {
  const { rows: [row] } = await client.query(`SELECT md5(COALESCE(string_agg(
    publication_id::text || ' ' || published_revision || ' ' || extract(epoch FROM published_at) || ' ' || (published->'team'->>'name'), ',' ORDER BY publication_id), '')) AS state
    FROM studio_projects WHERE deleted_at IS NULL AND published IS NOT NULL AND approved_at IS NOT NULL`);
  return row.state;
}

async function requestUpdate(token, send = fetch) {
  const response = await send(WORKFLOW, { method: 'POST', signal: AbortSignal.timeout(15000), body: JSON.stringify({ ref: 'main' }),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'KT-Companion' } });
  if (!response.ok) throw Error('GitHub answered ' + response.status);
}

// The first check after a start always asks for an update: changes may have been missed.
// A request without changes costs nothing, the workflow compares the versions itself.
function createCheck({ read, request, now = Date.now }) {
  let requested, seen, retryAt = 0;
  return async () => {
    const state = await read();
    const settled = state === seen; // wait a minute, so that a series of saves makes one request
    seen = state;
    if (state === requested || !settled || now() < retryAt) return false;
    try { await request(); }
    catch (error) { retryAt = now() + RETRY; throw error; }
    requested = state;
    return true;
  };
}

function start(token = process.env.SPAWNER_UPDATE_TOKEN) {
  if (!token) return async () => {};
  const check = createCheck({ read: () => withClient(approvedTeams), request: () => requestUpdate(token) });
  let pending = null;
  const tick = () => {
    if (pending) return;
    pending = check().then(done => { if (done) logInfo('spawner update requested'); })
      .catch(error => logError('spawner update request failed', error)).finally(() => { pending = null; });
  };
  const timer = setInterval(tick, INTERVAL); timer.unref();
  return async () => { clearInterval(timer); await pending; };
}
module.exports = { start, approvedTeams, requestUpdate, createCheck, RETRY };
