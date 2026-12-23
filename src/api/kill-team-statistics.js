const customTeams = require("../../public/custom-kill-teams");
const { HttpError } = require("../http/io");
const { KILL_TEAMS, canonicalKillTeam } = require("../domain/kill-teams");
const { currentSeason, seasons, approvedOpsPacks, opsForGame, gameInSeason } = require("../../public/game-data");
const { PUBLISHED_STATUSES } = require("../db/repositories/tournaments");
const gamesApi = require("./games");
const { TOURNAMENT_SOURCES, eligibleGames, aggregateTeam, orderSummary, factionKey, playedTeam } = require("../domain/kill-team-statistics");

const availableApprovedOps = Object.values(approvedOpsPacks).map(({ id, name }) => ({ id, name }));

async function publishedIds(client, games) {
  const ids = [...new Set(games.filter(game => TOURNAMENT_SOURCES.has(game.sourceType))
    .map(game => game.tournament?.id).filter(Number.isSafeInteger))];
  if (!ids.length) return new Set();
  // Team tournament views omit status. Resolve visibility from current published
  // tournaments, rather than trusting a result or its saved timestamp.
  const { rows } = await client.query(
    "SELECT id FROM tournaments WHERE id = ANY($1::int[]) AND status = ANY($2::text[])",
    [ids, PUBLISHED_STATUSES]
  );
  return new Set(rows.map(row => row.id));
}
function nextSeasonBoundary(now, season) {
  const boundaries = [season.endsAt, ...seasons.map(item => item.startsAt)]
    .filter(Boolean).map(Date.parse).filter(time => time > now);
  return Math.min(...boundaries);
}
function createHandler({ loadCompleted = gamesApi.listCompleted, loadPublishedIds = publishedIds,
  getSeason = currentSeason, clock = Date.now } = {}) {
  const snapshots = new Map();
  async function loadSummaries(client, season, packId) {
    const result = await loadCompleted({ client });
    const visible = await loadPublishedIds(client, result.games);
    const packGames = packId ? result.games.filter(game => opsForGame(game).id === packId) : result.games;
    const byTeam = new Map(KILL_TEAMS.map(name => [name, { name, all: [], current: [] }]));
    for (const game of eligibleGames(packGames, null, visible)) {
      const inSeason = gameInSeason(game, season);
      const seen = new Set();
      for (const player of (game.players || []).slice(0, 2)) {
        const name = playedTeam(game, player), key = factionKey(name);
        if (seen.has(key)) continue;
        seen.add(key);
        if (!byTeam.has(key)) {
          if (!customTeams.parse(name)) continue;
          byTeam.set(key, { name, all: [], current: [] });
        }
        const bucket = byTeam.get(key);
        bucket.all.push(game);
        if (inSeason) bucket.current.push(game);
      }
    }
    return new Map(Array.from(byTeam, ([key, { name, all, current }]) => {
      const summary = aggregateTeam(name, current, season);
      summary.topPlayers = aggregateTeam(name, all, season).topPlayers;
      return [key, summary];
    }));
  }
  return async function get({ client, query = new URLSearchParams() }) {
    const input = query.get("team");
    const team = customTeams.parse(input) ? factionKey(input) : input?.length <= 256 && canonicalKillTeam(input);
    if (!team) throw new HttpError(400, "Choose a valid Kill Team from the list");
    const ordering = Object.fromEntries(['playerSort', 'playerDirection', 'tacOpSort', 'tacOpDirection']
      .map(key => [key, query.get(key)]));
    const now = clock(), seasonId = query.get("seasonId");
    const requestedPack = query.get("approvedOpsId");
    if (requestedPack !== null && !Object.hasOwn(approvedOpsPacks, requestedPack) &&
        !seasons.some(item => item.historical && item.approvedOpsId === requestedPack)) {
      throw new HttpError(400, "Choose a valid Approved Ops pack");
    }
    const compatible = seasons.filter(item => !requestedPack || item.approvedOpsId === requestedPack ||
      (!item.approvedOpsId && Object.hasOwn(approvedOpsPacks, requestedPack)));
    const active = getSeason(now);
    const defaultSeason = compatible.some(item => item.id === active.id) ? active : currentSeason(now, compatible);
    const season = seasonId === null ? defaultSeason : compatible.find(item => item.id === seasonId);
    if (!season) throw new HttpError(400, "Choose a valid season from the list");
    const packId = requestedPack || (seasonId && season.approvedOpsId) || null;
    const cacheKey = [season.id, packId || ""].join(":");

    let snapshot = snapshots.get(cacheKey);
    if (!snapshot || now >= snapshot.expiresAt) {
      // A snapshot is fresh for a minute after loading, up to the boundary seen at request start.
      snapshot = { expiresAt: nextSeasonBoundary(now, season) };
      snapshot.data = loadSummaries(client, season, packId).then(summaries => {
        snapshot.expiresAt = Math.min(snapshot.expiresAt, clock() + 60_000);
        return summaries;
      });
      snapshots.set(cacheKey, snapshot);
    }
    let summaries;
    try { summaries = await snapshot.data; }
    catch (error) {
      if (snapshots.get(cacheKey) === snapshot) snapshots.delete(cacheKey);
      throw error;
    }
    const remaining = Math.max(0, Math.floor((snapshot.expiresAt - clock()) / 1000));
    const availableSeasons = compatible.map(({ id, name }) => ({ id, name })).reverse();
    const summary = summaries.get(team);
    if (!summary) throw new HttpError(404, "No games for this Custom Kill Team");
    return { body: { ...orderSummary(summary, ordering), availableSeasons, availableApprovedOps, approvedOpsId: packId },
      headers: { "Cache-Control": "public, max-age=" + remaining } };
  };
}
module.exports = { get: createHandler(), createHandler };
