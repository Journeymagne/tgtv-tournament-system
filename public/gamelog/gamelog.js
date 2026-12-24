(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const PAGE = 30, FILTERS = ["team", "season", "venue", "source"], OPS = ["crit", "tac", "kill"];
  const OP_NAMES = { crit: "Crit Op", tac: "Tac Op", kill: "Kill Op" };
  const LETTERS = { wins: "W", draws: "D", losses: "L" };
  const copy = {
    heading: ["Журнал игр", "Game log"], title: ["Журнал игр Kill Team — KT Companion", "Kill Team game log — KT Companion"],
    intro: ["Турнирные игры и челленджи появляются здесь сами. Остальные можно добавить вручную.", "Tournament games and challenges appear here on their own. Add the rest by hand."],
    add: ["Добавить игру", "Add a game"], retry: ["Повторить", "Try again"], loading: ["Загружаем игры…", "Loading games…"],
    guest: ["Войдите, чтобы увидеть свои игры. Турниры и челленджи компаньона уже будут в журнале.", "Sign in to see your games. Your Companion tournaments and challenges will already be here."], login: ["Войти", "Sign in"],
    filters: ["Фильтры", "Filters"], sections: ["Разделы журнала", "Log sections"], team: ["Киллтим", "Kill team"], season: ["Сезон", "Season"], venue: ["Площадка", "Venue"], source: ["Источник", "Source"],
    allTeams: ["Все киллтимы", "All kill teams"], allSeasons: ["Все сезоны", "All seasons"], allVenues: ["TTS и вживую", "TTS and in person"], allSources: ["Все игры", "All games"],
    irl: ["Вживую", "In person"], tournament: ["Турниры", "Tournaments"], challenge: ["Челленджи", "Challenges"], manual: ["Добавленные вручную", "Added by hand"],
    tournamentOne: ["Турнир", "Tournament"], challengeOne: ["Челлендж", "Challenge"], manualOne: ["Добавлена вручную", "Added by hand"],
    history: ["История", "History"], analytics: ["Аналитика", "Analytics"], search: ["Поиск", "Search"], searchPlaceholder: ["Соперник, команда, турнир, заметка", "Opponent, team, tournament, note"], sort: ["Порядок", "Order"],
    newest: ["Сначала новые", "Newest first"], oldest: ["Сначала старые", "Oldest first"], margin: ["Крупные победы", "Biggest wins"], defeat: ["Крупные поражения", "Biggest losses"],
    games: ["Игры", "Games"], record: ["W-D-L", "W-D-L"], winRate: ["Винрейт", "Win rate"], averageScore: ["Средний счёт", "Average score"], bestStreak: ["Лучшая серия побед", "Best win streak"], recent: ["Последние 5 игр", "Last 5 games"], recentNote: ["самая новая справа", "newest on the right"],
    result: ["Итог", "Result"], score: ["Счёт", "Score"], teams: ["Команды", "Teams"], opponent: ["Соперник", "Opponent"], map: ["Карта и Crit Op", "Map and Crit Op"], date: ["Дата", "Date"],
    fromRegistration: ["Команда взята из заявки на турнир.", "The kill team comes from the tournament registration."], unknownTeam: ["Команда не записана", "Team not recorded"], unknownPlayer: ["Без имени", "No name"], technical: ["Технический результат", "Technical result"], hasNote: ["есть заметка", "has a note"], versus: ["против", "vs"],
    empty: ["В журнале пока нет игр. Сыграйте турнир или челлендж в компаньоне либо добавьте игру вручную.", "No games yet. Play a tournament or a challenge in Companion, or add a game by hand."],
    noMatches: ["По этим фильтрам игр нет.", "No games match these filters."], reset: ["Сбросить фильтры", "Reset filters"], more: ["Показать ещё {count}", "Show {count} more"],
    activity: ["Игры по месяцам", "Games by month"], activityHint: ["Последние 12 месяцев с играми по фильтрам.", "The 12 months up to your latest filtered game."],
    ownTeams: ["Мои киллтимы", "My kill teams"], ownTeamsHint: ["Лучшие операции выбраны по взвешенному среднему, минимум три игры. Нажмите на команду, чтобы увидеть матчапы.", "Best operations use a weighted average over at least three games. Select a team to see its matchups."],
    bestOps: ["Лучшие операции", "Best operations"], average: ["Ср. счёт", "Avg score"], noMatchups: ["Матчапов пока нет: зеркальные игры не учитываются.", "No matchups yet: mirror games are not counted."], against: ["Против", "Against"],
    opsAverage: ["Средние очки", "Average points"], opsHint: ["Посчитано по играм с разбивкой очков: {counted} из {total}.", "Based on games with a point breakdown: {counted} of {total}."], opsAll: ["Посчитано по всем играм.", "Based on every game."],
    opsEmpty: ["Пока нет игр с разбивкой очков.", "No games with a point breakdown yet."], primary: ["Primary", "Primary"], primaryPoints: ["Бонус Primary", "Primary bonus"], opScale: ["Средние очки из {max}. Сначала самые частые.", "Average points out of {max}. Most played first."],
    gamesShort: ["Игр: {count} · W: {wins}", "Games: {count} · W: {wins}"], tableEmpty: ["Пока недостаточно данных.", "Not enough data yet."],
    close: ["Закрыть", "Close"], total: ["Итог", "Total"], you: ["Вы", "You"], tournamentName: ["Турнир", "Tournament"], round: ["раунд {round}", "round {round}"], layout: ["схема {layout}", "layout {layout}"], pack: ["Набор", "Pack"], onlyTotal: ["Для этой игры сохранён только итоговый счёт.", "Only the final score is recorded for this game."],
    note: ["Заметка", "Note"], noteHint: ["Заметку видите только вы.", "Only you can see this note."], teamHint: ["В турнире команда не записана. Ваш выбор виден только в журнале и попадает в его статистику.", "The tournament has no kill team for this game. Your choice is visible and counted only in this log."],
    edit: ["Изменить", "Edit"], remove: ["Удалить", "Delete"], confirmRemove: ["Удалить навсегда", "Delete for good"], removed: ["Игра удалена.", "Game deleted."],
    formAdd: ["Новая игра", "New game"], formEdit: ["Изменить игру", "Edit game"], formHint: ["Добавленные вручную игры видите только вы. На Elo они не влияют.", "Only you can see games added by hand. They do not affect Elo."],
    playedOn: ["Дата игры", "Date played"], approvedOps: ["Approved Ops", "Approved Ops"], ownTeam: ["Ваш киллтим", "Your kill team"], opponentTeam: ["Киллтим соперника", "Opponent's kill team"], opponentName: ["Имя соперника", "Opponent's name"], killzone: ["Карта", "Map"], notChosen: ["Не указано", "Not specified"], chooseTeam: ["Выберите команду", "Choose a team"],
    critPoints: ["Очки Crit", "Crit points"], tacPoints: ["Очки Tac", "Tac points"], killPoints: ["Очки Kill", "Kill points"], opponentScore: ["Счёт соперника", "Opponent's score"],
    live: ["Ваш счёт {own}, соперник {other}: {outcome}", "You {own}, opponent {other}: {outcome}"], save: ["Сохранить", "Save"], cancel: ["Отмена", "Cancel"], added: ["Игра добавлена.", "Game added."], saved: ["Изменения сохранены.", "Changes saved."],
    network: ["Нет связи с сервером. Проверьте соединение и повторите.", "Cannot reach the server. Check your connection and try again."], failed: ["Не удалось выполнить действие. Повторите попытку.", "Something went wrong. Try again."],
    expired: ["Сессия изменилась. Обновите страницу и войдите снова.", "Your session changed. Reload the page and sign in again."], conflict: ["Игра изменена в другом окне. Обновите журнал.", "This game was changed in another window. Reload the log."], missing: ["Игра не найдена. Обновите журнал.", "Game not found. Reload the log."], invalid: ["Проверьте поля формы.", "Check the form fields."]
  };
  const locale = () => (window.KTAppearance?.locale || document.documentElement.lang) === "en" ? "en" : "ru";
  const t = (key, vars = {}) => Object.entries(vars).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    (copy[key] || [key, key])[locale() === "en" ? 1 : 0]);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const number = value => value == null ? "—" : new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(value);
  // Days follow Yerevan time, like the seasons counted on the server.
  const day = game => new Date(game.playedAt).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Yerevan" });
  const record = row => `${row.wins}-${row.draws}-${row.losses}`;
  const option = (value, label, selected) => `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(label)}</option>`;

  const params = new URLSearchParams(location.search);
  // The bot's "Add a game" button opens the page with an empty form.
  let openAdd = params.has("add");
  const state = { user: undefined, csrf: "", data: null, catalog: null, serial: 0, shown: PAGE, search: "", sort: "newest", open: new Set(),
    tab: params.get("tab") === "analytics" ? "analytics" : "history",
    filters: Object.fromEntries(FILTERS.map(key => [key, params.get(key) || ""])) };

  function message(text, error = false) { $("status").textContent = text; $("status").dataset.kind = error ? "error" : ""; }
  function toast(text) {
    $("toast").textContent = text; $("toast").hidden = false;
    clearTimeout(toast.timer); toast.timer = setTimeout(() => { $("toast").hidden = true; }, 4000);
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
    const user = state.user?.id, headers = { Accept: "application/json" };
    if (body) Object.assign(headers, { "Content-Type": "application/json", "X-CSRF-Token": state.csrf, "X-Gamelog-Account": String(user) });
    let response;
    try { response = await fetch("/api/gamelog" + path, { method, headers, body: body && JSON.stringify(body), credentials: "same-origin", cache: "no-store" }); }
    catch { throw Error(t("network")); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(Error(result.error || ""), { status: response.status });
    if (result.accountId != null && result.accountId !== state.user?.id) throw Object.assign(Error(""), { status: 401 });
    if (result.csrfToken) state.csrf = result.csrfToken;
    return result;
  }

  async function load() {
    const serial = ++state.serial;
    $("retry").hidden = true;
    if (!state.data) message(t("loading"));
    $("log").setAttribute("aria-busy", "true");
    const query = new URLSearchParams(Object.entries(state.filters).filter(([, value]) => value));
    try {
      const data = await api(query.size ? "?" + query : "");
      if (serial !== state.serial) return;
      state.data = data; message(""); render();
      if (openAdd) { openAdd = false; remember(); void openForm(); }
    } catch (error) {
      if (serial !== state.serial) return;
      message(explain(error), true); $("retry").hidden = false;
    } finally { if (serial === state.serial) $("log").removeAttribute("aria-busy"); }
  }
  function remember() {
    const query = new URLSearchParams(Object.entries(state.filters).filter(([, value]) => value));
    if (state.tab !== "history") query.set("tab", state.tab);
    history.replaceState(null, "", location.pathname + (query.size ? "?" + query : ""));
  }

  function renderFilters() {
    const { options } = state.data, { filters } = state, form = $("filters").elements;
    const keep = (list, value) => !value || list.some(item => item.id === value) ? list : [...list, { id: value, name: value }];
    form.team.innerHTML = option("", t("allTeams"), filters.team) + keep(options.teams, filters.team).map(item => option(item.id, item.games ? `${item.name} · ${item.games}` : item.name, filters.team)).join("");
    form.season.innerHTML = option("", t("allSeasons"), filters.season) + keep(options.seasons, filters.season).map(item => option(item.id, item.name, filters.season)).join("");
    form.venue.innerHTML = [["", t("allVenues")], ["tts", "TTS"], ["irl", t("irl")]].map(([id, label]) => option(id, label, filters.venue)).join("");
    form.source.innerHTML = [["", "allSources"], ["tournament", "tournament"], ["challenge", "challenge"], ["manual", "manual"]].map(([id, key]) => option(id, t(key), filters.source)).join("");
    $("sort").innerHTML = ["newest", "oldest", "margin", "defeat"].map(key => option(key, t(key), state.sort)).join("");
  }
  const metric = (label, value, note = "") => `<div><dt>${esc(label)}</dt><dd>${esc(value)}${note ? `<span class="kt-metric-note">${esc(note)}</span>` : ""}</dd></div>`;
  const rate = row => row.games ? Math.round(row.wins / row.games * 100) + "%" : "—";
  function renderSummary() {
    const data = state.data.statistics;
    $("summary").hidden = !data.games;
    $("summary").innerHTML = `<dl class="kt-metric-strip">${metric(t("games"), data.games)}${metric(t("record"), record(data))}${metric(t("winRate"), rate(data))}
      ${metric(t("averageScore"), data.score.games ? `${number(data.score.own)} : ${number(data.score.opponent)}` : "—")}
      ${metric(t("bestStreak"), data.bestStreak)}${metric(t("recent"), data.recent.map(item => LETTERS[item]).join("\u00a0"), t("recentNote"))}</dl>`;
  }

  const margin = game => game.own.total == null || game.other.total == null ? 0 : game.own.total - game.other.total;
  const orders = { newest: () => 0, oldest: null, margin: (a, b) => margin(b) - margin(a), defeat: (a, b) => margin(a) - margin(b) };
  function selectedGames() {
    const query = state.search.trim().toLocaleLowerCase();
    const list = state.data.games.filter(game => !query || [game.team, game.opponentTeam, game.opponent.name, game.tournament?.name, game.killzone,
      game.critOp, game.own.tacOp, game.note].some(value => value?.toLocaleLowerCase().includes(query)));
    return state.sort === "oldest" ? list.reverse() : list.sort(orders[state.sort]);
  }
  const resultBadge = game => `<span class="gl-result" data-outcome="${game.outcome}">${LETTERS[game.outcome]}</span>`;
  const score = game => game.own.total == null || game.other.total == null ? "—" : `${game.own.total} : ${game.other.total}`;
  function renderGames() {
    const games = selectedGames(), visible = games.slice(0, state.shown), rest = games.length - visible.length;
    const filtered = state.search.trim() || Object.values(state.filters).some(Boolean);
    if (!games.length) {
      $("games").innerHTML = `<div class="gl-empty"><p>${esc(t(filtered ? "noMatches" : "empty"))}</p>${filtered ? `<button type="button" class="gl-action" data-reset>${esc(t("reset"))}</button>` : ""}</div>`;
      return;
    }
    $("games").innerHTML = `<table class="gl-table gl-games"><thead><tr><th>${esc(t("result"))}</th><th class="gl-num">${esc(t("score"))}</th><th>${esc(t("teams"))}</th><th>${esc(t("opponent"))}</th><th>${esc(t("map"))}</th><th>${esc(t("date"))}</th></tr></thead><tbody>
      ${visible.map(game => `<tr data-game="${esc(game.id)}">
        <td class="gl-c-result">${resultBadge(game)}</td><td class="gl-num gl-c-score"><span class="gl-score">${score(game)}</span></td>
        <td class="gl-c-teams"><button type="button" class="gl-open">${esc(game.team || t("unknownTeam"))}</button><small>${esc(t("versus"))} ${esc(game.opponentTeam || t("unknownTeam"))}</small></td>
        <td class="gl-c-opponent">${esc(game.opponent.name || t("unknownPlayer"))}<small>${esc(game.tournament?.name || t(game.source + "One"))}${game.note ? " · " + esc(t("hasNote")) : ""}</small></td>
        <td class="gl-c-map">${esc(game.killzone || "—")}${game.critOp ? `<small>${esc(game.critOp)}</small>` : ""}</td>
        <td class="gl-c-date"><span class="gl-date">${esc(day(game))}</span><small>${game.venue === "irl" ? esc(t("irl")) : "TTS"}</small></td></tr>`).join("")}
      </tbody></table>${rest > 0 ? `<div class="gl-more"><button type="button" class="gl-action" data-more>${esc(t("more", { count: Math.min(PAGE, rest) }))}</button></div>` : ""}`;
  }

  function monthsMarkup(months) {
    if (!months.length) return "";
    const counts = new Map(months.map(item => [item.month, item.games])), [year, month] = months.at(-1).month.split("-").map(Number);
    const range = Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(year, month - 12 + index, 1)))
      .map(date => ({ date, games: counts.get(date.toISOString().slice(0, 7)) || 0 }));
    const max = Math.max(...range.map(item => item.games));
    return `<section class="gl-block"><h2>${esc(t("activity"))}</h2><p class="gl-hint">${esc(t("activityHint"))}</p><div class="gl-months" role="list">${range.map(({ date, games }) => {
      const full = date.toLocaleDateString(locale(), { month: "long", year: "numeric", timeZone: "UTC" });
      return `<div class="gl-month" role="listitem" tabindex="0" title="${esc(full)}: ${games}" aria-label="${esc(full)}: ${games}"><b>${games || ""}</b><i style="height:${games / max * 88}px"></i><span>${esc(date.toLocaleDateString(locale(), { month: "short", timeZone: "UTC" }).replace(".", ""))}<br>${date.getUTCMonth() === 0 ? date.getUTCFullYear() : ""}</span></div>`;
    }).join("")}</div></section>`;
  }
  const opName = name => OP_NAMES[name] || name;
  function teamsMarkup(teams) {
    const bestOf = ({ critOp, tacOp, primary }) => [[critOp, "Crit"], [tacOp, "Tac"], [primary, "Primary"]].filter(([item]) => item)
      .map(([item, label]) => `<small>${label}: ${esc(opName(item.name))}, ${number(item.avgPoints)}</small>`).join("") || "—";
    const rows = teams.map((team, index) => {
      const open = state.open.has(team.name), id = "matchups-" + index;
      const matchups = team.matchups.length ? `<table class="gl-table"><thead><tr><th>${esc(t("against"))}</th><th class="gl-num">${esc(t("games"))}</th><th class="gl-num">W-D-L</th><th class="gl-num">${esc(t("winRate"))}</th><th class="gl-num gl-optional">${esc(t("average"))}</th></tr></thead><tbody>
        ${team.matchups.map(row => `<tr><td>${esc(row.name)}</td><td class="gl-num">${row.games}</td><td class="gl-num">${record(row)}</td><td class="gl-num">${rate(row)}</td><td class="gl-num gl-optional">${number(row.avgPoints)}</td></tr>`).join("")}</tbody></table>`
        : `<p class="gl-hint">${esc(t("noMatchups"))}</p>`;
      return `<tr><td><button type="button" class="gl-toggle" data-team="${esc(team.name)}" aria-expanded="${open}" aria-controls="${id}">${esc(team.name)}</button></td><td class="gl-num">${team.games}</td><td class="gl-num">${record(team)}</td><td class="gl-num">${rate(team)}</td><td class="gl-num gl-optional">${number(team.avgPoints)}</td><td class="gl-optional">${bestOf(team.best)}</td></tr>
        <tr class="gl-matchups" id="${id}" ${open ? "" : "hidden"}><td colspan="6">${matchups}</td></tr>`;
    }).join("");
    return `<section class="gl-block"><h2>${esc(t("ownTeams"))}</h2><p class="gl-hint">${esc(t("ownTeamsHint"))}</p><div>${teams.length ? `<table class="gl-table gl-team-table"><thead><tr><th>${esc(t("team"))}</th><th class="gl-num">${esc(t("games"))}</th><th class="gl-num">W-D-L</th><th class="gl-num">${esc(t("winRate"))}</th><th class="gl-num gl-optional">${esc(t("average"))}</th><th class="gl-optional">${esc(t("bestOps"))}</th></tr></thead><tbody>${rows}</tbody></table>` : esc(t("tableEmpty"))}</div></section>`;
  }
  const opsMarkup = (title, rows, max) => `<section class="gl-block"><h2>${esc(title)}</h2><p class="gl-hint">${esc(t("opScale", { max }))}</p><div>${rows.length ? `<ul class="gl-ops">${[...rows].sort((a, b) => b.games - a.games || b.avgPoints - a.avgPoints).map(row =>
    `<li><span>${esc(opName(row.name))}</span><strong>${number(row.avgPoints)}</strong><div class="gl-bar" aria-hidden="true"><i style="width:${row.avgPoints / max * 100}%"></i></div><small>${esc(t("gamesShort", { count: row.games, wins: row.wins }))}</small></li>`).join("")}</ul>` : esc(t("tableEmpty"))}</div></section>`;
  function renderAnalytics() {
    const data = state.data.statistics;
    if (!data.games) { $("analytics").innerHTML = `<div class="gl-empty"><p>${esc(t(Object.values(state.filters).some(Boolean) ? "noMatches" : "empty"))}</p></div>`; return; }
    $("analytics").innerHTML = monthsMarkup(data.months) + teamsMarkup(data.teams) +
      `<section class="gl-block"><h2>${esc(t("opsAverage"))}</h2>${data.own.games ? `<p class="gl-hint">${esc(data.own.games < data.games ? t("opsHint", { counted: data.own.games, total: data.games }) : t("opsAll"))}</p>
        <dl class="kt-metric-strip">${OPS.map(key => metric(OP_NAMES[key], number(data.own[key]))).join("")}${metric(t("primaryPoints"), number(data.own.primary))}</dl>` : `<p class="gl-hint">${esc(t("opsEmpty"))}</p>`}</section>` +
      (data.own.games ? `<div class="gl-columns">${opsMarkup("Tac Op", data.tacOps, 6)}${opsMarkup("Crit Op", data.critOps, 6)}${opsMarkup("Primary", data.primaries, 3)}</div>` : "");
  }

  function renderCopy() {
    document.title = t("title");
    for (const [attribute, apply] of [["copy", (el, value) => { el.textContent = value; }], ["placeholder-copy", (el, value) => { el.placeholder = value; }], ["aria-copy", (el, value) => { el.setAttribute("aria-label", value); }]])
      document.querySelectorAll(`[data-${attribute}]`).forEach(el => apply(el, t(el.getAttribute("data-" + attribute))));
    $("guest").innerHTML = `<p>${esc(t("guest"))}</p><a class="gl-action gl-primary" href="${esc(window.KTCompanion?.loginUrl?.() || "/account")}">${esc(t("login"))}</a>`;
  }
  function render() {
    renderCopy();
    const ready = Boolean(state.user && state.data);
    $("guest").hidden = state.user !== null; $("log").hidden = !ready; $("add-game").hidden = !ready;
    if (!ready) return;
    renderFilters(); renderSummary(); renderGames(); renderAnalytics();
    for (const tab of document.querySelectorAll("[data-tab]")) tab.setAttribute("aria-pressed", String(tab.dataset.tab === state.tab));
    $("history").hidden = state.tab !== "history"; $("analytics").hidden = state.tab !== "analytics";
  }

  const dialogHeader = (id, title, subtitle) => `<header><div><h2 id="${id}">${esc(title)}</h2><p>${esc(subtitle)}</p></div><button type="button" class="gl-action gl-close" data-close aria-label="${esc(t("close"))}">×</button></header>`;
  const teamField = (id, name, label, selected, required) => `<div class="gl-field"><label for="${id}">${esc(label)}</label><team-picker><select id="${id}" name="${name}" ${required ? "required" : ""}>${option("", t(required ? "chooseTeam" : "notChosen"), selected || "")}${state.catalog.teams.map(item => option(item, item, selected)).join("")}</select></team-picker></div>`;
  async function openGame(id) {
    const game = state.data.games.find(item => item.id === id), dialog = $("game-dialog");
    if (!game) return;
    if (game.teamEditable) try { state.catalog ||= await api("/catalog"); } catch (error) { toast(explain(error)); return; }
    dialog.dataset.game = id;
    const detailed = [game.own, game.other].some(side => side.crit != null), cell = value => value ?? "—";
    const name = side => side.primaryOp ? ` (${OP_NAMES[side.primaryOp]})` : "";
    const pointRows = detailed ? [...OPS.map(key => [OP_NAMES[key], cell(game.own[key]), cell(game.other[key])]), ["Primary", cell(game.own.primary) + name(game.own), cell(game.other.primary) + name(game.other)]] : [];
    const opponent = game.opponent.userId ? `<a class="gl-link" href="/tournament#/players/${game.opponent.userId}">${esc(game.opponent.name)}</a>` : esc(game.opponent.name || t("unknownPlayer"));
    const facts = [[t("opponent"), opponent],
      game.tournament && [t("tournamentName"), `<a class="gl-link" href="/tournaments/${encodeURIComponent(game.tournament.slug)}">${esc(game.tournament.name)}</a>${game.tournament.round ? ", " + esc(t("round", { round: game.tournament.round })) : ""}`],
      !game.tournament && [t("source"), esc(t(game.source + "One"))], [t("venue"), game.venue === "irl" ? esc(t("irl")) : "TTS"],
      game.killzone && [t("killzone"), esc(game.killzone) + (game.layout ? ", " + esc(t("layout", { layout: game.layout })) : "")],
      game.critOp && ["Crit Op", esc(game.critOp)], (game.own.tacOp || game.other.tacOp) && ["Tac Op", `${esc(game.own.tacOp || "—")} / ${esc(game.other.tacOp || "—")}`]].filter(Boolean);
    dialog.innerHTML = dialogHeader("game-title", `${LETTERS[game.outcome]} · ${score(game)}`, day(game)) +
      `<table class="gl-table"><thead><tr><th></th><th class="gl-num">${esc(t("you"))}<small>${esc(game.team || t("unknownTeam"))}</small></th><th class="gl-num">${esc(t("opponent"))}<small>${esc(game.opponentTeam || t("unknownTeam"))}</small></th></tr></thead><tbody>
      ${pointRows.map(([label, own, other]) => `<tr><td>${esc(label)}</td><td class="gl-num">${esc(own)}</td><td class="gl-num">${esc(other)}</td></tr>`).join("")}
      <tr><td><strong>${esc(t("total"))}</strong></td><td class="gl-num"><strong>${cell(game.own.total)}</strong></td><td class="gl-num"><strong>${cell(game.other.total)}</strong></td></tr></tbody></table>
      ${game.teamFromRegistration || game.opponentTeamFromRegistration ? `<p class="gl-hint">${esc(t("fromRegistration"))}</p>` : ""}
      ${game.technical ? `<p class="gl-hint">${esc(t("technical"))}</p>` : detailed ? "" : `<p class="gl-hint">${esc(t("onlyTotal"))}</p>`}
      <dl class="gl-facts">${facts.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${value}</dd>`).join("")}</dl>` +
      (game.manualId ? `${game.note ? `<p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(game.note)}</p>` : ""}<p class="gl-error" data-error role="alert"></p><div class="gl-footer"><button type="button" class="gl-action gl-danger gl-start" data-remove>${esc(t("remove"))}</button><button type="button" class="gl-action gl-primary" data-edit>${esc(t("edit"))}</button></div>`
        : `${game.teamEditable ? teamField("game-team", "team", t("ownTeam"), game.teamKey) + `<p class="gl-hint">${esc(t("teamHint"))}</p>` : ""}<label class="gl-field">${esc(t("note"))}<textarea data-note maxlength="2000">${esc(game.note)}</textarea></label><p class="gl-hint">${esc(t("noteHint"))}</p><p class="gl-error" data-error role="alert"></p><div class="gl-footer"><button type="button" class="gl-action gl-primary" data-save-note>${esc(t("save"))}</button></div>`);
    if (!dialog.open) dialog.showModal();
  }

  const today = () => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, "0")).join("-"); };
  function formScore(form) {
    const value = name => Number(form.elements[name].value) || 0;
    const own = value("crit") + value("tac") + value("kill") + Math.ceil(value(form.elements.primary.value) / 2), other = value("opponentScore");
    form.querySelector("[data-total]").textContent = t("live", { own, other, outcome: LETTERS[own > other ? "wins" : own < other ? "losses" : "draws"] });
  }
  function fillOps(form, critOp, tacOp) {
    const pack = state.catalog.packs.find(item => item.id === form.elements.approvedOpsId.value);
    form.elements.critOp.innerHTML = option("", t("notChosen"), critOp) + pack.critOpOptions.map(name => option(name, name, critOp)).join("");
    form.elements.tacOp.innerHTML = option("", t("notChosen"), tacOp) + pack.tacOpOptions.map(name => option(name, name, tacOp)).join("");
  }
  async function openForm(game = null) {
    const dialog = $("form-dialog");
    try { state.catalog ||= await api("/catalog"); } catch (error) { toast(explain(error)); return; }
    const { teams, packs, killzones, defaultPack } = state.catalog, last = state.data.games[0], own = game?.own || {};
    // A saved game keeps a map that has since left the list.
    const maps = game?.killzone && !killzones.includes(game.killzone) ? [game.killzone, ...killzones] : killzones;
    const select = (name, label, options, attributes = "") => `<label class="gl-field">${esc(label)}<select name="${name}" ${attributes}>${options}</select></label>`;
    const team = (name, label, selected) => teamField("form-" + name, name, label, selected, true);
    const points = (name, label, value, max) => `<div class="gl-field"><label for="form-${name}">${esc(label)}</label><score-stepper><input id="form-${name}" name="${name}" type="number" inputmode="numeric" min="0" max="${max}" step="1" required value="${value ?? 0}"></score-stepper></div>`;
    dialog.dataset.game = game?.id || "";
    dialog.innerHTML = dialogHeader("form-title", t(game ? "formEdit" : "formAdd"), t("formHint")) + `<form class="gl-form">
      <label class="gl-field">${esc(t("playedOn"))}<input type="date" name="playedOn" required min="2018-01-01" max="${today()}" value="${game?.playedOn || today()}"></label>
      ${select("venueMode", t("venue"), [["tts", "TTS"], ["irl", t("irl")]].map(([id, label]) => option(id, label, game?.venue || last?.venue || "tts")).join(""))}
      ${team("team", t("ownTeam"), game?.teamKey || (teams.includes(last?.teamKey) ? last.teamKey : ""))}${team("opponentTeam", t("opponentTeam"), game?.opponentTeamKey || "")}
      <label class="gl-field">${esc(t("opponentName"))}<input name="opponentName" maxlength="80" autocomplete="off" value="${esc(game?.opponent.name)}"></label>
      ${select("killzone", t("killzone"), option("", t("notChosen"), game?.killzone || "") + maps.map(item => option(item, item, game?.killzone)).join(""))}
      ${select("approvedOpsId", t("approvedOps"), packs.map(pack => option(pack.id, pack.name, game?.approvedOpsId || defaultPack)).join(""))}
      ${select("primary", "Primary", OPS.map(key => option(key, OP_NAMES[key], own.primaryOp || "crit")).join(""))}
      ${select("critOp", "Crit Op", "")}${select("tacOp", "Tac Op", "")}
      <div class="gl-points">${points("crit", t("critPoints"), own.crit, 6)}${points("tac", t("tacPoints"), own.tac, 6)}${points("kill", t("killPoints"), own.kill, 6)}${points("opponentScore", t("opponentScore"), game?.other.total, 21)}</div>
      <p class="gl-total" data-total aria-live="polite"></p>
      <label class="gl-field gl-wide">${esc(t("note"))}<textarea name="note" maxlength="2000">${esc(game?.note)}</textarea></label>
      <p class="gl-error" data-error role="alert"></p>
      <div class="gl-footer gl-wide"><button type="button" class="gl-action" data-close>${esc(t("cancel"))}</button><button type="submit" class="gl-action gl-primary">${esc(t("save"))}</button></div></form>`;
    const form = dialog.querySelector("form");
    fillOps(form, game?.critOp || "", own.tacOp || ""); formScore(form);
    form.addEventListener("input", () => formScore(form));
    form.elements.approvedOpsId.addEventListener("change", () => fillOps(form, form.elements.critOp.value, form.elements.tacOp.value));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      for (const key of [...OPS, "opponentScore"]) values[key] = Number(values[key]);
      if (game) values.revision = game.revision;
      const saved = await act(form, () => api(game ? "/manual/" + game.manualId : "/manual", { method: game ? "PATCH" : "POST", body: values }));
      if (saved) { dialog.close(); toast(t(game ? "saved" : "added")); await load(); }
    });
    dialog.showModal();
  }
  // Buttons stay locked until the answer, so a double click sends one request.
  async function act(container, request) {
    const buttons = [...container.querySelectorAll("button")], error = container.querySelector("[data-error]");
    buttons.forEach(button => { button.disabled = true; }); error.textContent = "";
    try { return await request(); }
    catch (failure) { error.textContent = explain(failure); return null; }
    finally { buttons.forEach(button => { button.disabled = false; }); }
  }

  $("filters").addEventListener("submit", event => event.preventDefault());
  $("filters").addEventListener("change", event => { state.filters[event.target.name] = event.target.value; state.shown = PAGE; remember(); void load(); });
  $("search").addEventListener("input", event => { state.search = event.target.value; state.shown = PAGE; renderGames(); });
  $("sort").addEventListener("change", event => { state.sort = event.target.value; state.shown = PAGE; renderGames(); });
  $("add-game").addEventListener("click", () => void openForm());
  $("retry").addEventListener("click", () => void load());
  document.querySelector(".gl-tabs").addEventListener("click", event => {
    const tab = event.target.closest("[data-tab]")?.dataset.tab;
    if (tab) { state.tab = tab; remember(); render(); }
  });
  $("games").addEventListener("click", event => {
    if (event.target.closest("[data-more]")) { state.shown += PAGE; renderGames(); return; }
    if (event.target.closest("[data-reset]")) {
      state.search = $("search").value = ""; for (const key of FILTERS) state.filters[key] = "";
      remember(); void load(); return;
    }
    const id = event.target.closest("[data-game]")?.dataset.game;
    if (id) openGame(id);
  });
  $("analytics").addEventListener("click", event => {
    const button = event.target.closest("[data-team]");
    if (!button) return;
    const open = button.getAttribute("aria-expanded") !== "true";
    state.open[open ? "add" : "delete"](button.dataset.team);
    button.setAttribute("aria-expanded", String(open)); $(button.getAttribute("aria-controls")).hidden = !open;
  });
  for (const dialog of [$("game-dialog"), $("form-dialog")]) dialog.addEventListener("click", event => { if (event.target.closest("[data-close]")) dialog.close(); });
  $("game-dialog").addEventListener("click", async event => {
    const dialog = $("game-dialog"), button = event.target.closest("button"), game = state.data.games.find(item => item.id === dialog.dataset.game);
    if (!button || !game) return;
    if (button.matches("[data-edit]")) { dialog.close(); void openForm(game); }
    if (button.matches("[data-save-note]")) {
      const body = { note: dialog.querySelector("[data-note]").value, ...(game.teamEditable && { team: $("game-team").value }) };
      const saved = await act(dialog, () => api(`/games/${game.gameId}/note`, { method: "PUT", body }));
      if (saved) { dialog.close(); toast(t("saved")); await load(); }
    }
    if (button.matches("[data-remove]")) {
      if (!button.dataset.confirmed) { button.dataset.confirmed = "true"; button.textContent = t("confirmRemove"); return; }
      if (await act(dialog, () => api("/manual/" + game.manualId, { method: "DELETE", body: { revision: game.revision } }))) { dialog.close(); toast(t("removed")); await load(); }
    }
  });

  function account(user) {
    if (state.user !== undefined && (state.user?.id ?? null) === (user?.id ?? null)) return;
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
    state.user = user || null; state.data = null; state.csrf = ""; state.serial += 1;
    message(""); render();
    if (state.user) void load();
  }
  window.addEventListener("kt:session", event => account(event.detail.user));
  window.addEventListener("kt:appearance", render); window.addEventListener("kt:locale", render);
  renderCopy();
  window.KTCompanion?.ready.then(({ user }) => account(user)).catch(() => { message(t("network"), true); });
})();
