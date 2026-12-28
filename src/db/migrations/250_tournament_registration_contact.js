module.exports = {
  version: 250,
  name: "tournament_registration_contact",
  async up(client) {
    await client.query(`ALTER TABLE tournaments.tournament_participants
      ADD COLUMN registration_contact TEXT CHECK (length(registration_contact) BETWEEN 1 AND 80)`);
  }
};
