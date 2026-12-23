module.exports = {
  version: 199,
  name: "history_directory",
  async up(client) {
    await client.query(`
      CREATE TABLE tournaments.history_pending (
        history_key text PRIMARY KEY, payload jsonb NOT NULL
      );
      CREATE TABLE tournaments.history_changes (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        actor_id integer NOT NULL, action text NOT NULL, label text NOT NULL,
        details jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
      );
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='kt_tournaments') THEN
          GRANT SELECT,INSERT,UPDATE,DELETE ON tournaments.history_pending TO kt_tournaments;
          GRANT SELECT,INSERT ON tournaments.history_changes TO kt_tournaments;
          GRANT SELECT ON tournaments.history_before,tournaments.history_team_before TO kt_tournaments;
        END IF;
      END $$;
    `);
  }
};
