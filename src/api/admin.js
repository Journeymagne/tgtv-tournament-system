const { opsForGame } = require("../../public/game-data");
const { HttpError, ValidationError } = require("../http/io");
const usersRepo = require("../db/repositories/users");
const access = require("../db/repositories/access");
const gamesRepo = require("../db/repositories/games");
const games = require("./games");
const { publicUser, publicUserSummary, gameView, challengeProgressView } = require("./views");
const { requireInteger } = require("../domain/validation");
const { calculateSubmittedResult } = require("../domain/scoring");
const { hashPassword, generateTemporaryPassword } = require("../domain/passwords");
const { requirePositiveIntId } = require("./params");
const { recalculateCompletedGameRatings, recalculateRatingsAfter } = require("./rating-replay");
const { attachTournamentGameDetails } = require("./tournament-game-details");
const { requireKillTeam, CLASSIFIED_TRACK, ALL_KILL_TEAM_TRACK, WILDCARDS } =
  require("../domain/kill-teams");

// D1 fix: server.js:1850 never checked game.status; "cancelled" is deliberately
// excluded so a cancelled game can no longer be "completed" for Elo.
const EDITABLE_GAME_STATUSES = ["open", "pending_confirmation", "completed"];

async function peopleForGames(client, list) {
  const ids = new Set();
  for (const game of list) {
    for (const id of game.playerIds) ids.add(id);
  }
  return usersRepo.findByIds(client, [...ids]);
}

async function requireTarget(client, id) {
  // A non-numeric id never matched server.js's /(\d+)/ regex -> "Route not found".
  const userId = requirePositiveIntId(id, 404, "Route not found");
  const target = await usersRepo.findById(client, userId);
  if (!target) throw new HttpError(404, "User not found");
  return target;
}

async function listActiveGames({ client }) {
  const active = await attachTournamentGameDetails(client, await gamesRepo.listActive(client));
  const people = await peopleForGames(client, active);
  return { games: active.map((game) => gameView(game, people)) };
}

async function confirmGameResult({ client, user, params }) {
  const game = await games.lockGame(client, params.id);
  if (game.sourceType === "team_match_game") {
    return { game: await require("./team-tournaments").handleGameRequest({ client, user, params }, "confirm") };
  }
  if (game.sourceType === "tournament_match") {
    throw new HttpError(409, "Use the tournament game result editor to confirm this result");
  }
  const finalized = await games.finalizeResult(client, game, user.id);
  const people = await usersRepo.findByIds(client, finalized.playerIds);
  return { game: gameView(finalized, people) };
}

async function deleteGame({ client, params }) {
  const game = await games.lockGame(client, params.id);
  if (["tournament_match", "team_match_game"].includes(game.sourceType)) {
    throw new HttpError(409, "Tournament games cannot be deleted independently from their tournament");
  }
  if (!["open", "pending_confirmation"].includes(game.status)) {
    throw new HttpError(409, "Only active or pending games can be deleted here");
  }
  const cancelled = await games.cancelGame(client, game);
  const people = await usersRepo.findByIds(client, cancelled.playerIds);
  return { game: gameView(cancelled, people) };
}

async function saveGameResult({ client, user, params, body }) {
  const candidate = await games.findGame(client, params.id);
  if (candidate.sourceType === "tournament_match") {
    const tournaments = require("./tournaments");
    const match = await require("../db/repositories/tournament-matches").findById(client, candidate.sourceId);
    if (!match || match.gameId !== candidate.id) throw new HttpError(409, "Tournament game link is invalid");
    await tournaments.saveMatchResultAdmin({
      client,
      user,
      params: { ...params, id: match.tournamentId, matchId: match.id },
      body
    });
    return { game: await games.viewOf(client, await gamesRepo.findById(client, candidate.id)) };
  }
  if (candidate.sourceType === "team_match_game") {
    return {
      game: await require("./team-tournaments").handleGameRequest(
        { client, user, params, body },
        "admin-save"
      )
    };
  }
  const game = await games.lockGame(client, params.id);
  if (!EDITABLE_GAME_STATUSES.includes(game.status)) {
    throw new HttpError(409, "Only active, pending, or completed games can be edited");
  }

  const { playerA, playerB } = await games.lockPlayers(client, game);
  body = await require("./pre-match").resultBody(client, game, body);
  const result = calculateSubmittedResult(body, playerA.id, playerB.id, opsForGame(game));

  // Откатываем прежнее Elo и перечитываем рейтинги, чтобы посчитать дельту заново.
  await games.reverseElo(client, game);
  const refreshed = await usersRepo.findByIds(client, [playerA.id, playerB.id]);
  const beforeA = refreshed.find((person) => person.id === playerA.id);
  const beforeB = refreshed.find((person) => person.id === playerB.id);

  // Admin override is a new submission, not a confirmation, so bump submitted_at
  // and record the admin as the submitter.
  const updated = await games.applyElo(client, game, beforeA, beforeB, result, user.id, {
    newSubmission: true,
    submittedBy: user.id
  });
  // The corrected game moves to now; the games after its old place are rated again.
  await recalculateRatingsAfter(client, [game, updated]);

  const replayed = await gamesRepo.findById(client, updated.id);
  const people = await usersRepo.findByIds(client, replayed.playerIds);
  return { game: gameView(replayed, people) };
}

