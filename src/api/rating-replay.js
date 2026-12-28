const usersRepo = require("../db/repositories/users");
const gamesRepo = require("../db/repositories/games");
const tournamentMatchesRepo = require("../db/repositories/tournament-matches");
const { calculateParticipantElo, frozenRatingParticipant } = require("../domain/elo");
const { HttpError } = require("../http/io");
const { logInfo } = require("../http/logger");
const { currentRatingSeason, ratingSeasons, isPreviousEdition, isTechnicalDraw } = require("../../public/game-data");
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
  if (game.sourceType === "challenge") return game.ratingPolicy !== "unranked";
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

const EARLIEST_MOMENT = new Date(0).toISOString();

// The moment the replay has to start from after these games changed: the
// earliest place any of them holds, or held, among completed games. Pass every
// state that matters: the game before the change and the game after it.
// Null when none of them is completed, which means no rated game changed.
// A completed game that does not say when it was played counts as the earliest.
function ratingReplayStart(games) {
  let earliest = null;
  for (const game of games || []) {
    if (game?.status !== "completed") continue;
    const at = replayMoment(game.submittedAt || game.createdAt) || EARLIEST_MOMENT;
    if (!earliest || at < earliest) earliest = at;
  }
  return earliest;
}

// Replays ratings after a change to these games: each game as it was before the
// change and as it is after it. Call it once per transaction, after the stored
// Elo of every overwritten or removed game has been taken back from its players.
async function recalculateRatingsAfter(client, games) {
  const from = ratingReplayStart(games);
  if (!from) return { mode: "none", games: 0, users: 0 };
  const affectedIds = games.every(game => !game || Array.isArray(game.playerIds))
    ? [...new Set(games.flatMap(game => game?.playerIds || []))] : null;
  return recalculateCompletedGameRatings(client, { from, affectedIds });
}

