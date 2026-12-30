// The player's own games inside the tournament application: the "Games" section.
// The application loads this file on the first visit to the section, passes the
// view it should restore and calls load() before mount(), like the archive.
window.KTGameLog = (() => {
  "use strict";
  const PAGE = 30, FILTERS = ["team", "season", "venue", "source", "rating"], OPS = ["crit", "tac", "kill"];
  const OP_NAMES = { crit: "Crit Op", tac: "Tac Op", kill: "Kill Op" };
  const LETTERS = { wins: "W", draws: "D", losses: "L" };
  const copy = {
    heading: ["История игр", "Game history"],
    analyticsHeading: ["Аналитика игр", "Game analytics"],
    profileIntro: ["Турниры, челленджи и игры, которые игрок добавил вручную.", "Tournaments, challenges and games the player added by hand."],
    profileEmpty: ["У игрока пока нет игр.", "This player has no games yet."],
    profileSearch: ["Соперник, команда, турнир", "Opponent, team, tournament"],
    rating: ["Рейтинг", "Rating"], ranked: ["Рейтинговые", "Ranked"], rankedGame: ["Рейтинговая", "Ranked"], unranked: ["Без рейтинга", "Unranked"],
    filterGames: ["Фильтры игр", "Filter games"], year: ["Год", "Year"],
    highlights: ["Главное", "Highlights"], results: ["Результаты", "Match results"],
    favoriteTeam: ["Любимый киллтим", "Favorite team"], firstGame: ["Первая игра с датой", "First game recorded"],
    topMap: ["Любимая карта", "Most played map"], topVenue: ["Чаще играли", "Most popular venue"],
    wins: ["Победы", "Wins"], draws: ["Ничьи", "Draws"], losses: ["Поражения", "Losses"],
    detailed: ["С разбивкой очков · {counted} из {total}", "Point breakdown · {counted} of {total} games"],
    weighted: ["Взвешенное среднее · от 3 игр", "Weighted averages · 3+ games"],
    opDetails: ["Все очки за операции", "All operation scores"],
    bestCrit: ["Лучший Crit Op", "Best Crit Op"], bestTac: ["Лучший Tac Op", "Best Tac Op"], bestPrimary: ["Лучший Primary", "Best Primary"],
    played: ["Игр · {count}", "Games · {count}"],
    intro: ["Турнирные игры и челленджи попадают сюда сами. Остальные добавьте вручную.", "Tournament games and challenges appear here on their own. Add the rest by hand."],
    add: ["Добавить игру", "Add a game"], retry: ["Повторить", "Try again"], loading: ["Загружаем игры…", "Loading games…"],
    filters: ["Фильтры", "Filters"], team: ["Киллтим", "Kill team"], season: ["Сезон", "Season"], venue: ["Площадка", "Venue"], source: ["Источник", "Source"],
    allTeams: ["Все киллтимы", "All kill teams"], allSeasons: ["Все сезоны", "All seasons"], allVenues: ["TTS и вживую", "TTS and in person"], allSources: ["Все игры", "All games"],
    irl: ["Вживую", "In person"], tournament: ["Турниры", "Tournaments"], challenge: ["Челленджи", "Challenges"], table: ["Со стола TTS", "From the TTS table"], manual: ["Добавленные вручную", "Added by hand"],
    tournamentOne: ["Турнир", "Tournament"], challengeOne: ["Челлендж", "Challenge"], tableOne: ["Стол TTS", "TTS table"], manualOne: ["Добавлена вручную", "Added by hand"],
    waitingTitle: ["Ждут привязки Steam", "Waiting for a Steam link"], waitingHint: ["Соперник ещё не привязал Steam к KT Companion. Игра попадёт в историю, как только он это сделает.", "The opponent has not linked Steam to KT Companion yet. The game joins the history as soon as they do."],
    waitingUntil: ["Ждём до {date}", "Waiting until {date}"], rated: ["Рейтинговая", "Rated"], unrated: ["Без рейтинга", "Unrated"], notMine: ["Не моя игра", "Not my game"], rejected: ["Игра удалена у обоих игроков.", "The game is removed for both players."],
    undoHint: ["Игра отправлена со стола TTS. В течение суток её можно удалить у обоих игроков.", "Sent from the TTS table. For one day it can be removed for both players."],
    rejectTitle: ["Удалить эту игру?", "Remove this game?"], rejectText: ["Она исчезнет и у соперника. Со стола её можно отправить снова.", "It also disappears for your opponent. It can be sent from the table again."],
    rejectRated: ["Она исчезнет и у соперника, рейтинг обоих вернётся к прежнему. Со стола её можно отправить снова.", "It also disappears for your opponent, and both ratings return to what they were. It can be sent from the table again."],
    history: ["История", "History"], analytics: ["Аналитика", "Analytics"], search: ["Поиск", "Search"], searchPlaceholder: ["Соперник, команда, турнир, заметка", "Opponent, team, tournament, note"], sort: ["Порядок", "Order"],
    newest: ["Сначала новые", "Newest first"], oldest: ["Сначала старые", "Oldest first"], margin: ["Крупные победы", "Biggest wins"], defeat: ["Крупные поражения", "Biggest losses"],
    games: ["Игры", "Games"], winRate: ["Винрейт", "Win rate"], averageScore: ["Средний счёт", "Average score"], bestStreak: ["Лучшая серия побед", "Best win streak"], recent: ["Последние 5 игр", "Last 5 games"],
    result: ["Итог", "Result"], score: ["Счёт", "Score"], teams: ["Команды", "Teams"], opponent: ["Соперник", "Opponent"], map: ["Карта и Crit Op", "Map and Crit Op"], date: ["Дата", "Date"],
    fromRegistration: ["Команда взята из заявки на турнир.", "The kill team comes from the tournament registration."], unknownTeam: ["Команда не записана", "Team not recorded"], unknownPlayer: ["Без имени", "No name"], technical: ["Технический результат", "Technical result"], hasNote: ["есть заметка", "has a note"], versus: ["против", "vs"],
    empty: ["Пока нет игр. Сыграйте турнир или челлендж в компаньоне либо добавьте игру вручную.", "No games yet. Play a tournament or a challenge in Companion, or add a game by hand."],
    noMatches: ["По этим фильтрам игр нет.", "No games match these filters."], reset: ["Сбросить", "Reset"], more: ["Показать ещё {count}", "Show {count} more"],
    activity: ["Игры по месяцам", "Games by month"],
    ownTeams: ["Мои киллтимы", "My kill teams"], ownTeamsHint: ["Лучшие операции выбраны по взвешенному среднему, минимум три игры.", "Best operations use a weighted average over at least three games."],
    matchups: ["Матчапы", "Matchups"], details: ["Подробнее об игре", "Game details"],
    bestOps: ["Лучшие операции", "Best operations"], average: ["Ср. счёт", "Avg score"], noMatchups: ["Матчапов пока нет: зеркальные игры не учитываются.", "No matchups yet: mirror games are not counted."], against: ["Против", "Against"],
    opsAverage: ["Средние очки", "Average points"],
    opsEmpty: ["Пока нет игр с разбивкой очков.", "No games with a point breakdown yet."], primary: ["Primary", "Primary"], primaryPoints: ["Бонус Primary", "Primary bonus"], opScale: ["Средние очки из {max}. Сначала самые частые.", "Average points out of {max}. Most played first."],
    gamesShort: ["Игр: {count} · W: {wins}", "Games: {count} · W: {wins}"], tableEmpty: ["Пока недостаточно данных.", "Not enough data yet."],
    close: ["Закрыть", "Close"], total: ["Итог", "Total"], you: ["Вы", "You"], tournamentName: ["Турнир", "Tournament"], round: ["раунд {round}", "round {round}"], layout: ["схема {layout}", "layout {layout}"], pack: ["Набор", "Pack"], onlyTotal: ["Для этой игры сохранён только итоговый счёт.", "Only the final score is recorded for this game."],
    note: ["Заметка", "Note"], noteHint: ["Заметку видите только вы.", "Only you can see this note."], teamHint: ["В турнире команда не записана. Ваш выбор видите только вы, он учитывается в аналитике этого раздела.", "The tournament has no kill team for this game. Only you can see your choice. It counts in the analytics of this section."],
    openPage: ["Страница игры", "Game page"], edit: ["Изменить", "Edit"], remove: ["Удалить", "Delete"], removeTitle: ["Удалить игру?", "Delete this game?"], removeText: ["Добавленную вручную игру нельзя будет вернуть.", "A game added by hand cannot be restored."], removed: ["Игра удалена.", "Game deleted."],
    formAdd: ["Новая игра", "New game"], formEdit: ["Изменить игру", "Edit game"], formHint: ["Другие игроки увидят игру в вашем профиле. Заметка видна только вам. Игра не влияет на Elo.", "Other players can see this game on your profile. Only you can see your note. The game does not affect Elo."], optional: ["Необязательно", "Optional"], undated: ["Дата не указана", "No date"], choose: ["Выберите", "Choose"],
    opponentFree: ["Выберите игрока Companion или впишите любое имя.", "Pick a Companion player or type any name."], opponentLinked: ["Выбран игрок Companion.", "Companion player selected."],
    playedOn: ["Дата игры", "Date played"], approvedOps: ["Approved Ops", "Approved Ops"], ownTeam: ["Ваш киллтим", "Your kill team"], opponentTeam: ["Киллтим соперника", "Opponent's kill team"], opponentName: ["Имя соперника", "Opponent's name"], killzone: ["Карта", "Map"], notChosen: ["Не указано", "Not specified"],
    critPoints: ["Очки Crit", "Crit points"], tacPoints: ["Очки Tac", "Tac points"], killPoints: ["Очки Kill", "Kill points"], opponentScore: ["Счёт соперника", "Opponent's score"],
    live: ["Ваш счёт {own}, соперник {other}: {outcome}", "You {own}, opponent {other}: {outcome}"], save: ["Сохранить", "Save"], cancel: ["Отмена", "Cancel"], added: ["Игра добавлена.", "Game added."], saved: ["Изменения сохранены.", "Changes saved."],
    network: ["Нет связи с сервером. Проверьте соединение и повторите.", "Cannot reach the server. Check your connection and try again."], failed: ["Не удалось выполнить действие. Повторите попытку.", "Something went wrong. Try again."],
    expired: ["Сессия изменилась. Обновите страницу и войдите снова.", "Your session changed. Reload the page and sign in again."], conflict: ["Игра изменена в другом окне. Обновите страницу.", "This game was changed in another window. Reload the page."], missing: ["Игра не найдена. Обновите страницу.", "Game not found. Reload the page."], invalid: ["Проверьте поля формы.", "Check the form fields."]
  };
  const locale = () => context?.locale === "en" ? "en" : "ru";
  const t = (key, vars = {}) => Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    (copy[key] || [key, key])[locale() === "en" ? 1 : 0]);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const number = value => value == null ? "—" : new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(value);
  // Days follow Yerevan time, like the seasons counted on the server.
  const day = game => !game.playedAt ? t("undated") : new Date(game.playedAt).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Yerevan" });
  const record = row => `${row.wins}-${row.draws}-${row.losses}`;
  const option = (value, label, selected) => `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(label)}</option>`;

  // The application owns the view (filters, order, opened rows), so Back and a
  // page reload restore it. The answer of the server stays here.
  const emptyView = () => ({ filters: Object.fromEntries(FILTERS.map(key => [key, ""])), search: "", sort: "newest", shown: PAGE, open: [] });
  let context = null, view = emptyView(), root = null, dialog = null, filtersOpen = false;
  let log = { user: null, data: null, table: null, catalog: null, csrf: "", error: "", serial: 0 };
  const part = name => root.querySelector(`[data-gl="${name}"]`);
  const filtered = () => Boolean(view.search.trim()) && context.tab === "history" || Object.values(view.filters).some(Boolean);

  function adopt(next) {
    if (log.user !== next.userId || context?.profileId !== next.profileId) {
      dialog?.close();
      log = { user: next.userId, data: null, table: null, catalog: null, csrf: "", error: "", serial: log.serial + 1 };
    }
    context = next; view = next.view;
  }

  function toast(text) {
    let element = document.querySelector(".gl-toast");
    if (!element) {
      element = Object.assign(document.createElement("div"), { className: "gl-toast" });
      element.setAttribute("role", "status");
      document.body.append(element);
    }
    element.textContent = text; element.hidden = false;
    clearTimeout(toast.timer); toast.timer = setTimeout(() => { element.hidden = true; }, 4000);
  }
  // The server answers in Russian, so other languages get a matching own text.
  function explain(error) {
    if ([401, 403].includes(error.status)) return t("expired");
    if (error.status === 409) return error.message && locale() === "ru" ? error.message : t("conflict");
    if (error.status === 404) return t("missing");
    if (error.status === 400) return locale() === "ru" && error.message || t("invalid");
    return error.status ? t("failed") : error.message;
  }
  async function api(path = "", { method = "GET", body } = {}) {
    const activeLog = log, user = log.user, headers = { Accept: "application/json" };
    if (body) Object.assign(headers, { "Content-Type": "application/json", "X-CSRF-Token": log.csrf, "X-Gamelog-Account": String(user) });
    let response;
    try { response = await fetch("/api/gamelog" + path, { method, headers, body: body && JSON.stringify(body), credentials: "same-origin", cache: "no-store" }); }
    catch { throw Error(t("network")); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(Error(result.error || ""), { status: response.status });
    if (log !== activeLog || result.accountId != null && result.accountId !== user) throw Object.assign(Error(""), { status: 401 });
    if (result.csrfToken) log.csrf = result.csrfToken;
    return result;
  }
  async function tableGames(path = "", body) {
    let response;
    try {
      response = await fetch("/api/table-games" + path, { method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
        headers: { Accept: "application/json", ...(body && { "Content-Type": "application/json", "X-KT-Account": String(log.user) }) }, body: body && JSON.stringify(body) });
    } catch { throw Error(t("network")); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(Error(result.error || ""), { status: response.status });
    return result;
  }
  async function loadCatalog() {
    try { log.catalog ||= await api("/catalog"); return true; }
    catch (error) { toast(explain(error)); return false; }
  }

  async function load(next) {
    adopt(next);
    const serial = ++log.serial;
    const query = new URLSearchParams(Object.entries(view.filters).filter(([, value]) => value));
    try {
      const path = context.profileId ? "/players/" + context.profileId : "";
      // Only the player's own history shows games that can still be taken back.
      const [data, table] = await Promise.all([api(path + (query.size ? "?" + query : "")), context.profileId ? null : tableGames().catch(() => null)]);
      if (serial !== log.serial) return false;
      log.data = data; log.error = "";
      // The history opens even when the games from the table cannot be loaded.
      if (table) log.table = table;
    } catch (error) {
      if (serial !== log.serial) return false;
      log.error = explain(error);
    }
    return true;
  }
  // Loads again without leaving the section: after a filter, a saved game or Retry.
  async function refresh() {
    const target = root;
    context.remember();
    target.setAttribute("aria-busy", "true");
    const current = await load(context);
    target.removeAttribute("aria-busy");
    if (current && target === root) render();
  }

  const metric = (label, value) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
  const rate = row => row.games ? Math.round(row.wins / row.games * 100) + "%" : "—";
  const section = (title, hint, body) => `<section class="gl-block"><div class="gl-heading"><h3>${esc(title)}</h3><span>${esc(hint)}</span></div>${body}</section>`;
  const field = (name, label, control, className = "") => `<div class="field ${className}"><label for="gl-${name}">${esc(label)}</label>${control}</div>`;

  function filtersMarkup() {
    const { options } = log.data, { filters } = view;
    const keep = (list, value) => !value || list.some(item => item.id === value) ? list : [...list, { id: value, name: value }];
    const select = (name, label, items, value) => field("filter-" + name, label, `<select id="gl-filter-${name}" name="${name}">${items.map(([id, text]) => option(id, text, value)).join("")}</select>`);
    const history = context.tab === "history";
    const reset = `<button type="reset" class="small-button gl-reset">${esc(t("reset"))}</button>`;
    return `${history ? `<div class="gl-search-row">${field("filter-search", t("search"), `<input type="search" id="gl-filter-search" name="search" autocomplete="off" value="${esc(view.search)}" placeholder="${esc(t(context.profileId ? "profileSearch" : "searchPlaceholder"))}">`, "gl-search")}
      ${filterButton()}${reset}</div>` : ""}
      <div id="gl-options" class="gl-options" ${filtersOpen ? "" : "hidden"}>
      ${history ? "" : `<div class="gl-heading"><strong>${esc(t("filterGames"))}</strong><button type="button" class="dialog-close-button" data-dismiss aria-label="${esc(t("close"))}">×</button></div>`}
      ${select("team", t("team"), [["", t("allTeams")], ...keep(options.teams, filters.team).map(item => [item.id, item.games ? `${item.name} · ${item.games}` : item.name])], filters.team)}
      ${select("season", t("season"), [["", t("allSeasons")], ...keep(options.seasons, filters.season).map(item => [item.id, item.name])], filters.season)}
      ${select("venue", t("venue"), [["", t("allVenues")], ["tts", "TTS"], ["irl", t("irl")]], filters.venue)}
      ${select("source", t("source"), [["", t("allSources")], ...["tournament", "challenge", "table", "manual"].map(key => [key, t(key)])], filters.source)}
      ${select("rating", t("rating"), [["", t("allSources")], ["ranked", t("ranked")], ["unranked", t("unranked")]], filters.rating)}
      ${history ? select("sort", t("sort"), ["newest", "oldest", "margin", "defeat"].map(key => [key, t(key)]), view.sort) : reset}
      </div>`;
  }
  function filterButton() {
    const count = FILTERS.filter(name => view.filters[name]).length;
    return `<button type="button" class="small-button gl-filter-button" data-filters aria-expanded="${filtersOpen}" aria-controls="gl-options">
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M1 2h14L9 9v5l-2-1V9Z"/></svg>
      ${esc(t("filters"))}${count ? " · " + count : ""}</button>`;
  }
  function showFilters(open) {
    filtersOpen = open;
    root.querySelector("[data-filters]").setAttribute("aria-expanded", String(open));
    root.querySelector("#gl-options").hidden = !open;
  }
  const averageScore = data => data.score.games ? `${number(data.score.own)} : ${number(data.score.opponent)}` : "—";
  function mostPlayed(games, key) {
    const counts = new Map();
    for (const game of games) if (game[key]) counts.set(game[key], (counts.get(game[key]) || 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  }
  function summaryMarkup() {
    const { games, statistics: data } = log.data;
    if (!data.games) return "";
    const analytics = context.tab === "analytics";
    const outcomes = Object.keys(LETTERS);
    const first = games.findLast(game => game.playedAt);
    const topVenue = mostPlayed(games, "venue");
    const highlights = analytics
      ? `<div><dt>${esc(t("favoriteTeam"))}</dt><dd>${data.teams.length ? statsTeam(data.teams[0]) : "—"}</dd></div>` +
        metric(t("bestStreak"), data.bestStreak) + metric(t("firstGame"), first ? day(first) : "—")
      : metric(t("averageScore"), averageScore(data)) + metric(t("bestStreak"), data.bestStreak) +
        metric(t("topMap"), mostPlayed(games, "killzone") || "—") + metric(t("topVenue"), topVenue === "irl" ? t("irl") : topVenue || "—");
    return `<div class="gl-block gl-overview ${analytics ? "gl-expanded" : ""}">
      <section><h3>${esc(t("results"))}</h3><div class="gl-record">
        <div><strong>${rate(data)}</strong> ${esc(t("winRate"))}</div><div><b>${data.games}</b> ${esc(t("games"))}</div></div>
        <div class="gl-ratio" aria-hidden="true">${outcomes.map(key => `<i data-outcome="${key}" style="flex:${data[key]}"></i>`).join("")}</div>
        <div class="gl-legend">${outcomes.map(key => `<span data-outcome="${key}">${esc(t(key))} <b>${data[key]}</b></span>`).join("")}</div>
        ${analytics ? `<div class="gl-recent">${esc(t("recent"))}${context.recentGamesMarkup(games)}</div>` : ""}</section>
      ${analytics ? `<section data-gl="months">${monthsMarkup(data.months)}</section>` : ""}
      <section class="gl-highlights"><h3>${esc(t("highlights"))}</h3><dl>${highlights}</dl></section></div>`;
  }

  const margin = game => game.own.total == null || game.other.total == null ? 0 : game.own.total - game.other.total;
  const orders = { newest: () => 0, oldest: null, margin: (a, b) => margin(b) - margin(a), defeat: (a, b) => margin(a) - margin(b) };
  function selectedGames() {
    const query = view.search.trim().toLocaleLowerCase();
    const list = log.data.games.filter(game => !query || [game.team, game.opponentTeam, game.opponent.name, game.tournament?.name, game.killzone,
      game.critOp, game.own.tacOp, game.note].some(value => value?.toLocaleLowerCase().includes(query)));
    return view.sort === "oldest" ? list.reverse() : list.sort(orders[view.sort]);
  }
  const resultBadge = game => `<span class="gl-result" data-outcome="${game.outcome}">${LETTERS[game.outcome]}</span>`;
  const venue = game => game.venue === "irl" ? esc(t("irl")) : "TTS";
  const score = game => game.own.total == null || game.other.total == null ? "—" : `${game.own.total} : ${game.other.total}`;
  // A game added without teams is named after the opponent.
  const teamless = game => game.source === "manual" && !game.team && !game.opponentTeam;
  const opponentLink = game => KTEntityLinks.player(game.opponent, game.opponent.name || t("unknownPlayer"));
  const teamLink = (name, key) => name
    ? KTEntityLinks.team(key?.startsWith("studio:") ? `${key}:${name}` : name, name)
    : esc(t("unknownTeam"));
  const statsTeam = row => KTEntityLinks.team(row.value || row.name, row.name);
  const title = game => teamless(game) ? opponentLink(game)
    : `${teamLink(game.team, game.teamKey)} ${esc(t("versus"))} ${teamLink(game.opponentTeam, game.opponentTeamKey)}`;
  function gamesMarkup() {
    const games = selectedGames(), visible = games.slice(0, view.shown), rest = games.length - visible.length;
    if (!games.length) return `<div class="empty">${esc(t(filtered() ? "noMatches" : context.profileId ? "profileEmpty" : "empty"))}</div>`;
    return `<div class="list">${visible.map(game => `<article class="row-card gl-game">
        ${resultBadge(game)}
        <span class="row-main"><span class="row-title">${title(game)}</span>
          <span class="row-meta">${[!teamless(game) && opponentLink(game), esc(game.tournament?.name || t(game.source + "One")), game.note && esc(t("hasNote"))].filter(Boolean).join(" · ")}</span></span>
        <span class="gl-map">${esc(game.killzone || "")}${game.critOp ? `<small>${esc(game.critOp)}</small>` : ""}</span>
        <span class="gl-date">${esc(day(game))}<small>${[game.venue && venue(game), esc(t(game.rating === "ranked" ? "rankedGame" : "unranked"))].filter(Boolean).join(" · ")}</small></span>
        <button type="button" class="gl-score" data-game="${esc(game.id)}"
          aria-label="${esc([t("details"), game.opponent.name, day(game), score(game)].filter(Boolean).join(" · "))}">${score(game)}</button></article>`).join("")}</div>
      ${rest > 0 ? `<div class="gl-more"><button type="button" class="small-button" data-more>${esc(t("more", { count: Math.min(PAGE, rest) }))}</button></div>` : ""}`;
  }

  function monthsMarkup(months) {
    const years = [...new Set(months.map(row => row.month.slice(0, 4)))].reverse();
    const year = years.includes(view.year) ? view.year : years[0];
    const heading = `<h3>${esc(t("activity"))}</h3>`;
    if (!year) return heading + `<p class="muted">${esc(t("undated"))}</p>`;
    const counts = new Map(months.map(item => [item.month, item.games]));
    const range = Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(Number(year), index, 1)))
      .map(date => ({ date, games: counts.get(date.toISOString().slice(0, 7)) || 0 }));
    const max = Math.max(...range.map(item => item.games));
    return `<div class="gl-heading">${heading}<select data-year aria-label="${esc(t("year"))}">${years.map(value => option(value, value, year)).join("")}</select></div>
      <div class="gl-months" role="list">${range.map(({ date, games }) => {
        const full = date.toLocaleDateString(locale(), { month: "long", year: "numeric", timeZone: "UTC" });
        const label = date.toLocaleDateString(locale(), { month: "short", timeZone: "UTC" }).replace(".", "");
        return `<div class="gl-month" role="listitem" title="${esc(full)} · ${games}" aria-label="${esc(full)} · ${games}">
          <b>${games}</b><i class="${games === max ? "gl-peak" : ""}" style="height:${games / max * 75}%"></i><span><span class="gl-month-long">${esc(label)}</span><span class="gl-month-short">${date.getUTCMonth() + 1}</span></span></div>`;
      }).join("")}</div>`;
  }
  const opName = name => OP_NAMES[name] || name;
  function teamDetails(team) {
    const averages = OPS.map(key => metric(OP_NAMES[key], number(team.own[key]))).join("");
    const best = [[team.best.critOp, "bestCrit"], [team.best.tacOp, "bestTac"], [team.best.primary, "bestPrimary"]]
      .map(([item, label]) => metric(t(label), item ? `${opName(item.name)}, ${number(item.avgPoints)}` : "—")).join("");
    return `<div class="gl-team-details"><dl>${averages}</dl><dl>${best}</dl></div>`;
  }
  function teamsMarkup(teams) {
    const headers = label => `<tr><th>${esc(t(label))}</th><th class="gl-num">${esc(t("games"))}</th><th class="gl-num">${esc(t("winRate"))}</th><th class="gl-num">W-D-L</th><th class="gl-num gl-optional">${esc(t("average"))}</th></tr>`;
    const values = row => `<td class="gl-num" data-label="${esc(t("games"))}">${row.games}</td><td class="gl-num" data-label="${esc(t("winRate"))}">${rate(row)}</td><td class="gl-num" data-label="W-D-L">${record(row)}</td><td class="gl-num gl-optional" data-label="${esc(t("average"))}">${number(row.avgPoints)}</td>`;
    const rows = teams.map((team, index) => {
      const key = team.value || team.name, open = view.open.includes(key), id = "matchups-" + index;
      const matchups = team.matchups.length ? `<table class="gl-table"><thead>${headers("against")}</thead><tbody>
        ${team.matchups.map(row => `<tr><td>${statsTeam(row)}</td>${values(row)}</tr>`).join("")}</tbody></table>`
        : `<p class="gl-hint">${esc(t("noMatchups"))}</p>`;
      return `<tr><td><div class="gl-team-name">${statsTeam(team)}
        <button type="button" class="gl-toggle" data-team="${esc(key)}" aria-expanded="${open}" aria-controls="${id}"
          aria-label="${esc(t("matchups") + " · " + team.name)}">${esc(t("matchups"))}</button></div></td>${values(team)}</tr>
        <tr class="gl-matchups" id="${id}" ${open ? "" : "hidden"}><td colspan="5">${teamDetails(team)}${matchups}</td></tr>`;
    }).join("");
    return section(t("ownTeams"), "", `<p class="gl-hint">${esc(t("ownTeamsHint"))}</p>` + (teams.length ?
      `<div class="table-wrap"><table class="gl-table gl-team-table"><thead>${headers("team")}</thead><tbody>${rows}</tbody></table></div>`
      : `<div class="empty">${esc(t("tableEmpty"))}</div>`));
  }
  const bar = (value, max) => `<div class="gl-bar" aria-hidden="true"><i style="width:${value / max * 100}%"></i></div>`;
  const opsMarkup = (title, rows, max) => section(title, t("opScale", { max }), `<div>${rows.length ? `<ul class="gl-ops">${[...rows].sort((a, b) => b.games - a.games || b.avgPoints - a.avgPoints).map(row =>
    `<li><span>${esc(opName(row.name))}</span><strong>${number(row.avgPoints)}</strong>${bar(row.avgPoints, max)}<small>${esc(t("gamesShort", { count: row.games, wins: row.wins }))}</small></li>`).join("")}</ul>` : `<div class="empty">${esc(t("tableEmpty"))}</div>`}</div>`);
  function analyticsMarkup() {
    const data = log.data.statistics;
    if (!data.games) return `<div class="empty">${esc(t(filtered() ? "noMatches" : "empty"))}</div>`;
    const breakdown = data.own.games ? t("detailed", { counted: data.own.games, total: data.games }) : t("opsEmpty");
    const averages = [...OPS, "primary"].map(key => {
      const max = key === "primary" ? 3 : 6;
      return `<div><dt>${esc(OP_NAMES[key] || t("primaryPoints"))}</dt><dd>${number(data.own[key])} <small>/ ${max}</small></dd>${bar(data.own[key], max)}</div>`;
    }).join("");
    const best = [[data.best.critOp, "bestCrit", 6], [data.best.tacOp, "bestTac", 6], [data.best.primary, "bestPrimary", 3]]
      .map(([item, label, max]) => `<div><dt>${esc(t(label))}${item ? " · " + esc(t("played", { count: item.games })) : ""}</dt>
        <dd>${item ? `<strong>${esc(opName(item.name))}</strong><b>${number(item.avgPoints)} / ${max}</b>` : "—"}</dd>${bar(item?.avgPoints || 0, max)}</div>`).join("");
    return section(t("opsAverage"), breakdown, `<dl class="gl-averages">${metric(t("averageScore"), averageScore(data))}${averages}</dl>`) +
      (data.own.games ? section(t("bestOps"), t("weighted"), `<dl class="gl-best">${best}</dl>
        <details class="gl-breakdown"><summary>${esc(t("opDetails"))}</summary><div class="gl-columns">${opsMarkup("Crit Op", data.critOps, 6)}${opsMarkup("Tac Op", data.tacOps, 6)}${opsMarkup("Primary", data.primaries, 3)}</div></details>`) : "") +
      teamsMarkup(data.teams);
  }

  // The cards of the game page, so a game looks the same wherever it is opened.
  function scoreCard(heading, team, key, side) {
    const row = (label, content) => `<div class="row-card"><div class="row-main"><div class="row-title">${esc(label)}</div></div><div class="row-actions"><span class="status">${content}</span></div></div>`;
    const lines = side.crit == null ? [] : [["Tac Op", side.tacOp || "—"], [t("critPoints"), side.crit], [t("tacPoints"), side.tac],
      [t("killPoints"), side.kill], ["Primary Op", OP_NAMES[side.primaryOp] || "—"], [t("primaryPoints"), side.primary ?? 0]];
    return `<div class="score-card review-score-card"><h4>${heading}</h4><div class="review-lines">${row(t("team"), teamLink(team, key))}${lines.map(([label, value]) => row(label, esc(value))).join("")}</div>
      <div class="total-line"><span>${esc(t("total"))}</span><span>${side.total ?? "—"} VP</span></div></div>`;
  }
  function waitingMarkup() {
    const games = log.table?.waiting || [];
    if (!games.length) return "";
    return section(t("waitingTitle"), t("waitingHint"), `<div class="list">${games.map(game => `<article class="row-card gl-game gl-waiting" data-waiting="${game.id}">
        ${resultBadge({ outcome: game.own.total > game.other.total ? "wins" : game.own.total < game.other.total ? "losses" : "draws" })}
        <span class="row-main"><span class="row-title">${teamLink(game.own.team)} ${esc(t("versus"))} ${teamLink(game.other.team)}</span>
          <span class="row-meta">${[game.opponent.name || t("unknownPlayer"), t(game.rated ? "rated" : "unrated"), t("waitingUntil", { date: new Date(game.expiresAt).toLocaleDateString(locale(), { day: "numeric", month: "short" }) })].map(esc).join(" · ")}</span></span>
        <span class="gl-map">${esc(game.killzone)}${game.critOp ? `<small>${esc(game.critOp)}</small>` : ""}</span>
        <span class="gl-date">${esc(day({ playedAt: game.sentAt }))}<small>TTS</small></span>
        <span class="gl-score">${game.own.total} : ${game.other.total}</span>
        <button type="button" class="small-button" data-reject>${esc(t("notMine"))}</button><p class="gl-error" data-error role="alert"></p></article>`).join("")}</div>`);
  }
  async function removeTableGame(element, item) {
    if (!await context.confirm({ title: t("rejectTitle"), message: t(item.rated && item.gameId ? "rejectRated" : "rejectText"), confirmLabel: t("notMine") })) return false;
    if (!await act(element, () => tableGames(`/${item.id}/reject`, { revision: item.revision }))) return false;
    toast(t("rejected"));
    await refresh();
    return true;
  }

  function renderBody() { part("body").innerHTML = context.tab === "analytics" ? analyticsMarkup() : gamesMarkup(); }
  function render() {
    const ready = Boolean(log.data);
    part("add").hidden = !ready || Boolean(context.profileId);
    part("tools").innerHTML = ready && context.tab === "analytics" ? filterButton() : "";
    part("status").innerHTML = log.error ? `<div class="empty gl-error" role="alert">${esc(log.error)} <button type="button" class="small-button" data-retry>${esc(t("retry"))}</button></div>`
      : ready ? "" : `<div class="empty">${esc(t("loading"))}</div>`;
    if (!ready) return;
    // The same select keeps the focus while the list behind it changes.
    const focused = part("filters").contains(document.activeElement) && document.activeElement.name;
    part("filters").innerHTML = filtersMarkup();
    if (focused) part("filters").elements[focused]?.focus();
    part("waiting").innerHTML = waitingMarkup();
    part("summary").innerHTML = summaryMarkup();
    renderBody();
  }

  // Dialogs live next to the application, so a redraw of the page does not close them.
  function openDialog(title, subtitle, body) {
    dialog?.close(); dialog?.remove();
    const element = dialog = document.createElement("dialog");
    element.className = "tiebreaker-help-dialog gl-dialog";
    element.setAttribute("aria-labelledby", "gl-dialog-title");
    element.innerHTML = `<div class="tiebreaker-help-content"><div class="tiebreaker-help-header"><div><h3 id="gl-dialog-title">${esc(title)}</h3><p>${esc(subtitle)}</p></div>
      <button type="button" class="dialog-close-button" data-close aria-label="${esc(t("close"))}">×</button></div>${body}</div>`;
    element.addEventListener("click", event => { if (event.target.closest("[data-close], a[data-app-link]")) element.close(); });
    element.addEventListener("close", () => { element.remove(); if (dialog === element) dialog = null; });
    document.body.append(element);
    element.showModal();
    return element;
  }
  const teamField = (name, label, selected) => field(name, label, `<team-picker><select id="gl-${name}" name="${name}">${option("", t("notChosen"), selected || "")}${log.catalog.teams.map(item => option(item, item, selected)).join("")}</select></team-picker>`);
  async function openGame(id) {
    const game = log.data.games.find(item => item.id === id);
    if (!game || game.teamEditable && !await loadCatalog()) return;
    const detailed = [game.own, game.other].some(side => side.crit != null);
    const player = KTEntityLinks.player({ userId: context.profileId || context.userId }, context.profileId ? log.data.playerName : t("you"));
    const facts = [[t("rating"), esc(t(game.rating === "ranked" ? "rankedGame" : "unranked"))],
      game.tournament && [t("tournamentName"), `<a class="gl-link" data-app-link data-app-route href="/tournaments/${encodeURIComponent(game.tournament.slug)}">${esc(game.tournament.name)}</a>${game.tournament.round ? ", " + esc(t("round", { round: game.tournament.round })) : ""}`],
      !game.tournament && [t("source"), esc(t(game.source + "One"))], game.venue && [t("venue"), venue(game)]].filter(Boolean);
    const mission = [game.killzone && `${t("killzone")}: ${game.killzone}`, game.critOp && `Crit Op: ${game.critOp}`, game.layout && t("layout", { layout: game.layout })].filter(Boolean).join(" / ");
    const sent = game.gameId && log.table?.undoable.find(item => item.gameId === game.gameId);
    const page = game.gameId > 0 ? `<a class="small-button gl-start" href="/tournament#/games/game/${game.gameId}" data-app-link data-app-route>${esc(t("openPage"))}</a>` : "";
    const element = openDialog(`${LETTERS[game.outcome]} · ${score(game)}`, day(game),
      `${mission ? `<div class="killzone-review">${esc(mission)}</div>` : ""}
      <div class="score-grid">${scoreCard(player, game.team, game.teamKey, game.own)}${scoreCard(opponentLink(game), game.opponentTeam, game.opponentTeamKey, game.other)}</div>
      ${game.teamFromRegistration || game.opponentTeamFromRegistration ? `<p class="field-help">${esc(t("fromRegistration"))}</p>` : ""}
      ${game.technical ? `<p class="field-help">${esc(t("technical"))}</p>` : detailed ? "" : `<p class="field-help">${esc(t("onlyTotal"))}</p>`}
      <dl class="gl-facts">${facts.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${value}</dd>`).join("")}</dl>` +
      (context.profileId ? page : game.manualId ? `${game.note ? `<p class="gl-note">${esc(game.note)}</p>` : ""}<p class="gl-error" data-error role="alert"></p><div class="row-actions"><button type="button" class="danger-button gl-start" data-remove>${esc(t("remove"))}</button><button type="button" class="primary-button" data-edit>${esc(t("edit"))}</button></div>`
        : `${game.teamEditable ? teamField("team-own", t("ownTeam"), game.teamKey) + `<p class="field-help">${esc(t("teamHint"))}</p>` : ""}${field("game-note", t("note"), `<textarea id="gl-game-note" maxlength="2000">${esc(game.note)}</textarea>`)}<p class="field-help">${esc(t("noteHint"))}</p>${sent ? `<p class="field-help">${esc(t("undoHint"))}</p>` : ""}<p class="gl-error" data-error role="alert"></p><div class="row-actions">${page}${sent ? `<button type="button" class="danger-button${page ? "" : " gl-start"}" data-reject>${esc(t("notMine"))}</button>` : ""}<button type="button" class="primary-button" data-save-note>${esc(t("save"))}</button></div>`));
    element.querySelector("[data-reject]")?.addEventListener("click", async () => { if (await removeTableGame(element, sent)) element.close(); });
    element.querySelector("[data-edit]")?.addEventListener("click", () => void openForm(game));
    element.querySelector("[data-save-note]")?.addEventListener("click", async () => {
      const body = { note: element.querySelector("#gl-game-note").value, ...(game.teamEditable && { team: element.querySelector("[name=team-own]").value }) };
      if (await act(element, () => api(`/games/${game.gameId}/note`, { method: "PUT", body }))) { element.close(); toast(t("saved")); await refresh(); }
    });
    element.querySelector("[data-remove]")?.addEventListener("click", async () => {
      if (!await context.confirm({ title: t("removeTitle"), message: t("removeText"), confirmLabel: t("remove") })) return;
      if (await act(element, () => api("/manual/" + game.manualId, { method: "DELETE", body: { revision: game.revision } }))) { element.close(); toast(t("removed")); await refresh(); }
    });
  }

  const today = () => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, "0")).join("-"); };
  function formScore(form) {
    const value = name => Number(form.elements[name].value) || 0;
    const own = value("crit") + value("tac") + value("kill") + (form.elements.primary.value ? Math.ceil(value(form.elements.primary.value) / 2) : 0), other = value("opponentScore");
    form.querySelector("[data-total]").textContent = t("live", { own, other, outcome: LETTERS[own > other ? "wins" : own < other ? "losses" : "draws"] });
  }
  function fillOps(form, critOp, tacOp) {
    const pack = log.catalog.packs.find(item => item.id === form.elements.approvedOpsId.value);
    form.elements.critOp.innerHTML = option("", t("choose"), critOp) + pack.critOpOptions.map(name => option(name, name, critOp)).join("");
    form.elements.tacOp.innerHTML = option("", t("choose"), tacOp) + pack.tacOpOptions.map(name => option(name, name, tacOp)).join("");
  }
  async function openForm(game = null) {
    if (!await loadCatalog()) return;
    const { teams, packs, killzones, defaultPack } = log.catalog, last = log.data.games[0], own = game?.own || {};
    // A saved game keeps a map that has since left the list.
    const maps = game?.killzone && !killzones.includes(game.killzone) ? [game.killzone, ...killzones] : killzones;
    const select = (name, label, options, attributes = "") => field(name, label, `<select id="gl-${name}" name="${name}" ${attributes}>${options}</select>`);
    const points = (name, label, value, max) => field(name, label, `<score-stepper><input id="gl-${name}" name="${name}" type="number" inputmode="numeric" min="0" max="${max}" step="1" required value="${value ?? 0}"></score-stepper>`);
    const dialog = openDialog(t(game ? "formEdit" : "formAdd"), t("formHint"), `<form class="gl-form">
      ${field("opponentName", t("opponentName"), `<opponent-picker data-free="${esc(t("opponentFree"))}" data-linked="${esc(t("opponentLinked"))}"><input id="gl-opponentName" name="opponentName" maxlength="80" autocomplete="off" required value="${esc(game?.opponent.name)}"><input type="hidden" name="opponentUserId" value="${esc(game?.opponent.userId)}"></opponent-picker>`, "gl-wide")}
      <div class="gl-ops-row">${select("critOp", "Crit Op", "", "required")}${select("tacOp", "Tac Op", "", "required")}
      ${select("primary", "Primary", option("", t("choose"), own.primaryOp || "") + OPS.map(key => option(key, OP_NAMES[key], own.primaryOp)).join(""), "required")}</div>
      <div class="gl-points">${points("crit", t("critPoints"), own.crit, 6)}${points("tac", t("tacPoints"), own.tac, 6)}${points("kill", t("killPoints"), own.kill, 6)}${points("opponentScore", t("opponentScore"), game?.other.total, 21)}</div>
      <p class="gl-total" data-total aria-live="polite"></p>
      <h4 class="gl-wide">${esc(t("optional"))}</h4>
      ${teamField("team", t("ownTeam"), game ? game.teamKey : teams.includes(last?.teamKey) ? last.teamKey : "")}${teamField("opponentTeam", t("opponentTeam"), game?.opponentTeamKey || "")}
      ${field("playedOn", t("playedOn"), `<input type="date" id="gl-playedOn" name="playedOn" min="2018-01-01" max="${today()}" value="${game ? game.playedOn || "" : today()}">`)}
      ${select("venueMode", t("venue"), [["", t("notChosen")], ["tts", "TTS"], ["irl", t("irl")]].map(([id, label]) => option(id, label, game ? game.venue : last?.venue || "")).join(""))}
      ${select("killzone", t("killzone"), option("", t("notChosen"), game?.killzone || "") + maps.map(item => option(item, item, game?.killzone)).join(""))}
      ${select("approvedOpsId", t("approvedOps"), packs.map(pack => option(pack.id, pack.name, game?.approvedOpsId || defaultPack)).join(""))}
      ${field("note", t("note"), `<textarea id="gl-note" name="note" maxlength="2000">${esc(game?.note)}</textarea>`, "gl-wide")}
      <p class="gl-error" data-error role="alert"></p>
      <div class="row-actions gl-wide"><button type="button" class="small-button" data-close>${esc(t("cancel"))}</button><button type="submit" class="primary-button">${esc(t("save"))}</button></div></form>`);
    const form = dialog.querySelector("form");
    form.querySelector("opponent-picker").search = async query => (await api("/players?q=" + encodeURIComponent(query))).players;
    fillOps(form, game?.critOp || "", own.tacOp || ""); formScore(form);
    form.addEventListener("input", () => formScore(form));
    form.elements.approvedOpsId.addEventListener("change", () => fillOps(form, form.elements.critOp.value, form.elements.tacOp.value));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      for (const key of [...OPS, "opponentScore"]) values[key] = Number(values[key]);
      values.opponentUserId = Number(values.opponentUserId) || null;
      if (game) values.revision = game.revision;
      const saved = await act(form, () => api(game ? "/manual/" + game.manualId : "/manual", { method: game ? "PATCH" : "POST", body: values }));
      if (saved) { dialog.close(); toast(t(game ? "saved" : "added")); await refresh(); }
    });
  }
  // Buttons stay locked until the answer, so a double click sends one request.
  async function act(container, request) {
    const buttons = [...container.querySelectorAll("button")], error = container.querySelector("[data-error]");
    buttons.forEach(button => { button.disabled = true; }); error.textContent = "";
    try { return await request(); }
    catch (failure) { error.textContent = explain(failure); return null; }
    finally { buttons.forEach(button => { button.disabled = false; }); }
  }


  function mount(container, next) {
    adopt(next);
    root = container;
    filtersOpen = false;
    root.innerHTML = `<section class="card panel gl-panel" data-ui-skip>
      <div class="gl-top">
        <div class="panel-header"><div><h2>${esc(t(context.tab === "analytics" ? "analyticsHeading" : "heading"))}</h2>
          <p class="muted">${esc(t(context.profileId ? "profileIntro" : "intro"))}</p></div>
          <div class="row-actions"><button type="button" class="primary-button" data-gl="add" hidden>${esc(t("add"))}</button><span data-gl="tools"></span></div></div>
        <form class="gl-filters" data-gl="filters" data-tab="${context.tab}" aria-label="${esc(t("filters"))}"></form>
      </div>
      <div data-gl="status" aria-live="polite"></div>
      <div data-gl="waiting"></div>
      <div data-gl="summary"></div><div data-gl="body" class="gl-body"></div></section>`;
    const filters = part("filters");
    filters.addEventListener("submit", event => event.preventDefault());
    filters.addEventListener("input", event => {
      if (event.target.name !== "search") return;
      view.search = event.target.value; view.shown = PAGE; context.remember(); renderBody();
    });
    filters.addEventListener("change", event => {
      const { name, value } = event.target;
      if (name === "sort") { view.sort = value; view.shown = PAGE; context.remember(); renderBody(); }
      if (FILTERS.includes(name)) { view.filters[name] = value; view.shown = PAGE; void refresh(); }
    });
    filters.addEventListener("reset", event => {
      event.preventDefault();
      Object.assign(view, emptyView(), { open: view.open });
      void refresh();
    });
    root.firstElementChild.addEventListener("change", event => {
      if (!event.target.matches("[data-year]")) return;
      view.year = event.target.value;
      part("months").innerHTML = monthsMarkup(log.data.statistics.months);
      part("months").querySelector("select").focus();
      context.remember();
    });
    root.firstElementChild.addEventListener("keydown", event => {
      if (event.key === "Escape" && filtersOpen) {
        showFilters(false);
        root.querySelector("[data-filters]").focus();
      }
    });
    root.firstElementChild.addEventListener("click", event => {
      const target = event.target;
      if (target.closest("[data-filters]")) showFilters(!filtersOpen);
      else if (target.closest("[data-dismiss]")) { showFilters(false); root.querySelector("[data-filters]").focus(); }
      else if (target.closest("[data-gl=add]") && !context.profileId) void openForm();
      else if (target.closest("[data-retry]")) void refresh();
      else if (target.closest("[data-reject]")) {
        const card = target.closest("[data-waiting]"), item = log.table.waiting.find(game => game.id === Number(card.dataset.waiting));
        if (item) void removeTableGame(card, item);
      }
      else if (target.closest("[data-more]")) { view.shown += PAGE; context.remember(); renderBody(); }
      else if (target.closest("[data-game]")) void openGame(target.closest("[data-game]").dataset.game);
      else if (target.closest("[data-team]")) {
        const button = target.closest("[data-team]"), name = button.dataset.team, open = button.getAttribute("aria-expanded") !== "true";
        view.open = open ? [...view.open, name] : view.open.filter(item => item !== name);
        button.setAttribute("aria-expanded", String(open)); document.getElementById(button.getAttribute("aria-controls")).hidden = !open;
        context.remember();
      }
    });
    render();
    if (context.add && log.data) void openForm();
  }
  document.addEventListener("pointerdown", event => {
    if (root?.isConnected && filtersOpen && context.tab === "analytics" && !event.target.closest("#gl-options, [data-filters]")) showFilters(false);
  });
  // Back leaves the page behind an open game, so the game closes with it.
  window.addEventListener("popstate", () => dialog?.close());
  window.addEventListener("kt:session", event => { if ((event.detail.user?.id ?? null) !== log.user) dialog?.close(); });

  return { load, mount, emptyView, ready: userId => log.user === userId && Boolean(log.data) };
})();
