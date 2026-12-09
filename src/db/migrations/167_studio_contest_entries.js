module.exports = {
  version: 167,
  name: "studio_contest_entries",
  async up(client) {
    await client.query("ALTER TABLE studio.studio_projects ADD COLUMN contest_entry BOOLEAN NOT NULL DEFAULT FALSE");
  }
};
