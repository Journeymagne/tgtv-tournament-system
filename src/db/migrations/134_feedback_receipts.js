module.exports = {
  version: 134,
  name: "feedback_receipts",
  async up(client) {
    // Keep the receipt after a ticket is deleted so a late retry cannot recreate it.
    await client.query(`
      CREATE TABLE accounts.feedback_receipts (
        user_id INTEGER NOT NULL REFERENCES accounts.users(id) ON DELETE CASCADE,
        request_id UUID NOT NULL,
        feedback_id INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (user_id, request_id)
      );
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='kt_accounts') THEN
          GRANT SELECT, INSERT ON accounts.feedback_receipts TO kt_accounts;
        END IF;
      END $$;
    `);
  }
};
