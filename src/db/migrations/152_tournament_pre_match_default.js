module.exports = {
  version: 152,
  name: "tournament_pre_match_default",
  async up(client) {
    await client.query("ALTER TABLE tournaments.tournaments ALTER COLUMN tac_op_choice SET DEFAULT FALSE");
  }
};
