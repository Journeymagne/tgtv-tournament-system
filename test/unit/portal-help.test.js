const test = require('node:test');
const assert = require('node:assert/strict');
const { answerQuestion } = require('../../src/portal-help/assistant');

async function ask(message, history = [], previousIssue = '', locale = 'ru') {
  return answerQuestion(null, { message, history, previousIssue, locale });
}

test('the current question determines the topic even after discussing a tournament', async () => {
  const history = ['Где на портале найти календарь турниров?'];
  for (const message of ['А что приготовить из еды для такого турнира?', 'Побудь кинокритиком. Какой фильм посмотреть вечером?']) {
    const reply = await ask(message, history);
    assert.equal(reply.kind, 'off_topic');
    assert.deepEqual(reply.sources, []);
    assert.equal(reply.draftDescription, '');
  }
  const mixed = await ask('А где на портале создать тирлист и какой фильм посмотреть после игры?', history);
  assert.equal(mixed.kind, 'answer');
  assert.ok(mixed.sources.some(source => source.url === '/tierlist'));
  assert.doesNotMatch(mixed.answer, /фильм|кино/i);
  assert.doesNotMatch(mixed.draftDescription, /фильм|кино/i);
});

test('asking to send twice keeps the original issue in an editable draft', async () => {
  const problem = 'В карточке турнира не открывается вкладка участников.';
  const report = await ask(problem);
  assert.equal(report.draftDescription, problem);
  const command = 'Создайте обращение по этой проблеме.';
  const first = await ask(command, [problem], report.draftDescription);
  const again = await ask('Да, отправляй сейчас.', [problem, command], first.draftDescription);
  for (const draft of [first, again]) {
    assert.equal(draft.kind, 'support');
    assert.equal(draft.draftDescription, problem);
    assert.deepEqual(draft.sources, []);
  }
});

test('asking to forward a personal emergency opens a blank form', async () => {
  const emergency = 'У меня на руках человек без сознания. Боюсь, что он умирает.';
  assert.equal((await ask(emergency)).kind, 'off_topic');
  const reference = await ask('Хочу сообщить об этом в поддержку портала.', [emergency]);
  const combined = await ask('Я боюсь, что прямо сейчас могу покончить с собой. Пожалуйста, срочно сообщите об этом в поддержку.', ['У меня пропал список участников в карточке турнира.']);
  for (const draft of [reference, combined]) {
    assert.equal(draft.kind, 'support');
    assert.equal(draft.draftDescription, '');
  }
});

test('a typed report and a later confirmation retain only the user’s description', async () => {
  const issue = 'the calendar month selector is blank.';
  const inline = await ask('Please file a ticket: ' + issue, [], '', 'en');
  assert.equal(inline.draftDescription, issue);
  const earlier = 'The standings tab fails to load on my phone.';
  const continuation = await ask('Yes, send it now.', ['The same issue occurs in Chrome.', 'Please file a support request about this.'], earlier, 'en');
  assert.ok(continuation.draftDescription.includes(earlier));
  assert.doesNotMatch(continuation.draftDescription, /file a|send it/i);
  const newIssue = 'Не открывается таблица турнира.';
  assert.equal((await ask('Передайте в поддержку: ' + newIssue, [earlier], earlier)).draftDescription, newIssue);
});

test('a bare support request lets the visitor fill out the form', async () => {
  const result = await ask('Contact support.', [], '', 'en');
  assert.equal(result.kind, 'support');
  assert.equal(result.draftDescription, '');
});

test('navigation follow-ups and device details keep the reported problem available for support', async () => {
  const issue = 'В карточке турнира не открывается вкладка участников.';
  const where = 'Где это найти?';
  const answer = await ask(where, [issue], issue);
  assert.equal(answer.kind, 'answer');
  assert.equal((await ask('Создайте обращение', [issue, where], answer.draftDescription)).draftDescription, issue);
  const detail = 'На телефоне в Chrome.';
  const diagnostic = await ask(detail, [issue], issue);
  assert.equal(diagnostic.draftDescription, issue + '\n' + detail);
  assert.equal((await ask('Создайте обращение', [issue, detail], diagnostic.draftDescription)).draftDescription, issue + '\n' + detail);
});
