module.exports = {
  version: 224,
  name: "game_log_rating",
  async up(client) {
    // Use the same per-player entries as the season replay, including zero
    // deltas. Keep the underlying Elo records inside the tournament service.
    await client.query(`
      CREATE VIEW tournaments.game_log_with_rating AS
        SELECT log.*, EXISTS (
          SELECT 1 FROM (VALUES (g.elo -> log.own_key::text),
                                (g.elo -> 'combined' -> log.own_key::text)) track(entry)
          WHERE entry ? 'after' AND NOT COALESCE((entry->>'fixed')::boolean, false)
        ) AS ranked
        FROM tournaments.game_log_games log
        LEFT JOIN tournaments.games g ON g.id = log.game_id
    `);
  }
};
