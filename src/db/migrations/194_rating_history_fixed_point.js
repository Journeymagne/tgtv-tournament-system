const { recalculateCompletedGameRatings } = require("../../api/rating-replay");
const { acquireRatingWriteLock } = require("../rating-write-lock");

// From this release a result is rated from its own game on, which is right only
// while the stored Elo of the earlier games is what a replay of the whole
// history computes. Until now that replay ran on every tournament result and
// repaired whatever the paths without a replay had left behind: a game
// confirmed after later games, a rating edited by hand. This runs it once more,
// so the first result after the upgrade starts from a settled history.
//
// It changes exactly what the next tournament result would have changed before
// the upgrade, and nothing when the history is already settled.
// scripts/check-rating-history.js lists those changes on a copy of the database.
//
// A rolling deploy applies migrations while instances of the previous release
// still record results, so the replay waits for the lock every result takes.
module.exports = {
  version: 194,
  name: "rating_history_fixed_point",
  async up(client) {
    await acquireRatingWriteLock(client);
    await recalculateCompletedGameRatings(client);
  }
};
