module.exports = {
  version: 172,
  name: "tournament_swap_settings",
  async up(client) {
    await client.query(`ALTER TABLE tournaments.tournaments
      ADD COLUMN swap_limit SMALLINT NOT NULL DEFAULT 0 CHECK (swap_limit BETWEEN 0 AND 5),
      ADD COLUMN swap_required_losses SMALLINT NOT NULL DEFAULT 1 CHECK (swap_required_losses BETWEEN 0 AND 2)`);
  }
};
