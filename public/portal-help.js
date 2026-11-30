window.KTCompanion?.registerPortalHelp?.(function mountPortalHelp(accountId, sessionSignal, recheckSession) {
  'use strict';

  const copy = {
    ru: {
      title: 'Справка KT Companion', close: 'Закрыть', conversation: 'Переписка',
      welcome: 'Найдите инструкцию по KT Companion. Например, спросите, как записаться на турнир.',
      question: 'Ваш вопрос', send: 'Отправить вопрос', you: 'Вы', helper: 'Справка',
      thinking: 'Ищу ответ…', sources: 'Источники', newTab: 'Откроется в новой вкладке',
      unavailable: 'Поиск по руководству сейчас недоступен. Повторите вопрос или напишите в поддержку.',
      slowDown: 'Слишком много вопросов подряд. Повторите чуть позже.', retry: 'Повторить вопрос',
      contact: 'Написать в поддержку', feedback: 'Обращение в поддержку', back: 'Вернуться в чат',
      screen: 'Раздел портала', description: 'Описание проблемы', submit: 'Отправить обращение',
      sending: 'Отправляю…',
      feedbackError: 'Не удалось подтвердить отправку. Ваш текст остался в форме.',
      feedbackLimit: 'Достигнут лимит открытых обращений для вашего аккаунта.',
      feedbackWait: 'Слишком много запросов. Попробуйте отправить обращение позже.',
      receipt: 'Обращение №{id} отправлено в поддержку.'
    },
    en: {
      title: 'KT Companion help', close: 'Close', conversation: 'Conversation',
      welcome: 'Search the KT Companion guide. Try asking how to enter a tournament.',
      question: 'Your question', send: 'Send question', you: 'You', helper: 'Help',
      thinking: 'Looking for an answer…', sources: 'Sources', newTab: 'Opens in a new tab',
      unavailable: 'Guide search is unavailable. Retry your question or contact support.',
      slowDown: 'Too many questions in a row. Try again shortly.', retry: 'Retry question',
      contact: 'Contact support', feedback: 'Support request', back: 'Back to chat',
      screen: 'Portal section', description: 'Describe the issue', submit: 'Send request',
      sending: 'Sending…',
      feedbackError: 'We couldn’t confirm delivery. Your text is still in the form.',
      feedbackLimit: 'Your account has reached its limit for open support requests.',
      feedbackWait: 'Too many requests. Try sending this support request later.',
      receipt: 'Support request #{id} was sent.'
    }
  };
  const locale = () => (window.KTAppearance?.locale || document.documentElement.lang) === 'en' ? 'en' : 'ru';
  const t = key => copy[locale()][key];
  const root = document.createElement('div');
  root.id = 'portal-help';
  root.dataset.uiSkip = '';
  root.innerHTML = `
    <button class="help-trigger" type="button" data-help-label="title" aria-controls="portal-help-panel" aria-haspopup="dialog" aria-expanded="false">?</button>
    <section class="help-panel" id="portal-help-panel" role="dialog" aria-labelledby="portal-help-title" hidden>
      <header class="help-header">
        <h2 id="portal-help-title" tabindex="-1" data-help-text="title"></h2>
        <button class="help-close" type="button" data-help-label="close">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12m0-12L6 18"/></svg>
        </button>
      </header>
      <div class="help-chat">
        <div class="help-log" role="log" aria-live="polite" aria-relevant="additions text" data-help-label="conversation" tabindex="0">
          <p class="help-welcome" data-help-text="welcome"></p>
        </div>
        <div class="help-footer">
          <form class="help-composer">
            <textarea name="message" rows="1" maxlength="800" required data-help-label="question"></textarea>
            <button class="help-send" type="submit" data-help-label="send">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-7 7 7-7 7 7"/></svg>
            </button>
          </form>
          <button class="help-contact" type="button" data-help-text="contact"></button>
        </div>
      </div>
      <form class="help-feedback" hidden>
        <label><span data-help-text="screen"></span><input type="text" name="screen" maxlength="80" required></label>
        <label><span data-help-text="description"></span><textarea name="description" rows="4" maxlength="1200" required></textarea></label>
        <p class="help-feedback-status" role="status"></p>
        <button class="help-submit" type="button" data-help-text="submit"></button>
        <button class="help-back" type="button" data-help-text="back"></button>
      </form>
    </section>`;
  document.body.append(root);

  const find = selector => root.querySelector(selector);
  const trigger = find('.help-trigger'), panel = find('.help-panel'), heading = find('h2');
  const chat = find('.help-chat'), log = find('.help-log'), composer = find('.help-composer');
  const question = composer.elements.message, send = find('.help-send');
  const feedback = find('.help-feedback'), { screen, description } = feedback.elements;
  const submit = find('.help-submit'), back = find('.help-back');
  const feedbackStatus = find('.help-feedback-status');
  const previousQuestions = [];
  const kinds = new Set(['answer', 'clarify', 'off_topic', 'unsupported', 'support']);
  let asking = false, submitting = false, editedDraft = false;
  let suggestedDescription = '', latestTurn = null;

  function setText(element, key) {
    element.dataset.helpText = key;
    element.textContent = t(key);
  }
  function localize() {
    root.querySelectorAll('[data-help-text]').forEach(element => { element.textContent = t(element.dataset.helpText); });
    root.querySelectorAll('[data-help-label]').forEach(element => {
      const label = t(element.dataset.helpLabel);
      element.setAttribute('aria-label', label);
      if (element.tagName === 'BUTTON') element.title = label;
    });
    root.querySelectorAll('[data-help-receipt]').forEach(element => {
      element.textContent = t('receipt').replace('{id}', element.dataset.helpReceipt);
    });
    root.querySelectorAll('.help-sources a').forEach(link => { link.title = t('newTab'); });
    question.placeholder = t('question');
  }
  function updateControls() {
    send.disabled = asking || !question.value.trim();
    root.querySelectorAll('.help-retry').forEach(button => { button.disabled = asking; });
    submit.disabled = submitting || !screen.value.trim() || !description.value.trim();
    back.disabled = submitting;
    screen.readOnly = description.readOnly = submitting;
    setText(submit, submitting ? 'sending' : 'submit');
  }
  function scrollLog() { log.scrollTop = log.scrollHeight; }
  function fitViewport() {
    const view = window.visualViewport;
    if (!view || panel.hidden) return;
    root.style.setProperty('--help-view-height', view.height + 'px');
    root.style.setProperty('--help-keyboard', Math.max(0, window.innerHeight - view.height - view.offsetTop) + 'px');
  }
  function focusPanel() {
    const target = window.matchMedia('(pointer: coarse)').matches ? heading : feedback.hidden ? question : description;
    target.focus({ preventScroll: true });
  }
  function setOpen(open, refocus = true) {
    panel.hidden = !open;
    root.classList.toggle('is-open', open);
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      fitViewport();
      scrollLog();
      focusPanel();
    } else {
      root.style.removeProperty('--help-keyboard');
      if (refocus) trigger.focus({ preventScroll: true });
    }
  }
  function showChat() {
    feedback.hidden = true;
    chat.hidden = false;
    setText(heading, 'title');
    if (!panel.hidden) { scrollLog(); focusPanel(); }
  }
  function showFeedback() {
    if (!editedDraft) {
      const pageHeading = document.querySelector('main h1, #app h1');
      const pageTitle = pageHeading?.textContent.trim() || pageHeading?.querySelector('img[alt]')?.alt.trim();
      const sectionTitle = document.querySelector('.companion-service-tool')?.textContent.trim();
      screen.value = (pageTitle || sectionTitle || document.title).slice(0, 80);
      description.value = question.value.trim() || suggestedDescription;
    }
    feedback.hidden = false;
    chat.hidden = true;
    setText(heading, 'feedback');
    updateControls();
    if (!panel.hidden) focusPanel();
  }

  async function post(path, body, timeoutMs = 35000) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    sessionSignal.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, timeoutMs);
    try {
      const response = await fetch(path, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: controller.signal
      });
      const data = await response.json().catch(() => null);
      if (!sessionSignal.aborted && (response.status === 401 || response.status === 403 ||
          (response.status === 409 && data?.code === 'account_changed'))) recheckSession();
      return { status: response.status, data };
    } finally {
      clearTimeout(timeout);
      sessionSignal.removeEventListener('abort', abort);
    }
  }

  // The server chooses citations from its catalogue. Accept only portal page paths.
  const sourcePages = new Set(['/account', '/account-email.html', '/miniapp']);
  for (const service of ['home', 'tournament', 'studio', 'dice', 'combat', 'faq', 'training', 'tierlist', 'tracker', 'initiative']) {
    sourcePages.add(new URL(window.KTCompanion.serviceUrl(service)).pathname);
  }
  function sourcePath(value) {
    if (typeof value !== 'string' || !/^\/(?!\/)/.test(value) || /[\\\s]/.test(value)) return null;
    try {
      const url = new URL(value, location.origin);
      if (url.origin === location.origin && !url.search && sourcePages.has(url.pathname)) return url.href;
    } catch {}
    return null;
  }
  function showSources(reply, sources) {
    const list = document.createElement('ul');
    for (const source of sources) {
      const href = sourcePath(source?.url);
      if (!href || typeof source.title !== 'string' || !source.title.trim()) continue;
      const item = document.createElement('li'), link = document.createElement('a');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = t('newTab');
      link.textContent = source.title;
      item.append(link);
      list.append(item);
    }
    if (!list.childElementCount) return;
    const block = document.createElement('div'), label = document.createElement('span');
    block.className = 'help-sources';
    setText(label, 'sources');
    block.append(label, list);
    reply.append(block);
  }
  function addMessage(author) {
    const row = document.createElement('div'), name = document.createElement('span'), body = document.createElement('div');
    row.className = 'help-message help-' + author;
    name.className = 'help-author';
    body.className = 'help-body';
    setText(name, author);
    row.append(name, body);
    log.append(row);
    return body;
  }
  async function ask(turn) {
    if (asking || sessionSignal.aborted) return;
    asking = true;
    const language = locale();
    const { reply } = turn;
    if (reply.contains(document.activeElement)) question.focus({ preventScroll: true });
    const status = document.createElement('p');
    setText(status, 'thinking');
    reply.replaceChildren(status);
    updateControls();
    scrollLog();
    let errorKey = 'unavailable';
    try {
      const request = { message: turn.message, locale: language, history: turn.history, expectedAccountId: accountId };
      if (turn.previousIssue) request.previousIssue = turn.previousIssue;
      const { status: code, data } = await post('/api/account/portal-help', request, 48000);
      if (sessionSignal.aborted) return;
      if (code === 429) errorKey = 'slowDown';
      if (code !== 200 || !kinds.has(data?.kind) || typeof data.answer !== 'string' || !data.answer.trim() || !Array.isArray(data.sources)) {
        throw Error();
      }
      const answer = document.createElement('p');
      answer.lang = language;
      answer.textContent = data.answer;
      reply.replaceChildren(answer);
      showSources(reply, data.sources);
      if (turn === latestTurn) {
        suggestedDescription = typeof data.draftDescription === 'string' ? data.draftDescription.slice(0, description.maxLength) : '';
        if (!editedDraft && !submitting && !question.value.trim()) {
          if (!feedback.hidden) description.value = suggestedDescription;
          else if (data.kind === 'support' && !panel.hidden) showFeedback();
        }
      }
    } catch {
      if (sessionSignal.aborted) return;
      setText(status, errorKey);
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'help-retry';
      setText(retry, 'retry');
      retry.addEventListener('click', () => { void ask(turn); });
      reply.append(retry);
    } finally {
      if (!sessionSignal.aborted) {
        asking = false;
        updateControls();
        scrollLog();
      }
    }
  }

  composer.addEventListener('submit', event => {
    event.preventDefault();
    const message = question.value.trim();
    if (sessionSignal.aborted || asking || !message || message.length > question.maxLength) return;
    const history = previousQuestions.slice();
    previousQuestions.push(message);
    if (previousQuestions.length > 2) previousQuestions.shift();
    addMessage('you').textContent = message;
    const reply = addMessage('helper');
    question.value = '';
    latestTurn = { message, history, previousIssue: suggestedDescription, reply };
    suggestedDescription = '';
    void ask(latestTurn);
  });
  question.addEventListener('input', updateControls);
  let pendingFeedback = null;
  feedback.addEventListener('input', () => {
    editedDraft = true;
    feedbackStatus.replaceChildren();
    delete feedbackStatus.dataset.helpText;
    updateControls();
  });
  // Only activating the send button submits the editable support request.
  feedback.addEventListener('submit', event => event.preventDefault());
  submit.addEventListener('click', async () => {
    if (sessionSignal.aborted || submitting || feedback.hidden || !feedback.reportValidity()) return;
    const body = { screen: screen.value.trim(), description: description.value.trim() };
    if (!body.screen || !body.description || body.screen.length > 80 || body.description.length > 1200) return;
    submitting = true;
    feedbackStatus.replaceChildren();
    delete feedbackStatus.dataset.helpText;
    updateControls();
    try {
      if (!pendingFeedback || pendingFeedback.screen !== body.screen || pendingFeedback.description !== body.description) {
        pendingFeedback = { ...body, clientRequestId: crypto.randomUUID() };
      }
      const { status, data } = await post('/api/account/portal-help/feedback', { ...pendingFeedback, expectedAccountId: accountId });
      if (sessionSignal.aborted) return;
      const id = data?.feedback?.id;
      if (status !== 201 || !['string', 'number'].includes(typeof id) || !/^[1-9]\d*$/.test(String(id))) {
        setText(feedbackStatus, status === 409 && data?.quota?.key === 'feedbackOpen' ? 'feedbackLimit' : status === 429 ? 'feedbackWait' : 'feedbackError');
        return;
      }
      const receipt = document.createElement('p');
      receipt.className = 'help-receipt';
      receipt.tabIndex = -1;
      receipt.dataset.helpReceipt = String(id);
      receipt.textContent = t('receipt').replace('{id}', String(id));
      log.append(receipt);
      pendingFeedback = null;
      latestTurn = null;
      suggestedDescription = '';
      previousQuestions.length = 0;
      feedback.reset();
      editedDraft = false;
      showChat();
      if (!panel.hidden) receipt.focus({ preventScroll: true });
    } catch {
      if (!sessionSignal.aborted) setText(feedbackStatus, 'feedbackError');
    } finally {
      if (!sessionSignal.aborted) {
        submitting = false;
        updateControls();
      }
    }
  });

  sessionSignal.addEventListener('abort', () => {
    const hadFocus = root.contains(document.activeElement);
    root.remove();
    pendingFeedback = null;
    latestTurn = null;
    suggestedDescription = '';
    previousQuestions.length = 0;
    question.value = '';
    feedback.reset();
    log.replaceChildren();
    if (hadFocus) document.querySelector('.companion-service-link')?.focus({ preventScroll: true });
  }, { once: true });
  trigger.addEventListener('click', () => setOpen(panel.hidden));
  find('.help-close').addEventListener('click', () => setOpen(false));
  find('.help-contact').addEventListener('click', showFeedback);
  back.addEventListener('click', showChat);
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  });
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !root.contains(event.target)) setOpen(false, false);
  }, { signal: sessionSignal });
  window.visualViewport?.addEventListener('resize', fitViewport, { signal: sessionSignal });
  window.visualViewport?.addEventListener('scroll', fitViewport, { signal: sessionSignal });
  window.addEventListener('kt:locale', localize, { signal: sessionSignal });
  localize();
  updateControls();
});
