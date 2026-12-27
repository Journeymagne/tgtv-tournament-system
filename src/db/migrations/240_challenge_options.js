module.exports = {
  version: 240,
  name: "challenge_options",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments.challenges
        ADD COLUMN venue_mode TEXT NOT NULL DEFAULT 'tts' CHECK (venue_mode IN ('tts', 'irl')),
        ADD COLUMN rating_policy TEXT NOT NULL DEFAULT 'ranked' CHECK (rating_policy IN ('ranked', 'unranked'));

      -- A completed game can outlive its challenge after a player deletes their account.
      ALTER TABLE tournaments.games
        ADD COLUMN challenge_rating_policy TEXT CHECK (challenge_rating_policy IN ('ranked', 'unranked')),
        ADD COLUMN result_change JSONB CHECK (result_change IS NULL OR
          (source_type = 'challenge' AND status = 'completed' AND result IS NOT NULL));
      UPDATE tournaments.challenges c SET venue_mode = g.venue_mode
        FROM tournaments.games g WHERE c.game_id = g.id AND g.venue_mode = 'irl';
    `);
  }
};
