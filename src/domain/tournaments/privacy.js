const { canManageTournament, isPlatformAdmin } = require("../access");

function registrationForViewer(entry, user) {
  if (isPlatformAdmin(user) || !Object.hasOwn(entry, "paid")) return entry;
  const { paid, ...visible } = entry;
  return visible;
}

// Older audit snapshots include whole registrations, sometimes in nested lists.
function withoutPayments(value) {
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(withoutPayments);
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "paid")
    .map(([key, item]) => [key, withoutPayments(item)]));
}

function tournamentFactionsHidden(rounds = [], tournament = {}) {
  // An early release is optional. Starting round one always reveals the entries.
  if (tournament.factionRevealMode === "manual" && tournament.factionsRevealed === true) return false;
  if (tournament.factionRevealMode === "registration_closed" &&
      ["registration_closed", "in_progress", "completed"].includes(tournament.status)) return false;
  return !rounds.some((round) => round.roundNumber === 1 && ["active", "completed"].includes(round.status));
}

function rosterForViewer(roster, user, { teamLeader = false, rounds = [], tournament } = {}) {
  roster = registrationForViewer(roster, user);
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

module.exports = { tournamentFactionsHidden, rosterForViewer, registrationForViewer, withoutPayments };
