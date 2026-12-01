const { loadSources } = require('./knowledge');

const event = 'турнир*|событи*|соревнован*|чемпионат*|мероприяти*|ивент*|tournament*|event*|competition*|championship*';
const round = 'раунд*|тур|тура|туре|туров|round*';
const game = 'игра|игру|игре|игры|игрой|сыграт*|поиграт*|матч*|парти*|поедин*|game*|match*';
const team = 'команд*|фракци*|состав*|team*|faction*|squad*|roster*';
const player = 'игрок*|участник*|соперник*|оппонент*|player*|opponent*|member*';
const pairing = 'паринг*|пейринг*|пэринг*|пэйринг*|жеребьевк*|pairing*|matchup*';
const pairOrMatchup = pairing + '|пар|пара|пары|пару|парах|парами|парам|pairs|match ups';
const undo = 'откат*|откач*|отмен*|сброс*|сбрас*|сброш*|заново|назад|вернут*|вернем*|возврат*|передел*|переигра*|пересоб*|перезапуст*|обнул*|undo*|undid|undone|roll* back|rollback*|revert*|reset*|restart*|redo*|go back|going back|went back|start over|take back|reverse*';
const step = 'последн* действи*|последн* шаг*|предыдущ* шаг*|один шаг|шаг назад|последн* выбор*|последн* ход*|last action|last step|previous step|one step|last choice|last pick|last move';
const recoveryIds = ['pairing-undo-step', 'pairing-reset-match', 'tournament-undo-round'];
const doubles = 'doubles|дабл*|двойк*|2x2|2v2';
const wtc = 'wtc|втц|втс';
const telegram = 'telegram|телеграм*|тг';
const account = 'аккаунт*|учетн*|кабинет*|профил*|account*|profile*';

