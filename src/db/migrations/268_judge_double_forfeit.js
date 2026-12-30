module.exports = {
  version: 268,
  name: "judge_double_forfeit",
  async up(client) {
    // Returning a removed player reopens an automatic forfeit, never a judge's ruling.
    await client.query(`
      ALTER TABLE tournaments.tournament_matches DROP CONSTRAINT tournament_matches_status_check,
        ADD CONSTRAINT tournament_matches_status_check CHECK (
          status IN ('not_ready','active','pending_confirmation','completed') OR
          (status IN ('double_forfeit','judge_double_forfeit') AND NOT is_bye
            AND game_id IS NULL AND winner_participant_id IS NULL
            AND participant_a_id IS NOT NULL AND participant_b_id IS NOT NULL AND completed_at IS NOT NULL
            AND match_points IS NOT DISTINCT FROM jsonb_build_object(participant_a_id::text,0,participant_b_id::text,0))
        )`);
  }
};
