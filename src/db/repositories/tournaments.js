const { TOURNAMENT_COLUMNS: COLUMNS, COMPACT_TOURNAMENT_COLUMNS, mapTournament } = require("../rows");
const { currentSeason, DEFAULT_APPROVED_OPS } = require("../../../public/game-data");

const PUBLISHED_STATUSES = [
  "registration_open",
  "registration_closed",
  "in_progress",
  "completed",
  "cancelled"
];

// Used in SELECT and RETURNING, without copying provider logo blobs into an event.
function providerSummarySql(providerIdColumn) {
  return `(SELECT jsonb_build_object('id',p.id,'slug',p.slug,'name',p.name,
    'logoUrl','/api/tournament-provider-logos/'||p.id||'?v='||p.logo_version)
    FROM tournament_providers p WHERE p.id=${providerIdColumn}) AS provider`;
}

// One linked event per tournament. Keep the page and its event facts in the same snapshot.
const CALENDAR_SUMMARY = `(SELECT jsonb_build_object('timeZone', e.time_zone, 'entryFee', e.entry_fee, 'showInCalendar', e.is_listed)
  FROM tournaments.calendar_events e WHERE e.tournament_id=t.id) AS calendar_info`;

// Historical tournament pages are also read during migration replay, before
// calendar events (110), their time zones (113) and visibility (258) exist.
async function calendarColumns(client) {
  const { rows } = await client.query(`SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = to_regclass('tournaments.calendar_events')
      AND attname = 'is_listed' AND NOT attisdropped
  ) AS available`);
  return rows[0]?.available ? ', ' + CALENDAR_SUMMARY : '';
}

// Data migrations 034, 047 and 106 also use the single-row methods below.
// Their tournament rows predate providers and have no provider_id.
async function mapWithProvider(client,row) {
  if (row?.provider_id != null) {
    const {rows:[summary]} = await client.query(`SELECT ${providerSummarySql('$1')}`,[row.provider_id]);
    row.provider = summary.provider;
  }
  return mapTournament(row);
}

const FIELD_COLUMNS = {
  ownerUserId: "owner_user_id",
  slug: "slug",
  name: "name",
  logoData: "logo_data",
  description: "description",
  gameSystem: "game_system",
  startsAt: "starts_at",
  registrationLimit: "registration_limit",
  waitlistEnabled: "waitlist_enabled",
  registrationFields: "registration_fields",
  factionCount: "faction_count",
  factionRevealMode: "faction_reveal_mode",
  factionsRevealed: "factions_revealed",
  factionDeadline: "faction_deadline",
  tbdAtStart: "tbd_at_start",
  customAllowed: "custom_allowed",
  classifiedOnly: "classified_only",
  registrationDeadline: "registration_deadline",
  lockFactions: "lock_factions",
  proxyMatch: "proxy_match",
  fifthTurn: "fifth_turn",
  tacOpChoice: "tac_op_choice",
  requireResultConfirmation: "require_result_confirmation",
  checkInEnabled: "check_in_enabled",
  requireMatchTiebreakers: "require_match_tiebreakers",
  swapLimit: "swap_limit",
  swapRequiredLosses: "swap_required_losses",
  rulesSummary: "rules_summary",
  rulesLink: "rules_link",
  status: "status",
  format: "format",
  swissRoundCount: "swiss_round_count",
  singleEliminationSize: "single_elimination_size",
  pairingMode: "pairing_mode",
  tiebreakerOrder: "tiebreaker_order",
  ratingPolicy: "rating_policy",
  challengeCreditPolicy: "challenge_credit_policy",
  seasonId: "season_id",
  approvedOpsId: "approved_ops_id",
  venueMode: "venue_mode",
  venueAddress: "venue_address",
  finalResults: "final_results",
  roundDraft: "round_draft",
  participantMode: "participant_mode",
  teamSize: "team_size",
  pairingType: "pairing_type",
  captainPairingEnabled: "captain_pairing_enabled",
  teamTiebreakerOrder: "team_tiebreaker_order",
  teamTablesLocked: "team_tables_locked",
  publishedAt: "published_at",
  startedAt: "started_at",
  completedAt: "completed_at",
  cancelledAt: "cancelled_at"
};

