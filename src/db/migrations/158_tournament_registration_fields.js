module.exports = {
  version: 158,
  name: "tournament_registration_fields",
  async up(client) {
    await client.query(`ALTER TABLE tournaments.tournaments
      ADD COLUMN registration_fields JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(registration_fields) = 'array');
      ALTER TABLE tournaments.tournament_participants
      ADD COLUMN registration_answers JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(registration_answers) = 'array');
      ALTER TABLE tournaments.tournament_team_rosters
      ADD COLUMN registration_answers JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(registration_answers) = 'array')`);
  }
};
