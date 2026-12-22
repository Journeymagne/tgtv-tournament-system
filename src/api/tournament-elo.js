const usersRepo = require("../db/repositories/users");
const { participantResultKey } = require("../domain/tournaments/results");
const { calculateParticipantElo, frozenRatingParticipant } = require("../domain/elo");
const { HttpError } = require("../http/io");

// recordedElo is the Elo of the result being corrected, if any. It keeps a deleted
// opponent at the rating it had when the game was played.
async function applyTournamentElo(client, tournament, sides, result, recordedElo = null) {
  if (tournament.ratingPolicy !== "ranked" || result.technical) return null;
  const participants = sides.map((participant) => ({
    userId: participant.userId || null, resultKey: participantResultKey(participant), isProxy: Boolean(participant.isProxy)
  }));
  const userIds = [...new Set(participants.map((p) => p.userId).filter(Number.isInteger))];
  if (!userIds.length) return null;
  const players = await usersRepo.lockByIds(client, userIds);
  if (players.length !== userIds.length) throw new HttpError(409, "One of the tournament players has been deleted");
  const calculate = (mode) => calculateParticipantElo(
    participants.map((participant) => frozenRatingParticipant(participant, mode === "combined" ? recordedElo?.combined : recordedElo)),
    new Map(players.map((player) => [player.id, usersRepo.ratingForVenue(player, mode)])), result);
  const venueElo = calculate(tournament.venueMode);
  if (!venueElo) return null;
  const combined = calculate("combined");
  for (const p of participants) {
    if (!p.userId) continue;
    await usersRepo.addRating(client, p.userId, venueElo[p.resultKey].delta, tournament.venueMode);
    await usersRepo.addRating(client, p.userId, combined[p.resultKey].delta, "combined");
  }
  return { ...venueElo, combined };
}

module.exports = { applyTournamentElo };
