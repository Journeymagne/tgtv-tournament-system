module.exports = {
  version: 243,
  name: "feedback_screenshots",
  async up(client) {
    await client.query(`
      CREATE TABLE accounts.feedback_screenshots (
        feedback_id INTEGER NOT NULL REFERENCES accounts.feedback(id) ON DELETE CASCADE,
        position SMALLINT NOT NULL CHECK (position BETWEEN 1 AND 3),
        image BYTEA NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 245760),
        PRIMARY KEY (feedback_id, position)
      );
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='kt_accounts') THEN
          GRANT SELECT, INSERT ON accounts.feedback_screenshots TO kt_accounts;
        END IF;
      END $$;
    `);
  }
};
