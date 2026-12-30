module.exports = {
  version: 263,
  name: "tournament_classified_only",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments.tournaments
        ADD COLUMN classified_only BOOLEAN NOT NULL DEFAULT FALSE,
        ADD CONSTRAINT tournament_classified_official_only CHECK (NOT (classified_only AND custom_allowed));
    `);
  }
};
