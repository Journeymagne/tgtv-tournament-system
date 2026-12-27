module.exports = {
  version: 230,
  name: "studio_independent_playtests",
  async up(client) {
    // Keep existing links and withdrawn releases exactly as their owners left them.
    await client.query(`
      ALTER TABLE studio.studio_projects
        DROP CONSTRAINT studio_one_visible_snapshot,
        ADD CONSTRAINT studio_release_state CHECK (published IS NULL OR withdrawn IS NULL),
        ADD CONSTRAINT studio_playtest_state CHECK (
          (playtest IS NULL) = (playtest_id IS NULL)
          AND (playtest IS NULL) = (playtested_at IS NULL)
        );
    `);
  }
};
