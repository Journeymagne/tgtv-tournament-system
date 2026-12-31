module.exports = {
  version: 271,
  name: "tournament_waitlist",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments.tournaments
        ADD COLUMN waitlist_enabled boolean NOT NULL DEFAULT false,
        ADD CONSTRAINT waitlist_requires_limit CHECK (NOT waitlist_enabled OR registration_limit IS NOT NULL);

      -- A waiting application is not a seat. It must never enter the draw, standings or check-in.
      CREATE TABLE tournaments.tournament_waitlist (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        tournament_id integer NOT NULL REFERENCES tournaments.tournaments(id) ON DELETE CASCADE,
        name_key text NOT NULL,
        user_ids integer[] NOT NULL,
        registration jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (tournament_id, name_key)
      );
      CREATE TRIGGER tournament_feed_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE
        ON tournaments.tournament_waitlist FOR EACH STATEMENT EXECUTE FUNCTION tournaments.advance_tournament_feed();
      CREATE TRIGGER tournament_feed_marked_update AFTER UPDATE ON tournaments.tournament_waitlist
        FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION tournaments.mark_tournament_feed('own');
      CREATE TRIGGER tournament_feed_marked_write AFTER INSERT OR DELETE
        ON tournaments.tournament_waitlist FOR EACH ROW EXECUTE FUNCTION tournaments.mark_tournament_feed('own');
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kt_tournaments') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON tournaments.tournament_waitlist TO kt_tournaments;
          GRANT USAGE, SELECT ON SEQUENCE tournaments.tournament_waitlist_id_seq TO kt_tournaments;
        END IF;
      END $$;
    `);
  }
};
