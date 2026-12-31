module.exports = {
  version: 273,
  name: "tbd_at_start",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments.tournaments
        ADD COLUMN tbd_at_start boolean NOT NULL DEFAULT false,
        ADD CONSTRAINT tournament_tbd_at_start_individual
          CHECK (NOT tbd_at_start OR (participant_mode = 'individual' AND faction_deadline IS NULL))
    `);
  }
};
