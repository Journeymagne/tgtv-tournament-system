(() => {
  'use strict';
  const { locale, register } = window.KTUI;
  const t = (ru, en) => locale() === 'en' ? en : ru;
  const byId = id => document.getElementById(id);
  const modes = ['irl', 'tts'];
  const news = byId('home-news');
  const updates = byId('home-updates');
  const calendar = '/tournament#/calendar';
  const catalogue = '/tournaments';
  const changelog = '/tournament#/documentation/changelog';
  register('home', { pairs: [
    ['Навигация по сайту', 'Site navigation'], ['Разделы сайта', 'Sections'], ['Сервисы', 'Services'],
    ['Инструменты', 'Tools'], ['Твори', 'Create'], ['Генератор кубов', 'Dice Generator'],
    ['Челлендж', 'Challenge'], ['Кодекс поведения', 'Code of Conduct'], ['История изменений', 'Changelog'],
    ['Все турниры', 'All tournaments'], ['Турниры', 'Tournaments'],
    ['Игрокам', 'Players'], ['Материалы', 'Resources'], ['Проект', 'Project'],
    ['Календарь', 'Calendar'], ['Таблица лидеров', 'Leaderboard'], ['Архив турниров', 'Tournament archive'],
    ['Организации', 'Organizations'], ['Лиги', 'Leagues'], ['Активные игры', 'Active games'],
    ['История игр', 'Game history'], ['Команды', 'Teams'], ['Статистика', 'Statistics'],
    ['Достижения', 'Achievements'], ['Документация', 'Documentation'], ['Каталог расстановок', 'Layout catalogue'],
    ['Как проходит паринг', 'Pairing guide'], ['Раскладки', 'Handouts'], ['Обратная связь', 'Feedback'],
    ['Профиль', 'Profile'], ['Почта и доступ', 'Email and access'], ['Поддержать на Boosty', 'Support on Boosty'],
    ['Новости сообщества', 'Community news'], ['Обновления', 'Updates']
  ] });

  const drawings = {
    date: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4M17 3v4M3 10h18M8 14h2M14 14h2M8 17h2',
    pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0zM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
    screen: 'M4 4h16q2 0 2 2v10H2V6q0-2 2-2ZM12 16v4M8 20h8',
    players: 'M12.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1M16 5a3.5 3.5 0 0 1 0 6.5M18 14q4 1 4 6',
    arrow: 'M3 12h17m-6-6 6 6-6 6',
    more: 'm9 6 6 6-6 6',
    open: 'M5 19 19 5M6 5h13v13'
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', drawings[name]);
    svg.append(path);
    return svg;
  }
  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function link(href, text, className) {
    const a = el('a', text, className);
    a.href = href;
    return a;
  }
  for (const a of document.querySelectorAll('.home-heading a')) a.append(icon('arrow'));
  for (const a of document.querySelectorAll('.home-links a')) a.append(icon('open'));
  const tabs = [...document.querySelectorAll('.home-menu .kt-tab')];
  function select(tab) {
    for (const button of tabs) {
      button.setAttribute('aria-pressed', String(tab === button));
      byId(button.getAttribute('aria-controls')).hidden = tab !== button;
    }
  }
  for (const tab of tabs) tab.addEventListener('click', () => select(tab));

  document.addEventListener('click', event => {
    const group = document.querySelector('.home-group[open]');
    if (group && !group.contains(event.target)) group.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const group = document.querySelector('.home-group[open]');
    if (!group) return;
    group.open = false;
    if (group.contains(event.target)) group.querySelector('summary').focus();
  });

  async function json(url) {
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw Error('HTTP ' + r.status);
    return r.json();
  }
  function photo(src, className) {
    const image = el('img', '', className);
    image.alt = '';
    image.addEventListener('error', () => image.remove(), { once: true });
    image.src = src;
    return image;
  }
  function row(href, title, subtitle, logo) {
    const a = link(href, '', 'home-entry');
    if (logo) a.append(photo(logo, 'home-logo'));
    const text = el('span');
    text.append(el('strong', title), el('small', subtitle));
    a.append(text, icon('more'));
    return a;
  }
  function fill(container, ...children) {
    container.replaceChildren(...children);
    container.removeAttribute('aria-busy');
  }
  function empty(container, text, href) {
    fill(container, link(href, text, 'home-empty'));
  }
  const path = event => catalogue + '/' + encodeURIComponent(event.slug);
  const matchPanel = byId('home-match');
  let match, accountId, matchRequest = 0;
  function showMatch() {
    matchPanel.hidden = !match;
    if (!match) return matchPanel.replaceChildren();
    const title = el('div');
    title.append(el('strong', t('Ваш матч', 'Your match') + ' · ' + match.tournamentName));
    const heading = el('h2', t('Соперник — ', 'Opponent — '));
    heading.append(match.opponent && Number.isSafeInteger(match.opponentUserId) && match.opponentUserId > 0
      ? link('/tournament#/players/' + match.opponentUserId, match.opponent, 'home-opponent')
      : match.opponent || t('Игрок', 'Player'));
    title.append(heading);
    const setup = [
      match.roundNumber && t('Раунд ', 'Round ') + match.roundNumber,
      match.tableNumber && t('Стол ', 'Table ') + match.tableNumber,
      match.killzone, match.mission,
      match.pending && t('На подтверждении', 'Pending confirmation')
    ].filter(Boolean);
    if (setup.length) title.append(el('span', setup.join(' · ')));
    const label = match.mode === 'review' ? t('Проверить результат', 'Review result')
      : !match.mode ? t('Подробнее', 'Details')
      : match.pending ? t('Изменить результат', 'Edit result')
      : match.preMatch ? t('Пре-матч и счёт', 'Pre-match and score') : t('Ввести результат', 'Enter result');
    const target = '/tournament#/games/game/' + match.gameId + (match.mode ? '/' + match.mode : '');
    const action = link(target, label, 'home-cta');
    action.append(icon('arrow'));
    const card = el('div', '', 'home-match');
    card.append(title, action);
    fill(matchPanel, card);
  }
  async function loadMatch(user) {
    const request = ++matchRequest;
    if (accountId !== user?.id) {
      accountId = user?.id;
      match = null;
      showMatch();
    }
    if (!accountId) return;
    const data = await json('/api/me?view=current-match').catch(() => null);
    if (request !== matchRequest) return;
    match = data?.userId === accountId ? data.match : null;
    showMatch();
  }
  window.addEventListener('kt:session', event => loadMatch(event.detail.user));
  window.KTCompanion?.ready.then(({ user }) => {
    if (!matchRequest) loadMatch(user);
  }).catch(() => {});
  window.addEventListener('pagehide', () => loadMatch(null));

  function seats(event) {
    const team = event.participantMode === 'team';
    const number = event.registrationLimit || event.participantCount;
    const form = new Intl.PluralRules(locale()).select(number);
    const ru = team ? { one: 'команда', few: 'команды', many: 'команд' } : { one: 'игрок', few: 'игрока', many: 'игроков' };
    const en = team ? 'team' : 'player';
    const noun = t(ru[form], number === 1 ? en : en + 's');
    const count = event.registrationLimit ? event.participantCount + t(' из ', ' of ') + number : number;
    return count + ' ' + noun;
  }
  function schedule(event, details, showTime = false) {
    return window.KTUI.tournamentDate({
      ...event, calendarTimeZone: event.calendarTimeZone || details?.timeZone
    }, { poster: true, time: showTime });
  }
  function place(event, details) {
    if (event.venueMode === 'tts') return 'TTS';
    const city = details?.city || event.venueAddress?.split(',')[0];
    return city && city.length < 30 ? city : t('Вживую', 'In person');
  }

  function showPoster(mode, event, details, upcoming) {
    const container = byId('home-' + mode);
    const format = mode.toUpperCase();
    if (!event) {
      empty(container, t('Пока нет турниров ' + format + ' · Открыть календарь', 'No upcoming ' + format + ' tournaments · View calendar'), calendar);
      return;
    }
    const a = link(path(event), '', 'home-poster');
    const image = details?.posterUrl || event.logoData;
    if (image) a.append(photo(image, 'home-art'));
    const text = el('div', '', 'home-feature-text');
    const status = upcoming ? t('Ближайший турнир', 'Next tournament')
      : event.status === 'in_progress' ? t('Сейчас идёт', 'In progress') : t('Регистрация открыта', 'Registration open');
    text.append(el('span', format + ' · ' + status, 'home-format'));
    const title = el('h2', event.name);
    const year = event.name.match(/ (20\d\d)$/);
    if (year) {
      title.textContent = event.name.slice(0, -4);
      title.append(el('span', year[1]));
    }
    text.append(title);
    if (event.classifiedOnly) text.append(el('span', t('! Только Classified · команды текущего сезона', '! Classified only · current season teams'), 'home-format'));
    const date = upcoming ? schedule(event, details, true) : t('Старт · ', 'Start · ') + schedule(event, details);
    const venue = mode === 'tts' ? ['screen', 'Tabletop Simulator'] : ['pin', place(event, details)];
    for (const [key, value] of [['date', date], venue, ['players', seats(event)]]) {
      const line = el('div');
      line.append(icon(key), value);
      text.append(line);
    }
    if (upcoming) {
      const closed = event.status === 'registration_closed';
      const full = event.registrationLimit && event.participantCount >= event.registrationLimit;
      text.append(el('div', closed ? t('Регистрация закрыта', 'Registration closed')
        : full && event.waitlistEnabled ? t('Лист ожидания', 'Waitlist')
        : full ? t('Мест нет', 'Full') : t('Регистрация открыта', 'Registration open'), 'home-registration'));
    }
    const cta = el('span', t('Открыть турнир', 'View tournament'), 'home-cta');
    cta.append(icon('arrow'));
    text.append(cta);
    a.append(text);
    fill(container, a);
  }

  function showLiveTts(tournaments) {
    const heading = el('div', '', 'home-heading');
    const all = link(catalogue, t('Все турниры', 'All tournaments'));
    all.append(icon('arrow'));
    heading.append(el('h2', t('TTS · Сейчас идут', 'TTS · In progress')), all);
    const rows = el('div', '', 'home-rows');
    rows.append(...tournaments.map(e => row(path(e), e.name, seats(e) + (e.classifiedOnly ? " · ! Classified" : ""), e.logoData)));
    const list = el('div', '', 'home-live');
    list.append(heading, rows);
    fill(byId('home-tts'), list);
  }

  // Published registrations are sorted by start time across catalogue pages.
  async function loadEvents() {
    const next = new Map(), liveTts = [], others = [];
    let openTts;
    const now = Date.now();
    for (let page = 1; ; page++) {
      const { tournaments, pagination } = await json('/api/tournaments?page=' + page);
      for (const e of tournaments) {
        if (e.status === 'in_progress' && e.venueMode === 'tts') liveTts.push(e);
        const start = Date.parse(e.startsAt);
        if (!modes.includes(e.venueMode) || !Number.isFinite(start)) continue;
        if (e.status !== 'registration_open' && e.status !== 'registration_closed') continue;
        if (start <= now) {
          if (e.venueMode === 'tts' && e.status === 'registration_open') openTts = e;
        } else if (!next.has(e.venueMode)) {
          next.set(e.venueMode, e);
        } else if (e.status === 'registration_open' && others.length < 3) {
          others.push(e);
        }
      }
      if (!pagination || page >= pagination.totalPages || !tournaments.length ||
          tournaments.some(e => ['completed', 'cancelled'].includes(e.status)) ||
          (next.size === modes.length && others.length === 3)) break;
    }
    const irl = next.get('irl');
    const singleLive = liveTts.length === 1 && Number.isFinite(Date.parse(liveTts[0].startsAt));
    const tts = next.get('tts') || openTts || (singleLive ? liveTts[0] : null);
    const visible = [irl, tts, ...others].filter(Boolean);
    const months = new Set(visible.map(e => e.startsAt.slice(0, 7)));
    const calendars = await Promise.all([...months].map(month =>
      json('/api/calendar-events?month=' + month).catch(() => ({ events: [] }))));
    const events = calendars.flatMap(data => data.events);
    const details = new Map(events.filter(e => e.tournament?.slug).map(e => [e.tournament.slug, e]));
    return { irl, tts, upcomingTts: next.has('tts'), liveTts, details, others };
  }

  function renderEvents({ irl, tts, upcomingTts, liveTts, details, others }) {
    showPoster('irl', irl, details.get(irl?.slug), true);
    if (!tts && liveTts.length) showLiveTts(liveTts);
    else showPoster('tts', tts, details.get(tts?.slug), upcomingTts);
    if (others.length) {
      fill(news, ...others.map(e => {
        const data = details.get(e.slug);
        const description = [schedule(e, data), place(e, data), t('Открыта регистрация', 'Registration open')];
        if (e.classifiedOnly) description.push(t('! Только Classified', '! Classified only'));
        return row(path(e), e.name, description.join(' · '), data?.posterUrl || e.logoData);
      }));
    } else empty(news, t('Все события в календаре', 'See the calendar'), calendar);
  }

  async function showChanges() {
    const language = locale();
    try {
      const { page } = await json('/api/documentation/' + language + '/changelog');
      if (language !== locale()) return;
      const releases = page.markdown.split(/^##\s+/m).slice(1, 4);
      if (!releases.length) throw Error('No releases');
      fill(updates, ...releases.map(chunk => {
        const [heading, ...lines] = chunk.split(/\r?\n/);
        const [version, date] = heading.split(/\s+[-–—]\s+/);
        const summary = lines.find(line => /^[-*] /.test(line))?.slice(2).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_\x60]/g, '');
        const headline = summary?.split(/[.:]\s+/)[0] || heading;
        const item = row(changelog, headline, date || '', null);
        item.prepend(el('b', version, 'home-version'));
        return item;
      }));
    } catch {
      if (language === locale()) empty(updates, t('Открыть историю изменений', 'View Changelog'), changelog);
    }
  }

  let events;
  loadEvents().then(result => {
    events = result;
    renderEvents(result);
  }).catch(() => {
    for (const mode of modes) empty(byId('home-' + mode), mode.toUpperCase() + t(' · Открыть календарь', ' · View calendar'), calendar);
    empty(news, t('Открыть все турниры', 'Browse tournaments'), catalogue);
  });
  showChanges();
  window.addEventListener('kt:locale', () => {
    showMatch();
    if (events) renderEvents(events);
    showChanges();
  });
})();
