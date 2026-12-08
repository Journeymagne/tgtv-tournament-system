module.exports = {
  version: 165,
  name: "tournament_result_confirmation",
  async up(client) {
    await client.query(`ALTER TABLE tournaments.tournaments
      ADD COLUMN require_result_confirmation BOOLEAN NOT NULL DEFAULT FALSE`);
  }
};
