module.exports = {
  version: 267,
  name: "tournament_league_options",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments.tournaments
        ADD COLUMN registration_deadline timestamptz,
        ADD COLUMN lock_factions boolean NOT NULL DEFAULT false,
        ADD COLUMN proxy_match boolean NOT NULL DEFAULT false,
        ADD COLUMN fifth_turn boolean NOT NULL DEFAULT false;
      CREATE INDEX tournament_due_registration ON tournaments.tournaments (registration_deadline)
        WHERE status = 'registration_open' AND registration_deadline IS NOT NULL;
      ALTER TABLE tournaments.tournament_participants
        DROP CONSTRAINT tournament_participants_source_check,
        ADD CONSTRAINT tournament_participants_source_check CHECK (
          source IN ('self_join','admin_manual','admin_bulk','round_proxy')
          AND (source <> 'round_proxy' OR (is_proxy AND status='withdrawn'))
        );
    `);
  }
};
