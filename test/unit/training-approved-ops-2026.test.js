const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const teams = require('../../public/training/team-courses');
const { progression } = require('../../src/domain/training-progression');
const calculate = require('../../public/training/progression');
const { snapshot, reconcile } = require('../../public/training/session-bank');
const published = require('../../src/training-data/approved-ops-2026.json');
const translations = require('../../public/training/questions-en.json');
const { localize } = require('../../public/training/question-language');
const { CURRENT_CURRICULUM: current, LEGACY_CURRICULUM: legacy } = teams;
const make = (id, extra = {}) => ({ ...published[0], id, course: undefined, status: 'active', version: 1, revision: 1, ...extra });

test('all 23 reviewed questions cover 12 Tac Ops with matching English options and answer keys', () => {
  assert.equal(published.length, 23);
  assert.equal(new Set(published.map(q => q.id)).size, 23);
  assert.equal(new Set(published.map(q => q.source.section.split(' — ')[0])).size, 12);
  for (const question of published) {
    assert.equal(question.course, current);
    assert.equal(new Set(question.options).size, 4);
    const english = localize(question, 'en', translations);
    assert.notEqual(english, question, question.id);
    assert.equal(english.answer, question.answer);
    assert.equal(new Set(english.options).size, 4);
    assert.doesNotMatch(english.question + english.explanation, /[а-яё]/i);
  }
});

test('account registration, including the exact activation boundary, determines the curriculum', () => {
  const release = '2026-12-07T12:00:00.000Z';
  assert.equal(teams.curriculumForRegistration('2026-12-07T11:59:59.999Z', release), legacy);
  assert.equal(teams.curriculumForRegistration(release, release), current);
  assert.equal(teams.curriculumForRegistration('2026-12-08', release), current);
  assert.equal(teams.curriculumForRegistration(null, release), legacy);
});

test('mission course presentation uses the localized expert title and a dedicated existing emblem', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../../public/training/journey-ui'), 'utf8'), { window });
  const ui = window.KTTrainingJourneyUI;
  const course = { ...teams.teams.find(c => c.id === current), total: 23, solved: 23, earned: true, percent: 100 };
  assert.equal(ui.courseTitle(course, 'ru'), 'Знаток Approved Ops 2026');
  assert.equal(ui.courseTitle(course, 'en'), 'Approved Ops 2026 expert');
  assert.equal(ui.courseImageUrl(course), '/training/approved-ops-2026.svg');
  assert.ok(fs.existsSync(require.resolve('../../public/training/approved-ops-2026.svg')));
  for (const locale of ['ru', 'en']) {
    const html = ui.teamAchievement(course, { locale });
    assert.ok(html.includes(ui.courseTitle(course, locale)));
    assert.match(html, /src="\/training\/approved-ops-2026\.svg"/);
    assert.doesNotMatch(html, /kill-team-logos|Знаток команды|Team expert/);
  }
});

test('legacy core excludes the new questions while both cohorts can take the named course', () => {
  const base = make('base'), questions = [base, ...published];
  const shuffle = pool => pool;
  assert.deepEqual(teams.available(questions, {}, 'core', 'mixed', legacy).map(q => q.id), ['base']);
  assert.equal(teams.available(questions, {}, 'core', 'mixed', current).length, 24);
  for (const cohort of [legacy, current]) {
    assert.equal(teams.available(questions, {}, current, 'mixed', cohort).length, 23);
    assert.equal(teams.select(questions, {}, current, 'mixed', shuffle, cohort).length, 20);
    assert.ok(teams.available(questions, {}, current, '4', cohort).every(q => q.difficulty === 4));
  }
});

test('old archived XP and optional new XP remain lifetime credit without changing legacy requirements', () => {
  const base = make('base'), retired = make('retired', { status: 'deleted' });
  const newQuestion = published[0], questions = [base, retired, newQuestion];
  const stats = { base: { attempts: 1, correct: 1, xp: 20 }, retired: { attempts: 2, correct: 2, xp: 40 } };
  const before = progression(stats, questions, 6, legacy);
  const after = progression({ ...stats, [newQuestion.id]: { attempts: 1, correct: 1, xp: 20 } }, questions, 6, legacy);
  assert.equal(after.xp, before.xp + 20);
  for (const key of ['courseXp', 'maxXp', 'total', 'solved']) assert.equal(after[key], before[key], key);
  assert.equal(after.rank.tier, 6);
  assert.equal(progression(stats, questions, 6, current).total, before.total + 1);
});

