const { HttpError } = require("../http/io");
const usersRepo = require("../db/repositories/users");
const gamesRepo = require("../db/repositories/games");
const { ratingSeasons, currentRatingSeason, isPreviousEdition } = require("../../public/game-data");
const gameParticipantsRepo = require("../db/repositories/game-participants");
const { playerStatistics } = require("../domain/player-statistics");
const { readGames } = require("./gamelog");
const { attachTournamentGameDetails } = require("./tournament-game-details");
const { requirePositiveIntId } = require("./params");
const { gameView } = require("./views");

const VENUES = ["combined", "tts", "irl"];
const seasonIds = ratingSeasons.filter(season => season.startsAt && !isPreviousEdition(season.startsAt)).map(season => season.id);

// The public record stays the same for everyone. Only the account owner
// gets streaks that include their manual entries and unrated table games.
async function get({ client, user, params, query = new URLSearchParams() }) {
  const userId = requirePositiveIntId(params.id, 404, "Route not found");
  const venue = query.get("venue") || "combined", seasonId = query.get("season") || "";
  if (!VENUES.includes(venue)) throw new HttpError(400, "Choose a valid venue");
  if (seasonId && !seasonIds.includes(seasonId)) throw new HttpError(400, "Choose a valid season from the list");
  if (!await usersRepo.findById(client, userId)) throw new HttpError(404, "User not found");

  const matches = game => (venue === "combined" || game.venueMode === venue) &&
    (!seasonId || (!game.undated && currentRatingSeason(game.submittedAt || game.createdAt).id === seasonId));
  const played = (await gamesRepo.listPublishedCompletedForUser(client, userId)).filter(matches);
  const logOnly = user?.id === userId
    ? (await readGames(client, user.id, { profile: true, tableOnly: true })).filter(matches) : [];
  const games = await attachTournamentGameDetails(client, played);
  const people = await usersRepo.findByIds(client, [...new Set(games.flatMap(game => game.playerIds))]);
  const views = games.map(game => gameView(game, people));
  return { venue, seasonId, ...playerStatistics(await withRegisteredTeams(client, views), userId, logOnly) };
}

// Old tournaments may have the team in the registration only. A team saved
// with the result or the game always comes first.
async function withRegisteredTeams(client, games) {
  const registered = new Map((await gameParticipantsRepo.listRegisteredTeams(client, games.map(game => game.id)))
    .map(row => [row.gameId + ":" + row.resultKey, row.faction]));
  if (!registered.size) return games;
  return games.map(game => ({ ...game, players: game.players.map(player =>
    player.faction ? player : { ...player, faction: registered.get(game.id + ":" + player.id) || "" }) }));
}

module.exports = { get };
