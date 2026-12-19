const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const bank = [
  ...require('../../src/training-data/questions.json'),
  ...require('../../src/training-data/hand-of-the-archon.json'),
  ...require('../../src/training-data/blades-of-khaine.json')
];
const translations = require('../../public/training/questions-en.json');
const { localize, signature } = require('../../public/training/question-language');

test('all core and team question versions have complete English wording and unchanged answer indices', () => {
  assert.ok(Object.keys(translations).length >= bank.length);
  for (const question of bank) {
    const original = structuredClone(question);
    const current = translations[question.id];
    const entry = [current, ...(current?.versions || [])].find(item => item?.original === signature(question));
    assert.ok(entry, question.id);
    assert.equal(entry.original, signature(question), question.id);
    const en = localize(question, 'en', translations);
    assert.notEqual(en, question);
    assert.equal(en.options.length, 4);
    assert.equal(en.answer, question.answer);
    assert.equal(en.id, question.id);
    assert.equal(en.difficulty, question.difficulty);
    assert.equal(en.source.url, question.source.url);
    for (const text of [en.topic, en.question, ...en.options, en.explanation, en.source.section]) {
      assert.ok(text.trim().length, question.id);
      assert.doesNotMatch(text, /[а-яё]|ZXTERM|ZXFIELD/i, question.id);
    }
    assert.deepEqual(question, original);
    assert.equal(localize(question, 'ru', translations), question);
  }
});

test('published editorial revisions and their saved historical versions keep separate translations', () => {
  let revisions = 0;
  for (const [id, current] of Object.entries(translations)) {
    for (const entry of [current, ...(current.versions || [])]) {
      const [topic, question, ...fields] = JSON.parse(entry.original);
      const snapshot = { id, topic, question, options: fields.slice(0, 4), explanation: fields[4], source: { section: fields[5] }, answer: 1 };
      const english = localize(snapshot, 'en', translations);
      assert.notEqual(english, snapshot, id);
      assert.equal(english.question, entry.question, id);
      assert.deepEqual(english.options, entry.options, id);
      assert.equal(english.answer, snapshot.answer, id);
      for (const text of [english.topic, english.question, ...english.options, english.explanation, english.source.section]) {
        assert.ok(text.trim().length, id);
        assert.doesNotMatch(text, /[а-яё]|ZXTERM|ZXFIELD/i, id);
      }
      const edited = { ...snapshot, question: snapshot.question + ' Untranslated edit.' };
      assert.equal(localize(edited, 'en', translations), edited, id);
    }
    revisions += (current.versions || []).length;
  }
  assert.ok(revisions > 0, 'editorial revisions retain the previous translated snapshots');
});

test('a moderator edit cannot inherit an outdated translation, but saved history stays translatable', () => {
  const question = bank[0];
  const edited = { ...question, question: question.question + ' Уточнение.', version: 2 };
  assert.equal(localize(edited, 'en', translations), edited);
  const reordered = { ...question, options: [...question.options].reverse() };
  assert.equal(localize(reordered, 'en', translations), reordered);
  const snapshot = { ...question, version: 1, revision: 9 };
  assert.equal(localize(snapshot, 'en', translations).question, translations[question.id].question);
  const session = { question: snapshot, optionOrder: [3, 0, 2, 1], selected: 2, correct: false };
  const saved = structuredClone(session);
  localize(session.question, 'en', translations);
  localize(session.question, 'ru', translations);
  assert.deepEqual(session, saved);
});

test('browser localization helper exports the same behavior and trainer scripts parse', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('../../public/training/question-language'), 'utf8'), context);
  assert.equal(context.KTTrainingQuestionLanguage.localize(bank[0], 'en', translations).question, translations[bank[0].id].question);
  new vm.Script(fs.readFileSync(require.resolve('../../public/training/app'), 'utf8'));
  new vm.Script(fs.readFileSync(require.resolve('../../public/training/moderation'), 'utf8'));
});

test('English training UI translates progress, question counts, review labels and validation errors', () => {
  const window = { KTAppearance: { locale: 'en' }, addEventListener() {} };
  const document = { title: 'Тренажёр правил Kill Team — KT Companion',
    head: { querySelectorAll: () => [] },
    body: { dataset: { companionSection: 'training' }, querySelectorAll: () => [] },
    createTreeWalker: () => ({ nextNode: () => null }) };
  const context = vm.createContext({ window, document, NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class { observe() {} }, queueMicrotask: fn => fn() });
  for (const script of ['companion-i18n', 'training/i18n']) {
    vm.runInContext(fs.readFileSync(require.resolve('../../public/' + script), 'utf8'), context);
  }
  const { text } = window.KTUI;
  assert.equal(document.title, 'Kill Team rules trainer — KT Companion');
  assert.equal(text('ТОЧНОСТЬ'), 'ACCURACY');
  assert.equal(text('20 верных из 22 ответов'), '20 of 22 correct');
  assert.equal(text('0 верных из 1 ответов'), '0 of 1 correct');
  assert.equal(text('1 вопросов · ещё не изучали'), '1 question · not yet studied');
  assert.equal(text('Вопрос 4: ошибка'), 'Question 4: incorrect');
  assert.equal(text('Вопрос: от 5 до 4000 символов.'), 'Question must be 5–4000 characters long.');
  const intro = fs.readFileSync(require.resolve('../../public/training/app'), 'utf8').match(/<h1>KNOW THY .*?<\/h1><p>([^<]+)<\/p>/)[1];
  assert.equal(text(intro), 'Check your rules knowledge, review tricky situations and prepare for your next game.');
  for (const sample of ['409 вопросов · Kill Team 2024', 'УРОВЕНЬ 03', '12 проверено', '10 верно',
    'Blades of Khaine · Veteran · 4 из 20 ответов', '98 из 408 вопросов', '11 записей · последние 100',
    'Разберите 1 ошибок ниже. Вопросы доступны и в разделе «База вопросов».', 'Уровень 2 · Жалоб: 3',
    'Точность по теме — 91%. Повторите вопросы этой темы и закрепите знания.', 'Вопрос снят с выдачи и отправлен на модерацию.',
    ...bank.flatMap(q => [q.source.title, ...(q.references || []).map(ref => ref.title)])]) {
    assert.doesNotMatch(text(sample), /[а-яё]/i, sample);
  }
  window.KTAppearance.locale = 'ru';
  assert.equal(text('20 верных из 22 ответов'), '20 верных из 22 ответов');
});
