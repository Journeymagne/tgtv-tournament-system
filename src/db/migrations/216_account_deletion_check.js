// The accounts service deletes an account but may not read tournament tables.
// The function answers one question for it: what would be left without its
// owner. The player settles that first.
module.exports = {
  version: 216,
  name: "account_deletion_check",
  async up(client) {
    await client.query(`
      CREATE OR REPLACE FUNCTION accounts.account_deletion_obstacle(account_id INTEGER) RETURNS TEXT
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
        SELECT CASE
          WHEN EXISTS (SELECT 1 FROM tournaments.tournament_providers WHERE owner_user_id=account_id) THEN 'organization'
          WHEN EXISTS (SELECT 1 FROM tournaments.tournaments WHERE owner_user_id=account_id AND history_key IS NULL
            AND status NOT IN ('completed','cancelled')) THEN 'organizer'
          WHEN EXISTS (SELECT 1 FROM tournaments.player_teams WHERE leader_user_id=account_id AND archived_at IS NULL) THEN 'leader'
          WHEN EXISTS (SELECT 1 FROM tournaments.tournament_participants p JOIN tournaments.tournaments t ON t.id=p.tournament_id
            WHERE p.user_id=account_id AND p.status NOT IN ('withdrawn','removed','finished','eliminated') AND t.status NOT IN ('completed','cancelled'))
            OR EXISTS (SELECT 1 FROM tournaments.tournament_team_roster_members m JOIN tournaments.tournaments t ON t.id=m.tournament_id
            WHERE m.user_id=account_id AND m.ended_at IS NULL AND t.status NOT IN ('completed','cancelled')) THEN 'tournament'
          WHEN EXISTS (SELECT 1 FROM tournaments.games g JOIN tournaments.game_participants gp ON gp.game_id=g.id
            WHERE gp.user_id=account_id AND g.status IN ('open','pending_confirmation')) THEN 'game'
        END
      $$;
      REVOKE ALL ON FUNCTION accounts.account_deletion_obstacle(INTEGER) FROM PUBLIC;
    `);
  }
};
