window.KTCompanion?.registerPortalHelp?.(function mountPortalHelp(accountId, sessionSignal, recheckSession, canManage) {
  'use strict';

  const copy = {
    ru: {
      shared: 'Общая модель · Нидерланды', sharedUrl: 'Базовый URL API', sharedStyle: 'Формат API',
      sharedOn: 'Общая модель включена для администраторов.', sharedOff: 'Общая модель выключена.',
      sharedKeep: 'Оставить сохранённый ключ', sharedTest: 'Проверить подключение',
      sharedSave: 'Проверить и включить', sharedDisable: 'Отключить общую модель',
      sharedHint: 'Ключ хранится на сервере в Нидерландах. Проверьте адрес получателя. Каждая проверка отправляет один запрос и может быть платной.',
      sharedWait: 'Выполняю запрос…', sharedPassed: 'Проверка прошла. Для сохранения нажмите «Проверить и включить».',
      sharedSaved: 'Настройки сохранены. Модель включена.', invalidProfile: 'Проверьте HTTPS-адрес, модель и ключ. Для нового адреса введите ключ заново.',
      sharedError: 'Не удалось выполнить запрос. Проверьте доступ к серверу, адрес API, модель и ключ.',
      title: 'Справка KT Companion', close: 'Закрыть', conversation: 'Переписка',
      welcome: 'Задайте вопрос о KT Companion. Например, как записаться на турнир?',
      question: 'Ваш вопрос', send: 'Отправить вопрос', you: 'Вы', helper: 'Справка',
      thinking: 'Готовлю ответ…', sources: 'Источники', newTab: 'Откроется в новой вкладке',
      unavailable: 'Справка сейчас недоступна. Повторите вопрос или напишите в поддержку.',
      slowDown: 'Слишком много вопросов подряд. Повторите чуть позже.', retry: 'Повторить вопрос',
      models: 'Настройки модели', provider: 'Провайдер', official: 'Модель KT Companion · Нидерланды', personal: 'Свой OpenAI-совместимый API',
      accessChecking: 'Проверяю доступность модели для вашего подключения…', accessReady: 'Модель доступна для вашего подключения.',
      regionUnavailable: 'Региональная проверка не подтвердила доступ к модели. Подключите независимого провайдера со своим ключом.',
      officialUnavailable: 'Не удалось подключиться к модели через KT Companion. Повторите позже или выберите своего провайдера.',
      attribution: 'Геолокация от DB-IP', endpoint: 'Базовый URL API или адрес chat/completions', model: 'Название модели', key: 'API-ключ провайдера',
      useExample: 'Подставить пример DeepSeek', recipient: 'Ключ, вопрос, контекст диалога и выдержки из справки получит {host}.',
      activeProvider: 'Модель отвечает через {host}.',
      keyScope: 'Обновление вкладки и выход из аккаунта очищают ключ.', keyKept: 'Ключ уже введён в этой вкладке',
      apply: 'Применить', applyRetry: 'Применить и повторить вопрос',
      invalidEndpoint: 'Укажите публичный HTTPS-адрес независимого API без логина, параметров запроса и фрагмента.',
      invalidModel: 'Введите название модели из кабинета провайдера.', invalidKey: 'Введите API-ключ выбранного провайдера.',
      officialKey: 'Это ключ OpenAI. Для этого адреса нужен ключ независимого провайдера.',
      privateText: 'Уберите API-ключ из текста перед отправкой. Для ключа есть отдельное поле в настройках модели.',
      providerSetup: 'Для ответа нужен подключённый провайдер. В настройках укажите адрес API, модель и ключ.',
      providerChanged: 'Настройки модели изменились. Повторите вопрос с выбранным провайдером.',
      providerLimit: 'Провайдер ограничил частоту запросов. Повторите вопрос позже.',
      officialAuth: 'Разрешение на запрос к модели истекло или отклонено. Повторите вопрос, чтобы получить новое.',
      providerAuth: 'Провайдер отклонил API-ключ. Проверьте ключ и доступ к модели.',
      providerBalance: 'Провайдер отклонил оплату запроса. Проверьте баланс или выберите другую модель.',
      providerModel: 'Провайдер отклонил запрос. Проверьте адрес API, формат запроса и название модели.',
      providerNetwork: 'Не удалось связаться с API. Проверьте адрес и соединение. Для работы из браузера провайдеру нужно разрешить CORS для {origin}, метода POST и заголовков Authorization и Content-Type.',
      providerTimeout: 'Модель не успела ответить. Повторите вопрос или смените провайдера.',
      providerUnavailable: 'Сейчас провайдер недоступен. Повторите вопрос позже или выберите другой API.',
      invalidReply: 'Модель вернула ответ, который не удалось проверить. Повторите вопрос или смените модель.',
      clarify: 'Какой раздел KT Companion вы открыли и что хотите сделать?',
      off_topic: 'Я помогаю с KT Companion. О какой функции сайта вы хотите спросить?',
      contact: 'Написать в поддержку', feedback: 'Обращение в поддержку', back: 'Вернуться в чат',
      screen: 'Раздел портала', description: 'Описание проблемы', submit: 'Отправить обращение',
      sending: 'Отправляю…',
      feedbackError: 'Не удалось подтвердить отправку. Ваш текст остался в форме.',
      feedbackLimit: 'Достигнут лимит открытых обращений для вашего аккаунта.',
      feedbackWait: 'Слишком много запросов. Попробуйте отправить обращение позже.',
      receipt: 'Обращение №{id} отправлено в поддержку.'
    },
    en: {
      shared: 'Shared model · Netherlands', sharedUrl: 'API base URL', sharedStyle: 'API format',
      sharedOn: 'Shared model enabled for administrators.', sharedOff: 'Shared model disabled.',
      sharedKeep: 'Keep the saved key', sharedTest: 'Test connection', sharedSave: 'Test and enable', sharedDisable: 'Disable shared model',
      sharedHint: 'The key is stored on the Dutch server. Verify the destination. Each test sends one request and may incur charges.',
      sharedWait: 'Processing…', sharedPassed: 'Test passed. Select Test and enable to save.',
      sharedSaved: 'Settings saved. Model enabled.', invalidProfile: 'Check the HTTPS URL, model and key. Enter a new key if the address changed.',
      sharedError: 'Request failed. Check server access, API URL, model and key.',
      title: 'KT Companion help', close: 'Close', conversation: 'Conversation',
      welcome: 'Ask a question about KT Companion. For example, how do I enter a tournament?',
      question: 'Your question', send: 'Send question', you: 'You', helper: 'Help',
      thinking: 'Preparing an answer…', sources: 'Sources', newTab: 'Opens in a new tab',
      unavailable: 'Help is unavailable. Retry your question or contact support.',
      slowDown: 'Too many questions in a row. Try again shortly.', retry: 'Retry question',
      models: 'Model settings', provider: 'Provider', official: 'KT Companion model · Netherlands', personal: 'My OpenAI-compatible API',
      accessChecking: 'Checking model availability for your connection…', accessReady: 'The model is available on your connection.',
      regionUnavailable: 'The regional check could not confirm model access. Connect an independent provider with your own key.',
      officialUnavailable: 'KT Companion could not connect to the model. Try again later or choose your own provider.',
      attribution: 'IP Geolocation by DB-IP', endpoint: 'API base URL or chat/completions endpoint', model: 'Model name', key: 'Provider API key',
      useExample: 'Use DeepSeek example', recipient: 'Your key, question, conversation context and guide excerpts will go to {host}.',
      activeProvider: 'Answers are generated by {host}.',
      keyScope: 'Refreshing this tab or signing out clears the key.', keyKept: 'A key is already set for this tab',
      apply: 'Apply', applyRetry: 'Apply and retry question',
      invalidEndpoint: 'Enter the public HTTPS URL of an independent API, without login details, a query string or a fragment.',
      invalidModel: 'Enter the model name from your provider’s dashboard.', invalidKey: 'Enter the API key issued by this provider.',
      officialKey: 'This is an OpenAI key. This endpoint needs a key from your independent provider.',
      privateText: 'Remove the API key from the text before sending. Enter your key in model settings.',
      providerSetup: 'Connect a provider to get an answer. Enter the API URL, model and key in model settings.',
      providerChanged: 'Model settings changed. Retry your question with the selected provider.',
      providerLimit: 'The provider has limited the request rate. Try again later.',
      officialAuth: 'The model request authorization expired or was rejected. Retry your question to renew it.',
      providerAuth: 'The provider rejected the API key. Check the key and your access to the model.',
      providerBalance: 'The provider declined payment for the request. Check your balance or choose another model.',
      providerModel: 'The provider rejected the request. Check the API endpoint, request format and model name.',
      providerNetwork: 'The API could not be reached. Check the URL and connection. For browser access the provider must allow CORS for {origin}, the POST method and the Authorization and Content-Type headers.',
      providerTimeout: 'The model timed out. Retry your question or choose another provider.',
      providerUnavailable: 'The provider is unavailable. Try again later or choose another API.',
      invalidReply: 'The model returned an answer that could not be verified. Retry your question or choose another model.',
      clarify: 'Which part of KT Companion are you using, and what are you trying to do?',
      off_topic: 'I help with KT Companion. Which website feature would you like to ask about?',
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
  const t = key => copy[locale()][key].replace('{origin}', location.origin);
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
          <p class="help-active-provider" hidden></p>
          <form class="help-composer">
            <textarea name="message" rows="1" maxlength="800" required data-help-label="question"></textarea>
            <button class="help-send" type="submit" data-help-label="send">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-7 7 7-7 7 7"/></svg>
            </button>
          </form>
          <div class="help-actions">
            <button class="help-contact" type="button" data-help-text="contact"></button>
            <button class="help-model-open" type="button" data-help-text="models"></button>
          </div>
        </div>
      </div>
      <div class="help-model-settings" hidden>
        <details class="help-shared" hidden>
          <summary data-help-text="shared"></summary>
          <div class="help-shared-body">
            <p class="help-shared-state"></p>
            <label><span data-help-text="sharedUrl"></span><input class="help-shared-url" type="url" maxlength="512" autocomplete="off" spellcheck="false" placeholder="https://api.openai.com/v1"></label>
            <label><span data-help-text="sharedStyle"></span><select class="help-shared-style">
              <option value="responses">Responses</option>
              <option value="chat_completions">Chat Completions</option>
            </select></label>
            <label><span data-help-text="model"></span><input class="help-shared-model" maxlength="200" autocomplete="off" spellcheck="false" autocapitalize="none"></label>
            <label><span data-help-text="key"></span><input class="help-shared-key" type="password" maxlength="2048" autocomplete="new-password" spellcheck="false" autocapitalize="none"></label>
            <p data-help-text="sharedHint"></p>
            <p class="help-shared-result" role="status"></p>
            <button type="button" data-action="test" data-help-text="sharedTest"></button>
            <button type="button" data-action="save" data-help-text="sharedSave"></button>
            <button type="button" data-action="disable" data-help-text="sharedDisable"></button>
          </div>
        </details>
        <label><span data-help-text="provider"></span><select class="help-provider">
          <option value="official" data-help-text="official"></option><option value="personal" data-help-text="personal"></option>
        </select></label>
        <div class="help-availability"><p class="help-access" role="status"></p>
          <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" data-help-text="attribution"></a>
        </div>
        <div class="help-personal" hidden>
          <label><span data-help-text="endpoint"></span><input class="help-endpoint" type="url" maxlength="1024" autocomplete="off" spellcheck="false" placeholder="https://api.deepseek.com"></label>
          <button type="button" class="help-example" data-help-text="useExample"></button>
          <label><span data-help-text="model"></span><input class="help-model-name" type="text" maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="deepseek-flash"></label>
          <p class="help-recipient" id="portal-help-recipient" hidden></p>
          <label><span data-help-text="key"></span><input class="help-key" type="password" maxlength="2048" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="portal-help-recipient portal-help-key-scope"></label>
          <p id="portal-help-key-scope" data-help-text="keyScope"></p>
        </div>
        <p class="help-model-error" role="status"></p>
        <button class="help-model-apply" type="button" data-help-text="apply"></button>
        <button class="help-model-back" type="button" data-help-text="back"></button>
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
  const settings = find('.help-model-settings'), provider = find('.help-provider'), personal = find('.help-personal');
  const endpoint = find('.help-endpoint'), model = find('.help-model-name'), keyInput = find('.help-key');
  const recipient = find('.help-recipient'), accessStatus = find('.help-access'), modelError = find('.help-model-error');
  const applyModel = find('.help-model-apply');
  const recentTurns = [];
  const fixedKinds = new Set(['clarify', 'off_topic', 'support']);
  const providerRequests = new Map();
  let worker = null, workerRequestId = 0, providerRevision = 0;
  let configuredHost = '', applying = false, settingsTurn = null, accessCheck = 0;
  let asking = false, submitting = false, editedDraft = false;
  let suggestedDescription = '', latestTurn = null;

  const shared = find('.help-shared'), sharedKey = find('.help-shared-key');
  if (canManage) {
    shared.hidden = false;
    const address = find('.help-shared-url'), style = find('.help-shared-style');
    const name = find('.help-shared-model'), result = find('.help-shared-result');
    const fields = shared.querySelectorAll('input, select, button');
    let saved = null, busy = false;
    function refresh() {
      const reuse = saved?.configured && address.value.trim() === saved.baseUrl;
      sharedKey.placeholder = reuse ? t('sharedKeep') : '';
      for (const field of fields) {
        field.disabled = busy || (!saved && field.tagName === 'BUTTON');
        if (field.dataset.action === 'disable') field.hidden = !saved?.enabled;
        else if (field.dataset.action) field.disabled ||= !address.value.trim() || !name.value.trim() || (!reuse && !sharedKey.value.trim());
      }
    }
    async function manage(action) {
      if (busy || sessionSignal.aborted) return;
      busy = true;
      if (action === 'read') {
        saved = null;
        clearText(find('.help-shared-state'));
      }
      refresh();
      setText(result, 'sharedWait');
      try {
        const details = {};
        if (action === 'test' || action === 'save') {
          details.profile = { baseUrl: address.value.trim(), style: style.value, model: name.value.trim(), apiKey: sharedKey.value.trim() };
        }
        const { status, data } = await post('/api/account/portal-help/settings-grant', { action, expectedAccountId: accountId });
        if (status !== 200 || !data?.grant || sessionSignal.aborted || !shared.open) throw Error('sharedError');
        const response = await callProvider('settings', { grant: data.grant, ...details });
        if (action === 'test') {
          setText(result, 'sharedPassed');
          return;
        }
        saved = response;
        sharedKey.value = '';
        address.value = saved.baseUrl;
        name.value = saved.model;
        style.value = saved.style;
        setText(find('.help-shared-state'), saved.enabled ? 'sharedOn' : 'sharedOff');
        clearText(result);
        if (action === 'save') {
          setText(result, 'sharedSaved');
          provider.value = 'official';
          forgetProvider();
          void checkAccess();
        } else if (action === 'disable') offerPersonal('officialUnavailable');
      } catch (error) {
        setText(result, ['invalidReply', 'providerLimit', 'providerTimeout', 'regionUnavailable', 'invalidProfile',
          'providerAuth', 'providerBalance', 'providerModel'].includes(error.message) ? error.message : 'sharedError');
      } finally {
        busy = false;
        refresh();
      }
    }
    shared.addEventListener('toggle', () => {
      if (shared.open) {
        accessCheck++;
        if (accessStatus.dataset.helpText === 'accessChecking') clearText(accessStatus);
        void manage('read');
      } else {
        sharedKey.value = '';
        if (!settings.hidden && !panel.hidden && provider.value === 'official') void checkAccess();
      }
    });
    shared.addEventListener('input', event => {
      if (event.target === address) sharedKey.value = '';
      clearText(result);
      refresh();
    });
    shared.querySelectorAll('button').forEach(button => button.addEventListener('click', () => void manage(button.dataset.action)));
    refresh();
  }

  function setText(element, key) {
    element.dataset.helpText = key;
    element.textContent = t(key);
  }
  function clearText(element) {
    delete element.dataset.helpText;
    element.replaceChildren();
  }
  function updateRecipient() {
    let host = '';
    try {
      const url = new URL(endpoint.value.trim());
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) host = url.host;
    } catch {}
    recipient.textContent = host ? t('recipient').replace('{host}', host) : '';
    recipient.hidden = !host;
    keyInput.placeholder = configuredHost ? t('keyKept') : '';
    const active = find('.help-active-provider');
    active.hidden = !configuredHost;
    active.textContent = configuredHost ? t('activeProvider').replace('{host}', configuredHost) : '';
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
    updateRecipient();
  }
  function updateControls() {
    send.disabled = asking || !question.value.trim();
    root.querySelectorAll('.help-retry, .help-configure').forEach(button => { button.disabled = asking; });
    submit.disabled = submitting || !screen.value.trim() || !description.value.trim();
    back.disabled = submitting;
    screen.readOnly = description.readOnly = submitting;
    setText(submit, submitting ? 'sending' : 'submit');
    personal.hidden = provider.value !== 'personal';
    applyModel.disabled = applying || (!personal.hidden && (!endpoint.value.trim() || !model.value.trim() || (!keyInput.value && !configuredHost)));
    setText(applyModel, settingsTurn ? 'applyRetry' : 'apply');
  }
  function scrollLog() { log.scrollTop = log.scrollHeight; }
  function fitViewport() {
    const view = window.visualViewport;
    if (!view || panel.hidden) return;
    root.style.setProperty('--help-view-height', view.height + 'px');
    root.style.setProperty('--help-keyboard', Math.max(0, window.innerHeight - view.height - view.offsetTop) + 'px');
  }
  function focusPanel() {
    const target = window.matchMedia('(pointer: coarse)').matches ? heading : !settings.hidden ? provider : feedback.hidden ? question : description;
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
      shared.open = false;
      sharedKey.value = keyInput.value = '';
      updateControls();
      if (refocus) trigger.focus({ preventScroll: true });
    }
  }
  function showChat() {
    feedback.hidden = true;
    settings.hidden = true;
    settingsTurn = null;
    shared.open = false;
    sharedKey.value = keyInput.value = '';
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
    settings.hidden = true;
    setText(heading, 'feedback');
    updateControls();
    if (!panel.hidden) focusPanel();
  }

  function forgetProvider(reason = 'providerChanged') {
    providerRevision++;
    accessCheck++;
    worker?.terminate();
    worker = null;
    for (const request of providerRequests.values()) request.reject(Error(reason));
    providerRequests.clear();
    configuredHost = '';
    keyInput.value = '';
    updateRecipient();
    updateControls();
  }
  function callProvider(op, details = {}) {
    if (sessionSignal.aborted) return Promise.reject(Error('providerChanged'));
    if (!worker) {
      try { worker = new Worker('/portal-help-provider.js?v=shared-f83eb8552e1a'); }
      catch { return Promise.reject(Error('providerUnavailable')); }
      const current = worker;
      current.onmessage = ({ data }) => {
        const request = providerRequests.get(data?.id);
        if (worker !== current || !request) return;
        providerRequests.delete(data.id);
        if (data.error) request.reject(Error(Object.hasOwn(copy.en, data.error) ? data.error : 'providerUnavailable'));
        else request.resolve(data.result);
      };
      current.onerror = current.onmessageerror = event => {
        event.preventDefault();
        if (worker === current) {
          forgetProvider('providerUnavailable');
          if (accessStatus.dataset.helpText === 'accessChecking') setText(accessStatus, 'officialUnavailable');
        }
      };
    }
    const id = ++workerRequestId;
    return new Promise((resolve, reject) => {
      providerRequests.set(id, { resolve, reject });
      try { worker.postMessage({ ...details, id, op }); }
      catch { forgetProvider('providerUnavailable'); }
    });
  }
  function offerPersonal(reason) {
    setText(accessStatus, reason);
    if (settings.hidden || provider.value !== 'official') return;
    provider.value = 'personal';
    forgetProvider();
  }
  async function checkUserText(texts) {
    if (texts.some(text => /sk-(?:proj|svcacct|admin)-[a-z\d_-]{8,}/i.test(text))) throw Error('privateText');
    if (configuredHost && (await callProvider('containsCredential', { texts })).present) throw Error('privateText');
  }
  async function checkAccess() {
    const check = ++accessCheck;
    setText(accessStatus, 'accessChecking');
    try {
      const access = await callProvider('access');
      if (check !== accessCheck || sessionSignal.aborted) return;
      if (access.official) setText(accessStatus, 'accessReady');
      else offerPersonal('regionUnavailable');
    } catch (error) {
      if (check !== accessCheck || sessionSignal.aborted) return;
      offerPersonal(error.message === 'regionUnavailable' ? 'regionUnavailable' : 'officialUnavailable');
    }
  }
  function showSettings(turn = null) {
    settingsTurn = turn;
    chat.hidden = feedback.hidden = true;
    settings.hidden = false;
    clearText(modelError);
    setText(heading, 'models');
    if (['regionUnavailable', 'officialUnavailable'].includes(accessStatus.dataset.helpText)) offerPersonal(accessStatus.dataset.helpText);
    else if (provider.value === 'official') void checkAccess();
    updateControls();
    if (!panel.hidden) focusPanel();
  }
  provider.addEventListener('change', () => {
    forgetProvider();
    clearText(modelError);
    if (provider.value === 'official') void checkAccess();
    else if (accessStatus.dataset.helpText === 'accessChecking') clearText(accessStatus);
  });
  endpoint.addEventListener('input', () => { forgetProvider(); clearText(modelError); });
  find('.help-example').addEventListener('click', () => {
    endpoint.value = 'https://api.deepseek.com';
    model.value = 'deepseek-flash';
    forgetProvider();
    clearText(modelError);
    keyInput.focus();
  });
  for (const input of [model, keyInput]) {
    input.addEventListener('input', () => { clearText(modelError); updateControls(); });
  }
  applyModel.addEventListener('click', async () => {
    if (applying || sessionSignal.aborted) return;
    const revision = providerRevision, retryTurn = settingsTurn;
    applying = true;
    updateControls();
    try {
      if (provider.value === 'personal') {
        const save = callProvider('configure', { baseUrl: endpoint.value.trim(), model: model.value.trim(), key: keyInput.value.trim() });
        keyInput.value = '';
        const result = await save;
        if (revision !== providerRevision || sessionSignal.aborted) return;
        configuredHost = result.host;
        updateRecipient();
      }
      showChat();
      if (retryTurn) void ask(retryTurn);
    } catch (error) {
      if (!sessionSignal.aborted && !settings.hidden && (revision === providerRevision || error.message === 'providerUnavailable')) {
        configuredHost = '';
        updateRecipient();
        setText(modelError, error.message);
      }
    } finally {
      applying = false;
      if (!sessionSignal.aborted) updateControls();
    }
  });

  async function post(path, body, timeoutMs = 35000) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    sessionSignal.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, timeoutMs);
    try {
      const response = await fetch(path, {
        method: 'POST', credentials: 'same-origin', mode: 'cors', redirect: 'error', headers: { 'Content-Type': 'application/json' },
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
    if (typeof value !== 'string' || value.length > 1024 || !/^\/(?!\/)/.test(value) || /[\\\s]/.test(value)) return null;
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
  function updateDraft(turn, value) {
    if (turn !== latestTurn) return;
    suggestedDescription = typeof value === 'string' ? value.slice(0, description.maxLength) : '';
    if (!editedDraft && !submitting && !question.value.trim() && !feedback.hidden) description.value = suggestedDescription;
  }
  async function ask(turn) {
    if (asking || sessionSignal.aborted) return;
    asking = true;
    const language = locale(), revision = providerRevision;
    const { reply } = turn;
    if (reply.contains(document.activeElement)) question.focus({ preventScroll: true });
    const status = document.createElement('p');
    setText(status, 'thinking');
    reply.replaceChildren(status);
    updateControls();
    scrollLog();
    let errorKey = 'unavailable', generating = false;
    try {
      const request = { message: turn.message, locale: language, history: turn.history, expectedAccountId: accountId };
      if (turn.previousIssue) request.previousIssue = turn.previousIssue;
      const { status: code, data } = await post('/api/account/portal-help', request, 48000);
      if (sessionSignal.aborted) return;
      if (code === 429) errorKey = 'slowDown';
      if (code !== 200 || !Array.isArray(data?.sources)) throw Error();
      let { kind } = data, answerText, sources = [];
      if (kind === 'generate') {
        generating = true;
        errorKey = 'invalidReply';
        if (data.sources.length > 8 || data.sources.some(source => typeof source?.title !== 'string' ||
            !source.title.trim() || source.title.length > 240 || !sourcePath(source.url))) throw Error();
        updateDraft(turn, data.draftDescription);
        if (revision !== providerRevision) throw Error('providerChanged');
        const mode = provider.value;
        const payload = mode === 'official' ? { grant: data.grant } : { messages: data.messages };
        const result = await callProvider('generate', { mode, sourceCount: data.sources.length, ...payload });
        if (sessionSignal.aborted) return;
        if (revision !== providerRevision) throw Error('providerChanged');
        kind = result.kind;
        answerText = result.answer || copy[language][kind];
        if (kind === 'answer') sources = result.sourceIds.map(id => data.sources[id - 1]);
        if (kind === 'off_topic') updateDraft(turn, '');
        if (mode === 'official') setText(accessStatus, 'accessReady');
      } else {
        if (!fixedKinds.has(kind) || data.sources.length || typeof data.answer !== 'string' || !data.answer.trim() || data.answer.length > 2400) throw Error();
        answerText = data.answer;
        updateDraft(turn, data.draftDescription);
      }
      const answer = document.createElement('p');
      answer.lang = language;
      answer.textContent = answerText;
      reply.replaceChildren(answer);
      turn.answer = answerText.slice(0, 1200);
      showSources(reply, sources);
      if (turn === latestTurn && kind === 'support' && !editedDraft && !submitting && !question.value.trim() && !panel.hidden && !chat.hidden) showFeedback();
    } catch (error) {
      if (sessionSignal.aborted) return;
      if (generating && Object.hasOwn(copy.en, error.message)) errorKey = error.message;
      if (errorKey === 'regionUnavailable' || errorKey === 'officialUnavailable') offerPersonal(errorKey);
      setText(status, errorKey);
      if (generating) {
        const setup = document.createElement('button');
        setup.type = 'button';
        setup.className = 'help-configure';
        setText(setup, 'models');
        setup.addEventListener('click', () => showSettings(turn));
        reply.append(setup);
      }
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

  composer.addEventListener('submit', async event => {
    event.preventDefault();
    const message = question.value.trim();
    if (sessionSignal.aborted || asking || !message || message.length > question.maxLength) return;
    try { await checkUserText([message]); }
    catch (error) {
      if (!sessionSignal.aborted && message === question.value.trim()) {
        question.setCustomValidity(t(error.message));
        question.reportValidity();
        if (error.message !== 'privateText') question.setCustomValidity('');
      }
      return;
    }
    if (sessionSignal.aborted || asking || message !== question.value.trim()) return;
    const history = recentTurns.flatMap(turn => {
      const entries = [{ role: 'user', content: turn.message }];
      if (turn.answer) entries.push({ role: 'assistant', content: turn.answer });
      return entries;
    }).slice(-4);
    addMessage('you').textContent = message;
    const reply = addMessage('helper');
    question.value = '';
    latestTurn = { message, history, previousIssue: suggestedDescription, reply, answer: '' };
    recentTurns.push(latestTurn);
    if (recentTurns.length > 4) recentTurns.shift();
    suggestedDescription = '';
    void ask(latestTurn);
  });
  question.addEventListener('input', () => { question.setCustomValidity(''); updateControls(); });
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
      await checkUserText([body.screen, body.description]);
      if (sessionSignal.aborted) return;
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
      recentTurns.length = 0;
      feedback.reset();
      editedDraft = false;
      showChat();
      if (!panel.hidden) receipt.focus({ preventScroll: true });
    } catch (error) {
      if (!sessionSignal.aborted) setText(feedbackStatus, error.message === 'privateText' ? 'privateText' : 'feedbackError');
    } finally {
      if (!sessionSignal.aborted) {
        submitting = false;
        updateControls();
      }
    }
  });

  sessionSignal.addEventListener('abort', () => {
    const hadFocus = root.contains(document.activeElement);
    forgetProvider();
    root.remove();
    pendingFeedback = null;
    latestTurn = null;
    suggestedDescription = '';
    settingsTurn = null;
    recentTurns.length = 0;
    endpoint.value = model.value = sharedKey.value = '';
    question.value = '';
    feedback.reset();
    log.replaceChildren();
    if (hadFocus) document.querySelector('.companion-service-link')?.focus({ preventScroll: true });
  }, { once: true });
  trigger.addEventListener('click', () => setOpen(panel.hidden));
  find('.help-close').addEventListener('click', () => setOpen(false));
  find('.help-contact').addEventListener('click', showFeedback);
  find('.help-model-open').addEventListener('click', () => showSettings());
  find('.help-model-back').addEventListener('click', showChat);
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