async function listUsers({ client, query }) {
  const rows = await usersRepo.listWithGameCounts(client, query);
  const owner = await access.ownerId(client);
  const { rows: roles } = await client.query("SELECT id,can_create_tournaments,suspended_until,suspension_reason FROM users WHERE id=ANY($1::int[])", [rows.map(row => row.id)]);
  const byId = new Map(roles.map(row => [row.id,row]));
  return {
    pagination: rows.pagination,
    users: rows.map((row) => ({ ...publicUserSummary(row), gamesPlayed: row.gamesPlayed,
      isSuperAdmin: row.id === owner, isAdmin: Boolean(row.isAdmin || row.id === owner),
      isFAQModerator: Boolean(row.isFAQModerator), hasOwnedTournaments: Boolean(row.hasOwnedTournaments),
      hasOwnedOrganizations: Boolean(row.hasOwnedOrganizations), hasJudgeAssignments: Boolean(row.hasJudgeAssignments), canCreateTournaments: byId.get(row.id)?.can_create_tournaments || false,
      suspendedUntil: byId.get(row.id)?.suspended_until || null,
      suspensionReason: byId.get(row.id)?.suspension_reason || "" }))
  };
}

async function recalculateGameRating({ client, user, params }) {
  if (!user?.isAdmin) throw new HttpError(403, "Administrator rights required");
  const game = await games.findGame(client, params.id);
  // Replay locks users and games in its usual order and validates the target
  // under those locks. Do not lock a single game first and invert that order.
  await recalculateCompletedGameRatings(client, { requiredGameId: game.id });
  const updated = await games.viewOf(client, await gamesRepo.findById(client, game.id));
  if (updated.tournament?.id) {
    await require("../db/repositories/tournament-audit-events").insert(client, {
      tournamentId: updated.tournament.id, actorUserId: user.id,
      eventType: "game_rating_recalculated", entityType: "game", entityId: game.id,
      before: { elo: game.elo }, after: { elo: updated.elo },
      metadata: { scope: "individual_rating_history" }
    });
  }
  return { game: updated };
}

async function updateUser({ client, user, params, body }) {
  const target = await requireTarget(client, params.id);
  await access.assertTarget(client, user, target, { ownerOnly: true });

  // D2 fix: server.js:1958 wrote isAdmin before rejecting self-demotion, dropping
  // a bundled rating change. Validate the whole patch before writing anything.
  let ratingTts = null;
  const requestedTtsRating = body.ratingTts ?? body.rating;
  if (requestedTtsRating !== undefined) {
    ratingTts = requireInteger(requestedTtsRating, {
      min: 0,
      max: 5000,
      message: "TTS rating must be an integer between 0 and 5000"
    });
  }
  let ratingIrl = null;
  if (body.ratingIrl !== undefined) {
    ratingIrl = requireInteger(body.ratingIrl, {
      min: 0,
      max: 5000,
      message: "IRL rating must be an integer between 0 and 5000"
    });
  }
  let ratingCombined = null;
  if (body.ratingCombined !== undefined) {
    ratingCombined = requireInteger(body.ratingCombined, {
      min: 0,
      max: 5000,
      message: "Combined rating must be an integer between 0 and 5000"
    });
  }

  let isAdmin = null;
  if (body.isAdmin !== undefined) {
    if (typeof body.isAdmin !== "boolean") throw new ValidationError("Invalid administrator value");
    isAdmin = body.isAdmin;
    if (target.id === user.id && !isAdmin) {
      throw new ValidationError("You cannot remove administrator rights from yourself");
    }
  }

  let updated = target;
  if (ratingTts !== null) updated = await usersRepo.setRating(client, target.id, ratingTts, "tts");
  if (ratingIrl !== null) updated = await usersRepo.setRating(client, target.id, ratingIrl, "irl");
  if (ratingCombined !== null) updated = await usersRepo.setRating(client, target.id, ratingCombined, "combined");
  if (isAdmin !== null) updated = await usersRepo.setAdmin(client, target.id, isAdmin);

  await access.audit(client,user,"user_updated","user",target.id,
    { ratings: target.ratings, isAdmin: target.isAdmin },
    { ratings: updated.ratings, isAdmin: updated.isAdmin },body.reason);

  return { user: publicUser(updated) };
}