function valueFor(field, value) {
  if (["tiebreakerOrder"].includes(field)) return value || [];
  if (["finalResults", "roundDraft", "registrationFields"].includes(field)) return value === undefined ? null : JSON.stringify(value);
  return value === undefined ? null : value;
}

async function isSlugTaken(client, slug, excludeId = null) {
  const { rows } = await client.query(
    `SELECT 1 FROM tournaments
     WHERE slug = $1 AND ($2::int IS NULL OR id <> $2) LIMIT 1`,
    [slug, excludeId]
  );
  return rows.length > 0;
}

async function insert(client, tournament) {
  const { rows } = await client.query(
    `INSERT INTO tournaments
       (owner_user_id, slug, name, description, game_system, starts_at,
        rules_summary, rules_link, status, format, swiss_round_count,
        single_elimination_size, tiebreaker_order, rating_policy,
        challenge_credit_policy, season_id, venue_mode, participant_mode, team_size, pairing_type, logo_data, registration_limit, captain_pairing_enabled, team_tiebreaker_order, faction_count, venue_address, pairing_mode, provider_id, approved_ops_id, tac_op_choice, registration_fields, custom_allowed, require_result_confirmation,
        swap_limit, swap_required_losses, require_match_tiebreakers, faction_reveal_mode, factions_revealed, faction_deadline, check_in_enabled, classified_only, registration_deadline, lock_factions, proxy_match, fifth_turn, waitlist_enabled, tbd_at_start)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9, $10, $11, $12::text[], $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::text[], $24, $25, $26, $27, $28, $29, $30::jsonb, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41, $42, $43, $44, $45, $46)
     RETURNING ${COLUMNS}, registration_fields, ${providerSummarySql('tournaments.provider_id')}`,
    [
      tournament.ownerUserId || null,
      tournament.slug,
      tournament.name || "",
      tournament.description || "",
      tournament.gameSystem || "Warhammer 40k Kill Team",
      tournament.startsAt || null,
      tournament.rulesSummary || "",
      tournament.rulesLink || "",
      tournament.format,
      tournament.swissRoundCount || null,
      tournament.singleEliminationSize || null,
      tournament.tiebreakerOrder || [],
      tournament.ratingPolicy || "ranked",
      tournament.challengeCreditPolicy || "count",
      tournament.seasonId || currentSeason().id,
      tournament.venueMode || "tts",
      tournament.participantMode || "individual",
      tournament.teamSize || null,
      tournament.pairingType || null,
      tournament.logoData || null,
      tournament.registrationLimit || null,
      tournament.captainPairingEnabled !== false,
      tournament.teamTiebreakerOrder ?? null,
      tournament.factionCount || 1,
      tournament.venueAddress || "",
      tournament.pairingMode || "backet_random",
      tournament.providerId ?? null,
      tournament.approvedOpsId || DEFAULT_APPROVED_OPS,
      tournament.tacOpChoice === true,
      JSON.stringify(tournament.registrationFields || []),
      tournament.customAllowed === true,
      tournament.requireResultConfirmation === true,
      tournament.swapLimit ?? 0,
      tournament.swapRequiredLosses ?? 1,
      tournament.requireMatchTiebreakers === true,
      tournament.factionRevealMode || "first_round",
      tournament.factionsRevealed === true,
      tournament.factionDeadline || null,
      tournament.checkInEnabled ?? null,
      tournament.classifiedOnly === true,
      tournament.registrationDeadline || null,
      tournament.lockFactions === true,
      tournament.proxyMatch === true,
      tournament.fifthTurn === true,
      tournament.waitlistEnabled === true,
      tournament.tbdAtStart === true
    ]
  );
  return mapTournament(rows[0]);
}

