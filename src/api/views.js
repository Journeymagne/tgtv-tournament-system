const { contentVersion } = require("../domain/data-url");
const { isTechnicalDraw, currentRatingSeason } = require("../../public/game-data");
const { publicId } = require("../domain/entity-id");
const { winnerParticipantIdFromResult, matchParticipant } = require("../domain/tournaments/results");
const { playedSingleFaction, factionDeadline, tbdEnabled } = require("../domain/tournaments/factions");
const { buildChallengeTracks } = require("../domain/challenge-progress");
const { tournamentFactionsHidden } = require("../domain/tournaments/privacy");

function publicRatings(user) {
  return {
    tts: Number(user?.ratings?.tts ?? user?.rating ?? 1000),
    irl: Number(user?.ratings?.irl ?? user?.rating ?? 1000),
    combined: Number(user?.ratings?.combined ?? user?.rating ?? 1000)
  };
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    publicId: publicId('user', user.id),
    userId: user.id,
    name: user.name,
    avatarUrl: user.avatarUrl || null,
    registerNickname: user.registerNickname || "",
    telegramContact: user.telegramContact || "",
    rating: user.rating,
    ratings: publicRatings(user),
    isAdmin: Boolean(user.isAdmin),
    createdAt: user.createdAt
  };
}

function publicUserSummary(user) {
  if (!user) return null;
  return {
    id: user.id,
    publicId: publicId('user', user.id),
    name: user.name,
    registerNickname: user.registerNickname || "",
    telegramContact: user.telegramContact || "",
    rating: user.rating,
    ratings: publicRatings(user),
    isAdmin: Boolean(user.isAdmin),
    createdAt: user.createdAt
  };
}

function leaderboardUser(user) {
  return {
    id: user.id,
    publicId: publicId('user', user.id),
    name: user.name,
    avatarUrl: user.avatarUrl || null,
    rating: user.rating,
    ratings: publicRatings(user),
    isAdmin: Boolean(user.isAdmin)
  };
}

function findUser(people, id) {
  return people.find((person) => person.id === id) || null;
}

function challengeView(challenge, people) {
  return {
    ...challenge,
    from: publicUser(findUser(people, challenge.fromUserId)),
    to: publicUser(findUser(people, challenge.toUserId)),
    gameId: challenge.gameId || null
  };
}

function gameResultRevision(game) {
  // Only canonical persisted state belongs in this fingerprint, never viewer-dependent fields.
  return require('node:crypto').createHash('sha256').update(JSON.stringify({
    id: game.id, sourceType: game.sourceType, sourceId: game.sourceId,
    status: game.status, playerIds: game.playerIds,
    result: game.result, pendingResult: game.pendingResult,
    resultChange: game.resultChange,
    submittedBy: game.submittedBy, submittedAt: game.submittedAt
  })).digest('hex');
}

function tournamentMatchResultRevision(match) {
  // The seat pairing and result state a player or judge reviewed. Viewer-specific
  // and identity-snapshot fields are excluded so every reader gets the same value.
  return require('node:crypto').createHash('sha256').update(JSON.stringify({
    id: match.id, gameId: match.gameId ?? null, status: match.status,
    participantAId: match.participantAId ?? null, participantBId: match.participantBId ?? null,
    pendingResult: match.pendingResult ?? null, result: match.result ?? null
  })).digest('hex');
}

function gameView(game, people, viewerId) {
  game = { ...game, publicId: publicId('game', game.id), resultRevision: gameResultRevision(game) };
  if (game.resultChange && !game.playerIds.includes(viewerId)) delete game.resultChange;
  if (game.status === "completed" && isTechnicalDraw(game.result)) game.technicalDraw = true;
  if (Array.isArray(game.players) && game.players.length) {
    return { ...game, players: game.players };
  }

  return {
    ...game,
    players: (game.playerIds || [])
      .map((id) => publicUser(findUser(people, id)) ||
        (game.sourceType === "challenge" && game.status === "completed"
          ? { id, userId: null, hasProfile: false, name: "Deleted player" }
          : null))
      .filter(Boolean)
  };
}

function feedbackView(item, people) {
  return {
    ...item,
    status: item.status || "open",
    user: publicUser(findUser(people, item.userId)),
    resolvedByUser: publicUser(findUser(people, item.resolvedBy))
  };
}

function challengeProgressView(games, user) {
  const view = publicUserSummary(user);
  const tracks = buildChallengeTracks(games, user);
  const classified = { user: view, ...tracks.classified };
  const allKillTeam = { user: view, ...tracks.allKillTeam };
  return { ...classified, tracks: { classified, allKillTeam } };
}

