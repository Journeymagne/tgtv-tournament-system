// Approved Ops 2026 went live in Companion 1.9.0 on December 3, 2026.
// Recalculate saved Elo using the corrected boundary, without changing dates,
// scores, decks or tournament metadata.
module.exports = {
  version: 203,
  name: "ao_2026_companion_season_start",
  async up(client) {
    await require("../../api/rating-replay").recalculateCompletedGameRatings(client);
  }
};