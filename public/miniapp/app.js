(() => {
  "use strict";
  const tg = window.Telegram?.WebApp;
  const initData = tg?.initData || "";
  const i18n = window.KTMiniI18n;
  // Telegram/browser language is a loading-screen hint only. The server returns
  // the account's current bot preference after authentication and on refresh.
  let locale = i18n.normalize(tg?.initDataUnsafe?.user?.language_code || navigator.language);
  const ordering = window.KTMiniSorting;
  const sortViews = new Map();
  const tr = (key, values) => i18n.text(key, locale, values);
  const content = document.getElementById("content");
  const nav = document.getElementById("bottom-nav");
  const connection = document.getElementById("connection");
  const launch = new URLSearchParams(location.search);
  const icons = {
    tournament: '<path d="M8 3h8v6a4 4 0 0 1-8 0V3Z"/><path d="M8 5H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4M12 13v5m-4 3h8m-7-3h6"/>',
    match: '<path d="m4 3 6 4 7 10-3 2L6 9 4 3Zm16 0-6 4-2 3m-2 4-3 4-3 3m12-4 4 4M4 17l3 4m10-4-3 4"/>',
    standings: '<path d="M4 20h16M5 20V10h4v10m2 0V4h4v16m2 0v-7h4v7"/>',
    log: '<path d="M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',
    profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
    refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 6a8 8 0 0 1 14 6M4 12a8 8 0 0 0 14 6"/>',
    theme: '<path d="M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10Z"/>',
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    date: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18"/>',
    fee: '<circle cx="12" cy="12" r="9"/><path d="M10 18V7h3a3 3 0 0 1 0 6H8m0 2.5h6"/>',
    pin: '<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>'
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.tournament}</svg>`;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const integer = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
  const statuses = { in_progress: "Идёт турнир", registration_open: "Регистрация открыта", registration_closed: "Скоро начало", completed: "Завершён", cancelled: "Отменён", open: "Можно внести счёт", pending_confirmation: "Ожидает подтверждения" };
  const state = { token: null, csrf: null, user: null, data: null, detail: null, game: null, slug: launch.get("tournament"), dirty: false, busy: false, sequence: 0, query: "", onlyMine: false, ready: false };
  const tabs = [["match", "Мои игры"], ["tournament", "Мой турнир"], ["standings", "Таблица"], ["log", "История"], ["profile", "Профиль"]];
  let linking = false, bootSequence = 0;
  const linkFlow = window.KTMiniLinkFlow.create({ fetch: (...args) => fetch(...args), initData,
    clearPassword() { const input = document.getElementById("link-password"); if (input) input.value = ""; },
    onChange(view) { if (linking) { applyLocale(view.locale); renderLink(view); } },
    onAuthenticated: session => acceptSession(session, true)
  });

  const gameLog = window.KTMiniGameLog.create({ api, tr, esc, icon, stat, heading, empty, playerName, teamLink, locale: () => locale,
    websiteButton: (...args) => websiteButton(...args),
    // A saved change ends the form, so leaving it needs no question.
    async done(hash, text) {
      state.dirty = false; tg?.disableClosingConfirmation?.();
      history.replaceState(null, "", hash); previousHash = hash;
      tg?.HapticFeedback?.notificationOccurred("success"); toast(text);
      await loadScreen({ refresh: true }); window.scrollTo(0, 0);
    }
  });

  function renderLink(view) {
    const name = document.getElementById("link-name")?.value || "";
    nav.hidden = true; connection.hidden = true;
    content.setAttribute("aria-busy", String(view.busy));
    document.getElementById("refresh-button").disabled = view.busy;
    if (view.stage === "confirm" || view.stage === "submitting") tg?.BackButton?.show?.();
    else tg?.BackButton?.hide?.();
    const error = view.error ? `<p id="link-error" class="notice error" role="alert" tabindex="-1">${esc(i18n.linkError(view.error, locale))}</p>` : "";
    const disabled = view.busy ? " disabled" : "";
    const restart = view.restartRequired;
    const confirmation = view.stage === "confirm" || view.stage === "submitting";
    content.innerHTML = `<section class="card link-card" aria-labelledby="link-title"><div class="link-emblem">${icon("shield")}</div><h1 id="link-title" tabindex="-1">${tr(confirmation ? "Подключить Telegram" : "Войти в KT Companion")}</h1>${confirmation ? `
      <p class="subtle">${tr("Подключить этот Telegram к вашему аккаунту KT Companion?")}</p>
      <dl class="link-identities"><div><dt>KT Companion</dt><dd>${esc(view.account.name)}</dd></div><div><dt>Telegram</dt><dd>${esc(view.telegram.displayName)}${view.telegram.username ? `<small>@${esc(view.telegram.username)}</small>` : ""}</dd></div></dl>
      ${error}<p class="subtle">${tr("Подключение произойдёт только после подтверждения.")}</p>
      <div class="link-actions"><button type="button" class="primary wide" data-link-confirm${disabled}>${tr(view.busy ? "Подключаем…" : "Подключить Telegram")}</button><button type="button" class="secondary wide" data-link-back${disabled}>${tr("Назад")}</button></div>` : `
      <p class="subtle">${tr("Войдите в свой аккаунт, чтобы подключить Telegram")}</p>
      ${error}${restart ? `<button type="button" class="primary wide" data-link-back${disabled}>${tr(view.busy ? "Загружаем…" : "Войти ещё раз")}</button>` : `<form id="link-form" aria-describedby="${view.error ? "link-error" : "link-help"}">
      <label class="link-field" for="link-name">${tr("Имя или email")}<input id="link-name" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="254" value="${esc(name)}" required${disabled}></label>
      <label class="link-field" for="link-password">${tr("Пароль")}</label><div class="link-password"><input id="link-password" name="password" type="password" autocomplete="current-password" maxlength="256" aria-describedby="link-help" required${disabled}><button type="button" class="secondary" data-link-password aria-controls="link-password" aria-pressed="false"${disabled}>${tr("Показать пароль")}</button></div>
      <p id="link-help" class="subtle link-help">${tr("После входа вы сможете проверить и подтвердить привязку.")}</p>
      <button type="submit" class="primary wide"${disabled}>${tr(view.busy ? "Проверяем…" : "Продолжить")}</button></form>`}
      <div class="link-support"><a data-external href="/account-email.html#forgot">${tr("Забыли пароль?")}</a><a data-external href="/tournament#register">${tr("Создать аккаунт")}</a></div>
      <p class="subtle link-fallback">${tr("Также можно подключить Telegram через профиль сайта.")} <a data-external href="/tournament#/profile">${tr("Профиль на сайте")}</a></p>`}</section>`;
    if (!view.busy) {
      const focus = view.error ? document.getElementById("link-error") : confirmation || restart ? document.getElementById("link-title") : document.getElementById("link-name");
      focus?.focus({ preventScroll: true });
    }
  }
  async function acceptSession(session, newlyLinked = false) {

    linking = false; linkFlow.dispose(); tg?.BackButton?.hide?.();
    applyLocale(session.locale);
    state.token = session.accessToken || null; state.csrf = session.csrfToken; state.user = session.user; state.ready = true;
    document.getElementById("refresh-button").disabled = false;
    if (newlyLinked) {
      gameLog.reset();
      state.data = null; state.detail = null; state.game = null;
      if (!explicitDestination) { history.replaceState(null, "", location.pathname + location.search + "#match"); previousHash = location.hash; }
      toast(tr("Telegram подключён"));
    }
    await loadScreen({ refresh: true });
  }

  function sortView(surface) {
    const scope = state.slug || "all";
    const key = `${surface}:${scope}`;
    if (!sortViews.has(key)) sortViews.set(key, { key: null, direction: "asc" });
    return sortViews.get(key);
  }
  function statisticsSortScope(element, surface) {
    return surface === "standings" && element?.closest?.("[data-statistics-table]")?.dataset.statisticsTable === surface;
  }
  function sortHeading(surface, key, label) {
    const view = sortView(surface), active = view.key === key;
    return `<th scope="col" aria-sort="${active ? view.direction === "asc" ? "ascending" : "descending" : "none"}"><button type="button" class="sort-button" data-sort-surface="${surface}" data-sort-key="${key}" aria-label="${esc(tr("Сортировать: {column}", { column: label }))}">${esc(label)}<span aria-hidden="true">${active ? view.direction === "asc" ? " ↑" : " ↓" : " ↕"}</span></button></th>`;
  }
  function sortReset(surface) { return `<button type="button" class="secondary sort-reset" data-sort-reset="${surface}">${tr("Сбросить сортировку")}</button>`; }


  function updateSortedSurface(surface) {
    if (surface !== "standings") return;
    const active = document.activeElement;
    document.getElementById("standings-body").innerHTML = tableBody();
    document.getElementById("standings-head").innerHTML = standingsHead();
    if (active && !active.isConnected) {
      const attrs = Object.entries(active.dataset).filter(([key]) => ["sortSurface", "sortKey", "sortReset", "sortDirection", "listSort"].includes(key));
      const selector = attrs.map(([key, value]) => `[data-${key.replace(/[A-Z]/g, c => "-" + c.toLowerCase())}="${value}"]`).join("");
      if (selector) document.querySelector(selector)?.focus({ preventScroll: true });
    }
  }




  function route() {
    const [screen, ...path] = location.hash.slice(1).split("/");
    return { screen: tabs.some(([key]) => key === screen) ? screen : "tournament", id: integer(path[0]), path };
  }
  function urlImage(value) {
    if (typeof value !== "string") return "";
    if (/^data:image\/(png|jpeg|webp|gif);base64,/.test(value)) return value;
    try { const url = new URL(value, location.origin); return url.origin === location.origin && url.pathname.startsWith("/") ? url.href : ""; } catch { return ""; }
  }
  const websiteTournament = slug => "/tournaments/" + encodeURIComponent(slug);
  const websiteButton = (href, text = tr("Открыть на сайте")) => `<a class="secondary" data-external href="${esc(href)}">${esc(text)}${icon("arrow")}</a>`;
  function websiteName(path, name) {
    if (!path || !name) return esc(name);
    return `<a class="entity-link" data-external href="${esc(path)}" target="_blank" rel="noopener">${esc(name)}</a>`;
  }
  function playerName(player, game) {
    // A tournament player ID can be a local seat. Only legacy challenges use account IDs here.
    const userId = player.userId === undefined && game?.sourceType === "challenge" ? player.id : player.userId;
    return websiteName(window.KTEntityLinks.playerPath({ userId, isProxy: player.isProxy, hasProfile: player.hasProfile }), player.name);
  }
  function teamLink(value) {
    return websiteName(window.KTEntityLinks.teamPath(value), window.KTCustomKillTeams.display(value));
  }
  function clubName(team, name) {
    return websiteName(team?.slug ? `/teams/${encodeURIComponent(team.slug)}` : "", name);
  }
  function matchFaction(player, game) {
    if (player.factionHidden) return "";
    const score = game.status === "completed" && game.result?.scores?.[player.id];
    const faction = score?.faction || score?.killTeam || score?.team || player.faction;
    return faction ? teamLink(faction) : "";
  }
  function badge(status) { return `<span class="badge ${["in_progress", "open", "pending_confirmation"].includes(status) ? "active" : status === "completed" ? "good" : ""}">${esc(tr(statuses[status] || status))}</span>`; }
  function heading(title) { return `<div class="page-heading"><h1>${esc(title)}</h1></div>`; }
  function empty(title, text, actions = "", type = "tournament") { return `<section class="card empty">${icon(type)}<h2>${esc(title)}</h2><p>${esc(text)}</p>${actions ? `<div class="actions">${actions}</div>` : ""}</section>`; }
  function stat(value, label, accent = false) { return `<div><dt>${esc(label)}</dt><dd${accent ? ' class="accent"' : ""}>${esc(value ?? "—")}</dd></div>`; }
  function tournamentDate(tournament) {
    const at = new Date(tournament.startsAt ?? NaN);
    if (!Number.isFinite(at.getTime())) return tr("Дата уточняется");
    const format = timeZone => new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-GB", {
      timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
      hourCycle: "h23", timeZoneName: "shortOffset"
    }).format(at).replace(/\s*г\.(?=,|$)/, "");
    const local = format();
    const viewer = `${local} (${tr("ваше время")})`;
    if (tournament.venueMode === "tts") return viewer;
    const zone = tournament.calendarTimeZone || "UTC";
    const venue = format(zone);
    const label = zone === "Europe/Moscow" ? venue.replace("GMT+3", tr("МСК")) : venue;
    return venue === local ? label : `${label}<br>${viewer}`;
  }
  function tournamentFee(tournament) {
    const fee = tournament.entryFee;
    if (fee == null && !(tournament.venueMode === "irl" && tournament.calendarTimeZone)) return "";
    const value = fee == null ? tr("Уточняется") : Number(fee) === 0 ? tr("Бесплатно")
      : new Intl.NumberFormat(locale, { style: "currency", currency: "RUB", minimumFractionDigits: 0 }).format(fee);
    return `<div>${icon("fee")}<span>${tr("Стоимость участия")} · ${esc(value)}</span></div>`;
  }
  function avatar(player) { const image = urlImage(player.avatarUrl); return `<span class="avatar">${image ? `<img src="${esc(image)}" alt="" loading="lazy">` : esc((player.name || "?").slice(0, 1).toUpperCase())}</span>`; }
  function playerIsMe(player) { return !player.isProxy && (player.userId ?? player.id) === state.user.id; }
  function scores(game) { return game.pendingResult?.result?.scores || game.result?.scores || null; }
  function scoreLine(game) { const points = scores(game); return points ? (game.players || []).map(p => points[p.id]?.total ?? "—").join(" : ") : "VS"; }
  function roundOf(game) { return game.tournamentMatch?.roundNumber || game.teamMatch?.roundNumber; }
  function missionName(value) { return typeof value === "string" ? value : value?.critOp || value?.name || value?.title || tr("Не назначена"); }
  function chosenTournament() { return state.detail?.tournament || state.data?.tournaments.find(t => t.slug === state.slug); }
  function gamesForSelection() { return (state.data?.games || []).filter(g => !state.slug || g.tournament?.slug === state.slug).sort((a, b) => {
    const order = { pending_confirmation: 0, open: 1, completed: 2, cancelled: 3 };
    return (order[a.status] ?? 4) - (order[b.status] ?? 4) || (roundOf(b) || 0) - (roundOf(a) || 0) || b.id - a.id;
  }); }

  async function api(path, body, method = "GET") {
    const headers = { "X-KT-Locale": locale };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      if (!state.token && state.csrf) { headers["X-CSRF-Token"] = state.csrf; headers["X-Telegram-Account"] = String(state.user.id); }
    }
    let response;
    try { response = await fetch("/api/miniapp" + path, { method, headers, credentials: initData || state.token ? "omit" : "same-origin", cache: "no-store", body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) }); }
    catch { throw new Error(tr("Нет связи с сервером. Проверьте подключение и попробуйте снова.")); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { const err = new Error(i18n.error(data.error, response.status, locale)); err.status = response.status; throw err; }
    return data;
  }
  function toast(text) { const element = document.getElementById("toast"); element.textContent = text; element.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { element.hidden = true; }, 4000); }
  function showError(err) {
    connection.innerHTML = `<span>${esc(err.message)}</span><button type="button" class="secondary" data-retry>${tr("Обновить")}</button>`;
    connection.hidden = false;
    if (err.status === 401) { state.ready = false; nav.hidden = true; content.innerHTML = empty(tr("Нужно войти снова"), err.message, websiteButton("/tournament#/profile", tr("Профиль на сайте")), "shield"); }
  }
  async function confirmAction(title, text) {
    const dialog = document.getElementById("confirm-dialog");
    document.getElementById("confirm-title").textContent = title;
    document.getElementById("confirm-copy").textContent = text;
    dialog.returnValue = "cancel";
    dialog.showModal();
    return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true }));
  }
  function selectionUrl(hash = location.hash) {
    const search = state.slug ? "?tournament=" + encodeURIComponent(state.slug) : "";
    return location.pathname + search + hash;
  }
  function rememberSelection() {
    const url = selectionUrl();
    if (url !== location.pathname + location.search + location.hash) history.replaceState(null, "", url);
    try { localStorage.setItem("kt-miniapp-tournament:" + state.user.id, state.slug || ""); } catch {}
  }
  function defaultTournament() {
    const available = state.data.tournaments;
    let stored;
    try { stored = localStorage.getItem("kt-miniapp-tournament:" + state.user.id); } catch {}
    const mine = available.filter(t => state.data.myTournamentIds.includes(t.id));
    return mine.find(t => t.status === "in_progress")?.slug || mine.find(t => ["registration_open", "registration_closed"].includes(t.status))?.slug || available.find(t => t.slug === stored)?.slug || mine[0]?.slug || available.find(t => t.status === "in_progress")?.slug || available[0]?.slug || null;
  }
  function picker() {
    if (!state.data.tournaments.length) return "";
    const list = [...state.data.tournaments].sort((a, b) => Number(state.data.myTournamentIds.includes(b.id)) - Number(state.data.myTournamentIds.includes(a.id)));
    return `<label class="picker">${tr("Турнир")}<select data-tournament aria-label="${tr("Выбрать турнир")}">${list.map(t => `<option value="${esc(t.slug)}"${t.slug === state.slug ? " selected" : ""}>${state.data.myTournamentIds.includes(t.id) ? "★ " : ""}${esc(t.name)} · ${esc(tr(statuses[t.status] || t.status))}${t.classifiedOnly ? " · ! Classified" : ""}</option>`).join("")}</select></label>`;
  }
  function matchLink(game) {
    const players = game.players || [];
    const label = [tr("Открыть игру"), players.map(p => p.name).join(" — "), scoreLine(game)].join(" · ");
    return `<div class="match-link"><span><strong>${players.map(p => playerName(p, game)).join(" — ")}</strong>
      <small>${roundOf(game) ? `${tr("Раунд")} ${roundOf(game)} · ` : ""}${esc(tr(statuses[game.status] || game.status))}</small></span>
      <a class="score" href="#match/${esc(game.id)}" aria-label="${esc(label)}">${esc(scoreLine(game))}</a></div>`;
  }
  function standingsRows() {
    const detail = state.detail;
    if (!detail) return [];
    const team = detail.tournament.participantMode === "team";
    const final = detail.tournament.status === "completed" && Array.isArray(detail.finalResults) && detail.finalResults.length ? detail.finalResults : null;
    const entries = team ? detail.rosters || [] : [...(detail.participants || []), ...(detail.removedParticipants || [])];
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    return (final || detail.standings || []).map(row => {
      const entity = byId.get(team ? row.rosterId : row.participantId);
      const own = team ? entity?.captainUserId === state.user.id || entity?.members?.some(m => m.userId === state.user.id && !m.endedAt) : entity?.userId === state.user.id;
      const factions = team || entity?.factionHidden || entity?.tbd ? [] : entity?.factions?.length ? entity.factions : [entity?.faction].filter(Boolean);
      return { ...row, player: team ? null : entity, club: team ? entity?.team : null, factions,
        name: team ? entity?.name : entity?.user?.name || entity?.displayName,
        faction: team ? entity?.team?.name || entity?.teamNameSnapshot : factions.map(window.KTCustomKillTeams.display).join(" / "),
        own, removed: !team && entity?.status === "removed", points: team ? row.teamTournamentPoints : row.matchPoints, rank: row.rank ?? row.place };
    });
  }
  function tournamentScreen() {
    const t = chosenTournament();
    let html = heading(tr("Мой турнир")) + picker();
    if (!t) return html + empty(tr("Пока нет турниров"), tr("Когда организатор опубликует турнир, он появится здесь."), websiteButton("/tournament#/tournaments", tr("Турниры на сайте")));
    const isMine = state.data.myTournamentIds.includes(t.id);
    const waiting = t.viewer?.waitlistId;
    const count = state.detail?.rosters?.filter(r => r.status !== "withdrawn").length ?? state.detail?.participants?.length ?? t.participantCount;
    const queue = t.waitlistEnabled && t.registrationLimit && t.status === "registration_open" &&
      !(Date.parse(t.registrationDeadline) <= Date.now()) &&
      (state.detail?.waitlist?.length || count >= t.registrationLimit);
    const myRow = standingsRows().find(row => row.own);
    const games = gamesForSelection();
    const active = games.filter(g => ["open", "pending_confirmation"].includes(g.status));
    const round = state.detail?.rounds?.at(-1);
    const pairing = pairingList(active.length > 0);
    html += pairing;
    html += `<section class="card hero"><div class="hero-top">${badge(t.status)}<span class="badge">${t.venueMode === "irl" ? tr("За столом · IRL") : "Tabletop Simulator"}</span></div><h2>${esc(t.name)}</h2>
      <div class="meta-list">
        <div>${icon("date")}<span>${tournamentDate(t)}</span></div>
        ${tournamentFee(t)}
        ${t.venueAddress ? `<div>${icon("pin")}<span>${esc(t.venueAddress)}</span></div>` : ""}
        <div>${icon("profile")}<span>${t.participantMode === "team" ? esc(tr("Командный · {count} игроков в составе", { count: t.teamSize || "" })) : tr("Индивидуальный")} · ${t.format === "single_elimination" ? tr("На выбывание") : tr("Швейцарская система")}${t.customAllowed ? " · " + tr("Разрешены кастомные команды") : ""}${t.classifiedOnly ? " " + window.KTEntityLinks.classifiedBadge(locale) : ""}</span></div>
      </div>
      <div class="actions"><a class="primary" href="#match${active[0] ? "/" + active[0].id : ""}">${tr("Мои игры")}${icon("arrow")}</a><a class="secondary" href="#standings">${tr("Таблица")}</a></div></section>`;
    html += `<dl class="kt-metric-strip">${stat(myRow?.rank, tr("Ваше место"), true)}${stat(round?.roundNumber || "—", tr("Текущий раунд"))}${stat(count, t.participantMode === "team" ? tr("Команд") : tr("Участников"))}</dl>`;
    if (waiting) {
      const status = t.viewer.waitlistOpen ? tr("Вы в листе ожидания · № {position}", { position: t.viewer.waitlistPosition }) : tr("Заявка осталась в листе ожидания.");
      html += `<div class="notice">${esc(status)}${websiteButton(websiteTournament(t.slug) + "#waitlist", tr("Лист ожидания"))}</div>`;
    } else if (!isMine && queue) {
      html += `<div class="notice">${tr("Свободные места распределяет организатор.")}${websiteButton(websiteTournament(t.slug), tr("Встать в лист ожидания"))}</div>`;
    } else if (!isMine) html += `<div class="notice">${tr("Вы смотрите этот турнир как зритель. Подать заявку можно на странице турнира.")}</div>`;
    if (games.length || (!pairing && !waiting)) {
      html += `<div class="section-title"><h2>${active.length ? tr("Следующая игра") : tr("Ваши игры")}</h2><span>${games.length}</span></div>`;
      html += games.length ? `<div data-games-surface="tournamentGames">${games.slice(0, 4).map(matchLink).join("")}</div>` : empty(tr("Пары ещё нет"), isMine ? tr("Соперник появится после публикации пары организатором.") : tr("После регистрации здесь появятся ваши турнирные игры."), "", "match");
    }
    const bye = round?.matches?.find(m => m.isBye && [m.participantA, m.participantB].some(p => p?.userId === state.user.id));
    if (bye) html += `<div class="notice">${tr("В этом раунде у вас BYE — игра без соперника. Результат учитывается системой автоматически.")}</div>`;
    html += `<details><summary>${tr("О турнире и правила")}</summary><p class="subtle">${esc(t.description || t.rulesSummary || tr("Подробности доступны на странице турнира."))}</p>${websiteButton(websiteTournament(t.slug), isMine || waiting ? tr("Страница турнира") : tr("Регистрация на сайте"))}</details>`;
    return html;
  }
  function tableFor(game) {
    const tableId = game.tournamentMatch?.tableId || game.teamTournamentGame?.tableId;
    return game.tournamentMatch?.table || state.detail?.rounds?.find(r => r.roundNumber === roundOf(game))?.tables?.find(t => t.id === tableId) || state.detail?.tables?.find(t => t.id === tableId);
  }
  function options(values, selected, blank = tr("Выберите"), labels) { return `<option value="">${esc(blank)}</option>` + values.map(value => `<option value="${esc(value)}"${String(value) === String(selected) ? " selected" : ""}>${esc(labels?.get(value) ?? value)}</option>`).join(""); }
  function layoutOptions(killzone, selected) {
    return options([], null, tr("Не указана")) + TGTVMapCatalog.layoutChoices(killzone).map(map =>
      `<option value="${map.slot}"${Number(selected) === map.slot ? " selected" : ""}>${esc(map.label || map.number)}</option>`
    ).join("");
  }
  function uses2026(game) {
    return (game.approvedOpsId || game.tournament?.approvedOpsId) === "approved-ops-2026";
  }
  function tieFields(game, forced) {
    const saved = game.pendingResult?.result?.tiebreakers;
    const fifth = game.tournament?.fifthTurn;
    const ids = game.players.map(p => p.id);
    const labels = new Map(game.players.map(p => [p.id, p.name]));
    return `<details${forced ? " open hidden data-tie-required" : ""}><summary>${tr("При равном счёте")}</summary>
      <label class="check-row"><input type="checkbox" name="tiebreaker"${forced ? " checked disabled" : saved?.enabled ? " checked" : ""}><span>${tr("Определить победителя по тайбрейкерам")}</span></label>
      <p class="subtle">${fifth ? tr("Бонус Primary Op → Crit + Tac → оставшийся APL → 5-й ход → бросок D6.") : tr("Бонус Primary Op → Crit + Tac → оставшийся APL → бросок кубика.")}</p>
      <div class="form-row">${game.players.map(p => `<div><label for="score-apl-${p.id}">APL · ${esc(p.name)}</label><score-stepper><input id="score-apl-${p.id}" type="number" name="${p.id}:apl" min="0" max="99" inputmode="numeric" value="${saved?.apl?.[p.id] ?? 0}"></score-stepper></div>`).join("")}</div>
      ${fifth ? `<label class="picker">${tr("Результат после 5-го хода")}
        <select name="fifthTurnResult">${options(ids, saved?.fifthTurnResult, tr("Выберите"), labels)}
          <option value="draw"${saved?.fifthTurnResult === "draw" ? " selected" : ""}>${tr("Снова ничья")}</option>
        </select>
        <span class="subtle">${tr("Сыграйте 5-й ход и снова сравните VP, бонус Primary Op, сумму Crit Op и Tac Op, затем оставшийся APL. Оставьте в форме исходный счёт.")}</span>
      </label>` : ""}
      <label class="picker">${tr("Победитель броска D6")}<select name="rollOffWinnerId">${options(ids, saved?.rollOffWinnerId, tr("Не требуется / не выбран"), labels)}</select></label>
    </details>`;
  }
  function tieSummary(game, outcome) {
    if (!outcome?.decidedBy) return "";
    const winner = game.players.find(player => player.id === outcome.winnerId);
    const labels = {primary: tr("Бонус Primary Op"), critTac: "Crit + Tac", apl: "APL", fifthTurn: tr("5-й ход"), rollOff: tr("Бросок D6")};
    return winner ? tr("Победитель — {name} ({reason})", {name: winner.name, reason: labels[outcome.decidedBy]}) : "";
  }
  function scoreForm(game) {
    const points = scores(game) || {};
    const reference = state.data.reference;
    const pack = reference.approvedOpsPacks[game.approvedOpsId || game.tournament?.approvedOpsId || reference.LEGACY_APPROVED_OPS];
    const team = game.sourceType === "team_match_game";
    const forced = game.tournament?.requireMatchTiebreakers || (!team && game.tournament?.format === "single_elimination");
    const setup = game.pendingResult?.result?.killzone || game.teamTournamentGame?.mission || game.tournamentMatch?.mission || {};
    const killzone = TGTVMapCatalog.editionName(setup.killzone || tableFor(game)?.killzone);
    const locked = game.teamTournamentGame?.missionLocked;
    return `<form id="result-form" class="card"><h2>${game.status === "pending_confirmation" ? tr("Изменить результат") : tr("Внести результат")}</h2>${game.players.map(p => {
      const score = points[p.id] || {};
      const choices = p.factions?.length ? p.factions : p.faction ? [p.faction] : Object.keys(window.AO2026_ARCHETYPES);
      const factions = game.tournament?.classifiedOnly ? choices.filter(window.KTEntityLinks.isClassified) : choices;
      return `<fieldset class="score-fieldset" data-player="${p.id}"><legend>${playerName(p, game)}${playerIsMe(p) ? tr(" · вы") : ""}</legend><div class="score-fields">${["crit", "kill", "tac"].map(key => `<div><label for="score-${p.id}-${key}">${key.toUpperCase()} OP</label><score-stepper><input id="score-${p.id}-${key}" type="number" inputmode="numeric" min="0" max="6" step="1" required name="${p.id}:${key}" value="${score[key] ?? ""}" aria-label="${esc(p.name)} — ${key.toUpperCase()} OP"></score-stepper></div>`).join("")}</div><div class="form-row"><label>${tr("Primary Op")}<select name="${p.id}:primary" required>${options(["crit", "kill", "tac"], score.primary)}</select></label><label>Tac Op<select name="${p.id}:tacOp">${options(pack.tacOpOptions, score.tacOp, tr("Не указан"))}</select></label></div>${game.tournament?.classifiedOnly ? window.KTEntityLinks.classifiedBadge(locale) : ""}${factions.length ? `<label class="picker">${tr("Команда")}<team-picker><select name="${p.id}:faction"${p.factions?.length || p.faction ? " required" : ""}>${options(factions, score.faction || (factions.length === 1 ? factions[0] : ""), tr("Найти киллтим"), window.KTCustomKillTeams.pickerLabels(factions))}</select></team-picker></label>` : ""}<div class="score-total"><span>${tr("Всего с бонусом Primary Op")}</span><b data-total="${p.id}">—</b></div></fieldset>`;
    }).join("")}<details${locked ? "" : " open"}><summary>${tr("Миссия и поле")}</summary>${locked ? `<p class="subtle">${esc(missionName(setup))} · ${esc(setup.killzone || tr("Поле назначено организатором"))}. ${tr("Настройки закреплены за парой.")}</p>` : `<div class="form-row"><label>${tr("Киллзона")}<select name="killzone">${TGTVMapCatalog.savedSetOption(killzone)}${options(reference.killzoneOptions, killzone, tr("Не указан"))}</select></label><label>Crit Op<select name="critOp">${options(pack.critOpOptions, setup.critOp, tr("Не указан"))}</select></label></div><label class="picker">${tr("Раскладка")}<select name="layout">${layoutOptions(killzone, setup.layout)}</select></label>`}${uses2026(game) ? `<div class="picker"><span>Kill Op</span>${window.AO2026Match.killOpButton(locale)}</div>` : ""}</details>${!team || forced ? tieFields(game, forced) : ""}<p class="notice" style="margin-top:20px">${game.confirmationRequired ? tr("Результат будет отправлен на подтверждение другой стороне.") : tr("После сохранения результат сразу попадёт в турнирную таблицу.")}</p><div id="result-error" class="notice error" role="alert" hidden></div><button type="submit" class="primary wide">${game.confirmationRequired ? tr("Проверить и отправить") : tr("Проверить и сохранить")}</button></form>`;
  }
  function pairingAction(match, side) {
    if (match.phase === "in_progress") return tr("Паринг завершён. Игры идут.");
    const own = side === "a" ? match.rosterA : match.rosterB;
    if (own?.captainUserId !== state.user.id) return tr("Капитаны определяют пары и условия игр.");
    if (match.captainPairingEnabled === false) return tr("Назначьте пары и условия игр.");
    if ((match.nextAction?.side && match.nextAction.side !== side) ||
        (match.phase === "awaiting_roll" && match.rollHistory?.[match.rollRound - 1]?.[side]) ||
        (match.phase === "shield_selection" && (side === "a" ? match.shieldAConfirmed : match.shieldBConfirmed)) ||
        (match.phase === "sword_selection" && (side === "a" ? match.swordAConfirmed : match.swordBConfirmed))) {
      return tr("Ход капитана соперника.");
    }
    if (match.phase === "awaiting_roll") return match.pairingType === "sword_shield_classic" ? tr("Укажите, кто получил инициативу.") : tr("Бросьте D6 или укажите результат броска.");
    if (match.phase === "mission_ban") return tr("Исключите одну миссию.");
    if (match.phase === "shield_selection") return tr("Выберите щит.");
    if (match.phase === "sword_selection") return tr("Выберите меч.");
    switch (match.nextAction?.kind) {
      case "table": return tr("Выберите стол.");
      case "mission": return tr("Выберите миссию.");
      case "either": return tr("Выберите стол или миссию.");
      case "right": return tr("Выберите, что назначить — пары или столы.");
      case "pairings": return tr("Составьте пары.");
      case "tables": return tr("Распределите столы.");
      case "missions": return tr("Назначьте миссии.");
      default: return tr("Продолжите паринг на сайте.");
    }
  }
  function pairingList(hasActiveGame) {
    return (state.data.teamPairings || []).filter(p => !state.slug || p.tournament?.slug === state.slug).map(p => {
      const match = state.detail?.teamMatches?.find(m => m.id === p.id) || p;
      if (match.phase === "completed" || (hasActiveGame && match.phase === "in_progress")) return "";
      return `<section class="card" data-games-surface="pairings">
        <h2>${tr("Паринг")} · ${tr("Раунд")} ${esc(p.roundNumber)}</h2>
        <strong>${esc(p.rosterA.name)} — ${esc(p.rosterB.name)}</strong>
        <p>${esc(pairingAction(match, p.captainSide))}</p>
        <a class="primary" data-external href="/tournament#/team-matches/${esc(p.id)}">${tr("Открыть паринг")}${icon("arrow")}</a>
      </section>`;
    }).join("");
  }
  function matchScreen() {
    let html = heading(tr("Мои игры")) + picker();
    const games = gamesForSelection();
    const pairing = pairingList(games.some(g => ["open", "pending_confirmation"].includes(g.status)));
    html += pairing;
    if (!state.game) {
      if (pairing) return html;
      html += empty(tr("Нет назначенной игры"), tr("Когда организатор опубликует вашу пару, здесь появятся соперник, стол и форма результата."), `<a class="primary" href="#tournament">${tr("К турниру")}</a>`, "match");
      return html;
    }
    const game = state.game, table = tableFor(game), points = scores(game);
    if (game.sourceType === "challenge") {
      const rating = game.ratingPolicy === "unranked" ? tr("Без рейтинга") : tr("Рейтинговая игра");
      html += `<p class="notice">${game.venueMode === "irl" ? "IRL" : "TTS"} · ${rating}</p>`;
      if (game.status === "completed" && game.players.some(playerIsMe)) html += websiteButton(`/tournament#/games/game/${game.id}`, tr("Изменение результата на сайте"));
    }
    const assigned = game.tournamentMatch?.mission;
    const mission = assigned || game.pendingResult?.result?.killzone || game.result?.killzone || game.teamTournamentGame?.mission;
    const map = assigned?.killzone ? TGTVMapCatalog.find(assigned) : TGTVMapCatalog.find(table) || TGTVMapCatalog.find(mission);
    const imageUrl = table?.imageUrl || map?.imageUrl;
    const killzoneLabel = map ? map.set + " · " + map.number : TGTVMapCatalog.editionName(assigned?.killzone || table?.killzone || mission?.killzone);
    html += `<section class="card hero"><div class="hero-top">${badge(game.status)}${roundOf(game) ? `<span class="badge">${tr("Раунд")} ${roundOf(game)}</span>` : ""}</div><div class="match-intro">${game.players.map((p, i) => `${i ? '<span class="versus">VS</span>' : ""}<div class="player${playerIsMe(p) ? " own" : ""}">${avatar(p)}<strong>${playerName(p, game)}</strong><small>${matchFaction(p, game) || tr("Команда не указана")}${playerIsMe(p) ? tr(" · вы") : ""}</small>${points ? `<span class="match-score">${esc(points[p.id]?.total ?? "—")}</span>` : ""}</div>`).join("")}</div><div class="match-facts"><div><small>${tr("СТОЛ")}</small><b>${esc(table?.tableNumber ?? tr("Уточняется"))}</b></div><div><small>${tr("МИССИЯ")}</small><b>${esc(missionName(mission))}</b> ${uses2026(game) && !game.resultPermissions.canSubmit ? window.AO2026Match.killOpButton(locale) : ""}</div><div><small>KILLZONE</small><b>${esc(killzoneLabel || tr("Уточняется"))}</b></div><div><small>${tr("ФОРМАТ")}</small><b>${game.venueMode === "irl" || game.tournament?.venueMode === "irl" ? tr("За столом · IRL") : "Tabletop Simulator"}</b></div></div>${imageUrl ? `<details><summary>${tr("Схема стола")}</summary><a data-external href="${esc(imageUrl)}"><img class="table-image" src="${esc(imageUrl)}" alt="${tr("Схема назначенного стола")}" loading="lazy"></a></details>` : ""}</section>`;
    const decision = tieSummary(game, (game.pendingResult?.result || game.result)?.tiebreakers);
    if (decision) html += `<p class="notice">${esc(decision)}</p>`;
    if (game.resultPermissions.canReview) html += `<section class="card"><h2>${tr("Проверьте счёт")}</h2><p class="subtle">${game.resultPermissions.requiresCaptainReview ? tr("Подтверждение ожидается от капитана другой команды.") : tr("Другая сторона отправила результат на подтверждение.")}</p><div class="actions"><button class="primary" data-result-action="confirm-result">${icon("check")}${tr("Подтвердить")} ${esc(scoreLine(game))}</button><button class="danger" data-result-action="reject-result">${tr("Вернуть на исправление")}</button></div></section>`;
    else if (game.status === "pending_confirmation" && !game.resultPermissions.canSubmit) html += `<p class="notice">${tr("Ожидаем подтверждение другой стороны. Обновление появится автоматически.")}</p>`;
    if (game.resultPermissions.canSubmit) html += scoreForm(game);
    else if (game.tournament?.tacOpChoice === true && uses2026(game) && game.status === "open" && game.players.some(playerIsMe)) html += '<div id="player-pre-match"></div>';
    if (game.result?.technical) html += `<p class="notice">${tr("Техническая победа")}</p>`;
    else if (points) html += `<details><summary>${tr("Очки по операциям")}</summary><div id="operation-scores">${operationScores(game)}</div></details>`;
    if (games.length > 1) html += `<div class="section-title"><h2>${tr("Другие игры")}</h2></div><div data-games-surface="otherGames">${games.filter(g => g.id !== game.id).slice(0, 8).map(matchLink).join("")}</div>`;
    return html;
  }
  function operationScores(game) {
    const points = scores(game) || {};
    const rows = game.players.map(p => ({ ...points[p.id], player: p }));
    const headings = [["name", tr("Игрок")], ["crit", "Crit"], ["kill", "Kill"], ["tac", "Tac"], ["primaryBonus", tr("Бонус")]];
    return `<div class="table-scroll"><table><thead><tr>${headings.map(([, label]) => `<th scope="col">${esc(label)}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr><td>${playerName(row.player, game)}</td>${["crit", "kill", "tac", "primaryBonus"].map(key => `<td>${key === "primaryBonus" && row[key] != null ? "+" : ""}${esc(row[key] ?? "—")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  function standingsMetrics() {
    const labels = { totalVp: "VP", strengthOfSchedule: "SoS", totalPrimary: tr("Сумма Праймари"), individualWins: tr("Победы"),
      vpDiff: tr("Разница VP"), tacOpPoints: "Tac Op" };
    return ordering.standingsMetrics(state.detail.tournament).map(key => [key, labels[key]]);
  }
  // The mean of opponents' team points is kept unrounded for ranking; show it as the website does.
  function metricValue(row, key) {
    const value = row[key] ?? "—";
    return key === "strengthOfSchedule" && state.detail.tournament.pairingType === "wtc_doubles" && Number.isFinite(Number(value)) ? Number(value).toFixed(2) : value;
  }
  function standingsHead() {
    return [["rank", "#"], ["name", state.detail.tournament.participantMode === "team" ? tr("Команда") : tr("Игрок")], ["points", "TP"], ...standingsMetrics()].map(([key, label]) => sortHeading("standings", key, label)).join("");
  }
  function tableBody() {
    const metrics = standingsMetrics();
    const rows = ordering.sortRows(standingsRows(), sortView("standings"), ordering.columns.standings, locale).filter(row => (!state.onlyMine || row.own) && (!state.query || `${row.name || ""} ${row.faction || ""}`.toLocaleLowerCase(locale).includes(state.query.toLocaleLowerCase(locale))));
    if (!rows.length) return `<tr><td colspan="${3 + metrics.length}">${tr("Ничего не найдено.")}</td></tr>`;
    return rows.map(row => {
      const name = row.player && row.name ? playerName({ ...row.player, name: row.name }) : esc(row.name || tr("Участник"));
      const faction = row.club ? clubName(row.club, row.faction) : row.factions?.map(teamLink).join(" / ") || esc(row.faction || "");
      const label = row.removed ? `<s title="${esc(tr("Снят с турнира"))}">${name}</s>` : name;
      return `<tr${row.own ? ' class="my-row"' : ""}><td><span class="rank">${esc(row.rank)}</span></td><td><strong>${label}${row.own ? ` <span class="accent">${tr("· вы")}</span>` : ""}</strong><small>${faction}</small></td><td class="numeric"><b>${esc(row.points ?? "—")}</b></td>${metrics.map(([key]) => `<td class="numeric">${esc(metricValue(row, key))}</td>`).join("")}</tr>`;
    }).join("");
  }
  function standingsScreen() {
    let html = heading(tr("Турнирная таблица")) + picker();
    if (!state.detail) return html + empty(tr("Таблица ещё не готова"), tr("Выберите опубликованный турнир, чтобы увидеть участников и результаты."));
    const mine = standingsRows().find(r => r.own);
    if (mine) html += `<dl class="kt-metric-strip">${stat(mine.rank, tr("Ваше место"), true)}${stat(mine.points, tr("Турнирные очки"))}${stat(`${mine.wins ?? 0} / ${mine.draws ?? 0} / ${mine.losses ?? 0}`, tr("Победы / ничьи / поражения"))}</dl>`;
    html += `<div class="section-title"><h2>${esc(state.detail.tournament.name)}</h2><span>${state.detail.tournament.status === "completed" ? tr("Итоговая") : tr("Текущая")}</span></div><div class="table-tools"><input id="standings-search" type="search" placeholder="${tr("Найти игрока или команду")}" aria-label="${tr("Поиск по таблице")}" value="${esc(state.query)}"></div><label class="check-row"><input id="only-mine" type="checkbox"${state.onlyMine ? " checked" : ""}><span>${tr("Только моя строка")}</span></label><section class="card table-card" data-statistics-table="standings">${sortReset("standings")}<div class="table-scroll"><table data-statistics-table="standings"><thead><tr id="standings-head">${standingsHead()}</tr></thead><tbody id="standings-body">${tableBody()}</tbody></table></div><p class="table-foot">${tr("TP — турнирные очки · VP — победные очки · SoS — сила соперников. Порядок мест рассчитывается по правилам турнира.")}</p></section>`;
    return html;
  }
  function profileScreen() {
    const { user, profile, notifications } = state.data, stats = profile.stats;
    let html = heading(tr("Профиль"));
    html += `<section class="card"><div class="profile-top">${avatar(user)}<div><h2>${websiteName("/tournament#/profile", user.name)}</h2><p class="subtle">${esc(user.registerNickname || tr("Игрок KT Companion"))}</p></div></div></section><dl class="kt-metric-strip">${stat(user.ratings?.combined ?? user.rating, tr("Общий рейтинг"), true)}${stat(user.ratings?.irl, tr("Рейтинг IRL"))}${stat(user.ratings?.tts, tr("Рейтинг TTS"))}</dl><dl class="kt-metric-strip">${stat(stats.matches, tr("Сыграно матчей"))}${stat(`${stats.winRate}%`, tr("Побед"))}${stat(`${stats.wins} / ${stats.draws} / ${stats.losses}`, tr("П / Н / ПР"))}</dl>`;
    if (profile.teams?.length) html += `<section class="card"><h2>${tr("Мои команды")}</h2>${profile.teams.filter(t => !t.archivedAt).map(t => `<span class="team-chip">${clubName(t, t.name)}</span>`).join("")}</section>`;
    html += `<div class="section-title"><h2>${tr("Последние игры")}</h2></div>${profile.recentGames?.length ? `<div data-games-surface="profileGames">${profile.recentGames.map(matchLink).join("")}</div>` : empty(tr("Первая игра впереди"), tr("Завершённые матчи и ваш прогресс появятся здесь."), "", "match")}`;
    html += notifications ? `<form id="preferences-form" class="card"><h2>${tr("Уведомления в Telegram")}</h2>${notifications.blocked ? `<p class="notice">${tr("Бот заблокирован. Откройте диалог с ним и нажмите Start, чтобы снова получать уведомления.")}</p>` : ""}<label class="check-row"><input name="enabled" type="checkbox"${notifications.enabled ? " checked" : ""}><span>${tr("Получать уведомления")}</span></label>${[["pairings", tr("Турнирные пары")], ["results", tr("Подтверждение результатов")], ["invitations", tr("Вызовы и приглашения")], ["tournaments", tr("Начало турниров")]].map(([key, title]) => `<label class="check-row"><input name="${key}" type="checkbox"${notifications.preferences[key] ? " checked" : ""}><span>${title}</span></label>`).join("")}<button class="primary wide" type="submit">${tr("Сохранить настройки")}</button></form>` : `<section class="card"><h2>${tr("Уведомления в Telegram")}</h2><p class="subtle">${tr("Подключите Telegram к существующему аккаунту в профиле сайта.")}</p>${websiteButton("/tournament#/profile", tr("Подключить аккаунт"))}</section>`;
    html += `<p class="subtle">${tr("Изменить язык: /settings в боте.")}</p>`;
    html += `<div class="actions">${websiteButton("/tournament#/profile", tr("Полный профиль"))}${user.isAdmin || user.canCreateTournaments ? websiteButton("/tournament#/administration/tournaments", tr("Управление турнирами")) : ""}</div>`;
    return html;
  }

  function render() {
    const { screen, path } = route();
    nav.innerHTML = tabs.map(([key, name]) => `<a href="#${key}"${key === screen ? ' aria-current="page"' : ""}>${icon(key)}<span>${esc(tr(name))}</span></a>`).join("");
    nav.hidden = false;
    content.innerHTML = ({ tournament: tournamentScreen, match: matchScreen, standings: standingsScreen, log: () => gameLog.screen(path), profile: profileScreen })[screen]();
    if (screen === "log") gameLog.refreshTotal(content);
    content.setAttribute("aria-busy", "false");
    document.title = `${tr(tabs.find(([key]) => key === screen)[1])} · KT Companion`;
    if (initData && tg?.BackButton) screen === "tournament" ? tg.BackButton.hide() : tg.BackButton.show();
    if (screen === "match" && state.game?.tournament && uses2026(state.game)) {
      const game = state.game;
      const path = `/games/${game.id}/pre-match`;
      const transport = { read: () => api(path), write: body => api(path, body, "POST") };
      const form = document.getElementById("result-form");
      const host = document.getElementById("player-pre-match");
      if (form) window.AO2026Match.attachForm({ form, game, locale, playerName, ...transport, mini: true, refresh: updateTotals });
      else if (host) window.AO2026Match.mount(host, { players: game.players, tournament: game.tournament, locale, playerName, ...transport,
        critOp: (game.teamTournamentGame?.mission || game.tournamentMatch?.mission)?.critOp, onPhase() {} });
    }
    updateTotals();
  }
  async function loadScreen({ silent = false, refresh = false } = {}) {
    const sequence = ++state.sequence;
    if (!silent) content.setAttribute("aria-busy", "true");
    try {
      if (refresh || !state.data) {
        const data = await api("/summary");
        if (sequence !== state.sequence) return;
        state.data = data; state.user = data.user;
        const pending = (data.teamPairings || []).filter(p => p.phase !== "in_progress");
        state.slug ||= (pending.find(p => p.isCaptain) || pending[0])?.tournament?.slug || defaultTournament();
      }
      const current = route();
      let game = null;
      if (current.screen === "match") {
        const selectedId = current.id || gamesForSelection()[0]?.id;
        if (selectedId) game = (await api(`/games/${selectedId}`)).game;
        if (sequence !== state.sequence) return;
        if (game?.tournament?.slug) state.slug = game.tournament.slug;
      }
      if (current.screen === "log") {
        await gameLog.load(current.path, refresh);
        if (sequence !== state.sequence) return;
        // An open form keeps what the player has already chosen.
        if (silent && content.querySelector("[data-log-form]")) { connection.hidden = true; return; }
      }
      let detail = null;
      if (state.slug && !["profile", "log"].includes(current.screen)) {
        // A direct link may point beyond the first page returned by /summary.
        const listed = state.data.tournaments.some(t => t.slug === state.slug);
        try { detail = await api(`/tournaments/${encodeURIComponent(state.slug)}`); }
        catch (err) {
          if (sequence !== state.sequence) return;
          if (listed || err.status !== 404 || game?.tournament?.slug) throw err;
          state.slug = defaultTournament();
          if (state.slug) return loadScreen({ silent });
        }
        if (sequence !== state.sequence) return;
        if (!listed && detail) state.data.tournaments.push(detail.tournament);
      }
      if (sequence !== state.sequence) return;
      if (silent && (state.dirty || state.busy || document.activeElement?.matches("input,select"))) return;
      // The pre-match panel polls independently and owns the player's unsent selections.
      const choicePanel = silent && game?.status === "open" && content.querySelector(".ao-panel");
      if (choicePanel && !choicePanel.closest("[hidden]") && i18n.normalize(state.data.locale) === locale &&
          JSON.stringify(game) === JSON.stringify(state.game)) { connection.hidden = true; return; }
      applyLocale(state.data.locale);
      if (current.screen !== "log") state.detail = detail;
      state.game = game; rememberSelection();
      if (!state.dirty) tg?.disableClosingConfirmation?.();
      connection.hidden = true; render();
    } catch (err) {
      if (sequence !== state.sequence) return;
      content.setAttribute("aria-busy", "false");
      if (!silent && err.status !== 401) content.innerHTML = empty(tr("Не удалось открыть экран"), err.message, `<button class="primary" data-retry>${tr("Попробовать снова")}</button>`, "shield");
      showError(err);
    }
  }
  function updateTotals() {
    const form = document.getElementById("result-form");
    if (!form) return;
    const data = new FormData(form);
    const scores = [];
    for (const player of state.game.players) {
      const primary = data.get(player.id + ":primary");
      const values = ["crit", "kill", "tac"].map(key => data.get(player.id + ":" + key));
      const score = {crit: Number(values[0]), kill: Number(values[1]), tac: Number(values[2]), primary};
      const valid = primary && values.every(v => v !== "" && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 6);
      if (valid) scores.push({...score, ...KTMatchRules.operationsScore(score)});
      form.querySelector(`[data-total="${player.id}"]`).textContent = valid ? scores.at(-1).total : "—";
    }
    const tie = form.querySelector("[data-tie-required]");
    if (tie) {
      const [a, b] = scores;
      tie.hidden = !a || !b || a.total !== b.total;
      const needApl = !tie.hidden && KTMatchRules.needsApl(a, b);
      const [left, right] = state.game.players.map(player => Number(data.get(player.id + ":apl")));
      tie.querySelector(".form-row").hidden = !needApl;
      const fifth = form.elements.fifthTurnResult;
      if (fifth) {
        fifth.closest("label").hidden = !needApl || left !== right;
        fifth.required = needApl && left === right;
      }
      const roll = form.elements.rollOffWinnerId;
      roll.required = needApl && left === right && (!fifth || fifth.value === "draw");
      roll.closest("label").hidden = !roll.required;
      if (!tie.hidden) {
        const [one, two] = state.game.players;
        return KTMatchRules.tieBreakers(one.id, two.id, a, b, { [one.id]: left, [two.id]: right }, roll.value, fifth?.value);
      }
    }
  }
  function resultBody(form) {
    const data = new FormData(form), game = state.game;
    const points = Object.fromEntries(game.players.map(p => [p.id, Object.fromEntries(["crit", "kill", "tac", "primary", "faction", "tacOp"].map(key => [key, data.get(`${p.id}:${key}`) || ""]))]));
    const tiebreakers = { enabled: data.has("tiebreaker") || Boolean(form.querySelector("[data-tie-required]:not([hidden])")),
      apl: Object.fromEntries(game.players.map(p => [p.id, Number(data.get(`${p.id}:apl`) || 0)])),
      fifthTurnResult: data.get("fifthTurnResult") ?? undefined, rollOffWinnerId: data.get("rollOffWinnerId") || null };
    return { scores: points, tiebreakers, killzone: { killzone: data.get("killzone") || "", critOp: data.get("critOp") || "", layout: data.get("layout") || "" }, revision: game.revision };
  }
  async function saveResult(action, form) {
    if (state.busy) return;
    const gameId = state.game.id;
    const body = form ? resultBody(form) : { revision: state.game.revision };
    const summary = form ? state.game.players.map(p => `${p.name}: ${form.querySelector(`[data-total="${p.id}"]`).textContent}`).join("\n") : scoreLine(state.game);
    const decision = tieSummary(state.game, form ? updateTotals() : state.game.pendingResult?.result?.tiebreakers);
    const explanation = action === "reject-result" ? tr("Результат будет возвращён на исправление.") : state.game.confirmationRequired && action === "result" ? tr("Результат уйдёт на подтверждение другой стороне.") : tr("Результат будет сохранён в системе.");
    state.busy = true;
    try {
      if (!await confirmAction(action === "reject-result" ? tr("Вернуть результат?") : tr("Всё верно?"), [summary, decision].filter(Boolean).join("\n") + "\n\n" + explanation)) return;
      content.querySelectorAll("button").forEach(b => { b.disabled = true; });
      const result = await api(`/games/${gameId}/${action}`, body, "POST");
      state.dirty = false; state.game = result.game;
      tg?.HapticFeedback?.notificationOccurred("success");
      toast(action === "reject-result" ? tr("Результат возвращён на исправление") : result.game.status === "completed" ? tr("Результат сохранён") : tr("Отправлено на подтверждение"));
      await loadScreen({ refresh: true });
    } catch (err) {
      const error = document.getElementById("result-error");
      if (error) { error.textContent = err.message; error.hidden = false; error.scrollIntoView({ block: "center" }); }
      showError(err);
    } finally { state.busy = false; content.querySelectorAll("button").forEach(b => { b.disabled = false; }); }
  }

  async function submitLog(container, request) {
    if (state.busy) return;
    const buttons = [...container.querySelectorAll("button")], error = container.querySelector("[data-log-error]");
    state.busy = true; error.hidden = true; buttons.forEach(button => { button.disabled = true; });
    try { await request(); }
    catch (err) { error.textContent = err.message; error.hidden = false; error.scrollIntoView({ block: "center" }); if (err.status === 401) showError(err); }
    finally { state.busy = false; buttons.forEach(button => { button.disabled = false; }); }
  }

  async function reload() {
    if (state.busy) return;
    if (linking) { if (!linkFlow.snapshot().busy) await linkFlow.cancel(); return; }
    if (state.dirty && !await confirmAction(tr("Обновить данные?"), tr("Несохранённые изменения формы будут потеряны."))) return;
    state.dirty = false;
    if (!state.ready) return boot();
    await loadScreen({ refresh: true });
  }
  function syncTheme() {
    const light = document.documentElement.dataset.theme === "light";
    document.querySelector(".mini-brand img").src = `/brand/kt-companion/mark-${light ? "light" : "dark"}.png`;
    document.getElementById("theme-button").setAttribute("aria-label", light ? tr("Включить тёмную тему") : tr("Включить светлую тему"));
    if (initData && tg?.isVersionAtLeast?.("6.1")) {
      const color = light ? "#f2f3f5" : "#050505";
      tg.setBackgroundColor(color);
      if (tg.isVersionAtLeast("6.9")) tg.setHeaderColor(light ? "#ffffff" : "#101010");
      if (tg.isVersionAtLeast("7.10")) tg.setBottomBarColor(light ? "#ffffff" : "#101010");
    }
  }
  let telegramTheme = null;
  function keepTelegramAppearance() {
    if (!telegramTheme) return;
    document.documentElement.dataset.theme = telegramTheme;
    document.documentElement.lang = locale;
    syncTheme();
  }
  function applyLocale(value) {
    if (value) locale = i18n.normalize(value);
    document.documentElement.lang = locale;
    document.title = `${tr(tabs.find(([key]) => key === route().screen)[1])} · KT Companion`;
    for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = tr(element.dataset.i18n);
    for (const element of document.querySelectorAll('[data-i18n-aria]')) element.setAttribute('aria-label', tr(element.dataset.i18nAria));
    syncTheme();
  }
  async function boot() {
    const current = ++bootSequence;

    linking = false; linkFlow.dispose(); state.token = null; state.csrf = null; state.user = null; state.ready = false; nav.hidden = true;
    document.getElementById("refresh-button").disabled = true;
    content.innerHTML = `<div class="loading"><span class="loader"></span><p>${tr("Загружаем ваши турниры…")}</p></div>`;
    try {
      const session = await api("/session", initData ? { initData } : {}, "POST");
      if (current !== bootSequence) return;
      applyLocale(session.locale);
      if (!session.authenticated) {
        state.ready = false; nav.hidden = true; content.setAttribute("aria-busy", "false");
        if (initData && session.reason === "not_linked" && session.link) { linking = true; linkFlow.start(session); return; }
        content.innerHTML = heading(tr("Турниры в Telegram")) + empty(session.reason === "not_linked" ? tr("Подключите свой аккаунт") : tr("Добро пожаловать"), session.reason === "not_linked" ? tr("В профиле сайта подключите Telegram и подтвердите привязку, затем вернитесь сюда.") : tr("Откройте миниап из бота или войдите в свой аккаунт на сайте."), websiteButton("/tournament#/profile", tr("Открыть профиль сайта")) + `<button class="secondary" data-retry>${tr("Я подключил аккаунт")}</button>`, "shield");
        return;
      }
      await acceptSession(session);
    } catch (err) {
      if (current !== bootSequence) return;
      content.innerHTML = empty(tr("Не удалось войти"), err.message, `<button class="primary" data-retry>${tr("Повторить")}</button>`, "shield"); showError(err);
    } finally { if (current === bootSequence) document.getElementById("refresh-button").disabled = false; }
  }
  document.getElementById("theme-button").innerHTML = icon("theme");
  document.getElementById("refresh-button").innerHTML = icon("refresh");
  document.getElementById("theme-button").addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    if (window.KTAppearance?.setTheme) window.KTAppearance.setTheme(theme);
    else { document.documentElement.dataset.theme = theme; try { localStorage.setItem("tgtv-theme", theme); } catch {} }
    if (telegramTheme) telegramTheme = theme;
    syncTheme();
  });
  document.getElementById("refresh-button").addEventListener("click", reload);
  document.addEventListener("click", async event => {
    const target = event.target.closest("a,button");
    if (!target) return;
    if (target.hasAttribute("data-link-back")) { event.preventDefault(); await linkFlow.cancel(); return; }
    if (target.hasAttribute("data-link-confirm")) { event.preventDefault(); await linkFlow.confirm(locale); return; }
    if (target.hasAttribute("data-link-password")) {
      const input = document.getElementById("link-password"); if (!input) return;
      const shown = input.type === "password"; input.type = shown ? "text" : "password";
      target.textContent = tr(shown ? "Скрыть пароль" : "Показать пароль"); target.setAttribute("aria-pressed", String(shown)); return;
    }
    if (target.dataset.sortSurface) {
      const surface = target.dataset.sortSurface;
      if (!statisticsSortScope(target, surface)) return;
      ordering.toggle(sortView(surface), target.dataset.sortKey, ordering.columns[surface]);
      updateSortedSurface(surface); return;
    }
    if (target.dataset.sortReset || target.dataset.sortDirection) {
      const surface = target.dataset.sortReset || target.dataset.sortDirection;
      if (!statisticsSortScope(target, surface)) return;
      const view = sortView(surface);
      if (target.dataset.sortReset) Object.assign(view, { key: null, direction: "asc" });
      else view.direction = view.direction === "asc" ? "desc" : "asc";
      updateSortedSurface(surface); return;
    }
    if (target.hasAttribute("data-retry")) { event.preventDefault(); await reload(); return; }
    if (target.hasAttribute("data-log-more")) { gameLog.more(); render(); return; }
    if (target.dataset.logRemove) {
      if (state.busy || !await confirmAction(tr("Удалить игру?"), gameLog.describe(target.dataset.logRemove) + "\n\n" + tr("Восстановить её будет нельзя."))) return;
      await submitLog(content, () => gameLog.remove(target.dataset.logRemove)); return;
    }
    if (target.dataset.resultAction) { event.preventDefault(); await saveResult(target.dataset.resultAction); return; }
    if (target.hasAttribute("data-external") && initData && tg?.openLink) { event.preventDefault(); tg.openLink(new URL(target.getAttribute("href"), location.origin).href); return; }
    if (target.getAttribute("href")?.startsWith("#") && (state.dirty || state.busy)) {
      event.preventDefault();
      if (state.busy || !await confirmAction(tr("Перейти в другой раздел?"), tr("Несохранённые изменения формы будут потеряны."))) return;
      state.dirty = false; location.hash = target.getAttribute("href");
    }
  });
  document.addEventListener("change", async event => {
    if (event.target.matches('#result-form select[name="killzone"]')) {
      event.target.form.elements.layout.innerHTML = layoutOptions(event.target.value, null);
    }
    if (event.target.closest("[data-log-form],[data-log-filter]") && gameLog.changed(event.target)) { render(); return; }
    if (event.target.matches("[data-tournament]")) {
      const next = event.target.value;
      if (state.busy || (state.dirty && !await confirmAction(tr("Сменить турнир?"), tr("Несохранённые изменения формы будут потеряны.")))) { event.target.value = state.slug; return; }
      state.slug = next; state.dirty = false; state.query = ""; state.onlyMine = false; rememberSelection();
      if (route().screen === "match" && route().id) { history.replaceState(null, "", "#match"); previousHash = location.hash; }
      await loadScreen();
    }
    if (event.target.id === "only-mine") { state.onlyMine = event.target.checked; document.getElementById("standings-body").innerHTML = tableBody(); }
    if (event.target.closest("#result-form,#preferences-form,[data-log-form]")) { state.dirty = true; tg?.enableClosingConfirmation?.(); updateTotals(); gameLog.refreshTotal(content); }
  });
  document.addEventListener("input", event => {
    if (event.target.id === "standings-search") { state.query = event.target.value; document.getElementById("standings-body").innerHTML = tableBody(); }
    if (event.target.closest("#result-form,[data-log-form]")) { state.dirty = true; tg?.enableClosingConfirmation?.(); updateTotals(); gameLog.refreshTotal(content); }
  });
  document.addEventListener("submit", async event => {
    if (event.target.id === "link-form") {
      event.preventDefault();
      const name = document.getElementById("link-name").value, input = document.getElementById("link-password");
      let password = input.value; input.value = "";
      const submission = linkFlow.submit(name, password); password = ""; await submission; return;
    }
    if (event.target.dataset.logForm) { event.preventDefault(); await submitLog(event.target, () => gameLog.request(event.target)); return; }
    if (event.target.id === "result-form") { event.preventDefault(); await saveResult("result", event.target); }
    if (event.target.id === "preferences-form") {
      event.preventDefault(); if (state.busy) return;
      const data = new FormData(event.target); state.busy = true;
      const submit = event.target.querySelector("button"); submit.disabled = true;
      try {
        await api("/preferences", { enabled: data.has("enabled"), preferences: Object.fromEntries(["pairings", "results", "invitations", "tournaments"].map(key => [key, data.has(key)])) }, "PATCH");
        state.dirty = false; toast(tr("Настройки сохранены")); await loadScreen({ refresh: true });
      } catch (err) { showError(err); } finally { state.busy = false; submit.disabled = false; }
    }
  });
  let previousHash = location.hash;
  window.addEventListener("hashchange", async () => {
    if (state.busy || (state.dirty && !await confirmAction(tr("Перейти в другой раздел?"), tr("Несохранённые изменения формы будут потеряны.")))) { history.replaceState(null, "", previousHash || "#tournament"); return; }
    previousHash = location.hash; state.dirty = false; tg?.disableClosingConfirmation?.();
    if (state.ready) { window.scrollTo(0, 0); await loadScreen(); }
  });
  window.addEventListener("beforeunload", event => { if (state.dirty) { event.preventDefault(); event.returnValue = ""; } });
  window.addEventListener("pagehide", () => { bootSequence++;  state.sequence++; state.ready = false; linkFlow.dispose(); linking = false; });
  window.addEventListener("pageshow", event => { keepTelegramAppearance(); if (event.persisted) boot(); });
  window.addEventListener("kt:appearance", syncTheme);
  window.addEventListener("offline", () => showError(new Error(tr("Нет интернета. Показаны последние загруженные данные."))));
  window.addEventListener("online", () => { if (state.ready && !state.dirty && !state.busy) loadScreen({ silent: true, refresh: true }); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    keepTelegramAppearance();
    if (state.ready && !state.dirty && !state.busy) loadScreen({ silent: true, refresh: true });
  });
  setInterval(() => { if (state.ready && !state.dirty && !state.busy && !document.hidden && !document.activeElement?.matches("input,select")) loadScreen({ silent: true, refresh: true }); }, 45000);
  if (initData) {
    tg.ready(); tg.expand();
    tg.BackButton?.onClick(() => { if (linking) { linkFlow.cancel(); return; } const { screen, path } = route(); location.hash = screen === "log" && path[0] ? "log" : "tournament"; });
    // Inside Telegram the app follows Telegram's colours and the bot's language.
    // The shared theme-boot.js restores the website's saved appearance whenever
    // the window regains focus, so the Telegram one is applied again after it,
    // here and in the pageshow and visibilitychange handlers above.
    const followTelegram = () => { telegramTheme = tg.colorScheme === "light" ? "light" : "dark"; keepTelegramAppearance(); };
    tg.onEvent?.("themeChanged", followTelegram);
    window.addEventListener("focus", keepTelegramAppearance);
    followTelegram();
  }
  const start = tg?.initDataUnsafe?.start_param || launch.get("tgWebAppStartParam") || "";
  const knownHash = /^#(tournament|match(?:\/\d+)?|standings|profile|log(?:\/(?:new|[cm][\w-]+(?:\/edit)?))?)$/;
  const explicitDestination = knownHash.test(location.hash) ||
    tabs.some(([key]) => key === launch.get("screen")) || Boolean(integer(launch.get("game"))) || Boolean(launch.get("tournament")) ||
    /^game_\d+$/.test(start) || start.startsWith("tournament_") || tabs.some(([key]) => key === start);
  let initial = tabs.some(([key]) => key === launch.get("screen")) ? launch.get("screen") : "tournament";
  if (integer(launch.get("game"))) initial = "match/" + integer(launch.get("game"));
  if (/^game_\d+$/.test(start)) initial = "match/" + integer(start.slice(5));
  else if (start.startsWith("tournament_")) { if (!knownHash.test(location.hash) || !state.slug) state.slug = start.slice(11); initial = "tournament"; }
  else if (tabs.some(([key]) => key === start)) initial = start;
  if (initial === "log" && launch.has("add")) initial = "log/new";
  if (!knownHash.test(location.hash)) history.replaceState(null, "", selectionUrl("#" + initial));
  previousHash = location.hash;
  applyLocale(); boot();
})();
