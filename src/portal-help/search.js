const { loadSources } = require('./knowledge');

const event = 'турнир*|событи*|соревнован*|чемпионат*|мероприяти*|ивент*|tournament*|event*|competition*|championship*';
const round = 'раунд*|тур|тура|туре|туров|round*';
const game = 'игра|игру|игре|игры|игрой|сыграт*|поиграт*|матч*|парти*|поедин*|game*|match*';
const team = 'команд*|фракци*|состав*|team*|faction*|squad*|roster*';
const player = 'игрок*|участник*|соперник*|оппонент*|player*|opponent*|member*';
const pairing = 'паринг*|пейринг*|пэринг*|жеребьевк*|pairing*';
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

async function findGuide(_client, locale, text) {
  const normalized = typeof text === 'string' && normalize(text);
  if (!normalized) return null;
  const sources = await loadSources({ locale });
  const titleMatch = sources.find(source => normalize(source.title) === normalized);
  if (titleMatch) return titleMatch;

  const query = ' ' + normalized + ' ';
  const match = rules.find(rule => rule.alternatives.some(groups => groups.every(group => group.test(query))));
  return match ? sources.find(source => source.id === match.id) || null : null;
}

module.exports = { findGuide };
