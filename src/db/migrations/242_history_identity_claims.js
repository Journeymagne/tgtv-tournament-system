module.exports = {
  version: 242,
  name: "history_identity_claims",
  async up(client) {
    await client.query(`
      CREATE TABLE tournaments.history_identity_claims (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id integer NOT NULL REFERENCES accounts.users(id) ON DELETE CASCADE,
        identity_id text NOT NULL, guest_name text NOT NULL, seat_version text NOT NULL,
        note text NOT NULL CHECK (length(note) <= 500),
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
        created_at timestamptz NOT NULL DEFAULT now(),
        reviewed_at timestamptz, reviewed_by integer,
        CHECK ((status='pending') = (reviewed_at IS NULL) AND (reviewed_at IS NULL) = (reviewed_by IS NULL))
      );
      CREATE UNIQUE INDEX history_identity_claims_pending ON tournaments.history_identity_claims(identity_id,user_id)
        WHERE status='pending';
      CREATE INDEX history_identity_claims_user ON tournaments.history_identity_claims(user_id,id DESC);
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='kt_tournaments') THEN
          GRANT SELECT,INSERT,UPDATE ON tournaments.history_identity_claims TO kt_tournaments;
        END IF;
      END $$;
    `);
  }
};