async function deleteUser({ client, user, params }) {
  const target = await requireTarget(client, params.id);
  const owner = await access.assertTarget(client, user, target, { ownerOnly: true });
  if (target.id === owner) throw new ValidationError("The platform owner cannot be deleted");
  if (target.id === user.id) throw new ValidationError("You cannot delete yourself");
  await access.audit(client,user,"user_deleted","user",target.id,{ name:target.name },null);
  try {
    await usersRepo.remove(client, target.id);
  } catch (error) {
    if (error.code === '23503' && error.constraint === 'tournament_providers_owner_user_id_fkey') {
      throw new HttpError(409, 'Transfer leadership of each organization to another active organizer before deleting this account');
    }
    throw error;
  }
  return { ok: true };
}

async function resetPassword({ client, user, params, req }) {
  const found = await requireTarget(client, params.id);
  const target = (await usersRepo.lockByIds(client, [found.id]))[0];
  if (!target) throw new HttpError(404, 'User not found');
  await access.assertTarget(client, user, target);
  if (target.id === user.id) {
    throw new ValidationError("You cannot reset your own password here");
  }

  const mail = require("../email/service");
  const email = await mail.account(client, target.id);
  if (require("../email/config").configuration().enabled && email?.email) {
    await mail.issue(client, target, email.email, "reset", email.locale, req);
    await access.audit(client,user,"password_reset_requested","user",target.id,null,{ delivery:"email" });
    return { user: publicUser(target), delivery: "email" };
  }
  const password = generateTemporaryPassword();
  const updated = await usersRepo.setPasswordHash(client, target.id, await hashPassword(password));
  await mail.passwordChanged(client, updated, null, req);
  await access.audit(client,user,"password_reset","user",target.id,null,{ sessionsRevoked:true });

  return { user: publicUser(updated), password };
}

async function challengeCredit({ client, user, params, body }) {
  const targetId = requirePositiveIntId(params.id, 404, "Route not found");
  const [target] = await usersRepo.lockByIds(client, [targetId]);
  if (!target) throw new HttpError(404, "User not found");
  const team = requireKillTeam(body.team);
  const trackKey = body.track === "allKillTeam" ? "allKillTeam" : "classified";
  const trackTeams = trackKey === "allKillTeam" ? ALL_KILL_TEAM_TRACK : CLASSIFIED_TRACK;

  if (!trackTeams.includes(team) && !WILDCARDS.includes(team)) {
    throw new ValidationError("Unknown Kill Team for this challenge");
  }

  async function progressFor(person) {
    const completed = await gamesRepo.listCompletedForUser(client, person.id);
    return challengeProgressView(completed, person);
  }

  if (body.action === "remove") {
    const updated = await usersRepo.appendChallengeCredit(client, target.id, {
      team,
      action: "deduct",
      deductedBy: user.id,
      deductedAt: new Date().toISOString()
    });
    return { progress: await progressFor(updated) };
  }

  const current = await progressFor(target);
  const track = current.tracks[trackKey];
  const alreadyDone =
    track.teams.find((item) => item.team === team)?.status === "completed" ||
    track.wildcards.find((item) => item.team === team)?.status === "completed";

  if (alreadyDone) return { progress: current };

  if (!WILDCARDS.includes(team) && team !== track.nextTeam) {
    throw new ValidationError(`Complete the previous Kill Teams first. Next: ${track.nextTeam}`);
  }

  const updated = await usersRepo.appendChallengeCredit(client, target.id, {
    team,
    action: "credit",
    creditedBy: user.id,
    creditedAt: new Date().toISOString()
  });
  return { progress: await progressFor(updated) };
}

module.exports = {
  listActiveGames,
  confirmGameResult,
  deleteGame,
  saveGameResult,
  recalculateGameRating,
  listUsers,
  updateUser,
  deleteUser,
  resetPassword,
  challengeCredit
};

for (const name of ["confirmGameResult", "saveGameResult", "deleteGame", "recalculateGameRating", "updateUser", "deleteUser"]) {
  module.exports[name] = require("../db/rating-write-lock").withRatingWriteLock(module.exports[name]);
}
