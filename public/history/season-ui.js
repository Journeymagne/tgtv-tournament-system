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

  function ratingGraph(data, kind, season, venue) {
    const team = kind === "team";
    const periods = [...data.seasons].reverse();
    const games = [...data.games].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const current = season || games.at(-1)?.seasonId || periods[0]?.id;
    const selected = games.filter(g => g.seasonId === current);
    const mode = venue || (team ? selected.at(-1)?.venueMode || "irl" : "combined");
    const choices = [["irl", "IRL"], ["tts", "TTS"]];
    if (!team) choices.unshift(["combined", t("Общий", "Combined")]);
    const header = `<div class="editor">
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
        if (kind === "team" && field.name === "graphSeason" &&
            !history.games.some(g => g.seasonId === season && g.venueMode === venue)) venue = undefined;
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
    return t("Команды сохраняют Elo между сезонами.", "Team Elo carries over between seasons.") +
      (venue === "combined" ? t(" Общий Elo = TTS + IRL − 1000.", " Combined Elo = TTS + IRL − 1000.") : "");
  }

  function picker(season) {
    const current = currentRatingSeason();
    const choices = ratingSeasons.slice(0, ratingSeasons.indexOf(current) + 1)
      .filter(s => s.startsAt && !isPreviousEdition(s.startsAt)).reverse()
      .map(s => s.id === current.id ? ["", s.name + t(" · текущий", " · current")] : [s.id, s.name]);
    return select("leaderboardSeason", t("Сезон", "Season"), choices, season || "");
  }

  // Each venue carries its last Elo forward, even when the team played in only one venue this season.
  function combinedTeams(history, season) {
    const teams = new Map();
    for (const row of history) {
      if (row.seasonId > season) continue;
      if (!teams.has(row.teamId)) teams.set(row.teamId, {});
      const venues = teams.get(row.teamId);
      const previous = venues[row.venueMode];
      if (!previous || previous.seasonId < row.seasonId) venues[row.venueMode] = row;
    }
    const rows = [];
    for (const venues of teams.values()) {
      const latest = Object.values(venues);
      const active = latest.filter(r => r.seasonId === season);
      if (!active.length) continue;
      const end = latest.reduce((sum, r) => sum + r.end - 1000, 1000);
      const opening = active.reduce((sum, r) => sum + r.opening - r.end, end);
      const total = key => active.reduce((sum, r) => sum + r[key], 0);
      rows.push({ ...active[0], end, opening, games: total("games"), wins: total("wins"),
        losses: total("losses"), draws: total("draws") });
    }
    return rows;
  }

  function standings(data, season, venue, team) {
    const rows = team && venue === "combined" ? combinedTeams(data.teamHistory, season)
      : (team ? data.teamHistory : data.ratings).filter(r => r.seasonId === season && r.venueMode === venue);
    return rows.sort((a, b) => b.end - a.end || a.name.localeCompare(b.name))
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
    if (!found.length) return controls + `<p class="muted">${q ? t("Ничего не найдено", "No results") : t("В этом сезоне нет рейтинговых игр на выбранной площадке.", "No ranked games at this venue this season.")}</p>`;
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
        <span>IRL ${team.ratings.irl} · TTS ${team.ratings.tts}</span></a>`;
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
      <a class="small-button" href="/history/?${esc(query)}">${t("Протокол", "Results")}</a></article>`;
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

  return { picker, hint, board, graph, teamDirectory, standings, table, liveTable, searchField, directory, archivedRoster, ratingGraph };
})();

if (typeof module !== "undefined") module.exports = KTSeasonHistory;
