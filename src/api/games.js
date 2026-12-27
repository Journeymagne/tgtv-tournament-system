const { opsForGame } = require("../../public/game-data");
const { HttpError } = require("../http/io");
const usersRepo = require("../db/repositories/users");
const gamesRepo = require("../db/repositories/games");
const challengesRepo = require("../db/repositories/challenges");
const tournamentMatchesRepo = require("../db/repositories/tournament-matches");
const { calculateSubmittedResult, matchScoreFor } = require("../domain/scoring");
const { calculateElo, ELO_K } = require("../domain/elo");
const { gameView, gameResultRevision } = require("./views");
const { requirePositiveIntId } = require("./params");
const { teamGamePermissions } = require("../domain/team-game-permissions");
const { killTeamSearchKeys } = require("../domain/kill-teams");
const {
  attachTournamentGameDetails,
  sortGameViews
} = require("./tournament-game-details");

const { ACTIVE_STATUSES } = gamesRepo;

async function lockGame(client, id) {
  // A malformed path id (e.g. "abc") never matched the old server.js route
  // regexes (/^\/api\/games\/(\d+)\/.../), so it fell through to the
  // router's own 404 "Route not found" instead of reaching a query. Validate
  // before locking so a bad id can't reach `FOR UPDATE` as NaN (Postgres
  // 22P02 -> the router's 500) -- same pattern as src/api/users.js and
  // src/api/challenges.js. This is also the A1 fix: the lock is the very
  // first query the handler issues.
  const gameId = requirePositiveIntId(id, 404, "Route not found");
  const game = await gamesRepo.lockById(client, gameId);
  if (!game) throw new HttpError(404, "Game not found");
  return game;
}

async function findGame(client, id) {
  const gameId = requirePositiveIntId(id, 404, "Route not found");
  const game = await gamesRepo.findById(client, gameId);
  if (!game) throw new HttpError(404, "Game not found");
  return game;
}

async function guardExpectedResultRevision(client, candidate, body) {
  if (!Object.hasOwn(body || {}, 'expectedResultRevision')) return;
  const expected = body.expectedResultRevision;
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)) {
    throw new HttpError(400, 'Invalid expected game revision');
  }
  // All callers run inside the router transaction. Match the domain lock order:
  // tournament -> team match (when present) -> game. Never lock a game first and
  // then wait for its tournament: pairing undo acquires these in the other order.
  if (candidate.sourceType === 'tournament_match') {
    const match = await tournamentMatchesRepo.findById(client, candidate.sourceId);
    if (!match || match.gameId !== candidate.id) throw new HttpError(409, 'Tournament game link is invalid');
    if (!await require('../db/repositories/tournaments').lockById(client, match.tournamentId)) throw new HttpError(404, 'Tournament not found');
  } else if (candidate.sourceType === 'team_match_game') {
    const teamMatches = require('../db/repositories/team-matches');
    const match = await teamMatches.findById(client, candidate.sourceId);
    if (!match) throw new HttpError(409, 'Team tournament game link is invalid');
    if (!await require('../db/repositories/tournaments').lockById(client, match.tournamentId)) throw new HttpError(404, 'Tournament not found');
    if (!await teamMatches.findById(client, match.id, true)) throw new HttpError(409, 'Pairing changed. Open the current game again');
  }
  const current = await lockGame(client, candidate.id);
  if (gameResultRevision(current) !== expected) throw new HttpError(409, 'Game changed. Refresh and review its result before trying again');
}

async function tournamentRequest(client, game, context, action) {
  const match = await tournamentMatchesRepo.findById(client, game.sourceId);
  if (!match || match.gameId !== game.id) throw new HttpError(409, "Tournament game link is invalid");
  const tournaments = require("./tournaments");
  // The caller answers with the game; the tournament view would be built and dropped.
  await tournaments[action]({
    ...context,
    params: { ...context.params, id: match.tournamentId, matchId: match.id },
    omitView: true
  });
  return viewOf(client, await gamesRepo.findById(client, game.id));
}

async function teamTournamentRequest(client, game, context, action) {
  return require("./team-tournaments").handleGameRequest(context, action);
}

function requireParticipant(game, user, message) {
  if (!game.playerIds.includes(user.id)) throw new HttpError(403, message);
}