test('the same answer credits both courses, and the 23-question title remains earned', () => {
  const stats = Object.fromEntries(published.map(q => [q.id, { attempts: 1, correct: 1, lastCorrect: true, xp: q.difficulty * 10 }]));
  assert.equal(teams.available(published, stats, 'core', 'mixed', current).length, 0);
  assert.equal(teams.available(published, stats, current).length, 0);
  const award = teams.progress(published, stats).find(c => c.id === current);
  assert.equal(award.solved, 23);
  assert.equal(award.earned, true);
  const earnedAt = '2026-12-07T13:00:00Z';
  const retained = teams.progress([...published, make('extra', { course: current })], stats,
    { [current]: { earnedAt } }).find(c => c.id === current);
  assert.equal(retained.qualified, false);
  assert.equal(retained.earned, true);
  assert.equal(retained.earnedAt, earnedAt);
});

test('reconciliation preserves checked legacy snapshots and uses only the account core curriculum', () => {
  const retired = make('retired', { status: 'deleted' }), base = make('base');
  const item = q => ({ questionId: q.id, question: snapshot(q), selected: null });
  const checked = { ...item(retired), selected: retired.answer, correct: true };
  const session = { team: 'core', mode: 'mixed', items: [checked, item(retired)] };
  const original = structuredClone(checked);
  reconcile(session, [retired, ...published, base], item, pool => pool[0], {}, legacy);
  assert.deepEqual(session.items[0], original);
  assert.equal(session.items[1].questionId, 'base');
  const exhausted = { team: 'core', mode: 'mixed', items: [item(retired)] };
  reconcile(exhausted, [retired, ...published], item, pool => pool[0], {}, legacy);
  assert.equal(exhausted.items[0].skipped, true);
  assert.equal(snapshot(published[0]).course, current);
});

function guest(saved) {
  const questions = [make('base'), ...published.slice(0, 2).map(q => ({ ...q, status: 'active', version: 1, revision: 1 }))];
  const bank = { version: 'ao26-guest', revision: 1, questions, journey: progression({}, questions) };
  let stored = saved ? JSON.stringify({ bankVersion: bank.version, revision: 0, active: null, history: [],
    stats: {}, completedCount: 0, rankTier: 1, progressionVersion: 2, ...saved }) : null;
  const sandbox = { structuredClone, navigator: {}, crypto: require('node:crypto').webcrypto,
    localStorage: { getItem: () => stored, setItem: (_, value) => { stored = value; } }, window: {
      KTTrainingTeams: teams, KTTrainingSessionBank: { snapshot, reconcile }, KTTrainingProgression: calculate,
      KTTrainingProgressHistory: require('../../public/training/progression-history'),
      KTTrainingAPI: { questions: async () => ({ unchanged: true }) }
    } };
  vm.runInContext(fs.readFileSync(require.resolve('../../public/training/guest-progress'), 'utf8'), vm.createContext(sandbox));
  return sandbox.window.KTTrainingGuest(bank);
}

test('saved guests stay legacy; a new guest gets the current core and either can take the named course', async () => {
  const oldGuest = guest({}), newGuest = guest(null);
  const oldState = (await oldGuest.refresh()).state, newState = (await newGuest.refresh()).state;
  assert.equal(oldState.curriculum, legacy);
  assert.equal(oldState.journey.total, 1);
  assert.equal(newState.curriculum, current);
  assert.equal(newState.journey.total, 3);
  const body = { sessionId: require('node:crypto').randomUUID(), mode: 'mixed', revision: oldState.revision,
    questionId: published[0].id, team: 'core' };
  await assert.rejects(oldGuest.start(body), /Вопрос недоступен/);
  const started = await oldGuest.start({ ...body, team: current });
  assert.equal(started.state.active.team, current);
  assert.equal(started.state.active.items[0].questionId, published[0].id);
});
