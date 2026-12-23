// "Games of this player" is asked on every account load, profile and challenge
// check, and without an index it reads the whole games table. A GIN index on
// player_ids answers `player_ids @> ARRAY[id]`; it cannot answer
// `id = ANY(player_ids)`, so the repositories use the containment form.
//
// The index is built inside the migration transaction like every other index
// here. While it builds, reads of games continue and writes wait.
module.exports = {
  version: 191,
  name: "games_player_ids_gin",
  async up(client) {
    await client.query("CREATE INDEX IF NOT EXISTS games_player_ids_gin ON tournaments.games USING gin (player_ids)");
  }
};
