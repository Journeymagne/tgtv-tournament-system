// A revision per tournament for live pages.
//
// The platform-wide revision of migration 030 moves on every commit anywhere,
// so each open tournament page downloaded its whole tournament again whenever
// anybody did anything. Each transaction that changes something a tournament
// page shows now leaves one row here for that tournament, and a page asks for
// the revision of its own tournament only. The platform-wide revision and its
// triggers stay for clients that do not send a tournament id.
//
// Why a log and not a counter per tournament: a counter row stays locked until
// commit, so two people saving results in one tournament would wait for each
// other and a rating replay that touches several tournaments could deadlock.
// Rows of different transactions never collide.

// Tables that carry tournament_id themselves.
const OWN = [
  "achievements", "calendar_events", "league_person_bindings", "league_place_recipients", "league_tournaments",
  "player_team_audit_events", "tournament_audit_events", "tournament_judges", "tournament_matches",
  "tournament_participants", "tournament_rounds", "tournament_studio_teams", "tournament_swaps",
  "tournament_table_images", "tournament_tables", "tournament_team_match_games", "tournament_team_matches",
  "tournament_team_roster_members", "tournament_team_rosters"
];

// Tables whose tournament is found through another row. `columns` limits the
// UPDATE trigger to what a tournament page shows: without it every rating
// replay of teams would report all team tournaments as changed. `writes: false`
// leaves out INSERT and DELETE where a new or removed row cannot belong to a
// tournament by itself (its link rows report the change).
const DERIVED = [
  { table: "tournaments.tournaments", kind: "tournament" },
  { table: "tournaments.games", kind: "game" },
  { table: "tournaments.game_participants", kind: "game_child" },
  { table: "tournaments.game_pre_match", kind: "game_child" },
  { table: "tournaments.player_teams", kind: "team", columns: ["slug", "name", "logo_data"], writes: false },
  { table: "tournaments.player_team_memberships", kind: "team_child" },
  { table: "tournaments.leagues", kind: "league", writes: false },
  { table: "tournaments.tournament_providers", kind: "provider", writes: false },
  { table: "tournaments.tournament_provider_memberships", kind: "provider_child" },
  { table: "accounts.users", kind: "user", writes: false,
    columns: ["name", "avatar_data", "avatar_version", "register_nickname", "telegram_contact", "rating",
      "rating_tts", "rating_irl", "rating_combined", "is_admin"] }
];

module.exports = {
  version: 192,
  name: "tournament_feed_changes",
  async up(client) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS tournaments.tournament_feed_changes (
        tournament_id INTEGER NOT NULL,
        txid BIGINT NOT NULL DEFAULT txid_current(),
        -- The start of the transaction: keeps the key unique after a restore
        -- into a cluster whose transaction counter began again.
        changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tournament_id, txid, changed_at)
      );
      CREATE INDEX IF NOT EXISTS idx_tournament_team_roster_members_user
        ON tournaments.tournament_team_roster_members(user_id) WHERE user_id IS NOT NULL;

      CREATE OR REPLACE FUNCTION tournaments.mark_tournament_feed() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tournaments, accounts, pg_temp AS $$
      DECLARE
        kind text := TG_ARGV[0];
        r record;
        ids integer[] := '{}';
      BEGIN
        FOR pass IN 1..2 LOOP
          IF pass = 1 THEN
            CONTINUE WHEN TG_OP = 'INSERT';
            r := OLD;
          ELSE
            CONTINUE WHEN TG_OP = 'DELETE';
            r := NEW;
          END IF;
          IF kind = 'own' THEN
            ids := ids || r.tournament_id;
          ELSIF kind = 'tournament' THEN
            ids := ids || r.id;
          ELSIF kind = 'game' THEN
            IF r.source_type = 'tournament_match' THEN
              ids := ids || ARRAY(SELECT tournament_id FROM tournament_matches WHERE id = r.source_id);
            ELSIF r.source_type = 'team_match_game' THEN
              ids := ids || ARRAY(SELECT tournament_id FROM tournament_team_matches WHERE id = r.source_id);
            END IF;
          ELSIF kind = 'game_child' THEN
            ids := ids || ARRAY(
              SELECT m.tournament_id FROM games g JOIN tournament_matches m ON m.id = g.source_id
              WHERE g.id = r.game_id AND g.source_type = 'tournament_match'
              UNION ALL
              SELECT m.tournament_id FROM games g JOIN tournament_team_matches m ON m.id = g.source_id
              WHERE g.id = r.game_id AND g.source_type = 'team_match_game');
          ELSIF kind = 'team' THEN
            ids := ids || ARRAY(SELECT tournament_id FROM tournament_team_rosters WHERE team_id = r.id);
          ELSIF kind = 'team_child' THEN
            ids := ids || ARRAY(SELECT tournament_id FROM tournament_team_rosters WHERE team_id = r.team_id);
          ELSIF kind = 'league' THEN
            ids := ids || ARRAY(SELECT tournament_id FROM league_tournaments WHERE league_id = r.id);
          ELSIF kind = 'provider' THEN
            ids := ids || ARRAY(SELECT id FROM tournaments WHERE provider_id = r.id);
          ELSIF kind = 'provider_child' THEN
            ids := ids || ARRAY(SELECT id FROM tournaments WHERE provider_id = r.provider_id);
          ELSIF kind = 'user' THEN
            ids := ids || ARRAY(
              SELECT tournament_id FROM tournament_participants WHERE user_id = r.id
              UNION ALL SELECT tournament_id FROM tournament_team_roster_members WHERE user_id = r.id
              UNION ALL SELECT tournament_id FROM tournament_team_rosters WHERE captain_user_id = r.id
              UNION ALL SELECT tournament_id FROM tournament_judges WHERE user_id = r.id
              UNION ALL SELECT id FROM tournaments WHERE owner_user_id = r.id);
          END IF;
        END LOOP;
        INSERT INTO tournament_feed_changes (tournament_id)
          SELECT DISTINCT id FROM unnest(ids) AS id WHERE id IS NOT NULL
          ON CONFLICT DO NOTHING;
        RETURN NULL;
      END $$;
      REVOKE ALL ON FUNCTION tournaments.mark_tournament_feed() FROM PUBLIC;

      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kt_tournaments') THEN
          GRANT SELECT ON tournaments.tournament_feed_changes TO kt_tournaments;
        END IF;
      END $$;
    `);
    const targets = [...OWN.map((name) => ({ table: `tournaments.${name}`, kind: "own" })), ...DERIVED];
    for (const { table, kind, columns, writes = true } of targets) {
      // An UPDATE that leaves the row as it was is not a change of the page.
      await client.query(`
        DROP TRIGGER IF EXISTS tournament_feed_marked_update ON ${table};
        DROP TRIGGER IF EXISTS tournament_feed_marked_write ON ${table};
        CREATE TRIGGER tournament_feed_marked_update AFTER UPDATE${columns ? ` OF ${columns.join(", ")}` : ""} ON ${table}
          FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION tournaments.mark_tournament_feed('${kind}')`);
      if (writes) {
        await client.query(`CREATE TRIGGER tournament_feed_marked_write AFTER INSERT OR DELETE ON ${table}
          FOR EACH ROW EXECUTE FUNCTION tournaments.mark_tournament_feed('${kind}')`);
      }
    }
  }
};