// The profile strip of a player, for their own profile and for anyone else's.
// The Elo change follows the rating printed beside it: the combined track of the
// current season, which starts again from 1000. A game rated before that track
// existed has a single delta, which counts as is.
function playerStats(completedGames, userId) {
  const wins = completedGames.filter((game) => game.result?.winnerId === userId).length;
  const draws = completedGames.filter((game) => game.result && !game.result.winnerId).length;
  const losses = completedGames.filter(
    (game) => game.result?.winnerId && game.result.winnerId !== userId
  ).length;
  const season = currentRatingSeason().id;
  const eloDelta = completedGames.filter(
    (game) => currentRatingSeason(game.submittedAt || game.createdAt).id === season
  ).reduce(
    (sum, game) => sum + Number(game.elo?.combined?.[userId]?.delta ?? game.elo?.[userId]?.delta ?? 0),
    0
  );
  const winRate = completedGames.length
    ? Math.round((wins / completedGames.length) * 100)
    : 0;
  return { matches: completedGames.length, wins, draws, losses, eloDelta, winRate };
}

function userSummary({ user, hasAdmin, challenges, games, teamPairings = [], people }) {
  return {
    user: { ...publicUser(user), bcpEmail: user.bcpEmail || "", isSuperAdmin: Boolean(user.isSuperAdmin),
      isFAQModerator: Boolean(user.isFAQModerator),
      canCreateTournaments: Boolean(user.canCreateTournaments),
      providerMemberships: user.providerMemberships || [],
      capabilities: user.capabilities || {}, managedTournamentIds: user.managedTournamentIds || [] },
    hasAdmin,
    challenges: challenges.map((challenge) => challengeView(challenge, people)),
    games: games.map((game) => gameView(game, people, user.id)),
    teamPairings,
    stats: playerStats(games.filter((game) => game.status === "completed"), user.id)
  };
}

function publicProfileSummary({
  user,
  completedGames,
  people,
  activeGame,
  pendingChallenge,
  adminPendingGames,
  allGamesForProgress
}) {
  return {
    user: publicUser(user),
    stats: playerStats(completedGames, user.id),
    challengeProgress: challengeProgressView(allGamesForProgress, user),
    activeMatchup: {
      game: activeGame ? gameView(activeGame, people) : null,
      challenge: pendingChallenge ? challengeView(pendingChallenge, people) : null
    },
    pendingGames: adminPendingGames.map((game) => gameView(game, people)),
    recentGames: completedGames.slice(0, 5).map((game) => gameView(game, people))
  };
}

function tournamentParticipantView(participant, people = []) {
  const user = findUser(people, participant.userId);
  return {
    id: participant.id,
    publicId: publicId('tournamentParticipant', participant.id),
    userPublicId: publicId('user', participant.userId),
    tournamentId: participant.tournamentId,
    userId: participant.userId,
    user: user ? publicUser(user) : null,
    displayName: participant.displayName,
    isProxy: Boolean(participant.isProxy),
    ...(participant.proxySeatId ? { proxySeatId: participant.proxySeatId } : {}),
    faction: participant.faction || "",
    factions: participant.factions || (participant.faction ? [participant.faction] : []),
    factionRules: participant.factionRules || "",
    seed: participant.seed,
    status: participant.status,
    source: participant.source,
    joinedAt: participant.joinedAt,
    withdrawnAt: participant.withdrawnAt,
    removedAt: participant.removedAt,
    placedAt: participant.placedAt
  };
}

function tournamentMatchView(match, participantById = new Map(), tournament) {
  const side = id => {
    const participant = matchParticipant(match, participantById.get(id));
    const faction = playedSingleFaction(tournament, match.result, participant);
    return faction ? { ...participant, faction, factions: [faction] } : participant;
  };
  const participantA = side(match.participantAId);
  const participantB = side(match.participantBId);
  // Map the submitted game winner to its tournament seat for the score preview.
  const pendingResult = match.pendingResult?.result && participantA && participantB
    ? { ...match.pendingResult, winnerParticipantId: winnerParticipantIdFromResult(
      match.pendingResult.result, participantA, participantB) }
    : match.pendingResult;
  return {
    id: match.id,
    publicId: publicId('tournamentMatch', match.id),
    winnerParticipantPublicId: publicId('tournamentParticipant', match.winnerParticipantId),
    gamePublicId: publicId('game', match.gameId),
    tournamentId: match.tournamentId,
    roundId: match.roundId,
    roundNumber: match.roundNumber,
    bracketPosition: match.bracketPosition,
    status: match.status,
    isBye: match.isBye,
    ...(participantB?.source === "round_proxy" ? { isProxyMatch: true } : {}),
    doubleForfeit: Boolean(match.doubleForfeit),
    judgeDoubleForfeit: Boolean(match.judgeDoubleForfeit),
    participantAId: match.participantAId,
    participantBId: match.participantBId,
    participantA,
    participantB,
    sourceMatchAId: match.sourceMatchAId,
    sourceMatchBId: match.sourceMatchBId,
    winnerParticipantId: match.winnerParticipantId,
    pendingResult,
    resultRevision: tournamentMatchResultRevision(match),
    result: match.result,
    matchPoints: match.matchPoints,
    elo: match.elo,
    gameId: match.gameId,
    tableId: match.tableId,
    table: match.table || null,
    mission: match.mission || null,
    completedAt: match.completedAt
  };
}