async function lockPlayers(client, game) {
  const players = await usersRepo.lockByIds(client, game.playerIds);
  const playerA = players.find((player) => player.id === game.playerIds[0]);
  const playerB = players.find((player) => player.id === game.playerIds[1]);
  if (!playerA || !playerB) {
    throw new HttpError(409, "One of the players has been deleted");
  }
  return { playerA, playerB, players };
}

async function viewOf(client, game, options) {
  let detailed = game;
  if (["tournament_match", "team_match_game"].includes(game.sourceType)) {
    [detailed] = await attachTournamentGameDetails(client, [game], options);
  }
  const people = Array.isArray(detailed.players) && detailed.players.length
    ? []
    : await usersRepo.findByIds(client, detailed.playerIds);
  return gameView(detailed, people, options?.viewerId);
}

// Apply a new game to explicit starting ratings. Confirmations and corrections
// use chronological replay so they retain their original submission dates.
async function applyElo(client, game, playerA, playerB, result, confirmedBy, options = {}) {
  const { newSubmission = false, submittedBy = game.submittedBy } = options;
  const venue = usersRepo.normalizeVenueMode(game.venueMode);
  const ratingA = usersRepo.ratingForVenue(playerA, venue);
  const ratingB = usersRepo.ratingForVenue(playerB, venue);
  const combinedRatingA = usersRepo.ratingForVenue(playerA, "combined");
  const combinedRatingB = usersRepo.ratingForVenue(playerB, "combined");

  const matchScoreA = matchScoreFor(result, playerA.id, playerB.id);
  const { deltaA, deltaB } = calculateElo(ratingA, ratingB, matchScoreA);
  const { deltaA: combinedDeltaA, deltaB: combinedDeltaB } = calculateElo(
    combinedRatingA,
    combinedRatingB,
    matchScoreA
  );

  const updatedA = await usersRepo.addRating(client, playerA.id, deltaA, venue);
  const updatedB = await usersRepo.addRating(client, playerB.id, deltaB, venue);
  await usersRepo.addRating(client, playerA.id, combinedDeltaA, "combined");
  await usersRepo.addRating(client, playerB.id, combinedDeltaB, "combined");

  const elo = {
    k: ELO_K,
    [playerA.id]: { before: ratingA, after: usersRepo.ratingForVenue(updatedA, venue), delta: deltaA },
    [playerB.id]: { before: ratingB, after: usersRepo.ratingForVenue(updatedB, venue), delta: deltaB },
    combined: {
      k: ELO_K,
      [playerA.id]: {
        before: combinedRatingA,
        after: combinedRatingA + combinedDeltaA,
        delta: combinedDeltaA
      },
      [playerB.id]: {
        before: combinedRatingB,
        after: combinedRatingB + combinedDeltaB,
        delta: combinedDeltaB
      }
    }
  };

  return gamesRepo.saveFinalResult(client, game.id, {
    result: { ...result, confirmedBy, confirmedAt: confirmedBy ? new Date().toISOString() : null },
    elo,
    submittedBy,
    newSubmission
  });
}

async function reverseElo(client, game) {
  if (!game.elo) return;
  for (const playerId of game.playerIds) {
    const delta = Number(game.elo?.[playerId]?.delta || 0);
    if (delta) await usersRepo.addRating(client, playerId, -delta, game.venueMode);
    const combinedDelta = Number(game.elo?.combined?.[playerId]?.delta || 0);
    if (combinedDelta) await usersRepo.addRating(client, playerId, -combinedDelta, "combined");
  }
}

async function finalizeResult(client, game, confirmedBy) {
  if (game.status !== "pending_confirmation" || !game.pendingResult?.result) {
    throw new HttpError(409, "There is no submitted result to confirm");
  }
  const { playerA, playerB } = await lockPlayers(client, game);
  const pending = game.pendingResult.result;
  const normalized = calculateSubmittedResult(
    await require("./pre-match").resultBody(client, game, pending),
    playerA.id,
    playerB.id,
    opsForGame(game)
  );
  if (game.sourceType === "challenge" && game.ratingPolicy === "unranked") {
    return gamesRepo.saveFinalResult(client, game.id, {
      result: { ...normalized, confirmedBy, confirmedAt: new Date().toISOString() }, elo: null
    });
  }
  const finalized = await applyElo(client, game, playerA, playerB, normalized, confirmedBy);
  // A confirmed result keeps the moment it was submitted. Games completed since
  // then were rated without it, so they are rated again from that moment on.
  await require("./rating-replay").recalculateRatingsAfter(client, [finalized]);
  return gamesRepo.findById(client, finalized.id);
}

