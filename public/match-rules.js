// Rules of one match that the server applies and the pages show in advance:
// points, tie-breakers and who may report a team game. Used by the server, the
// site and the Mini App, so a page cannot promise what the server refuses.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KTMatchRules = api;
})(globalThis, function () {
  'use strict';
  const OPERATIONS = ['crit', 'kill', 'tac'];

  function primaryBonus(points) { return Math.ceil(points / 2); }

  // Takes whole points; an operation or a primary that is not chosen counts as zero.
  function operationsScore(score) {
    const points = key => Number(score?.[key] || 0);
    const primaryScore = OPERATIONS.includes(score?.primary) ? points(score.primary) : 0;
    const bonus = primaryBonus(primaryScore);
    return { primaryScore, primaryBonus: bonus, total: points('crit') + points('kill') + points('tac') + bonus };
  }

  // The steps of a tied match in order; the first difference decides. Without
  // one the roll-off does, and until it is known there is no winner.
  function tieBreakers(playerAId, playerBId, scoreA, scoreB, apl, rollOffWinnerId = null) {
    const values = {
      primary: { [playerAId]: scoreA.primaryBonus, [playerBId]: scoreB.primaryBonus },
      critTac: { [playerAId]: scoreA.crit + scoreA.tac, [playerBId]: scoreB.crit + scoreB.tac },
      apl: { [playerAId]: apl[playerAId], [playerBId]: apl[playerBId] }
    };
    for (const step of ['primary', 'critTac', 'apl']) {
      const a = values[step][playerAId], b = values[step][playerBId];
      if (a !== b) return { ...values, winnerId: a > b ? playerAId : playerBId, decidedBy: step };
    }
    const decided = [playerAId, playerBId].includes(rollOffWinnerId);
    return { ...values, winnerId: decided ? rollOffWinnerId : null, decidedBy: decided ? 'rollOff' : null };
  }

  function needsApl(a, b) {
    return a.primaryBonus === b.primaryBonus && a.crit + a.tac === b.crit + b.tac;
  }

  function teamGamePermissions(game, rosterA, rosterB, userId, manager) {
    game = game || {};
    const rosters = [rosterA, rosterB];
    const playerIds = game.playerUserIds || (game.players?.length
      ? game.players.map(player => Object.hasOwn(player, 'userId') ? player.userId : player.id)
      : game.playerIds || []);
    const captainRoster = userId && rosters.find(roster => roster?.captainUserId === userId);
    const participant = Boolean(userId && playerIds.includes(userId));
    const ownRoster = rosters[playerIds.indexOf(userId)] || captainRoster;
    const pending = game.pendingResult;
    const submitterCaptain = pending?.submittedBy && rosters.find(roster => roster?.captainUserId === pending.submittedBy);
    const submittedRoster = rosters[playerIds.indexOf(pending?.submittedBy)]?.id || pending?.submittedRosterId || submitterCaptain?.id;
    const ownSubmission = pending?.submittedBy === userId;
    const sameSide = Boolean(ownRoster && submittedRoster === ownRoster.id);
    const canAct = Boolean(manager || participant || captainRoster);
    // Older results marked a playing captain's own game as a captain submission.
    // Match participation determines the role, so those pending results work too.
    const pendingCaptain = !playerIds.includes(pending?.submittedBy) && Boolean(pending?.submittedAs === 'captain' || submitterCaptain);
    return {
      canView: Boolean(canAct || game.status === 'completed'),
      canSubmit: canAct && (game.status === 'open' || (game.status === 'pending_confirmation' && ownSubmission)),
      canReview: game.status === 'pending_confirmation' && Boolean(manager || (
        !ownSubmission && !sameSide && (captainRoster || (!pendingCaptain && participant))
      )),
      canFinalizeAsCaptain: Boolean(captainRoster && manager),
      submitsAsCaptain: Boolean(captainRoster && !participant),
      requiresCaptainReview: pendingCaptain,
      captainRosterId: captainRoster?.id || null,
      ownRosterId: ownRoster?.id || null
    };
  }

  return { primaryBonus, operationsScore, tieBreakers, needsApl, teamGamePermissions };
});