function tournamentRoundView(round, matches, participantById, tournament) {
  return {
    id: round.id,
    tournamentId: round.tournamentId,
    roundNumber: round.roundNumber,
    status: round.status,
    metadata: round.metadata,
    startedAt: round.startedAt,
    completedAt: round.completedAt,
    matches: matches
      .filter((match) => match.roundId === round.id)
      .map((match) => tournamentMatchView(match, participantById, tournament))
  };
}

function tournamentRulesType(tournament) {
  const link = String(tournament?.rulesLink || "");
  if (!link) return "";
  return link.startsWith("data:") || link.startsWith("/api/tournaments/") ? "pdf" : "url";
}

function tournamentRulesUrl(tournament) {
  const link = String(tournament?.rulesLink || "");
  if (!link) return "";
  if (!link.startsWith("data:")) return link;
  // Content-addressed so the browser can cache the file forever and still pick
  // up a replacement the moment an administrator uploads one.
  return `/api/tournaments/${encodeURIComponent(tournament.slug)}/rules?v=${contentVersion(link)}`;
}

const { logoUrl } = require("../domain/logos");

function tournamentSummaryView(tournament) {
  return {
    ...(tournament.historyKey && { historyKey: tournament.historyKey }),
    id: tournament.id,
    ownerUserId: tournament.ownerUserId,
    providerId: tournament.providerId ?? null,
    provider: tournament.provider || null,
    logoData: logoUrl("tournament", tournament.id, tournament.logoData),
    slug: tournament.slug,
    name: tournament.name,
    description: tournament.description,
    gameSystem: tournament.gameSystem,
    startsAt: tournament.startsAt,
    ...(tournament.calendarTimeZone && { calendarTimeZone: tournament.calendarTimeZone, entryFee: tournament.entryFee }),
    ...(tournament.showInCalendar !== undefined && { showInCalendar: tournament.showInCalendar }),
    registrationLimit: tournament.registrationLimit || null,
    waitlistEnabled: tournament.waitlistEnabled === true,
    factionCount: tournament.factionCount || 1,
    factionRevealMode: tournament.factionRevealMode || "first_round",
    factionsRevealed: tournament.factionsRevealed === true,
    factionDeadline: factionDeadline(tournament),
    tbdAtStart: tournament.tbdAtStart === true,
    registrationDeadline: tournament.registrationDeadline || null,
    lockFactions: tournament.lockFactions === true,
    proxyMatch: tournament.proxyMatch === true,
    fifthTurn: tournament.fifthTurn === true,
    customAllowed: tournament.customAllowed === true,
    classifiedOnly: tournament.classifiedOnly === true,
    tacOpChoice: tournament.tacOpChoice === true,
    requireResultConfirmation: tournament.requireResultConfirmation === true,
    checkInEnabled: tournament.checkInEnabled === true,
    requireMatchTiebreakers: tournament.requireMatchTiebreakers === true,
    swapLimit: tournament.swapLimit ?? 0,
    swapRequiredLosses: tournament.swapRequiredLosses ?? 1,
    rulesSummary: tournament.rulesSummary,
    // An uploaded PDF is served by its own route rather than inlined here: the
    // same summary object rides along with every game of the tournament, so a
    // 130 KB base64 blob was being repeated once per match.
    rulesLink: tournamentRulesUrl(tournament),
    rulesLinkType: tournamentRulesType(tournament),
    status: tournament.status,
    format: tournament.format,
    participantMode: tournament.participantMode || "individual",
    teamSize: tournament.teamSize || null,
    pairingType: tournament.pairingType || null,
    captainPairingEnabled: tournament.captainPairingEnabled !== false,
    teamTiebreakerOrder: tournament.teamTiebreakerOrder ?? null,
    teamTablesLocked: Boolean(tournament.teamTablesLocked),
    swissRoundCount: tournament.swissRoundCount,
    singleEliminationSize: tournament.singleEliminationSize,
    pairingMode: tournament.pairingMode || "backet_random",
    tiebreakerOrder: tournament.tiebreakerOrder,
    ratingPolicy: tournament.ratingPolicy,
    challengeCreditPolicy: tournament.challengeCreditPolicy,
    seasonId: tournament.seasonId,
    approvedOpsId: tournament.approvedOpsId,
    venueMode: tournament.venueMode,
    venueAddress: tournament.venueMode === "irl" ? tournament.venueAddress || "" : "",
    finalResults: tournament.finalResults,
    participantCount: tournament.participantCount,
    roundCount: tournament.roundCount,
    publishedAt: tournament.publishedAt,
    startedAt: tournament.startedAt,
    completedAt: tournament.completedAt,
    cancelledAt: tournament.cancelledAt,
    updatedAt: tournament.updatedAt,
    createdAt: tournament.createdAt
  };
}

