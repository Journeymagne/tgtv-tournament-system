const { findGuide } = require('./search');

const MAX_ISSUE_LENGTH = 1200;
const replies = {
  ru: {
    clarify: 'Какой раздел KT Companion вы открыли и что хотите сделать?',
    off_topic: 'Я помогаю с KT Companion. О какой функции сайта вы хотите спросить?',
    support: 'Проверьте описание в форме «Написать в поддержку». Когда всё готово, нажмите «Отправить обращение».'
  },
  en: {
    clarify: 'Which part of KT Companion are you using, and what are you trying to do?',
    off_topic: 'I help with KT Companion. Which website feature would you like to ask about?',
    support: 'Review the description in the support form. When it is ready, select Send request.'
  }
};

// These phrases select the editable form. Only the separate, authenticated submit action writes feedback.
const contactRequest = /(?<![\p{L}\p{N}])(?:напиш[\p{L}]*|написать|свяж[\p{L}]*|связаться|созда[\p{L}]*|создать|завед[\p{L}]*|завести|оформ[\p{L}]*|откро[\p{L}]*|открыть|отправ[\p{L}]*|переда[\p{L}]*|сообщ[\p{L}]*|остав[\p{L}]*|contact|tell|notify|write|raise|file|open|create|send|submit|forward|report|give)\s+(?:[^.!?;:\n]{0,55}?\s+)?(?:техподдержк[\p{L}]*|поддержк[\p{L}]*|тикет[\p{L}]*|обращени[\p{L}]*|обратн[\p{L}]*\s+связ[\p{L}]*|support(?:\s+(?:team|request|ticket))?|ticket|feedback)(?![\p{L}\p{N}])/iu;
const contactOnly = /^(?:техподдержка|в поддержку|обратная связь|support|support ticket|feedback)[.!?]?$/iu;
const confirmation = /^(?:(?:да|хорошо|ладно|ок|yes|ok(?:ay)?)[,\s]+)?(?:отправ(?:ь(?:те)?|ляй(?:те)?|ить)|посылай(?:те)?|send|submit)(?:\s+(?:его|это|сейчас|обращение|уже|пожалуйста|it|that|now|please)){0,4}[.! ]*$/iu;
const howTo = /^(?:как\s|где\s|куда\s|how\s+(?:do|can|to|does)\s|where\s+(?:do|can|to)\s)/iu;
const referenceWords = new Set(('хочу пожалуйста прошу нужно срочно немедленно прямо сейчас это этот эту этому этой этим об по про на в с и из мою проблемы проблеме проблему вопросу вопрос поводу портала порталу сайта уже да '
  + 'i d would like to can could you please urgently now about regarding on for this that the issue problem site portal it immediately').split(/\s+/));
const issueScreen = /(?:сайт|портал|экран|раздел|кнопк|страниц|вкладк|профил|аккаунт|форм[аеыу]|website|portal|screen|button|page|tab\b|profile|account|form\b)/iu;
const symptom = /(?:ошибк|пропал|исчез|пуст|завис|слом|сбой|не\s+(?:работ|открыва|показ|сохран|уда[её]тся|вид|загружа)|error|missing|blank|broken|fail|disappear|doesn.t|cannot|can.t|won.t|not\s+(?:open|load|work|sav))/iu;
const followupDetail = /^(?:на (?:телефоне|компьютере|планшете)|в (?:chrome|safari|firefox|edge|браузере)|это (?:также|тоже) происходит|on (?:my |the )?(?:phone|mobile|desktop)|(?:it|this|the same issue) (?:also |still )?(?:happens|occurs)|in (?:chrome|safari|firefox|edge))(?:[ ,.!?]|$)/iu;
const navigationFollowup = /^(?:(?:а|и|and)\s+)?(?:где (?:это|его|е[её]) (?:найти|открыть)|как (?:туда попасть|это сделать)|where (?:is that|can i find (?:it|that))|how do i (?:open it|get there))[?!. ]*$/iu;

function clauses(text) {
  return text.split(/(?<=[.!?…])\s+|[;\n]+|,?\s+(?:и|а|но|and|but)\s+(?=(?:как|где|чт[о]|куда|како|почем|what|which|where|how))/iu)
    .map(part => part.trim()).filter(Boolean);
}
function hasDetails(text) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return words.some(word => !referenceWords.has(word));
}
function contactMatch(text) {
  return !howTo.test(text) && (contactRequest.exec(text) || contactOnly.exec(text));
}
function joinIssue(parts) {
  return [...new Set(parts.filter(Boolean))].join('\n').slice(0, MAX_ISSUE_LENGTH);
}

async function answerQuestion(client, { message, locale, history = [], previousIssue = '' }) {
  const fixed = (kind, draftDescription = '') => ({ kind, answer: replies[locale][kind], sources: [], draftDescription });
  const matches = async parts => {
    const results = [];
    for (const part of parts) {
      const guide = await findGuide(client, locale, part);
      if (guide || (issueScreen.test(part) && symptom.test(part))) results.push({ part, guide });
    }
    return results;
  };
  const priorIssue = async () => {
    // A change of subject clears the preceding issue. Skip only contact commands and confirmations.
    const turns = history.filter(text => !contactMatch(text) && !confirmation.test(text) && !navigationFollowup.test(text));
    const substantive = turns.at(-1);
    if (substantive && !followupDetail.test(substantive)) {
      const current = await matches(clauses(substantive));
      if (current.length) return joinIssue(current.map(hit => hit.part));
      return '';
    }
    const saved = await matches(clauses(previousIssue || (turns.length > 1 ? turns.at(-2) : '')));
    if (!saved.length) return '';
    const details = clauses(previousIssue).filter(part => followupDetail.test(part));
    return joinIssue([...saved.map(hit => hit.part), ...details, substantive]);
  };

  const contact = contactMatch(message);
  const confirming = confirmation.test(message) && (previousIssue || history.some(contactMatch));
  if (contact || confirming) {
    if (contact) {
      const rest = [
        message.slice(0, contact.index),
        message.slice(contact.index + contact[0].length).replace(/^[\s,:;–—-]*(?:(?:about|regarding|that|по поводу|о том, что)\s+)?/iu, '')
      ].flatMap(clauses).filter(hasDetails);
      if (rest.length) {
        const current = await matches(rest);
        return fixed('support', joinIssue(current.map(hit => hit.part)));
      }
    }
    return fixed('support', await priorIssue());
  }

  const current = await matches(clauses(message));
  const draftDescription = joinIssue(current.map(hit => hit.part));
  const guide = current.find(hit => hit.guide)?.guide;
  if (guide) return { kind: 'answer', answer: guide.text, sources: [{ title: guide.title, url: guide.url }], draftDescription };
  if (draftDescription) return fixed('clarify', draftDescription);
  if (navigationFollowup.test(message)) {
    const issue = await priorIssue();
    const earlier = issue && await findGuide(client, locale, issue);
    if (earlier) return { kind: 'answer', answer: earlier.text, sources: [{ title: earlier.title, url: earlier.url }], draftDescription: issue };
    return fixed('clarify');
  }
  if (followupDetail.test(message)) {
    const issue = await priorIssue();
    if (issue) return fixed('clarify', joinIssue([issue, message]));
  }
  return fixed('off_topic');
}

module.exports = { answerQuestion, MAX_ISSUE_LENGTH };
