const tournamentMatchesRepo = require("../db/repositories/tournament-matches");
const gameParticipantsRepo = require("../db/repositories/game-participants");
const { gameFactionChoices, playedSingleFaction } = require("../domain/tournaments/factions");
const { registeredFactionsForRecordedSide } = require("./tournament-result-context");
const {
  tournamentSummaryView,
  tournamentMatchView,
  tournamentParticipantView
} = require("./views");

function tournamentGameIds(games) {
  return games
    .filter((game) => game.sourceType === "tournament_match" && Number.isInteger(game.id))
    .map((game) => game.id);
}

async function attachTournamentGameDetails(client, games, options) {
  const gameIds = tournamentGameIds(games);
  const [links, gameParticipants] = await Promise.all([
    tournamentMatchesRepo.listByGameIds(client, gameIds, options),
    gameParticipantsRepo.listByGameIds(client, gameIds)
  ]);
  if (!links.length) return require("./team-tournaments").attachTeamGameDetails(client, games);

  const byGameId = new Map(
    links
      .filter((link) => Number.isInteger(link.match?.gameId))
      .map((link) => [link.match.gameId, link])
  );
  const participantsByGameId = new Map();
  for (const participant of gameParticipants) {
    if (!participantsByGameId.has(participant.gameId)) participantsByGameId.set(participant.gameId, []);
    participantsByGameId.get(participant.gameId).push(participant);
  }

  // Games of one tournament share its summary: building it hashes the logo.
  const summaries = new Map();
  const summaryFor = (tournament) => {
    if (!summaries.has(tournament)) summaries.set(tournament, tournamentSummaryView(tournament));
    return summaries.get(tournament);
  };

  const detailedGames = games.map((game) => {
    const link = byGameId.get(game.id);
    if (!link) return game;

    const participants = [link.participantA, link.participantB]
      .filter(Boolean)
      .map((participant) => tournamentParticipantView(participant));
    const participantById = new Map(participants.map((participant) => [participant.id, participant]));
    const players = (participantsByGameId.get(game.id) || []).map((participant) => ({
      id: participant.resultKey,
      userId: participant.userId || null,
      isProxy: Boolean(participant.isProxy),
      name: participant.user?.name || participant.displayNameSnapshot || "Player",
      avatarUrl: participant.user?.avatarUrl || null,
      registerNickname: participant.user?.registerNickname || "",
      telegramContact: participant.user?.telegramContact || "",
      rating: participant.user?.rating ?? null,
      isAdmin: Boolean(participant.user?.isAdmin),
      createdAt: participant.user?.createdAt || null,
      faction: playedSingleFaction(link.tournament, game.result, participant) || participant.factionSnapshot || "",
      ...gameFactionChoices(link.tournament, registeredFactionsForRecordedSide(
        link.match, participantById.get(participant.tournamentParticipantId), participant), participant.factionSnapshot),
      tournamentParticipantId: participant.tournamentParticipantId || null,
      hasProfile: Boolean(participant.userId)
    }));

    return {
      ...game,
      players,
      tournament: summaryFor(link.tournament),
      tournamentMatch: tournamentMatchView(link.match, participantById, link.tournament)
    };
  });
  return require("./team-tournaments").attachTeamGameDetails(client, detailedGames);
}

function sortGameViews(games) {
  return games.sort((a, b) => {
    const atCompare = String(b.submittedAt || b.createdAt || "").localeCompare(
      String(a.submittedAt || a.createdAt || "")
    );
    if (atCompare) return atCompare;
    return String(b.id).localeCompare(String(a.id));
  });
}

module.exports = {
  attachTournamentGameDetails,
  sortGameViews
};