async function cancelGame(client, game) {
  const cancelled = await gamesRepo.cancel(client, game.id);
  if (game.challengeId) {
    const challenge = await challengesRepo.findById(client, game.challengeId);
    if (challenge && challenge.status === "accepted") {
      await challengesRepo.setStatus(client, challenge.id, "cancelled");
    }
  }
  return cancelled;
}

async function listCompleted({ client, query = new URLSearchParams() }) {
  const venue = ["tts", "irl"].includes(query.get("venue")) ? query.get("venue") : null;
  if (query.has("page")) {
    const page = requirePositiveIntId(query.get("page"), 400, "Invalid page");
    const playerId = query.get("playerId")
      ? requirePositiveIntId(query.get("playerId"), 400, "Invalid player") : null;
    if (!Number.isSafeInteger(page)) throw new HttpError(400, "Invalid page");
    if (playerId > 2147483647) throw new HttpError(400, "Invalid player");
    const playerQuery = String(query.get("playerQuery") || "").trim().slice(0, 256);
    const rating = query.get("rating") || "";
    if (!["", "ranked", "unranked"].includes(rating)) throw new HttpError(400, "Invalid rating filter");
    const factionKeys = query.get("team") ? killTeamSearchKeys(query.get("team")) : [];
    const result = await gamesRepo.listCompletedPage(client, { page, venue, playerId, playerQuery, factionKeys, rating,
      sort: query.get('sort'), direction: query.get('direction') });
    const completed = await attachTournamentGameDetails(client, result.games);
    const people = await usersRepo.findByIds(client, [...new Set(completed.flatMap((game) => game.playerIds))]);
    const players = await gamesRepo.completedPlayerSuggestions(client, { venue, playerQuery, rating });
    return { ...result, games: completed.map((game) => gameView(game, people)), players };
  }
  // The statistics screen still needs the complete result set.
  const completed = await attachTournamentGameDetails(client, await gamesRepo.listCompleted(client, venue));
  const peopleIds = new Set();
  for (const game of completed) {
    for (const id of game.playerIds) peopleIds.add(id);
  }
  const people = await usersRepo.findByIds(client, [...peopleIds]);
  return {
    games: sortGameViews(completed.map((game) => gameView(game, people)))
  };
}

async function canEditTournamentResult(client, tournament, game) {
  if (game.result?.historicalKey) return false;
  if (!["open", "pending_confirmation", "completed"].includes(game.status)) return false;
  if (game.sourceType === "tournament_match") {
    if (tournament.status !== "in_progress") return false;
    const match = await tournamentMatchesRepo.findById(client, game.sourceId);
    if (!match || match.gameId !== game.id || !["active", "pending_confirmation", "completed"].includes(match.status)) return false;
    try {
      await require("./tournaments").assertCompletedMatchEditable(client, tournament, match);
      return true;
    } catch (error) {
      if (error.status === 409) return false;
      throw error;
    }
  }
  const match = await require("../db/repositories/team-matches").findById(client, game.sourceId);
  if (tournament.status !== "in_progress") return false;
  if (!match || match.resolution || !["in_progress", "completed"].includes(match.phase)) return false;
  const removed = await client.query(
    "SELECT id FROM tournament_team_rosters WHERE id = ANY($1::int[]) AND status = 'withdrawn'",
    [[match.rosterAId, match.rosterBId]]
  );
  if (removed.rowCount) return false;
  try {
    await require("./team-tournaments").assertTeamGameEditable(client, tournament, match);
    return true;
  } catch (error) {
    if (error.status === 409) return false;
    throw error;
  }
}

