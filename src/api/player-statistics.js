const { HttpError } = require("../http/io");
const usersRepo = require("../db/repositories/users");
const gamesRepo = require("../db/repositories/games");
const { ratingSeasons, currentRatingSeason, isPreviousEdition } = require("../../public/game-data");
const { playerStatistics } = require("../domain/player-statistics");
const { attachTournamentGameDetails } = require("./tournament-game-details");
const { requirePositiveIntId } = require("./params");
const { gameView } = require("./views");

const VENUES = ["combined", "tts", "irl"];
const seasonIds = ratingSeasons.filter(season => season.startsAt && !isPreviousEdition(season.startsAt)).map(season => season.id);

// The "Personal stats" tab of a profile. Only results that are already public
// are counted, so guests may read it like the profile itself.
async function get({ client, params, query = new URLSearchParams() }) {
  const userId = requirePositiveIntId(params.id, 404, "Route not found");
  const venue = query.get("venue") || "combined", seasonId = query.get("season") || "";
  if (!VENUES.includes(venue)) throw new HttpError(400, "Choose a valid venue");
  if (seasonId && !seasonIds.includes(seasonId)) throw new HttpError(400, "Choose a valid season from the list");
  if (!await usersRepo.findById(client, userId)) throw new HttpError(404, "User not found");

  const played = (await gamesRepo.listPublishedCompletedForUser(client, userId)).filter(game =>
    (venue === "combined" || game.venueMode === venue) &&
    (!seasonId || currentRatingSeason(game.submittedAt || game.createdAt).id === seasonId));
  const games = await attachTournamentGameDetails(client, played);
  const people = await usersRepo.findByIds(client, [...new Set(games.flatMap(game => game.playerIds))]);
  return { venue, seasonId, ...playerStatistics(games.map(game => gameView(game, people)), userId) };
}

module.exports = { get };
