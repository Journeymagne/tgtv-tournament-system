// The archive tab of the tournament section. app.js loads this file on demand
// and owns the address, the navigation and the page around it.
const KTArchive = (() => {
  "use strict";

  const links = typeof module !== "undefined" && module.exports ? require("../entity-links") : globalThis.KTEntityLinks;
  const en = () => globalThis.KTAppearance?.locale === "en";
  const t = (ru, english) => en() ? english : ru;
  const esc = value => String(value ?? "").replace(/[&<>"']/g,
    char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const url = params => "/history/?" + new URLSearchParams(params);
  const route = "data-app-link data-app-route";
  const textLink = (href, label) => `<a class="text-link-button" ${route} href="${esc(href)}">${esc(label)}</a>`;
  const link = (params, label) => textLink(url(params), label);
  const tag = (text, warn = false) => `<span class="status${warn ? " open" : ""}">${esc(text)}</span>`;
  const empty = text => `<div class="empty">${esc(text || t("Ничего не найдено", "No results"))}</div>`;
  const collect = (items, getter) => [...new Set(items.map(getter).filter(Boolean))];
  const terms = (q, values) => {
    const haystack = values.join(" ").toLowerCase();
    return (q || "").toLowerCase().split(/\s+/).every(term => haystack.includes(term));
  };
  const listHeading = (label, count) => `<div class="archive-heading"><h3>${esc(label)}</h3><span>${esc(count)}</span></div>`;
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
    return `<nav class="tabs" aria-label="${title()}">${items.map(([id, label]) =>
      `<a class="tab${view === id ? " active" : ""}" ${route} href="${url({ view: id })}"${view === id ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav>`;
  }

  function select(name, label, pairs, value = "") {
    const options = [["", t("Все", "All")], ...pairs];
    return `<label class="field archive-${name}"><span>${label}</span><select name="${name}">${options.map(([key, text]) =>
      `<option value="${esc(key)}"${String(key) === value ? " selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
  }

  function filters(fields, state, hint = t("Ник или название", "Name or alias")) {
    const open = ["venue", "org", "year", "season", "format", "mode"].some(name => state[name]);
    return `<form class="archive-filters" data-archive-filters>
      <label class="field archive-search"><span>${t("Поиск", "Search")}</span><input type="search" name="q" placeholder="${hint}" value="${esc(state.q)}"></label>
      ${state.view === "events" ? `<button class="small-button" type="button" data-filters aria-expanded="${open}">${t("Фильтры", "Filters")}</button>` : ""}
      ${fields}
      <a class="small-button archive-reset" ${route} href="${url({ view: state.view })}">${t("Сбросить", "Reset")}</a>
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

  function ordinal(rank) {
    if (!en()) return rank + "-е место";
    const suffix = rank % 100 >= 11 && rank % 100 <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[rank % 10] || "th";
    return rank + suffix + " place";
  }

  function placeBadge(place) {
    if (!place) return "";
    const scope = place.group ? stageText("", place.group) : place.team ? t("Команда", "Team") : "";
    const medal = !place.group && place.rank <= 3 ? ` place-${place.rank}` : "";
    return `<span class="status archive-place${medal}">${esc([scope, ordinal(place.rank)].filter(Boolean).join(": "))}</span>`;
  }

  // places is the player's own result for each event; without it the cards describe the events alone.
  function eventList(events, focuses = new Map(), places) {
    const plural = (n, one, few, many, english) => {
      if (en()) return english + (n === 1 ? "" : english === "match" ? "es" : "s");
      if (n % 100 >= 11 && n % 100 <= 14) return many;
      return n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? few : many;
    };
    return events.map(e => `<a class="row-card archive-event${places ? " has-place" : ""}" ${route} href="${esc(url({ event: e.key, ...focuses.has(e.key) ? { focus: focuses.get(e.key) } : {} }))}">
      <div class="archive-date"><span>${esc(date(e.start) || t("Дата уточняется", "Date pending"))}</span>${tag(venueText(e), e.needsVenue)}</div>
      <div class="row-main"><div class="row-title">${esc(e.name)}</div><div class="row-meta">${places?.get(e.key)?.team ? esc(places.get(e.key).team) + " · " : ""}${eventMeta(e)}</div></div>
      ${places ? `<div class="archive-result">${placeBadge(places.get(e.key))}</div>` : ""}
      <div class="archive-count">${esc(e.entryCount)} <small>${e.teams
        ? plural(e.entryCount, "команда", "команды", "команд", "team") : plural(e.entryCount, "игрок", "игрока", "игроков", "player")}</small></div>
      <div class="archive-count">${esc(e.matchCount)} <small>${plural(e.matchCount, "матч", "матча", "матчей", "match")}</small></div>
    </a>`).join("") || empty();
  }

  function sourceLinks(e) {
    return [[e.url, t("Первоисточник", "Source")], [e.links?.standings, t("Таблица в источнике", "Original standings")]]
      .filter(([href]) => /^https?:\/\//i.test(href)).map(([href, name]) =>
        `<a class="small-button" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${name} ↗</a>`).join("");
  }

  function participant(entry, isTeam, side = {}) {
    const name = entry?.name || side.name || side.entryId || "—";
    const faction = !entry?.factionHidden && !side.factionHidden && (side.faction || entry?.faction);
    const label = entry?.identityId && !entry.placeholder && !entry.isProxy && !side.isProxy ? (isTeam
      ? textLink(entry.teamSlug ? "/teams/" + encodeURIComponent(entry.teamSlug) + "?tab=history" : "/tournament#/teams/archive/" + encodeURIComponent(entry.teamId || entry.identityId), name)
      : link({ player: entry.identityId }, name)) : esc(name);
    const proxy = entry?.isProxy || side.isProxy ? tag(t("Прокси", "Proxy")) : "";
    return label + proxy + (faction ? `<small>${links.team(faction, faction)}</small>` : "");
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
      `<section class="archive-group" data-group="${esc(heading)}">${listHeading(heading, items.length)}${items.map(render).join("")}</section>`).join("") || empty();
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
    const format = e.stageLabels?.length ? `<details class="archive-labels"><summary>${t("Этапы по данным источника", "Stages in the source")}</summary>
      <ul>${e.stageLabels.map(x => `<li>${esc(x)}</li>`).join("")}</ul></details>` : "";
    return `<section class="card panel">
        <div class="panel-header"><div>
          <h2>${esc(e.name)}</h2><p class="muted">${eventMeta(e)}</p>
          <div class="archive-date">${tag(venueText(e), e.needsVenue)}<span>${esc(date(e.start) || t("Дата уточняется", "Date pending"))}</span></div>
        </div><div class="row-actions">${sourceLinks(e)}</div></div>${format}
        <div class="archive-filters">
          ${people.length ? select("focus", t("Участник", "Entrant"), people.map(p => [p.identityId, p.name]), focus) : ""}
          ${rounds.length > 1 ? select("round", t("Этап или раунд", "Stage or round"), rounds.map(r => [r, r])) : ""}
        </div>
        ${selected ? `<p class="muted">${t("Выбран участник", "Selected entrant")} · <b>${participant(selected, e.teams && entries.get(selected.id) === selected)}</b> ·
          ${link({ event: e.key }, t("Показать всех", "Show everyone"))}</p>` : ""}
      </section>
      <section class="archive-panels">
        <details class="card panel" open><summary>${t("Турнирная таблица", "Standings")}</summary>${standings}</details>
        <details class="card panel" open data-matches><summary>${t("Матчи", "Matches")} · ${matches.length}</summary>
          ${games}
          ${visibleByes.length ? `<section class="archive-group" data-group="BYE · ${byesHeading}">${listHeading("BYE · " + byesHeading, visibleByes.length)}
            ${visibleByes.map(b => `<div class="bye">${participant(entries.get(b.entryId), e.teams, b)} <small>${esc(stageText(b.stage, b.group, b.round))}</small></div>`).join("")}</section>` : ""}
        </details>
      </section>`;
  }

  const aliases = p => [...new Set(p.aliases || [])].filter(name => name !== p.name).join(" · ");
  const claimStatus = status => tag({
    pending: t("Заявка на проверке", "Under review"),
    approved: t("Заявка одобрена", "Approved"),
    declined: t("Заявка отклонена", "Declined")
  }[status], status === "pending");

  function claimForm(data, player) {
    if (!data.claims) {
      const login = globalThis.KTCompanion?.loginUrl?.();
      return !player.userId && login ? `<p><a class="text-link-button" href="${esc(login)}">${t("Войдите, чтобы привязать свои результаты", "Sign in to link your results")}</a></p>` : "";
    }
    const status = data.claims.mine.find(c => c.identityId === player.id)?.status;
    const badge = status ? `<p role="status">${claimStatus(status)}</p>` : "";
    if (player.userId || status === "pending") return badge;
    if (!player.claimVersion) return badge + `<p class="muted">${t("Эту запись нельзя привязать к вашему профилю.", "This record cannot be linked to your profile.")}</p>`;
    return badge + `<form data-archive-claim class="archive-claim">
      <h3>${t("Привязать к моему профилю", "Link to my profile")}</h3>
      <p class="muted">${t("Проверьте все турниры ниже. После одобрения администратором их результаты появятся в вашем профиле.", "Check all the events below. Their results will appear on your profile once an administrator approves your request.")}</p>
      <label class="field"><span>${t("Комментарий для администратора (необязательно)", "Note for the administrator (optional)")}</span>
        <textarea name="note" rows="2" maxlength="500" placeholder="${t("Например, за какую команду вы играли", "For example, which team you played for")}"></textarea></label>
      <button type="submit" class="primary-button">${t("Отправить заявку", "Send request")}</button>
      <small role="alert"></small></form>`;
  }

  function claimLists(data, playerId) {
    const { mine = [], pending = [] } = data.claims || {};
    const requests = playerId ? pending.filter(c => c.identityId === playerId) : pending;
    const guest = claim => data.players.some(p => p.id === claim.identityId)
      ? link({ player: claim.identityId }, claim.guestName) : esc(claim.guestName);
    const personal = !playerId && mine.length ? `<details class="archive-claims">
      <summary>${t("Мои заявки", "My requests")} · ${mine.length}</summary>
      ${mine.map(c => `<div class="row-card">${guest(c)}${claimStatus(c.status)}</div>`).join("")}</details>` : "";
    if (!requests.length) return personal;
    const rows = requests.map(c => {
      const keys = data.players.find(p => p.id === c.identityId)?.eventKeys || [];
      const events = data.events.filter(e => keys.includes(e.key)).map(e =>
        link({ event: e.key, focus: c.identityId }, e.name)).join(" · ");
      return `<form class="row-card" data-archive-review="${c.id}">
        <div class="row-main">
          <div class="row-title">${guest(c)} → ${textLink("/tournament#/players/" + c.userId, c.userName)}</div>
          <div class="row-meta">${esc(date(c.createdAt))} · ${events}</div>
          <div>${esc(c.note)}</div>
          ${c.canApprove ? "" : tag(t("Запись изменилась или уже занята", "Record changed or already linked"), true)}
          <small role="alert"></small>
        </div>
        <div class="row-actions">
          <button class="small-button" type="submit" value="declined">${t("Отклонить", "Decline")}</button>
          ${c.canApprove ? `<button class="primary-button" type="submit" value="approved">${t("Одобрить", "Approve")}</button>` : ""}
        </div>
      </form>`;
    }).join("");
    return `<details class="archive-claims" data-archive-queue${playerId ? " open" : ""}>
      <summary>${t("Заявки на привязку результатов", "Result linking requests")} · ${requests.length}</summary>${rows}</details>` + personal;
  }

  function directory(data, f) {
    const rows = data.players.filter(p => terms(f.q, playerText(p))).sort((a, b) => a.name.localeCompare(b.name));
    return rows.map(p => `<a class="row-card compact-row-card archive-person" ${route} href="${esc(url({ player: p.id }))}">
      <div class="row-main"><div class="row-title">${esc(p.name)}</div><div class="row-meta">${esc(aliases(p))}</div></div>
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
    const places = new Map(records.flatMap(record => Object.entries(record.places || {})));
    const events = data.events.filter(e => focuses.has(e.key));
    return `<section class="card panel">
      <div class="panel-header"><div><h2>${links.player(p)}</h2><p class="muted">${esc(names.join(" · "))}</p></div>
        ${p.userId ? `<a class="small-button" ${route} href="/tournament#/players/${encodeURIComponent(p.userId)}">${t("Профиль игрока", "Player profile")}</a>`
          : tag(t("Гость", "Guest"))}</div>
      ${claimLists(data, p.id)}${claimForm(data, p)}
      ${listHeading(t("История участия", "Participation history"), events.length)}<div class="list">${eventList(filterEvents(events, {}), focuses, places)}</div></section>`;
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

  const parse = search => {
    const state = Object.fromEntries(new URLSearchParams(search));
    state.view = !state.event && (state.player || state.userId || state.view === "players") ? "players" : "events";
    return state;
  };

  async function load(search, api) {
    const state = Object.fromEntries(new URLSearchParams(search));
    const redirect = destination(state);
    if (redirect) return { redirect };
    if (state.event) return { event: (await api("/api/history/events/" + encodeURIComponent(state.event))).event };
    return { data: await api("/api/history") };
  }

  function results(data, state) {
    const events = state.view === "events" && filterEvents(data.events, state, [...data.players, ...data.teams]);
    return events ? listHeading(t("Турниры", "Events"), events.length) + `<div class="list">${eventList(events)}</div>`
      : `<div class="list">${directory(data, state)}</div>`;
  }

  function page({ data, event }, state) {
    const back = view => `<div>${textLink(url({ view }), "← " + title())}</div>`;
    if (event) return back("events") + eventDetail(event, state.focus);
    if (state.player || state.userId) return back("players") + profile(data, state.player, state.userId);
    return `<section class="card panel">
      <div class="panel-header"><div><h2>${title()}</h2>
        <p class="muted">${t("Таблицы, матчи и составы прошедших турниров.", "Standings, matches and rosters of past tournaments.")}</p></div></div>
      ${tabs(state.view)}
      ${claimLists(data)}
      ${state.view === "players" ? `<p class="muted">${t("Чтобы привязать результаты, найдите свой старый ник и откройте запись гостя.", "To link results, search for your old nickname and open the guest record.")}</p>` : ""}
      ${state.view === "players" ? filters("", state, t("Ник игрока", "Player name")) : eventFilters(data.events, state)}
      <div data-archive-results aria-live="polite">${results(data, state)}</div>
    </section>`;
  }

  // replaceUrl keeps the filters in the address without adding a history step.
  function mount(root, content, { search, replaceUrl, api, confirmAction }) {
    const state = parse(search);
    const show = () => { root.innerHTML = page(content, state); };
    root.classList.add("kt-archive");
    show();

    function updateFilter(field) {
      state[field.name] = field.value;
      const params = new URLSearchParams(Object.entries(state).filter(([, value]) => value));
      replaceUrl("/history/?" + params);
      root.querySelector("[data-archive-results]").innerHTML = results(content.data, state);
    }
    root.addEventListener("click", ({ target }) => {
      const button = target.closest("[data-filters]");
      if (button) button.setAttribute("aria-expanded", button.getAttribute("aria-expanded") !== "true");
    });
    root.addEventListener("input", ({ target }) => {
      if (target.name === "q") updateFilter(target);
    });
    root.addEventListener("change", ({ target }) => {
      if (target.name === "focus") {
        state.focus = target.value;
        replaceUrl(url({ event: state.event, ...state.focus ? { focus: state.focus } : {} }));
        show();
        root.querySelector("[name=focus]").focus({ preventScroll: true });
      } else if (target.name === "round") {
        const panel = root.querySelector("[data-matches]");
        panel.open = true;
        for (const group of panel.querySelectorAll("[data-group]")) {
          group.hidden = Boolean(target.value && target.value !== group.dataset.group);
        }
        panel.scrollIntoView({ block: "start" });
      } else if (target.tagName === "SELECT" && target.closest("[data-archive-filters]")) updateFilter(target);
    });
    root.addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.target;
      if (!form.matches("[data-archive-claim], [data-archive-review]") || form.ariaBusy === "true") return;
      const claim = content.data.claims.pending?.find(c => c.id === Number(form.dataset.archiveReview));
      let path = "/api/history/claims", body;
      if (claim) {
        const status = event.submitter?.value;
        if (!status) return;
        const approve = status === "approved";
        if (!await confirmAction({
          title: approve ? t("Привязать результаты?", "Link results?") : t("Отклонить заявку?", "Decline request?"),
          message: `${claim.guestName} → ${claim.userName}`,
          note: approve ? t("Рейтинг за соответствующие сезоны будет пересчитан.", "Ratings for the affected seasons will be recalculated.") : "",
          confirmLabel: event.submitter.textContent, danger: !approve
        })) return;
        path += "/" + claim.id;
        body = { status };
      } else {
        const player = content.data.players.find(p => p.id === state.player);
        if (!player?.claimVersion || !form.matches("[data-archive-claim]")) return;
        body = { identityId: player.id, version: player.claimVersion, note: form.elements.note.value };
      }
      const buttons = form.querySelectorAll("button");
      form.ariaBusy = "true";
      buttons.forEach(button => { button.disabled = true; });
      let saved = false;
      try {
        await api(path, { method: "POST", body });
        saved = true;
        content.data = await api("/api/history");
        show();
        if (claim) {
          const queue = root.querySelector("[data-archive-queue]");
          if (queue) queue.open = true;
          root.insertAdjacentHTML("afterbegin", `<div role="status">${claimStatus(body.status)}</div>`);
        }
      } catch (error) {
        form.querySelector("[role=alert]").textContent = saved
          ? t("Заявка сохранена. Обновите страницу.", "Request saved. Reload the page.")
          : [404, 409].includes(error.status) ? t("Заявка или запись изменилась. Обновите страницу.", "The request or record has changed. Reload the page.")
          : error.message;
        if (!saved) buttons.forEach(button => { button.disabled = false; });
      } finally {
        form.ariaBusy = "false";
      }
    });
  }

  return { load, mount, filterEvents, eventDetail, tabs, profile, destination };
})();

if (typeof module !== "undefined") module.exports = KTArchive;
else globalThis.KTArchive = KTArchive;
