const tournaments = require("../db/repositories/tournaments");
const leagues = require("../db/repositories/leagues");
const teams = require("../db/repositories/player-teams");
const { leagueEvents, historyEventName } = require("../db/repositories/search-pages");

function catalogPage(page) {
  return page === 1 ? "/tournaments" : `/tournaments?page=${page}`;
}

function tournamentLink(tournament) {
  return ["/tournaments/" + encodeURIComponent(tournament.slug), tournament.name];
}

async function publicPage(url, locale, withClient) {
  const ru = locale === "ru";
  const missing = {
    missing: true, path: url.pathname,
    title: ru ? "Страница не найдена" : "Page not found",
    links: [["/tournaments", ru ? "Турниры" : "Tournaments"]]
  };
  if (url.pathname === "/tournaments") {
    const raw = url.searchParams.get("page") ?? "1";
    if (!/^[1-9]\d*$/.test(raw) || Number(raw) > 1000000) return missing;
    const page = Number(raw);
    // Never forward scope, limit or the current user to the public catalog.
    const query = new URLSearchParams({ page: raw });
    const result = await withClient(client => tournaments.listPage(client, query));
    if (result.pagination.currentPage !== page) return missing;
    const links = result.tournaments.map(tournamentLink);
    if (page > 1) links.push([catalogPage(page - 1), ru ? "Назад" : "Previous"]);
    if (page < result.pagination.totalPages) links.push([catalogPage(page + 1), ru ? "Далее" : "Next"]);
    links.push(["/leagues", ru ? "Лиги" : "Leagues"]);
    const suffix = page === 1 ? "" : (ru ? " · Страница " : " · Page ") + page;
    return {
      path: catalogPage(page), links,
      title: (ru ? "Турниры Kill Team" : "Kill Team tournaments") + suffix,
      description: (ru ? "Расписание, регистрация и результаты турниров Kill Team" :
        "Kill Team tournament dates, registration and results") + suffix
    };
  }
  if (url.pathname === "/leagues") {
    const list = await withClient(leagues.list);
    return {
      path: "/leagues", title: ru ? "Лиги Kill Team" : "Kill Team leagues",
      description: ru ? "Турниры и турнирные таблицы лиг Kill Team" : "Kill Team league events and standings",
      links: list.map(league => ["/leagues/" + encodeURIComponent(league.slug), league.name])
    };
  }
  if (/^\/history\/?$/.test(url.pathname)) {
    const key = url.searchParams.get("event");
    const name = key && await withClient(client => historyEventName(client, key));
    const archive = ru ? "Архив турниров" : "Tournament archive";
    return {
      path: "/history/" + (name ? "?event=" + encodeURIComponent(key) : ""),
      title: name || archive,
      description: [name, ru ? "Протоколы турниров Kill Team, результаты матчей и история участия игроков" :
        "Kill Team tournament records, match results and player history"].filter(Boolean).join(" · "),
      links: name ? [["/history/", archive]] : [["/tournaments", ru ? "Турниры" : "Tournaments"]]
    };
  }

  const match = /^\/(teams|leagues)\/([^/]+)$/.exec(url.pathname);
  if (!match) return null;
  let slug;
  try { slug = decodeURIComponent(match[2]); } catch { return missing; }
  if (!slug || /[\/\\\0]/.test(slug)) return missing;
  return withClient(async client => {
    if (match[1] === "teams") {
      const team = await teams.findBySlug(client, slug);
      if (!team) return missing;
      const ratings = `TTS ${team.ratings.tts} · IRL ${team.ratings.irl}`;
      return {
        path: "/teams/" + encodeURIComponent(team.slug),
        title: team.name + (ru ? " · Команда Kill Team" : " · Kill Team squad"),
        description: [team.name, team.description, ratings].filter(Boolean).join(" · "),
        links: [["/tournament", ru ? "Рейтинг" : "Rankings"]]
      };
    }
    const league = await leagues.find(client, slug, { slug: true });
    if (!league) return missing;
    const events = await leagueEvents(client, league.id);
    return {
      path: "/leagues/" + encodeURIComponent(league.slug),
      title: league.name + (ru ? " · Лига Kill Team" : " · Kill Team league"),
      description: league.name + (ru ? " · Турниры и результаты лиги" : " · Events and standings"),
      links: [...events.map(tournamentLink), ["/leagues", ru ? "Все лиги" : "All leagues"]]
    };
  });
}

module.exports = { catalogPage, publicPage };
