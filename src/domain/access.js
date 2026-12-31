function isPlatformAdmin(user) {
  return Boolean(user?.isSuperAdmin || user?.isAdmin);
}

function tournamentId(tournament) {
  return Number(tournament?.id ?? tournament);
}

function personalOwner(user, tournament) {
  return Boolean(user && tournament?.providerId == null && tournament?.ownerUserId === user.id);
}

function canManageTournament(user, tournament) {
  if (!user || tournament?.historyKey) return false;
  const id = tournamentId(tournament);
  return isPlatformAdmin(user) || personalOwner(user, tournament) || Boolean(user.managedTournamentIds?.includes(id));
}

function canManageJudges(user, tournament) {
  if (!user || tournament?.historyKey) return false;
  return Boolean(isPlatformAdmin(user) || personalOwner(user, tournament)
    || user.judgeManagementTournamentIds?.includes(tournamentId(tournament)));
}

function isTournamentOrganizer(user, tournament) {
  return personalOwner(user, tournament) || Boolean(user?.organizedTournamentIds?.includes(tournamentId(tournament)));
}

function calendarEventPermissions(user, providerId, linkedTournamentId) {
  const organizer = providerId != null
    ? user?.providerMemberships?.some(member => member.providerId === providerId && member.role === 'organizer')
    : linkedTournamentId != null && user?.organizedTournamentIds?.includes(linkedTournamentId);
  const canManage = isPlatformAdmin(user) || Boolean(organizer);
  return { canEdit: canManage, canDelete: canManage };
}

function canManagePayments(user, tournament) {
  return canManageTournament(user, tournament) && (isPlatformAdmin(user) || isTournamentOrganizer(user, tournament));
}

function canManageWaitlist(user, tournament) {
  return canManageTournament(user, tournament) && (isPlatformAdmin(user) || isTournamentOrganizer(user, tournament));
}

function canFinishTournament(user, tournament) {
  return !tournament?.historyKey && (isPlatformAdmin(user) || isTournamentOrganizer(user, tournament));
}

// Deleting a tournament removes its games and replays ratings. Only the organizer
// level may delete, and a completed tournament is history: only the super admin.
function canDeleteTournament(user, tournament) {
  if (!user || tournament?.historyKey) return false;
  if (tournament?.status === 'completed') return Boolean(user.isSuperAdmin);
  return canFinishTournament(user, tournament);
}

function canChangeCompletedTiebreakers(user, tournament) {
  return Boolean(user?.isSuperAdmin && tournament?.status === 'completed' && !tournament.historyKey &&
    tournament.pairingType !== 'wtc_doubles');
}

function canCreateTournament(user, {providerId = null} = {}) {
  if (!user) return false;
  if (isPlatformAdmin(user)) return true;
  if (providerId == null) return Boolean(user.canCreateTournaments);
  return Boolean(user.providerMemberships?.some(member => member.providerId === providerId
    && member.role === 'organizer' && !member.archivedAt));
}

function canCreateLeague(user) {
  return canCreateTournament(user);
}

function canManageLeague(user, league) {
  return Boolean(user && league && (isPlatformAdmin(user) || league.ownerUserId === user.id));
}

function canCreateProviderEvents(user) {
  return Boolean(user?.providerMemberships?.some(member => member.role === 'organizer' && !member.archivedAt));
}

function canOpenAdministration(user) {
  return Boolean(user && (canCreateTournament(user) || canCreateProviderEvents(user) || user.managedTournamentIds?.length));
}

function tournamentPermissions(user, tournament) {
  const canAdmin = canManageTournament(user, tournament);
  const organizer = isTournamentOrganizer(user, tournament);
  const payments = canManagePayments(user, tournament);
  return {
    canAdmin,
    canManageCalendar: canAdmin && (isPlatformAdmin(user) || organizer),
    canViewPayments: payments,
    canManagePayments: payments,
    canFinish: canFinishTournament(user, tournament),
    canDelete: canDeleteTournament(user, tournament),
    canChangeCompletedTiebreakers: canChangeCompletedTiebreakers(user, tournament),
    canManageJudges: canManageJudges(user, tournament),
    role: user?.isSuperAdmin ? "super_admin" : organizer ? "organizer" : canAdmin ? "judge" : "player"
  };
}

function userCapabilities(user) {
  return {
    canOpenAdministration: canOpenAdministration(user),
    canModerateFAQ: Boolean(user && (isPlatformAdmin(user) || user.isFAQModerator)),
    canCreateTournaments: canCreateTournament(user),
    canCreateProviders: canCreateTournament(user),
    canCreateProviderEvents: canCreateProviderEvents(user),
    canManageUsers: isPlatformAdmin(user),
    canManageContent: isPlatformAdmin(user),
    canAssignGlobalRoles: isPlatformAdmin(user),
    canRevokeAdministrators: Boolean(user?.isSuperAdmin)
  };
}

module.exports = { isPlatformAdmin, canManageTournament, canManageJudges, canFinishTournament, canDeleteTournament, canChangeCompletedTiebreakers, canCreateTournament,
  canOpenAdministration, tournamentPermissions, calendarEventPermissions, userCapabilities, canCreateLeague, canManageLeague, canManagePayments, canManageWaitlist };
