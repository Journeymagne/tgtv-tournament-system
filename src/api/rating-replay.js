const usersRepo = require("../db/repositories/users");
const gamesRepo = require("../db/repositories/games");
const tournamentMatchesRepo = require("../db/repositories/tournament-matches");
const { calculateParticipantElo, frozenRatingParticipant } = require("../domain/elo");
const { HttpError } = require("../http/io");
const { isDeepStrictEqual } = require("node:util");

function eloDeltaFor(game, userId, mode) {
  const track = mode === "combined" ? game.elo?.combined : game.elo;
  return Number(track?.[userId]?.delta || 0);
}

function inferBaseRatings(
  users,
  games,
  { splitFromLegacyRating = false, includeCombined = true, resetCombined = false } = {}
) {
  const ratings = {
    tts: new Map(),
    irl: new Map()
  };
  if (includeCombined) ratings.combined = new Map();
  for (const user of users) {
    if (splitFromLegacyRating) {
      ratings.tts.set(user.id, Number(user.rating || 0));
      ratings.irl.set(user.id, Number(user.rating || 0));
    } else {
      ratings.tts.set(user.id, usersRepo.ratingForVenue(user, "tts"));
      ratings.irl.set(user.id, usersRepo.ratingForVenue(user, "irl"));
    }
    if (includeCombined) {
      ratings.combined.set(
        user.id,
        resetCombined ? 1000 : usersRepo.ratingForVenue(user, "combined")
      );
    }
  }
  for (const game of games) {
    const venue = splitFromLegacyRating ? null : usersRepo.normalizeVenueMode(game.venueMode);
    for (const userId of game.playerIds || []) {
      const delta = eloDeltaFor(game, userId, venue);
      const tracks = venue ? [ratings[venue]] : [ratings.tts, ratings.irl];
      for (const track of tracks) {
        if (!track.has(userId)) continue;
        track.set(userId, track.get(userId) - delta);
      }
      if (includeCombined && !resetCombined && ratings.combined.has(userId)) {
        ratings.combined.set(
          userId,
          ratings.combined.get(userId) - eloDeltaFor(game, userId, "combined")
        );
      }
    }
  }
  return ratings;
}

function isRankedGame(game, tournamentPolicies) {
  if (game.sourceType === "challenge") return true;
  if (game.sourceType === "tournament_match") {
    return game.tournament?.ratingPolicy === "ranked" || tournamentPolicies.get(game.id) === "ranked";
  }
  if (tournamentPolicies.has(game.id)) return tournamentPolicies.get(game.id) === "ranked";
  return Boolean(game.elo);
}

function replayGame(game, ratings, recordedElo) {
  const participants = (game.ratingParticipants?.length
    ? game.ratingParticipants
    // Without participant rows, an ID missing from the rating table is a deleted account.
    : (game.playerIds || []).map((id) => ({ userId: ratings.has(id) ? id : null, resultKey: id })))
    .map((participant) => frozenRatingParticipant(participant, recordedElo));
  const elo = calculateParticipantElo(participants, ratings, game.result);
  if (elo) for (const p of participants) {
    if (p.userId) ratings.set(p.userId, elo[p.resultKey].after);
  }
  return elo;
}

function ratingReplayOrder(a, b) {
  const timestamp = String(a.submittedAt || a.createdAt || "").localeCompare(
    String(b.submittedAt || b.createdAt || "")
  );
  if (timestamp) return timestamp;
  return a.id - b.id;
}

// Each new opponent enters the replay at their first affected game. Earlier
// deltas stay in their opening balance when inferBaseRatings reverses this subset.
function proxyWinHistory(orderedGames, policies) {
  const affected = new Set();
  return orderedGames.filter(game => {
    if (!isRankedGame(game, policies)) return false;
    const proxyWin = game.ratingParticipants.some(p => p.isProxy) &&
      game.ratingParticipants.some(p => p.userId && !p.isProxy && p.resultKey === game.result?.winnerId);
    if (!proxyWin && !(game.elo && game.playerIds.some(id => affected.has(id)))) return false;
    for (const id of game.playerIds) affected.add(id);
    return true;
  });
}

async function recalculateCompletedGameRatings(client, options = {}) {
  await require("../db/rating-write-lock").acquireRatingWriteLock(client);
  const includeCombined = options.includeCombined !== false;
  const users = await usersRepo.listForRatingReplay(client, { includeCombined });
  const games = await gamesRepo.listCompletedForRatingReplay(client);
  games.sort(ratingReplayOrder);
  const tournamentGameIds = games
    .filter((game) => game.sourceType === "tournament_match")
    .map((game) => game.id);
  const tournamentPolicies = await tournamentMatchesRepo.ratingPoliciesByGameIds(client, tournamentGameIds);
  const teamProxyGames = games.filter(game =>
    game.sourceType === "team_match_game" && game.ratingParticipants.some(p => p.isProxy));
  if (teamProxyGames.length) {
    // These historical games can have no saved Elo even when the event was ranked.
    const { rows } = await client.query(
      `SELECT g.id, t.rating_policy FROM games g
       JOIN tournament_team_matches m ON m.id = g.source_id
       JOIN tournaments t ON t.id = m.tournament_id WHERE g.id = ANY($1::int[])`,
      [teamProxyGames.map(game => game.id)]
    );
    for (const row of rows) tournamentPolicies.set(row.id, row.rating_policy);
  }
  if (options.requiredGameId) {
    const target = games.find((game) => game.id === options.requiredGameId);
    if (!target || !isRankedGame(target, tournamentPolicies)) {
      throw new HttpError(409, "Only completed ranked games can have their rating recalculated");
    }
  }
  const replayGames = options.proxyWinsOnly ? proxyWinHistory(games, tournamentPolicies) : games;
  const ratings = inferBaseRatings(users, replayGames, options);

  for (const game of replayGames) {
    const venue = usersRepo.normalizeVenueMode(game.venueMode);
    const ranked = isRankedGame(game, tournamentPolicies);
    const venueElo = ranked ? replayGame(game, ratings[venue], game.elo) : null;
    const combinedElo = includeCombined && ranked ? replayGame(game, ratings.combined, game.elo?.combined) : null;
    const elo = venueElo && includeCombined ? { ...venueElo, combined: combinedElo } : venueElo;
    // A replay reproduces the stored Elo of every game that precedes the changed
    // one, so rewriting all of them would cost one UPDATE per game in history.
    if (!isDeepStrictEqual(elo ?? null, game.elo ?? null)) await gamesRepo.updateElo(client, game.id, elo);
  }

  for (const user of users) {
    const next = {
      tts: ratings.tts.get(user.id),
      irl: ratings.irl.get(user.id),
      ...(includeCombined ? { combined: ratings.combined.get(user.id) } : {})
    };
    if (
      Number.isInteger(next.tts) &&
      Number.isInteger(next.irl) &&
      (!includeCombined || Number.isInteger(next.combined)) &&
      (
        next.tts !== usersRepo.ratingForVenue(user, "tts") ||
        next.irl !== usersRepo.ratingForVenue(user, "irl") ||
        (includeCombined && next.combined !== usersRepo.ratingForVenue(user, "combined"))
      )
    ) {
      await usersRepo.setRatings(client, user.id, next);
    }
  }

  await tournamentMatchesRepo.syncEloFromLinkedGames(client);
}

module.exports = { recalculateCompletedGameRatings };
