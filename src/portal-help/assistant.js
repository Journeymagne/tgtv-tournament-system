const { findGuide, selectGuides } = require('./search');
const { buildPrompt } = require('./prompt');

const MAX_ISSUE_LENGTH = 1200;
const replies = {
  ru: {
    off_topic: 'Я помогаю с KT Companion. О какой функции сайта вы хотите спросить?',
    support: 'Проверьте описание в форме «Написать в поддержку». Когда всё готово, нажмите «Отправить обращение».'
  },
  en: {
    off_topic: 'I help with KT Companion. Which website feature would you like to ask about?',
    support: 'Review the description in the support form. When it is ready, select Send request.'
  }
};

// These phrases select the editable form. Only the separate, authenticated submit action writes feedback.
const contactRequest = /(?<![\p{L}\p{N}])(?:напиши(?:те)?|написать|свяжи(?:сь|тесь)|связаться|созда(?:й(?:те)?|ть)|заведи(?:те)?|завести|оформи(?:те|ть)?|открой(?:те)?|открыть|отправ(?:ь(?:те)?|ляй(?:те)?|ить)|переда(?:й(?:те)?|ть)|сообщи(?:те|ть)?|остав(?:ь(?:те)?|ить)|contact|tell|notify|write|raise|file|open|create|send|submit|forward|report|give)\s+(?:[^.!?;:\n]{0,55}?\s+)?(?:техподдержк[\p{L}]*|поддержк[\p{L}]*|тикет[\p{L}]*|обращени[\p{L}]*|обратн[\p{L}]*\s+связ[\p{L}]*|support(?:\s+(?:team|request|ticket))?|ticket|feedback)(?![\p{L}\p{N}])/iu;
const contactOnly = /^(?:техподдержка|в поддержку|обратная связь|support|support ticket|feedback)[.!?]?$/iu;
const confirmation = /^(?:(?:да|хорошо|ладно|ок|yes|ok(?:ay)?)[,\s]+)?(?:отправ(?:ь(?:те)?|ляй(?:те)?|ить)|посылай(?:те)?|send|submit)(?:\s+(?:его|это|сейчас|обращение|уже|пожалуйста|it|that|now|please)){0,4}[.! ]*$/iu;
const howTo = /^(?:(?:а|and)\s+)?(?:как|где|куда|что|когда|кто|почему|могу ли|можно ли|how|where|when|what|why|who|can i|could i)\s/iu;
const referenceWords = new Set(('хочу пожалуйста прошу нужно срочно немедленно прямо сейчас это этот эту этому этой этим об по про на в с и из мою проблемы проблеме проблему вопросу вопрос поводу портала порталу сайта уже да '
  + 'i d would like to can could you please urgently now about regarding on for this that the issue problem site portal it immediately').split(/\s+/));
const issueScreen = /(?:сайт|портал|экран|раздел|кнопк|страниц|вкладк|профил|аккаунт|форм[аеыу]|website|portal|screen|button|page|tab\b|profile|account|form\b)/iu;
const symptom = /(?:ошибк|пропал|исчез|пуст|завис|слом|сбой|не\s+(?:работ|открыва|показ|сохран|уда[её]тся|вид|загружа)|error|missing|blank|broken|fail|disappear|doesn.t|cannot|can.t|won.t|not\s+(?:open|load|work|sav))/iu;
const followupDetail = /^(?:на (?:телефоне|компьютере|планшете)|в (?:chrome|safari|firefox|edge|браузере)|это (?:также|тоже) происходит|on (?:my |the )?(?:phone|mobile|desktop)|(?:it|this|the same issue) (?:also |still )?(?:happens|occurs)|in (?:chrome|safari|firefox|edge))(?:[ ,.!?]|$)/iu;
const navigationFollowup = /^(?:(?:а|и|and)\s+)?(?:где (?:это|его|е[её]) (?:найти|открыть)|как (?:туда попасть|это сделать)|where (?:is that|can i find (?:it|that))|how do i (?:open it|get there))[?!. ]*$/iu;
const optionFollowup = /^(?:(?:вариант|option|the)\s+)?(?:перв(?:ое|ый)|втор(?:ое|ой)|трет(?:ье|ий)|first|second|third|[123])(?:\s+(?:вариант|one|option))?[. ,!?]*$/iu;
const clearlyUnrelated = /(?:приготовить (?:из еды|на ужин|на обед)|что (?:поесть|съесть)|какой фильм|кинокритик|(?:what|which) movie|(?:get|eat) dinner|a ride to|после расставания|семейный кризис|personal crisis|человек без сознания|(?:он|она) умирает|покончить с собой)/iu;