async function findById(client, id, { compactTournament = false, includeCalendar = false } = {}) {
  const columns = compactTournament ? COMPACT_TOURNAMENT_COLUMNS : 't.*';
  const { rows } = await client.query(`SELECT ${columns}${includeCalendar ? await calendarColumns(client) : ''} FROM tournaments t WHERE t.id = $1`, [id]);
  return mapWithProvider(client,rows[0]);
}

async function lockProviderForTournament(client, id) {
  // Membership changes lock the provider. Acquire it before the tournament even
  // for roster and game writes that arrive through participant-facing endpoints.
  const result = await client.query(`SELECT p.id FROM tournament_providers p
    JOIN tournaments t ON t.provider_id=p.id WHERE t.id=$1 FOR UPDATE OF p`, [id]);
  return result.rowCount > 0;
}

async function lockById(client, id) {
  const {rows:[schema]} = await client.query("SELECT to_regclass('tournaments.tournament_providers') IS NOT NULL AS has_providers");
  if (schema.has_providers) await lockProviderForTournament(client,id);
  const { rows } = await client.query(
    `SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`,
    [id]
  );
  return mapWithProvider(client,rows[0]);
}

async function findBySlug(client, slug) {
  const { rows } = await client.query(`SELECT t.*${await calendarColumns(client)} FROM tournaments t WHERE t.slug = $1`, [
    slug
  ]);
  return mapWithProvider(client,rows[0]);
}

async function listAdmin(client) {
  const { rows } = await client.query(
     `SELECT t.*, ${providerSummarySql('t.provider_id')},
             CASE WHEN t.participant_mode = 'team'
               THEN COALESCE(trc.roster_count, 0)
               ELSE COALESCE(pc.participant_count, 0)
             END::int AS participant_count,
            COALESCE(rc.round_count, 0)::int AS round_count
     FROM tournaments t
     LEFT JOIN (
       SELECT tournament_id, COUNT(*)::int AS participant_count
       FROM tournament_participants
       WHERE status NOT IN ('withdrawn', 'removed')
       GROUP BY tournament_id
      ) pc ON pc.tournament_id = t.id
      LEFT JOIN (
        SELECT tournament_id, COUNT(*)::int AS roster_count
        FROM tournament_team_rosters
        WHERE status <> 'withdrawn'
        GROUP BY tournament_id
      ) trc ON trc.tournament_id = t.id
     LEFT JOIN (
       SELECT tournament_id, COUNT(*)::int AS round_count
       FROM tournament_rounds
       GROUP BY tournament_id
     ) rc ON rc.tournament_id = t.id
     ORDER BY t.created_at DESC, t.id DESC`
  );
  return rows.map(mapTournament);
}

