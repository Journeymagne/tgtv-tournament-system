module.exports = {
  version: 241,
  name: "tournament_faction_settings",
  async up(client) {
    await client.query(`ALTER TABLE tournaments.tournaments
      ADD COLUMN require_match_tiebreakers BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN faction_reveal_mode TEXT NOT NULL DEFAULT 'first_round'
        CHECK (faction_reveal_mode IN ('first_round', 'registration_closed', 'manual')),
      ADD COLUMN factions_revealed BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN faction_deadline TIMESTAMPTZ,
      ADD CONSTRAINT tournament_faction_deadline_individual CHECK (faction_deadline IS NULL OR participant_mode = 'individual')`);
  }
};
