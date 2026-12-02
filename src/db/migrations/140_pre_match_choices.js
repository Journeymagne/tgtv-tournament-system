module.exports = {
  version: 140,
  name: "pre_match_choices",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments.tournaments ADD COLUMN tac_op_choice BOOLEAN NOT NULL DEFAULT TRUE;
      CREATE TABLE tournaments.game_pre_match (
        game_id INTEGER PRIMARY KEY REFERENCES tournaments.games(id) ON DELETE CASCADE,
        choices JSONB NOT NULL CHECK (jsonb_typeof(choices) = 'object'),
        revealed BOOLEAN NOT NULL DEFAULT FALSE
      );
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kt_tournaments') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON tournaments.game_pre_match TO kt_tournaments;
        END IF;
      END $$;
    `);
  }
};
