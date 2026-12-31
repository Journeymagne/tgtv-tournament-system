const { LEGACY_APPROVED_OPS } = require("../../public/game-data");
const { avatarUrl } = require("../domain/avatars");

// avatar_version, not avatar_data: the image itself is served by
// GET /api/users/:id/avatar and never selected here.
const USER_COLUMNS = `
  id, name, name_key, ${['monolith','accounts'].includes(process.env.SERVICE_NAME || 'monolith') ? 'password_hash,' : ''} avatar_version, register_nickname,
  telegram_contact, bcp_email, challenge_credits, rating, rating_tts, rating_irl, rating_combined,
  is_admin, created_at, updated_at
`;

const CHALLENGE_COLUMNS = `
  id, from_user_id, to_user_id, status, game_id, share_token, approved_ops_id, venue_mode, rating_policy, created_at, updated_at
`;

const GAME_COLUMNS = `
  id, challenge_id, player_ids, status, created_at,
  submitted_by, submitted_at, pending_result, result, elo, source_type, source_id, venue_mode, approved_ops_id,
  challenge_rating_policy, result_change
`;

const FEEDBACK_COLUMNS = `
  id, user_id, screen, description, status, resolved_by, resolved_at, updated_at, created_at
`;

const TOURNAMENT_COLUMNS = `
  id, owner_user_id, provider_id, slug, name, logo_data, description, game_system, starts_at,
  rules_summary, rules_link, status, format, swiss_round_count,
  single_elimination_size, tiebreaker_order, pairing_mode, rating_policy,
  challenge_credit_policy, season_id, approved_ops_id, venue_mode, venue_address, final_results, round_draft,
  participant_mode, team_size, pairing_type, team_tables_locked, registration_limit, waitlist_enabled, captain_pairing_enabled, team_tiebreaker_order,
  faction_count, faction_reveal_mode, factions_revealed, faction_deadline, tbd_at_start, registration_deadline, lock_factions, proxy_match, fifth_turn, custom_allowed, classified_only, tac_op_choice,
  require_result_confirmation, require_match_tiebreakers, check_in_enabled, swap_limit, swap_required_losses, published_at, started_at,
  completed_at, cancelled_at, created_at, updated_at
`;

// Text-only game clients need rules/permissions metadata, not embedded uploads,
// editorial content or tournament-wide result/draft documents over the wire.
const COMPACT_TOURNAMENT_COLUMNS = TOURNAMENT_COLUMNS.split(',').map(column => column.trim())
  .filter(column => column && !['logo_data', 'description', 'rules_summary', 'rules_link', 'final_results', 'round_draft', 'check_in_enabled'].includes(column)).join(', ');

// Historical winner repairs also read entrants on schemas before proxy_seat_id.
const TOURNAMENT_PARTICIPANT_COLUMNS = `
  id, tournament_id, user_id, display_name, display_name_key, faction, factions,
  faction_rules, seed, status, source, paid, is_proxy,
  CASE WHEN status = 'removed' THEN (to_jsonb(tournament_participants)->>'proxy_seat_id')::int END AS proxy_seat_id,
  joined_at, withdrawn_at, removed_at,
  placed_at, updated_at
`;

const TOURNAMENT_ROUND_COLUMNS = `
  id, tournament_id, round_number, status, generated_by, metadata,
  started_at, completed_at, created_at, updated_at
`;

const TOURNAMENT_MATCH_COLUMNS = `
  id, tournament_id, round_id, round_number, bracket_position, status,
  is_bye, participant_a_id, participant_b_id, source_match_a_id,
  source_match_b_id, winner_participant_id, pending_result, result,
  match_points, elo, game_id, submitted_by_user_id, table_id, mission, participant_snapshots,
  completed_at, created_at, updated_at
`;

const TOURNAMENT_TABLE_COLUMNS = `
  id, tournament_id, table_number, killzone, deployment,
  created_at, updated_at
`;

const TOURNAMENT_AUDIT_EVENT_COLUMNS = `
  id, tournament_id, actor_user_id, event_type, entity_type, entity_id,
  before, after, metadata, created_at
`;

