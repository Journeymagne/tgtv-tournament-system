module.exports = {
  version: 179,
  name: "clear_stale_roster_captains",
  async up(client) {
    await client.query(`
      UPDATE tournaments.tournament_team_rosters r
      SET captain_user_id = NULL, updated_at = NOW()
      FROM tournaments.tournaments t
      WHERE r.tournament_id = t.id
        AND t.status IN ('draft','registration_open','registration_closed','in_progress')
        AND r.captain_user_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM tournaments.tournament_team_roster_members rm
          JOIN tournaments.player_team_memberships tm ON tm.team_id = r.team_id AND tm.user_id = rm.user_id
          WHERE rm.roster_id = r.id AND rm.user_id = r.captain_user_id
            AND rm.ended_at IS NULL AND tm.ended_at IS NULL
        )
    `);
  }
};
