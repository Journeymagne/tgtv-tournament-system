const { canManageTournament } = require("../access");
function tournamentFactionsHidden(rounds = [], tournament = {}) {
  // An early release is optional. Starting round one always reveals the entries.
  if (tournament.factionRevealMode === "manual" && tournament.factionsRevealed === true) return false;
  if (tournament.factionRevealMode === "registration_closed" &&
      ["registration_closed", "in_progress", "completed"].includes(tournament.status)) return false;
  return !rounds.some((round) => round.roundNumber === 1 && ["active", "completed"].includes(round.status));
}

function rosterForViewer(roster, user, { teamLeader = false, rounds = [], tournament } = {}) {
  if (!canManageTournament(user, roster.tournamentId) && Object.hasOwn(roster, "paid")) {
    const { paid, ...publicRoster } = roster;
    roster = publicRoster;
  }
  const isRosterMember = user && (roster.members || []).some((member) => member.userId === user.id && !member.endedAt);
  if (!tournamentFactionsHidden(rounds, tournament) || canManageTournament(user, roster.tournamentId) ||
      (user && (teamLeader || isRosterMember))) return roster;
  return {
    ...roster,
    members: (roster.members || []).map((member) => {
      if (user && member.userId === user.id) return member;
      return { ...member, factionSnapshot: "", factions: [], factionHidden: true };
    })
  };
}

module.exports = { tournamentFactionsHidden, rosterForViewer };
