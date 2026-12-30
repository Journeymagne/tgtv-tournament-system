const customTeams = require("../../public/custom-kill-teams");
const { countsForTeamStatistics } = require("../../public/game-data");
const { terrainName } = require("../../public/map-catalog");
const { operationsScore } = require("../../public/match-rules");
const { tacOpName, average, winRate } = require("../../public/team-totals");
const { realUserId, factionKey, playedTeam } = require("./kill-team-statistics");

const RECENT_GAMES = 5;
const RIVAL_MIN_GAMES = 3;
const OPERATIONS = ["crit", "tac", "kill"];

const rounded = value => Math.round(value * 10) / 10;
const total = score => Number.isFinite(score.total) ? score.total : null;

// Archived matches keep only the final score. Primary is the bonus for the
// chosen operation, so the four numbers add up to that final score.
function operations(score) {
  if (!OPERATIONS.every(key => Number.isFinite(score[key]))) return null;
  const { crit, tac, kill } = score;
  const primary = score.primaryBonus ?? operationsScore(score).primaryBonus;
  return { crit, tac, kill, primary };
}

function averages(rows) {
  const sums = { crit: 0, tac: 0, kill: 0, primary: 0 };
  for (const row of rows) for (const key of Object.keys(sums)) sums[key] += row[key];
  return Object.fromEntries(Object.entries(sums).map(([key, sum]) => [key, average(sum, rows.length)]));
}

function group(rows, identify) {
  const groups = new Map();
  for (const row of rows) {
    const identity = identify(row);
    if (!identity) continue;
    const { key, ...labels } = identity;
    if (!groups.has(key)) groups.set(key, { ...labels, games: 0, wins: 0, draws: 0, losses: 0, points: 0, scored: 0 });
    const entry = groups.get(key);
    entry.games += 1;
    entry[row.outcome] += 1;
    if (row.points !== null) { entry.points += row.points; entry.scored += 1; }
  }
  return [...groups.values()].map(({ points, scored, ...entry }) => ({
    ...entry,
    winRate: winRate(entry),
    avgPoints: average(points, scored)
  })).sort((a, b) => b.games - a.games || b.wins - a.wins || a.name.localeCompare(b.name));
}

function teamIdentity(team) {
  const custom = customTeams.parse(team);
  return team && { key: factionKey(team), name: custom?.name || team, ...(custom && { value: team }) };
}

function tacOpIdentity({ game, score }) {
  const name = tacOpName(score.tacOp, game);
  return name ? { key: name, name } : null;
}

function killzoneIdentity({ game }) {
  const name = terrainName(game.result.killzone?.killzone);
  return name && { key: name, name };
}

// Input holds completed games as game views, newest first.
// Every game counts towards the record and the rivals. Teams,
// operations and average scores follow the site's Kill Team statistics, which
// leave out technical results, the previous edition and series totals.
function playerRows(games, userId) {
  return games.flatMap(game => {
    const player = (game.players || []).find(item => realUserId(item, game) === userId);
    if (!player || !game.result) return [];
    const opponent = game.players.find(item => item !== player) || null;
    const score = game.result.scores?.[player.id] || {};
    const opponentScore = opponent && game.result.scores?.[opponent.id] || {};
    const winner = game.result.winnerId;
    const counted = !game.result.technical && countsForTeamStatistics(game);
    return [{
      game, opponent, score, opponentScore, counted,
      outcome: !winner ? "draws" : Number(winner) === Number(player.id) ? "wins" : "losses",
      points: counted ? total(score) : null,
      team: counted ? playedTeam(game, player) : "",
      opponentTeam: counted && opponent ? playedTeam(game, opponent) : ""
    }];
  });
}

function playerStatistics(games, userId, logOnly = []) {
  const rows = playerRows(games, userId);
  const count = outcome => rows.filter(row => row.outcome === outcome).length;

  // Merge private history only for the streaks. The public counters, teams
  // and opponents are still based on the original rows.
  const date = ({ game }) => game.submittedAt || game.createdAt;
  const form = logOnly.length ? rows.concat(playerRows(logOnly, userId)).sort((a, b) => date(b).localeCompare(date(a))) : rows;
  const recentGames = form.slice(0, RECENT_GAMES).map(row => ({
    outcome: row.outcome, playedAt: row.game.undated ? null : date(row)
  }));
  let streak = 0, bestStreak = 0;
  for (const row of form) {
    streak = row.outcome === "wins" ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
  }

  const counted = rows.filter(row => row.counted);
  const scored = counted.filter(row => row.points !== null && total(row.opponentScore) !== null);
  const average = pick => scored.length ? rounded(scored.reduce((sum, row) => sum + pick(row), 0) / scored.length) : null;
  const detailed = counted.map(row => ({ own: operations(row.score), opponent: operations(row.opponentScore) }))
    .filter(row => row.own && row.opponent);
  const rivals = group(rows, ({ game, opponent }) => {
    const id = opponent && realUserId(opponent, game);
    return id && { key: id, userId: id, name: opponent.name || "Player" };
  });

  return {
    games: rows.length, wins: count("wins"), draws: count("draws"), losses: count("losses"),
    score: { games: scored.length, own: average(row => row.points), opponent: average(row => row.opponentScore.total) },
    bestStreak, recentGames, formGames: form.length,
    // Older clients display the last result on the right.
    recent: recentGames.map(game => game.outcome).reverse(),
    opponents: rivals.length,
    teams: group(counted, row => teamIdentity(row.team)),
    matchups: group(counted.filter(row => factionKey(row.team) !== factionKey(row.opponentTeam)),
      row => teamIdentity(row.opponentTeam)),
    operations: { games: detailed.length, own: averages(detailed.map(row => row.own)),
      opponent: averages(detailed.map(row => row.opponent)) },
    tacOps: group(counted.map(row => ({ ...row, points: Number.isFinite(row.score.tac) ? row.score.tac : null })), tacOpIdentity),
    killzones: group(counted, killzoneIdentity),
    rivals: rivals.filter(row => row.games >= RIVAL_MIN_GAMES)
  };
}

module.exports = { playerStatistics, playerRows, group, operations, teamIdentity, tacOpIdentity };
