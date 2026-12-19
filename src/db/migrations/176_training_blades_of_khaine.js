const questions = require('../../training-data/blades-of-khaine.json');
const catalog = require('../repositories/training-catalog');

module.exports = {
  version: 176,
  name: 'training_blades_of_khaine',
  async up(client) {
    await client.query('SELECT id FROM knowthykt.training_bank_state WHERE id=TRUE FOR UPDATE');
    await client.query(`
      ALTER TABLE knowthykt.training_sessions DROP CONSTRAINT IF EXISTS training_sessions_team_check;
      ALTER TABLE knowthykt.training_sessions ADD CONSTRAINT training_sessions_team_check
        CHECK(team IN ('core','hand-of-the-archon','approved-ops-2026','blades-of-khaine'));
    `);
    const { rowCount } = await client.query(`INSERT INTO knowthykt.training_questions(id,content)
      SELECT value->>'id',value FROM jsonb_array_elements($1::jsonb)
      ON CONFLICT(id) DO NOTHING`, [JSON.stringify(questions)]);
    if (rowCount) await catalog.changed(client);
  }
};