function tournamentTableView(table) {
  return {
    id: table.id,
    tournamentId: table.tournamentId,
    tableNumber: table.tableNumber,
    killzone: table.killzone || "",
    deployment: table.deployment,
    imageId: table.imageId || null,
    imageUrl: table.imageId ? `/api/tournament-table-images/${table.imageId}` : null,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt
  };
}

function tournamentDetailView({
  tournament,
  includePayments = true,
  participants = [],
  matchParticipants = participants,
  people = [],
  rounds = [],
  matches = [],
  tables = [],
  tournamentGames = [],
  standings = [],
  viewer = {},
  auditEvents = []
}) {
  const hideFactions = tournamentFactionsHidden(rounds, tournament) && !viewer.canAdmin;
  const showPayment = includePayments && viewer.canViewPayments;
  const participantView = (participant) => {
    const view = tournamentParticipantView(participant, people);
    // This opponent has no registration. Its faction is supplied with the score.
    if (participant.source === "round_proxy") return view;
    if (showPayment && !participant.isProxy) view.paid = Boolean(participant.paid);
    if (hideFactions && participant.id !== viewer.participantId) {
      return { ...view, faction: "", factions: [], factionRules: "", factionHidden: true };
    }
    if (tbdEnabled(tournament) && !view.factions.length && !view.faction) view.tbd = true;
    return view;
  };
  // Past matches and standings use the same visibility rules for players who left.
  const participantById = new Map(matchParticipants.map(participant => [participant.id, participantView(participant)]));
  const participantViews = participants.map(participant => participantById.get(participant.id) || participantView(participant));
  const tableViews = tables.map(tournamentTableView);
  const tableById = new Map(tableViews.map((table) => [table.id, table]));
  const matchesWithTables = matches.map((match) => ({
    ...match,
    table: tableById.get(match.tableId) || null
  }));
  return {
    tournament: { ...tournamentSummaryView(tournament), viewer,
      ...(viewer.canAdmin && tournament.roundDraft ? { roundDraft: { roundNumber: tournament.roundDraft.roundNumber } } : {}) },
    participants: participantViews,
    removedParticipants: standings.filter(row => row.participant.status === "removed")
      .map(row => ({ ...participantById.get(row.participant.id), seed: row.participant.seed })),
    tables: tableViews,
    rounds: rounds.map((round) => tournamentRoundView(round, matchesWithTables, participantById, tournament)),
    tournamentGames,
    standings: standings.map((row) => ({
      rank: row.rank,
      participantId: row.participant.id,
      wins: row.wins,
      draws: row.draws,
      losses: row.losses,
      matchPoints: row.matchPoints,
      byes: row.byes,
      strengthOfSchedule: row.strengthOfSchedule,
      buchholz: row.buchholz,
      headToHeadWins: row.headToHeadWins,
      totalVp: row.totalVp,
      totalPrimary: row.totalPrimary,
      vpDiff: row.vpDiff
    })),
    finalResults: tournament.finalResults || null,
    auditEvents
  };
}

module.exports = {
  publicUser,
  publicUserSummary,
  leaderboardUser,
  challengeView,
  gameView,
  gameResultRevision,
  tournamentMatchResultRevision,
  feedbackView,
  challengeProgressView,
  userSummary,
  playerStats,
  publicProfileSummary,
  tournamentSummaryView,
  tournamentDetailView,
  tournamentParticipantView,
  tournamentTableView,
  tournamentMatchView,
  tournamentRoundView
};
