const { countsForTeamStatistics } = require("../../public/game-data");
const gamesApi = require("./games");

const FRESH_MS = 60_000;
const SCORE_FIELDS = ["faction", "killTeam", "team", "tacOp", "tac", "crit", "kill", "primary", "primaryBonus", "total"];
const PLAYER_FIELDS = ["id", "userId", "name", "faction", "isProxy", "hasProfile"];
const TOURNAMENT_FIELDS = ["id", "name", "seasonId", "approvedOpsId"];
const GAME_FIELDS = ["id", "status", "sourceType", "venueMode", "approvedOpsId", "playedAt", "submittedAt", "createdAt", "roundNumber"];

// A null stays: for a player it marks a guest, for a primary bonus it means zero.
function pick(source, fields) {
  return Object.fromEntries(fields.filter(field => source?.[field] !== undefined).map(field => [field, source[field]]));
}

function mapValues(object, convert) {
  return Object.fromEntries(Object.entries(object || {}).map(([key, value]) => [key, convert(value)]));
}

// Only what the statistics screen reads. The complete game stays in /api/games.
function statisticsGame(game) {
  const view = {
    ...pick(game, GAME_FIELDS),
    players: (game.players || []).map(player => pick(player, PLAYER_FIELDS)),
    result: {
      ...pick(game.result, ["winnerId", "technical", "confirmedAt"]),
      scores: mapValues(game.result?.scores, score => pick(score, SCORE_FIELDS))
    }
  };
  if (game.tournament) view.tournament = pick(game.tournament, TOURNAMENT_FIELDS);
  const roundNumber = game.tournamentMatch?.roundNumber ?? game.teamMatch?.roundNumber;
  if (roundNumber != null) view.roundNumber = roundNumber;
  const elo = Object.entries(game.elo || {}).filter(([, change]) => Number.isFinite(change?.delta));
  if (elo.length) view.elo = Object.fromEntries(elo.map(([id, change]) => [id, { delta: change.delta }]));
  return view;
}

function createHandler({ loadCompleted = gamesApi.listCompleted, clock = Date.now } = {}) {
  let snapshot = null;
  return async function list({ client }) {
    if (!snapshot || clock() >= snapshot.expiresAt) {
      const loading = { expiresAt: Infinity };
      loading.games = loadCompleted({ client }).then(({ games }) => {
        loading.expiresAt = clock() + FRESH_MS;
        return games.filter(game => game.result && countsForTeamStatistics(game)).map(statisticsGame);
      });
      snapshot = loading;
    }
    const current = snapshot;
    let games;
    try { games = await current.games; }
    catch (error) {
      if (snapshot === current) snapshot = null;
      throw error;
    }
    const remaining = Math.max(0, Math.floor((current.expiresAt - clock()) / 1000));
    return { body: { games }, headers: { "Cache-Control": "public, max-age=" + remaining } };
  };
}

module.exports = { list: createHandler(), createHandler, statisticsGame };
