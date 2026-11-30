const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSources } = require('../../src/portal-help/knowledge');
const { findGuide } = require('../../src/portal-help/search');

test('Russian and English paraphrases select the original localized guide', async () => {
  const examples = [
    ['ru', 'Где и когда пройдут ближайшие соревнования?', 'event-calendar'],
    ['ru', 'Как узнать, в каком клубе состоится следующий турнир?', 'event-calendar'],
    ['en', 'Are there any events near me this weekend?', 'event-calendar'],
    ['en', 'Where and when are tournaments held?', 'event-calendar'],
    ['ru', 'Потерял доступ к личному кабинету, как его вернуть?', 'password-recovery'],
    ['en', 'I can’t remember the password I used to log in.', 'password-recovery'],
    ['ru', 'Хочу принять участие в турнире. Куда подать заявку?', 'tournament-registration'],
    ['en', 'How do I sign my squad up for the event?', 'tournament-registration'],
    ['ru', 'С кем играю в следующем туре?', 'tournament-standings'],
    ['ru', 'В карточке турнира не открывается вкладка участников.', 'tournament-standings'],
    ['en', 'Where is the list of participants for this tournament?', 'tournament-standings'],
    ['ru', 'Куда пропала вкладка «Составы»?', 'tournament-standings'],
    ['en', 'Which table am I assigned to in this round?', 'tournament-standings'],
    ['ru', 'Хочу найти соперника для дружеской игры', 'challenge-player'],
    ['en', 'How can I invite another player to a game?', 'challenge-player'],
    ['ru', 'Как расставить команды по тирам и скачать картинку?', 'tier-list'],
    ['en', 'Can I download my tier-list on my phone?', 'tier-list'],
    ['ru', 'Где читать документацию по порталу?', 'portal'],
    ['en', 'Where are the release notes?', 'portal'],
    ['ru', 'Как отправить обращение в поддержку?', 'feedback'],
    ['en', 'How can I contact support?', 'feedback'],
    ['en', 'Where do I submit a ticket?', 'feedback'],
    ['ru', 'Где создать команду игроков для турнира?', 'player-teams'],
    ['ru', 'Как распечатать раскладки террейна на A4?', 'handouts'],
    ['en', 'Open the instructions for WTC Doubles in TTS', 'pairing-wtc-doubles-tts'],
    ['ru', 'Паринг WTC даблс за физическим столом', 'pairing-wtc-doubles-irl'],
    ['ru', 'Какой порядок для формата WTC 3 × 3?', 'pairing-wtc-3x3'],
    ['en', 'How does WTC Doubles pairing work?', 'captain-pairings']
  ];
  const sources = {
    ru: await loadSources({ locale: 'ru' }),
    en: await loadSources({ locale: 'en' })
  };
  for (const [locale, question, id] of examples) {
    const guide = sources[locale].find(source => source.id === id);
    assert.ok(guide, id);
    assert.deepEqual(await findGuide(null, locale, question), guide, question);
  }
});

test('each published guide can be opened by its current localized title', async () => {
  for (const locale of ['ru', 'en']) {
    const sources = await loadSources({ locale });
    for (const source of sources) {
      assert.deepEqual(await findGuide(null, locale, source.title), source);
    }
  }
});

test('generic tournament context and unrelated questions return no guide', async () => {
  for (const question of [
    'А что приготовить из еды для такого турнира?',
    'Какой фильм можно посмотреть перед турниром?',
    'What movie should I watch before the next tournament?',
    'Какой фильм можно посмотреть в клубе после турнира?',
    'Как найти партнёра после расставания?',
    'Where can we get dinner after the tournament?',
    'I need a ride to the event.',
    'У меня семейный кризис. Что мне делать?',
    'I am going through a personal crisis.',
    'Это про турнир.', 'Can you help me?', '', null
  ]) {
    assert.equal(await findGuide(null, 'ru', question), null, question || 'empty input');
  }
});
