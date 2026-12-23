// A rating replay after a changed game reads only the games from that game on,
// in replay order. This index holds games in that order, so a new latest result
// finds its one game without reading the history before it.
//
// It covers every game, not only completed ones: the planner estimates how many
// games follow a moment from the statistics of this expression, and it keeps
// none it can use for a partial index. Games that are not completed are few.
//
// Built inside the migration transaction like every other index here. While it
// builds, reads of games continue and writes wait.
module.exports = {
  version: 193,
  name: "games_rating_replay_order",
  async up(client) {
    await client.query(`CREATE INDEX IF NOT EXISTS games_rating_replay_order
      ON tournaments.games ((COALESCE(submitted_at, created_at)), id)`);
  }
};