async function getOne({ client, user, params, compactTournament = false }) {
  const game = await findGame(client, params.id);
  const view = await viewOf(client, game, { compactTournament, viewerId: user?.id });
  let publicTournament = false;
  if (["tournament_match", "team_match_game"].includes(game.sourceType)) {
    const tournaments = require("../db/repositories/tournaments");
    const tournament = view.tournament?.id ? await tournaments.findById(client, view.tournament.id, { compactTournament }) : null;
    publicTournament = Boolean(tournament && tournaments.PUBLISHED_STATUSES.includes(tournament.status));
    const manager = tournament && require("../domain/access").canManageTournament(user, tournament);
    if (!publicTournament && !manager) throw new HttpError(404, "Game not found");
    if (manager) view.canEditResult = await canEditTournamentResult(client, tournament, game);
  }
  if (game.sourceType === "team_match_game") {
    const permissions = teamGamePermissions(view, view.teamMatch?.rosterA, view.teamMatch?.rosterB, user);
    if (publicTournament) permissions.canView = true;
    if (!permissions.canView) throw new HttpError(403, "You cannot view this game");
    return { game: { ...view, resultPermissions: permissions } };
  }
  const isParticipant = Boolean(user && game.playerIds.includes(user.id));
  if (!publicTournament && game.status !== "completed" && !require("../domain/access").canManageTournament(user, view.tournament) && !isParticipant) {
    throw new HttpError(403, "You cannot view this game");
  }
  return { game: view };
}

async function getByTournamentMatch({ client, user, params }) {
  const matchId = requirePositiveIntId(params.matchId, 404, "Route not found");
  const match = await tournamentMatchesRepo.findById(client, matchId);
  if (!match?.gameId) throw new HttpError(404, "Game not found");
  return getOne({ client, user, params: { id: match.gameId } });
}

async function submitResult({ client, user, params, body }) {
  const candidate = await findGame(client, params.id);
  await guardExpectedResultRevision(client, candidate, body);
  if (candidate.sourceType === "tournament_match") {
    return { game: await tournamentRequest(client, candidate, { client, user, params, body }, "submitResult") };
  }
  if (candidate.sourceType === "team_match_game") {
    return { game: await teamTournamentRequest(client, candidate, { client, user, params, body }, "submit") };
  }
  const game = await lockGame(client, params.id);
  requireParticipant(game, user, "Only a game participant can submit the result");

  if (game.status === "completed") {
    throw new HttpError(409, "This game result has already been saved");
  }
  if (game.status === "cancelled") {
    throw new HttpError(409, "This game has been cancelled");
  }
  if (game.status === "pending_confirmation" && game.pendingResult?.submittedBy !== user.id) {
    throw new HttpError(409, "This result is waiting for your confirmation");
  }

  const { playerA, playerB } = await lockPlayers(client, game);
  body = await require("./pre-match").resultBody(client, game, body);
  const result = calculateSubmittedResult(body, playerA.id, playerB.id, opsForGame(game));
  const submittedAt = new Date().toISOString();

  const updated = await gamesRepo.savePendingResult(client, game.id, {
    submittedBy: user.id,
    pendingResult: { submittedBy: user.id, submittedAt, result }
  });

  return { game: await viewOf(client, updated) };
}

// A proposed change stays separate from both the published score and the
// initial confirmation flow. Only the opponent can replace or retire a game.
async function changeChallengeResult({ client, user, params, body = {} }) {
  const game = await lockGame(client, params.id);
  if (game.sourceType !== "challenge" || game.status !== "completed" || !game.result || game.result.historicalKey) {
    throw new HttpError(409, "Only a completed challenge can be corrected or annulled");
  }
  requireParticipant(game, user, "Only the players can change this result");
  if (!Object.hasOwn(body, "expectedResultRevision")) {
    throw new HttpError(400, "Refresh the game and review its result before trying again");
  }
  if (gameResultRevision(game) !== body.expectedResultRevision) {
    throw new HttpError(409, "Game changed. Refresh and review its result before trying again");
  }
  const { action } = body;
  const pending = game.resultChange;
  let updated;
  if (action === "correct" || action === "annul") {
    if (pending) throw new HttpError(409, "A change is already waiting for confirmation");
    const { playerA, playerB } = await lockPlayers(client, game);
    const change = { action, requestedBy: user.id, requestedAt: new Date().toISOString() };
    if (action === "correct") {
      change.result = calculateSubmittedResult(body, playerA.id, playerB.id, opsForGame(game));
    }
    updated = await gamesRepo.setResultChange(client, game.id, change);
  } else {
    if (!["approve", "reject", "withdraw"].includes(action)) throw new HttpError(400, "Invalid result change action");
    if (!pending) throw new HttpError(409, "There is no result change to review");
    if (action === "withdraw" ? pending.requestedBy !== user.id : pending.requestedBy === user.id) {
      throw new HttpError(403, "Only the requester can withdraw and only the opponent can review this change");
    }
    if (action !== "approve") {
      updated = await gamesRepo.setResultChange(client, game.id, null);
    } else {
      await lockPlayers(client, game);
      // Rebuild from the original position, including all later opponents.
      // The season replay starts from earlier snapshots on all three tracks.
      updated = pending.action === "annul"
        ? await cancelGame(client, game)
        : await gamesRepo.saveFinalResult(client, game.id, {
          result: { ...pending.result, confirmedBy: user.id, confirmedAt: new Date().toISOString() },
          submittedBy: pending.requestedBy, elo: game.elo
        });
      if (game.ratingPolicy !== "unranked") {
        await require("./rating-replay").recalculateRatingsAfter(client, [game, updated]);
        updated = await gamesRepo.findById(client, game.id);
      }
    }
  }
  return { game: await viewOf(client, updated, { viewerId: user.id }) };
}