// The replay orders games by this millisecond text, then by id.
function replayMoment(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const REPAIR_OPTIONS = ["splitFromLegacyRating", "resetCombined", "proxyWinsOnly", "requiredGameId"];

// Loads what a replay from `since` needs, or says why the whole history has to
// be replayed instead.
//
// A replay from a later game opens each player with "current rating minus the
// stored Elo of the games being replayed". That is the rating a replay of the
// whole history reaches at the same point only if the stored Elo of the earlier
// games is what that replay would compute. Every result handler keeps it so;
// a rating edited by hand does not, so the opening rating is checked against
// what the player's latest earlier game left, and a difference sends the replay
// back to the whole history, as before this function existed.
async function loadSuffix(client, since, includeCombined) {
  const ids = await gamesRepo.listRatingReplayUserIds(client, since);
  const users = await usersRepo.listForRatingReplay(client, { includeCombined, ids });
  const games = await gamesRepo.listCompletedForRatingReplay(client, { since });
  const loaded = new Set(users.map((user) => user.id));
  const known = new Set(ids);
  for (const game of games) {
    const players = game.ratingParticipants.length
      ? game.ratingParticipants.map((p) => p.userId).filter((id) => id != null)
      : game.playerIds || [];
    // An account that appeared between the unlocked read and the locks.
    if (players.some((id) => !known.has(id))) return { reason: "accounts" };
  }
  const opening = inferBaseRatings(users, games, { includeCombined });
  for (const { userId, track, after } of await gamesRepo.latestRatingsBefore(client, [...loaded], since)) {
    if (track === "combined" && !includeCombined) continue;
    if (opening[track].get(userId) !== after) return { reason: "history" };
  }
  return { users, games };
}

// Replays ratings and returns what it covered: { mode: "suffix" | "full",
// games, users, reason }. With `options.from` (see ratingReplayStart) only the
// games from that moment on are loaded, locked and replayed.
async function replayPreSeason(client, options = {}) {
  await require("../db/rating-write-lock").acquireRatingWriteLock(client);
  const includeCombined = options.includeCombined !== false;
  const since = options.includeCombined === false || REPAIR_OPTIONS.some((name) => options[name])
    ? null : replayMoment(options.from);
  const suffix = since ? await loadSuffix(client, since, includeCombined) : null;
  const partial = Boolean(suffix?.games);
  const reason = partial ? undefined : suffix?.reason;
  const users = partial ? suffix.users : await usersRepo.listForRatingReplay(client, { includeCombined });
  const games = partial ? suffix.games : await gamesRepo.listCompletedForRatingReplay(client);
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
  if (reason) logInfo("rating replay covered the whole history", { reason, from: since, games: replayGames.length });
  return { mode: partial ? "suffix" : "full", games: replayGames.length, users: users.length, ...(reason ? { reason } : {}) };
}

function outsideRating(game) {
  const at = game.submittedAt || game.result?.confirmedAt || game.createdAt;
  return isPreviousEdition(at) || isTechnicalDraw(game.result);
}

function isSeasonRankedGame(game, tournamentPolicies) {
  if (outsideRating(game)) return false;
  if (game.result?.isBye || (game.result?.technical && (game.result.winnerId == null || !game.result.scores)) || (game.result?.forfeit && !game.result?.technical)) return false;
  if (game.sourceType === "challenge") return game.ratingPolicy !== "unranked";
  if (!tournamentPolicies) return game.ratingPolicy === "ranked";
  if (game.sourceType === "tournament_match") {
    return game.tournament?.ratingPolicy === "ranked" || tournamentPolicies.get(game.id) === "ranked";
  }
  if (tournamentPolicies.has(game.id)) return tournamentPolicies.get(game.id) === "ranked";
  return Boolean(game.elo);
}

function seasonReplayOrder(a, b) {
  const timestamp = new Date(a.submittedAt || a.createdAt) - new Date(b.submittedAt || b.createdAt);
  if (timestamp) return timestamp;
  if (Boolean(a.adjustment) !== Boolean(b.adjustment)) return a.adjustment ? -1 : 1;
  const first = a.historyKey || "", second = b.historyKey || "";
  return first === second ? a.id - b.id : first < second ? -1 : 1;
}

async function listAdjustments(client, { userId, venueMode, startsAt, endsAt } = {}) {
  const { rows } = await client.query(`
    SELECT * FROM tournaments.rating_adjustments
    WHERE ($1::integer IS NULL OR user_id=$1) AND ($2::text IS NULL OR mode=$2)
      AND ($3::timestamptz IS NULL OR created_at >= $3)
      AND ($4::timestamptz IS NULL OR created_at < $4)`, [userId, venueMode, startsAt, endsAt]);
  return rows.map(row => ({ id: row.id, submittedAt: row.created_at, userId: row.user_id,
    venueMode: row.mode, after: row.rating, adjustment: true }));
}

// A new season always starts at 1000 on all three tracks. Only explicit
// administrator changes made within that season can alter the replay base.
function replaySeasons(users, games, adjustments = [], asOf, initial) {
  const periods = initial ? new Map([[currentRatingSeason(asOf).id, initial]]) : new Map();
  function ratingsAt(at) {
    const { id } = currentRatingSeason(at);
    if (!periods.has(id)) {
      const track = () => new Map(users.map(user => [user.id, 1000]));
      periods.set(id, { tts: track(), irl: track(), combined: track() });
    }
    return periods.get(id);
  }
  const changes = [];
  for (const game of [...games, ...adjustments].sort(seasonReplayOrder)) {
    const ratings = ratingsAt(game.submittedAt || game.createdAt);
    if (game.adjustment) {
      ratings[game.venueMode].set(game.userId, game.after);
      continue;
    }
    // Guest-only and deleted-only snapshots carry historical evidence but
    // have no account balances to change. Keep the original result intact.
    const hasAccount = game.ratingParticipants?.length
      ? game.ratingParticipants.some(p => p.userId != null)
      : game.playerIds?.some(id => ratings.combined.has(id));
    if (!hasAccount) {
      if (game.elo && outsideRating(game)) changes.push({ id: game.id, elo: null });
      continue;
    }
    const ranked = isSeasonRankedGame(game);
    const venue = usersRepo.normalizeVenueMode(game.venueMode);
    const track = ranked && replayGame(game, ratings[venue], game.elo);
    const elo = track ? { ...track, combined: replayGame(game, ratings.combined, game.elo?.combined) } : null;
    if (!isDeepStrictEqual(game.elo, elo)) changes.push({ id: game.id, elo });
  }
  return { changes, ratings: ratingsAt(asOf) };
}

async function listSeasonRatings(client, { seasonId, venueMode = "combined", userId } = {}) {
  const period = ratingSeasons.find(s => s.id === seasonId);
  if (seasonId && !period) throw new HttpError(400, "Unknown Elo season");
  if (!["irl", "tts", "combined"].includes(venueMode)) throw new HttpError(400, "Unknown Elo mode");
  const filters = { ...period, venueMode, userId };
  const games = await gamesRepo.listRatingEvents(client, filters);
  const adjustments = await listAdjustments(client, filters);
  const totals = new Map();
  for (const event of [...games, ...adjustments].sort(seasonReplayOrder)) {
    const id = currentRatingSeason(event.submittedAt).id;
    const key = id + "/" + event.userId;
    if (!totals.has(key)) totals.set(key, { userId: event.userId, seasonId: id, venueMode,
      opening: 1000, peak: 1000, end: 1000, games: 0, wins: 0, losses: 0, draws: 0 });
    const summary = totals.get(key);
    summary.peak = Math.max(summary.peak, event.before ?? 1000, event.after);
    summary.end = event.after;
    if (!event.adjustment) {
      summary.games++;
      summary[event.outcome]++;
    }
  }
  return [...totals.values()].filter(summary => summary.games > 0);
}

// The first game of a season must reset all account balances. After that
// committed game, only affected accounts need opening snapshots and replay.
// Explicit before/after game states supply deleted participants too.
async function loadCurrentSeasonSuffix(client, from, season, affectedIds) {
  if (!Array.isArray(affectedIds) || !season.startsAt || Date.parse(from) <= Date.parse(season.startsAt)) return null;
  const { rows: [prior] } = await client.query(`SELECT EXISTS(SELECT 1 FROM games
    WHERE status='completed' AND result IS NOT NULL AND elo IS NOT NULL AND elo <> 'null'::jsonb
      AND COALESCE(submitted_at,created_at) >= $1 AND COALESCE(submitted_at,created_at) < $2) AS present`,
    [season.startsAt, from]);
  if (!prior.present) return null;
  const adjustments = await listAdjustments(client, { startsAt: from });
  const ids = [...new Set([...affectedIds, ...await gamesRepo.listRatingReplayUserIds(client, from),
    ...adjustments.map(row => row.userId)])].filter(Number.isInteger);
  const users = await usersRepo.listForRatingReplay(client, { includeCombined: true, ids });
  const games = await gamesRepo.listCompletedForRatingReplay(client, { legacy: false, since: from });
  const known = new Set(ids);
  if (games.some(game => (game.ratingParticipants.length ? game.ratingParticipants.map(p => p.userId) : game.playerIds)
    .some(id => id != null && !known.has(id)))) return null;
  const track = () => new Map(users.map(user => [user.id, 1000]));
  const initial = { tts: track(), irl: track(), combined: track() };
  for (const row of await gamesRepo.latestSeasonRatingsBefore(client, ids, season.startsAt, from)) {
    if (initial[row.track].has(row.user_id)) initial[row.track].set(row.user_id,row.rating);
  }
  return { users, games, adjustments, initial };
}
// Before 198, replay must use the old schema and historical algorithm.
// After seasonal Elo is enabled, replay from the earliest affected season boundary.
async function recalculateCompletedGameRatings(client, options = {}) {
  await require("../db/rating-write-lock").acquireRatingWriteLock(client);
  const { rows: [schema] } = await client.query("SELECT to_regclass('tournaments.rating_adjustments') IS NOT NULL AS seasonal");
  if (!schema.seasonal || options.splitFromLegacyRating || options.resetCombined || options.proxyWinsOnly || options.includeCombined === false) {
    return replayPreSeason(client, options);
  }
  const from = replayMoment(options.from);
  const targetSeason = from && !options.requiredGameId && !options.asOf ? currentRatingSeason(from) : null;
  const suffix = targetSeason?.id === currentRatingSeason().id
    ? await loadCurrentSeasonSuffix(client, from, targetSeason, options.affectedIds) : null;
  const since = suffix ? from : targetSeason?.startsAt ?? null;
  const users = suffix?.users ?? await usersRepo.listForRatingReplay(client, { includeCombined: true });
  const games = suffix?.games ?? await gamesRepo.listCompletedForRatingReplay(client, { legacy: false, since });
  if (options.requiredGameId) {
    const target = games.find(game => game.id === options.requiredGameId);
    if (!target || !isSeasonRankedGame(target)) throw new HttpError(409, "Only completed ranked games can have their rating recalculated");
  }
  const replay = replaySeasons(users, games, suffix?.adjustments ?? await listAdjustments(client, { startsAt: since }), options.asOf, suffix?.initial);
  for (const { id, elo } of replay.changes) await gamesRepo.updateElo(client, id, elo);
  for (const user of users) {
    const next = { tts: replay.ratings.tts.get(user.id), irl: replay.ratings.irl.get(user.id), combined: replay.ratings.combined.get(user.id) };
    if ([next.tts, next.irl, next.combined].every(Number.isInteger) && Object.keys(next).some(track => next[track] !== usersRepo.ratingForVenue(user, track))) await usersRepo.setRatings(client, user.id, next);
  }
  await tournamentMatchesRepo.syncEloFromLinkedGames(client);
  return { mode: since ? "suffix" : "full", games: games.length, users: users.length };
}

module.exports = { recalculateCompletedGameRatings, recalculateRatingsAfter, ratingReplayStart, listSeasonRatings, replaySeasons, ratingReplayOrder: seasonReplayOrder };
