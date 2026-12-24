const { canManageTournament } = require("./access");
const matchRules = require("../../public/match-rules");

function teamGamePermissions(game, rosterA, rosterB, user, tournament = game?.tournament) {
  const manager = canManageTournament(user, tournament || rosterA?.tournamentId || rosterB?.tournamentId);
  return matchRules.teamGamePermissions(game, rosterA, rosterB, user?.id, manager);
}

function teamGameNeedsConfirmation(tournament, permissions, status) {
  if (status === "pending_confirmation") return true;
  return tournament?.requireResultConfirmation === true && !permissions.canFinalizeAsCaptain &&
    (tournament.venueMode !== "irl" || permissions.submitsAsCaptain);
}

// A captain may take a pairing step back until a personal game of the match is
// completed. From then on undo deletes a rated result, which only an organizer
// may do. A result that still waits for confirmation is not a completed game.
function teamPairingUndoLocked(match) {
  return (match?.games || []).some((link) => link.game?.status === "completed");
}

module.exports = { teamGamePermissions, teamGameNeedsConfirmation, teamPairingUndoLocked };
