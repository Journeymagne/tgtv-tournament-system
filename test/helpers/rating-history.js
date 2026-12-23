const assert = require("node:assert/strict");

// Results are rated from the changed game on, not from the start of history.
// That is right only while the stored Elo is what a replay of the whole history
// computes. This check replays everything and expects nothing to move: player
// Elo, the Elo stored on games, team Elo and the Elo stored on team matches.
async function ratingState(client) {
  const read = async (sql) => (await client.query(sql)).rows;
  return {
    games: await read("SELECT id, elo FROM games ORDER BY id"),
    users: await read("SELECT id, rating_tts, rating_irl, rating_combined FROM users ORDER BY id"),
    teamMatches: await read("SELECT id, team_elo FROM tournament_team_matches ORDER BY id"),
    teams: await read("SELECT id, rating_tts, rating_irl FROM player_teams ORDER BY id")
  };
}

async function assertRatingHistorySettled(client, label = "rating history") {
  const stored = await ratingState(client);
  await require("../../src/api/rating-replay").recalculateCompletedGameRatings(client);
  await require("../../src/api/team-tournaments").recalculateTeamRatings(client);
  const replayed = await ratingState(client);
  assert.deepEqual(stored, replayed, `${label}: a replay of the whole history changes stored ratings`);
}

module.exports = { ratingState, assertRatingHistorySettled };
