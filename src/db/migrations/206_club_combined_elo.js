module.exports = {
  version: 206,
  name: "club_combined_elo",
  async up(client) {
    await client.query("ALTER TABLE tournaments.player_teams ADD COLUMN rating_combined integer NOT NULL DEFAULT 1000");
    await require("../../api/team-tournaments").recalculateTeamRatings(client);
  }
};