// Each alternative requires every group in its row. A group contains either a
// distinctive name or closely related phrases. * matches the rest of one word.
// Specific tasks precede the more general screens that also mention them.
const rules = [
  ['password-recovery',
    ['парол*|доступ*|кабинет*|аккаунт*|password*|credential*|access|account', 'забы*|не помню|потеря*|утеря*|сброс*|восстанов*|вернуть доступ|forgot*|lost|recover*|reset*|cant remember|cannot remember|dont remember'],
    ['не могу войти|не удается войти|не получается войти|не могу зайти в аккаунт|не пускает в аккаунт|locked out|cant sign in|cannot sign in|cant log in|cannot log in|reset link']],
  ['telegram-link',
    [telegram, 'привяз*|привяж*|связать|подключ*|уведомлен*|link*|connect*|notif*']],
  ['telegram-mini-app',
    ['mini app*|miniapp*|мини приложен*|миниап*|миниприложен*'],
    ['в телеграм*|из телеграм*|через телеграм*|в telegram|в тг|from telegram|in telegram|inside telegram|on telegram|via telegram', 'турнир*|игр*|матч*|таблиц*|приложен*|game*|match*|tournament*|standings|app']],
  ['handouts',
    ['handout*|раскладк* террейн*|карт* расстановки|памятк* по террейну|terrain layout*|terrain reference*|killzone layout*'],
    ['террейн*|раскладк*|зон* боя|killzone*|terrain', 'печат*|распечат*|скача*|схем*|a4|а4|a5|а5|print*|pdf|download*']],
  ['pairing-undo-step', [undo, step]],
  ['tournament-undo-round', [undo, round]],
  ['pairing-reset-match', ['сброс*|сбрас*|сброш*|обнул*|reset*|restart*|start over', pairOrMatchup],
    [undo, 'командн* встреч*|паринг* встреч*|паринг* матч*|team match|one match|single match']],
  ['pairing-undo-step', [undo, pairOrMatchup]],
  ['pairing-wtc-doubles-tts', [wtc, doubles, 'tts|ттс|tabletop simulator|онлайн|online']],
  ['pairing-wtc-doubles-irl', [wtc, doubles, 'irl|ирл|вживую|очно|оффлайн|офлайн|физическ* стол*|за столом|in person|physical table*|offline']],
  ['pairing-sword-shield-classic',
    ['sword shield|shield sword|меч щит|щит меч|меч и щит|щит и меч'],
    [pairing, 'классическ*|classic']],
  ['pairing-manual-3x3',
    ['ручн* назначен*|ручн* паринг*|manual assignment*|manual pairing*'],
    ['3x3|3v3', 'вручную|ручн*|manual*']],
  ['pairing-wtc-3x3', [wtc, '3x3|3v3|тройки|троек|тройками|triples']],
  // WTC Doubles has different published instructions for TTS and IRL. The
  // match screen opens the right version when the question omits the venue.
  ['captain-pairings', [wtc, doubles]],
  ['pairing-doubles', [doubles, pairing], ['doubles 2x2|doubles 2v2']],
  ['tier-list',
    ['тирлист*|тир лист*|tier list*|tierlist*|по тирам|into tiers|in tiers'],
    [team, 'по силе|по уровням силы|по тиру|в тиры|by strength|by tier|into tier*']],
  ['dice-generator',
    ['dice generator|генератор кубик*|генератор кубов|custom dice|custom die|custom d6'],
    ['кубик*|куб|куба|d6|д6|dice|die', 'дизайн*|логотип*|развертк*|текстур*|грань|грани|нарисова*|для tts|layout|texture*|logo*|face*|design*|customi*|import*']],
  ['activation-tracker',
    ['activation tracker|трекер активац*|counteract|контрдейств*|каунтеракт*'],
    ['активац*|activation*', 'очеред*|поряд*|последовательн*|окн*|число|order|track*|sequence|count*|window*']],
  ['initiative',
    ['инициатив*|initiative', 'калькулятор*|брос*|переброс*|шанс*|сравн*|вероятност*|выигр*|calculator|roll*|odds|chance*|probabilit*|win*']],
  ['combat-calculator',
    ['combat lab|боевой калькулятор|кт калькулятор|combat calculator|duel simulator|симулятор дуэл*'],
    ['урон*|поврежден*|ранен*|стрельб*|ближн* бо*|дуэл*|damage|wound*|duel*|shooting', 'счита*|посчита*|рассчита*|вероятност*|шанс*|симул*|calculate*|odds|chance*|probabilit*|simulat*']],
  ['training',
    ['know thy kill team|know thy kt|тренажер*|банк вопрос*|мои ошибки|my mistakes|question bank|quiz*|викторин*'],
    ['трениров*|курс*|training|course*|practise|practice', 'ответ*|вопрос*|правил*|сложност*|ошибк*|прогресс*|answer*|question*|rule*|mistake*|progress|difficulty']],
  ['rules-faq',
    ['faq|фак по правилам|официальн* разъяснен*|решени* сообщества|community ruling*|official clarification*'],
    ['правил*|способност*|rule*|abilit*', 'разъясн*|трактовк*|толкован*|уточнен*|поиск*|clarif*|interpret*|ruling*|search*']],
  ['studio',
    ['кт студи*|kt studio|kill team studio|карточк* оперативник*|карточк* команд*|operative card*|datacard*|data card*|team card*'],
    ['студи*|studio|оперативник*|operative*', 'редактор*|экспорт*|карточк*|публикац*|черновик*|pdf|библиотек*|editor|export*|card*|library|publish*|draft*']],
  ['record-result',
    ['ввести результат|подтвержден* результат*|enter result|submit score*|report score*|record score*'],
    ['результат*|очк*|счет*|result*|point*|score*', 'введ*|ввод*|внести|занест*|запис*|сохран*|подтвер*|отправ*|исправ*|submit*|record*|enter*|confirm*|save*|review*|report*|correct*']],
  ['game-statistics',
    ['винрейт*|вин рейт*|процент побед|win rate*|winrate*|winning percentage'],
    ['tac op*|так оп*|тактическ* операци*|фракци*|kill team*|faction*', 'статистик*|частот*|часто|сравн*|stats|statistic*|frequency|how often|compare*']],
  ['player-rankings',
    ['лидерборд*|таблиц* лидер*|рейтинг игрок*|рейтинг команд*|mmr|leaderboard*|leader board*|player rating*|team ranking*|match history|истори* игр*'],
    ['игрок*|команд*|player*|team*', 'рейтинг*|ранг*|rating*|rankings|ranked']],
  ['organizer-first-round',
    ['созда* турнир*|созда* нов* турнир*|созда* командн* турнир*|созда* одиночн* турнир*|созда* сво* турнир*|create a tournament|create a new tournament|create an event|set up a tournament|set up an event|host a tournament|host an event'],
    [event, 'организова*|опубликов*|запуст* турнир*|черновик* турнир*|открыть регистрац*|открыть запись|начать турнир*|organize|organise|publish*|launch a tournament|accept entries|open registration|start the tournament'],
    ['перв* раунд*|перв* тур*|first round|round one', 'подготов*|сгенер*|запуст*|старт*|нача*|жеребьевк*|prepare*|generat*|launch*|start*']],
  ['tournament-registration',
    [event, 'регистрац*|зарегистр*|регистр*|записат*|записыв*|запиш*|заявк*|заяви*|присоедини*|участие|поучаствова*|участвова*|попасть|сыграть на|поиграть на|играть на|register*|registration|sign up|signup|sign me up|enrol*|join*|enter|participate|participating|participation|take part|get into|reserve a spot|play in'],
    ['регистрац* состав*|заявить состав|register roster|register my roster|sign my squad up|sign my team up|sign our team up']],
  ['player-teams',
    [team, 'пригласи*|приглашен*|позвать игрок*|созда* команд*|собрать команд*|join my team|join our team|invite*|invitation*|create a team|create my team|start a team|form a team']],
  ['challenge-player',
    ['отправ* вызов*|бросить вызов|принять вызов|входящ* вызов*|вызвать игрок*|вызвать соперник*|challenge a player|send a challenge|incoming challenge*|accept a challenge|friendly game*|дружеск* игр*|дружеск* матч*'],
    [player, game, 'пригласи*|позва*|дружеск*|invite*|challenge|friendly']],
  ['tournament-standings',
    ['standings|турнирн* таблиц*|таблиц* турнир*|турнирн* сетк*|вкладк* участник*|список участник*|participant* tab|list of participant*|participant* list|rosters tab|вкладк* состав*|мой соперник|my opponent|assigned table*|table assignment*'],
    ['с кем игра*|с кем я игра*|с кем мне игра*|с кем предстоит игра*|с кем я встречаюсь|против кого игра*|who am i playing|who do i play|who will i play|who am i paired|who am i facing|who am i up against|who will i face'],
    [event, 'участник*|соперник*|место|таблиц*|participant*|opponent*|placing*|table|roster*|fixture*', 'спис*|найти|посмотреть|где|кто|какое место|вкладк*|пуст*|список|list|tab|where|who|which|find|assigned|blank|empty'],
    [round, 'соперник*|противник*|оппонент*|стол*|пара|пары|встреч*|назнач*|opponent*|pair*|table*|fixture*|assigned']],
  ['challenge-player',
    ['соперник*|оппонент*|opponent*', 'найти|ищу|поиск*|подобра*|поиграт*|искать|знаком*|find|looking for|look for|meet|challenge'],
    ['партнер*|напарник*|partner*', game, 'найти|ищу|поиск*|подобра*|поиграт*|искать|find|looking for|meet'],
    ['ищу с кем сыграть|с кем можно сыграть|кого вызвать|someone to play|somebody to play|looking for a game']],
  ['captain-pairings', [pairing], ['капитан*|captain*', 'пар* соперник*|назнач* пар*|matchup*|assign opponent*']],
  ['event-calendar',
    ['календар*|calendar*|афиш* турнир*|расписани* турнир*|расписани* игр|event schedule*|tournament schedule*'],
    [event, 'по дат*|по город*|в моем город*|в нашем город*|в каком город*|в каких город*|в каком клуб*|в каких клуб*|дату|дата|даты|расписани*|местн* время|на выходных|в выходные|в эти выходные|поблизости|рядом со мной|weekend*|near me|nearby|in my city|by city|which city|what city|which club|what club|which venue|local time|what time|which day|what day|what date|the date|event date*|tournament date*|schedule*'],
    [event, 'город*|клуб*|адрес*|место|месяц*|city|cities|club*|venue*|month*', 'провод*|проход*|состои*|запланирова*|фильтр*|held|hosted|hold*|take place|taking place|scheduled|filter*'],
    [event, 'когда|где|котором часу|во сколько|when|where', 'пройд*|пройт*|состои*|состоя*|провод*|проход*|будет|будут|намеч*|начина*|начнет*|начнут*|held|happen*|take place|taking place|start*'],
    [event, 'ближайш*|предстоящ*|следующ*|очередн*|next|upcoming', 'когда|где|каки* турнир*|каки* событи*|каки* мероприяти*|како* ближайш*|ищу|узнать|найти|покаж*|when|where is|where are|are there|find|browse|show me'],
    ['когда турнир*|когда соревнован*|где проходит турнир*|где найти турнир*|где проводят игры|во сколько турнир*|when is the tournament|where is the tournament|where are the tournaments|where are tournaments']],
  ['feedback',
    ['обратн* связ*|написать в поддержк*|написать в техподдержк*|связаться с поддержк*|связаться с техподдержк*|служб* поддержк*|обращени* в поддержк*|сообщить об ошибк*|сообщить о баге|предложить улучшени*|feature request*|contact support|reach support|support ticket*|support request*|give feedback|send feedback|report a bug|report an issue|suggest an improvement'],
    ['обращени*|тикет*|ticket*', 'отправ*|подать|оформ*|составить|завести|созда*|написать|file|raise|submit|open|send|create']],
  ['account',
    ['войти на сайт|вход на сайт|личн* кабинет*|единый аккаунт|создать аккаунт|sign in|log in|login|create an account|create account|sign up for the site'],
    [account, 'вход*|войти|зайти|завести|созда*|регистр*|зарегистр*|входа|register*|registration|sign up|create*']],
  ['portal',
    ['документац*|documentation|док* портал*|док* сайт*|release notes|истори* обновлен*|журнал изменени*|changelog|главн* меню|главн* страниц*|обзор портал*|турнирн* систем*|main menu|home page|tournament system'],
    ['портал*|сайт*|kt companion|кт компаньон', 'раздел*|инструмент*|возможност*|что есть|что умеет|how to use|how do i use|what is|what does|tool*|feature*']]
].map(([id, ...alternatives]) => ({
  id,
  alternatives: alternatives.map(groups => groups.map(group =>
    new RegExp(' (?:' + group.replaceAll('*', '[^ ]*') + ') ', 'u')))
}));

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replaceAll('ё', 'е')
    .replace(/['’]/g, '').replace(/(\d)\s*[xх×]\s*(\d)/g, '$1x$2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const stopWords = new Set(('а без бы был была были в вам вас ваш все где для до его ее если есть еще же за и из или их к как какая какой когда кому куда ли мне могу можно мой мы на нам не него ну о об он она они от по под после при про раз с со так там тебе теперь то тут у уже хочу что чтобы это этот я '
  + 'a about after again all an and any are as at be before but by can could did do does for from has have how i if in into is it its me my of on or our should so than that the their them then there these they this to was we were what when where which who will with would you your').split(/\s+/));

function terms(text) {
  const result = new Set();
  for (const word of normalize(text).split(' ')) {
    if (word.length < 3 || stopWords.has(word)) continue;
    let stem = word;
    if (word.length > 4 && /^[а-я]+$/u.test(word)) {
      stem = word.replace(/(?:иями|ями|ами|ого|его|ому|ему|ыми|ими|иях|иям|ов|ев|ам|ям|ах|ях|ом|ем|ая|яя|ую|юю|ое|ее|ые|ие|ий|ый|ой|ых|их|ей|а|я|у|ю|е|ы|и)$/u, '');
    } else if (word.length > 4 && /^[a-z]+$/.test(word)) {
      stem = word.endsWith('ies') ? word.slice(0, -3) + 'y' : word.replace(/(?<!s)s$/, '');
    }
    result.add(stem);
  }
  return result;
}

const indexes = new Map();

function indexFor(locale) {
  if (indexes.has(locale)) return indexes.get(locale);
  const sources = loadSources({ locale });
  const byId = new Map(sources.map(source => [source.id, source]));
  const titles = new Map(sources.map(source => [normalize(source.title), source.id]));
  const frequency = new Map();
  const documents = sources.map(source => {
    const title = terms(source.title);
    const words = new Set([...title, ...terms(source.text)]);
    for (const word of words) frequency.set(word, (frequency.get(word) || 0) + 1);
    return { id: source.id, title, words };
  });
  const index = { byId, titles, documents, frequency };
  indexes.set(locale, index);
  return index;
}

function namedSources(index, text) {
  const normalized = normalize(text);
  if (!normalized) return [];
  const ids = new Set();
  const exact = index.titles.get(normalized);
  if (exact) ids.add(exact);
  const query = ' ' + normalized + ' ';
  for (const rule of rules) {
    if (rule.alternatives.some(groups => groups.every(group => group.test(query)))) ids.add(rule.id);
  }
  return [...ids];
}

// Term rarity keeps a specific label in the text of a guide useful even when
// the question does not match a known task or repeats none of its title.
function textMatches(index, text) {
  const words = terms(text);
  const matches = [];
  for (const doc of index.documents) {
    let score = 0;
    for (const word of words) {
      if (!doc.words.has(word)) continue;
      const rarity = Math.log2((1 + index.documents.length) / index.frequency.get(word));
      score += doc.title.has(word) ? 2 * rarity : rarity;
    }
    if (score >= 3) matches.push({ id: doc.id, score });
  }
  matches.sort((a, b) => b.score - a.score);
  return matches.map(match => match.id);
}

// A draft for a human support agent keeps only explicitly identified portal
// issues. Generation can consider the wider set of text and context matches.
function findGuide(_client, locale, text) {
  if (typeof text !== 'string') return null;
  const index = indexFor(locale);
  return index.byId.get(namedSources(index, text)[0]) || null;
}

function selectGuides(locale, question, context = []) {
  const index = indexFor(locale);
  const relevant = new Set();
  function addNamed(ids) {
    for (const id of ids) {
      relevant.add(id);
      // "Roll back pairings" can mean three different buttons. Give the writer
      // their scopes, prerequisites and consequences together.
      if (recoveryIds.includes(id)) recoveryIds.forEach(related => relevant.add(related));
    }
  }
  addNamed(namedSources(index, question));
  const words = textMatches(index, question);
  if (context.length) {
    // Keep strong matches from the new question ahead of the previous exchange.
    // A follow-up about "submitted scores" still needs the action it refers to.
    for (const id of words.slice(0, 2)) relevant.add(id);
    const lastExchange = context.slice(-2).join(' ');
    addNamed(namedSources(index, question + ' ' + lastExchange));
  }
  for (const id of words) relevant.add(id);
  if (context.length) {
    const history = context.join(' ');
    addNamed(namedSources(index, history));
    for (const id of textMatches(index, history)) relevant.add(id);
  }
  return [...relevant].map(id => index.byId.get(id)).filter(Boolean);
}

module.exports = { findGuide, selectGuides };
