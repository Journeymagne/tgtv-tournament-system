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
  assert.equal(mixed.kind, 'generate');
  assert.ok(mixed.sources.some(source => source.url === '/tierlist'));
  assert.equal(mixed.answer, undefined);
  assert.doesNotMatch(mixed.draftDescription, /фильм|кино/i);
});

test('pairing rollback questions go to the writer with the consequences of all three actions', async () => {
  const examples = [
    ['ru', 'что будет если откатить паринги', ['Отменить последнее действие', 'Сбросить паринг', 'Откатить раунд']],
    ['ru', 'Придётся ли капитанам заново делать выбор, если вернуть жеребьёвку назад?', ['Сбросить паринг', 'Откатить раунд']],
    ['en', 'Will we lose the scores if we roll back the pairings?', ['Undo last action', 'Reset pairing', 'Undo round']]
  ];
  for (const [locale, question, titles] of examples) {
    const reply = await ask(question, [], '', locale);
    assert.equal(reply.kind, 'generate', question);
    assert.equal(reply.answer, undefined);
    assert.deepEqual(reply.messages.map(message => message.role), ['system', 'user']);
    assert.equal(JSON.parse(reply.messages[1].content).question, question);
    const facts = JSON.parse(reply.messages[0].content.split('\n').at(-1));
    assert.deepEqual(facts.map(fact => reply.sources[fact.id - 1]?.title), facts.map(fact => fact.title));
    for (const title of titles) {
      assert.ok(reply.sources.some(source => source.title === title && source.url.endsWith('/pairing-instructions')), title);
    }
    assert.match(reply.messages[0].content, locale === 'ru' ? /черновик/iu : /editable draft/i);
    assert.match(reply.messages[0].content, locale === 'ru' ? /рейтинг/iu : /ratings/i);
  }
});

test('a reply can resolve a choice by its position in the actual previous assistant turn', async () => {
  const question = 'What if I go back in pairings?';
  const choice = 'Do you mean 1) Undo round or 2) Undo last action in one match?';
  const reply = await ask('The second one. Will we lose our games?', [
    { role: 'user', content: question },
    { role: 'assistant', content: choice }
  ], '', 'en');
  assert.equal(reply.kind, 'generate');
  assert.ok(reply.sources.some(source => source.title === 'Undo last action'));
  assert.deepEqual(JSON.parse(reply.messages[1].content).history.at(-1), { role: 'assistant', content: choice });
  assert.doesNotMatch(reply.messages[0].content, /Do you mean 1\)/);
  const draft = await ask('Contact support.', [question, { role: 'assistant', content: choice }], '', 'en');
  assert.equal(draft.kind, 'support');
  assert.doesNotMatch(draft.draftDescription, /Do you mean/);
});

test('a question about an already submitted result retains the round operation from the last turn', async () => {
  const history = [{ role: 'user', content: 'Я про кнопку «Откатить раунд» в турнире.' }];
  const reply = await ask('А если результат уже отправили?', history);
  assert.equal(reply.kind, 'generate');
  assert.ok(reply.sources.some(source => source.title === 'Откатить раунд'));
  assert.match(reply.messages[0].content, /блокирует откат/iu);
});

test('a substantive question can use evidence without an exact intent rule', async () => {
  const question = 'Will hitting Start in the bot finish connecting it to my profile?';
  const reply = await ask(question, [], '', 'en');
  assert.equal(reply.kind, 'generate');
  assert.ok(reply.sources.some(source => source.title === 'Connect Telegram to your account'));
  assert.match(reply.messages[0].content, /confirm the connection/i);
  const unsupported = await ask('В моём профиле есть поле часового пояса?');
  assert.equal(unsupported.kind, 'generate');
  assert.equal(JSON.parse(unsupported.messages[1].content).question, 'В моём профиле есть поле часового пояса?');
});

test('the complete serialized model request stays bounded with long conversation turns', async () => {
  const history = Array.from({ length: 4 }, () => ({ role: 'assistant', content: '界"'.repeat(600) }));
  const question = ('Паринг WTC, откатить раунд, сбросить паринг, тирлист, FAQ и календарь. ').repeat(11).slice(0, 800);
  const reply = await ask(question, history);
  assert.equal(reply.kind, 'generate');
  assert.ok(Buffer.byteLength(JSON.stringify(reply.messages), 'utf8') <= 24 * 1024);
  assert.ok(reply.sources.length <= 8);
  assert.ok(reply.sources.some(source => source.title === 'Откатить раунд'));
  assert.equal(JSON.parse(reply.messages[1].content).question, question);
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

test('discussing a support request does not open the form', async () => {
  for (const question of ['Что будет, если я отправлю обращение?', 'Моё отправленное обращение исчезло.', 'Пока не отправляйте обращение.', 'Подскажите, как мне написать в поддержку?']) {
    assert.equal((await ask(question)).kind, 'generate', question);
  }
  assert.equal((await ask('Где найти раунд? Напишите в поддержку.')).kind, 'support');
});

test('navigation follow-ups and device details keep the reported problem available for support', async () => {
  const issue = 'В карточке турнира не открывается вкладка участников.';
  const where = 'Где это найти?';
  const answer = await ask(where, [issue], issue);
  assert.equal(answer.kind, 'generate');
  assert.ok(answer.sources.some(source => source.title.includes('турнирную таблицу')));
  assert.equal((await ask('Создайте обращение', [issue, where], answer.draftDescription)).draftDescription, issue);
  const detail = 'На телефоне в Chrome.';
  const diagnostic = await ask(detail, [issue], issue);
  assert.equal(diagnostic.draftDescription, issue + '\n' + detail);
  assert.equal((await ask('Создайте обращение', [issue, detail], diagnostic.draftDescription)).draftDescription, issue + '\n' + detail);
});
