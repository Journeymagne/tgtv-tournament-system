module.exports = {
  version: 173,
  name: "tournament_swaps",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments.game_participants ADD COLUMN frozen_factions TEXT[];
      CREATE TABLE tournaments.tournament_swaps (
        id SERIAL PRIMARY KEY,
        tournament_id INTEGER NOT NULL REFERENCES tournaments.tournaments(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES accounts.users(id) ON DELETE CASCADE,
        participant_id INTEGER REFERENCES tournaments.tournament_participants(id) ON DELETE CASCADE,
        member_id INTEGER REFERENCES tournaments.tournament_team_roster_members(id) ON DELETE CASCADE,
        effective_round INTEGER NOT NULL CHECK (effective_round > 0),
        previous_factions TEXT[] NOT NULL,
        next_factions TEXT[] NOT NULL,
        request_version TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        superseded_at TIMESTAMPTZ,
        CHECK (num_nonnulls(participant_id, member_id) = 1),
        CHECK (cardinality(previous_factions) BETWEEN 1 AND 3
          AND cardinality(next_factions) = cardinality(previous_factions)),
        UNIQUE (tournament_id, user_id, request_version)
      );
      CREATE INDEX tournament_swaps_by_round ON tournaments.tournament_swaps(tournament_id, effective_round, id)
        WHERE superseded_at IS NULL;
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kt_tournaments') THEN
          GRANT SELECT, INSERT, UPDATE ON tournaments.tournament_swaps TO kt_tournaments;
          GRANT USAGE, SELECT ON SEQUENCE tournaments.tournament_swaps_id_seq TO kt_tournaments;
        END IF;
      END $$`);
  }
};
