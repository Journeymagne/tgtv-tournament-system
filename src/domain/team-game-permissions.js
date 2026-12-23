const { canManageTournament } = require("./access");
function teamGamePermissions(game, rosterA, rosterB, user, tournament = game?.tournament) {
  game = game || {};
  const playerIds = game.playerUserIds || (game.players?.length
    ? game.players.map((player) => Object.hasOwn(player, "userId") ? player.userId : player.id)
    : game.playerIds || []);
  const userId = user?.id;
  const captainRoster = userId && [rosterA, rosterB].find((roster) => roster?.captainUserId === userId);
  const participant = Boolean(userId && playerIds.includes(userId));
  const ownRoster = [rosterA, rosterB][playerIds.indexOf(userId)] || captainRoster;
  const pending = game.pendingResult;
  const submitterCaptain = pending?.submittedBy && [rosterA, rosterB].find((roster) => roster?.captainUserId === pending.submittedBy);
  const submittedRoster = [rosterA, rosterB][playerIds.indexOf(pending?.submittedBy)]?.id || pending?.submittedRosterId || submitterCaptain?.id;
  const ownSubmission = pending?.submittedBy === userId;
  const sameSide = Boolean(ownRoster && submittedRoster === ownRoster.id);
  const manager = canManageTournament(user, tournament || rosterA?.tournamentId || rosterB?.tournamentId);
  const canAct = Boolean(manager || participant || captainRoster);
  // Older results marked a playing captain's own game as a captain submission.
  // Match participation determines the role, so those pending results work too.
  const pendingCaptain = !playerIds.includes(pending?.submittedBy) && Boolean(pending?.submittedAs === "captain" || submitterCaptain);
  return {
    canView: Boolean(manager || participant || captainRoster || game.status === "completed"),
    canSubmit: canAct && (game.status === "open" || (game.status === "pending_confirmation" && ownSubmission)),
    canReview: game.status === "pending_confirmation" && Boolean(manager || (
      !ownSubmission && !sameSide && (captainRoster || (!pendingCaptain && participant))
    )),
    canFinalizeAsCaptain: Boolean(captainRoster && manager),
    submitsAsCaptain: Boolean(captainRoster && !participant),
    requiresCaptainReview: pendingCaptain,
    captainRosterId: captainRoster?.id || null,
    ownRosterId: ownRoster?.id || null
  };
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
