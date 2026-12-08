module.exports = {
  version: 164,
  name: "custom_allowed",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments.tournaments ADD COLUMN IF NOT EXISTS custom_allowed BOOLEAN NOT NULL DEFAULT FALSE;

      CREATE TABLE IF NOT EXISTS tournaments.tournament_studio_teams (
        tournament_id INTEGER NOT NULL REFERENCES tournaments.tournaments(id) ON DELETE CASCADE,
        publication_id UUID NOT NULL,
        archetypes JSONB NOT NULL,
        PRIMARY KEY (tournament_id, publication_id)
      );

      CREATE OR REPLACE VIEW studio.approved_kill_teams AS
        SELECT publication_id AS id, published->'team'->>'name' AS name,
               jsonb_path_query_array(published, '$.selectionCards[*].archetypes[*]') AS archetypes
        FROM studio.studio_projects
        WHERE published IS NOT NULL AND approved_at IS NOT NULL AND deleted_at IS NULL;

      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='kt_tournaments') THEN
          GRANT USAGE ON SCHEMA studio TO kt_tournaments;
          GRANT SELECT ON studio.approved_kill_teams TO kt_tournaments;
          GRANT SELECT, INSERT ON tournaments.tournament_studio_teams TO kt_tournaments;
        END IF;
      END $$;
    `);
  }
};
