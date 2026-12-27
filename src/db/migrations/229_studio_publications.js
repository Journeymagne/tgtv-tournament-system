module.exports = {
  version: 229,
  name: "studio_publications",
  async up(client) {
    // Keep published NULL for every private state. All public readers, including
    // the tournament view, already use that boundary. Keep the UUID for replies.
    await client.query(`
      ALTER TABLE studio.studio_projects
        ADD COLUMN withdrawn JSONB,
        ADD COLUMN playtest_id UUID UNIQUE,
        ADD COLUMN playtest JSONB,
        ADD COLUMN playtested_at TIMESTAMPTZ,
        ADD CONSTRAINT studio_one_visible_snapshot CHECK (
          (published IS NULL OR (withdrawn IS NULL AND playtest IS NULL))
          AND (playtest IS NULL) = (playtest_id IS NULL)
          AND (playtest IS NULL) = (playtested_at IS NULL)
        );
      CREATE OR REPLACE FUNCTION studio.measure_project_storage() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        NEW.storage_bytes := octet_length(NEW.project::text)
          + COALESCE(octet_length(COALESCE(NEW.published,NEW.withdrawn)::text),0)
          + COALESCE(octet_length(NEW.playtest::text),0);
        RETURN NEW;
      END $$;
      CREATE OR REPLACE TRIGGER measure_project_storage
        BEFORE INSERT OR UPDATE OF project,published,withdrawn,playtest ON studio.studio_projects
        FOR EACH ROW EXECUTE FUNCTION studio.measure_project_storage();
    `);
  }
};
