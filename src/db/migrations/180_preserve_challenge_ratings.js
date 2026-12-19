module.exports = {
  version: 180,
  name: "preserve_challenge_ratings",
  async up(client) {
    // Keeping the completed game in chronological order prevents its Elo delta
    // from becoming part of the other player's opening rating during replay.
    await client.query(`
      CREATE OR REPLACE FUNCTION tournaments.remove_account_games() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
      BEGIN
        DELETE FROM tournaments.games g
        WHERE g.source_type='challenge' AND OLD.id=ANY(g.player_ids)
          AND (g.status <> 'completed' OR g.result IS NULL OR NOT EXISTS (
            SELECT 1 FROM accounts.users u WHERE u.id=ANY(g.player_ids) AND u.id<>OLD.id
          ));

        -- The FK clears user_id. Keep only the numeric result key for scores
        -- and rating tracks, with no display name from the deleted account.
        UPDATE tournaments.game_participants gp SET display_name_snapshot='Deleted player'
        FROM tournaments.games g
        WHERE gp.game_id=g.id AND gp.user_id=OLD.id AND g.source_type='challenge';
        RETURN OLD;
      END $$;
      REVOKE ALL ON FUNCTION tournaments.remove_account_games() FROM PUBLIC;
    `);
  }
};
