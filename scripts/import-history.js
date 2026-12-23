const fs = require("node:fs");
const { loadSources, applyHistoryDecisions } = require("../src/domain/history-sources");
const { prepareHistory } = require("../src/domain/history-ratings");

function summary({ events, skipped, held }) {
  const totals = new Map();
  for (const e of events) {
    const venue = e.needsVenue ? "unconfirmed" : e.venueMode;
    const group = e.seasonId + "/" + venue;
    const row = totals.get(group) || { seasonId: e.seasonId, venue, tournaments: 0, individual: 0, teams: 0 };
    row.tournaments += 1;
    for (const m of e.matches) {
      if (e.teams && !m.heldReason) row.teams++;
      if (e.teams || m.boards.length) row.individual += m.boards.filter(b => !b.heldReason).length;
      else if (!m.heldReason) row.individual++;
    }
    totals.set(group, row);
  }
  return { seasons: [...totals.values()], skipped, held };
}

async function main() {
  const [file, action = "--preview", ...rest] = process.argv.slice(2);
  if (!file || !["--preview", "--dry-run", "--apply", "--replace", "--rollback"].includes(action) || rest.length) {
    throw new Error("Usage: node scripts/import-history.js input.json [--preview|--dry-run|--apply|--replace|--rollback]");
  }
  const input = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  const events = Array.isArray(input) ? applyHistoryDecisions(input) : loadSources(input);
  if (!events.length) throw new Error("Expected EZL sheets, Challonge archive or normalized historical events");
  if (action === "--preview") {
    console.log(JSON.stringify(summary(prepareHistory(events)), null, 2));
    return;
  }
  const { withTransaction, closePool } = require("../src/db/pool");
  const { importHistory, rollbackHistory } = require("../src/api/history-ratings");
  try {
    const result = await withTransaction(async client => {
      if (action === "--rollback") {
        const { events: ready, skipped } = prepareHistory(events);
        const pending = skipped.filter(item => item.reason === "unverified-date");
        return rollbackHistory(client, [...ready, ...pending].map(e => e.key));
      }
      if (action === "--dry-run") await client.query("SAVEPOINT history_preview");
      const staged = await require("../src/api/history-directory").stageHistory(client, events);
      for (const e of prepareHistory(staged).events) {
        if (!Number.isSafeInteger(e.providerId) || e.providerId <= 0) throw new Error("Missing KT provider for " + e.key);
      }
      const applied = await importHistory(client, staged, { replace: action === "--replace" });
      if (action === "--dry-run") await client.query("ROLLBACK TO SAVEPOINT history_preview");
      return { action, ...applied };
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await closePool();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
