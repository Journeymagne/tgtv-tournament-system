(async function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  let api = window.KTTrainingAPI;
  const main = $('#main');
  const emptyState = () => ({ user: null, revision: 0, active: null, history: [], stats: {}, completedCount: 0 });
  let questions, state = emptyState(), hasProgress = false;
  let sessionIdentity;
  window.addEventListener('kt:session', event => { sessionIdentity = event.detail.user?.id ?? null; });
  let bankSnapshot, questionMap = new Map();
  let questionTranslations = {};
  const displayQuestion = q => window.KTTrainingQuestionLanguage.localize(q, window.KTUI.locale(), questionTranslations);
  let guestJourney, inspectedRank = null;
  const journeyUI = window.KTTrainingJourneyUI;
  const teams = window.KTTrainingTeams;
  const t = (ru, en) => window.KTUI.locale() === 'en' ? en : ru;
  const teamAchievements = () => state.teamAchievements || teams.progress(bankSnapshot.questions, state.stats);
  const teamCards = () => teamAchievements().map(course => journeyUI.teamAchievement(course, { locale: window.KTUI.locale() })).join('');
  const journey = () => state.journey || guestJourney;
  const achievement = () => journeyUI.achievement(journey(), { locale: window.KTUI.locale(), href: '#journey' });
  let busy = false, refreshing = false, pendingStart = null;
  function setBank(bank) {
    bankSnapshot = bank;
    questionMap = new Map(bank.questions.map(q => [q.id, q]));
    questions = bank.questions.filter(q => q.status === 'active');
    guestJourney = bank.journey;
    $('.training-footer span:last-child').textContent = `${questions.length} вопросов · Kill Team 2024`;
  }
  async function accept(result) {
    const next = result.state;
    let bank = result.bank || bankSnapshot;
    if (!result.bank && next.bankRevision !== bankSnapshot.revision) bank = await window.KTTrainingAPI.questions();
    // A refresh can wait for its catalogue while an answer commits newer
    // progress. Stage both pieces, then check freshness immediately before
    // changing either the catalogue or the saved progress.
    const identity = next.user?.id ?? null;
    if ((hasProgress && (identity !== (state.user?.id ?? null) || next.revision < state.revision ||
          (next.revision === state.revision && next.bankRevision < state.bankRevision))) ||
        (sessionIdentity !== undefined && String(identity) !== String(sessionIdentity)) ||
        (window.KTAccount && String(identity) !== String(window.KTAccount.id ?? null))) return false;
    // New progress may have been calculated before a catalogue-only refresh.
    // Keep its confirmed answer while retaining the newer local catalogue.
    if (bank.revision < bankSnapshot.revision) bank = bankSnapshot;
    if (bank !== bankSnapshot) setBank(bank);
    state = next;
    hasProgress = true;
    return true;
  }
  const engine = { summary(value) {
    const stats = Object.values(value.stats);
    const available = Object.entries(value.stats).filter(([id]) => questionMap.get(id)?.status === 'active').map(([, item]) => item);
    const attempts = stats.reduce((n, item) => n + item.attempts, 0);
    const correct = stats.reduce((n, item) => n + item.correct, 0);
    return { attempts, correct, accuracy: attempts ? Math.round(correct / attempts * 100) : null,
      seen: available.length, mastered: available.filter(item => item.lastCorrect).length, completed: value.completedCount };
  } };
  try {
    const [bank, identity, translations] = await Promise.all([api.questions(), window.KTCompanion.ready.catch(() => ({ user: null })),
      fetch('/training/questions-en.json?v=1.10.23').then(response => { if (!response.ok) throw Error('Could not load question translations.'); return response.json(); })]);
    questionTranslations = translations;
    if (sessionIdentity === undefined) sessionIdentity = identity.user?.id ?? null;
    if (!Array.isArray(bank.questions)) throw Error('Не удалось загрузить банк вопросов.');
    setBank(bank);
    if (identity.user) await accept(await api.connect(identity.user));
    else { api = window.KTTrainingGuest(bank); await accept(await api.refresh()); }
  } catch (error) {
    main.replaceChildren();
    const message = document.createElement('p'); message.textContent = error.message;
    const retry = document.createElement('button'); retry.className = 'secondary'; retry.textContent = 'Повторить подключение'; retry.onclick = () => location.reload();
    main.append(message, retry); return;
  }
  let selectedMode = 'mixed';
  const requestedTeam = new URLSearchParams(location.search).get('team');
  let selectedTeam = teams.valid(requestedTeam) ? requestedTeam : 'core';
  let selectedDifficulty = '1';
  let selectedAnswer = null;
  let lastResultId = null;
  let pendingMode = null;
  let bankLevel = 'all';
  let bankTeam = 'all';
  let bankTopic = 'all';
  let bankSearch = '';
  let bankMistakes = false;
  let bankUnsolved = false;
  let toastTimer;
  const levelNames = { 1: 'Рекрут', 2: 'Боец', 3: 'Ветеран', 4: 'Эксперт' };
  const levels = [
    { id: 1, label: 'Рекрут', note: 'Первые шаги в киллзоне', detail: 'Order, фазы и основные действия', rank: 'Ⅰ' },
    { id: 2, label: 'Боец', note: 'Уверенное знание правил', detail: 'Оружие, стрельба и ближний бой', rank: 'Ⅱ' },
    { id: 3, label: 'Ветеран', note: 'Решения под давлением', detail: 'Террейн, миссии и взаимодействия', rank: 'Ⅲ' },
    { id: 4, label: 'Эксперт', note: 'Каждая деталь имеет значение', detail: 'Сложные ситуации и уточнения', rank: 'Ⅳ' }
  ];
  const esc = text => String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const byId = id => questionMap.get(id);
  const itemQuestion = item => displayQuestion(item.question || byId(item.questionId)?.original || byId(item.questionId));
  const formatDate = iso => window.KTUI.date(iso, { time: true });
  const modeName = mode => mode === 'mixed' ? t('Все сложности', 'All difficulties') : t(levelNames[mode], { 1: 'Recruit', 2: 'Trooper', 3: 'Veteran', 4: 'Expert' }[mode]);
  const courseName = team => {
    const course = teams.teams.find(value => value.id === team);
    return course?.kind === 'missions' ? journeyUI.courseTitle(course, window.KTUI.locale())
      : course?.name || t('Общие правила', 'Core rules');
  };
  const courseLink = id => window.KTEntityLinks.team(courseName(id));
  const sessionLabel = session => courseLink(session.team) + ' · ' + esc(session.items[0]?.targetQuestionId ? t('Выбранный вопрос', 'Selected question') : modeName(session.mode));
  const sessionAccuracy = session => Math.round(score(session) / Math.max(1, answered(session)) * 100);
  const sessionAchievement = session => session.team && session.team !== 'core'
    ? journeyUI.teamAchievement(teamAchievements().find(course => course.id === session.team), { locale: window.KTUI.locale() }) : achievement();
  const score = session => session.items.filter(item => item.correct).length;
  const answered = session => session.items.filter(item => item.selected !== null).length;
  const badge = level => `<span class="badge level-${level}"><span>${'ⅠⅡⅢⅣ'[level - 1]}</span> ${levelNames[level]}</span>`;
  const sourceLink = q => `<a class="source-link" href="${esc(q.source.url)}" target="_blank" rel="noopener noreferrer"><span>${esc(q.source.title)}</span> · <span data-ui-skip>${esc(q.source.section)}</span> <span aria-hidden="true">↗</span></a>`
    + (q.references || []).map(ref => `<a class="source-link additional-source" href="${esc(ref.url)}" target="_blank" rel="noopener noreferrer" data-ui-skip>${/^https:\/\/(?:www\.)?wahapedia\.ru\//i.test(ref.url) ? 'Wahapedia · ' : ''}${esc(window.KTUI.text(ref.title))} ↗</a>`).join('');
  function notify(text) {
    clearTimeout(toastTimer);
    $('#toast').textContent = text;
    $('#toast').hidden = false;
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 7000);
  }
  function status(message, error = false, user = null) {
    const output = $('#save-status');
    if (user?.name) output.innerHTML = esc(message) + ' · ' + window.KTEntityLinks.player({userId:user.id, name:user.name});
    else output.textContent = message;
    $('#save-status').classList.toggle('save-error', error);
  }
  function updateProfile() {
    $('[data-nav="moderation"]').hidden = !state.user?.isAdmin;
    if (!busy) status(state.user ? 'Прогресс в аккаунте' : state.localPersistence ? 'Гостевой прогресс · в этом браузере' : 'Гостевой прогресс · только в этой вкладке', false, state.user);
  }
  function signinPanel() {
    return '<section class="signin-panel"><div><h2>Тренируйтесь без регистрации</h2><p>Гостевой прогресс сохраняется в этом браузере отдельно от аккаунта. Войдите для тренировок с синхронизацией между устройствами.</p></div><a class="button primary" href="' + esc(window.KTCompanion.loginUrl()) + '">Войти через Компаньон</a></section>';
  }
  function busyControls(value) {
    main.setAttribute('aria-busy', String(value));
    if (value) main.querySelectorAll('button').forEach(button => { button.dataset.wasDisabled = String(button.disabled); button.disabled = true; });
    else main.querySelectorAll('[data-was-disabled]').forEach(button => { button.disabled = button.dataset.wasDisabled === 'true'; delete button.dataset.wasDisabled; });
  }
  function connectionError(error) {
    status('Не удалось синхронизировать прогресс', true);
    $('#connection-notice').textContent = error.message;
    $('#connection-notice').hidden = false;
    if (error.status === 401) { state = emptyState(); main.replaceChildren(); location.reload(); }
  }
  async function pull(showMessage = false) {
    if (busy || refreshing) return;
    refreshing = true;
    try {
      const result = await api.refresh(), next = result.state;
      $('#connection-notice').hidden = true;
      if (next.revision >= state.revision && next.user?.id === state.user?.id) {
        const changed = next.revision !== state.revision || next.bankRevision !== bankSnapshot.revision;
        if (!await accept(result)) return;
        if (changed && location.hash !== '#moderation') { render(); if (showMessage) notify('Прогресс или банк вопросов обновлён.'); }
        else updateProfile();
      }
    } catch (error) { connectionError(error); }
    finally { refreshing = false; }
  }
  async function mutate(operation) {
    if (busy) return false;
    busy = true; busyControls(true); status(state.user ? 'Сохраняем в аккаунте…' : 'Сохраняем в браузере…');
    try {
      const previousRank = journey().rank.tier;
      const earnedTeams = new Set(teamAchievements().filter(course => course.earned).map(course => course.id));
      const result = await operation();
      if (!await accept(result)) return false;
      if (journey().rank.tier > previousRank) notify(t(`Новый ранг: ${journey().rank.name}! Ачивка обновлена.`, `New rank: ${journey().rank.en}! Achievement updated.`));
      const unlocked = teamAchievements().find(course => course.earned && !earnedTeams.has(course.id));
      if (unlocked) notify(t('Ачивка получена: ', 'Achievement earned: ') + journeyUI.courseTitle(unlocked, window.KTUI.locale()));
      $('#connection-notice').hidden = true;
      status(state.user ? 'Сохранено в аккаунте' : state.localPersistence ? 'Сохранено в этом браузере' : 'Прогресс только в этой вкладке', false, state.user);
      return true;
    } catch (error) {
      if (error.status === 409 || error.status === 403) {
        try { if (await accept(await api.refresh())) render(); } catch (refreshError) { connectionError(refreshError); }
      }
      connectionError(error);
      return false;
    } finally { busy = false; busyControls(false); }
  }
  function changePage(page) {
    if (location.hash === `#${page}`) render();
    else location.hash = page;
  }
  function pageTitle(kicker, title, description, extra = '') {
    return `<div class="page-heading"><div><span class="eyebrow">${kicker}</span><h1>${title}</h1><p class="muted">${description}</p></div>${extra}</div>`;
  }
  function metric(label, value, note, accent = false) {
    return `<div><dt>${label}</dt><dd${accent ? ' class="accent"' : ''}>${value}<small class="kt-metric-note">${note}</small></dd></div>`;
  }
  function journeyPage() {
    const j = journey();
    const summary = engine.summary(state);
    const selectedRank = j.ranks.find(rank => rank.id === inspectedRank) || j.rank;
    const pathPercent = Math.min(100, ((j.rank.tier - 1 + (j.next ? j.percent / 100 : 0)) / 5) * 100);
    main.innerHTML = `<div class="journey-heading"><div><span class="eyebrow">KNOW THY KILL TEAM</span><h1>Ваш путь в киллтиме</h1><p class="muted">От первого вопроса до уверенного знания правил.</p></div><a class="text-link" href="#progress">Подробная статистика ↗</a></div>
      ${!state.user ? signinPanel() : ''}
      ${j.recertification ? `<section class="recertification-notice" role="status"><div><h2>Пора пройти переаттестацию</h2><p>База обновилась. Ваше звание и заработанный опыт сохранены. Подтвердите знания по актуальным вопросам в обычных тренировках.</p><p>Ещё ${j.recertificationRemaining} XP курса до переаттестации</p></div><a class="button secondary" href="#training">Пройти переаттестацию →</a></section>` : ''}
      <div class="journey-overview"><section class="journey-hero"><div><span class="eyebrow">ТЕКУЩИЙ РАНГ · <span data-ui-skip>${String(j.rank.tier).padStart(2, '0')} / 06</span></span><h2>${esc(j.rank.name)}</h2><p>${j.recertification ? 'Звание сохранено. Пройдите переаттестацию по актуальной базе.' : j.next ? `Следующая остановка — <strong>${esc(j.next.name)}</strong>. Каждый разобранный вопрос приближает вас к ней.` : 'Все ранги открыты. Поддерживайте форму и разбирайте ситуации, в которых ещё ошибаетесь.'}</p></div>
      <div class="journey-xp"><strong data-ui-skip>${j.xp.toLocaleString(window.KTUI.locale())} <small>XP</small></strong><span>${j.recertification ? `Ещё ${j.recertificationRemaining} XP курса до переаттестации` : j.next ? `Ещё ${j.remaining} XP курса до следующего ранга` : 'Путь пройден'}</span></div>
      <div class="kt-xp-track" role="progressbar" aria-label="${j.recertification ? 'Прогресс переаттестации' : 'Прогресс до следующего ранга'}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${j.percent}"><span style="width:${j.percent}%"></span></div>
      <div class="journey-hero-actions"><button class="button primary" data-journey-start>${state.active ? 'Продолжить сессию' : 'Начать тренировку'} <span>→</span></button><a class="button secondary" href="#training">Выбрать сложность</a></div>
      <p class="small muted">${state.active ? `${answered(state.active)} из ${state.active.items.length} ответов сохранено · ${sessionLabel(state.active)}` : 'До 20 вопросов · без таймера · с разбором ответов'}</p></section>
      <aside class="journey-achievement"><div id="journey-achievement-card">${achievement()}</div><p>Одна ачивка на весь путь. Её ранг, знак и шкала обновляются после ответов и видны в профиле Компаньона.</p><div class="journey-mini-stats"><div><strong>${j.solved}<small> / ${j.total}</small></strong><span>Решено в актуальной базе</span></div><div><strong>${j.mastered}<small> / ${j.total}</small></strong><span>Закреплено в актуальной базе</span></div></div><p>За всё время: решено ${j.lifetimeSolved}, закреплено ${j.lifetimeMastered}. Ответы на снятые вопросы сохранены.</p></aside></div>
      <section class="journey-map"><div class="section-heading"><div><span class="eyebrow">ШЕСТЬ РАНГОВ · ОДИН ПУТЬ</span><h2>От Нубика до Судьи</h2></div><span class="small muted">Нажмите на ранг, чтобы узнать больше</span></div>
      <ol class="journey-route" style="--path-progress:${pathPercent / 100}">${j.ranks.map(rank => `<li class="${rank.tier < j.rank.tier ? 'reached' : rank.id === j.rank.id ? 'current' : 'locked'}"><button class="journey-stop" data-rank="${rank.id}" aria-pressed="${rank.id === selectedRank.id}"><span class="journey-node">${journeyUI.emblem(rank.tier)}<span class="journey-node-status" aria-hidden="true">${rank.tier < j.rank.tier ? '✓' : String(rank.tier).padStart(2, '0')}</span></span><strong>${esc(rank.name)}</strong><span class="journey-stop-xp" data-ui-skip>${rank.xp.toLocaleString(window.KTUI.locale())} XP</span><small>${rank.id === j.rank.id ? 'Вы здесь' : rank.tier < j.rank.tier ? 'Открыт' : 'Впереди'}</small></button></li>`).join('')}</ol>
      <div id="rank-detail" class="rank-detail" role="status" aria-live="polite" data-ui-skip></div></section>
      <div class="journey-bottom"><section class="journey-practice"><div class="section-heading"><div><span class="eyebrow">ЧТО ТРЕНИРОВАТЬ ДАЛЬШЕ</span><h2>Закрепляйте знания</h2></div><span class="small muted">Один верный ответ на каждый вопрос</span></div><div class="journey-levels">${j.levels.map(level => `<button class="journey-level" data-journey-mode="${level.difficulty}"><span class="journey-level-title">${badge(level.difficulty)}<span data-ui-skip>+${level.difficulty * 10} XP</span></span><strong>${level.solved}<small> / ${level.total}</small></strong><span>вопросов решено</span><div class="kt-xp-track"><span style="width:${Math.floor(level.xp / Math.max(1, level.maxXp) * 100)}%"></span></div><span class="journey-level-foot">${level.xp} / ${level.maxXp} XP <b aria-hidden="true">→</b></span></button>`).join('')}</div></section>
      <section class="journey-rules"><span class="eyebrow">КАК РАСТЁТ РАНГ</span><h2>Практика даёт опыт</h2><ul><li>Первый и второй верный ответ на вопрос дают по 10, 20, 30 или 40 XP — в зависимости от сложности.</li><li>Для ранга учитывается только первый верный ответ. Второй даёт бонус к общему XP и отметку закрепления, но не ускоряет рост ранга.</li><li>Заслуженное звание и XP сохраняются. При расширении базы может потребоваться переаттестация.</li><li>«Судья» открывается после одного верного ответа на каждый вопрос актуальной базы общих правил: ${j.total} решённых вопросов и ${j.maxXp} XP курса.</li><li>Вопросы «СЛОП» и удалённые вопросы не входят в требования курса. Их прежние ответы и XP остаются у вас.</li><li>Шкала курса учитывает только действующие вопросы. XP за снятые вопросы сохраняются в общем опыте.</li></ul><a class="text-link" href="#bank">Разобрать вопросы →</a></section></div>
      <dl class="kt-metric-strip" aria-label="Ваш прогресс">${metric('СЕССИЙ ЗАВЕРШЕНО', summary.completed, 'До 20 вопросов без повторов')}${metric('ТОЧНОСТЬ ОТВЕТОВ', summary.accuracy === null ? '—' : `${summary.accuracy}%`, 'За всё время')}${metric('ЕСТЬ ЧТО ПОВТОРИТЬ', summary.seen - summary.mastered, 'Последний ответ был неверным')}</dl>`;
    function showRank(rank) {
      const reached = rank.tier <= j.rank.tier;
      const en = window.KTUI.locale() === 'en';
      const notes = ['First step into the killzone', 'The rules are coming together', 'A solid foundation', 'Confidently working through situations', 'You know which details matter', 'Every question in the current course solved'];
      const detail = reached ? (j.recertification && rank.tier > j.qualifiedRank.tier ? (en ? 'Title retained. Recertification is pending.' : 'Звание сохранено. Ожидается переаттестация.') : rank.id === j.rank.id ? (en ? 'This is your current rank.' : 'Это ваш текущий ранг.') : (en ? 'This stage is complete.' : 'Этот этап уже пройден.'))
        : en ? `Requires ${rank.xp} course XP. Earn another ${rank.xp - j.courseXp} course XP to unlock.` : `Для открытия нужно ${rank.xp} XP курса. Осталось набрать ${rank.xp - j.courseXp} XP курса.`;
      const note = j.recertification && rank.tier > j.qualifiedRank.tier && reached ? (en ? 'Previously earned title' : 'Ранее достигнутое звание') : en ? notes[rank.tier - 1] : rank.note;
      $('#rank-detail').innerHTML = `<span class="rank-detail-symbol" aria-hidden="true">${reached ? '✓' : '⌖'}</span><div><strong>${esc(en ? rank.en : rank.name)}</strong><p>${esc(note)}. ${detail}</p></div><span class="rank-detail-total">${rank.xp.toLocaleString(en ? 'en' : 'ru')} XP</span>`;
      main.querySelectorAll('[data-rank]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.rank === rank.id)));
      window.KTUI.translate($('#rank-detail'));
    }
    main.insertAdjacentHTML('beforeend', `<section class="team-achievements">${teamCards()}</section>`);
    showRank(selectedRank);
    main.querySelectorAll('[data-rank]').forEach(button => button.addEventListener('click', () => { inspectedRank = button.dataset.rank; showRank(j.ranks.find(rank => rank.id === inspectedRank)); }));
    main.querySelector('[data-journey-start]').addEventListener('click', () => state.active ? changePage('session') : startSession(j.recommendedMode, false, 'core'));
    main.querySelectorAll('[data-journey-mode]').forEach(button => button.addEventListener('click', () => { selectedTeam = 'core'; selectedMode = selectedDifficulty = button.dataset.journeyMode; changePage('training'); }));
  }
  function training() {
    const stats = engine.summary(state);
    const coursePool = questions.filter(q => teams.matches(q, selectedTeam, 'mixed', state.curriculum));
    const availablePool = teams.available(questions, state.stats, selectedTeam, 'mixed', state.curriculum);
    const chosenPool = availablePool.filter(q => selectedMode === 'mixed' || q.difficulty === Number(selectedMode));
    const sessionSize = Math.min(20, chosenPool.length);
    main.innerHTML = `<section class="hero"><div class="hero-copy"><span class="eyebrow">KILL TEAM 2024 · ПОДГОТОВКА К ИГРЕ</span><h1>KNOW THY <span>KILL TEAM</span></h1><p>Проверьте знание правил, разберите сложные ситуации и подготовьтесь к следующей игре.</p><div class="hero-meta"><span><strong>${questions.length}</strong> вопросов</span><span><strong>4</strong> сложности</span><span><strong>${t('до 20', 'up to 20')}</strong> в сессии</span></div></div><span class="hero-emblem" aria-hidden="true">D6</span></section>
      ${!state.user ? signinPanel() : ''}
      <dl class="kt-metric-strip" aria-label="Ваш прогресс">${metric('ИЗУЧЕНО ВОПРОСОВ', `${stats.seen}<small> / ${questions.length}</small>`, 'Уникальные вопросы с ответом')}${metric('ТОЧНОСТЬ', stats.accuracy === null ? '—' : `${stats.accuracy}<small>%</small>`, stats.attempts ? `${stats.correct} верных из ${stats.attempts} ответов` : 'Начните первую тренировку', true)}${metric('ЗАВЕРШЕНО СЕССИЙ', String(stats.completed).padStart(2, '0'), 'До 20 вопросов без повторов')}${metric('НУЖНО ПОВТОРИТЬ', String(stats.seen - stats.mastered).padStart(2, '0'), 'Последний ответ был неверным')}</dl>
      ${state.active ? `<section class="resume-card"><div><span class="eyebrow">СЕССИЯ СОХРАНЕНА</span><strong>${sessionLabel(state.active)} · ${answered(state.active)} из ${state.active.items.length} ответов</strong><span class="small muted">Можно продолжить с того же места.</span></div><button class="button secondary" data-action="resume">Продолжить <span>→</span></button></section>` : ''}
      ${bankSnapshot.questions.some(q => q.status === 'review') ? `<p class="moderation-notice">На проверке: ${bankSnapshot.questions.filter(q => q.status === 'review').length}. Эти вопросы временно исключены из сессий.</p>` : ''}<section class="training-setup"><div class="section-heading"><div><span class="eyebrow">ВЫБЕРИТЕ УРОВЕНЬ ПОДГОТОВКИ</span><h2>Следующая операция</h2></div><span class="small muted">Четыре уровня сложности</span></div>
      <div class="levels" role="group" aria-label="Сложность сессии">${levels.map(level => {
        const pool = coursePool.filter(q => q.difficulty === level.id);
        const known = pool.filter(q => state.stats[q.id]?.lastCorrect).length;
        return `<button class="level-card level-${level.id} ${String(selectedMode) === String(level.id) ? 'selected' : ''}" data-mode="${level.id}" aria-pressed="${String(selectedMode) === String(level.id)}"><div class="level-card-top"><span class="rank">${level.rank}</span><span class="selection-mark" aria-hidden="true">${String(selectedMode) === String(level.id) ? '✓' : '+'}</span></div><span class="level-number">УРОВЕНЬ 0${level.id}</span><h3>${level.label}</h3><p>${level.detail}</p><div class="level-progress"><span style="width:${Math.round(known / Math.max(1, pool.length) * 100)}%"></span></div><span class="level-foot"><span>${level.note}</span><span>${known}/${pool.length}</span></span></button>`;
      }).join('')}</div>
      <div class="launch-panel"><button class="mixed-toggle ${selectedMode === 'mixed' ? 'selected' : ''}" data-mode="mixed" role="checkbox" aria-checked="${selectedMode === 'mixed'}"><span class="toggle-check" aria-hidden="true">${selectedMode === 'mixed' ? '✓' : ''}</span><span><strong>Смешанная подготовка</strong><small>Случайные вопросы всех четырёх уровней</small></span></button><button class="button primary launch-button" data-action="start">Начать сессию <span>↗</span></button></div>
      <p class="session-hint"><span>⊙</span> До 20 новых вопросов и ошибок · Без таймера · Разбор после каждого ответа</p></section>
      <section class="bottom-note"><span class="note-symbol">i</span><div><strong>Знание правила важнее удачного броска.</strong><p>У каждого вопроса есть объяснение и источник. Ошибки сохраняются, чтобы вы могли вернуться к ним в своём темпе.</p></div><a href="#sources" class="text-link">О базе правил ↗</a></section>`;
    main.querySelector('.training-setup').insertAdjacentHTML('afterbegin', `<div class="course-selector" data-ui-skip><h2>${t('Что тренируем?', 'Choose a course')}</h2><div class="course-buttons" role="group" aria-label="${t('Курс тренировки', 'Training course')}">${['core', ...teams.teams.map(team => team.id)].map(id => `<button class="button secondary" data-team="${id}" aria-pressed="${selectedTeam === id}">${esc(courseName(id))}</button>`).join('')}</div><p class="small muted">${selectedTeam === 'core' ? t('Общие правила · прогресс к рангу «Судья»', 'Core rules · progress towards Judge rank') : selectedTeam === teams.CURRENT_CURRICULUM ? t('Все 12 Tac Ops 2026. Звание «Знаток Approved Ops 2026» — за один верный ответ на каждый вопрос.', 'All 12 Tac Ops 2026. Earn Approved Ops 2026 expert by answering each question correctly once.') : t('Отдельный курс и ачивка «Знаток команды». Один верный ответ на каждый вопрос; можно за несколько сессий.', 'Separate course and Team expert achievement. Answer each question correctly once, across any sessions.')}</p>${selectedTeam !== 'core' ? journeyUI.teamAchievement(teamAchievements().find(course => course.id === selectedTeam), { locale: window.KTUI.locale() }) : ''}</div>`);
    main.querySelectorAll('[data-team]').forEach(button => button.addEventListener('click', () => {
      selectedTeam = button.dataset.team; selectedMode = 'mixed'; pendingStart = null; training();
      main.querySelector(`[data-team="${selectedTeam}"]`).focus({ preventScroll: true });
    }));
    main.querySelectorAll('[data-mode]').forEach(button => {
      const pool = availablePool.filter(q => button.dataset.mode === 'mixed' || q.difficulty === Number(button.dataset.mode));
      button.disabled = !pool.length;
    });
    main.querySelector('[data-action="start"]').disabled = !sessionSize;
    const hint = main.querySelector('.session-hint');
    hint.setAttribute('data-ui-skip', '');
    hint.textContent = sessionSize ? (selectedTeam === 'core'
      ? t(`${sessionSize} вопросов · Только новые и последние ошибки`, `${sessionSize} ${sessionSize === 1 ? 'question' : 'questions'} · Only new questions and recent mistakes`)
      : t(`${sessionSize} вопросов · Новые вопросы команды и ошибки до первого верного ответа`, `${sessionSize} ${sessionSize === 1 ? 'question' : 'questions'} · New questions and mistakes until your first correct answer`))
      : t('В этом курсе и уровне не осталось нерешённых вопросов. Повторить вопросы можно в банке.', 'No unsolved questions remain for this course and level. Use the question bank to practise.');
    hint.insertAdjacentHTML('afterend', `<a class="text-link" data-course-bank data-ui-skip href="#bank">${t('Выбрать вопрос в банке →', 'Choose a question in the bank →')}</a>`);
    main.querySelector('[data-course-bank]').addEventListener('click', () => { bankTeam = selectedTeam; bankLevel = 'all'; bankTopic = 'all'; bankSearch = ''; bankMistakes = false; bankUnsolved = false; });
    main.querySelector('.mixed-toggle small').textContent = t('Все доступные сложности выбранного курса', 'All available difficulties in the selected course');
    main.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => {
      const mode = button.dataset.mode;
      if (mode === 'mixed') selectedMode = selectedMode === 'mixed' ? (coursePool.some(q => q.difficulty === Number(selectedDifficulty)) ? selectedDifficulty : String(coursePool[0]?.difficulty || 1)) : 'mixed';
      else selectedMode = selectedDifficulty = mode;
      training();
      main.querySelector(`[data-mode="${mode}"]`).focus({ preventScroll: true });
    }));
    main.querySelector('[data-action="start"]').addEventListener('click', () => startSession(selectedMode));
    main.querySelector('[data-action="resume"]')?.addEventListener('click', () => changePage('session'));
  }
  async function startSession(mode, replaceActive = false, team = selectedTeam, questionId = null) {
    if (busy) return;
    const pool = questionId ? questions.filter(q => q.id === questionId && teams.matches(q, team, mode, state.curriculum)) : teams.available(questions, state.stats, team, mode, state.curriculum);
    if (!pool.length) { notify(t('Нет нерешённых вопросов. Выберите вопрос для повторения в банке.', 'No unsolved questions. Choose a question to practise in the bank.')); return; }
    if (state.active && !replaceActive) { pendingMode = { mode, team, questionId }; $('#confirm-dialog').showModal(); return; }
    if (!pendingStart || pendingStart.mode !== String(mode) || pendingStart.team !== team || pendingStart.questionId !== questionId || pendingStart.revision !== state.revision) {
      pendingStart = { sessionId: crypto.randomUUID(), mode: String(mode), team, questionId, replaceSessionId: state.active?.id || null, revision: state.revision };
    }
    if (await mutate(() => api.start(pendingStart))) {
      pendingStart = null; selectedAnswer = null; changePage('session');
    }
  }
  function sessionPage() {
    if (!state.active) { changePage('training'); return; }
    const session = state.active;
    const count = answered(session);
    const index = Math.min(session.items.length - 1, Math.max(0, Number.isInteger(session.cursor) ? session.cursor : count));
    const item = session.items[index];
    const q = itemQuestion(item);
    if (item.skipped) {
      main.innerHTML = `<section class="panel moderation-empty"><span class="eyebrow">ВОПРОС СНЯТ С ВЫДАЧИ</span><h1>Этот вопрос пропущен</h1><p>Он отправлен на модерацию или удалён. Подходящих замен без повторов сейчас нет. Ошибка и штраф не начисляются.</p><button class="button primary" id="skip-question">${index === session.items.length - 1 ? 'Результаты сессии' : 'Следующий вопрос'}</button></section>`;
      $('#skip-question').addEventListener('click', async () => {
        if (await mutate(() => api.advance(session.id, { questionId: item.questionId, revision: state.revision }))) {
          if (index === session.items.length - 1) { lastResultId = session.id; changePage('results'); } else render();
        }
      });
      return;
    }
    const submitted = item.selected !== null;
    if (submitted) selectedAnswer = item.selected;
    main.innerHTML = `<section class="session-view"><div class="session-top"><a href="#training" class="text-link">← К тренировкам</a><span class="small muted">${sessionLabel(session)} <span class="divider">/</span> Без таймера</span></div>
      <div class="session-rank-strip"><a href="#journey">${esc(journey().rank.name)} <span>↗</span></a><strong data-ui-skip>${journey().xp} XP</strong><span>${journey().recertification ? `Ещё ${journey().recertificationRemaining} XP курса до переаттестации` : journey().next ? `До следующего ранга: ${journey().remaining} XP` : 'Все ранги открыты'}</span></div>
      <div class="question-tracker"><span class="eyebrow">ВОПРОС <strong>${String(index + 1).padStart(2, '0')}</strong> / ${session.items.length}</span><span class="small muted">${count} проверено <span class="divider">·</span> ${score(session)} верно</span></div>
      <div class="question-steps" aria-label="${count} из ${session.items.length} вопросов проверено">${session.items.map((i, n) => `<span title="Вопрос ${n + 1}${i.selected === null ? '' : i.correct ? ': верно' : ': ошибка'}" class="${n === index ? 'current ' : ''}${i.selected === null ? '' : i.correct ? 'correct' : 'incorrect'}"></span>`).join('')}</div>
      <article class="question-card"><div class="question-tags">${badge(q.difficulty)}<span class="topic">${esc(q.topic)}</span><span class="question-id">${q.id.toUpperCase()}</span></div><h1 class="question-title" data-ui-skip>${esc(q.question)}</h1><p class="question-instruction">Один правильный ответ. Специальные исключения действуют только если указаны в условии.</p>
      <div class="answers" role="group" aria-label="Варианты ответа">${item.optionOrder.map((option, n) => `<button class="answer ${selectedAnswer === option ? 'chosen' : ''} ${submitted && option === q.answer ? 'right' : ''} ${submitted && option === item.selected && !item.correct ? 'wrong' : ''}" data-option="${option}" aria-pressed="${selectedAnswer === option}" ${submitted ? 'disabled' : ''}><span class="answer-key" data-ui-skip translate="no">${'ABCD'[n]}</span><span data-ui-skip>${esc(q.options[option])}</span>${submitted && option === q.answer ? '<span class="answer-symbol">✓<span class="sr-only"> Правильный ответ</span></span>' : submitted && option === item.selected ? '<span class="answer-symbol">×<span class="sr-only"> Ваш ответ неверный</span></span>' : ''}</button>`).join('')}</div>
      ${submitted ? `<div class="explanation ${item.correct ? 'success' : 'error'}" role="status"><span class="explanation-icon">${item.correct ? '✓' : '×'}</span><div><h2>${item.correct ? 'Верно. Так держать.' : 'Есть что разобрать.'}</h2>${!item.correct ? `<p><strong>Правильный ответ:</strong> <span data-ui-skip>${esc(q.options[q.answer])}</span></p>` : ''}<p data-ui-skip>${esc(q.explanation)}</p>${sourceLink(q)}</div></div>` : ''}
      <div class="question-actions"><span class="small muted">${submitted ? (state.user ? 'Ответ сохранён в аккаунте' : state.localPersistence ? 'Сохранено в этом браузере' : 'Прогресс только в этой вкладке') : 'Выберите вариант и проверьте решение'}</span><div class="question-action-buttons">${reportControl(q, 'Этот вопрос СЛОП')}${submitted ? `<button class="button primary" id="next-question">${index === session.items.length - 1 ? 'Результаты сессии' : 'Следующий вопрос'} <span>→</span></button>` : `<button class="button primary" id="check-answer" ${selectedAnswer === null ? 'disabled' : ''}>Проверить ответ <span>↗</span></button>`}</div></div></article>${state.user ? '<p class="small muted session-footnote">Сессия сохраняется в аккаунте после каждого проверенного ответа. Продолжить можно на любом устройстве.</p>' : ''}</section>`;
    if (session.team && session.team !== 'core') {
      const course = teamAchievements().find(value => value.id === session.team);
      const strip = main.querySelector('.session-rank-strip');
      strip.setAttribute('data-ui-skip', '');
      strip.innerHTML = `<strong>${courseLink(session.team)}</strong><span>${course.kind === 'missions' ? t('Верных ответов', 'Correct answers') : t('Знаток команды', 'Team expert')} · ${course.solved} / ${course.total}${course.earned ? ' ✓' : ''}</span>`;
    }
    main.querySelectorAll('[data-option]').forEach(button => button.addEventListener('click', () => {
      selectedAnswer = Number(button.dataset.option);
      main.querySelectorAll('[data-option]').forEach(b => { b.classList.toggle('chosen', b === button); b.setAttribute('aria-pressed', String(b === button)); });
      $('#check-answer').disabled = false;
    }));
    $('#check-answer')?.addEventListener('click', async () => {
      const selection = selectedAnswer;
      if (await mutate(() => api.answer(session.id, { questionId: q.id, questionVersion: q.version || 1, selected: selection, revision: state.revision }))) {
        render(); $('#next-question')?.focus({ preventScroll: true });
      }
    });
    $('#next-question')?.addEventListener('click', async () => {
      if (await mutate(() => api.advance(session.id, { questionId: q.id, revision: state.revision }))) {
        selectedAnswer = null;
        if (index === session.items.length - 1) { lastResultId = session.id; changePage('results'); }
        else { render(); $('.question-title')?.setAttribute('tabindex', '-1'); $('.question-title')?.focus({ preventScroll: true }); }
      }
    });
  }
  function reviewCard(item, index = 0) {
    const q = itemQuestion(item);
    return `<details class="review-item"><summary><span class="review-status ${item.correct ? 'correct' : 'incorrect'}">${item.correct ? '✓' : '×'}</span><span data-ui-skip>${esc(q.question)}</span><span class="details-arrow" aria-hidden="true">+</span></summary><div class="review-body">${badge(q.difficulty)}<p class="muted"><span>Ваш ответ:</span> <span data-ui-skip>${esc(q.options[item.selected])}</span></p><p class="correct-text"><span>Правильный ответ:</span> <span data-ui-skip>${esc(q.options[q.answer])}</span></p><p data-ui-skip>${esc(q.explanation)}</p>${sourceLink(q)}<div class="question-report">${reportControl(q)}</div></div></details>`;
  }
  function resultsPage() {
    const result = state.history.find(s => s.id === lastResultId) || state.history.find(s => s.status === 'completed');
    if (!result) { changePage('training'); return; }
    const correct = score(result);
    const total = answered(result);
    const percentage = Math.round(correct / Math.max(1, total) * 100);
    const mistakes = result.items.filter(i => i.selected !== null && !i.correct);
    main.innerHTML = `${pageTitle(result.status === 'completed' ? 'ОПЕРАЦИЯ ЗАВЕРШЕНА' : 'СЕССИЯ ЗАВЕРШЕНА ДОСРОЧНО', 'Разбор полётов', `${sessionLabel(result)} · ${formatDate(result.finishedAt)}`)}
      <section class="result-panel"><div class="result-ring" style="--percent:${percentage}%"><div><strong>${percentage}<small>%</small></strong><span>ТОЧНОСТЬ</span></div></div><div class="result-copy"><span class="eyebrow">${correct === result.items.length ? 'БЕЗУПРЕЧНАЯ ПОДГОТОВКА' : percentage >= 75 ? 'УВЕРЕННАЯ РАБОТА' : 'КАЖДЫЙ РАЗБОР ДЕЛАЕТ ВАС СИЛЬНЕЕ'}</span><h2>${correct} из ${total} ответов верны</h2><p class="muted">${mistakes.length ? `Разберите ${mistakes.length} ошибок ниже. Вопросы доступны и в разделе «База вопросов».` : 'Отличный результат. Попробуйте другой уровень или новую случайную сессию.'}${result.status === 'abandoned' ? ' <span>Эта сессия не учитывается как завершённая.</span>' : ''}</p><div class="result-actions"><button class="button primary" id="again">Ещё одна сессия <span>↗</span></button><a class="button secondary" href="#progress">Мой прогресс</a></div></div></section>
      <div class="result-journey">${sessionAchievement(result)}<a class="button secondary" href="#journey">Посмотреть мой путь →</a></div>
      <div class="section-heading"><h2>Разбор ответов</h2><label class="checkbox-label"><input type="checkbox" id="only-errors" ${mistakes.length ? 'checked' : ''}> Только ошибки</label></div><div id="review-list">${(mistakes.length ? mistakes : result.items.filter(i => i.selected !== null)).map(reviewCard).join('')}</div>`;
    const targeted = result.items[0]?.targetQuestionId;
    if (targeted) {
      $('#again').setAttribute('data-ui-skip', '');
      $('#again').textContent = t('Выбрать другой вопрос →', 'Choose another question →');
    }
    $('#again').addEventListener('click', () => {
      if (targeted) { bankTeam = result.team || 'core'; changePage('bank'); }
      else startSession(result.mode, false, result.team || 'core');
    });
    $('#only-errors').addEventListener('change', event => { $('#review-list').innerHTML = (event.target.checked ? mistakes : result.items.filter(i => i.selected !== null)).map(reviewCard).join('') || '<div class="empty-state"><span>✓</span><h3>Ошибок нет</h3><p>В этой сессии все проверенные ответы верны.</p></div>'; });
  }
  function topicStats() {
    return [...new Set(questions.map(q => q.topic))].map(topic => {
      const items = questions.filter(q => q.topic === topic);
      const attempts = items.reduce((n, q) => n + (state.stats[q.id]?.attempts || 0), 0);
      const correct = items.reduce((n, q) => n + (state.stats[q.id]?.correct || 0), 0);
      return { topic, count: items.length, attempts, correct, accuracy: attempts ? Math.round(correct / attempts * 100) : null };
    });
  }
  function progressPage() {
    const stats = engine.summary(state);
    const completed = state.history.filter(s => s.status === 'completed');
    const weak = topicStats().filter(s => s.attempts).sort((a, b) => a.accuracy - b.accuracy)[0];
    main.innerHTML = `${pageTitle('ЛИЧНАЯ СТАТИСТИКА', 'Ваш прогресс', 'Каждый проверенный ответ учитывается сразу, даже в незавершённой сессии.', '<button class="button secondary" id="progress-refresh">Обновить ↻</button>')}
      <dl class="kt-metric-strip">${metric('ОБЩАЯ ТОЧНОСТЬ', stats.accuracy === null ? '—' : `${stats.accuracy}<small>%</small>`, `${stats.correct} верных / ${stats.attempts} попыток`, true)}${metric('ОХВАТ БАЗЫ', `${stats.seen}<small> / ${questions.length}</small>`, 'Вопросы, на которые вы ответили')}${metric('ВЕРНО В ПОСЛЕДНИЙ РАЗ', stats.mastered, 'Число вопросов с последним верным ответом')}${metric('ПОЛНЫХ СЕССИЙ', stats.completed, 'До 20 вопросов без повторов')}</dl>
      <div class="progress-grid"><section class="panel"><div class="section-heading"><h2>Подготовка по темам</h2><span class="eyebrow">ТОЧНОСТЬ</span></div>${topicStats().map(t => `<div class="topic-stat"><div><span>${esc(displayQuestion(questions.find(q => q.topic === t.topic)).topic)}</span><strong>${t.accuracy === null ? '—' : `${t.accuracy}%`}</strong></div><div class="bar"><span style="width:${t.accuracy || 0}%"></span></div><span class="small muted">${t.attempts ? `${t.correct} верных из ${t.attempts} ответов` : `${t.count} вопросов · ещё не изучали`}</span></div>`).join('')}</section>
      <div><section class="panel recommendation"><span class="eyebrow">СЛЕДУЮЩИЙ ШАГ</span><span class="recommendation-icon">⌖</span><h2>${weak ? esc(displayQuestion(questions.find(q => q.topic === weak.topic)).topic) : 'Время первой сессии'}</h2><p class="muted">${weak ? `Точность по теме — ${weak.accuracy}%. Повторите вопросы этой темы и закрепите знания.` : 'Выберите сложность и пройдите 20 вопросов. Здесь появится ваша статистика.'}</p><button class="button secondary full" id="recommendation-action">${weak ? 'Повторить тему' : 'К тренировкам'} <span>→</span></button></section><section class="panel recent-panel"><div class="section-heading"><h2>Последние сессии</h2></div>${completed.length ? `<div class="chart" aria-label="Точность последних ${Math.min(8, completed.length)} завершённых сессий">${completed.slice(0, 8).reverse().map((s, i) => `<div class="chart-column"><span>${sessionAccuracy(s)}%</span><div class="chart-track"><div style="height:${sessionAccuracy(s)}%"></div></div><small>${i + 1}</small></div>`).join('')}</div><p class="small muted">От более ранней к последней, до 8 сессий.</p>` : '<p class="muted">График появится после завершения первой сессии.</p>'}</section></div></div>
      <div class="section-heading"><h2>Журнал тренировок</h2><span class="small muted">${state.history.length} записей · последние 100</span></div>${state.history.length ? `<div class="history-list">${state.history.map(s => `<div class="history-row"><span class="history-icon">${s.status === 'completed' ? '✓' : '↩'}</span><span><strong>${sessionLabel(s)}</strong><small>${formatDate(s.finishedAt)}${s.status !== 'completed' ? t(' · Досрочно', ' · Ended early') : ''}</small></span><span class="history-score">${score(s)}<small> / ${answered(s)}</small></span><button class="history-link" data-result="${esc(s.id)}" aria-label="${esc(courseName(s.team))} · ${formatDate(s.finishedAt)}">Разбор →</button></div>`).join('')}</div>` : '<div class="empty-state"><span>▥</span><h3>Журнал пока пуст</h3><p>Завершите первую тренировку — результат появится здесь.</p><a class="text-link" href="#training">Начать подготовку →</a></div>'}`;
    $('#progress-refresh').addEventListener('click', () => pull(true));
    $('#recommendation-action').addEventListener('click', () => { if (weak) { bankTopic = weak.topic; bankLevel = 'all'; bankSearch = ''; bankMistakes = false; bankUnsolved = false; changePage('bank'); } else changePage('training'); });
    main.querySelectorAll('[data-result]').forEach(button => button.addEventListener('click', () => { lastResultId = button.dataset.result; changePage('results'); }));
  }
  function bankPage() {
    main.innerHTML = `${pageTitle('АРХИВ ПОДГОТОВКИ', 'База вопросов', `${questions.length} учебных ситуаций. Просмотр ответов здесь не влияет на статистику тренировок.`)}
      <div class="bank-filters"><label class="search-field"><span class="sr-only">Поиск по вопросам</span><span aria-hidden="true">⌕</span><input type="search" id="bank-search" placeholder="Найти правило, термин или ситуацию…" value="${esc(bankSearch)}"></label><label><span class="sr-only">Сложность</span><select id="bank-level"><option value="all">Все сложности</option>${levels.map(l => `<option value="${l.id}" ${String(l.id) === bankLevel ? 'selected' : ''}>${l.label}</option>`).join('')}</select></label><label><span class="sr-only">Тема</span><select id="bank-topic"><option value="all">Все темы</option>${topicStats().map(t => `<option value="${esc(t.topic)}" ${t.topic === bankTopic ? 'selected' : ''}>${esc(displayQuestion(questions.find(q => q.topic === t.topic)).topic)}</option>`).join('')}</select></label></div>
      <div class="bank-summary"><span class="small muted" id="bank-count"></span><label class="checkbox-label"><input type="checkbox" id="bank-unsolved" ${bankUnsolved ? 'checked' : ''}> Не решено</label><label class="checkbox-label"><input type="checkbox" id="bank-mistakes" ${bankMistakes ? 'checked' : ''}> Мои ошибки</label></div><div id="bank-list"></div>`;
    $('#bank-search').addEventListener('input', e => { bankSearch = e.target.value; renderBankList(); });
    main.querySelector('.bank-filters').insertAdjacentHTML('beforebegin', `<div class="course-selector" data-ui-skip><label>${t('Курс', 'Course')} <team-picker><select id="bank-team"><option value="all">${t('Все курсы', 'All courses')}</option>${['core', ...teams.teams.map(team => team.id)].map(id => `<option value="${id}" ${bankTeam === id ? 'selected' : ''}>${esc(courseName(id))}</option>`).join('')}</select></team-picker></label></div>`);
    $('#bank-team').value = bankTeam;
    $('#bank-team').addEventListener('change', e => { bankTeam = e.target.value; renderBankList(); });
    $('#bank-level').addEventListener('change', e => { bankLevel = e.target.value; renderBankList(); });
    $('#bank-topic').addEventListener('change', e => { bankTopic = e.target.value; renderBankList(); });
    $('#bank-unsolved').addEventListener('change', e => { bankUnsolved = e.target.checked; renderBankList(); });
    $('#bank-mistakes').addEventListener('change', e => { bankMistakes = e.target.checked; renderBankList(); });
    renderBankList();
  }
  function renderBankList() {
    const search = bankSearch.trim().toLocaleLowerCase('ru');
    const list = questions.filter(q => (bankTeam === 'all' || teams.matches(q, bankTeam, 'mixed', state.curriculum)) && (bankLevel === 'all' || q.difficulty === Number(bankLevel)) && (bankTopic === 'all' || q.topic === bankTopic) && (!bankUnsolved || teams.unsolved(q, state.stats)) && (!bankMistakes || state.stats[q.id] && !state.stats[q.id].lastCorrect) && [q, displayQuestion(q)].some(text => `${text.id} ${text.question} ${text.topic} ${text.options.join(' ')} ${text.explanation}`.toLocaleLowerCase().includes(search))).map(displayQuestion);
    $('#bank-count').textContent = `${list.length} из ${questions.length} вопросов`;
    $('#bank-list').innerHTML = list.map(q => `<details class="bank-item"><summary><span class="bank-item-id">${q.id.slice(-3)}</span><span class="bank-item-main"><span class="bank-item-meta">${badge(q.difficulty)}<span class="small muted">${esc(q.topic)}</span>${state.stats[q.id] ? `<span class="small ${state.stats[q.id].lastCorrect ? 'correct-text' : 'error-text'}">${state.stats[q.id].lastCorrect ? '✓' : '×'}</span>` : ''}</span><strong data-ui-skip>${esc(q.question)}</strong></span><span class="details-arrow" aria-hidden="true">+</span></summary><div class="bank-item-body"><button class="button primary" data-answer-question="${esc(q.id)}" data-ui-skip>${t('Ответить на этот вопрос', 'Answer this question')} →</button><details class="bank-solution"><summary data-ui-skip>${t('Показать ответ и разбор', 'Show answer and explanation')}</summary><ol class="bank-options" data-ui-skip type="A">${q.options.map((o, i) => `<li class="${i === q.answer ? 'correct-text' : ''}">${esc(o)}${i === q.answer ? ' ✓' : ''}</li>`).join('')}</ol><div class="bank-explanation"><strong>Почему так</strong><p data-ui-skip>${esc(q.explanation)}</p>${sourceLink(q)}</div></details><div class="question-report">${reportControl(q)}</div></div></details>`).join('') || `<div class="empty-state"><span>⌕</span><h3>${bankMistakes ? 'Подходящих ошибок нет' : 'Ничего не найдено'}</h3><p>Попробуйте изменить поиск или фильтры.</p><button class="button secondary" id="clear-filters">Сбросить фильтры</button></div>`;
    main.querySelectorAll('[data-answer-question]').forEach(button => button.addEventListener('click', () => {
      const question = byId(button.dataset.answerQuestion);
      startSession('mixed', false, bankTeam !== 'all' ? bankTeam : question.team || question.course || 'core', question.id);
    }));
    $('#clear-filters')?.addEventListener('click', () => { bankSearch = ''; bankLevel = 'all'; bankTeam = 'all'; bankTopic = 'all'; bankMistakes = false; bankUnsolved = false; bankPage(); });
  }
  function sourcesPage() {
    const official = [...new Map(questions.filter(q => q.source.url.includes('warhammer-community')).map(q => [q.source.url, q.source])).values()];
    main.innerHTML = `${pageTitle('РАЗВЕДДАННЫЕ', 'Откуда берутся правила', 'Редакция Kill Team 2024 (третья). Вопросы проверены 15–16 октября 2026.')}
      <section class="source-intro panel"><span class="eyebrow">ГРАНИЦЫ УЧЕБНОГО КУРСА</span><h2>${questions.length} вопросов о правилах, которые встречаются за столом</h2><p>Базовая последовательность игры, действия, стрельба и ближний бой, оружие, террейн, универсальное Equipment и отдельные ситуации Approved Ops 2025. Вопросы о конкретном наборе миссий или киллзоне называют его в условии.</p><p class="muted">Это выборочный учебный банк, а не полный текст книги и не проверка правил всех фракций. Специальные правила команд могут менять общий порядок. Вопросы написаны самостоятельно, с пояснениями и ссылкой на нужный раздел.</p></section>
      <div class="source-grid"><a class="source-card" href="https://www.warhammer-community.com/en-gb/downloads/kill-team/" target="_blank" rel="noopener noreferrer"><span class="eyebrow">01 / ОФИЦИАЛЬНЫЕ МАТЕРИАЛЫ</span><h2>Warhammer Community <span>↗</span></h2><p>Официальные правила, обновления и комментарии разработчиков. При расхождении приоритет у актуального официального документа.</p><span class="source-domain">warhammer-community.com</span></a><a class="source-card" href="https://wahapedia.ru/kill-team3/the-rules/core-rules/" target="_blank" rel="noopener noreferrer"><span class="eyebrow">02 / СПРАВОЧНИК</span><h2>Wahapedia <span>↗</span></h2><p>Полные общие правила третьей редакции, приложение с оружием, террейн и Approved Ops. Удобная навигация по отдельным правилам.</p><span class="source-domain">wahapedia.ru / kill-team3</span></a></div>
      <section class="panel"><div class="section-heading"><h2>Документы, использованные в вопросах</h2></div><div class="document-list">${official.map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer"><span>PDF</span><strong>${esc(s.title)}</strong><span>↗</span></a>`).join('')}<a href="https://wahapedia.ru/kill-team3/the-rules/appendix/" target="_blank" rel="noopener noreferrer"><span>WEB</span><strong>Wahapedia · Appendix / Weapon rules</strong><span>↗</span></a><a href="https://wahapedia.ru/kill-team3/the-rules/killzones/" target="_blank" rel="noopener noreferrer"><span>WEB</span><strong>Wahapedia · Killzones</strong><span>↗</span></a><a href="https://wahapedia.ru/kill-team3/the-rules/approved-ops-2025/" target="_blank" rel="noopener noreferrer"><span>WEB</span><strong>Wahapedia · Approved Ops 2025</strong><span>↗</span></a></div></section>
      <section class="source-notes"><h2>Как проверяли банк</h2><p>Использованы локальные материалы проекта: справочники КТ Калькулятора и архив Warhammer Community от 25.09.2026. Упрощённые Lite Rules сверены с общими правилами; допущения калькулятора не приняты за официальные правила. Core Rules Update Log проверен в редакции June ’26. Миссионные уточнения сверены по Approved Ops 2025.</p><p class="muted">Это датированный снимок: банк не обновляется автоматически при выходе новых правил. Ссылка у каждого ответа помогает проверить первоисточник. Названия Kill Team и Warhammer принадлежат Games Workshop; проект не связан с Games Workshop.</p></section>`;
  }
  function changelogPage() {
    main.innerHTML = window.KTTrainingChangelog.render(window.KTUI.locale());
  }
  function render(preserveSelection = false) {
    updateProfile();
    if (preserveSelection !== true) selectedAnswer = null;
    const route = location.hash.slice(1) || 'journey';
    const activeNav = ['session', 'results'].includes(route) ? 'training' : route;
    document.querySelectorAll('[data-nav]').forEach(a => { const active = a.dataset.nav === activeNav; a.classList.toggle('active', active); if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $('#breadcrumb').textContent = { journey: 'МОЙ ПУТЬ', training: 'ТРЕНИРОВКА', session: 'АКТИВНАЯ СЕССИЯ', results: 'РЕЗУЛЬТАТЫ', progress: 'МОЙ ПРОГРЕСС', bank: 'БАЗА ВОПРОСОВ', sources: 'ИСТОЧНИКИ', changelog: 'ЧТО НОВОГО', moderation: 'МОДЕРАЦИЯ' }[route] || 'МОЙ ПУТЬ';
    ({ journey: journeyPage, training, session: sessionPage, results: resultsPage, progress: progressPage, bank: bankPage, sources: sourcesPage, changelog: changelogPage, moderation: moderationPage }[route] || journeyPage)();
    if (busy) busyControls(true);
    if (preserveSelection !== true) window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function reportControl(q, label) {
    const current = byId(q.id);
    if (current?.status !== 'active') return `<span class="moderation-status">${current?.status === 'review' ? 'На модерации' : 'Удалён из пула'}</span>`;
    if ((q.version || 1) !== current.version) return '<span class="moderation-status">Вопрос уже исправлен</span>';
    if (!state.user) return `<a class="button secondary slop-button" href="${esc(window.KTCompanion.loginUrl())}">Войти и оспорить · Слоп</a>`;
    return `<button type="button" class="button secondary slop-button" data-report="${esc(q.id)}">${label ? esc(label) : 'Слоп <span class="small">· Оспорить вопрос</span>'}</button>`;
  }
  let pendingReport = null;
  main.addEventListener('click', event => {
    const button = event.target.closest('[data-report]');
    if (!button || busy) return;
    const question = byId(button.dataset.report);
    if (!question || !state.user) return;
    pendingReport = { id: question.id, questionVersion: question.version, questionRevision: question.revision, requestId: crypto.randomUUID() };
    $('#report-question').textContent = `${question.id.toUpperCase()} · ${displayQuestion(question).question}`;
    $('#report-comment').value = ''; $('#report-error').textContent = '';
    $('#report-dialog').showModal(); $('#report-comment').focus();
  });
  $('#report-cancel').addEventListener('click', () => $('#report-dialog').close());
  $('#report-dialog').addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  $('#report-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!pendingReport || busy) return;
    $('#report-submit').disabled = true; $('#report-cancel').disabled = true;
    const report = { ...pendingReport, comment: $('#report-comment').value };
    if (await mutate(() => window.KTTrainingAPI.report(report.id, report))) {
      $('#report-dialog').close(); pendingReport = null; render();
      notify('Вопрос снят с выдачи и отправлен на модерацию.');
    } else $('#report-error').textContent = $('#connection-notice').textContent;
    $('#report-submit').disabled = false; $('#report-cancel').disabled = false;
  });
  const moderation = window.KTTrainingModeration({ main, api: window.KTTrainingAPI, esc, notify, displayQuestion,
    onChange: async () => { if (await accept(await api.refresh())) updateProfile(); } });
  function moderationPage() {
    if (!state.user?.isAdmin) { changePage('journey'); return; }
    moderation.open();
  }
  $('#confirm-cancel').addEventListener('click', () => { $('#confirm-dialog').close(); pendingMode = null; changePage('session'); });
  $('#confirm-accept').addEventListener('click', async () => {
    const { mode, team, questionId } = pendingMode || { mode: 'mixed', team: selectedTeam };
    $('#confirm-dialog').close(); pendingMode = null;
    await startSession(mode, true, team, questionId);
  });
  $('.skip-link').addEventListener('click', event => { event.preventDefault(); main.focus(); main.scrollIntoView({ block: 'start' }); });
  window.addEventListener('hashchange', render);
  window.addEventListener('kt:locale', () => {
    // Do not discard an administrator's unsaved editorial form.
    if (location.hash !== '#moderation') render(true);
    else moderation.refreshLanguage();
    if (pendingReport && $('#report-dialog').open) {
      const q = displayQuestion(byId(pendingReport.id));
      $('#report-question').textContent = `${q.id.toUpperCase()} · ${q.question}`;
    }
  });
  window.addEventListener('focus', () => pull(true));
  window.addEventListener('online', () => pull(true));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(true); });
  window.addEventListener('pageshow', event => { if (event.persisted) pull(true); });
  setInterval(() => { if (!document.hidden) pull(true); }, 20000);
  render();
})();
