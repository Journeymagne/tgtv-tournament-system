const customTeams = require("../../public/custom-kill-teams");
const { factionKey, realUserId, teamTotals, winRate } = require("../../public/team-totals");
const { canonicalKillTeam } = require("./kill-teams");
const { gameInSeason, countsForTeamStatistics, FACTION_RANKING_MIN_GAMES } = require("../../public/game-data");
const { compareValues } = require("./statistics-sorting");
const TOURNAMENT_SOURCES = new Set(["tournament_match", "team_match_game"]);

// Keep the same boundary and legacy timestamp behaviour as filterGamesBySeason
// on the public statistics screen.
function inSeason(game, season) {
  return gameInSeason(game, season);
}
function eligibleGames(games, season, publishedTournamentIds) {
  return games.filter(game => game.status === "completed" && game.result && !game.result.technical && countsForTeamStatistics(game) &&
    (!TOURNAMENT_SOURCES.has(game.sourceType) || publishedTournamentIds.has(game.tournament?.id)) &&
    inSeason(game, season));
}
function scoreTeam(score) {
  const raw = score.faction || score.killTeam || score.team;
  if (customTeams.parse(raw)) return raw;
  return canonicalKillTeam(raw) || String(raw || "").trim();
}
function playedTeam(game, player) {
  return scoreTeam(game.result.scores?.[player.id] || {}) || scoreTeam(player);
}
function aggregateTeam(team, games, season) {
  const custom = customTeams.parse(team);
  const { totals, players, tacOps } = teamTotals(team, games, (score, player) => scoreTeam(score) || scoreTeam(player));
  return { team: custom?.name || team, ...(custom && { publicationId: custom.id }), season: { id: season.id, name: season.name, startsAt: season.startsAt, endsAt: season.endsAt },
    ...totals, winRate: winRate(totals),
    topTacOps: tacOps.map(({ name, games, wins, winRate, avgPoints }, index) => ({ name, games, wins, winRate, avgPoints, rank: index + 1 })),
    topPlayers: players.map(({ userId, name, games, wins, winRate, wilsonScore, provisional, rank }) =>
      ({ userId, name, games, wins, winRate, wilsonScore, provisional, rank })) };
}

function orderSummary(summary, options = {}) {
  const select = (rows, prefix, keys, limit) => {
    const requested = options[prefix + 'Sort'], direction = options[prefix + 'Direction'];
    const valid = keys.includes(requested) && (!direction || direction === 'asc' || direction === 'desc');
    const key = valid ? requested : 'rank';
    const order = valid ? direction || (['rank', 'name'].includes(key) ? 'asc' : 'desc') : 'asc';
    return [...rows].sort((a, b) => compareValues(a[key], b[key], order) || a.rank - b.rank).slice(0, limit);
  };
  return { ...summary,
    rankingMinGames: FACTION_RANKING_MIN_GAMES,
    topPlayers: select(summary.topPlayers.filter(row => !row.provisional), 'player', ['rank', 'name', 'games', 'wins', 'winRate', 'wilsonScore'], 5),
    provisionalPlayers: select(summary.topPlayers.filter(row => row.provisional), 'player', ['rank', 'name', 'games', 'wins', 'winRate', 'wilsonScore'], 5),
    topTacOps: select(summary.topTacOps, 'tacOp', ['rank', 'name', 'games', 'wins', 'winRate', 'avgPoints'], 3)
  };
}
module.exports = { TOURNAMENT_SOURCES, inSeason, eligibleGames, aggregateTeam, orderSummary, realUserId, scoreTeam, factionKey, playedTeam };