async function update(client, id, patch) {
  const assignments = [];
  const values = [id];

  for (const [field, column] of Object.entries(FIELD_COLUMNS)) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
    values.push(valueFor(field, patch[field]));
    const cast = ["tiebreakerOrder", "teamTiebreakerOrder"].includes(field)
      ? "::text[]"
      : ["finalResults", "roundDraft", "registrationFields"].includes(field)
        ? "::jsonb"
        : "";
    assignments.push(`${column} = $${values.length}${cast}`);
  }
  if (!assignments.length) return findById(client, id);

  const { rows } = await client.query(
    `UPDATE tournaments
     SET ${assignments.join(", ")}, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    values
  );
  return mapWithProvider(client,rows[0]);
}

async function remove(client, id) {
  const { rows } = await client.query(
    `DELETE FROM tournaments
     WHERE id = $1
     RETURNING ${COLUMNS}, ${providerSummarySql('tournaments.provider_id')}`,
    [id]
  );
  return mapTournament(rows[0]);
}

module.exports = {
  PUBLISHED_STATUSES,
  CALENDAR_SUMMARY,
  providerSummarySql,
  isSlugTaken,
  lockProviderForTournament,
  insert,
  findById,
  lockById,
  findBySlug,
  listAdmin,
  update,
  remove
};

async function listPage(client, query, user = null, { mine = false } = {}) {
  const {TOURNAMENT_COLUMNS} = require('../rows');
  const columns=TOURNAMENT_COLUMNS.split(',').map(s=>s.trim()).filter(s=>s&&!['logo_data','rules_link','round_draft','final_results'].includes(s)).map(s=>'t.'+s).concat('t.history_key').join(',');
  const upcoming = "t.status IN ('registration_open', 'registration_closed', 'draft')";
  const sectionOrder = mine ? "" : `CASE WHEN t.status = 'in_progress' THEN 0 WHEN ${upcoming} THEN 1 ELSE 2 END,
    CASE WHEN ${upcoming} THEN t.starts_at END ASC NULLS LAST, `;
  const result=await require('../../resources/pages').select(client, `SELECT ${columns}, ${CALENDAR_SUMMARY}, ${providerSummarySql('t.provider_id')},
    CASE WHEN t.logo_data IS NOT NULL THEN '/api/tournament-logos/'||t.id||'?v='||left(encode(sha256(convert_to(t.logo_data,'UTF8')),'hex'),16) END AS logo_data,
    CASE WHEN t.rules_link LIKE 'data:%' THEN '/api/tournaments/'||t.slug||'/rules?v='||left(encode(sha256(convert_to(t.rules_link,'UTF8')),'hex'),16) ELSE t.rules_link END AS rules_link,
    CASE WHEN t.participant_mode='team' THEN (SELECT count(*) FROM tournament_team_rosters WHERE tournament_id=t.id AND status<>'withdrawn')
    ELSE (SELECT count(*) FROM tournament_participants WHERE tournament_id=t.id AND status NOT IN ('withdrawn','removed')) END::int AS participant_count,
    (SELECT count(*)::int FROM tournament_rounds WHERE tournament_id=t.id) AS round_count
    ${mine ? ", w.id AS waitlist_id" : ""}
    FROM tournaments t ${mine ? `
    LEFT JOIN tournament_waitlist w ON w.tournament_id=t.id AND $1=ANY(w.user_ids)
      AND (t.started_at IS NULL OR (t.participant_mode='individual' AND t.format='swiss'))
    WHERE
      t.status=ANY($3::text[]) AND (
        w.id IS NOT NULL OR (t.provider_id IS NULL AND t.owner_user_id=$1) OR t.id=ANY($2::int[]) OR (
          (t.participant_mode='individual' AND EXISTS (
            SELECT 1 FROM tournament_participants p
            WHERE p.tournament_id=t.id AND p.user_id=$1 AND p.status NOT IN ('withdrawn','removed')
          )) OR (t.participant_mode='team' AND EXISTS (
            SELECT 1 FROM tournament_team_rosters r
            WHERE r.tournament_id=t.id AND r.status<>'withdrawn' AND (
              r.captain_user_id=$1 OR EXISTS (
                SELECT 1 FROM tournament_team_roster_members m
                WHERE m.roster_id=r.id AND m.user_id=$1 AND m.ended_at IS NULL
              )
            )
          ))
        )
      )
    ` : `WHERE ($1::boolean AND ((t.provider_id IS NULL AND t.owner_user_id=$2) OR $3 OR t.id=ANY($4::int[])))
      OR (NOT $1 AND t.status=ANY($5::text[]))`} ORDER BY ${sectionOrder}t.created_at DESC, t.id DESC`,
    mine ? [user?.id || null, user?.managedTournamentIds || [], ["registration_open", "registration_closed", "in_progress"]]
      : [!!user,user?.id||null,!!(user?.isAdmin||user?.isSuperAdmin),user?.managedTournamentIds||[],PUBLISHED_STATUSES],query);
  const tournaments = result.rows.map(row => row.waitlist_id
    ? { ...mapTournament(row), waitlistId: row.waitlist_id } : mapTournament(row));
  return { tournaments, pagination: result.pagination };
}
module.exports.listPage=listPage;
