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

  function tieBreakers(playerAId, playerBId, scoreA, scoreB, apl, rollOffWinnerId = null, fifthTurnResult) {
    return decideTie(playerAId, playerBId, {
      primary: { [playerAId]: scoreA.primaryBonus, [playerBId]: scoreB.primaryBonus },
      critTac: { [playerAId]: scoreA.crit + scoreA.tac, [playerBId]: scoreB.crit + scoreB.tac },
      apl: { [playerAId]: apl[playerAId], [playerBId]: apl[playerBId] }
    }, rollOffWinnerId, fifthTurnResult);
  }

  // undefined skips turn five. An unanswered turn (null) must block a stale roll-off.
  function decideTie(playerAId, playerBId, values, rollOffWinnerId, fifthTurnResult) {
    for (const step of ['primary', 'critTac', 'apl']) {
      const a = values[step][playerAId], b = values[step][playerBId];
      if (a !== b) return { ...values, winnerId: a > b ? playerAId : playerBId, decidedBy: step };
    }
    const player = value => [playerAId, playerBId].find(id => value === id || value === String(id)) ?? null;
    if (fifthTurnResult !== undefined && fifthTurnResult !== 'draw') {
      const winnerId = player(fifthTurnResult);
      return { ...values, winnerId, decidedBy: winnerId === null ? null : 'fifthTurn', fifthTurnResult: winnerId };
    }
    const winnerId = player(rollOffWinnerId);
    return { ...values, winnerId, decidedBy: winnerId === null ? null : 'rollOff',
      ...(fifthTurnResult === 'draw' && { fifthTurnResult }) };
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

  // Keep the home page and the tournament client on the same personal game.
  // A captain or manager can also act on other games, which don't belong here.
  function currentTournamentMatch(games, userId) {
    if (!userId) return null;
    let current = null, best = -1;
    for (const game of games) {
      if (!Number.isSafeInteger(game.id) || game.id <= 0 || game.tournament?.status !== 'in_progress') continue;
      const team = game.sourceType === 'team_match_game';
      const match = team ? game.teamMatch : game.tournamentMatch;
      if (team) {
        if (match?.phase !== 'in_progress') continue;
      } else if (game.sourceType !== 'tournament_match' || match?.isBye ||
          !['active', 'pending_confirmation'].includes(match?.status)) continue;
      const pending = game.status === 'pending_confirmation';
      if (!pending && game.status !== 'open') continue;
      const side = game.players?.findIndex(player => player?.userId === userId);
      if (side !== 0 && side !== 1) continue;
      const opponent = game.players[1 - side];
      if (!opponent) continue;

      let mode = 'result';
      if (pending && (!game.pendingResult?.result || !game.pendingResult.submittedBy)) {
        mode = '';
      } else if (pending && game.pendingResult.submittedBy !== userId) {
        const canReview = !team || teamGamePermissions(game, match.rosterA, match.rosterB, userId, false).canReview;
        mode = canReview ? 'review' : '';
      }
      // Review a submitted score before reporting a new one. Keep the newest game on ties.
      const priority = mode === 'review' ? 3 : !pending ? 2 : mode ? 1 : 0;
      if (priority < best || (priority === best && game.id < current.gameId)) continue;
      const assignment = team ? game.teamTournamentGame : match;
      const mission = assignment?.mission;
      best = priority;
      current = {
        gameId: game.id, mode, pending,
        preMatch: !pending && game.tournament.tacOpChoice === true &&
          (game.approvedOpsId || game.tournament.approvedOpsId) === 'approved-ops-2026',
        tournamentName: game.tournament.name, slug: game.tournament.slug,
        opponent: opponent.name || opponent.displayName || '',
        opponentUserId: opponent.isProxy || opponent.hasProfile === false ? null : opponent.userId ?? null,
        roundNumber: match.roundNumber, tableNumber: assignment?.table?.tableNumber,
        mission: mission?.critOp || game.pendingResult?.result?.killzone?.critOp,
        killzone: mission?.killzone || assignment?.table?.killzone
      };
    }
    return current;
  }

  return { primaryBonus, operationsScore, tieBreakers, decideTie, needsApl, teamGamePermissions, currentTournamentMatch };
});