async function exitGame({ client, user, params }) {
  const game = await lockGame(client, params.id);
  if (["tournament_match", "team_match_game"].includes(game.sourceType)) {
    throw new HttpError(409, "Tournament games cannot be exited independently from their tournament");
  }
  requireParticipant(game, user, "Only a game participant can exit this game");

  if (!ACTIVE_STATUSES.includes(game.status)) {
    throw new HttpError(409, "Only open or pending games can be exited");
  }
  if (game.status === "pending_confirmation" && game.pendingResult?.submittedBy !== user.id) {
    throw new HttpError(403, "Only the player waiting for confirmation can delete this pending game");
  }

  const cancelled = await cancelGame(client, game);
  return { game: await viewOf(client, cancelled) };
}

async function respondToResult({ client, user, params, body = {} }) {
  const candidate = await findGame(client, params.id);
  await guardExpectedResultRevision(client, candidate, body);
  if (candidate.sourceType === "tournament_match") {
    const action = params.action === "reject-result" ? "rejectResult" : "confirmResult";
    return { game: await tournamentRequest(client, candidate, { client, user, params }, action) };
  }
  if (candidate.sourceType === "team_match_game") {
    const action = params.action === "reject-result" ? "reject" : "confirm";
    return { game: await teamTournamentRequest(client, candidate, { client, user, params }, action) };
  }
  const game = await lockGame(client, params.id);
  requireParticipant(game, user, "Only a game participant can confirm the result");

  if (game.status !== "pending_confirmation" || !game.pendingResult?.result) {
    throw new HttpError(409, "There is no submitted result to confirm");
  }
  if (game.pendingResult.submittedBy === user.id) {
    throw new HttpError(403, "The other player must confirm this result");
  }

  if (params.action === "reject-result") {
    const cleared = await gamesRepo.clearResult(client, game.id);
    return { game: await viewOf(client, cleared) };
  }

  const finalized = await finalizeResult(client, game, user.id);
  return { game: await viewOf(client, finalized) };
}

function withReviewedGame(handler) {
  return Object.assign(async ctx => {
    if (!Object.hasOwn(ctx.body || {}, "expectedResultRevision")) {
      throw new HttpError(400, "Refresh the game and review its result before trying again");
    }
    await guardExpectedResultRevision(ctx.client, await findGame(ctx.client, ctx.params.id), ctx.body);
    return handler(ctx);
  }, { ratingMutation: true });
}

module.exports = {
  withReviewedGame,
  listCompleted,
  getOne,
  getByTournamentMatch,
  submitResult,
  changeChallengeResult,
  exitGame,
  respondToResult,
  finalizeResult,
  cancelGame,
  reverseElo,
  applyElo,
  findGame,
  viewOf,
  tournamentRequest,
  teamTournamentRequest,
  lockGame,
  lockPlayers
};

for (const name of ["submitResult", "respondToResult", "changeChallengeResult", "exitGame"]) {
  module.exports[name] = require("../db/rating-write-lock").withRatingWriteLock(module.exports[name]);
}

// Site and native clients confirm or reject the exact result they reviewed. The Mini
// App and bot call respondToResult after checking their own revision.
module.exports.respondToResultRoute = Object.assign(ctx => {
  if (!Object.hasOwn(ctx.body || {}, "expectedResultRevision")) {
    throw new HttpError(400, "Refresh the game and review its result before trying again");
  }
  return module.exports.respondToResult(ctx);
}, { ratingMutation: true });
