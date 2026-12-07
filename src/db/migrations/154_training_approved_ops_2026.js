const questions = require('../../training-data/approved-ops-2026.json');
const archived = require('../../training-data/approved-ops-2025-tac-archive.json');
const catalog = require('../repositories/training-catalog');
const training = require('../repositories/training');
const { content } = require('../../domain/training-moderation');
const { isDeepStrictEqual } = require('node:util');

module.exports = {
  version: 154,
  name: 'training_approved_ops_2026',
  async up(client) {
    // The catalogue lock precedes profile locks in every training operation.
    await client.query('SELECT id FROM knowthykt.training_bank_state WHERE id=TRUE FOR UPDATE');
    await client.query(`
      ALTER TABLE knowthykt.training_bank_state ADD COLUMN IF NOT EXISTS approved_ops_2026_at TIMESTAMPTZ;
      UPDATE knowthykt.training_bank_state
        SET approved_ops_2026_at=COALESCE(approved_ops_2026_at,date_trunc('milliseconds',clock_timestamp())) WHERE id=TRUE;
      ALTER TABLE knowthykt.training_profiles ADD COLUMN IF NOT EXISTS curriculum TEXT NOT NULL DEFAULT 'legacy'
        CHECK(curriculum IN ('legacy','approved-ops-2026'));
      ALTER TABLE knowthykt.training_sessions DROP CONSTRAINT IF EXISTS training_sessions_team_check;
      ALTER TABLE knowthykt.training_sessions ADD CONSTRAINT training_sessions_team_check
        CHECK(team IN ('core','hand-of-the-archon','approved-ops-2026'));
      CREATE OR REPLACE VIEW knowthykt.public_course_cohorts AS
        SELECT user_id,curriculum FROM knowthykt.training_profiles;
      CREATE OR REPLACE VIEW knowthykt.public_curriculum AS
        SELECT approved_ops_2026_at FROM knowthykt.training_bank_state;
      DO $$ BEGIN
        IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kt_tournaments') THEN
          GRANT SELECT ON knowthykt.public_curriculum,knowthykt.public_course_cohorts TO kt_tournaments;
        END IF;
        IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kt_knowthykt') THEN
          GRANT SELECT ON knowthykt.public_curriculum,knowthykt.public_course_cohorts TO kt_knowthykt;
        END IF;
      END $$;
    `);
    const before = await catalog.load(client);
    for (const expected of archived) {
      const question = before.byId.get(expected.id);
      if (!question || ![expected.reviewedContent, expected.seedContent].some(value =>
        isDeepStrictEqual(content(question, question.id), value))) {
        throw new Error('Approved Ops 2026: reviewed legacy question changed: ' + expected.id);
      }
    }
    // Record already qualified titles before retiring the old requirements.
    await training.syncAllJourneys(client, before);
    let changed = false;
    for (const expected of archived) {
      const question = before.byId.get(expected.id);
      if (question.status !== 'active') continue;
      const status = expected.status === 'review' ? 'review' : 'deleted';
      await client.query(`UPDATE knowthykt.training_questions
        SET status=$2,revision=revision+1,updated_at=NOW() WHERE id=$1`, [question.id, status]);
      await catalog.event(client, question.id, { id: null }, status === 'review' ? 'report' : 'delete',
        'Approved Ops 2026: архив Tac Ops 2025; прежние ответы, XP и звания сохранены.',
        { before: question, after: { ...question, status, revision: question.revision + 1 } });
      changed = true;
    }
    for (const question of questions) {
      const current = before.byId.get(question.id);
      if (current && !isDeepStrictEqual(content(current, current.id), content(question, question.id))) {
        throw new Error('Approved Ops 2026: new question ID is already in use: ' + question.id);
      }
      const result = await client.query(`INSERT INTO knowthykt.training_questions(id,content)
        VALUES($1,$2) ON CONFLICT(id) DO NOTHING`, [question.id, JSON.stringify(question)]);
      changed ||= result.rowCount > 0;
    }
    if (changed) await catalog.changed(client);
    await training.syncAllJourneys(client, await catalog.load(client));
  }
};