function toIso(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

// Prefixes each column in a COLUMNS constant with a table alias, e.g.
// aliasColumns(USER_COLUMNS, "u") => "u.id, u.name, ...". Lets joined
// queries reuse the same column list the unqualified selects use, so a
// column added to a *_COLUMNS constant is picked up everywhere without
// hand-copying the list.
function aliasColumns(columns, alias) {
  return columns
    .split(",")
    .map((column) => column.trim())
    .filter(Boolean)
    .map((column) => `${alias}.${column}`)
    .join(", ");
}

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    passwordHash: row.password_hash,
    avatarUrl: avatarUrl(row.id, row.avatar_version),
    registerNickname: row.register_nickname || "",
    telegramContact: row.telegram_contact || "",
    bcpEmail: row.bcp_email || "",
    challengeCredits: Array.isArray(row.challenge_credits) ? row.challenge_credits : [],
    rating: row.rating_tts ?? row.rating,
    ratings: {
      tts: row.rating_tts ?? row.rating,
      irl: row.rating_irl ?? row.rating,
      combined: row.rating_combined ?? row.rating
    },
    isAdmin: row.is_admin,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapChallenge(row) {
  if (!row) return null;
  return {
    id: row.id,
    fromUserId: row.from_user_id,
    toUserId: row.to_user_id,
    status: row.status,
    gameId: row.game_id,
    approvedOpsId: row.approved_ops_id || LEGACY_APPROVED_OPS,
    venueMode: row.venue_mode || "tts",
    ratingPolicy: row.rating_policy || "ranked",
    shareToken: row.share_token || null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapGame(row) {
  if (!row) return null;
  return {
    id: row.id,
    approvedOpsId: row.approved_ops_id || LEGACY_APPROVED_OPS,
    challengeId: row.challenge_id,
    playerIds: row.player_ids || [],
    status: row.status,
    createdAt: toIso(row.created_at),
    submittedBy: row.submitted_by,
    submittedAt: toIso(row.submitted_at),
    pendingResult: row.pending_result,
    ...(row.result_change && { resultChange: row.result_change }),
    ...(row.source_type === "challenge" && { ratingPolicy: row.challenge_rating_policy || "ranked" }),
    result: row.result,
    elo: row.elo,
    sourceType: row.source_type || "challenge",
    sourceId: row.source_id || null,
    venueMode: row.venue_mode || "tts"
  };
}

function mapFeedback(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    screen: row.screen,
    description: row.description,
    status: row.status || "open",
    resolvedBy: row.resolved_by,
    resolvedAt: toIso(row.resolved_at),
    updatedAt: toIso(row.updated_at),
    createdAt: toIso(row.created_at)
  };
}

function mapTournament(row) {
  if (!row) return null;
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    providerId: row.provider_id ?? null,
    provider: row.provider || null,
    slug: row.slug,
    ...(row.history_key && { historyKey: row.history_key }),
    name: row.name || "",
    logoData: row.logo_data || null,
    description: row.description || "",
    gameSystem: row.game_system || "",
    startsAt: toIso(row.starts_at),
    ...(row.calendar_info && { calendarTimeZone: row.calendar_info.timeZone, entryFee: row.calendar_info.entryFee,
      showInCalendar: row.calendar_info.showInCalendar }),
    rulesSummary: row.rules_summary || "",
    rulesLink: row.rules_link || "",
    status: row.status,
    format: row.format,
    swissRoundCount: row.swiss_round_count,
    singleEliminationSize: row.single_elimination_size,
    pairingMode: row.pairing_mode || "backet_random",
    tiebreakerOrder: row.tiebreaker_order || [],
    ratingPolicy: row.rating_policy || "ranked",
    challengeCreditPolicy: row.challenge_credit_policy || "count",
    approvedOpsId: row.approved_ops_id || LEGACY_APPROVED_OPS,
    seasonId: row.season_id || "2026-q3-dataslate",
    venueMode: row.venue_mode || "tts",
    venueAddress: row.venue_address || "",
    finalResults: row.final_results || null,
    roundDraft: row.round_draft || null,
    participantMode: row.participant_mode || "individual",
    teamSize: row.team_size || null,
    pairingType: row.pairing_type || null,
    captainPairingEnabled: row.captain_pairing_enabled !== false,
    teamTiebreakerOrder: row.team_tiebreaker_order ?? null,
    teamTablesLocked: Boolean(row.team_tables_locked),
    registrationFields: row.registration_fields || [],
    registrationLimit: row.registration_limit || null,
    waitlistEnabled: row.waitlist_enabled,
    factionCount: row.faction_count || 1,
    factionRevealMode: row.faction_reveal_mode || "first_round",
    factionsRevealed: row.factions_revealed === true,
    factionDeadline: toIso(row.faction_deadline),
    tbdAtStart: row.tbd_at_start === true,
    registrationDeadline: toIso(row.registration_deadline),
    lockFactions: row.lock_factions === true,
    proxyMatch: row.proxy_match === true,
    fifthTurn: row.fifth_turn === true,
    customAllowed: row.custom_allowed === true,
    classifiedOnly: row.classified_only === true,
    tacOpChoice: row.tac_op_choice === true,
    requireResultConfirmation: row.require_result_confirmation === true,
    checkInEnabled: row.check_in_enabled ?? (row.venue_mode === "irl" && !row.history_key),
    requireMatchTiebreakers: row.require_match_tiebreakers === true,
    swapLimit: row.swap_limit ?? 0,
    swapRequiredLosses: row.swap_required_losses ?? 1,
    participantCount: row.participant_count === undefined ? undefined : Number(row.participant_count || 0),
    roundCount: row.round_count === undefined ? undefined : Number(row.round_count || 0),
    publishedAt: toIso(row.published_at),
    startedAt: toIso(row.started_at),
    completedAt: toIso(row.completed_at),
    cancelledAt: toIso(row.cancelled_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapTournamentParticipant(row) {
  if (!row) return null;
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    userId: row.user_id,
    displayName: row.display_name,
    displayNameKey: row.display_name_key,
    isProxy: Boolean(row.is_proxy),
    ...(row.proxy_seat_id ? { proxySeatId: row.proxy_seat_id } : {}),
    paid: Boolean(row.paid),
    faction: row.faction || "",
    factions: row.factions?.length ? row.factions : row.faction ? [row.faction] : [],
    factionRules: row.faction_rules || "",
    seed: row.seed,
    status: row.status,
    source: row.source,
    joinedAt: toIso(row.joined_at),
    withdrawnAt: toIso(row.withdrawn_at),
    removedAt: toIso(row.removed_at),
    placedAt: toIso(row.placed_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapTournamentRound(row) {
  if (!row) return null;
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    roundNumber: row.round_number,
    status: row.status,
    generatedBy: row.generated_by,
    metadata: row.metadata || null,
    startedAt: toIso(row.started_at),
    completedAt: toIso(row.completed_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapTournamentMatch(row) {
  if (!row) return null;
  const judgeDoubleForfeit = row.status === "judge_double_forfeit";
  const doubleForfeit = judgeDoubleForfeit || row.status === "double_forfeit";
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    roundId: row.round_id,
    roundNumber: row.round_number,
    bracketPosition: row.bracket_position,
    // Like a bye this closes the round without creating a game.
    status: doubleForfeit ? "completed" : row.status,
    doubleForfeit,
    judgeDoubleForfeit,
    isBye: Boolean(row.is_bye),
    participantSnapshots: row.participant_snapshots || {},
    participantAId: row.participant_a_id,
    participantBId: row.participant_b_id,
    sourceMatchAId: row.source_match_a_id,
    sourceMatchBId: row.source_match_b_id,
    winnerParticipantId: row.winner_participant_id,
    pendingResult: row.pending_result || null,
    result: row.result || null,
    matchPoints: row.match_points || null,
    elo: row.elo || null,
    gameId: row.game_id,
    submittedByUserId: row.submitted_by_user_id,
    tableId: row.table_id,
    mission: row.mission || null,
    completedAt: toIso(row.completed_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapTournamentTable(row) {
  if (!row) return null;
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    tableNumber: row.table_number,
    killzone: row.killzone || "",
    deployment: row.deployment,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapTournamentAuditEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    actorUserId: row.actor_user_id,
    eventType: row.event_type,
    entityType: row.entity_type,
    entityId: row.entity_id,
    before: row.before || null,
    after: row.after || null,
    metadata: row.metadata || null,
    createdAt: toIso(row.created_at)
  };
}

module.exports = {
  USER_COLUMNS,
  CHALLENGE_COLUMNS,
  GAME_COLUMNS,
  FEEDBACK_COLUMNS,
  TOURNAMENT_COLUMNS,
  COMPACT_TOURNAMENT_COLUMNS,
  TOURNAMENT_PARTICIPANT_COLUMNS,
  TOURNAMENT_ROUND_COLUMNS,
  TOURNAMENT_MATCH_COLUMNS,
  TOURNAMENT_TABLE_COLUMNS,
  TOURNAMENT_AUDIT_EVENT_COLUMNS,
  toIso,
  aliasColumns,
  mapUser,
  mapChallenge,
  mapGame,
  mapFeedback,
  mapTournament,
  mapTournamentParticipant,
  mapTournamentRound,
  mapTournamentMatch,
  mapTournamentTable,
  mapTournamentAuditEvent
};
