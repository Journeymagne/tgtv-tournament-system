module.exports = {
  version: 197,
  name: "historical_tournaments",
  async up(client) {
    await client.query(`ALTER TABLE tournaments.tournaments ADD COLUMN history_key text UNIQUE`);
    // Preserve the original balances before the seasonal replay in 198.
    await client.query(`
      CREATE TABLE tournaments.history_before (
        user_id integer PRIMARY KEY, tts integer NOT NULL, irl integer NOT NULL, combined integer NOT NULL
      );
      CREATE TABLE tournaments.history_team_before (
        team_id integer PRIMARY KEY, tts integer NOT NULL, irl integer NOT NULL
      );
      INSERT INTO tournaments.history_before
        SELECT id,rating_tts,rating_irl,rating_combined FROM accounts.users;
      INSERT INTO tournaments.history_team_before
        SELECT id,rating_tts,rating_irl FROM tournaments.player_teams;
    `);
    // The full protocol can include unverified results and identity links.
    // Only archive handlers should project its public fields.
    await client.query(`
      CREATE TABLE tournaments.history_events (
        history_key text PRIMARY KEY REFERENCES tournaments.tournaments(history_key) ON DELETE CASCADE,
        tournament_id integer NOT NULL UNIQUE REFERENCES tournaments.tournaments(id) ON DELETE CASCADE,
        payload jsonb NOT NULL
      );
      CREATE TABLE tournaments.history_entries (
        tournament_id integer NOT NULL REFERENCES tournaments.history_events(tournament_id) ON DELETE CASCADE,
        entry_id text NOT NULL,
        participant_id integer UNIQUE REFERENCES tournaments.tournament_participants(id) ON DELETE CASCADE,
        roster_id integer UNIQUE REFERENCES tournaments.tournament_team_rosters(id) ON DELETE CASCADE,
        member_id integer UNIQUE REFERENCES tournaments.tournament_team_roster_members(id) ON DELETE CASCADE,
        CHECK (num_nonnulls(participant_id, roster_id, member_id) = 1)
      );
      CREATE INDEX history_entries_by_event ON tournaments.history_entries(tournament_id, entry_id);
      CREATE TRIGGER tournament_feed_marked_update AFTER UPDATE ON tournaments.history_events
        FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION tournaments.mark_tournament_feed('own');
      CREATE TRIGGER tournament_feed_marked_write AFTER INSERT OR DELETE ON tournaments.history_events
        FOR EACH ROW EXECUTE FUNCTION tournaments.mark_tournament_feed('own');
      CREATE TRIGGER tournament_feed_marked_update AFTER UPDATE ON tournaments.history_entries
        FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION tournaments.mark_tournament_feed('own');
      CREATE TRIGGER tournament_feed_marked_write AFTER INSERT OR DELETE ON tournaments.history_entries
        FOR EACH ROW EXECUTE FUNCTION tournaments.mark_tournament_feed('own');
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='kt_tournaments') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON tournaments.history_events, tournaments.history_entries TO kt_tournaments;
        END IF;
      END $$;
    `);
    for (const table of ["tournaments", "games"]) {
      await client.query(`ALTER TABLE tournaments.${table}
        DROP CONSTRAINT ${table}_approved_ops_id_check,
        ADD CONSTRAINT ${table}_approved_ops_id_check
        CHECK (approved_ops_id IN ('kt21','approved-ops-2024','approved-ops-2025','approved-ops-2026'))`);
    }
  }
};
