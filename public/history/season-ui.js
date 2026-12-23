const KTSeasonHistory = (() => {
  "use strict";
  const en = () => globalThis.KTAppearance?.locale === "en";
  const t = (ru, english) => en() ? english : ru;
  const esc = value => String(value ?? "").replace(/[&<>"']/g,
    char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const terms = (q, values) => {
    const haystack = values.join(" ").toLowerCase();
    return (q || "").toLowerCase().split(/\s+/).every(term => haystack.includes(term));
  };
  const validDate = value => value && Number.isFinite(Date.parse(value));
  // Imported local midnight can be the previous day in UTC.
  const date = (value, yearOnly = false) => validDate(value) ? new Date(value).toLocaleDateString(en() ? "en-GB" : "ru-RU",
    { timeZone: "Asia/Yerevan", year: "numeric", ...yearOnly ? {} : { month: "short", day: "numeric" } }) : "";
  function select(name, label, options, value) {
    return `<label class="field">${label}<select name="${name}">${options.map(([key, text]) =>
      `<option value="${esc(key)}"${String(key) === value ? " selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
  }

  function ratingGraph(data, kind, season, venue, controls = true) {
    const periods = [...data.seasons].reverse();
    const games = [...data.games].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const current = season || games.at(-1)?.seasonId || periods[0]?.id;
    const selected = games.filter(g => g.seasonId === current);
    const mode = venue || "combined";
    const choices = [["irl", "IRL"], ["tts", "TTS"]];
    choices.unshift(["combined", t("Общий", "Combined")]);
    const header = !controls ? `<p class="muted">${esc(periods.find(s => s.id === current)?.name)}</p>` : `<div class="editor">
      ${select("graphSeason", t("Сезон Elo", "Elo season"), periods.map(s => [s.id, s.name]), current)}
      ${select("graphVenue", t("Площадка", "Venue"), choices, mode)}</div>`;
    const rows = selected.filter(g => mode === "combined" || g.venueMode === mode)
      .map(g => mode === "combined" ? { ...g, before: g.combinedBefore, after: g.combinedAfter } : g)
      .filter(g => Number.isFinite(g.before) && Number.isFinite(g.after));
    if (!rows.length) return header + `<p>${t("Нет рейтинговых игр за этот период", "No ranked games for this period")}</p>`;
    const points = [rows[0].before, ...rows.map(g => g.after)];
    const min = Math.min(...points), max = Math.max(...points);
    const summary = `${points[0]} → ${points.at(-1)}`;
    const coordinates = points.map((value, i) => {
      const y = max > min ? 90 - (value - min) * 80 / (max - min) : 50;
      return `${(i * 600 / rows.length).toFixed(2)},${y.toFixed(2)}`;
    }).join(" ");
    return header + `<p><strong>${summary}</strong> · ${t("Пик", "Peak")} ${max}</p>
      <div class="plot"><div><span>${max}</span><span>${min}</span></div>
        <svg viewBox="0 0 600 100" role="img" aria-label="Elo ${summary}" preserveAspectRatio="none">
          <polyline points="${coordinates}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
        </svg>
      </div>
      <div class="axis"><span>${esc(date(rows[0].at))}</span><span>${esc(date(rows.at(-1).at))}</span></div>
      <details class="labels"><summary>${t("Рейтинговые игры", "Ranked games")} · ${rows.length}</summary>
        <ol>${rows.map(g => `<li>${esc(date(g.at))} · ${esc(g.venueMode?.toUpperCase())} · ${g.before} → ${g.after}</li>`).join("")}</ol>
      </details>`;
  }


  // The profile statistics have their own season and venue filters.
  const periodGraph = (data, season, venue) => ratingGraph(data, "player", season, venue, false);

  function graph(kind, id) {
    return `<details class="season-elo card panel" data-kind="${kind}" data-graph="${esc(id)}">
      <summary>${t("Динамика Elo", "Elo history")}</summary><div class="graph"></div></details>`;
  }

  async function loadGraph(details) {
    const kind = details.dataset.kind;
    const target = details.querySelector(".graph");
    target.textContent = t("Загрузка…", "Loading…");
    const query = new URLSearchParams({ [kind === "team" ? "teamId" : "userId"]: details.dataset.graph });
    try {
      const history = await api("/api/history/graph?" + query);
      target.innerHTML = ratingGraph(history, kind);
      target.addEventListener("change", ({ target: field }) => {
        const season = target.querySelector("[name=graphSeason]").value;
        let venue = target.querySelector("[name=graphVenue]").value;
        if (kind === "team" && field.name === "graphSeason" && venue !== "combined" &&
            !history.games.some(g => g.seasonId === season && g.venueMode === venue)) venue = "combined";
        target.innerHTML = ratingGraph(history, kind, season, venue);
        target.querySelector(`[name="${field.name}"]`).focus({ preventScroll: true });
      });
    } catch (error) {
      details.dataset.failed = "1";
      target.textContent = error.message;
    }
  }

  if (typeof document !== "undefined") document.addEventListener("toggle", ({ target }) => {
    if (target.open && target.matches?.(".season-elo") && (!target.querySelector(".graph").hasChildNodes() || target.dataset.failed)) {
      delete target.dataset.failed;
      void loadGraph(target);
    }
  }, true);

  function hint(team, venue) {
    if (!team) return t("В начале каждого сезона Approved Ops рейтинг игроков сбрасывается до 1000 Elo.",
      "Player ratings reset to 1000 Elo at the start of each Approved Ops season.");
    return t("\u041a\u043b\u0443\u0431\u043d\u044b\u0439 Elo \u043d\u0435 \u0441\u0431\u0440\u0430\u0441\u044b\u0432\u0430\u0435\u0442\u0441\u044f \u043c\u0435\u0436\u0434\u0443 \u0441\u0435\u0437\u043e\u043d\u0430\u043c\u0438. \u0414\u043b\u044f \u043c\u0435\u0441\u0442\u0430 \u0432 \u0442\u0430\u0431\u043b\u0438\u0446\u0435 \u043d\u0443\u0436\u043d\u043e 5 \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u0432\u044b\u0445 \u0432\u0441\u0442\u0440\u0435\u0447.",
      "Club Elo carries over between seasons. Five rated meetings are required to qualify.") +
      (venue === "combined" ? t(" \u041e\u0431\u0449\u0438\u0439 Elo \u0441\u0447\u0438\u0442\u0430\u0435\u0442\u0441\u044f \u043f\u043e \u0432\u0441\u0435\u043c \u0432\u0441\u0442\u0440\u0435\u0447\u0430\u043c \u043f\u043e \u043f\u043e\u0440\u044f\u0434\u043a\u0443.", " Combined Elo replays every meeting chronologically.") : "");
  }

  function picker(season, team = false) {
    const current = currentRatingSeason();
    const choices = ratingSeasons.slice(0, ratingSeasons.indexOf(current) + 1)
      .filter(s => s.startsAt && !isPreviousEdition(s.startsAt)).reverse()
      .map(s => !team && s.id === current.id ? ["", s.name + t(" · текущий", " · current")] : [s.id, s.name]);
    if (team) choices.unshift(["", t("\u0417\u0430 \u0432\u0441\u0451 \u0432\u0440\u0435\u043c\u044f", "All time")]);
    return select("leaderboardSeason", t("Сезон", "Season"), choices, season || "");
  }

  function standings(data, season, venue, team) {
    const rows = (team ? data.teamHistory : data.ratings).filter(r => r.seasonId === season && r.venueMode === venue &&
      (!team || r.careerGames >= 5));
    return rows.sort((a, b) => b.end - a.end || (team ? b.careerGames - a.careerGames : 0) || a.name.localeCompare(b.name))
      .map((row, index) => ({ ...row, rank: index + 1, winRate: row.games ? row.wins / row.games * 100 : 0 }));
  }

  const boardId = team => team ? "season-teams" : "season-players";

  function table(rows, team, q = "", remoteId = "") {
    const id = remoteId || boardId(team);
    const columns = [
      ["rank", t("Место", "Rank"), "#"],
      ["name", team ? t("Команда", "Team") : t("Игрок", "Player")],
      ["games", t("Игр", "Games")],
      ["wins", t("Победы", "Wins"), t("В", "W")],
      ["losses", t("Поражения", "Losses"), t("П", "L")],
      ["draws", t("Ничьи", "Draws"), t("Н", "D")],
      ["winRate", t("Винрейт", "Win rate")],
      ["end", "Elo"]
    ];
    const controls = statisticsListControls(id, columns, "rank", "asc");
    const found = remoteId ? rows : rows.filter(r => terms(q, [r.name]));
    if (!found.length) return controls + `<p class="muted">${q ? t("Ничего не найдено", "No results") : team ? t("\u041d\u0435\u0442 \u043a\u043b\u0443\u0431\u043e\u0432 \u0441 \u043f\u044f\u0442\u044c\u044e \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u0432\u044b\u043c\u0438 \u0432\u0441\u0442\u0440\u0435\u0447\u0430\u043c\u0438 \u0432 \u0432\u044b\u0431\u0440\u0430\u043d\u043d\u043e\u043c \u0440\u0435\u0436\u0438\u043c\u0435.", "No clubs qualify with five ranked meetings in this mode.") : t("В этом сезоне нет рейтинговых игр на выбранной площадке.", "No ranked games at this venue this season.")}</p>`;
    const sorted = remoteId ? found : sortStatisticsRows(found, serverSortState(id));
    const headings = columns.map(([key, label, short]) => serverSortHeader(short || label, key, id, {
      className: ["games", "wins", "losses", "draws"].includes(key) ? "season-extra" : "",
      title: short ? label : ""
    })).join("");
    return `${controls}<table class="season-table"><thead><tr>${headings}</tr></thead>
      <tbody>${sorted.map(r => {
        const path = !team ? "/tournament#/players/" + encodeURIComponent(r.userId ?? r.id)
          : r.slug ? "/teams/" + encodeURIComponent(r.slug) : "/tournament#/teams/archive/" + encodeURIComponent(r.teamId);
        const avatar = avatarMarkup({ name: r.name, avatarUrl: team ? r.logoData : r.avatarUrl }, { lazy: true });
        const rate = r.games ? Math.round(100 * r.wins / r.games) : 0;
        return `<tr><td class="rank">${r.rank}</td><td>
          <a class="season-identity" data-app-link data-app-route href="${path}">
            <span class="leaderboard-avatar">${avatar}</span><span>${esc(r.name)}</span>
          </a>
          <small>${t("Игр", "Games")} · ${r.games}</small>
          <small>${t("В", "W")} ${r.wins} · ${t("П", "L")} ${r.losses} · ${t("Н", "D")} ${r.draws}</small></td>
          <td class="season-extra">${r.games}</td><td class="season-extra">${r.wins}</td>
          <td class="season-extra">${r.losses}</td><td class="season-extra">${r.draws}</td>
          <td>${rate}%</td><td><strong>${r.end ?? r.rating}</strong></td></tr>`;
      }).join("")}</tbody></table>`;
  }

  function liveTable(page, team, query) {
    const id = team ? "team-leaderboard" : "leaderboard";
    const rows = page.items.map((row, i) => ({ ...row, rank: row.rank ?? page.start + i + 1 }));
    return `<div data-season-list data-statistics-table="${id}">
      ${table(rows, team, query, id)}
      ${paginationMarkup(id, page, team ? "teams.pagination.teams" : "leaderboard.pagination.players")}
    </div>`;
  }

  function searchField(placeholder, value = "") {
    return `<label class="field season-search">${t("Поиск", "Search")}
      <input type="search" placeholder="${esc(placeholder)}" value="${esc(value)}" autocomplete="off" data-leaderboard-search></label>`;
  }

  function searchable(target, placeholder, render) {
    target.innerHTML = searchField(placeholder) + '<div data-season-list></div>';
    const list = target.querySelector("[data-season-list]");
    const input = target.querySelector("input");
    const update = () => { list.innerHTML = render(input.value.trim()); };
    input.addEventListener("input", update);
    update();
    return update;
  }

  async function board(target, season, venue, team) {
    target.textContent = t("Загрузка…", "Loading…");
    try {
      const query = new URLSearchParams({ board: team ? "teams" : "players", venueMode: venue });
      const data = await api("/api/history/ratings?" + query);
      if (!target.isConnected) return;
      const rows = standings(data, season, venue, team);
      target.dataset.statisticsTable = boardId(team);
      const update = searchable(target, team ? t("Название команды", "Team name") : t("Имя игрока", "Player name"),
        q => table(rows, team, q));
      target.addEventListener("statistics-sort", update);
    } catch (err) { target.textContent = err.message; }
  }

  const teamPath = team => "/teams/" + encodeURIComponent(team.slug);
  const searchKey = value => String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

  function directory(teams, q, scope = "") {
    const found = teams.filter(team => (scope !== "archive" || team.events.length) && (scope !== "mine" || team.mine) &&
      terms(searchKey(q), [team.name, ...team.events.flatMap(e => [e.teamName, e.name, ...e.members])].map(searchKey)));
    if (!found.length) return `<p class="muted">${t("Ничего не найдено", "No results")}</p>`;
    return `<div class="past-teams">${found.map(team => {
      const tag = team.mine ? t("Моя команда", "My team") : team.archived ? t("Архив", "Archived") : "";
      const members = team.memberCount ? `${t("Игроков", "Players")} ${team.memberCount} · ` : "";
      const history = team.events.length ? ` · ${t("из архива", "imported")} ${team.events.length}` : "";
      return `<a class="past-team" data-app-link data-app-route href="${teamPath(team)}${scope === "archive" ? "?tab=history" : ""}">
        <div><strong>${esc(team.name)}</strong>${tag ? ` <span class="status">${tag}</span>` : ""}</div>
        <span class="muted">${members}${t("Турниров", "Events")} ${team.tournaments}${history}</span>
        <span>Combined ${team.ratings.combined ?? 1000} · IRL ${team.ratings.irl} · TTS ${team.ratings.tts}</span></a>`;
    }).join("")}</div>`;
  }

  function archivedRoster(roster) {
    const event = roster.tournament;
    const query = new URLSearchParams({ event: event.historyKey });
    if (event.historyIdentity) query.set("focus", event.historyIdentity);
    const meta = [date(event.startsAt), event.venueMode?.toUpperCase(),
      event.historyRank && t("Место", "Rank") + " " + event.historyRank].filter(Boolean);
    return `<article class="row-card compact-row-card past-event"><div class="row-main">
      <div class="row-title">${esc(event.name)}</div>
      <div class="row-meta">${esc(meta.join(" · "))}</div>
      <strong>${esc(roster.name)}</strong>
      <div>${esc((roster.members || []).map(m => m.displayNameSnapshot).filter(Boolean).join(" · "))}</div></div>
      <a class="small-button" data-app-link data-app-route href="/history/?${esc(query)}">${t("Протокол", "Results")}</a></article>`;
  }

  async function teamDirectory(target, { id, scope, mine, search, onChange }) {
    target.textContent = t("Загрузка…", "Loading…");
    try {
      const { teams } = await api("/api/history?section=teams&scope=all");
      if (!target.isConnected) return;
      if (id) {
        const team = teams.find(team => String(team.id) === id || team.events.some(e => e.identity === id));
        if (team) return location.replace(teamPath(team) + "?tab=history");
        target.innerHTML = `<a href="/tournament#/teams">← ${t("Все команды", "All teams")}</a><p>${t("Команда не найдена", "Team not found")}</p>`;
        return;
      }
      const myIds = new Set(mine.map(team => team.id));
      for (const team of teams) team.mine = myIds.has(team.id);
      teams.sort((a, b) => Number(b.mine) - Number(a.mine) || Number(a.archived) - Number(b.archived) ||
        a.name.localeCompare(b.name, en() ? "en" : "ru", {numeric: true, sensitivity: "base"}));
      const choices = [["", t("Все команды", "All teams") + " · " + teams.length]];
      if (myIds.size) choices.push(["mine", t("Мои команды", "My teams") + " · " + myIds.size]);
      choices.push(["archive", t("С архивными турнирами", "With archived events") + " · " + teams.filter(team => team.events.length).length]);
      target.innerHTML = `<div class="team-directory-filters">
        <label class="field">${t("Поиск", "Search")}<input type="search" id="teams-search" value="${esc(search)}"
          placeholder="${t("Команда, игрок или турнир", "Team, player or event")}" autocomplete="off"></label>
        ${select("teamScope", t("Показать", "Show"), choices, scope)}
        </div><div data-team-list></div>`;
      const input = target.querySelector("input"), filter = target.querySelector("select");
      const list = target.querySelector("[data-team-list]");
      const render = () => { list.innerHTML = directory(teams, input.value, filter.value); };
      input.addEventListener("input", () => { render(); onChange(input.value, filter.value); });
      filter.addEventListener("change", () => { render(); onChange(input.value, filter.value); });
      render();
    } catch (err) { target.textContent = err.message; }
  }

  return { picker, hint, board, graph, teamDirectory, standings, table, liveTable, searchField, directory, archivedRoster, ratingGraph, periodGraph };
})();

if (typeof module !== "undefined") module.exports = KTSeasonHistory;