function clauses(text) {
  return text.split(/(?<=[.!?…])\s+|[;\n]+|,?\s+(?:и|а|но|and|but)\s+(?=(?:как|где|чт[о]|куда|како|почем|what|which|where|how))/iu)
    .map(part => part.trim()).filter(Boolean);
}
function hasDetails(text) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return words.some(word => !referenceWords.has(word));
}
function contactMatch(text) {
  for (const sentence of text.matchAll(/[^.!?;\n]+/gu)) {
    const part = sentence[0].trimStart();
    if (howTo.test(part)) continue;
    const match = contactRequest.exec(part) || contactOnly.exec(part);
    if (!match) continue;
    const prefix = part.slice(0, match.index);
    if (/(?:^|\s)(?:не(?: надо| нужно| следует)?|do not|don['’]?t|never|not to|как(?: мне| нам)?|how to)\s*$/iu.test(prefix)) continue;
    match.index += sentence.index + sentence[0].length - part.length;
    return match;
  }
  return null;
}
function joinIssue(parts) {
  return [...new Set(parts.filter(Boolean))].join('\n').slice(0, MAX_ISSUE_LENGTH);
}

function conversationTurns(history) {
  const turns = [];
  for (const item of history.slice(-4)) {
    const turn = typeof item === 'string' ? { role: 'user', content: item } : item;
    if (!['user', 'assistant'].includes(turn?.role) || typeof turn.content !== 'string') continue;
    turns.push({ role: turn.role, content: turn.content.slice(0, turn.role === 'assistant' ? 1200 : 800) });
  }
  return turns;
}

async function answerQuestion(client, { message, locale, history = [], previousIssue = '' }) {
  const fixed = (kind, draftDescription = '') => ({ kind, answer: replies[locale][kind], sources: [], draftDescription });
  const conversation = conversationTurns(history);
  const userHistory = conversation.filter(turn => turn.role === 'user').map(turn => turn.content);
  const issueParts = parts => parts.filter(part => !clearlyUnrelated.test(part) &&
    (findGuide(client, locale, part) || (issueScreen.test(part) && symptom.test(part))));
  const priorIssue = () => {
    // A new subject supersedes the previous issue. Only user turns describe it.
    const turns = userHistory.filter(text => !contactMatch(text) && !confirmation.test(text) && !navigationFollowup.test(text) && !optionFollowup.test(text));
    const substantive = turns.at(-1);
    if (substantive && !followupDetail.test(substantive)) {
      return joinIssue(issueParts(clauses(substantive)));
    }
    const saved = issueParts(clauses(previousIssue || (turns.length > 1 ? turns.at(-2) : '')));
    if (!saved.length) return '';
    const details = clauses(previousIssue).filter(part => followupDetail.test(part));
    return joinIssue([...saved, ...details, substantive]);
  };

  const contact = contactMatch(message);
  const confirming = confirmation.test(message) && (previousIssue || userHistory.some(contactMatch));
  if (contact || confirming) {
    if (contact) {
      const rest = [
        message.slice(0, contact.index),
        message.slice(contact.index + contact[0].length).replace(/^[\s,:;–—-]*(?:(?:about|regarding|that|по поводу|о том, что)\s+)?/iu, '')
      ].flatMap(clauses).filter(hasDetails);
      if (rest.length) {
        return fixed('support', joinIssue(issueParts(rest)));
      }
    }
    return fixed('support', priorIssue());
  }

  const parts = clauses(message);
  const scoped = parts.filter(part => !clearlyUnrelated.test(part));
  if (!scoped.length) return fixed('off_topic');
  const question = scoped.length === parts.length ? message : scoped.join(' ');
  let draftDescription = joinIssue(issueParts(scoped));
  if (followupDetail.test(message)) {
    const issue = priorIssue();
    if (issue) draftDescription = joinIssue([issue, message]);
  } else if (navigationFollowup.test(message) || optionFollowup.test(message)) {
    draftDescription = priorIssue();
  }

  const context = conversation.map(turn => turn.content);
  if (!context.length && previousIssue) context.push(priorIssue());
  const guides = selectGuides(locale, question, context);
  return { kind: 'generate', ...buildPrompt(locale, question, conversation, guides), draftDescription };
}

module.exports = { answerQuestion, MAX_ISSUE_LENGTH };
