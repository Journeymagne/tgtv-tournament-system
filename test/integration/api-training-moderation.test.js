const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
require('../helpers/db');
const { migrate } = require('../../src/db/migrate');
const { createRouter } = require('../../src/http/router');
const { loadUserFromRequest } = require('../../src/api/auth');
const bank = require('../../src/domain/training');
let pool, server, origin;

test.before(async () => {
  pool = new Pool(require('../helpers/schema').poolOptions);
  await migrate(pool);
  const withClient = async fn => { const client = await pool.connect(); try { return await fn(client); } finally { client.release(); } };
  const withTransaction = fn => withClient(async client => {
    await client.query('BEGIN');
    try { const result = await fn(client); await client.query('COMMIT'); return result; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
  });
  server = http.createServer(createRouter(require('../../src/api/training').routes, { withClient, withTransaction, loadUser: loadUserFromRequest }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
test.beforeEach(async () => {
  await pool.query('TRUNCATE users RESTART IDENTITY CASCADE');
  await pool.query(`UPDATE knowthykt.training_questions q SET content=seed.value,status='active',version=1,revision=1
    FROM jsonb_array_elements($1::jsonb) seed WHERE q.id=seed.value->>'id'`, [JSON.stringify([...bank.questions, ...bank.courseQuestions])]);
  await pool.query('UPDATE knowthykt.training_bank_state SET revision=revision+1');
});
test.after(async () => {
  await pool.query(`UPDATE knowthykt.training_questions q SET content=seed.value,version=1,revision=1,
    status=CASE WHEN q.id IN ('kt-083','kt-086') THEN 'review' ELSE 'active' END
    FROM jsonb_array_elements($1::jsonb) seed WHERE q.id=seed.value->>'id'`, [JSON.stringify([...bank.questions, ...bank.courseQuestions])]);
  await new Promise(resolve => server.close(resolve));
  await pool.end();
});
async function request(path, actor, body, extraHeaders = {}) {
  const response = await fetch(origin + '/api/training/' + path, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json',
      ...(actor ? { Cookie: actor.cookie, 'X-Training-Account': String(actor.id), 'X-CSRF-Token': actor.csrf || '' } : {}), ...extraHeaders },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  return { status: response.status, ...await response.json() };
}
async function actor(admin = false, currentCurriculum = false, initialize = true) {
  const name = randomUUID(), token = randomUUID();
  const { rows: [user] } = await pool.query(`INSERT INTO users(name,name_key,password_hash,rating,is_admin,created_at)
    SELECT $1,$1,$2,1000,$3,approved_ops_2026_at + CASE WHEN $4::boolean THEN INTERVAL '1 second' ELSE INTERVAL '-1 day' END
    FROM knowthykt.training_bank_state WHERE id=TRUE RETURNING id`, [name, 'test:hash', admin, currentCurriculum]);
  await pool.query("INSERT INTO sessions(token,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')", [token, user.id]);
  const value = { id: user.id, cookie: 'sid=' + token };
  if (initialize) value.csrf = (await request('progress', value)).csrfToken;
  return value;
}
const report = q => ({ requestId: randomUUID(), questionVersion: q.version, questionRevision: q.revision, comment: 'Rule needs review' });

test('AO2026 registration cohorts include dormant accounts and share one answer across courses', async () => {
  const dormant = await actor(false, false, false), fresh = await actor(false, true);
  assert.equal((await pool.query('SELECT COUNT(*) FROM knowthykt.training_profiles WHERE user_id=$1', [dormant.id])).rows[0].count, '0');
  const oldResponse = await request('progress', dormant), newResponse = await request('progress', fresh);
  dormant.csrf = oldResponse.csrfToken;
  assert.equal(oldResponse.state.curriculum, 'legacy');
  assert.equal(newResponse.state.curriculum, 'approved-ops-2026');
  assert.equal(newResponse.state.journey.total, oldResponse.state.journey.total + 23);
  const q = (await request('questions')).questions.find(q => q.id === 'ao26-001');
  const start = (user, state, team) => request('sessions', user, { sessionId: randomUUID(),
    team, mode: 'mixed', questionId: q.id, revision: state.revision, replaceSessionId: null });
  assert.equal((await start(dormant, oldResponse.state, 'core')).status, 409);
  const optional = await start(dormant, oldResponse.state, 'approved-ops-2026');
  assert.equal(optional.status, 200);
  const optionalAnswer = await request(`sessions/${optional.state.active.id}/answers`, dormant,
    { questionId: q.id, questionVersion: q.version, selected: q.answer, revision: optional.state.revision });
  assert.equal(optionalAnswer.status, 200);
  assert.equal(optionalAnswer.state.journey.courseXp, oldResponse.state.journey.courseXp);
  assert.equal(optionalAnswer.state.journey.xp, q.difficulty * 10);
  assert.equal(optionalAnswer.state.teamAchievements.find(c => c.id === 'approved-ops-2026').solved, 1);
  const core = await start(fresh, newResponse.state, 'core');
  assert.equal(core.status, 200);
  const coreAnswer = await request(`sessions/${core.state.active.id}/answers`, fresh,
    { questionId: q.id, questionVersion: q.version, selected: q.answer, revision: core.state.revision });
  assert.equal(coreAnswer.status, 200);
  assert.equal(coreAnswer.state.journey.courseXp, q.difficulty * 10);
  assert.equal(coreAnswer.state.journey.xp, q.difficulty * 10);
  assert.equal(coreAnswer.state.teamAchievements.find(c => c.id === 'approved-ops-2026').solved, 1);
  const stats = Object.fromEntries(bank.courseQuestions.map(q => [q.id, { attempts: 1, correct: 1, xp: q.difficulty * 10, lastCorrect: true }]));
  await pool.query('UPDATE knowthykt.training_profiles SET stats=$2 WHERE user_id=$1', [fresh.id, JSON.stringify(stats)]);
  const earned = (await request('progress', fresh)).state.teamAchievements.find(c => c.id === 'approved-ops-2026');
  assert.equal(earned.total, 23);
  assert.equal(earned.solved, 23);
  assert.equal(earned.earned, true);
  assert.ok(earned.earnedAt);
  const publicJourney = await require('../../src/db/repositories/training').publicJourney(pool, dormant.id);
  assert.equal(publicJourney.total, oldResponse.state.journey.total);
});

test('AO2026 migration retains XP, checked snapshots and activation on retries while retiring old requirements', async () => {
  const user = await actor(), catalogue = require('../../src/db/repositories/training-catalog');
  const before = await catalogue.load(pool), q = before.byId.get('kt-074');
  const stats = { [q.id]: { attempts: 2, correct: 2, lastCorrect: true, xp: q.difficulty * 20 } };
  const checked = { ...bank.sessionItem(q), selected: q.answer, correct: true, answeredAt: new Date().toISOString() };
  const sessionId = randomUUID();
  await pool.query(`UPDATE knowthykt.training_profiles SET stats=$2,rank_tier=6,completed_count=5 WHERE user_id=$1`, [user.id, JSON.stringify(stats)]);
  await pool.query(`INSERT INTO knowthykt.training_sessions(id,user_id,bank_version,mode,cursor,items,team)
    VALUES($1,$2,$3,'mixed',1,$4,'core')`, [sessionId,user.id,bank.BANK_VERSION,
      JSON.stringify([checked,bank.sessionItem(before.byId.get('kt-075'))])]);
  const migration = require('../../src/db/migrations/154_training_approved_ops_2026');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await migration.up(client);
    const first = await catalogue.load(client);
    await migration.up(client);
    const second = await catalogue.load(client);
    assert.equal(second.revision, first.revision);
    assert.equal(second.approvedOps2026At.toISOString(), before.approvedOps2026At.toISOString());
    assert.equal(second.byId.get('kt-074').status, 'deleted');
    assert.equal(second.byId.get('kt-192').status, 'review');
    assert.equal(second.byId.get('kt-287').status, 'review');
    assert.equal(second.active.filter(q => q.course === 'approved-ops-2026').length, 23);
    // Replaying 154 reinstates its historical session constraint. Restore the
    // current course list before other tests use this database.
    await require('../../src/db/migrations/176_training_blades_of_khaine').up(client);
    assert.equal((await catalogue.load(client)).revision, second.revision);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
  const state = (await request('progress', user)).state;
  assert.deepEqual(state.stats, stats);
  assert.equal(state.journey.rank.tier, 6);
  assert.equal(state.completedCount, 5);
  assert.deepEqual(state.active.items[0], checked);
  assert.notEqual(state.active.items[1].questionId, 'kt-075');
  assert.ok(state.active.items.slice(1).every(item => item.skipped || !item.question.course));
});

test('moderation edits preserve AO2026 course membership and shared credit', async () => {
  const admin = await actor(true), q = (await request('questions')).questions.find(q => q.id === 'ao26-002');
  const result = await request(`moderation/${q.id}`, admin, decision(q, 'restore', { question: q.question + ' Revised.' }));
  assert.equal(result.status, 200);
  const updated = (await request('questions')).questions.find(value => value.id === q.id);
  assert.equal(updated.course, 'approved-ops-2026');
  assert.equal(updated.version, q.version + 1);
});

test('AO2026 migration rejects grading-only changes in both reviewed legacy IDs and new-ID collisions', async () => {
  const migration = require('../../src/db/migrations/154_training_approved_ops_2026');
  const archive = require('../../src/training-data/approved-ops-2025-tac-archive');
  for (const id of ['kt-074', 'ao26-001']) {
    const { rows: [row] } = await pool.query('SELECT content FROM knowthykt.training_questions WHERE id=$1', [id]);
    const expected = archive.find(q => q.id === id);
    const allowed = expected ? [expected.reviewedContent.answer, expected.seedContent.answer] : [row.content.answer];
    const wrong = [0,1,2,3].find(answer => !allowed.includes(answer));
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("UPDATE knowthykt.training_questions SET content=jsonb_set(content,'{answer}',$2::jsonb) WHERE id=$1", [id, JSON.stringify(wrong)]);
      await assert.rejects(migration.up(client), id.startsWith('ao26-') ? /new question ID is already in use/ : /reviewed legacy question changed/);
    } finally { await client.query('ROLLBACK'); client.release(); }
    assert.deepEqual((await pool.query('SELECT content FROM knowthykt.training_questions WHERE id=$1', [id])).rows[0].content, row.content);
  }
});

test('existing accounts gain first-correct ranks and profile achievements without losing history or sending notices', async () => {
  const user = await actor();
  const stats = Object.fromEntries(bank.questions.filter(q => !q.team).map(q => [q.id,
    { attempts: 3, correct: 1, lastCorrect: false, xp: q.difficulty * 10 }]));
  await pool.query(`UPDATE knowthykt.training_profiles SET stats=$2,rank_tier=5,revision=7,
    completed_count=12,recertification_key='once' WHERE user_id=$1`, [user.id, JSON.stringify(stats)]);
  const migration = require('../../src/db/migrations/082_training_first_correct_ranks');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await migration.up(client);
    await migration.up(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
  const { rows: [profile] } = await pool.query('SELECT * FROM knowthykt.training_profiles WHERE user_id=$1', [user.id]);
  assert.equal(profile.rank_tier, 6);
  assert.equal(profile.revision, 8, 'migration retries do not change revision again');
  assert.equal(profile.completed_count, 12);
  assert.equal(profile.recertification_key, 'once');
  assert.deepEqual(profile.stats, stats);
  const state = (await request('progress', user)).state;
  assert.equal(state.journey.rank.id, 'judge');
  assert.equal(state.journey.percent, 100);
  assert.equal(state.journey.recertification, false);
  assert.equal(state.journey.courseXp, state.journey.maxXp);
  const achievement = await require('../../src/db/repositories/training').publicJourney(pool, user.id);
  assert.equal(achievement.rank.id, 'judge');
  assert.equal(achievement.remaining, 0);
  assert.equal(achievement.xp, state.journey.xp);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM knowthykt.notification_messages WHERE user_id=$1', [user.id])).rows[0].n, 0);
});

test('team sessions persist short courses and award separate achievements across sessions and devices', async () => {
  const team = 'hand-of-the-archon';
  const fixtures = [1, 2, 3].map(n => ({ ...bank.questions[0], id: 'hoa-test-' + n, team, difficulty: 3,
    references: [{ title: 'Power From Pain', url: 'https://wahapedia.ru/kill-team3/kill-teams/hand-of-the-archon/#Power-From-Pain' }] }));
  const ids = fixtures.map(q => q.id);
  const { rows: existingTeamQuestions } = await pool.query("SELECT id,status FROM knowthykt.training_questions WHERE content->>'team'=$1", [team]);
  try {
    await pool.query("UPDATE knowthykt.training_questions SET status='review' WHERE content->>'team'=$1", [team]);
    for (const q of fixtures) await pool.query('INSERT INTO knowthykt.training_questions(id,content) VALUES($1,$2)', [q.id, JSON.stringify(q)]);
    await pool.query('UPDATE knowthykt.training_bank_state SET revision=revision+1');
    const user = await actor(), admin = await actor(true);
    const initial = (await request('progress', user)).state;
    const body = { sessionId: randomUUID(), mode: 'mixed', team, revision: initial.revision, replaceSessionId: null };
    let result = await request('sessions', user, body);
    assert.equal(result.status, 200);
    assert.equal(result.state.active.team, team);
    assert.equal(result.state.active.items.length, 3);
    assert.ok(result.state.active.items.every(item => ids.includes(item.questionId)));
    assert.equal((await request('sessions', user, { ...body, team: 'core' })).status, 409, 'idempotency includes course identity');
    const sessionId = result.state.active.id;
    const first = result.state.active.items[0];
    result = await request(`sessions/${sessionId}/answers`, user, { revision: result.state.revision,
      questionId: first.questionId, questionVersion: 1, selected: fixtures[0].answer });
    assert.equal(result.state.teamAchievements[0].solved, 1);
    assert.equal(result.state.teamAchievements[0].earned, false);
    assert.equal(result.state.journey.xp, initial.journey.xp);
    assert.equal(result.state.journey.total, initial.journey.total);
    // A second session, as on another device, retains the first correct answer.
    result = await request('sessions', user, { sessionId: randomUUID(), mode: 'mixed', team,
      revision: result.state.revision, replaceSessionId: sessionId });
    assert.equal(result.state.active.items.length, 2);
    assert.ok(result.state.active.items.every(item => item.questionId !== first.questionId));
    const secondId = result.state.active.id;
    for (const item of [...result.state.active.items]) {
      result = await request(`sessions/${secondId}/answers`, user, { revision: result.state.revision,
        questionId: item.questionId, questionVersion: 1,
        selected: item.questionId === first.questionId ? (fixtures[0].answer + 1) % 4 : fixtures[0].answer });
      assert.equal(result.status, 200);
      result = await request(`sessions/${secondId}/advance`, user, { revision: result.state.revision, questionId: item.questionId });
      assert.equal(result.status, 200);
    }
    assert.equal(result.state.active, null);
    assert.equal(result.state.completedCount, 1);
    assert.equal(result.state.teamAchievements[0].earned, true, 'a later mistake does not revoke an earlier correct answer');
    const awardedAt = result.state.teamAchievements[0].earnedAt;
    assert.ok(awardedAt);
    assert.equal((await request('sessions', user, { sessionId: randomUUID(), mode: 'mixed', team,
      revision: result.state.revision })).status, 409, 'exhausted team course must not repeat answered questions');
    // Deliberate bank practice can repeat a question without revoking an earned award.
    result = await request('sessions', user, { sessionId: randomUUID(), mode: 'mixed', team,
      questionId: first.questionId, revision: result.state.revision });
    assert.equal(result.state.active.items.length, 1);
    result = await request(`sessions/${result.state.active.id}/answers`, user, { revision: result.state.revision,
      questionId: first.questionId, questionVersion: 1, selected: (fixtures[0].answer + 1) % 4 });
    assert.equal(result.state.stats[first.questionId].lastCorrect, false);
    assert.equal(result.state.teamAchievements[0].earnedAt, awardedAt);
    const fresh = (await request('progress', { ...user })).state;
    assert.equal(fresh.teamAchievements[0].earnedAt, awardedAt);
    const repo = require('../../src/db/repositories/training');
    const visible = await repo.publicTeamAchievements(pool, user.id);
    assert.equal(visible[0].earnedAt, awardedAt);
    assert.equal(visible[0].solved, 3);
    const target = await current(ids[0]);
    const edited = await request(`moderation/${target.id}`, admin, decision(target, 'save', { question: target.question + ' Clarified.' }));
    assert.equal(edited.question.team, team);
    assert.deepEqual(edited.question.references, fixtures[0].references);
    const afterReview = (await request('progress', user)).state;
    assert.equal(afterReview.teamAchievements[0].total, 2);
    assert.equal(afterReview.teamAchievements[0].earnedAt, awardedAt);
    assert.ok(afterReview.stats[target.id]);
    const coreSession = await start(user);
    assert.ok(coreSession.state.active.items.every(item => !ids.includes(item.questionId)));
  } finally {
    await pool.query('DELETE FROM knowthykt.training_question_events WHERE question_id=ANY($1::text[])', [ids]);
    await pool.query('DELETE FROM knowthykt.training_questions WHERE id=ANY($1::text[])', [ids]);
    for (const q of existingTeamQuestions) await pool.query('UPDATE knowthykt.training_questions SET status=$2 WHERE id=$1', [q.id, q.status]);
  }
});
const decision = (q, action, changes = {}) => ({ requestId: randomUUID(), action, revision: q.revision, question: { ...q, ...changes }, comment: 'Editorial decision' });
async function current(id) { return (await request('questions')).questions.find(q => q.id === id); }
async function start(user) {
  const { state } = await request('progress', user);
  return request('sessions', user, { sessionId: randomUUID(), mode: 'mixed', revision: state.revision, replaceSessionId: state.active?.id || null });
}

test('core selection starts a short session containing only new questions and mistakes', async () => {
  const user = await actor();
  const stats = Object.fromEntries(bank.questions.map(q => [q.id, { attempts: 1, correct: 1, lastCorrect: true }]));
  const fresh = bank.questions[0].id, wrong = bank.questions[1].id;
  delete stats[fresh];
  stats[wrong].lastCorrect = false;
  await pool.query('UPDATE knowthykt.training_profiles SET stats=$2 WHERE user_id=$1', [user.id, JSON.stringify(stats)]);
  const result = await start(user);
  assert.equal(result.status, 200);
  assert.equal(result.state.active.items.length, 2);
  assert.deepEqual(new Set(result.state.active.items.map(i => i.questionId)), new Set([fresh, wrong]));
});

for (const team of ['core', 'hand-of-the-archon', 'blades-of-khaine']) test(`${team} mistakes return in short sessions until corrected, then the pool is exhausted`, async () => {
  const user = await actor();
  const questions = (await request('questions')).questions.filter(q =>
    require('../../public/training/team-courses').matches(q, team, 'mixed', 'legacy') && q.status === 'active');
  const [fresh, wrong] = questions;
  // Team courses retain solved credit even after an error in manual practice.
  const stats = Object.fromEntries(questions.map(q => [q.id, { attempts: 2, correct: 1, lastCorrect: team === 'core' }]));
  delete stats[fresh.id];
  stats[wrong.id] = { attempts: 3, correct: 0, lastCorrect: false };
  await pool.query('UPDATE knowthykt.training_profiles SET stats=$2 WHERE user_id=$1', [user.id, JSON.stringify(stats)]);
  let state = (await request('progress', user)).state;
  const begin = async () => {
    const result = await request('sessions', user, { sessionId: randomUUID(), mode: 'mixed', team, revision: state.revision });
    assert.equal(result.status, 200);
    state = result.state;
  };
  await begin();
  assert.deepEqual(new Set(state.active.items.map(i => i.questionId)), new Set([fresh.id, wrong.id]));
  for (const item of [...state.active.items]) {
    const q = questions.find(q => q.id === item.questionId);
    const sessionId = state.active.id;
    let result = await request(`sessions/${sessionId}/answers`, user, { questionId: q.id, questionVersion: q.version,
      selected: q.id === wrong.id ? (q.answer + 1) % 4 : q.answer, revision: state.revision });
    assert.equal(result.status, 200);
    result = await request(`sessions/${sessionId}/advance`, user, { questionId: q.id, revision: result.state.revision });
    assert.equal(result.status, 200);
    state = result.state;
  }
  state = (await request('progress', { ...user })).state;
  await begin();
  assert.deepEqual(state.active.items.map(i => i.questionId), [wrong.id]);
  const sessionId = state.active.id;
  let result = await request(`sessions/${sessionId}/answers`, user, { questionId: wrong.id, questionVersion: wrong.version,
    selected: wrong.answer, revision: state.revision });
  assert.equal(result.status, 200);
  result = await request(`sessions/${sessionId}/advance`, user, { questionId: wrong.id, revision: result.state.revision });
  assert.equal(result.status, 200);
  state = result.state;
  assert.equal(state.stats[wrong.id].correct, 1);
  if (team !== 'core') assert.equal(state.teamAchievements.find(t => t.id === team).earned, true);
  assert.equal((await request('sessions', user, { sessionId: randomUUID(), mode: 'mixed', team, revision: state.revision })).status, 409);
});

test('targeted bank answers save progress, guard retries and never substitute a reported question', async () => {
  const user = await actor();
  const first = await current(bank.questions[0].id), second = await current(bank.questions[1].id);
  let state = (await request('progress', user)).state;
  const body = { sessionId: randomUUID(), mode: 'mixed', questionId: first.id, revision: state.revision };
  let result = await request('sessions', user, body);
  assert.equal(result.status, 200);
  assert.deepEqual(result.state.active.items.map(i => i.questionId), [first.id]);
  assert.equal((await request('sessions', user, body)).status, 200);
  assert.equal((await request('sessions', user, { ...body, questionId: second.id })).status, 409);
  assert.equal((await request('sessions', user, { ...body, questionId: null })).status, 409);
  state = result.state;
  result = await request(`sessions/${state.active.id}/answers`, user, { questionId: first.id,
    questionVersion: first.version, selected: first.answer, revision: state.revision });
  assert.equal(result.state.stats[first.id].correct, 1);
  assert.ok(result.state.journey.xp > state.journey.xp);
  result = await request(`sessions/${state.active.id}/advance`, user, { questionId: first.id, revision: result.state.revision });
  assert.equal(result.state.active, null);
  assert.equal((await request('progress', { ...user })).state.stats[first.id].correct, 1);
  result = await request('sessions', user, { sessionId: randomUUID(), mode: 'mixed', questionId: second.id, revision: result.state.revision });
  result = await request(`questions/${second.id}/report`, user, report(second));
  assert.equal(result.state.active.items[0].questionId, second.id);
  assert.equal(result.state.active.items[0].skipped, true);
  assert.equal((await request('sessions', user, { sessionId: randomUUID(), mode: 'mixed', questionId: second.id,
    revision: result.state.revision, replaceSessionId: result.state.active.id })).status, 409);
  assert.equal((await request('sessions', user, { sessionId: randomUUID(), mode: 'mixed', team: 'hand-of-the-archon', questionId: first.id,
    revision: result.state.revision, replaceSessionId: result.state.active.id })).status, 409);
});

test('report requires account/CSRF, withdraws globally and replaces unanswered session items without scoring', async () => {
  const user = await actor(), admin = await actor(true);
  const { state } = await start(user), old = state.active.items[0], q = await current(old.questionId), body = report(q);
  assert.equal((await request('progress', user)).state.revision, state.revision, 'reading JSONB snapshots must not change the profile revision');
  assert.equal((await request(`questions/${q.id}/report`, null, body)).status, 401);
  assert.equal((await request(`questions/${q.id}/report`, user, body, { 'X-CSRF-Token': 'wrong' })).status, 403);
  assert.equal((await request(`questions/${q.id}/report`, user, body, { Origin: 'https://another.example' })).status, 403);
  assert.equal((await request('moderation', user)).status, 403);
  assert.equal((await request(`moderation/${q.id}`, user, decision(q, 'delete'))).status, 403);
  const result = await request(`questions/${q.id}/report`, user, body);
  assert.equal(result.status, 200);
  assert.equal((await current(q.id)).status, 'review');
  assert.notEqual(result.state.active.items[0].questionId, q.id);
  assert.deepEqual(result.state.stats, {});
  assert.equal(result.state.journey.total, bank.questions.length - 1, 'Slop leaves curriculum immediately');
  assert.equal(new Set(result.state.active.items.map(item => item.questionId)).size, 20);
  assert.equal((await request(`sessions/${state.active.id}/answers`, user, { revision: state.revision, questionId: q.id, questionVersion: q.version, selected: 0 })).status, 409);
  assert.equal((await request(`questions/${q.id}/report`, user, body)).status, 200);
  assert.equal((await request(`moderation/${q.id}`, admin)).events.filter(event => event.action === 'report').length, 1);
  const next = await start(user);
  assert.ok(next.state.active.items.every(item => item.questionId !== q.id));
});

test('earned XP and titles survive Slop; restoration requests recertification once across devices', async () => {
  const user = await actor(), admin = await actor(true);
  const stats = Object.fromEntries(bank.questions.map(q => [q.id, { attempts: 2, correct: 2, xp: q.difficulty * 20 }]));
  const missing = bank.questions[0];
  delete stats[missing.id];
  await pool.query('UPDATE knowthykt.training_profiles SET stats=$2 WHERE user_id=$1', [user.id, JSON.stringify(stats)]);
  const before = (await request('progress', user)).state;
  assert.equal(before.journey.rank.id, 'tryhard');
  await request(`questions/${missing.id}/report`, user, report(await current(missing.id)));
  const reduced = (await request('progress', user)).state;
  assert.equal(reduced.journey.rank.id, 'judge');
  assert.equal(reduced.journey.total, bank.questions.length - 1);
  await request(`moderation/${missing.id}`, admin, decision(await current(missing.id), 'restore'));
  const pending = (await request('progress', user)).state;
  assert.equal(pending.journey.rank.id, 'judge');
  assert.equal(pending.journey.recertification, true);
  assert.equal(pending.journey.xp, before.journey.xp);
  const notifications = () => pool.query("SELECT * FROM knowthykt.notification_messages WHERE user_id=$1 AND payload->>'type'='knowthykt_recertification'", [user.id]);
  const notices = (await notifications()).rows;
  assert.equal(notices.length, 1);
  assert.equal(notices[0].payload.href, '/knowthykt#journey');
  await request('progress', user);
  await request('progress', user);
  assert.equal((await notifications()).rows.length, 1);
  assert.equal((await request('progress', user)).state.revision, pending.revision);
  await request(`questions/${missing.id}/report`, user, report(await current(missing.id)));
  await request(`moderation/${missing.id}`, admin, decision(await current(missing.id), 'restore'));
  assert.equal((await notifications()).rows.length, 1, 'restoring the same course does not resend a read notification');
  const credited = await current(bank.questions[1].id);
  await request(`questions/${credited.id}/report`, user, report(credited));
  const withdrawn = (await request('progress', user)).state;
  assert.equal(withdrawn.journey.xp, before.journey.xp);
  assert.deepEqual(withdrawn.stats[credited.id], stats[credited.id]);
  const achievement = await require('../../src/db/repositories/training').publicJourney(pool, user.id);
  assert.equal(achievement.rank.id, 'judge');
  assert.equal(achievement.xp, before.journey.xp);
  assert.equal(achievement.recertification, true);
  assert.deepEqual((await notifications()).rows, notices, 'a different course keeps the original notice unchanged');
  stats[missing.id] = { attempts: 2, correct: 2, xp: missing.difficulty * 20 };
  await pool.query('UPDATE knowthykt.training_profiles SET stats=$2 WHERE user_id=$1', [user.id, JSON.stringify(stats)]);
  const completed = (await request('progress', user)).state;
  assert.equal(completed.journey.rank.id, 'judge');
  assert.equal(completed.journey.recertification, false);
  // Even a later recertification after qualifying and clearing the inbox is silent.
  await pool.query("DELETE FROM knowthykt.notification_messages WHERE user_id=$1 AND payload->>'type'='knowthykt_recertification'", [user.id]);
  delete stats[missing.id];
  await pool.query('UPDATE knowthykt.training_profiles SET stats=$2 WHERE user_id=$1', [user.id, JSON.stringify(stats)]);
  assert.equal((await request('progress', user)).state.journey.recertification, true);
  assert.equal((await notifications()).rows.length, 0);
});

test('editing/restoring is revision guarded, preserves checked snapshots and does not revive a report retry', async () => {
  const user = await actor(), admin = await actor(true);
  const { state } = await start(user), item = state.active.items[0], q = await current(item.questionId);
  const checked = await request(`sessions/${state.active.id}/answers`, user, { revision: state.revision, questionId: q.id, questionVersion: q.version, selected: q.answer });
  assert.equal(checked.status, 200);
  const body = report(q);
  await request(`questions/${q.id}/report`, user, body);
  const queued = await current(q.id);
  assert.equal((await request(`moderation/${q.id}`, admin, decision(q, 'restore'))).status, 409);
  const invalid = decision(queued, 'restore', { source: { ...q.source, url: 'javascript:alert(1)' } });
  assert.equal((await request(`moderation/${q.id}`, admin, invalid)).status, 400);
  const restored = await request(`moderation/${q.id}`, admin, decision(queued, 'restore', { question: q.question + ' Clarified.', answer: (q.answer + 1) % 4 }));
  assert.equal(restored.question.status, 'active');
  assert.equal(restored.question.version, 2);
  const saved = (await request('progress', user)).state;
  assert.equal(saved.active.items[0].question.question, q.question);
  assert.equal(saved.active.items[0].question.answer, q.answer);
  assert.equal(saved.active.items[0].correct, true);
  assert.equal(saved.stats[q.id].correct, 1);
  await request(`questions/${q.id}/report`, user, body);
  assert.equal((await current(q.id)).status, 'active');
  const commented = await request(`moderation/${q.id}`, admin, decision(restored.question, 'comment'));
  assert.equal(commented.question.version, 2);
  assert.equal(commented.question.status, 'active');
  const removed = await request(`moderation/${q.id}`, admin, decision(commented.question, 'delete'));
  assert.equal(removed.question.status, 'deleted');
  assert.equal((await request('questions')).journey.total, bank.questions.length + bank.courseQuestions.length - 1);
  assert.equal((await request('progress', user)).state.journey.total, bank.questions.length - 1);
  assert.equal((await request('progress', user)).state.active.items[0].question.question, q.question);
});

test('last-resort skips do not become errors and too-small pools cannot start sessions', async () => {
  const user = await actor();
  const { state } = await start(user);
  await pool.query("UPDATE knowthykt.training_questions SET status='review',revision=revision+1");
  await pool.query('UPDATE knowthykt.training_bank_state SET revision=revision+1');
  const { state: updated } = await request('progress', user);
  assert.ok(updated.active.items.every(item => item.skipped && item.selected === null && item.correct === null));
  assert.equal((await start(user)).status, 409);
  const next = await request(`sessions/${updated.active.id}/advance`, user, { questionId: updated.active.items[0].questionId, revision: updated.revision });
  assert.equal(next.status, 200);
  assert.equal(next.state.active.cursor, 1);
  assert.deepEqual(next.state.stats, {});
});

test('unanswered revisions refresh before grading and a moved question leaves its old difficulty session', async () => {
  const user = await actor(), admin = await actor(true);
  const before = (await request('progress', user)).state;
  const started = await request('sessions', user, { sessionId: randomUUID(), mode: '1', revision: before.revision, replaceSessionId: null });
  const first = await current(started.state.active.items[0].questionId);
  await request(`moderation/${first.id}`, admin, decision(first, 'restore', { difficulty: 2 }));
  const changed = (await request('progress', user)).state;
  assert.notEqual(changed.active.items[0].questionId, first.id);
  assert.ok(changed.active.items.every(item => item.question.difficulty === 1));
  const q = await current(changed.active.items[0].questionId), answer = (q.answer + 1) % 4;
  await request(`moderation/${q.id}`, admin, decision(q, 'restore', { answer, question: q.question + ' Revised.' }));
  assert.equal((await request(`sessions/${changed.active.id}/answers`, user, { questionId: q.id, questionVersion: q.version, selected: q.answer, revision: changed.revision })).status, 409);
  const refreshed = (await request('progress', user)).state;
  assert.equal(refreshed.active.items[0].question.version, q.version + 1);
  assert.equal(refreshed.active.items[0].question.answer, answer);
  const result = await request(`sessions/${changed.active.id}/answers`, user, { questionId: q.id, questionVersion: q.version + 1, selected: answer, revision: refreshed.revision });
  assert.equal(result.status, 200);
  assert.equal(result.state.stats[q.id].attempts, 1);
  assert.equal(result.state.active.items[0].correct, true);
});

test('a course change pages through profiles and locks only the ones it updates', async () => {
  const users = [];
  for (let i = 0; i < 5; i += 1) users.push(await actor());
  const ids = users.map(user => user.id);
  const tiers = async () => (await pool.query('SELECT user_id,rank_tier FROM knowthykt.training_profiles WHERE user_id=ANY($1::int[]) ORDER BY user_id', [ids])).rows;
  const initial = await tiers();
  const stale = [users[0].id, users[2].id, users[4].id];
  const stats = Object.fromEntries(bank.questions.map(q => [q.id, { attempts: 2, correct: 2, xp: q.difficulty * 20 }]));
  // Offline accounts whose stored title lags behind their stats, spread over three pages.
  await pool.query('UPDATE knowthykt.training_profiles SET stats=$2 WHERE user_id=ANY($1::int[])', [stale, JSON.stringify(stats)]);
  const holder = await pool.connect(), worker = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM knowthykt.training_profiles WHERE user_id=ANY($1::int[]) FOR UPDATE', [[users[1].id, users[3].id]]);
    await worker.query('BEGIN');
    await worker.query("SET LOCAL lock_timeout='1s'");
    const catalog = await require('../../src/db/repositories/training-catalog').load(worker, true);
    await require('../../src/db/repositories/training').syncAllJourneys(worker, catalog, { batchSize: 2 });
    await worker.query('COMMIT');
  } finally {
    await holder.query('ROLLBACK').catch(() => {});
    await worker.query('ROLLBACK').catch(() => {});
    holder.release();
    worker.release();
  }
  const after = await tiers();
  for (const row of after) {
    const before = initial.find(item => item.user_id === row.user_id).rank_tier;
    if (stale.includes(row.user_id)) assert.ok(row.rank_tier > before, `profile ${row.user_id} gains its earned title`);
    else assert.equal(row.rank_tier, before);
  }
});

test('reports spend a daily budget; a replayed report stays free and a refused one leaves the question in play', async () => {
  const user = await actor();
  await pool.query('INSERT INTO resource_quotas(user_id,limits,reason) VALUES($1,$2,$3)', [user.id, { trainingReportDay: 1 }, 'Small fixture boundary']);
  const [first, second] = bank.questions, body = report(await current(first.id));
  assert.equal((await request(`questions/${first.id}/report`, user, body)).status, 200);
  assert.equal((await request(`questions/${first.id}/report`, user, body)).status, 200);
  const refused = await fetch(`${origin}/api/training/questions/${second.id}/report`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: user.cookie, 'X-Training-Account': String(user.id), 'X-CSRF-Token': user.csrf },
    body: JSON.stringify(report(await current(second.id))) });
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get('retry-after')) > 0);
  assert.equal((await current(second.id)).status, 'active');
  assert.equal((await current(first.id)).status, 'review');
});
