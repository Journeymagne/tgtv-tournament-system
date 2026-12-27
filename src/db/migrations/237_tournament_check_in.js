module.exports = {
  version: 237,
  name: "tournament_check_in",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments ADD COLUMN check_in_enabled BOOLEAN;
      ALTER TABLE tournament_participants ADD COLUMN checked_in BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE tournament_team_roster_members ADD COLUMN checked_in BOOLEAN NOT NULL DEFAULT FALSE;
    `);
  }
};
