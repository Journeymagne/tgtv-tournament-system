(() => {
  "use strict";

  const en = () => globalThis.KTAppearance?.locale === "en";
  const t = (ru, english) => en() ? english : ru;
  const esc = value => String(value ?? "").replace(/[&<>"']/g,
    char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const url = params => "/history/?" + new URLSearchParams(params);
  const link = (params, label) => `<a href="${esc(url(params))}">${esc(label)}</a>`;
  const tag = (text, warn = false) => `<span class="tag${warn ? " warn" : ""}">${esc(text)}</span>`;
  const empty = text => `<p class="empty">${esc(text || t("Ничего не найдено", "No results"))}</p>`;
  const collect = (items, getter) => [...new Set(items.map(getter).filter(Boolean))];
  const terms = (q, values) => {
    const haystack = values.join(" ").toLowerCase();
    return (q || "").toLowerCase().split(/\s+/).every(term => haystack.includes(term));
  };
  const seasonName = id => (typeof seasons !== "undefined" && seasons.find(s => s.id === id)?.name) || id;
  const validDate = value => value && Number.isFinite(Date.parse(value));
  // Imported local midnight can be the previous day in UTC.
  const date = (value, yearOnly = false) => validDate(value) ? new Date(value).toLocaleDateString(en() ? "en-GB" : "ru-RU",
    { timeZone: "Asia/Yerevan", year: "numeric", ...yearOnly ? {} : { month: "short", day: "numeric" } }) : "";
  const playerText = p => [p.name, ...(p.aliases || [])];
  const venue = event => event.needsVenue ? "pending" : event.venueMode;
  const venueText = event => event.needsVenue ? t("Площадка уточняется", "Venue pending") : event.venueMode?.toUpperCase();
  const mode = event => event.teams ? "team" : "solo";
  const modeText = event => event.teams ? [t("Команды", "Teams"), event.teamSize ? `${event.teamSize}×${event.teamSize}` : ""].filter(Boolean).join(" ") : t("Личный", "Solo");
  const title = () => t("Архив турниров", "Tournament archive");
  function tabs(view) {
    const items = [["events", t("Турниры", "Events")], ["players", t("Игроки", "Players")]];
    return `<nav class="kt-tabs" aria-label="${title()}">${items.map(([id, label]) =>
      `<a class="kt-tab${view === id ? " tab active" : ""}" href="${url({ view: id })}"${view === id ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav>`;
  }

  function select(name, label, pairs, value = "", all = true) {
    const options = all ? [["", t("Все", "All")], ...pairs] : pairs;
    return `<label>${label}<select name="${name}"${all ? "" : " required"}>${options.map(([key, text]) =>
      `<option value="${esc(key)}"${String(key) === value ? " selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
  }

  function filters(fields, state, hint = t("Ник или название", "Name or alias")) {
    const open = ["venue", "org", "year", "season", "format", "mode"].some(name => state[name]);
    return `<form id="filters" class="filters">
      <label class="search">${t("Поиск", "Search")}<input type="search" name="q" placeholder="${hint}" value="${esc(state.q)}"></label>
      ${state.view === "events" ? `<button type="button" data-filters aria-expanded="${open}">${t("Фильтры", "Filters")}</button>` : ""}
      ${fields}
      <a class="reset" href="${url({ view: state.view })}">${t("Сбросить", "Reset")}</a>
    </form>`;
  }

  function eventFilters(events, state) {
    const options = (key, format = value => value) => collect(events, key).sort().map(v => [v, format(v)]);
    return filters([
      select("venue", t("Площадка", "Venue"), options(venue, v => v === "pending" ? t("Уточняется", "Pending") : v.toUpperCase()), state.venue),
      select("org", t("Организатор", "Organizer"), options(e => e.organization), state.org),
      select("year", t("Год", "Year"), options(e => date(e.start, true)).reverse(), state.year),
      select("season", t("Сезон", "Season"), options(e => e.seasonId, seasonName), state.season),
      select("format", t("Формат", "Format"), options(e => e.format), state.format),
      select("mode", t("Зачёт", "Division"), [["solo", t("Личный", "Solo")], ["team", t("Командный", "Team")]], state.mode)
    ].join(""), state, t("Турнир, игрок, команда", "Event, player or team"));
  }

  function filterEvents(events, f, people = []) {
    const keys = new Set(f.q ? people.filter(p => terms(f.q, playerText(p))).flatMap(p => p.eventKeys) : []);
    return events.filter(e => (!f.venue || venue(e) === f.venue) && (!f.org || f.org === e.organization) &&
      (!f.year || f.year === date(e.start, true)) && (!f.season || f.season === e.seasonId) &&
      (!f.format || f.format === e.format) && (!f.mode || f.mode === mode(e)) &&
      (keys.has(e.key) || terms(f.q, [e.name, e.organization, e.format, e.key])))
      .sort((a, b) => (Date.parse(b.start) || 0) - (Date.parse(a.start) || 0) || a.key.localeCompare(b.key));
  }

  function eventMeta(e) {
    return [e.organization, seasonName(e.seasonId), modeText(e), e.format,
      e.previousEdition && t("Прошлая редакция", "Previous edition"),
      e.archiveOnly && t("Только история", "Archive only")
    ].filter(Boolean).map(esc).join(" · ");
  }

  function eventList(events, focuses = new Map()) {
    const plural = (n, one, few, many, english) => {
      if (en()) return english + (n === 1 ? "" : english === "match" ? "es" : "s");
      if (n % 100 >= 11 && n % 100 <= 14) return many;
      return n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? few : many;
    };
    return events.map(e => `<a class="event" href="${esc(url({ event: e.key, ...focuses.has(e.key) ? { focus: focuses.get(e.key) } : {} }))}">
      <div class="date">${esc(date(e.start) || t("Дата уточняется", "Date pending"))}${tag(venueText(e), e.needsVenue)}</div>
      <div><strong>${esc(e.name)}</strong><small>${eventMeta(e)}</small></div>
      <div class="count">${esc(e.entryCount)} <small>${e.teams
        ? plural(e.entryCount, "команда", "команды", "команд", "team") : plural(e.entryCount, "игрок", "игрока", "игроков", "player")}</small></div>
      <div class="count">${esc(e.matchCount)} <small>${plural(e.matchCount, "матч", "матча", "матчей", "match")}</small></div>
      <span class="arrow" aria-hidden="true">→</span>
    </a>`).join("") || empty();
  }

  function sourceLinks(e) {
    return [[e.url, t("Первоисточник", "Source")], [e.links?.standings, t("Таблица в источнике", "Original standings")]]
      .filter(([href]) => /^https?:\/\//i.test(href)).map(([href, name]) =>
        `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${name} ↗</a>`).join(" ");
  }

  function participant(entry, isTeam, side = {}) {
    const name = entry?.name || side.name || side.entryId || "—";
    const faction = side.faction || entry?.faction;
    const label = entry?.identityId && !entry.placeholder && !entry.isProxy ? (isTeam
      ? `<a href="${entry.teamSlug ? "/teams/" + encodeURIComponent(entry.teamSlug) + "?tab=history" : "/tournament#/teams/archive/" + encodeURIComponent(entry.teamId || entry.identityId)}">${esc(name)}</a>`
      : link({ player: entry.identityId }, name)) : esc(name);
    const proxy = entry?.isProxy || side.isProxy ? tag(t("Прокси", "Proxy")) : "";
    return label + proxy + (faction ? `<small>${esc(faction)}</small>` : "");
  }

  function stageText(stage, group, round) {
    const stages = { main: t("Основной этап", "Main stage"), group: t("Групповой этап", "Group stage"), final: t("Плей-офф", "Playoffs") };
    const label = Object.hasOwn(stages, stage) ? stages[stage] : stage;
    const part = group && String(group).replace(/^Group /, t("Группа ", "Group "));
    const num = round != null && String(round).replace(/^(?:Round )?(\d+)$/, t("Раунд $1", "Round $1"));
    return [label, part, num].filter(Boolean).join(" · ");
  }

  function groups(rows, render, fallback) {
    const grouped = new Map();
    for (const row of rows) {
      const heading = stageText(row.stage, row.group, row.round) || fallback;
      if (!grouped.has(heading)) grouped.set(heading, []);
      grouped.get(heading).push(row);
    }
    return [...grouped].map(([heading, items]) =>
      `<section class="group"><h3>${esc(heading)} <span>${items.length}</span></h3>${items.map(render).join("")}</section>`).join("") || empty();
  }

  function reason(code) {
    const labels = {
      played: t("Сыгран", "Played"), bye: "BYE", cancelled: t("Отмена", "Cancelled"),
      technical_draw: t("Техническая ничья", "Technical draw"),
      technical_win: t("Техническая победа", "Win by forfeit"),
      double_forfeit: t("Обоюдное техпоражение", "Double forfeit"), concession: t("Сдача", "Concession"),
      disputed: t("Спорный результат", "Disputed"), winner_only: t("Известен только победитель", "Winner only"),
      forfeit: t("Отказ", "Forfeit"), series: t("Серия игр", "Series"), tiebreak: t("Тай-брейк", "Tiebreak")
    };
    return Object.hasOwn(labels, code) ? labels[code] : "";
  }

  const technicalWin = m => m.resultType === "forfeit" && ["a", "b"].includes(m.reportedOutcome);
  function scoreLine(m, entries, teams) {
    const bye = m.heldReason === "bye" && (!m.a || !m.b) && (m.a || m.b);
    if (bye) {
      const points = [bye.points != null && esc(bye.points) + " TP", bye.score != null && esc(bye.score) + " VP"].filter(Boolean);
      return `<div class="score-line"><div class="side">${participant(entries.get(bye.entryId), teams, bye)}</div>
        <div class="score">BYE</div><div>${points.join(" · ")}</div></div>`;
    }
    const side = id => {
      const s = m[id] || {};
      return `<div class="side${m.reportedOutcome === id ? " winner" : ""}">${participant(entries.get(s.entryId), teams, s)}
        ${s.forfeit ? tag(reason("forfeit"), true) : ""}</div>`;
    };
    const outcome = technicalWin(m) ? "technical_win" : m.resultType;
    const flags = [m.series && "series", outcome !== "played" && outcome].map(reason).filter(Boolean);
    const result = m.reportedOutcome === "draw" ? t("Ничья", "Draw")
      : m.reportedOutcome === "a" ? t("← Победа", "← Win") : m.reportedOutcome === "b" ? t("Победа →", "Win →") : "";
    const score = `${esc(m.a?.score ?? "—")} : ${esc(m.b?.score ?? "—")}`;
    const teamPoints = teams && Number.isSafeInteger(m.a?.points) && Number.isSafeInteger(m.b?.points);
    // With individual boards EZL supplies only the aggregate TP for the teams.
    const aggregateOnly = m.boards?.length && m.a?.points === m.a?.score && m.b?.points === m.b?.score;
    const display = teamPoints ? `TP ${m.a.points} : ${m.b.points}${aggregateOnly ? "" : `<small>VP ${score}</small>`}` : score;
    return `<div class="score-line">
      ${side("a")}<div class="score">${m.no != null ? `<small>№${esc(m.no)}</small>` : ""}
        ${display}<small>${result}</small></div>${side("b")}
      ${flags.length ? `<div class="flags">${flags.map(f => tag(f)).join("")}</div>` : ""}
    </div>`;
  }

  function eventDetail(e, focus) {
    const entries = new Map(e.entries.map(p => [p.id, p]));
    const members = new Map(e.entries.flatMap(p => (p.members || []).map(m => [m.id, m])));
    const selected = focus && [...entries.values(), ...members.values()].find(p => p.identityId === focus);
    const memberOf = p => selected && (p === selected || p?.members?.includes(selected));
    const matches = e.matches.filter(m => !selected || [m.a, m.b].some(s => memberOf(entries.get(s?.entryId))));
    const sourceRows = e.standings?.length ? e.standings :
      e.entries.map(p => ({ entryId: p.id, rank: p.rank })).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
    const rows = sourceRows.filter(row => !selected || memberOf(entries.get(row.entryId)));
    const byes = (e.byes || []).map(b => Array.isArray(b) ? { group: b[0], round: b[1], name: b[2] } : b);
    const visibleByes = byes.filter(b => !selected || memberOf(entries.get(b.entryId)) || b.name === selected.name);
    const standings = groups(rows, row => {
      const entry = entries.get(row.entryId);
      const roster = (entry?.members || []).map(p => `<span>${participant(p, false)}</span>`).join("");
      return `<div class="standing"><b>${esc(row.rank ?? "—")}</b>
        <div>${participant(entry, e.teams, row)}${roster && `<div class="members">${roster}</div>`}</div>
        <div class="record">${esc(row.record)}<small>${esc(row.history)}</small></div></div>`;
    }, t("Участники", "Participants"));
    const games = groups(matches, m => {
      const boards = (m.boards || []).filter(b => !selected || members.get(selected.id) !== selected ||
        [b.a, b.b].some(s => s?.entryId === selected.id));
      return `<div class="match">${scoreLine(m, entries, e.teams)}
        ${boards.length ? `<details class="boards"${selected ? " open" : ""}>
          <summary>${e.teams ? t("Личные встречи", "Boards") : t("Игры серии", "Games in series")} · ${boards.length}</summary>
          ${boards.map(b => scoreLine(b, e.teams ? members : entries, false)).join("")}</details>` : ""}</div>`;
    }, t("Матчи", "Matches"));
    const byesHeading = t("Пропуски тура", "Byes");
    const rounds = collect(matches, m => stageText(m.stage, m.group, m.round));
    if (visibleByes.length) rounds.push("BYE · " + byesHeading);
    const people = [...entries.values(), ...members.values()].filter(p => p.identityId && !p.placeholder && !p.isProxy)
      .sort((a, b) => a.name.localeCompare(b.name));
    const format = e.stageLabels?.length ? `<details class="labels"><summary>${t("Этапы по данным источника", "Stages in the source")}</summary>
      <ul>${e.stageLabels.map(x => `<li>${esc(x)}</li>`).join("")}</ul></details>` : "";
    return `<section class="summary">
        <div class="actions">${tag(venueText(e), e.needsVenue)} ${esc(date(e.start) || t("Дата уточняется", "Date pending"))}${sourceLinks(e)}</div>
        <h2>${esc(e.name)}</h2><p>${eventMeta(e)}</p>${format}
        <div class="editor">
          ${people.length ? select("focus", t("Участник", "Entrant"), people.map(p => [p.identityId, p.name]), focus) : ""}
          ${rounds.length > 1 ? select("round", t("Этап или раунд", "Stage or round"), rounds.map(r => [r, r])) : ""}
        </div>
        ${selected ? `<p>${t("Выбран участник", "Selected entrant")} · <b>${esc(selected.name)}</b> ·
          ${link({ event: e.key }, t("Показать всех", "Show everyone"))}</p>` : ""}
      </section>
      <section class="panels">
        <details open><summary>${t("Турнирная таблица", "Standings")}</summary>${standings}</details>
        <details open data-matches><summary>${t("Матчи", "Matches")} · ${matches.length}</summary>
          ${games}
          ${visibleByes.length ? `<section class="group"><h3>BYE · ${byesHeading}</h3>
            ${visibleByes.map(b => `<div class="bye">${esc(b.name)} <small>${esc(stageText(b.stage, b.group, b.round))}</small></div>`).join("")}</section>` : ""}
        </details>
      </section>`;
  }

  const aliases = p => [...new Set(p.aliases || [])].filter(name => name !== p.name).join(" · ");
  function directory(data, f) {
    const rows = data.players.filter(p => terms(f.q, playerText(p))).sort((a, b) => a.name.localeCompare(b.name));
    return rows.map(p => `<a class="person" href="${esc(url({ player: p.id }))}">
      <div><strong>${esc(p.name)}</strong><small>${esc(aliases(p))}</small></div>
      ${p.userId ? "" : tag(t("Гость", "Guest"))}
      <span>${t("Турниры", "Events")} · ${p.eventKeys.length}</span>
    </a>`).join("") || empty();
  }

  function profile(data, id, userId) {
    const p = data.players.find(item => userId ? item.userId?.toString() === userId : item.id === id);
    if (!p) return empty(t("У игрока пока нет турниров в архиве", "No archived tournaments for this player yet"));
    const records = p.userId ? data.players.filter(item => item.userId === p.userId) : [p];
    const names = [...new Set(records.flatMap(playerText))].filter(name => name !== p.name);
    const focuses = new Map(records.flatMap(record => record.eventKeys.map(key => [key, record.id])));
    const events = data.events.filter(e => focuses.has(e.key));
    return `<section class="summary">
      <h2>${esc(p.name)}</h2><p>${esc(names.join(" · "))}</p>
      ${p.userId ? `<a href="/tournament#/players/${encodeURIComponent(p.userId)}">${t("Профиль игрока", "Player profile")} ↗</a>`
        : tag(t("Гость", "Guest"))}</section>
      <h2>${t("История участия", "Participation history")} · ${events.length}</h2>${eventList(filterEvents(events, {}), focuses)}`;
  }

  function destination(state) {
    if (state.event) return "";
    if (state.team || state.teamId || state.view === "teams") {
      const id = state.teamId || state.team;
      return "/tournament#/teams/archive" + (id ? "/" + encodeURIComponent(id) : "");
    }
    if (state.view === "ratings") {
      const venue = ["irl", "tts"].includes(state.venue) ? "/" + state.venue : "";
      if (state.mode === "factions") return "/tournament#/stats" + venue;
      const season = /^approved-ops-\d{4}$/.test(state.season) ? "/season/" + state.season : "";
      return "/tournament#/leaderboard" + (state.mode === "team" ? "/teams" : "") + venue + season;
    }
    return state.view && !["events", "players"].includes(state.view) ? "/history/" : "";
  }

  if (typeof module !== "undefined") {
    module.exports = { filterEvents, eventDetail, tabs, profile, destination };
    return;
  }

  const root = document.getElementById("archive");
  const state = Object.fromEntries(new URLSearchParams(location.search));
  const redirect = destination(state);
  if (redirect) return location.replace(redirect);
  const view = state.view = !state.event && (state.player || state.userId || state.view === "players") ? "players" : "events";
  let data, currentEvent;

  async function api(path = "") {
    const response = await fetch("/api/history" + path, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) throw Error(t("Не удалось получить данные", "Request failed"));
    return response.json();
  }

  function results() {
    if (view === "players") return directory(data, state);
    const events = filterEvents(data.events, state, [...data.players, ...data.teams]);
    return `<h2>${t("Турниры", "Events")} · ${events.length}</h2>${eventList(events)}`;
  }

  function heading() {
    return `<header><a href="/tournaments">← ${t("Все турниры", "All tournaments")}</a>
      <h1>${title()}</h1></header>${tabs(view)}`;
  }

  async function load() {
    document.title = title() + " | KT Companion";
    try {
      if (state.event) {
        currentEvent = (await api("/events/" + encodeURIComponent(state.event))).event;
        document.title = currentEvent.name + " | KT Companion";
        root.innerHTML = heading() + eventDetail(currentEvent, state.focus);
        return;
      }
      data = await api();
      if (state.player || state.userId) {
        root.innerHTML = heading() + profile(data, state.player, state.userId);
        return;
      }
      const search = view === "players" ? filters("", state, t("Ник игрока", "Player name")) : eventFilters(data.events, state);
      root.innerHTML = heading() + search + `<div id="results" aria-live="polite">${results()}</div>`;
    } catch (error) {
      root.innerHTML = heading() + empty(error.message) + `<a href="${esc(location.href)}">${t("Повторить", "Retry")}</a>`;
    }
  }

  function updateFilters(field) {
    state[field.name] = field.value;
    const params = new URLSearchParams(location.search);
    if (field.value) params.set(field.name, field.value);
    else params.delete(field.name);
    history.replaceState(null, "", "?" + params);
    document.getElementById("results").innerHTML = results();
  }

  root.addEventListener("click", ({ target }) => {
    if (target.hasAttribute("data-filters")) target.setAttribute("aria-expanded", target.getAttribute("aria-expanded") !== "true");
  });
  root.addEventListener("input", ({ target }) => {
    if (target.name === "q") updateFilters(target);
  });
  root.addEventListener("change", ({ target }) => {
    if (target.name === "focus") {
      const params = { event: state.event };
      state.focus = target.value;
      if (state.focus) params.focus = state.focus;
      history.replaceState(null, "", url(params));
      root.innerHTML = heading() + eventDetail(currentEvent, state.focus);
      root.querySelector("[name=focus]").focus({ preventScroll: true });
    }
    if (target.name === "round") {
      const panel = root.querySelector("[data-matches]");
      panel.open = true;
      for (const group of panel.querySelectorAll(".group")) {
        const label = group.querySelector("h3").firstChild.textContent.trim();
        group.hidden = Boolean(target.value && target.value !== label);
      }
      panel.scrollIntoView({ block: "start" });
    }
    if (target.tagName === "SELECT" && target.form?.id === "filters") updateFilters(target);
  });
  root.addEventListener("submit", event => event.preventDefault());
  window.addEventListener("kt:locale", () => location.reload());
  void load();
})();
