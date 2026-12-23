module.exports = {
  version: 198,
  name: "seasonal_elo",
  async up(client) {
    // A missing override makes the team follow the tournament's ranking rule.
    // Expose only dated, explicit rating changes to replay. The tournaments
    // service cannot read the rest of the account administration log.
    await client.query(`
      ALTER TABLE tournaments.tournaments ADD COLUMN team_rating_policy text
        CHECK (team_rating_policy IN ('ranked', 'unranked'));
      UPDATE tournaments.tournament_team_matches SET team_elo = NULL WHERE team_elo = 'null'::jsonb;
      CREATE VIEW tournaments.rating_adjustments AS
        SELECT a.id, u.id AS user_id, a.created_at, mode, (a.after->'ratings'->>mode)::integer AS rating
        FROM accounts.administrative_audit_events a
        JOIN accounts.users u ON u.id = a.entity_id AND u.created_at <= a.created_at
        CROSS JOIN (VALUES ('tts'), ('irl'), ('combined')) AS tracks(mode)
        WHERE a.entity_type = 'user' AND a.event_type = 'user_updated'
          AND a.after->'ratings'->>mode ~ '^[0-9]{1,4}$'
          AND a.before->'ratings'->>mode IS DISTINCT FROM a.after->'ratings'->>mode;
      DO $$ BEGIN
        IF EXISTS (SELECT FROM pg_roles WHERE rolname='kt_tournaments') THEN
          GRANT SELECT ON tournaments.rating_adjustments TO kt_tournaments;
        END IF;
      END $$;
    `);
    await require("../../api/rating-replay").recalculateCompletedGameRatings(client);
    await require("../../api/team-tournaments").recalculateTeamRatings(client);
  }
};
