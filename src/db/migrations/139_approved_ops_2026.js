module.exports = {
  version: 139,
  name: 'approved_ops_2026',
  async up(client) {
    for (const table of ['tournaments', 'challenges', 'games']) {
      await client.query(`ALTER TABLE tournaments.${table}
        ADD COLUMN approved_ops_id TEXT NOT NULL DEFAULT 'approved-ops-2025'
        CHECK (approved_ops_id IN ('approved-ops-2025','approved-ops-2026'))`);
      await client.query(`ALTER TABLE tournaments.${table}
        ALTER COLUMN approved_ops_id SET DEFAULT 'approved-ops-2026'`);
    }
    await client.query(`INSERT INTO tierlists.tierlist_seasons(id,label,starts_at,ends_at,position)
      VALUES ('2026-q4-ao-2026','Dataslate Q4 AO 2026','2026-12-03T00:00:00+03:00',NULL,4)`);
  }
};
