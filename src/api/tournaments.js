const waitlist = require("./tournament-waitlist");
const { registrationAnswerSnapshot } = require("../domain/tournaments/registration-fields");
const { requiredProfileText } = require("../domain/validation");
const { opsForGame } = require("../../public/game-data");
const { HttpError, ValidationError } = require("../http/io");
const { canManageTournament, canFinishTournament, canDeleteTournament, canChangeCompletedTiebreakers, tournamentPermissions, canManagePayments, canManageWaitlist, isPlatformAdmin } = require("../domain/access");
const { registrationForViewer, withoutPayments } = require("../domain/tournaments/privacy");
const tournamentsRepo = require("../db/repositories/tournaments");
const participantsRepo = require("../db/repositories/tournament-participants");
const checkIn = require("./tournament-check-in");
const roundsRepo = require("../db/repositories/tournament-rounds");
const swapRounds = require("../db/repositories/tournament-swap-rounds");
const matchesRepo = require("../db/repositories/tournament-matches");
const tablesRepo = require("../db/repositories/tournament-tables");
const auditRepo = require("../db/repositories/tournament-audit-events");
const usersRepo = require("../db/repositories/users");
const gamesRepo = require("../db/repositories/games");
const { requirePositiveIntId } = require("./params");
const { firstRoundEntryIssue, clearPreparedRounds, requirePreparedFirstRound } = require("./tournament-preparation");
const {
  tournamentDetailView,
  tournamentSummaryView,
  gameView,
  tournamentTableView
} = require("./views");
const { attachTournamentGameDetails } = require("./tournament-game-details");
const { buildTournamentPreview } = require("../domain/tournaments/preview");
const { normalizeRoundDeadline, roundDeadlinePatch } = require("../domain/tournaments/round-deadline");
const { buildStandings } = require("../domain/tournaments/standings");
const { matchParticipant, participantIdentity, participantResultKey, winnerParticipantIdFromResult, assertMatchWinner, tournamentResultSnapshot } = require("../domain/tournaments/results");
const { parseKillzone } = require("../domain/scoring");
const { applyTournamentElo } = require("./tournament-elo");
const { registrationCatalog, hasRegisteredCustomTeams } = require("../db/repositories/approved-kill-teams");
const { registrationExpired, isClassifiedKillTeam, assertClassifiedTeam, normalizeFactions, registeredFactions, canDeferFaction, pendingFactionCount, playedSingleFaction, calculateTournamentResult, calculateTournamentTechnicalResult, validateResultFactions } = require("../domain/tournaments/factions");
const { usesSharedTeamTables, teamSizeFor } = require("../domain/team-tournaments");
const { tournamentSlug } = require("../domain/tournaments/slug");
const { decodeDataUrl, contentVersion } = require("../domain/data-url");
const pairingWarnings = require("./pairing-warnings");
const { recalculateCompletedGameRatings, recalculateRatingsAfter } = require("./rating-replay");
const {
  normalizeNewTournament,
  normalizeTournamentPatch,
  normalizeTiebreakerOrder,
  normalizeTeamTiebreakerOrder,
  validatePublishable,
  normalizeParticipantName,
  normalizeSeasonId,
  participantNameKey,
  normalizeFactionRules
} = require("../domain/tournaments/input");
const {
  TOURNAMENT_STATUSES,
  TOURNAMENT_FORMATS,
  SWISS_ENTRY_LIMITS,
  PARTICIPANT_STATUSES,
  ROUND_STATUSES,
  MATCH_STATUSES
} = require("../domain/tournaments/constants");


function nowIso() {
  return new Date().toISOString();
}

function publicStatuses(tournament) {
  return tournamentsRepo.PUBLISHED_STATUSES.includes(tournament.status);
}

async function revertGameEloDeltas(client, games) {
  const deltas = new Map();
  for (const game of games) {
    const venue = usersRepo.normalizeVenueMode(game.venueMode);
    for (const [userId, entry] of Object.entries(game.elo || {})) {
      const id = Number(userId);
      const delta = Number(entry?.delta || 0);
      if (!Number.isInteger(id) || !delta) continue;
      const key = `${venue}:${id}`;
      deltas.set(key, { id, venue, delta: (deltas.get(key)?.delta || 0) - delta });
    }
    for (const [userId, entry] of Object.entries(game.elo?.combined || {})) {
      const id = Number(userId);
      const delta = Number(entry?.delta || 0);
      if (!Number.isInteger(id) || !delta) continue;
      const key = `combined:${id}`;
      deltas.set(key, { id, venue: "combined", delta: (deltas.get(key)?.delta || 0) - delta });
    }
  }
  for (const { id, venue, delta } of deltas.values()) {
    await usersRepo.addRating(client, id, delta, venue);
  }
}

async function audit(client, tournament, user, eventType, details = {}) {
  return auditRepo.insert(client, {
    tournamentId: tournament.id,
    actorUserId: user?.id || null,
    eventType,
    ...details
  });
}

async function requireTournament(client, id, { forUpdate = false, includeCalendar = false } = {}) {
  const tournamentId = requirePositiveIntId(id, 404, "Tournament not found");
  const tournament = forUpdate
    ? await tournamentsRepo.lockById(client, tournamentId)
    : await tournamentsRepo.findById(client, tournamentId, { includeCalendar });
  if (!tournament) throw new HttpError(404, "Tournament not found");
  return tournament;
}

async function peopleForParticipants(client, participants) {
  return usersRepo.findByIds(client, participants.map((participant) => participant.userId));
}

function viewerFor(tournament, participants, user) {
  if (!user) return { role: "spectator", canAdmin: false, participantId: null };
  const participant = participants.find((item) => item.userId === user.id && isListedParticipant(item)) || null;
  return {
    ...tournamentPermissions(user, tournament),
    participantId: participant?.id || null
  };
}

function isListedParticipant(participant) {
  return ![PARTICIPANT_STATUSES.WITHDRAWN, PARTICIPANT_STATUSES.REMOVED].includes(participant.status);
}

function isMatchSeat(participant) {
  return isListedParticipant(participant) || participant.source === "round_proxy";
}

function participantHasGeneratedMatch(participantId, matches) {
  const id = Number(participantId);
  return matches.some((match) => match.participantAId === id || match.participantBId === id);
}

function normalizeTablePayload(body = {}) {
  const tableNumber = body.tableNumber === undefined || body.tableNumber === ""
    ? null
    : requirePositiveIntId(body.tableNumber, 400, "Table number must be 1 or greater");
  const mission = parseKillzone({ killzone: body.killzone || "", layout: String(body.deployment ?? "") });
  return {
    tableNumber,
    killzone: mission?.killzone || "",
    deployment: mission?.layout ?? null
  };
}

function normalizeRoundMission(input, tournament) {
  return parseKillzone({
    killzone: input.killzone || "",
    critOp: input.critOp || "",
    layout: input.deployment || input.layout || ""
  }, opsForGame(tournament).critOpOptions) || {};
}

function matchParticipantIds(match) {
  return [match.participantAId, match.participantBId].filter(Boolean);
}

function tableHistoryByParticipant(matches) {
  const history = new Map();
  for (const match of matches) {
    if (!match.tableId || match.doubleForfeit) continue;
    for (const participantId of matchParticipantIds(match)) {
      if (!history.has(participantId)) history.set(participantId, new Set());
      history.get(participantId).add(match.tableId);
    }
  }
  return history;
}

async function ensureTablesForPairings(client, tournament, pairingsCount) {
  if (tournament.venueMode !== "irl" || pairingsCount <= 0) return [];
  const tables = await tablesRepo.listByTournament(client, tournament.id);
  while (tables.length < pairingsCount) {
    tables.push(await tablesRepo.insert(client, { tournamentId: tournament.id }));
  }
  return tables;
}

function chooseTableForMatch(tables, match, history, usedThisRound) {
  if (!tables.length || match.isBye) return null;
  const participantIds = matchParticipantIds(match);
  if (participantIds.length < 2 && !match.isProxyMatch) return null;
  const candidatePool = tables.filter((table) => !usedThisRound.has(table.id));
  const candidates = candidatePool.length ? candidatePool : tables;
  const neverUsedByBoth = candidates.find((table) =>
    participantIds.every((id) => !history.get(id)?.has(table.id))
  );
  if (neverUsedByBoth) return neverUsedByBoth;
  const neverUsedByOne = candidates.find((table) =>
    participantIds.some((id) => !history.get(id)?.has(table.id))
  );
  return neverUsedByOne || candidates[0] || null;
}

function missionForMatch(tournament, table, roundMission = {}) {
  if (tournament.venueMode === "irl" && !roundMission.killzone) {
    const mission = parseKillzone({
      killzone: table?.killzone || "",
      critOp: roundMission.critOp || "",
      layout: table?.deployment || ""
    }, opsForGame(tournament).critOpOptions);
    return mission || null;
  }
  const mission = parseKillzone(roundMission, opsForGame(tournament).critOpOptions);
  return mission || null;
}

function applyRoundMissionAndTables(tournament, roundBlueprint, tables, previousMatches, { allowTableConflicts = false } = {}) {
  const history = tableHistoryByParticipant(previousMatches);
  if (!allowTableConflicts) pairingWarnings.assertUniquePhysicalTables(roundBlueprint.matches.map(match =>
    pairingWarnings.individual(match, [], tables)), tournament.venueMode);
  const usedThisRound = new Set(roundBlueprint.matches.filter(match =>
    !match.isBye && matchParticipantIds(match).length && match.tableId).map(match => match.tableId));
  for (const match of roundBlueprint.matches) {
    if (match.isBye) continue;
    let table = null;
    if (tournament.venueMode === "irl") {
      table = match.tableId
        ? tables.find((item) => item.id === match.tableId) || null
        : chooseTableForMatch(tables, match, history, usedThisRound);
      if (match.tableId && !table) throw new ValidationError("Round setup uses an unknown table");
      if (table) {
        match.tableId = table.id;
        if (matchParticipantIds(match).length) usedThisRound.add(table.id);
      } else {
        match.tableId = null;
      }
    }
    match.mission = missionForMatch(tournament, table, roundBlueprint.mission || {});
  }
  if (!allowTableConflicts) pairingWarnings.assertUniquePhysicalTables(roundBlueprint.matches.map(match =>
    pairingWarnings.individual(match, [], tables)), tournament.venueMode);
  return roundBlueprint;
}

function applyRoundSetupBody(roundBlueprint, participants, body = {}, tournament = {}) {
  const participantIds = new Set(participants.map((participant) => participant.id));
  const seen = new Set();
  const setupMatches = Array.isArray(body.matchups) ? body.matchups : [];
  const roundMission = normalizeRoundMission(body.mission || body, tournament);
  const baseMatches = roundBlueprint.matches.map((match) => ({ ...match }));
  if (tournament.format === TOURNAMENT_FORMATS.SWISS && Array.isArray(body.matchups)) {
    if (!setupMatches.length) throw new ValidationError("The round must contain at least one pairing");
    const byeIndex=baseMatches.findIndex(match=>match.isBye);
    if(byeIndex!==-1&&setupMatches.length<baseMatches.length){
      if(setupMatches.length<2)throw new ValidationError("The round must contain at least one pairing");
      const newByeIndex=Math.min(byeIndex,setupMatches.length-1),slot=setupMatches[newByeIndex];
      if(!slot||slot.participantAId||slot.participantBId||slot.tableId)throw new ValidationError("Round setup must preserve the bye slot");
      const bye=baseMatches.splice(byeIndex,1)[0];
      baseMatches.splice(setupMatches.length-1);
      baseMatches.splice(newByeIndex,0,bye);
    }
    // An explicit Swiss setup is the complete list, including intentionally empty pairs.
    // Do not restore removed rows from the automatically generated pairings.
    baseMatches.splice(setupMatches.length);
  }
  while (baseMatches.length < setupMatches.length) {
    baseMatches.push({
      key: `r${roundBlueprint.roundNumber}manual${baseMatches.length + 1}`,
      roundNumber: roundBlueprint.roundNumber,
      bracketPosition: baseMatches.length + 1,
      status: MATCH_STATUSES.NOT_READY,
      isBye: false,
      participantAId: null,
      participantBId: null,
      winnerParticipantId: null,
      sourceA: null,
      sourceB: null
    });
  }
  for (const match of baseMatches.filter(match => match.isBye)) {
    if (!participantIds.has(match.participantAId)) throw new ValidationError("Round setup uses a player outside this tournament");
    if (seen.has(match.participantAId)) throw new ValidationError("Each player can appear only once in a generated round");
    seen.add(match.participantAId);
  }
  const matches = baseMatches.map((match, index) => {
    const setup = setupMatches[index] || {};
    if (match.isBye) return { ...match, bracketPosition:index+1, mission: roundMission };
    const participantAId = setup.participantAId === undefined
      ? match.participantAId || null
      : setup.participantAId === "" || setup.participantAId === null
        ? null
        : Number(setup.participantAId);
    const participantBId = setup.participantBId === undefined
      ? match.participantBId || null
      : setup.participantBId === "" || setup.participantBId === null
        ? null
        : Number(setup.participantBId);
    if (match.isProxyMatch && (participantAId !== match.participantAId || participantBId !== null)) {
      throw new ValidationError("The proxy pairing changed. Generate pairings again");
    }
    if (
      (participantAId && !Number.isSafeInteger(participantAId)) ||
      (participantBId && !Number.isSafeInteger(participantBId))
    ) {
      throw new ValidationError("Round setup uses an invalid participant");
    }
    for (const id of [participantAId, participantBId].filter(Boolean)) {
      if (!participantIds.has(id)) throw new ValidationError("Round setup uses a player outside this tournament");
      if (seen.has(id)) throw new ValidationError("Each player can appear only once in a generated round");
      seen.add(id);
    }
    const tableId = setup.tableId === undefined || setup.tableId === ""
      ? match.tableId || null
      : Number(setup.tableId);
    if (tableId && !Number.isSafeInteger(tableId)) throw new ValidationError("Round setup uses an invalid table");
    return {
      ...match,
      bracketPosition: index + 1,
      participantAId,
      participantBId,
      tableId,
      status: participantAId && (participantBId || match.isProxyMatch) ? MATCH_STATUSES.ACTIVE : MATCH_STATUSES.NOT_READY,
      mission: roundMission
    };
  });
  return {
    ...roundBlueprint,
    endsAt: normalizeRoundDeadline(body.endsAt),
    mission: roundMission,
    matches
  };
}

function finalResultFromStanding(row, rank) {
  return {
    rank,
    participantId: row.participant.id,
    matchPoints: row.matchPoints,
    wins: row.wins,
    draws: row.draws,
    losses: row.losses,
    byes: row.byes,
    totalVp: row.totalVp,
    totalPrimary: row.totalPrimary,
    vpDiff: row.vpDiff,
    strengthOfSchedule: row.strengthOfSchedule,
    buchholz: row.buchholz,
    headToHeadWins: row.headToHeadWins
  };
}

function finalStandingsReady(tournament, rounds, matches) {
  return require('../../public/tournament-results').isReady({ tournament, rounds, matches });
}

const { standingsRevision, assertStandingsRevision } = require("./standings-revision");

function finalStandingsOrderFromBody(body, standings) {
  const ids = Array.isArray(body?.participantIds) ? body.participantIds.map(Number) : [];
  const expected = standings.map((row) => row.participant.id);
  if (ids.length !== expected.length) {
    throw new ValidationError("Final standings must include every tournament participant exactly once");
  }
  const expectedSet = new Set(expected);
  const seen = new Set();
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || !expectedSet.has(id) || seen.has(id)) {
      throw new ValidationError("Final standings must include every tournament participant exactly once");
    }
    seen.add(id);
  }
  return ids;
}

const { resolveTournamentResultSides, assertTournamentResultContext, attachRecordedMatchIdentities,
  requireExpectedMatchRevision, assertTournamentMatchRevision } = require("./tournament-result-context");

async function fullView(client, tournament, user, { includeAudit = false, publicView = false } = {}) {
  if (tournament.participantMode === "team") {
    const detail = await require("./team-tournaments").tournamentData(client, tournament, user, { includeAudit, publicView });
    return waitlist.attach(client, tournament, user, detail, publicView);
  }
  const participants = await participantsRepo.listByTournament(client, tournament.id);
  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const matches = await attachRecordedMatchIdentities(client,
    await matchesRepo.listByTournament(client, tournament.id), participants);
  const tables = await tablesRepo.listByTournament(client, tournament.id);
  const people = await peopleForParticipants(client, participants);
  const standings = buildStandings(participants, matches, tournament.tiebreakerOrder);
  const auditEvents = includeAudit ? (await auditPage({ client, params: tournament, user })).events : [];
  const visibleParticipants = participants.filter(isListedParticipant);
  const completedGameIds = matches
    .filter((match) => match.status === MATCH_STATUSES.COMPLETED && !match.isBye && match.result && match.gameId)
    .map((match) => match.gameId);
  const tournamentGames = (
    await attachTournamentGameDetails(client, await gamesRepo.listByIds(client, completedGameIds))
  ).map((game) => gameView(game, people));

  const detail = tournamentDetailView({
    tournament,
    includePayments: !publicView || isPlatformAdmin(user),
    participants: visibleParticipants,
    matchParticipants: participants,
    people,
    rounds,
    matches,
    tables,
    tournamentGames,
    standings,
    viewer: viewerFor(tournament, participants, user),
    auditEvents
  });
  detail.tournament.registrationFields = detail.tournament.viewer.canAdmin
    ? tournament.registrationFields : tournament.registrationFields.filter(field => field.visible);
  detail.standingsRevision = standingsRevision(tournament, standings);
  detail.tournament.leagues = await require("../db/repositories/leagues").forTournament(client, tournament.id);
  await checkIn.attach(client, user, [detail.tournament], detail);
  return waitlist.attach(client, tournament, user, detail, publicView);
}

async function listPublic({ client, user, query }) {
  const mine = query?.get("scope") === "mine";
  if (mine && !user) throw new HttpError(401, "You need to sign in");
  const result = await tournamentsRepo.listPage(client, query, mine ? user : null, { mine });
  const tournaments = result.tournaments.map(tournament => ({
    ...tournamentSummaryView(tournament),
    ...(mine ? { viewer: { ...tournamentPermissions(user, tournament), waitlistId: tournament.waitlistId } } : {})
  }));
  await checkIn.attach(client, user, tournaments);
  return { pagination: result.pagination, tournaments };
}

async function getPublic({ client, user, params, query }) {
  const tournament = await tournamentsRepo.findBySlug(client, params.slug);
  if (!tournament || (!publicStatuses(tournament) && !canManageTournament(user, tournament))) throw new HttpError(404, "Tournament not found");
  const result = require("./tournament-payload").tournamentPayload(await fullView(client, tournament, user, { publicView: true }), query);
  result.tournament.registrationFields = tournament.registrationFields.filter(field => field.visible);
  return result;
}

// The uploaded rules PDF, served as a file. It used to travel inside every
// JSON response that mentioned the tournament; now it is fetched once, on the
// click that actually wants it, and cached by content hash.
async function getRules({ client, user, params, req }) {
  const tournament = await tournamentsRepo.findBySlug(client, params.slug);
  if (!tournament || (!publicStatuses(tournament) && !canManageTournament(user, tournament))) throw new HttpError(404, "Tournament not found");
  const file = decodeDataUrl(tournament.rulesLink);
  if (!file) throw new HttpError(404, "This tournament has no rules file");
  const etag = `"${contentVersion(tournament.rulesLink)}"`;
  const headers = {
    ETag: etag,
    // Immutable only when the caller asked for this exact version: the
    // unversioned URL must stay revalidatable so a replaced file is picked up.
    "Cache-Control": publicStatuses(tournament) ? (req?.url?.includes("v=") ? "public, max-age=604800, immutable" : "public, max-age=0, must-revalidate") : "private, no-store",
    "Content-Disposition": `attachment; filename="${tournament.slug}-rules.pdf"`
  };
  if (req?.headers?.["if-none-match"] === etag) return { status: 304, buffer: null, headers };
  return { buffer: file.bytes, contentType: file.contentType, headers };
}

async function listAdmin({ client, user, query }) {
  const result=await tournamentsRepo.listPage(client,query,user);
  const tournaments = result.tournaments.map(tournament => ({ ...tournamentSummaryView(tournament), viewer: tournamentPermissions(user, tournament) }));
  await checkIn.attach(client, user, tournaments);
  return { pagination: result.pagination, tournaments };
}

async function getAdmin({ client, user, params, query }) {
  const tournament = await requireTournament(client, params.id, { includeCalendar: true });
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
  tournament.showInCalendar ??= !tournament.startsAt;
  const result = require("./tournament-payload").tournamentPayload(await fullView(client, tournament, user, { includeAudit: query?.get("audit") === "1" }), query);
  if (tournament.participantMode !== "team") {
    const contacts = await participantsRepo.registrationContacts(client, tournament.id);
    const withContact = player => {
      const entry = contacts.get(player.id);
      return entry && entry.user_id === player.userId ? { ...player, registrationContact: entry.registration_contact } : player;
    };
    result.participants = result.participants.map(withContact);
    result.removedParticipants = result.removedParticipants.map(withContact);
  }
  if (["registration_open", "registration_closed"].includes(tournament.status)) {
    result.firstRoundEntryIssue = firstRoundEntryIssue(result);
  }
  result.staff = await require("./access-management").staff({client,user,params});
  return result;
}

async function auditPage({ client, params, query, user }) {
  const payments = canManagePayments(user, params);
  const events = await auditRepo.listByTournament(client, Number(params.id), query, payments);
  return { events: payments ? events : withoutPayments(events), pagination: events.pagination };
}

function calendarVisibility(value) {
  if (value !== undefined && typeof value !== 'boolean') throw new ValidationError("Calendar visibility must be true or false");
  return value;
}

async function createAdmin({ client, user, body }) {
  const calendar = require('../db/repositories/calendar-events');
  const {calendarTimeZone, normalizeEntryFee} = require('../domain/calendar-events');
  const timeZone = calendarTimeZone(body.calendarTimeZone);
  const listed = calendarVisibility(body.showInCalendar);
  const context = await require('./calendar-events').tournamentCreationContext(client,user,body);
  const calendarEvent = context.event;
  const entryFee = Object.hasOwn(body, 'entryFee') ? normalizeEntryFee(body.entryFee) : calendarEvent?.entryFee;
  user = context.user;
  const slug = await tournamentSlug(body.slug || body.name, (candidate) =>
    tournamentsRepo.isSlugTaken(client, candidate)
  );
  const tournament = await tournamentsRepo.insert(
    client,
    {...normalizeNewTournament(body, user.id, slug), providerId:context.providerId}
  );
  if (calendarEvent) await calendar.link(client,calendarEvent.id,tournament.id,timeZone);
  Object.assign(tournament, await calendar.syncTournament(client,tournament,{
    event:calendarEvent,timeZone,entryFee,listed
  }));
  await audit(client, tournament, user, "create", { after: tournament });
  return { status: 201, body: { tournament: { ...tournamentSummaryView(tournament), registrationFields: tournament.registrationFields } } };
}

function assertEditableSetup(tournament) {
  if ([TOURNAMENT_STATUSES.COMPLETED, TOURNAMENT_STATUSES.CANCELLED].includes(tournament.status)) {
    throw new HttpError(409, "This tournament is read-only");
  }
}

// The number of rounds decides when a running tournament can be finished, so a
// change after start needs the organizer level. Rounds that already exist stay,
// including a rolled-back round whose pairings are kept as a draft.
async function assertRoundCountChange(client, tournament, user, count) {
  if (!canFinishTournament(user, tournament)) {
    throw new HttpError(403, "Only the organizer can change the number of rounds after start");
  }
  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const created = Math.max(0, Number(tournament.roundDraft?.roundNumber) || 0, ...rounds.map((round) => round.roundNumber));
  if (count < created) throw new HttpError(409, "The number of rounds cannot be lower than the number already created");
}

async function updateAdmin({ client, user, params, body }) {
  if (Object.hasOwn(body,"providerId") || Object.hasOwn(body,"provider_id")) throw new HttpError(403,"Tournament organization cannot be changed");
  if (Object.hasOwn(body, "ownerUserId") || Object.hasOwn(body, "owner_user_id")) throw new HttpError(403, "Tournament ownership cannot be changed here");
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
  if (body.expectedUpdatedAt && body.expectedUpdatedAt !== tournament.updatedAt) throw new HttpError(409, "Tournament was changed by another administrator. Reload its settings before saving.");
  const { expectedUpdatedAt, expectedEntryFee, calendarTimeZone:rawCalendarTimeZone, showInCalendar, ...changes } = body;
  const listed = calendarVisibility(showInCalendar);
  if (listed !== undefined && !tournamentPermissions(user,tournament).canManageCalendar) {
    throw new HttpError(403, "Only the organizer can change calendar visibility");
  }
  const calendar = require('../db/repositories/calendar-events');
  const {calendarTimeZone, normalizeEntryFee} = require('../domain/calendar-events');
  const hasFee = Object.hasOwn(changes, 'entryFee');
  if (hasFee && !canFinishTournament(user,tournament)) throw new HttpError(403, "Only the organizer can change the entry fee");
  const timeZone = Object.hasOwn(changes,'startsAt') || hasFee || listed !== undefined ? calendarTimeZone(rawCalendarTimeZone) : null;
  body = changes;
  const seasonChanged = Object.hasOwn(body, "seasonId") && normalizeSeasonId(body.seasonId) !== tournament.seasonId;
  if (seasonChanged && !user.isSuperAdmin) throw new HttpError(403, "Only the super administrator can change a tournament season");
  if (seasonChanged && !expectedUpdatedAt) throw new HttpError(409, "Reload the tournament before changing its season");
  const seasonOnly = user.isSuperAdmin && Object.keys(body).length > 0 && Object.keys(body).every(key => key === "seasonId");
  const calendarOnly = listed !== undefined && Object.keys(body).length === 0;
  if (!seasonOnly && !calendarOnly) assertEditableSetup(tournament);
  if (tournament.status === TOURNAMENT_STATUSES.IN_PROGRESS) {
    const allowed = new Set(["description", "rulesSummary", "rulesLink", "logoData", "startsAt", "tournamentRules", "venueAddress", "pairingMode", "tacOpChoice", "requireResultConfirmation", "checkInEnabled", "requireMatchTiebreakers", "swapLimit", "swapRequiredLosses", ...(tournament.format === TOURNAMENT_FORMATS.SWISS ? ["swissRoundCount"] : []), ...(user.isSuperAdmin ? ["seasonId"] : []), ...(tournament.participantMode === "team" ? ["captainPairingEnabled", "teamTiebreakerOrder"] : [])]);
    if (hasFee) allowed.add("entryFee");
    for (const key of Object.keys(body || {})) {
      if (!allowed.has(key)) throw new HttpError(409, "Tournament setup is locked after start");
    }
  }
  const patch = normalizeTournamentPatch(body, tournament);
  if ((Object.hasOwn(patch, "waitlistEnabled") && patch.waitlistEnabled !== tournament.waitlistEnabled ||
      tournament.waitlistEnabled && Object.hasOwn(patch, "registrationLimit") && patch.registrationLimit !== tournament.registrationLimit)
      && !canManageWaitlist(user, tournament)) {
    throw new HttpError(403, "Only the organizer or an administrator can manage the waitlist");
  }
  if (["participantMode", "teamSize", "factionCount", "customAllowed", "classifiedOnly", "factionDeadline"].some(key =>
      Object.hasOwn(patch, key) && patch[key] !== tournament[key])) {
    const pending = await waitlist.list(client, tournament.id);
    if (pending.length && ((patch.participantMode && patch.participantMode !== tournament.participantMode) ||
        (patch.teamSize && patch.teamSize !== tournament.teamSize))) {
      throw new HttpError(409, "Resolve waitlist entries before changing the tournament mode");
    }
    const updated = { ...tournament, ...patch };
    for (const { registration } of pending) {
      for (const entry of registration.members || [registration]) {
        normalizeFactions(entry, updated, {
          existing: entry.factions, allowEmpty: entry.isProxy || Boolean(updated.factionDeadline)
        });
      }
    }
  }
  const calendarFields = ['startsAt','name','venueMode','venueAddress','participantMode','teamSize','format','singleEliminationSize','registrationLimit','swissRoundCount'];
  const calendarChanged = calendarFields.some(key => Object.hasOwn(patch,key) && tournament[key] !== patch[key]);
  const event = hasFee || calendarChanged || listed !== undefined ? await calendar.findLinked(client,tournament.id) : null;
  if (event) Object.assign(tournament,{calendarTimeZone:event.timeZone,entryFee:event.entryFee,showInCalendar:event.isListed});
  const visibilityChanged = listed !== undefined && listed !== (event?.isListed ?? !tournament.startsAt);
  const entryFee = hasFee ? normalizeEntryFee(body.entryFee) : event?.entryFee;
  const feeChanged = hasFee && entryFee !== (event?.entryFee ?? null);
  if (feeChanged && expectedEntryFee !== undefined && expectedEntryFee !== (event?.entryFee ?? null)) {
    throw new HttpError(409, "Entry fee changed. Reload the tournament before saving.");
  }
  if (tournament.status === TOURNAMENT_STATUSES.IN_PROGRESS && Object.hasOwn(patch, "swissRoundCount") &&
      patch.swissRoundCount !== tournament.swissRoundCount) {
    await assertRoundCountChange(client, tournament, user, patch.swissRoundCount);
  }
  if (patch.approvedOpsId && patch.approvedOpsId !== tournament.approvedOpsId &&
      (tournament.roundDraft || (await roundsRepo.listByTournament(client, tournament.id)).length)) {
    throw new HttpError(409, "Remove the prepared round before changing the Approved Ops pack");
  }
  const resourceLimits = await require('../resources/quotas').limits(client, tournament.ownerUserId);
  require('../resources/quotas').check('tournamentRounds', resourceLimits.tournamentRounds, tournament.swissRoundCount || 0, patch.swissRoundCount || 0);
  if (!feeChanged && !visibilityChanged && require('../resources/audit').unchanged(tournament, patch)) {
    return { tournament: { ...tournamentSummaryView(tournament), registrationFields: tournament.registrationFields } };
  }
  if (tournament.participantMode === "team" && patch.teamSize && patch.teamSize !== tournament.teamSize) {
    const rosters = await require("../db/repositories/team-rosters").listByTournament(client, tournament.id);
    if (rosters.some(roster => !roster.isReserve && roster.status !== "withdrawn")) throw new HttpError(409, "Remove registered rosters before changing the roster size");
  }
  if (!patch.classifiedOnly && patch.customAllowed === false && tournament.customAllowed && await hasRegisteredCustomTeams(client, tournament.id)) {
    throw new HttpError(409, "Change registered Studio teams before disabling custom teams");
  }
  if (patch.factionDeadline === null && tournament.factionDeadline &&
      pendingFactionCount(tournament, await participantsRepo.listByTournament(client, tournament.id))) {
    throw new HttpError(409, "Choose a faction for every TBD player before disabling TBD");
  }
  const enablingClassified = patch.classifiedOnly && !tournament.classifiedOnly;
  const loweringLimit = patch.factionCount && patch.factionCount < (tournament.factionCount || 1);
  if (enablingClassified || loweringLimit) {
    const entries = tournament.participantMode === "team"
      ? (await require("../db/repositories/team-rosters").listByTournament(client, tournament.id, { includeWithdrawn: false }))
        .flatMap(roster => roster.members.filter(member => !member.endedAt))
      : (await participantsRepo.listByTournament(client, tournament.id)).filter(isListedParticipant);
    if (enablingClassified && entries.some(entry => registeredFactions(entry).some(team => !isClassifiedKillTeam(team)))) {
      throw new HttpError(409, "Replace all Non-Classified and Studio teams in existing registrations first");
    }
    if (loweringLimit && entries.some(entry => registeredFactions(entry).length > patch.factionCount)) {
      throw new HttpError(409, "Faction count cannot be lower than the number already registered by a player");
    }
  }
  if (patch.registrationLimit && patch.registrationLimit !== tournament.registrationLimit) {
    const entries = tournament.participantMode === "team"
      ? await require("../db/repositories/team-rosters").listByTournament(client, tournament.id)
      : await participantsRepo.listByTournament(client, tournament.id);
    const count = entries.filter((entry) => !["withdrawn", "removed"].includes(entry.status)).length;
    if (patch.registrationLimit < count) throw new HttpError(409, "Registration limit cannot be lower than the number already registered");
  }
  const preparationFields = ["proxyMatch", "pairingMode", "format", "participantMode", "teamSize", "pairingType", "swissRoundCount", "singleEliminationSize", "venueMode"];
  const preparationChanged = preparationFields.some((key) => Object.hasOwn(patch, key) && patch[key] !== tournament[key]);
  if (preparationChanged) {
    await clearPreparedRounds(client, tournament);
  }
  // Calendar-only edits also advance the revision used by other open editors.
  if ((feeChanged || visibilityChanged) && !Object.keys(patch).length) patch.startsAt = tournament.startsAt;
  const updated = await tournamentsRepo.update(client, tournament.id, patch);
  if (patch.tacOpChoice === false && tournament.tacOpChoice !== false) {
    await client.query(`DELETE FROM game_pre_match WHERE NOT revealed AND game_id IN (
      SELECT game_id FROM tournament_matches WHERE tournament_id = $1
      UNION ALL
      SELECT link.game_id FROM tournament_team_match_games link
      JOIN tournament_team_matches tm ON tm.id = link.team_match_id WHERE tm.tournament_id = $1
    )`, [tournament.id]);
  }
  if (calendarChanged || feeChanged || visibilityChanged) {
    const keepZone = event && (updated.venueMode === 'irl' || updated.startsAt === tournament.startsAt);
    Object.assign(updated, await calendar.syncTournament(client,updated,{
      previous:tournament, event, entryFee, listed, timeZone:keepZone ? event.timeZone : timeZone
    }));
  }
  if (tournament.participantMode === "team" && Object.hasOwn(patch, "captainPairingEnabled")) {
    await client.query(`UPDATE tournament_team_matches SET captain_pairing_enabled = $2,
      phase = CASE WHEN $2 THEN 'awaiting_roll' ELSE 'environment_selection' END, updated_at = NOW()
      WHERE tournament_id = $1 AND phase IN ('awaiting_roll', 'environment_selection')
      AND attacker_roster_id IS NULL AND pairings IS NULL AND roll_history = '[]'::jsonb
      AND pairing_history = '[]'::jsonb AND resolution IS NULL`, [tournament.id, patch.captainPairingEnabled]);
  }
  await audit(client, updated, user, "update", { before: tournament, after: updated });
  if (seasonChanged) {
    // Statistics join each game to its tournament, so changing this reference
    // moves every existing result without rewriting scores, dates or ratings.
    await audit(client, updated, user, "season_changed", {
      before: { seasonId: tournament.seasonId }, after: { seasonId: updated.seasonId }
    });
  }
  return { tournament: { ...tournamentSummaryView(updated), registrationFields: updated.registrationFields }, preparationChanged };
}

async function deleteAdmin({ client, user, params }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (!canDeleteTournament(user, tournament)) {
    throw new HttpError(403, tournament.status === TOURNAMENT_STATUSES.COMPLETED
      ? "Only the super administrator can delete a completed tournament"
      : "Only the organizer can delete this tournament");
  }
  if (tournament.participantMode === "team") {
    const teamTournaments = require("./team-tournaments");
    const deletedGames = await teamTournaments.deleteTournamentGames(client, tournament.id);
    await revertGameEloDeltas(client, deletedGames);
    const removed = await tournamentsRepo.remove(client, tournament.id);
    await recalculateRatingsAfter(client, deletedGames);
    await teamTournaments.recalculateTeamRatings(client);
    return { ok: true, tournament: tournamentSummaryView(removed), deletedGames: deletedGames.length };
  }
  const matches = await matchesRepo.listByTournament(client, tournament.id);
  // Remove metadata before its canonical games. Otherwise ON DELETE SET NULL
  // temporarily leaves a completed match without a result and violates its guard.
  await client.query('DELETE FROM tournament_matches WHERE tournament_id=$1', [tournament.id]);
  const deletedGames = await gamesRepo.removeBySourceIds(
    client,
    "tournament_match",
    matches.map((match) => match.id)
  );
  await revertGameEloDeltas(client, deletedGames);
  // A match rated before matches had games holds no place in the game history,
  // so taking its Elo back moves the opening ratings: replay the whole history.
  const withoutGame = matches.filter((match) => !match.gameId);
  await revertGameEloDeltas(client, withoutGame);
  const removed = await tournamentsRepo.remove(client, tournament.id);
  if (withoutGame.some((match) => match.elo)) await recalculateCompletedGameRatings(client);
  else await recalculateRatingsAfter(client, deletedGames);
  return {
    ok: true,
    tournament: tournamentSummaryView(removed),
    deletedGames: deletedGames.length
  };
}

async function publishAdmin({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (tournament.status !== TOURNAMENT_STATUSES.DRAFT) {
    throw new HttpError(409, "Only draft tournaments can be published");
  }
  validatePublishable(tournament);
  const status =
    body.status === TOURNAMENT_STATUSES.REGISTRATION_CLOSED || registrationExpired(tournament)
      ? TOURNAMENT_STATUSES.REGISTRATION_CLOSED
      : TOURNAMENT_STATUSES.REGISTRATION_OPEN;
  const updated = await tournamentsRepo.update(client, tournament.id, {
    status,
    publishedAt: nowIso()
  });
  await audit(client, updated, user, "publish", { before: tournament, after: updated });
  if (status === TOURNAMENT_STATUSES.REGISTRATION_CLOSED) {
    if (updated.participantMode === "team") {
      await require("./team-tournaments").reseedRosters(client, updated, user, "roster_seeds_regenerate_on_registration_close");
    } else {
      await regenerateTournamentSeeds(client, updated, user, "seeds_regenerate_on_registration_close");
    }
  }
  return { tournament: tournamentSummaryView(updated) };
}

async function setRegistration({ client, user, params, status, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (
    ![TOURNAMENT_STATUSES.REGISTRATION_OPEN, TOURNAMENT_STATUSES.REGISTRATION_CLOSED].includes(
      tournament.status
    )
  ) {
    throw new HttpError(409, "Registration can be changed only before tournament start");
  }
  if (status === TOURNAMENT_STATUSES.REGISTRATION_OPEN && registrationExpired(tournament)) {
    throw new HttpError(409, "Change or clear the expired registration deadline before reopening");
  }
  if (status === TOURNAMENT_STATUSES.REGISTRATION_OPEN) await clearPreparedRounds(client, tournament, body?.expectedFirstRoundId);
  const updated = await tournamentsRepo.update(client, tournament.id, { status });
  await audit(client, updated, user, `registration_${status}`, { before: tournament, after: updated });
  if (
    status === TOURNAMENT_STATUSES.REGISTRATION_CLOSED &&
    tournament.status !== TOURNAMENT_STATUSES.REGISTRATION_CLOSED
  ) {
    if (updated.participantMode === "team") {
      await require("./team-tournaments").reseedRosters(client, updated, user, "roster_seeds_regenerate_on_registration_close");
    } else {
      await regenerateTournamentSeeds(client, updated, user, "seeds_regenerate_on_registration_close");
    }
  }
  return { tournament: tournamentSummaryView(updated) };
}

// Run inside a transaction. Multiple tournament processes may share the same queue.
async function closeDueRegistration(client) {
  const { rows: [due] } = await client.query(`
    SELECT id FROM tournaments
    WHERE status = 'registration_open' AND registration_deadline <= now()
    ORDER BY registration_deadline, id LIMIT 1 FOR UPDATE SKIP LOCKED`);
  if (!due) return false;
  await setRegistration({ client, params: due, user: null, status: TOURNAMENT_STATUSES.REGISTRATION_CLOSED });
  return true;
}

function withRegistrationStatus(handlerStatus) {
  return (ctx) => setRegistration({ ...ctx, status: handlerStatus });
}

async function participantAddRound(client, tournament, source) {
  if (tournament.participantMode === "team") {
    throw new HttpError(409, "Register a roster for this team tournament");
  }
  if (tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS) return null;
  if (source === "self_join") throw new HttpError(409, "Registration is closed after tournament start");
  if (tournament.format !== TOURNAMENT_FORMATS.SWISS) {
    throw new HttpError(409, "Late placement is available only for Swiss tournaments");
  }
  const round = (await roundsRepo.listByTournament(client, tournament.id)).at(-1);
  if (tournament.roundDraft || round?.status !== ROUND_STATUSES.ACTIVE) {
    throw new HttpError(409, "Late placement requires an active Swiss round");
  }
  return round;
}

async function assertParticipantCapacityAllowed(client, tournament, additionalCount = 1, { confirmed = false, entries } = {}) {
  const participants = entries || await participantsRepo.listByTournament(client, tournament.id);
  const registeredCount = participants.filter(isListedParticipant).length;
  if (tournament.format === TOURNAMENT_FORMATS.SWISS) {
    if (registeredCount + additionalCount > SWISS_ENTRY_LIMITS.max) throw new HttpError(409, "Registration limit reached");
    const quotas = require('../resources/quotas'), limits = await quotas.limits(client, tournament.ownerUserId);
    // Withdrawn/removed entries retain history and still consume storage.
    // Repeated removal must not make unlimited fresh participant rows possible.
    const seats = participants.filter(participant => !participant.proxySeatId && participant.source !== "round_proxy").length;
    quotas.check('tournamentParticipants', limits.tournamentParticipants, seats, seats + additionalCount);
  }
  if (!confirmed && tournament.registrationLimit && registeredCount + additionalCount > tournament.registrationLimit) {
    throw new HttpError(409, "Registration limit reached");
  }
  if (tournament.format !== TOURNAMENT_FORMATS.SINGLE_ELIMINATION) return;
  if (tournament.status === TOURNAMENT_STATUSES.IN_PROGRESS) return;
  const bracketSize = Number(tournament.singleEliminationSize || 8);
  const competitiveCount = participants.filter((participant) =>
    [PARTICIPANT_STATUSES.JOINED, PARTICIPANT_STATUSES.ACTIVE].includes(participant.status)
  ).length;
  if (competitiveCount + additionalCount > bracketSize) {
    throw new HttpError(
      409,
      `Single elimination bracket is limited to ${bracketSize} participants`
    );
  }
}

async function createParticipant(client, tournament, user, body, source, bulkWaitlist = null) {
  const round = await participantAddRound(client, tournament, source);
  const waiting = bulkWaitlist || await waitlist.identities(client, tournament.id);
  let entries;
  let queue = false;
  if (source === "self_join" && tournament.waitlistEnabled && tournament.registrationLimit) {
    entries = await participantsRepo.listByTournament(client, tournament.id);
    const participants = entries.filter(isListedParticipant);
    const nameKey = participantNameKey(normalizeParticipantName(body.displayName || body.name || user.name));
    if (participants.some(p => p.userId === user.id || p.displayNameKey === nameKey)) {
      throw new HttpError(409, "Participant already exists");
    }
    // A cancellation must not let the next applicant bypass the existing queue.
    queue = waiting.length > 0 || participants.length >= tournament.registrationLimit;
  }
  if (!bulkWaitlist && !queue) await assertParticipantCapacityAllowed(client, tournament, 1, { entries });
  const registrationAnswers = source === "self_join" || Object.hasOwn(body, "registrationAnswers")
    ? registrationAnswerSnapshot(tournament.registrationFields, body.registrationAnswers)
    : [];
  let registrationContact = null;
  if (source === "self_join" && Object.hasOwn(body, "registrationContact")) {
    if (typeof body.registrationContact !== "string" || /[\u0000\p{Cs}]/u.test(body.registrationContact)) {
      throw new ValidationError("Enter valid text for Contact details");
    }
    registrationContact = requiredProfileText(body.registrationContact, "Contact details", 80);
  }
  const linkedUser = await participantLinkedUser(client, user, body, source);
  const factions = normalizeFactions(body, tournament, {
    allowEmpty: source === "self_join" ? canDeferFaction(tournament) : !round || !tournament.factionDeadline,
    approved: await registrationCatalog(client, tournament, [body])
  });
  const displayName = normalizeParticipantName(body.displayName || body.name || linkedUser?.name);
  if (await participantsRepo.findProxyOwner(client, tournament.id, linkedUser?.id, participantNameKey(displayName))) {
    throw new HttpError(409, "Return this player through their proxy");
  }
  const entry = {
    userId: linkedUser?.id || null, displayName, displayNameKey: participantNameKey(displayName),
    faction: factions[0] || "", factions, factionRules: normalizeFactionRules(body.factionRules),
    registrationAnswers, registrationContact, source
  };
  waitlist.assertAvailable(waiting, [entry.userId], entry.displayNameKey);
  if (queue) return waitlist.add(client, tournament, entry);
  return insertParticipant(client, tournament, user, entry, round);
}

async function insertParticipant(client, tournament, user, entry, round) {
  const status = round ? PARTICIPANT_STATUSES.PENDING_PLACEMENT : PARTICIPANT_STATUSES.JOINED;
  const seed = (await participantsRepo.maxSeed(client, tournament.id)) + 1;
  let participant;
  try {
    participant = await participantsRepo.insert(client, { ...entry, tournamentId: tournament.id, status, seed });
  } catch (err) {
    if (err.code === "23505") throw new HttpError(409, "Participant already exists");
    throw err;
  }
  if (round) return pairNewParticipant(client, tournament, user, round, participant);
  await clearPreparedRounds(client, tournament);
  return participant;
}

async function pairNewParticipant(client, tournament, user, round, participant) {
  // The tournament lock serializes additions. Use join order, independent of seeding.
  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const matches = await matchesRepo.listByRound(client, round.id);
  const waiting = participants.find(player => player.id !== participant.id &&
    player.status === PARTICIPANT_STATUSES.PENDING_PLACEMENT && !participantHasGeneratedMatch(player.id, matches));
  if (!waiting) return participant;

  const usedTables = new Set(matches.map(match => match.tableId).filter(Boolean));
  const tables = await ensureTablesForPairings(client, tournament, usedTables.size + 1);
  const table = tables.find(item => !usedTables.has(item.id));
  const plan = { participantAId: waiting.id, participantBId: participant.id, tableId: table?.id ?? null };
  const activated = await saveActivePairings(client, user, { tournament, round, participants, matches, tables }, [plan]);
  return activated.find(player => player.id === participant.id);
}

async function participantLinkedUser(client, user, body, source) {
  if (source === "self_join") return user;
  if (!body.userId) return null;
  const userId = requirePositiveIntId(body.userId, 400, "Invalid participant user");
  const linkedUser = await usersRepo.findById(client, userId);
  if (!linkedUser) throw new HttpError(404, "Participant user not found");
  return linkedUser;
}

async function join({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (tournament.status !== TOURNAMENT_STATUSES.REGISTRATION_OPEN || registrationExpired(tournament)) {
    throw new HttpError(409, "Registration is not open");
  }
  const participant = await createParticipant(
    client,
    tournament,
    user,
    body,
    "self_join"
  );
  if (participant.waitlistEntry) {
    await audit(client, tournament, user, "waitlist_join", { entityType: "waitlist", entityId: participant.waitlistEntry.id });
    return participant;
  }
  await audit(client, tournament, user, "participant_join", {
    entityType: "participant",
    entityId: participant.id,
    after: participant
  });
  return { participant: registrationForViewer(participant, user) };
}

async function leaveWaitlist({ client, user, params }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  const entry = await waitlist.take(client, tournament, params.entryId, user, false);
  await audit(client, tournament, user, "waitlist_withdraw", {
    entityType: "waitlist", entityId: Number(params.entryId), metadata: { name: entry.displayName || entry.name }
  });
  return { withdrawn: true };
}

async function promoteWaitlistEntry({ client, user, params, body = {} }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  const entry = await waitlist.take(client, tournament, params.entryId, user, true);
  const confirmed = body.confirmOverLimit === true;
  const metadata = { waitlistId: Number(params.entryId), confirmed };
  if (tournament.participantMode === "team") {
    return require("./team-tournaments").promoteRoster(client, tournament, user, entry, metadata);
  }
  await assertParticipantCapacityAllowed(client, tournament, 1, { confirmed });
  if (!await usersRepo.findById(client, entry.userId)) throw new HttpError(409, "Participant user not found");
  if (await participantsRepo.findProxyOwner(client, tournament.id, entry.userId, entry.displayNameKey)) {
    throw new HttpError(409, "Return this player through their proxy");
  }
  const round = await participantAddRound(client, tournament, "waitlist");
  if (round && tournament.factionDeadline && !entry.factions.length) {
    throw new HttpError(409, "Choose at least one faction");
  }
  const participant = await insertParticipant(client, tournament, user, entry, round);
  await audit(client, tournament, user, "waitlist_promote", { entityType: "participant", entityId: participant.id, after: participant, metadata });
  return { participant: registrationForViewer(participant, user) };
}

async function withdraw({ client, user, params }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (
    ![TOURNAMENT_STATUSES.DRAFT, TOURNAMENT_STATUSES.REGISTRATION_OPEN, TOURNAMENT_STATUSES.REGISTRATION_CLOSED].includes(
      tournament.status
    )
  ) {
    throw new HttpError(409, "Withdraw is allowed only before tournament start");
  }
  const participant = await participantsRepo.findByTournamentUser(client, tournament.id, user.id, {
    forUpdate: true
  });
  if (!participant) throw new HttpError(404, "Participant not found");
  await clearPreparedRounds(client, tournament);
  const updated = await participantsRepo.update(client, participant.id, {
    status: PARTICIPANT_STATUSES.WITHDRAWN,
    withdrawnAt: nowIso()
  });
  await audit(client, tournament, user, "participant_withdraw", {
    entityType: "participant",
    entityId: participant.id,
    before: participant,
    after: updated
  });
  return { participant: registrationForViewer(updated, user) };
}

async function addParticipant({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  assertEditableSetup(tournament);
  const participant = await createParticipant(client, tournament, user, body, "admin_manual");
  await audit(client, tournament, user, "participant_add", {
    entityType: "participant",
    entityId: participant.id,
    after: participant
  });
  return { status: 201, body: { participant: registrationForViewer(participant, user) } };
}

async function bulkParticipants({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  assertEditableSetup(tournament);
  if (tournament.status === TOURNAMENT_STATUSES.IN_PROGRESS) {
    throw new HttpError(409, "Bulk add is available only before tournament start");
  }
  const names = String(body.names || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!names.length) throw new ValidationError("Paste at least one participant name");
  const quotaLimits = await require('../resources/quotas').limits(client, tournament.ownerUserId);
  require('../resources/quotas').check('tournamentBulk', quotaLimits.tournamentBulk, 0, names.length);
  await assertParticipantCapacityAllowed(client, tournament, names.length);

  const waiting = await waitlist.identities(client, tournament.id);
  const participants = [];
  const seen = new Set();
  for (const rawName of names) {
    const displayName = normalizeParticipantName(rawName);
    const key = participantNameKey(displayName);
    if (seen.has(key)) throw new HttpError(409, "Duplicate participant name in bulk list");
    seen.add(key);
    participants.push(
      await createParticipant(client, tournament, null, { displayName }, "admin_bulk", waiting)
    );
  }
  await audit(client, tournament, user, "participant_bulk_add", { after: participants });
  return { status: 201, body: { participants: participants.map(p => registrationForViewer(p, user)) } };
}

async function updateParticipant({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  assertEditableSetup(tournament);
  const participantId = requirePositiveIntId(params.participantId, 404, "Participant not found");
  const participant = await participantsRepo.lockById(client, participantId);
  if (!participant || participant.tournamentId !== tournament.id) {
    throw new HttpError(404, "Participant not found");
  }
  const patch = {};
  if (Object.hasOwn(body, "userId") || Object.hasOwn(body, "proxy")) {
    const updated = await require("./tournament-participant-replacement").replaceParticipant(
      client, tournament, participant, user, body);
    if (updated.userId !== participant.userId || updated.isProxy !== participant.isProxy) {
      await swapRounds.supersedeSelections(client, tournament, participant.id, null);
    }
    await clearPreparedRounds(client, tournament);
    await audit(client, tournament, user, "participant_replace", {
      entityType: "participant", entityId: participant.id, before: participant, after: updated,
      metadata: { tournamentPointsPreserved: true, personalHistoryPreserved: true }
    });
    return { participant: registrationForViewer(updated, user) };
  }
  if (participant.isProxy || participant.proxySeatId) throw new HttpError(409, "This registration is held by a proxy");
  if (Object.prototype.hasOwnProperty.call(body, "displayName")) {
    if (tournament.status === TOURNAMENT_STATUSES.IN_PROGRESS) {
      throw new HttpError(409, "Participant names are locked after start");
    }
    const displayName = normalizeParticipantName(body.displayName);
    patch.displayName = displayName;
    patch.displayNameKey = participantNameKey(displayName);
    waitlist.assertAvailable(await waitlist.identities(client, tournament.id), [], patch.displayNameKey);
    if (await participantsRepo.findProxyOwner(client, tournament.id, null, patch.displayNameKey)) {
      throw new HttpError(409, "Return this player through their proxy");
    }
  }
  if (Object.hasOwn(body, "faction") || Object.hasOwn(body, "factions")) {
    patch.factions = normalizeFactions(body, tournament, {
      allowEmpty: !tournament.startedAt || !tournament.factionDeadline,
      existing: registeredFactions(participant), approved: await registrationCatalog(client, tournament, [body])
    });
    patch.faction = patch.factions[0] || "";
    if (JSON.stringify(patch.factions) !== JSON.stringify(registeredFactions(participant))) {
      await swapRounds.supersedeSelections(client, tournament, participant.id, null);
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, "factionRules")) {
    patch.factionRules = normalizeFactionRules(body.factionRules);
  }
  const updated = await participantsRepo.update(client, participant.id, patch);
  await clearPreparedRounds(client, tournament);
  await audit(client, tournament, user, "participant_update", {
    entityType: "participant",
    entityId: participant.id,
    before: participant,
    after: updated
  });
  return { participant: registrationForViewer(updated, user) };
}

function pairingIsEditable(match) {
  return !match.isBye && [MATCH_STATUSES.ACTIVE, MATCH_STATUSES.NOT_READY].includes(match.status) &&
    !match.pendingResult && !match.result && !match.elo && !match.completedAt && !match.submittedByUserId &&
    !match.winnerParticipantId && !match.matchPoints;
}

async function matchResetContext(client, user, params, forUpdate = false) {
  const tournament = await requireTournament(client, params.id, { forUpdate });
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
  if (tournament.participantMode === "team" || tournament.format !== TOURNAMENT_FORMATS.SWISS ||
      tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS || tournament.roundDraft) {
    throw new HttpError(409, "Only results in a running individual Swiss tournament can be reset");
  }
  const matchId = requirePositiveIntId(params.matchId, 404, "Tournament match not found");
  const match = forUpdate ? await matchesRepo.lockById(client, matchId) : await matchesRepo.findById(client, matchId);
  if (!match || match.tournamentId !== tournament.id) throw new HttpError(404, "Tournament match not found");
  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const round = rounds.at(-1);
  if (match.roundId !== round?.id || round.status === ROUND_STATUSES.NOT_READY) {
    throw new HttpError(409, "A result cannot be reset after a later round has been generated");
  }
  if (match.isBye || (match.doubleForfeit && !match.judgeDoubleForfeit) ||
      ![MATCH_STATUSES.COMPLETED, MATCH_STATUSES.PENDING_CONFIRMATION].includes(match.status)) {
    throw new HttpError(409, "This match has no submitted result to reset");
  }
  const participants = await participantsRepo.listByTournament(client, tournament.id, { forUpdate });
  const games = await gamesForResultRemoval(client, match, forUpdate);
  const revision = require("node:crypto").createHash("sha256")
    .update(JSON.stringify({ tournament: [tournament.id, tournament.updatedAt], round, match, participants, games })).digest("hex");
  return { tournament, round, match, participants, games, revision };
}

async function gamesForResultRemoval(client, match, forUpdate) {
  const { rows } = await client.query(`SELECT id FROM games WHERE source_type = 'tournament_match'
    AND source_id = $1 ORDER BY id${forUpdate ? " FOR UPDATE" : ""}`, [match.id]);
  const games = await gamesRepo.listByIds(client, rows.map(row => row.id));
  if (match.gameId && !games.some(game => game.id === match.gameId)) {
    throw new HttpError(409, "Tournament game link changed. Refresh the match before resetting it");
  }
  return games;
}

async function removeMatchGames(client, match, games) {
  await gamesRepo.removeBySourceIds(client, "tournament_match", [match.id]);
  await revertGameEloDeltas(client, games.length ? games : [match]);
  if (games.length) await recalculateRatingsAfter(client, games);
  else if (match.elo) await recalculateCompletedGameRatings(client);
}

async function previewMatchResetAdmin({ client, user, params }) {
  const { round, match, participants, revision } = await matchResetContext(client, user, params);
  return { revision, roundId: round.id,
    match: roundSetupView({ ...round, matches: [match] }, [], participants).matches[0] };
}

async function resetMatchResultAdmin({ client, user, params, body = {} }) {
  const { tournament, round, match, participants, games, revision } = await matchResetContext(client, user, params, true);
  if (body.expectedRevision !== revision) throw new HttpError(409, "Match changed. Reopen the reset confirmation and try again");
  if (body.confirmResultsReset !== true || Object.keys(body).some(key => !["expectedRevision", "confirmResultsReset"].includes(key))) {
    throw new ValidationError("Confirm removal of this match result before resetting it");
  }
  const available = new Set(participants.filter(isMatchSeat).map(participant => participant.id));
  const participantAId = available.has(match.participantAId) ? match.participantAId : null;
  const participantBId = available.has(match.participantBId) ? match.participantBId : null;
  // Clear the outcome before removing its game: historical identities can differ
  // from the current seat, and FK updates must not reinterpret the old winner.
  let updated = await matchesRepo.update(client, match.id, {
    participantAId, participantBId, participantSnapshots: {},
    status: participantAId && participantBId ? MATCH_STATUSES.ACTIVE : MATCH_STATUSES.NOT_READY,
    winnerParticipantId: null, pendingResult: null, result: null, matchPoints: null,
    elo: null, gameId: null, submittedByUserId: null, completedAt: null
  });
  await removeMatchGames(client, match, games);
  if (updated.status === MATCH_STATUSES.ACTIVE) {
    const { participantA, participantB } = requireMatchParticipants(updated, participants);
    await ensureTournamentGame(client, tournament, updated, participantA, participantB);
    updated = await matchesRepo.findById(client, match.id);
  }
  await roundsRepo.update(client, round.id, { status: ROUND_STATUSES.ACTIVE, completedAt: null });
  await audit(client, tournament, user, "match_result_reset", {
    entityType: "match", entityId: match.id, before: { match, games }, after: updated,
    metadata: { roundId: round.id, roundNumber: round.roundNumber }
  });
  return fullView(client, tournament, user, { includeAudit: true });
}

async function requireUnplayedGames(client, matches) {
  if (!matches.length) return;
  // Legacy data can contain more than one game for a source. Protect every
  // linked result before deleting unplayed games, not just the current game_id.
  const { rows } = await client.query(`SELECT status, pending_result, result, elo FROM games
    WHERE source_type = 'tournament_match' AND source_id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
  [matches.map(match => match.id)]);
  if (rows.some(game => game.status !== "open" || game.pending_result || game.result || game.elo)) {
    throw new HttpError(409, "A linked game has changed. Refresh the round before editing pairings");
  }
  for (const match of matches) {
    if (!pairingIsEditable(match)) throw new HttpError(409, "A submitted result must be resolved before changing its pairing");
    if (!match.gameId) continue;
    const game = await gamesRepo.lockById(client, match.gameId);
    if (!game || game.sourceType !== "tournament_match" || Number(game.sourceId) !== match.id ||
        game.status !== "open" || game.pendingResult || game.result || game.elo) {
      throw new HttpError(409, "A linked game has changed. Refresh the round before editing pairings");
    }
  }
}

async function removeParticipant({ client, user, params, body = {} }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
  assertEditableSetup(tournament);
  const participantId = requirePositiveIntId(params.participantId, 404, "Participant not found");
  const participant = await participantsRepo.lockById(client, participantId);
  if (!participant || participant.tournamentId !== tournament.id) {
    throw new HttpError(404, "Participant not found");
  }
  if (!isListedParticipant(participant)) throw new HttpError(409, "Participant has already left the tournament");
  const identity = body.expectedIdentity;
  if (identity && (identity.userId !== participant.userId || identity.displayName !== participant.displayName ||
      identity.isProxy !== Boolean(participant.isProxy))) {
    throw new HttpError(409, "Participant changed. Refresh the participant list before removing them");
  }
  const changedMatches = [];
  let related = [];
  if (tournament.status === TOURNAMENT_STATUSES.IN_PROGRESS) {
    const matches = await matchesRepo.listByTournament(client, tournament.id);
    if (tournament.participantMode === "team" || (tournament.format !== TOURNAMENT_FORMATS.SWISS && (
      participant.status !== PARTICIPANT_STATUSES.PENDING_PLACEMENT ||
      participantHasGeneratedMatch(participant.id, matches)
    ))) {
      throw new HttpError(409, "Participants with generated matches cannot be removed after start");
    }
    if (!identity && participantHasGeneratedMatch(participant.id, matches)) {
      throw new HttpError(409, "Participant changed. Refresh the participant list before removing them");
    }
    related = matches.filter(match => matchParticipantIds(match).includes(participant.id) &&
      match.status !== MATCH_STATUSES.COMPLETED);
    const latest = (await roundsRepo.listByTournament(client, tournament.id)).at(-1);
    if (related.some(match => match.roundId !== latest?.id)) {
      throw new HttpError(409, "Only pairings in the latest round can be changed");
    }
    await requireUnplayedGames(client, related);
  }
  // Deleting a proxy leaves the human removed. Keep the original seat in
  // unplayed pairings and freeze actual proxy opponents in completed games.
  if (participant.isProxy) {
    const owner = (await participantsRepo.lockByTournament(client, tournament.id)).find(p => p.proxySeatId === participant.id);
    if (owner) await require("./tournament-participant-replacement").replaceParticipant(
      client, tournament, participant, user, {}, owner.id);
    await swapRounds.supersedeSelections(client, tournament, participant.id, null);
  }
  if (related.length) {
    await gamesRepo.removeBySourceIds(client, "tournament_match", related.map(match => match.id));
    const removed = new Set((await participantsRepo.listByTournament(client, tournament.id))
      .filter(p => p.status === PARTICIPANT_STATUSES.REMOVED).map(p => p.id));
    removed.add(participant.id);
    for (const match of related) {
      // Keep both seats until the organizer actually reassigns the pairing.
      const both = removed.has(match.participantAId) && removed.has(match.participantBId);
      const updated = await matchesRepo.update(client, match.id, {
        gameId: null, status: both ? "double_forfeit" : MATCH_STATUSES.NOT_READY,
        ...(both ? { completedAt: nowIso(), matchPoints: { [match.participantAId]: 0, [match.participantBId]: 0 } } : {})
      });
      changedMatches.push({ before: match, after: updated });
    }
  }
  const updated = await participantsRepo.update(client, participant.id, {
    status: PARTICIPANT_STATUSES.REMOVED,
    removedAt: nowIso()
  });
  const closed = changedMatches.find(change => change.after.doubleForfeit);
  if (closed) await syncSwiss(client, tournament, user, closed.after);
  await clearPreparedRounds(client, tournament);
  await audit(client, tournament, user, "participant_remove", {
    entityType: "participant",
    entityId: participant.id,
    before: participant,
    after: updated,
    metadata: { changedMatches }
  });
  return { participant: registrationForViewer(updated, user), doubleForfeit: Boolean(closed) };
}

async function restoreParticipant({ client, user, params, body = {} }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
  assertEditableSetup(tournament);
  const id = requirePositiveIntId(params.participantId, 404, "Participant not found");
  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const player = participants.find(p => p.id === id);
  if (!player) throw new HttpError(404, "Participant not found");
  if (player.isProxy || player.status !== PARTICIPANT_STATUSES.REMOVED || !player.removedAt || body.expectedRemovedAt !== player.removedAt) {
    throw new HttpError(409, "Removal changed. Refresh the participant list before restoring this player");
  }
  for (const faction of registeredFactions(player)) assertClassifiedTeam(tournament, faction);
  if (player.proxySeatId) {
    const seat = participants.find(p => p.id === player.proxySeatId && p.isProxy);
    if (!seat) throw new HttpError(409, "Removal changed. Refresh the participant list before restoring this player");
    const updated = await require("./tournament-participant-replacement").replaceParticipant(
      client, tournament, seat, user, {}, player.id);
    await swapRounds.supersedeSelections(client, tournament, seat.id, null);
    await clearPreparedRounds(client, tournament);
    await audit(client, tournament, user, "participant_restore", {
      entityType: "participant", entityId: seat.id, before: seat, after: updated, metadata: { removedId: player.id }
    });
    return { participant: registrationForViewer(updated, user) };
  }
  if (tournament.format !== TOURNAMENT_FORMATS.SWISS || tournament.participantMode === "team" ||
      tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS || tournament.roundDraft) {
    throw new HttpError(409, "Players can only return to a running individual Swiss tournament");
  }
  const matches = await matchesRepo.listByTournament(client, tournament.id);
  if (!player.placedAt && !participantHasGeneratedMatch(id, matches)) {
    throw new HttpError(409, "Only players who entered the draw can return to their seat");
  }
  const listed = participants.filter(isListedParticipant);
  if ((tournament.registrationLimit && listed.length >= tournament.registrationLimit) ||
      (tournament.format === TOURNAMENT_FORMATS.SWISS && listed.length >= SWISS_ENTRY_LIMITS.max)) throw new HttpError(409, "Registration limit reached");
  if (participants.some(p => (isListedParticipant(p) || p.proxySeatId) &&
      (p.displayNameKey === player.displayNameKey || (player.userId && p.userId === player.userId)))) {
    throw new HttpError(409, "Player or display name already participates in this tournament");
  }
  const seed = listed.some(p => p.seed === player.seed) ? Math.max(...listed.map(p => p.seed)) + 1 : player.seed;
  const updated = await participantsRepo.update(client, id, { status: PARTICIPANT_STATUSES.ACTIVE, removedAt: null, seed });
  // Once the next draw exists, the old result is final. Never displace a
  // substitute or change a submitted game when a seat returns to the field.
  const latest = (await roundsRepo.listByTournament(client, tournament.id)).at(-1);
  const match = matches.find(m => m.roundId === latest?.id && matchParticipantIds(m).includes(id) &&
    ((m.doubleForfeit && !m.judgeDoubleForfeit) || (m.status === MATCH_STATUSES.NOT_READY && pairingIsEditable(m))));
  const changedMatches = [];
  if (match) {
    const opponentId = match.participantAId === id ? match.participantBId : match.participantAId;
    const ready = participants.some(p => p.id === opponentId &&
      (p.status === PARTICIPANT_STATUSES.ACTIVE || p.source === "round_proxy"));
    const after = await matchesRepo.update(client, match.id, {
      status: ready ? MATCH_STATUSES.ACTIVE : MATCH_STATUSES.NOT_READY, matchPoints: null, completedAt: null
    });
    if (ready) {
      const { participantA, participantB } = requireMatchParticipants(after, participants);
      await ensureTournamentGame(client, tournament, after, participantA, participantB);
    }
    if (match.doubleForfeit) await roundsRepo.update(client, latest.id, { status: ROUND_STATUSES.ACTIVE, completedAt: null });
    changedMatches.push({ before: match, after });
  }
  await audit(client, tournament, user, "participant_restore", {
    entityType: "participant", entityId: id, before: player, after: updated, metadata: { changedMatches }
  });
  return { participant: registrationForViewer(updated, user) };
}

async function activePairingsContext(client, user, params, forUpdate = false) {
  const tournament = await requireTournament(client, params.id, { forUpdate });
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
  if (tournament.participantMode === "team" || tournament.format !== TOURNAMENT_FORMATS.SWISS) {
    throw new HttpError(409, "Active round editing is available for individual Swiss tournaments");
  }
  if (tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS || tournament.roundDraft) {
    throw new HttpError(409, "Tournament has no active round to edit");
  }
  const roundId = requirePositiveIntId(params.roundId, 404, "Round not found");
  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const round = rounds.find(item => item.id === roundId);
  if (!round) throw new HttpError(404, "Round not found");
  if (round.id !== rounds.at(-1)?.id || round.status !== ROUND_STATUSES.ACTIVE) {
    throw new HttpError(409, "Only the latest active round can be edited");
  }
  const participants = await participantsRepo.listByTournament(client, tournament.id, { forUpdate });
  const matches = await matchesRepo.listByRound(client, round.id);
  const tables = await tablesRepo.listByTournament(client, tournament.id);
  const revision = require("node:crypto").createHash("sha256")
    .update(JSON.stringify({ round, participants, matches })).digest("hex");
  return { tournament, round, participants, matches, tables, revision };
}

async function updateRoundDeadlineAdmin({ client, user, params, body = {} }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
  const roundId = requirePositiveIntId(params.roundId, 404, "Round not found");
  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const round = rounds.find(item => item.id === roundId);
  if (!round) throw new HttpError(404, "Round not found");
  if (tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS || round.status !== ROUND_STATUSES.ACTIVE ||
      round.id !== rounds.filter(item => item.status === ROUND_STATUSES.ACTIVE).at(-1)?.id) throw new HttpError(409, "Only the current active round can be edited");
  if (!Object.hasOwn(body, "endsAt")) throw new ValidationError("Provide the round deadline");
  const previous = round.metadata?.endsAt ?? null;
  if (body.expectedEndsAt !== previous) throw new HttpError(409, "Round deadline changed. Reopen the editor");
  const deadline = roundDeadlinePatch(tournament, body);
  await roundsRepo.update(client, round.id, { metadata: { ...round.metadata, ...deadline } });
  await audit(client, tournament, user, "round_deadline_edit", {
    entityType: "round", entityId: round.id, before: { endsAt: previous }, after: deadline
  });
  return deadline;
}

function activePairingParticipants(participants, editable, locked) {
  const occupied = new Set(locked.flatMap(matchParticipantIds));
  const assigned = new Set(editable.flatMap(matchParticipantIds));
  const statuses = [PARTICIPANT_STATUSES.ACTIVE, PARTICIPANT_STATUSES.JOINED, PARTICIPANT_STATUSES.PENDING_PLACEMENT];
  return participants.filter(player => isListedParticipant(player) && !occupied.has(player.id) &&
    (statuses.includes(player.status) || assigned.has(player.id)));
}

async function getActivePairingsAdmin({ client, user, params }) {
  const { round, participants, matches, tables, revision } = await activePairingsContext(client, user, params);
  const editable = matches.filter(pairingIsEditable);
  const locked = matches.filter(match => !pairingIsEditable(match));
  const available = activePairingParticipants(participants, editable, locked);
  const eligible = new Set(available.map(p => p.id));
  const slots = editable.map(m => ({ ...m,
    participantAId: eligible.has(m.participantAId) ? m.participantAId : null,
    participantBId: eligible.has(m.participantBId) || participantById(participants, m.participantBId)?.source === "round_proxy"
      ? m.participantBId : null
  }));
  return {
    activePairings: true, revision,
    round: roundSetupView({ ...round, mission: round.metadata?.mission, matches: slots }, tables, participants),
    lockedMatches: roundSetupView({ ...round, matches: locked }, tables, participants).matches,
    participants: available.map(p => registrationForViewer(p, user)),
    tables: tables.map(tournamentTableView)
  };
}

async function updateActivePairingsAdmin({ client, user, params, body = {} }) {
  const context = await activePairingsContext(client, user, params, true);
  const { tournament, round, participants, matches, tables, revision } = context;
  if (body.expectedRevision !== revision) throw new HttpError(409, "Round changed. Reopen the pairing editor and try again");
  if (!Array.isArray(body.matchups) || body.matchups.length > 128 ||
      Object.keys(body).some(key => !["matchups", "expectedRevision", "endsAt", "mission", "removedMatchIds"].includes(key))) {
    throw new ValidationError("Provide the editable round pairings");
  }
  const roundPatch = roundDeadlinePatch(tournament, body);
  if (Object.hasOwn(body, "mission")) {
    const input = body.mission;
    const fields = ["critOp", "killzone", "layout"];
    if (!input || typeof input !== "object" || Array.isArray(input) ||
        Object.entries(input).some(([key, value]) => !fields.includes(key) ||
          (value !== null && typeof value !== "string" && !(key === "layout" && Number.isInteger(value) && value > 0)))) {
      throw new ValidationError("Invalid pairing fields");
    }
    const previous = round.metadata?.mission || {};
    const mission = normalizeRoundMission({ ...previous, ...input }, tournament);
    if (tournament.venueMode === "irl" && mission.layout && !mission.killzone) {
      throw new ValidationError("Choose a valid Killzone");
    }
    if (fields.some(key => (mission[key] || "") !== (previous[key] || ""))) {
      roundPatch.mission = mission;
    }
  }
  const editable = matches.filter(pairingIsEditable);
  const locked = matches.filter(match => !pairingIsEditable(match));
  const eligible = new Set(activePairingParticipants(participants, editable, locked).map(player => player.id));
  const removedIds = body.removedMatchIds ?? [];
  if (!Array.isArray(removedIds) || removedIds.length > editable.length) throw new ValidationError("Invalid removed pairings");
  const removed = new Set(removedIds.map(id => requirePositiveIntId(id, 400, "Invalid removed pairing")));
  const deletions = editable.filter(match => removed.has(match.id));
  if (deletions.length !== removedIds.length) throw new ValidationError("Only editable pairings can be removed");
  const seen = new Set();
  const seenMatches = new Set(removed);
  const plans = body.matchups.map(input => {
    if (!input || typeof input !== "object" || Object.keys(input).some(key =>
      !["matchId", "participantAId", "participantBId", "tableId"].includes(key))) {
      throw new ValidationError("Invalid pairing fields");
    }
    const optionalId = value => value === "" || value === null || value === undefined
      ? null : requirePositiveIntId(value, 400, "Invalid pairing identifier");
    const matchId = optionalId(input.matchId);
    const previous = matchId ? editable.find(match => match.id === matchId) : null;
    if (matchId && (!previous || seenMatches.has(matchId))) throw new ValidationError("Include each editable match exactly once");
    if (matchId) seenMatches.add(matchId);
    const participantAId = optionalId(input.participantAId);
    const participantBId = optionalId(input.participantBId);
    const proxy = participantById(participants, previous?.participantBId)?.source === "round_proxy";
    if (proxy && participantBId !== previous.participantBId) {
      throw new ValidationError("The proxy pairing changed. Generate pairings again");
    }
    for (const id of [participantAId, proxy ? null : participantBId].filter(Boolean)) {
      if (!eligible.has(id)) throw new ValidationError("Pairing uses an unavailable tournament participant");
      if (seen.has(id)) throw new ValidationError("Each player can appear only once in the round");
      seen.add(id);
    }
    const tableId = tournament.venueMode === "irl" ? optionalId(input.tableId) : null;
    if (tableId && !tables.some(table => table.id === tableId)) throw new ValidationError("Pairing uses an unknown table");
    // Saving an unchanged empty slot (e.g. a table edit) keeps its removed player.
    const keepA = previous && !participantAId && participantBId && previous.participantBId === participantBId && !eligible.has(previous.participantAId);
    const keepB = previous && !participantBId && participantAId && previous.participantAId === participantAId && !eligible.has(previous.participantBId);
    return { previous, participantAId: keepA ? previous.participantAId : participantAId,
      participantBId: keepB ? previous.participantBId : participantBId, tableId };
  });
  if (seenMatches.size !== editable.length) throw new ValidationError("Include each editable match exactly once");
  const retainedPlayers = editable.filter(match => !removed.has(match.id)).flatMap(matchParticipantIds);
  if (retainedPlayers.some(id => eligible.has(id) && !seen.has(id))) {
    throw new ValidationError("Reassign both players or remove their pairing");
  }
  if (!locked.length && !plans.some(plan => plan.participantAId || plan.participantBId)) {
    throw new ValidationError("The round must contain at least one pairing");
  }
  pairingWarnings.assertUniquePhysicalTables([...locked, ...plans].map(match =>
    pairingWarnings.individual({ ...match, roundNumber: round.roundNumber }, participants, tables)), tournament.venueMode);
  plans.push(...deletions.map(previous => ({ previous, participantAId: null, participantBId: null, tableId: null })));
  await saveActivePairings(client, user, context, plans, roundPatch);
  return fullView(client, tournament, user, { includeAudit: true, includePrivate: true });
}

async function saveActivePairings(client, user, { tournament, round, participants, matches, tables }, plans, roundPatch = {}) {
  const metadata = { ...round.metadata, ...roundPatch };
  const mapChanged = ["killzone", "layout"].some(key =>
    (metadata.mission?.[key] || "") !== (round.metadata?.mission?.[key] || ""));
  function assignedMission(previous, tableId) {
    if (previous?.tableId === tableId && !mapChanged) {
      if (!roundPatch.mission) return previous.mission;
      // A physical table may have been reconfigured since the draw.
      return parseKillzone({ ...previous.mission, critOp: metadata.mission.critOp }, opsForGame(tournament).critOpOptions);
    }
    return missionForMatch(tournament, tables.find(table => table.id === tableId), metadata.mission || {});
  }
  const listed = new Set(participants.filter(isMatchSeat).map(p => p.id));
  const changed = plans.filter(plan => !plan.previous ||
    plan.previous.participantAId !== plan.participantAId || plan.previous.participantBId !== plan.participantBId ||
    plan.previous.tableId !== plan.tableId || (!plan.participantAId && !plan.participantBId));
  await requireUnplayedGames(client, changed.map(plan => plan.previous).filter(Boolean));
  const replacedIds = changed.map(plan => plan.previous?.id).filter(Boolean);
  await gamesRepo.removeBySourceIds(client, "tournament_match", replacedIds);
  if (roundPatch.mission) {
    // The assignment also changes for locked pairings. Never recreate their games or rewrite submitted results.
    const retained = matches.filter(match => !match.isBye && !replacedIds.includes(match.id));
    await matchesRepo.updateRoundMissions(client, round.id, retained.map(match => ({
      id: match.id, mission: assignedMission(match, match.tableId)
    })));
  }
  let position = Math.max(0, ...matches.map(match => match.bracketPosition || 0));
  for (const plan of changed) {
    const { previous, participantAId, participantBId, tableId } = plan;
    if (!participantAId && !participantBId) {
      if (previous) await matchesRepo.remove(client, previous.id);
      continue;
    }
    const mission = assignedMission(previous, tableId);
    const patch = { participantAId, participantBId, tableId, mission, participantSnapshots: {},
      gameId: null, status: listed.has(participantAId) && listed.has(participantBId) ? MATCH_STATUSES.ACTIVE : MATCH_STATUSES.NOT_READY };
    const match = previous ? await matchesRepo.update(client, previous.id, patch) : await matchesRepo.insert(client, {
      ...patch, tournamentId: tournament.id, roundId: round.id, roundNumber: round.roundNumber,
      bracketPosition: ++position, isBye: false
    });
    if (match.status === MATCH_STATUSES.ACTIVE) {
      const { participantA, participantB } = requireMatchParticipants(match, participants);
      await ensureTournamentGame(client, tournament, match, participantA, participantB);
    }
  }
  if (tournament.proxyMatch && changed.some(plan => plan.previous && !plan.participantAId && !plan.participantBId)) {
    await participantsRepo.removeUnusedRoundProxies(client, tournament.id);
  }
  const assigned = new Set(plans.flatMap(matchParticipantIds));
  const newcomers = [];
  const placedAt = nowIso();
  for (const player of participants) {
    if (player.status !== PARTICIPANT_STATUSES.PENDING_PLACEMENT || !assigned.has(player.id)) continue;
    newcomers.push(await participantsRepo.update(client, player.id, { status: PARTICIPANT_STATUSES.ACTIVE, placedAt }));
  }
  if (newcomers.length) {
    metadata.activatedParticipantIds = [...new Set([...activatedParticipantIdsForRound(round, participants), ...newcomers.map(player => player.id)])];
  }
  const after = await matchesRepo.listByRound(client, round.id);
  const completed = after.length > 0 && after.every(match => match.status === MATCH_STATUSES.COMPLETED);
  await roundsRepo.update(client, round.id, {
    status: completed ? ROUND_STATUSES.COMPLETED : ROUND_STATUSES.ACTIVE,
    completedAt: completed ? nowIso() : null,
    metadata
  });
  await audit(client, tournament, user, "round_pairings_edit", {
    entityType: "round", entityId: round.id,
    before: { matches, mission: round.metadata?.mission }, after: { matches: after, mission: metadata.mission }
  });
  return newcomers;
}

function competitiveSeedParticipants(participants) {
  return participants.filter((item) => ["joined", "active"].includes(item.status));
}

function currentSeedOrder(participants) {
  return [...competitiveSeedParticipants(participants)].sort((a, b) => {
    const aSeed = Number.isInteger(a.seed) && a.seed > 0 ? a.seed : Number.MAX_SAFE_INTEGER;
    const bSeed = Number.isInteger(b.seed) && b.seed > 0 ? b.seed : Number.MAX_SAFE_INTEGER;
    return aSeed - bSeed || a.id - b.id;
  });
}

async function persistSeedOrder(client, tournament, user, active, ids, eventType) {
  const updated = [];
  for (let index = 0; index < ids.length; index += 1) {
    const participant = active.find((item) => item.id === ids[index]);
    updated.push(
      participant.seed === index + 1
        ? participant
        : await participantsRepo.update(client, participant.id, { seed: index + 1 })
    );
  }
  await clearPreparedRounds(client, tournament);
  await audit(client, tournament, user, eventType, {
    before: active.map((participant) => ({ id: participant.id, seed: participant.seed })),
    after: updated.map((participant) => ({ id: participant.id, seed: participant.seed }))
  });
  return updated;
}

async function regenerateTournamentSeeds(client, tournament, user, eventType = "seeds_regenerate") {
  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const active = competitiveSeedParticipants(participants);
  const ids = currentSeedOrder(active).map((participant) => participant.id);
  return persistSeedOrder(client, tournament, user, active, ids, eventType);
}

function assertSeedsEditable(tournament) {
  if (tournament.status === TOURNAMENT_STATUSES.IN_PROGRESS) {
    throw new HttpError(409, "Seeds are locked after start");
  }
  assertEditableSetup(tournament);
}

async function updateSeeds({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  assertSeedsEditable(tournament);
  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const active = competitiveSeedParticipants(participants);
  const ids = Array.isArray(body.participantIds)
    ? body.participantIds.map((id) => requirePositiveIntId(id, 400, "Invalid seed order"))
    : [];
  if (ids.length !== active.length) throw new ValidationError("Seed order must include every active participant");
  const activeIds = new Set(active.map((item) => item.id));
  if (new Set(ids).size !== ids.length || ids.some((id) => !activeIds.has(id))) {
    throw new ValidationError("Seed order must include every active participant once");
  }
  const updated = await persistSeedOrder(client, tournament, user, active, ids, "seeds_update");
  return { participants: updated.map(p => registrationForViewer(p, user)) };
}

async function regenerateSeeds({ client, user, params }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  assertSeedsEditable(tournament);
  const updated = await regenerateTournamentSeeds(client, tournament, user);
  return { participants: updated.map(p => registrationForViewer(p, user)) };
}

function assertTablesAvailable(tournament) {
  if (tournament.venueMode !== "irl" && tournament.participantMode !== "team") {
    throw new HttpError(409, "Tables are available only for In Real Life tournaments");
  }
  if (tournament.participantMode === "team" && tournament.teamTablesLocked) {
    throw new HttpError(409, "Team tables are locked for this tournament");
  }
}

async function requireTournamentTable(client, tournament, id) {
  const tableId = requirePositiveIntId(id, 404, "Table not found");
  const table = await tablesRepo.lockById(client, tableId);
  if (!table || table.tournamentId !== tournament.id) throw new HttpError(404, "Table not found");
  return table;
}

async function addTableAdmin({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  assertEditableSetup(tournament);
  assertTablesAvailable(tournament);
  const tableCount = Number((await client.query('SELECT count(*) AS count FROM tournament_tables WHERE tournament_id=$1', [tournament.id])).rows[0].count);
  const quotaLimits = await require('../resources/quotas').limits(client, tournament.ownerUserId);
  require('../resources/quotas').check('tournamentTables', quotaLimits.tournamentTables, tableCount, tableCount + 1);
  if (usesSharedTeamTables(tournament) && tableCount >= teamSizeFor(tournament)) {
    throw new ValidationError(`TTS WTC tournaments use exactly ${teamSizeFor(tournament)} shared tables`);
  }
  const payload = normalizeTablePayload(body);
  try {
    const table = await tablesRepo.insert(client, {
      tournamentId: tournament.id,
      ...payload
    });
    await audit(client, tournament, user, "table_add", {
      entityType: "table",
      entityId: table.id,
      after: table
    });
    return { status: 201, body: { table: tournamentTableView(table) } };
  } catch (err) {
    if (err.code === "23505") throw new HttpError(409, "Table number already exists");
    throw err;
  }
}

async function updateTableAdmin({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  assertEditableSetup(tournament);
  assertTablesAvailable(tournament);
  const table = await requireTournamentTable(client, tournament, params.tableId);
  const updated = await tablesRepo.update(client, table.id, normalizeTablePayload(body));
  if (tournament.participantMode === "team") {
    await clearPreparedRounds(client, tournament);
  } else {
    await updatePreparedTableMissions(client, tournament.id, updated);
  }
  await audit(client, tournament, user, "table_update", {
    entityType: "table",
    entityId: table.id,
    before: table,
    after: updated
  });
  return { table: tournamentTableView(updated) };
}

async function updatePreparedTableMissions(client, tournamentId, table) {
  const rounds = await roundsRepo.listByTournament(client, tournamentId);
  for (const round of rounds) {
    if (round.status !== ROUND_STATUSES.NOT_READY || round.startedAt) continue;
    const matches = await matchesRepo.listByRound(client, round.id);
    for (const match of matches) {
      if (match.tableId !== table.id || match.status !== MATCH_STATUSES.NOT_READY || match.isBye || match.gameId) continue;
      const critOp = match.mission?.critOp ?? round.metadata?.mission?.critOp ?? "";
      const mission = table.killzone || table.deployment || critOp
        ? { ...match.mission, killzone: table.killzone, layout: table.deployment, critOp }
        : null;
      await matchesRepo.update(client, match.id, { mission });
    }
  }
}

async function deleteTableAdmin({ client, user, params }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  assertEditableSetup(tournament);
  assertTablesAvailable(tournament);
  const table = await requireTournamentTable(client, tournament, params.tableId);
  const matches = await matchesRepo.listByTournament(client, tournament.id);
  if (matches.some((match) => match.tableId === table.id)) {
    throw new HttpError(409, "This table is already assigned to a tournament match");
  }
  const removed = await tablesRepo.remove(client, table.id);
  await audit(client, tournament, user, "table_delete", {
    entityType: "table",
    entityId: table.id,
    before: table,
    after: removed
  });
  return { table: tournamentTableView(removed) };
}

function roundSetupParticipantPool(participants) {
  return participants.filter((participant) => isListedParticipant(participant));
}

function firstRoundParticipantPool(participants) {
  return participants.filter((participant) =>
    [PARTICIPANT_STATUSES.JOINED, PARTICIPANT_STATUSES.ACTIVE, PARTICIPANT_STATUSES.PENDING_PLACEMENT].includes(participant.status)
  );
}

function roundSetupView(roundBlueprint, tables, participants) {
  const participantsById = new Map(participants.map(({ paid, ...participant }) => [participant.id, participant]));
  const tablesById = new Map(tables.map((table) => [table.id, table]));
  return {
    id: roundBlueprint.id || null,
    roundNumber: roundBlueprint.roundNumber,
    status: roundBlueprint.status,
    endsAt: roundBlueprint.endsAt ?? roundBlueprint.metadata?.endsAt ?? null,
    mission: roundBlueprint.mission || null,
    matches: (roundBlueprint.matches || []).map((match, index) => ({
      id: match.id || null,
      roundNumber: match.roundNumber || roundBlueprint.roundNumber,
      bracketPosition: match.bracketPosition || index + 1,
      status: match.status,
      isBye: Boolean(match.isBye),
      ...(match.isProxyMatch || participantsById.get(match.participantBId)?.source === "round_proxy" ? { isProxyMatch: true } : {}),
      doubleForfeit: Boolean(match.doubleForfeit),
      judgeDoubleForfeit: Boolean(match.judgeDoubleForfeit),
      participantAId: match.participantAId || null,
      participantBId: match.participantBId || null,
      participantA: matchParticipant(match, participantsById.get(match.participantAId)),
      participantB: matchParticipant(match, participantsById.get(match.participantBId)),
      tableId: match.tableId || null,
      table: tablesById.get(match.tableId) || null,
      mission: match.mission || null
    }))
  };
}

function pairingsCountForTables(roundBlueprint) {
  return (roundBlueprint.matches || []).filter(
    (match) => !match.isBye && matchParticipantIds(match).length > 0
  ).length;
}

function roundDraftSetupBody(draft, body = {}) {
  return {
    byeParticipantId: Object.hasOwn(body, "byeParticipantId") ? body.byeParticipantId : draft.byeParticipantId,
    endsAt: Object.hasOwn(body, "endsAt") ? body.endsAt : draft.endsAt,
    mission: Object.prototype.hasOwnProperty.call(body, "mission")
      ? body.mission
      : draft.mission || {},
    matchups: Array.isArray(body.matchups) ? body.matchups : draft.matchups || []
  };
}

async function prepareRolledBackRoundSetup(
  client,
  tournament,
  user,
  rounds,
  matches,
  participants,
  body = {},
  options = {}
) {
  const draft = tournament.roundDraft;
  const setupBody = roundDraftSetupBody(draft, body);
  if (tournament.format === TOURNAMENT_FORMATS.SWISS && !Object.hasOwn(draft, "byeParticipantId") &&
      setupBody.byeParticipantId == null) {
    const eligible = participants.filter(participant => (rounds.length
      ? [PARTICIPANT_STATUSES.ACTIVE, PARTICIPANT_STATUSES.PENDING_PLACEMENT]
      : [PARTICIPANT_STATUSES.JOINED, PARTICIPANT_STATUSES.ACTIVE, PARTICIPANT_STATUSES.PENDING_PLACEMENT]).includes(participant.status));
    if (eligible.length % 2 === 1 && setupBody.matchups.length === (eligible.length - 1) / 2) {
      const assigned = setupBody.matchups.flatMap(match => [match.participantAId, match.participantBId])
        .filter(id => id != null && id !== "").map(Number);
      const assignedIds = new Set(assigned);
      const missing = eligible.filter(participant => !assignedIds.has(participant.id));
      if (assigned.length !== eligible.length - 1 || assignedIds.size !== assigned.length || missing.length !== 1) {
        throw new HttpError(409, "The saved bye is ambiguous. Provide its recipient and complete pairings");
      }
      setupBody.byeParticipantId = missing[0].id;
    }
  }
  if (setupBody.byeParticipantId != null &&
      !roundSetupParticipantPool(participants).some(participant => participant.id === Number(setupBody.byeParticipantId))) {
    throw new HttpError(409, "The saved bye recipient is no longer available");
  }
  let roundBlueprint;

  if (tournament.format === TOURNAMENT_FORMATS.SWISS) {
    if (!rounds.length) {
      const preview = buildTournamentPreview(tournament, firstRoundParticipantPool(participants));
      roundBlueprint = preview.rounds[0];
    } else {
      const nextRoundNumber = assertNextSwissRoundAllowed(tournament, rounds, matches);
      roundBlueprint = await require('../resources/workers').run('swiss', { tournament, participants, matches, round: nextRoundNumber, bye: setupBody.byeParticipantId });
      roundBlueprint.generatedBy = `admin:${user.id}`;
    }
  } else {
    const existingRound = rounds.find((round) => round.id === Number(draft.roundId));
    if (!existingRound || existingRound.status !== ROUND_STATUSES.NOT_READY) {
      throw new HttpError(409, "The rolled-back bracket round is no longer available");
    }
    const existingMatches = matchesForRound(matches, existingRound);
    roundBlueprint = {
      id: existingRound.id,
      roundNumber: existingRound.roundNumber,
      status: ROUND_STATUSES.ACTIVE,
      mission: null,
      matches: existingMatches.map((match, index) => ({
        ...match,
        key: `existing-${match.id}`,
        bracketPosition: match.bracketPosition || index + 1,
        status: match.isBye ? MATCH_STATUSES.COMPLETED : MATCH_STATUSES.ACTIVE,
        completedAt: match.isBye ? nowIso() : null
      }))
    };
  }

  if (Number(roundBlueprint?.roundNumber) !== Number(draft.roundNumber)) {
    throw new HttpError(409, "The tournament has moved past the rolled-back round");
  }
  const byeIndex = roundBlueprint.matches.findIndex(match => match.isBye);
  if (byeIndex !== -1) {
    if (setupBody.byeParticipantId != null) {
      const byeId = Number(setupBody.byeParticipantId);
      roundBlueprint.matches[byeIndex] = { ...roundBlueprint.matches[byeIndex], participantAId: byeId, winnerParticipantId: byeId };
    }
    // Drafts created before bye slots were preserved have a compact array.
    if (!Array.isArray(body.matchups) && !Object.hasOwn(draft,'byeParticipantId') && setupBody.matchups.length === roundBlueprint.matches.length - 1) {
      setupBody.matchups = [...setupBody.matchups];
      setupBody.matchups.splice(byeIndex, 0, {});
    }
  }
  const setupRound = applyRoundSetupBody(
    roundBlueprint,
    roundSetupParticipantPool(participants),
    setupBody,
    tournament
  );
  const tables = await ensureTablesForPairings(client, tournament, pairingsCountForTables(setupRound));
  return {
    isFirstRound: !rounds.length,
    round: applyRoundMissionAndTables(tournament, setupRound, tables, matches, options),
    tables,
    restoredDraft: true
  };
}

function assertNextSwissRoundAllowed(tournament, rounds, matches) {
  const latestRound = rounds[rounds.length - 1];
  if (!latestRound || !roundIsComplete(latestRound, matches)) {
    throw new HttpError(409, "Finish all matches in the current Swiss round before generating the next round");
  }
  if (latestRound.roundNumber >= tournament.swissRoundCount) {
    throw new HttpError(409, "All Swiss rounds have already been generated");
  }
  const nextRoundNumber = latestRound.roundNumber + 1;
  if (rounds.some((round) => round.roundNumber === nextRoundNumber)) {
    throw new HttpError(409, "Next Swiss round has already been generated");
  }
  return nextRoundNumber;
}

function assertNextSingleEliminationRoundAllowed(rounds, matches) {
  const nextRound = rounds.find((round) => round.status === ROUND_STATUSES.NOT_READY);
  if (!nextRound) throw new HttpError(409, "There is no next bracket round to activate");

  const previousRound = rounds.find((round) => round.roundNumber === nextRound.roundNumber - 1);
  if (!previousRound || !roundIsComplete(previousRound, matches)) {
    throw new HttpError(409, "Finish the previous bracket round before activating the next round");
  }

  const nextMatches = matchesForRound(matches, nextRound);
  if (nextMatches.some((match) => !match.isBye && (!match.participantAId || !match.participantBId))) {
    throw new HttpError(409, "The next bracket round is waiting for winners from the previous round");
  }
  return { nextRound, nextMatches };
}

async function prepareFirstRoundSetup(client, tournament, rounds, matches, participants, body = {}, options = {}) {
  if (rounds.length) throw new HttpError(409, "First round has already been generated");
  const eligible = firstRoundParticipantPool(participants);
  const preview = buildTournamentPreview(tournament, eligible);
  const firstRound = preview.rounds[0];
  if (
    tournament.format === TOURNAMENT_FORMATS.SINGLE_ELIMINATION &&
    Array.isArray(body.matchups) &&
    body.matchups.length > firstRound.matches.length
  ) {
    throw new ValidationError("Single elimination cannot add extra pairings");
  }
  const setupRound = applyRoundSetupBody(firstRound, roundSetupParticipantPool(eligible), body, tournament);
  const tables = await ensureTablesForPairings(client, tournament, pairingsCountForTables(setupRound));
  const round = applyRoundMissionAndTables(tournament, setupRound, tables, matches, options);
  return {
    isFirstRound: true,
    round,
    tables,
    preview: {
      ...preview,
      rounds: [round, ...preview.rounds.slice(1)]
    }
  };
}

async function prepareNextRoundSetup(client, tournament, user, rounds, matches, participants, body = {}, options = {}) {
  if (tournament.roundDraft) {
    return prepareRolledBackRoundSetup(
      client,
      tournament,
      user,
      rounds,
      matches,
      participants,
      body,
      options
    );
  }
  if (!rounds.length) {
    return prepareFirstRoundSetup(client, tournament, rounds, matches, participants, body, options);
  }

  let roundBlueprint = null;
  if (tournament.format === TOURNAMENT_FORMATS.SWISS) {
    const nextRoundNumber = assertNextSwissRoundAllowed(tournament, rounds, matches);
    roundBlueprint = await require('../resources/workers').run('swiss', { tournament, participants, matches, round: nextRoundNumber, bye: body.byeParticipantId });
    roundBlueprint.generatedBy = `admin:${user.id}`;
  } else {
    const { nextRound, nextMatches } = assertNextSingleEliminationRoundAllowed(rounds, matches);
    if (Array.isArray(body.matchups) && body.matchups.length > nextMatches.length) {
      throw new ValidationError("Single elimination cannot add extra pairings");
    }
    roundBlueprint = {
      id: nextRound.id,
      roundNumber: nextRound.roundNumber,
      status: ROUND_STATUSES.ACTIVE,
      mission: null,
      matches: nextMatches.map((match, index) => ({
        ...match,
        key: `existing-${match.id}`,
        bracketPosition: match.bracketPosition || index + 1,
        status: match.isBye ? MATCH_STATUSES.COMPLETED : MATCH_STATUSES.ACTIVE,
        completedAt: match.isBye ? nowIso() : null
      }))
    };
  }

  const setupRound = applyRoundSetupBody(
    roundBlueprint,
    roundSetupParticipantPool(participants),
    body,
    tournament
  );
  const tables = await ensureTablesForPairings(client, tournament, pairingsCountForTables(setupRound));
  return {
    isFirstRound: false,
    round: applyRoundMissionAndTables(tournament, setupRound, tables, matches, options),
    tables
  };
}

async function previewRoundShuffleAdmin({ client, user, params, body = {} }) {
  const round = requirePositiveIntId(body.roundNumber, 400, "Invalid round number");
  const active = body.activeRoundId == null ? null : await activePairingsContext(client, user, {
    id: params.id, roundId: body.activeRoundId
  });
  const tournament = active?.tournament ?? await requireTournament(client, params.id);
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
  if (round < 2 || tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS) {
    throw new HttpError(409, "Only later rounds of a running tournament can be redrawn");
  }
  const changed = () => { throw new HttpError(409, "Round changed. Reopen the pairing editor and try again"); };
  if (active && (active.round.roundNumber !== round || active.revision !== body.expectedRevision)) changed();
  if (tournament.participantMode === "team") {
    // A rollback draft contains saved pairings. A fresh draw must ignore them.
    const preview = await require("./team-tournaments").previewNextRound(client, { ...tournament, roundDraft: null });
    if (preview.round.roundNumber !== round) changed();
    return { pairs: preview.round.matches.map(m => [m.rosterAId, m.rosterBId]) };
  }
  const matches = await matchesRepo.listByTournament(client, tournament.id);
  if (!active) {
    const rounds = await roundsRepo.listByTournament(client, tournament.id);
    if (tournament.format === TOURNAMENT_FORMATS.SINGLE_ELIMINATION) {
      const { nextRound, nextMatches } = assertNextSingleEliminationRoundAllowed(rounds, matches);
      if (nextRound.roundNumber !== round) changed();
      return { pairs: nextMatches.map(m => [m.participantAId, m.participantBId]) };
    }
    if (assertNextSwissRoundAllowed(tournament, rounds, matches) !== round) changed();
  }
  const ids = body.participantIds;
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > SWISS_ENTRY_LIMITS.max || ids.length % 2 ||
      ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    throw new ValidationError("Provide complete pairings with distinct players");
  }
  const pairingIds = new Set(ids);
  if (pairingIds.size !== ids.length) throw new ValidationError("Each player can appear only once in the round");
  if (active && active.matches.some(match => !pairingIsEditable(match) && matchParticipantIds(match).some(id => pairingIds.has(id)))) changed();
  const participants = active?.participants ?? await participantsRepo.listByTournament(client, tournament.id);
  const draw = await require("../resources/workers").run("swiss", {
    tournament, participants, matches: matches.filter(match => match.roundNumber < round), round, pairingIds
  });
  return { pairs: draw.matches.map(m => [m.participantAId, m.participantBId]) };
}

async function previewNextRoundAdmin({ client, user, params }) {
  const tournament = await requireTournament(client, params.id);
  if (![TOURNAMENT_STATUSES.REGISTRATION_CLOSED, TOURNAMENT_STATUSES.IN_PROGRESS].includes(tournament.status)) {
    throw new HttpError(409, "Close registration before preparing the first round");
  }
  if (tournament.participantMode === "team") {
    return require("./team-tournaments").previewNextRound(client, tournament, user);
  }
  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const matches = await matchesRepo.listByTournament(client, tournament.id);
  const participants = await participantsRepo.listByTournament(client, tournament.id);
  if (tournament.status === TOURNAMENT_STATUSES.REGISTRATION_CLOSED && rounds.length) {
    const first = requirePreparedFirstRound(rounds);
    const tables = await tablesRepo.listByTournament(client, tournament.id);
    return {
      round: roundSetupView({ ...first, mission: first.metadata?.mission || null, matches: matchesForRound(matches, first) }, tables, participants),
      tables: tables.map(tournamentTableView),
      prepared: true
    };
  }
  const { round, tables, restoredDraft = false } = await prepareNextRoundSetup(
    client,
    tournament,
    user,
    rounds,
    matches,
    participants,
    {},
    { allowTableConflicts: true }
  );
  return {
    round: roundSetupView(round, tables, participants),
    tables: tables.map(tournamentTableView),
    pairingHistory: { players: matches.map(match => pairingWarnings.individual(match, participants, tables)), teams: [] },
    restoredDraft,
    prepared: tournament.status === TOURNAMENT_STATUSES.REGISTRATION_CLOSED
  };
}

async function prepareProxySeat(client, tournament, round, participants) {
  const match = round.matches.find(m => m.isProxyMatch);
  if (!match) return;
  const proxy = await participantsRepo.insertRoundProxy(client, tournament.id, round.roundNumber);
  participants.push(proxy);
  match.participantBId = proxy.id;
}

async function persistPreview(client, tournament, preview) {
  const matchIdByKey = new Map();
  const createdRounds = [];
  const createdMatches = [];
  const participants = await participantsRepo.listByTournament(client, tournament.id);
  for (const roundBlueprint of preview.rounds) {
    await prepareProxySeat(client, tournament, roundBlueprint, participants);
    const matchPairingCount = roundBlueprint.matches.filter(
      (match) => !match.isBye && matchParticipantIds(match).length === 2
    ).length;
    const tables = await ensureTablesForPairings(client, tournament, matchPairingCount);
    const setupRound = applyRoundMissionAndTables(
      tournament,
      { ...roundBlueprint, matches: roundBlueprint.matches.map((match) => ({ ...match })) },
      tables,
      createdMatches
    );
    const round = await roundsRepo.insert(client, {
      tournamentId: tournament.id,
      roundNumber: setupRound.roundNumber,
      status: setupRound.status,
      metadata: { format: preview.format, mission: setupRound.mission || null, endsAt: setupRound.endsAt || null },
      startedAt: setupRound.status === ROUND_STATUSES.ACTIVE ? nowIso() : null
    });
    createdRounds.push(round);
    for (const matchBlueprint of setupRound.matches) {
      const match = await matchesRepo.insert(client, {
        ...matchBlueprint,
        tournamentId: tournament.id,
        roundId: round.id,
        sourceMatchAId: matchIdByKey.get(matchBlueprint.sourceA) || null,
        sourceMatchBId: matchIdByKey.get(matchBlueprint.sourceB) || null,
        completedAt: matchBlueprint.status === "completed" ? nowIso() : null
      });
      matchIdByKey.set(matchBlueprint.key, match.id);
      createdMatches.push(match);
      if (match.status === MATCH_STATUSES.ACTIVE && !match.isBye) {
        const { participantA, participantB } = requireMatchParticipants(match, participants);
        await ensureTournamentGame(client, tournament, match, participantA, participantB);
      }
    }
  }
  return { rounds: createdRounds, matches: createdMatches };
}

async function startAdmin({ client, user, params, body = {} }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (tournament.status !== TOURNAMENT_STATUSES.REGISTRATION_CLOSED) {
    throw new HttpError(409, "Registration must be closed before start");
  }
  validatePublishable(tournament);
  if (tournament.participantMode === "team") {
    return require("./team-tournaments").startTournament(client, tournament, user, body);
  }
  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const competitive = participants.filter((item) => item.status === PARTICIPANT_STATUSES.JOINED);
  buildTournamentPreview(tournament, competitive);
  const first = requirePreparedFirstRound(await roundsRepo.listByTournament(client, tournament.id));
  const matches = await matchesRepo.listByRound(client, first.id);
  pairingWarnings.assertUniquePhysicalTables(matches.map(match =>
    pairingWarnings.individual(match, participants)), tournament.venueMode);
  const eligibleIds = new Set(competitive.map((participant) => participant.id));
  for (const player of participants) if (player.source === "round_proxy") eligibleIds.add(player.id);
  if (!matches.length || matches.some((match) => matchParticipantIds(match).some((id) => !eligibleIds.has(id)))) {
    throw new HttpError(409, "Participants changed; generate the first round again");
  }
  await participantsRepo.setAllCompetitiveStatus(client, tournament.id, PARTICIPANT_STATUSES.ACTIVE);
  const updated = await tournamentsRepo.update(client, tournament.id, {
    status: TOURNAMENT_STATUSES.IN_PROGRESS,
    startedAt: nowIso()
  });
  await roundsRepo.update(client, first.id, {
    status: ROUND_STATUSES.ACTIVE,
    startedAt: updated.startedAt,
    metadata: { ...first.metadata, ...roundDeadlinePatch(tournament, body), activatedParticipantIds: [] }
  });
  for (const match of matches) {
    const status = match.isBye ? MATCH_STATUSES.COMPLETED
      : match.participantAId && match.participantBId ? MATCH_STATUSES.ACTIVE : MATCH_STATUSES.NOT_READY;
    const activated = await matchesRepo.update(client, match.id, {
      status, completedAt: match.isBye ? updated.startedAt : null,
      ...(match.isBye ? { matchPoints: matchPointsFor(match, match.winnerParticipantId) } : {})
    });
    if (status === MATCH_STATUSES.ACTIVE) {
      const { participantA, participantB } = requireMatchParticipants(activated, participants);
      await ensureTournamentGame(client, updated, activated, participantA, participantB);
    }
  }
  await audit(client, updated, user, "start", {
    before: tournament,
    after: updated,
    metadata: { firstRoundId: first.id, participantCount: competitive.length }
  });
  return fullView(client, updated, user, { includeAudit: true, includePrivate: true });
}

async function requireMatch(client, tournament, id) {
  const matchId = requirePositiveIntId(id, 404, "Tournament match not found");
  const match = await matchesRepo.lockById(client, matchId);
  if (!match || match.tournamentId !== tournament.id) {
    throw new HttpError(404, "Tournament match not found");
  }
  return match;
}

function participantById(participants, id) {
  return participants.find((participant) => participant.id === id) || null;
}

function requireMatchParticipants(match, participants) {
  const participantA = matchParticipant(match, participantById(participants, match.participantAId));
  const participantB = matchParticipant(match, participantById(participants, match.participantBId));
  if (!participantA || !participantB) throw new HttpError(409, "Both match participants are required");
  return { participantA, participantB };
}

function assertMatchParticipantUser(match, participantA, participantB, user, action) {
  if (![participantA.userId, participantB.userId].includes(user.id)) {
    throw new HttpError(403, `Only a match participant can ${action}`);
  }
}

function matchPointsFor(match, winnerParticipantId) {
  assertMatchWinner({ ...match, winnerParticipantId });
  if (match.isBye && winnerParticipantId) return { [winnerParticipantId]: 3 };
  const points = {};
  if (!winnerParticipantId) {
    points[match.participantAId] = 1;
    points[match.participantBId] = 1;
    return points;
  }
  points[match.participantAId] = winnerParticipantId === match.participantAId ? 3 : 0;
  points[match.participantBId] = winnerParticipantId === match.participantBId ? 3 : 0;
  return points;
}

function resultForTournament(tournament, result, confirmedBy) {
  return {
    ...result,
    confirmedBy,
    confirmedAt: confirmedBy ? nowIso() : null,
    challengeCredit: tournament.challengeCreditPolicy === "count" && !result.technical
  };
}

function assertCompletableResult(tournament, result, winnerParticipantId) {
  if (tournament.format === TOURNAMENT_FORMATS.SINGLE_ELIMINATION && !winnerParticipantId) {
    throw new ValidationError("Single elimination matches require a winner; enable Approved Ops tiebreakers");
  }
  if (result.winnerId && !winnerParticipantId) {
    throw new ValidationError("Result winner does not match tournament participants");
  }
}

async function ensureTournamentGame(client, tournament, match, participantA, participantB) {
  if (match.gameId) return gamesRepo.lockById(client, match.gameId);
  const game = await gamesRepo.insert(client, {
    challengeId: null,
    playerIds: [participantA.userId, participantB.userId].filter(Number.isInteger),
    sourceType: "tournament_match",
    sourceId: match.id,
    approvedOpsId: tournament.approvedOpsId,
    venueMode: tournament.venueMode,
    participants: [participantA, participantB].map((participant) => ({
      userId: participant.userId || null,
      tournamentParticipantId: participant.id,
      resultKey: participantResultKey(participant),
      displayNameSnapshot: participant.displayName || "Player",
      factionSnapshot: participant.faction || "",
      isProxy: Boolean(participant.isProxy)
    }))
  });
  await matchesRepo.update(client, match.id, { gameId: game.id });
  match.gameId = game.id;
  return game;
}

async function lockStandingsInputs(client, tournament) {
  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  await client.query("SELECT id FROM tournament_matches WHERE tournament_id=$1 ORDER BY id FOR UPDATE", [tournament.id]);
  const matches = await matchesRepo.listByTournament(client, tournament.id);
  return { participants, matches };
}

function recalculatedFinalResults(tournament, standings) {
  const previous = new Map((tournament.finalResults || []).map(row => [row.participantId, row]));
  return standings.map(row => ({
    ...previous.get(row.participant.id), ...finalResultFromStanding(row, row.rank)
  }));
}

async function recalculateStandingsAdmin({ client, user, params, body = {} }) {
  if (!canManageTournament(user, params.id)) throw new HttpError(403, "Tournament access required");
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (Object.hasOwn(body, "tiebreakerOrder")) {
    return applyStandingsTiebreakerOrder(client, tournament, user, body);
  }
  if (tournament.participantMode === "team") throw new HttpError(409, "This action is for individual tournaments");
  if (!["in_progress", "completed"].includes(tournament.status)) {
    throw new HttpError(409, "Start the tournament before recalculating standings");
  }
  const published = tournament.status === "completed" || Boolean(tournament.finalResults?.length);
  if (published && !canFinishTournament(user, tournament)) {
    throw new HttpError(403, "Only the organizer or an administrator can replace published places and podium awards");
  }
  if (published && body.replacePublished !== true) {
    throw new HttpError(409, "Confirm replacing published places and podium awards");
  }
  const { participants, matches } = await lockStandingsInputs(client, tournament);
  if (published) {
    assertStandingsRevision(tournament, buildStandings(participants, matches, tournament.tiebreakerOrder), body.standingsRevision);
  }
  const completed = matches.filter(match => match.status === "completed");
  if (!completed.length) throw new HttpError(409, "No completed matches to recalculate");
  const gameIds = completed.map(match => match.gameId).filter(Number.isInteger);
  const games = new Map((await gamesRepo.listByIds(client, gameIds)).map(game => [game.id, game]));
  const gameParticipants = await require("../db/repositories/game-participants").listByGameIds(client, gameIds);
  const { recalculateMatch } = require("../domain/tournaments/recalculate");
  const { isDeepStrictEqual } = require("node:util");
  // Build and validate the whole plan before changing any match. The route also
  // runs in one transaction under the same tournament lock as result submission.
  const repairs = completed.map(match => ({ match, patch: recalculateMatch(match, participants,
    games.get(match.gameId), gameParticipants.filter(p => p.gameId === match.gameId)) }))
    .filter(({ match, patch }) => Object.entries(patch).some(([key, value]) => !isDeepStrictEqual(match[key], value)));
  for (const { match, patch } of repairs) {
    if (tournament.format === "single_elimination" && patch.winnerParticipantId !== match.winnerParticipantId &&
        matches.some(child => (child.sourceMatchAId === match.id && child.participantAId !== patch.winnerParticipantId) ||
          (child.sourceMatchBId === match.id && child.participantBId !== patch.winnerParticipantId))) {
      throw new HttpError(409, `Match ${match.id}: correct the downstream elimination bracket before recalculating`);
    }
  }
  const before = { finalResults: tournament.finalResults, matches: repairs.map(({ match, patch }) =>
    ({ id: match.id, ...Object.fromEntries(Object.keys(patch).map(key => [key, match[key]])) })) };
  for (const { match, patch } of repairs) {
    await matchesRepo.update(client, match.id, patch);
    Object.assign(match, patch);
  }
  const standings = buildStandings(participants, matches, tournament.tiebreakerOrder);
  const finalResults = published ? recalculatedFinalResults(tournament, standings) : tournament.finalResults;
  const updated = await tournamentsRepo.update(client, tournament.id, { finalResults });
  if (published) {
    await require("../db/repositories/achievements").syncPodium(client, updated, user.id);
    await require("../db/repositories/leagues").syncTournamentIdentities(client, updated.id);
  }
  await audit(client, updated, user, "standings_recalculated", {
    entityType: "tournament", entityId: tournament.id, before,
    after: { finalResults, matches: repairs.map(({ match, patch }) => ({ id: match.id, ...patch })) },
    metadata: { repairedMatches: repairs.length, publishedPlacesReplaced: published }
  });
  return { ...await fullView(client, updated, user, { includeAudit: true }),
    recalculation: { repairedMatches: repairs.length, publishedPlacesReplaced: published } };
}

async function applyStandingsTiebreakerOrder(client, tournament, user, body) {
  const completed = tournament.status === TOURNAMENT_STATUSES.COMPLETED;
  if (completed) {
    if (!canChangeCompletedTiebreakers(user, tournament)) {
      if (tournament.pairingType === "wtc_doubles") throw new ValidationError("WTC Doubles uses fixed tiebreakers: individual wins, mean SOS, total VP, Tac Op");
      throw new HttpError(403, "Super administrator rights required");
    }
    if (body.replacePublished !== true) throw new HttpError(409, "Confirm replacing published places and podium awards");
  } else if (tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS || tournament.finalResults?.length) {
    throw new HttpError(409, "Start the tournament before recalculating standings");
  }
  if (body.expectedUpdatedAt && body.expectedUpdatedAt !== tournament.updatedAt) {
    throw new HttpError(409, "Tournament was changed by another administrator. Reload its settings before saving.");
  }
  const team = tournament.participantMode === "team";
  const field = team ? "teamTiebreakerOrder" : "tiebreakerOrder";
  if (!team && !Array.isArray(body.tiebreakerOrder)) {
    throw new ValidationError("Choose valid standings tiebreakers");
  }
  const order = team ? normalizeTeamTiebreakerOrder(body.tiebreakerOrder, tournament.pairingType)
    : normalizeTiebreakerOrder(body.tiebreakerOrder);
  const patch = { [field]: order };
  if (require("../resources/audit").unchanged(tournament, patch)) {
    return fullView(client, tournament, user, { includeAudit: true });
  }
  const before = { [field]: tournament[field] };
  if (completed) {
    // Validate the reviewed order first. Changing priorities never repairs games or replays Elo.
    before.finalResults = tournament.finalResults;
    if (team) {
      patch.finalResults = await require("./team-tournaments").reorderFinalStandings(client, tournament, order, body.standingsRevision);
    } else {
      const { participants, matches } = await lockStandingsInputs(client, tournament);
      assertStandingsRevision(tournament, buildStandings(participants, matches, tournament.tiebreakerOrder), body.standingsRevision);
      if (!matches.some(match => match.status === MATCH_STATUSES.COMPLETED)) throw new HttpError(409, "No completed matches to recalculate");
      patch.finalResults = recalculatedFinalResults(tournament, buildStandings(participants, matches, order));
    }
  }
  const updated = await tournamentsRepo.update(client, tournament.id, patch);
  if (completed) {
    await require("../db/repositories/achievements").syncPodium(client, updated, user.id);
    await require("../db/repositories/leagues").syncTournamentIdentities(client, updated.id);
  }
  await audit(client, updated, user, completed ? "standings_recalculated" : "update", {
    before, after: patch,
    ...(completed && { entityType: "tournament", entityId: tournament.id,
      metadata: { repairedMatches: 0, publishedPlacesReplaced: true, tiebreakerOrderChanged: true } })
  });
  return fullView(client, updated, user, { includeAudit: true });
}

async function exportAdmin({ client, params }) {
  const tournament = await requireTournament(client, params.id);
  if (tournament.participantMode === "team") throw new ValidationError("Excel export is available for individual tournaments only");
  const participants = await participantsRepo.listByTournament(client, tournament.id);
  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const matches = await matchesRepo.listByTournament(client, tournament.id);
  const tables = await tablesRepo.listByTournament(client, tournament.id);
  const people = await peopleForParticipants(client, participants);
  const { tournamentExportXlsx } = require("../domain/tournaments/export");
  const filename = `${tournament.name || "tournament"}-results.xlsx`;
  return {
    buffer: tournamentExportXlsx({ tournament, participants, rounds, matches, tables, people }),
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="tournament-${tournament.id}-results.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`
    }
  };
}

async function publishFinalStandingsAdmin({ client, user, params, body, requireStandingsRevision = false }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (!canFinishTournament(user, tournament)) throw new HttpError(403, "Only the organizer can finish this tournament");
  if (tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS) throw new HttpError(409, "Tournament is not in progress");
  const verify = requireStandingsRevision || Object.hasOwn(body || {}, "standingsRevision");
  if (tournament.participantMode === "team") {
    return require("./team-tournaments").publishFinalStandings(client, tournament, user,
      verify ? { expected: body?.standingsRevision } : null);
  }
  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const matches = await matchesRepo.listByTournament(client, tournament.id);

  if (!finalStandingsReady(tournament, rounds, matches)) {
    throw new HttpError(409, "Finish every tournament match before publishing final standings");
  }

  const standings = buildStandings(participants, matches, tournament.tiebreakerOrder);
  // The organizer publishes the table they reviewed. A result corrected meanwhile
  // must be seen before places and medals are fixed.
  if (verify) assertStandingsRevision(tournament, standings, body?.standingsRevision);
  const byParticipantId = new Map(standings.map((row) => [row.participant.id, row]));
  const participantIds = finalStandingsOrderFromBody(body, standings);
  // The normal form submits the calculated order, including players who share a place.
  const manualOrder = participantIds.some((id, index) => id !== standings[index].participant.id);
  const finalResults = participantIds.map((participantId, index) => {
    const row = byParticipantId.get(participantId);
    return finalResultFromStanding(row, manualOrder ? index + 1 : row.rank);
  });

  for (const participant of participants) {
    if (["active", "pending_placement"].includes(participant.status)) {
      await participantsRepo.update(client, participant.id, {
        status: PARTICIPANT_STATUSES.FINISHED
      });
    }
  }
  const updated = await tournamentsRepo.update(client, tournament.id, {
    status: TOURNAMENT_STATUSES.COMPLETED,
    completedAt: nowIso(),
    finalResults
  });
  await require("../db/repositories/achievements").syncPodium(client, updated, user.id);
  await require("../db/repositories/leagues").syncTournamentIdentities(client, updated.id);
  await audit(client, updated, user, "standings_publish", { after: updated, metadata: { finalResults } });
  return fullView(client, updated, user, { includeAudit: true });
}

async function syncSingleElimination(client, tournament, user, match, winnerParticipantId) {
  if (winnerParticipantId) {
    await participantsRepo.update(client, winnerParticipantId, {
      status: PARTICIPANT_STATUSES.ACTIVE
    });
  }

  if (!match.isBye && winnerParticipantId) {
    const loserId = match.participantAId === winnerParticipantId ? match.participantBId : match.participantAId;
    if (loserId) {
      await participantsRepo.update(client, loserId, {
        status: PARTICIPANT_STATUSES.ELIMINATED
      });
    }
  }

  let matches = await matchesRepo.listByTournament(client, tournament.id);
  const childMatches = matches.filter(
    (item) => item.sourceMatchAId === match.id || item.sourceMatchBId === match.id
  );
  for (const child of childMatches) {
    const patch =
      child.sourceMatchAId === match.id
        ? { participantAId: winnerParticipantId }
        : { participantBId: winnerParticipantId };
    const updatedChild = await matchesRepo.update(client, child.id, patch);
    if (
      updatedChild.status === MATCH_STATUSES.NOT_READY &&
      updatedChild.participantAId &&
      updatedChild.participantBId
    ) {
      const childRound = (await roundsRepo.listByTournament(client, tournament.id)).find(round => round.id === child.roundId);
      if (childRound?.status === ROUND_STATUSES.NOT_READY) {
        await swapRounds.changeRoundFactions(client, tournament.id, child.roundNumber);
        await roundsRepo.update(client, child.roundId, { status: ROUND_STATUSES.ACTIVE, startedAt: nowIso() });
      }
      await matchesRepo.update(client, child.id, {
        status: MATCH_STATUSES.ACTIVE
      });
      const activatedChild = await matchesRepo.findById(client, child.id);
      const participants = await participantsRepo.listByTournament(client, tournament.id);
      const { participantA, participantB } = requireMatchParticipants(activatedChild, participants);
      await ensureTournamentGame(client, tournament, activatedChild, participantA, participantB);
    }
  }

  matches = await matchesRepo.listByTournament(client, tournament.id);
  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  for (const round of rounds) {
    const roundMatches = matches.filter((item) => item.roundId === round.id);
    if (!roundMatches.length) continue;
    if (roundMatches.every((item) => item.status === MATCH_STATUSES.COMPLETED)) {
      if (round.status !== ROUND_STATUSES.COMPLETED) {
        await roundsRepo.update(client, round.id, {
          status: ROUND_STATUSES.COMPLETED,
          completedAt: nowIso()
        });
      }
      continue;
    }
    if (
      roundMatches.some((item) => item.status === MATCH_STATUSES.ACTIVE) &&
      round.status !== ROUND_STATUSES.ACTIVE
    ) {
      await roundsRepo.update(client, round.id, {
        status: ROUND_STATUSES.ACTIVE,
        startedAt: round.startedAt || nowIso()
      });
    }
  }

  return null;
}

async function persistSwissRound(client, tournament, roundBlueprint) {
  await swapRounds.changeRoundFactions(client, tournament.id, roundBlueprint.roundNumber);
  const round = await roundsRepo.insert(client, {
    tournamentId: tournament.id,
    roundNumber: roundBlueprint.roundNumber,
    status: roundBlueprint.status,
    generatedBy: roundBlueprint.generatedBy || "system",
    metadata: {
      ...(roundBlueprint.metadata || {}),
      format: "swiss",
      endsAt: roundBlueprint.endsAt || null,
      mission: roundBlueprint.mission || null
    },
    startedAt: nowIso()
  });
  const matches = [];
  const participants = await participantsRepo.listByTournament(client, tournament.id);
  await prepareProxySeat(client, tournament, roundBlueprint, participants);
  for (const matchBlueprint of roundBlueprint.matches) {
    const match = await matchesRepo.insert(client, {
        ...matchBlueprint,
        tournamentId: tournament.id,
        roundId: round.id,
        completedAt: matchBlueprint.status === MATCH_STATUSES.COMPLETED ? nowIso() : null
      });
    matches.push(match);
    if (match.status === MATCH_STATUSES.ACTIVE && !match.isBye) {
      const { participantA, participantB } = requireMatchParticipants(match, participants);
      await ensureTournamentGame(client, tournament, match, participantA, participantB);
    }
  }
  return { round, matches };
}

async function syncSwiss(client, tournament, user, match, participants) {
  const roundMatches = await matchesRepo.listByRound(client, match.roundId);
  if (roundMatches.some((item) => item.status !== MATCH_STATUSES.COMPLETED)) return null;

  await roundsRepo.update(client, match.roundId, {
    status: ROUND_STATUSES.COMPLETED,
    completedAt: nowIso()
  });

  if (match.roundNumber >= tournament.swissRoundCount) {
    await audit(client, tournament, user, "standings_ready", {
      metadata: { roundNumber: match.roundNumber }
    });
    return null;
  }

  await audit(client, tournament, user, "round_ready", {
    metadata: { roundNumber: match.roundNumber, nextRoundNumber: match.roundNumber + 1 }
  });
  return null;
}

function matchesForRound(matches, round) {
  return matches.filter((match) => match.roundId === round.id);
}

function roundIsComplete(round, matches) {
  const roundMatches = matchesForRound(matches, round);
  return roundMatches.length > 0 && roundMatches.every((match) => match.status === MATCH_STATUSES.COMPLETED);
}

async function assertCompletedMatchEditable(client, tournament, match) {
  if (match.judgeDoubleForfeit) throw new HttpError(409, "Reset the double forfeit before entering a result");
  if (match.doubleForfeit) throw new HttpError(409, "Restore the removed players before entering a result");
  if (match.status !== MATCH_STATUSES.COMPLETED) return false;

  const matches = await matchesRepo.listByTournament(client, tournament.id);
  if (tournament.format === TOURNAMENT_FORMATS.SWISS) {
    if (matches.some((item) => item.roundNumber > match.roundNumber)) {
      throw new HttpError(409, "This result is locked because a later Swiss round has already been generated");
    }
    return true;
  }

  const childMatches = matches.filter(
    (item) => item.sourceMatchAId === match.id || item.sourceMatchBId === match.id
  );
  if (childMatches.some((item) => item.status !== MATCH_STATUSES.NOT_READY)) {
    throw new HttpError(409, "This result is locked because the next bracket round has already been activated");
  }
  return true;
}

async function generateSwissNextRound(client, tournament, user, rounds, matches, participants, body = {}) {
  const pending = participants.filter(
    (participant) => participant.status === PARTICIPANT_STATUSES.PENDING_PLACEMENT
  );
  const { round: nextRound, tables } = await prepareNextRoundSetup(
    client,
    tournament,
    user,
    rounds,
    matches,
    participants,
    body
  );
  pairingWarnings.reviewPairingWarnings(body,
    nextRound.matches.map(match => pairingWarnings.individual(match, participants, tables)),
    matches.map(match => pairingWarnings.individual(match, participants, tables)), tournament.venueMode);
  nextRound.metadata = {
    ...(nextRound.metadata || {}),
    activatedParticipantIds: pending.map((participant) => participant.id)
  };
  await persistSwissRound(client, tournament, nextRound);
  for (const participant of pending) {
    await participantsRepo.update(client, participant.id, {
      status: PARTICIPANT_STATUSES.ACTIVE,
      placedAt: nowIso()
    });
  }
  await audit(client, tournament, user, "round_generate", { metadata: nextRound });
}

async function generateSingleEliminationNextRound(client, tournament, user, rounds, matches, participants, body = {}) {
  const setup = await prepareNextRoundSetup(
    client,
    tournament,
    user,
    rounds,
    matches,
    participants,
    body
  );
  const nextRound = setup.round;

  pairingWarnings.reviewPairingWarnings(body,
    nextRound.matches.map(match => pairingWarnings.individual(match, participants, setup.tables)),
    matches.map(match => pairingWarnings.individual(match, participants, setup.tables)), tournament.venueMode);

  if (setup.isFirstRound) {
    await persistPreview(client, tournament, setup.preview);
    await audit(client, tournament, user, "round_generate", {
      metadata: nextRound
    });
    return;
  }

  await roundsRepo.update(client, nextRound.id, {
    status: ROUND_STATUSES.ACTIVE,
    metadata: { format: "single_elimination", mission: nextRound.mission || null, endsAt: nextRound.endsAt || null },
    startedAt: nowIso()
  });
  await swapRounds.changeRoundFactions(client, tournament.id, nextRound.roundNumber);
  for (const match of nextRound.matches) {
    await matchesRepo.update(client, match.id, {
      participantAId: match.participantAId || null,
      participantBId: match.participantBId || null,
      tableId: match.tableId || null,
      mission: match.mission || null,
      status: match.status,
      completedAt: match.completedAt || null
    });
  }
  await audit(client, tournament, user, "round_generate", {
    metadata: nextRound
  });
}

async function generateNextRoundAdmin({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (![TOURNAMENT_STATUSES.REGISTRATION_CLOSED, TOURNAMENT_STATUSES.IN_PROGRESS].includes(tournament.status)) {
    throw new HttpError(409, "Close registration before preparing the first round");
  }
  validatePublishable(tournament);
  if (tournament.participantMode === "team") {
    return require("./team-tournaments").generateRound(client, tournament, user, body);
  }

  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const matches = await matchesRepo.listByTournament(client, tournament.id);
  const participants = await participantsRepo.lockByTournament(client, tournament.id);

  if (tournament.status === TOURNAMENT_STATUSES.REGISTRATION_CLOSED) {
    const setup = await prepareFirstRoundSetup(client, tournament, [], [], participants, body);
    const prepared = { ...setup.preview, rounds: setup.preview.rounds.map((round) => ({
      ...round, status: ROUND_STATUSES.NOT_READY,
      matches: round.matches.map((match) => ({ ...match, status: MATCH_STATUSES.NOT_READY, completedAt: null }))
    })) };
    await clearPreparedRounds(client, tournament);
    await persistPreview(client, tournament, prepared);
    await audit(client, tournament, user, "first_round_prepare", { metadata: setup.round });
    return fullView(client, tournament, user, { includeAudit: true });
  }

  if (tournament.format === TOURNAMENT_FORMATS.SWISS) {
    await generateSwissNextRound(client, tournament, user, rounds, matches, participants, body);
  } else {
    await generateSingleEliminationNextRound(client, tournament, user, rounds, matches, participants, body);
  }

  if (tournament.roundDraft) {
    await tournamentsRepo.update(client, tournament.id, { roundDraft: null });
  }

  const freshTournament = await tournamentsRepo.findById(client, tournament.id);
  return fullView(client, freshTournament, user, { includeAudit: true, includePrivate: true });
}

function rollbackRoundDraft(round, matches, participants) {
  const proxyMatch = matches.find(match => participantById(participants, match.participantBId)?.source === "round_proxy");
  return {
    roundId: round.id,
    roundNumber: round.roundNumber,
    endsAt: round.metadata?.endsAt || null,
    mission: round.metadata?.mission || {},
    byeParticipantId: (proxyMatch || matches.find(match => match.isBye))?.participantAId || null,
    matchups: matches
      .map((match) => match.isBye ? {} : ({
        participantAId: match.participantAId || null,
        participantBId: match === proxyMatch ? null : match.participantBId || null,
        tableId: match.tableId || null
      }))
  };
}

function assertRoundCanRollback(round, matches) {
  const startedResult = matches.find((match) =>
    !match.isBye && (
      match.status === MATCH_STATUSES.PENDING_CONFIRMATION ||
      match.status === MATCH_STATUSES.COMPLETED ||
      match.pendingResult ||
      match.result ||
      match.elo
    )
  );
  if (startedResult) {
    throw new HttpError(409, "A round can be rolled back only before any match result is submitted");
  }
  if (!matches.length) throw new HttpError(409, "The latest round has no matches to restore");
}

function activatedParticipantIdsForRound(round, participants) {
  const stored = round.metadata?.activatedParticipantIds;
  if (Array.isArray(stored)) {
    return stored.map(Number).filter(Number.isSafeInteger);
  }
  const roundCreatedAt = Date.parse(round.createdAt || "");
  if (!Number.isFinite(roundCreatedAt)) return [];
  return participants
    .filter((participant) =>
      participant.status === PARTICIPANT_STATUSES.ACTIVE &&
      Number.isFinite(Date.parse(participant.placedAt || "")) &&
      Date.parse(participant.placedAt) >= roundCreatedAt
    )
    .map((participant) => participant.id);
}

async function rollbackLatestRoundAdmin({ client, user, params, body = {} }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (body.roundId !== undefined) {
    const latest = (await roundsRepo.listByTournament(client, tournament.id))
      .filter(round => tournament.participantMode === "team" || round.status !== ROUND_STATUSES.NOT_READY).at(-1);
    if (!latest || latest.id !== Number(body.roundId)) throw new HttpError(409, "Round changed. Refresh and try again");
  }
  const preparedTeamRound = tournament.participantMode === "team" && tournament.status === TOURNAMENT_STATUSES.REGISTRATION_CLOSED;
  if (tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS && !preparedTeamRound) {
    throw new HttpError(409, "Tournament is not in progress");
  }
  if (tournament.participantMode === "team") {
    return require("./team-tournaments").rollbackLatestRound(client, tournament, user);
  }
  if (tournament.roundDraft) {
    throw new HttpError(409, "The latest round has already been rolled back");
  }

  const rounds = await roundsRepo.listByTournament(client, tournament.id);
  const approvedRounds = rounds.filter((round) => round.status !== ROUND_STATUSES.NOT_READY);
  const round = approvedRounds[approvedRounds.length - 1];
  if (!round) throw new HttpError(409, "There is no approved round to roll back");

  const matches = await matchesRepo.listByRound(client, round.id);
  assertRoundCanRollback(round, matches);
  await swapRounds.changeRoundFactions(client, tournament.id, round.roundNumber, true);
  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const draft = rollbackRoundDraft(round, matches, participants);
  await gamesRepo.removeBySourceIds(
    client,
    "tournament_match",
    matches.map((match) => match.id)
  );

  if (tournament.format === TOURNAMENT_FORMATS.SWISS) {
    const activatedIds = new Set(activatedParticipantIdsForRound(round, participants));
    for (const participant of participants) {
      if (!activatedIds.has(participant.id) || participant.status !== PARTICIPANT_STATUSES.ACTIVE) continue;
      await participantsRepo.update(client, participant.id, {
        status: PARTICIPANT_STATUSES.PENDING_PLACEMENT,
        placedAt: null
      });
    }
    await roundsRepo.remove(client, round.id);
    if (tournament.proxyMatch) await participantsRepo.removeUnusedRoundProxies(client, tournament.id);
  } else {
    await roundsRepo.update(client, round.id, {
      status: ROUND_STATUSES.NOT_READY,
      startedAt: null,
      completedAt: null
    });
    for (const match of matches) {
      await matchesRepo.update(client, match.id, {
        status: MATCH_STATUSES.NOT_READY,
        winnerParticipantId: null,
        pendingResult: null,
        result: null,
        matchPoints: null,
        elo: null,
        gameId: null,
        submittedByUserId: null,
        completedAt: null
      });
    }
  }

  const updatedTournament = await tournamentsRepo.update(client, tournament.id, {
    roundDraft: draft
  });
  await audit(client, updatedTournament, user, "round_rollback", {
    entityType: "round",
    entityId: round.id,
    before: { round, matches },
    metadata: { roundNumber: round.roundNumber, draft }
  });
  return fullView(client, updatedTournament, user, { includeAudit: true, includePrivate: true });
}

async function reverseMatchElo(client, tournament, match) {
  if (!match.elo) return;
  for (const [playerId, entry] of Object.entries(match.elo)) {
    if (playerId === "k") continue;
    const id = Number(playerId);
    const delta = Number(entry?.delta || 0);
    if (Number.isInteger(id) && delta) {
      await usersRepo.addRating(client, id, -delta, tournament.venueMode);
    }
  }
  for (const [playerId, entry] of Object.entries(match.elo.combined || {})) {
    const id = Number(playerId);
    const delta = Number(entry?.delta || 0);
    if (Number.isInteger(id) && delta) {
      await usersRepo.addRating(client, id, -delta, "combined");
    }
  }
}

async function carryResultFactions(client, tournament, match, participants, sides, result, user) {
  for (const side of sides) {
    const current = participantById(participants, side.id);
    // A submitted game may still belong to the previous occupant of this seat.
    if (!current || current.isProxy || current.userId !== side.userId || participantResultKey(current) !== participantResultKey(side) ||
        (!current.userId && current.displayName !== side.displayName)) continue;
    const faction = playedSingleFaction(tournament, result, current);
    if (!faction || current.faction === faction) continue;
    const previous = playedSingleFaction(tournament, match.result, current) || side.faction;
    // A score-only edit must not undo a later roster correction.
    if (current.faction !== side.faction && previous === faction) continue;
    await swapRounds.freezeEarlierPairings(client, current, match.roundNumber);
    const updated = await participantsRepo.update(client, current.id, { faction, factions: [faction] });
    await audit(client, tournament, user, "participant_update", {
      entityType: "participant", entityId: current.id, before: current, after: updated,
      metadata: { matchId: match.id, source: "match_result" }
    });
  }
}

async function completeMatch(
  client,
  tournament,
  match,
  participants,
  user,
  result,
  submittedByUserId,
  options = {}
) {
  const { replaceCompleted = false } = options;
  const { participantA, participantB } = await resolveTournamentResultSides(client, match, participants);
  assertTournamentResultContext({ scores: result.scores }, match, { participantA, participantB });
  const winnerParticipantId = winnerParticipantIdFromResult(result, participantA, participantB);
  assertMatchWinner({ ...match, winnerParticipantId }, [participantA, participantB]);
  assertCompletableResult(tournament, result, winnerParticipantId);

  const finalResult = resultForTournament(tournament, result, user?.id || null);
  if (replaceCompleted) await reverseMatchElo(client, tournament, match);
  const game = await ensureTournamentGame(client, tournament, match, participantA, participantB);
  const elo = await applyTournamentElo(client, tournament, [participantA, participantB], finalResult,
    replaceCompleted ? match.elo : null);
  const updatedGame = await gamesRepo.saveFinalResult(client, game.id, {
    result: finalResult,
    elo,
    submittedBy: submittedByUserId,
    newSubmission: !replaceCompleted && (options.adminSave === true || match.status !== MATCH_STATUSES.PENDING_CONFIRMATION)
  });
  const gameId = updatedGame.id;

  const completed = await matchesRepo.update(client, match.id, {
    status: MATCH_STATUSES.COMPLETED,
    // A proxy can disappear between rounds. Freeze both names with the score.
    ...(participantA.isProxy || participantB.isProxy ? { participantSnapshots: {
      [participantA.id]: participantIdentity(participantA), [participantB.id]: participantIdentity(participantB)
    } } : {}),
    pendingResult: null,
    result: tournamentResultSnapshot(finalResult, [participantA, participantB]),
    matchPoints: matchPointsFor(match, winnerParticipantId),
    elo,
    gameId,
    submittedByUserId,
    winnerParticipantId,
    completedAt: replaceCompleted ? match.completedAt || nowIso() : nowIso()
  });

  // A player submitting without opponent review cannot change another entrant's registration.
  if (options.adminSave || match.status === MATCH_STATUSES.PENDING_CONFIRMATION) {
    await carryResultFactions(client, tournament, match, participants, [participantA, participantB], finalResult, user);
  }
  if (tournament.format === TOURNAMENT_FORMATS.SINGLE_ELIMINATION) {
    await syncSingleElimination(client, tournament, user, completed, winnerParticipantId);
  } else {
    await syncSwiss(client, tournament, user, completed, participants);
  }
  // `game` is the game as it was before this result: a correction starts the
  // replay at the place the game held, a new result at the place it takes.
  await recalculateRatingsAfter(client, [game, updatedGame]);
  return matchesRepo.findById(client, match.id);
}

function preMatchResultBody(client, tournament, match, body, participants, options) {
  const game = { id: match.gameId, approvedOpsId: tournament.approvedOpsId, result: match.result, pendingResult: match.pendingResult };
  return require("./pre-match").resultBody(client, game, body, tournament, participants, options);
}

async function submitResult({ client, user, params, body, omitView = false }) {
  if (body.doubleForfeit === true) throw new HttpError(403, "A double forfeit requires the tournament result editor");
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS) {
    throw new HttpError(409, "Tournament is not in progress");
  }
  const match = await requireMatch(client, tournament, params.matchId);
  if (match.status === MATCH_STATUSES.COMPLETED) throw new HttpError(409, "This match is already completed");
  if (![MATCH_STATUSES.ACTIVE, MATCH_STATUSES.PENDING_CONFIRMATION].includes(match.status)) {
    throw new HttpError(409, "This match is not ready for results");
  }

  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const { participantA, participantB } = await resolveTournamentResultSides(client, match, participants);
  assertMatchParticipantUser(match, participantA, participantB, user, "submit the result");
  if (match.status === MATCH_STATUSES.PENDING_CONFIRMATION && match.pendingResult?.submittedBy !== user.id) {
    throw new HttpError(409, "This result is waiting for your confirmation");
  }
  assertTournamentResultContext(body, match, { participantA, participantB });
  body = await preMatchResultBody(client, tournament, match, body, [participantA, participantB]);
  const result = calculateTournamentResult(body, tournament, [participantA, participantB]);
  validateResultFactions(tournament, result, [participantA, participantB]);
  const winnerParticipantId = winnerParticipantIdFromResult(result, participantA, participantB);
  assertCompletableResult(tournament, result, winnerParticipantId);
  const confirmationRequired = tournament.requireResultConfirmation || match.status === MATCH_STATUSES.PENDING_CONFIRMATION;
  let updated;
  if (confirmationRequired) {
    const game = await ensureTournamentGame(client, tournament, match, participantA, participantB);
    // A repeated score is still a new submission. Both match and game revisions
    // include this persisted identifier, even for writes in the same millisecond.
    const pendingResult = { result, submittedBy: user.id, winnerParticipantId, submissionId: require("node:crypto").randomUUID() };
    await gamesRepo.savePendingResult(client, game.id, { submittedBy: user.id, pendingResult });
    updated = await matchesRepo.update(client, match.id, { status: MATCH_STATUSES.PENDING_CONFIRMATION });
  } else {
    updated = await completeMatch(client, tournament, match, participants, user, result, user.id);
  }
  await audit(client, tournament, user, "match_result_submit", {
    entityType: "match",
    entityId: match.id,
    before: match,
    after: updated,
    metadata: { confirmationRequired }
  });
  if (omitView) return null;
  const freshTournament = await tournamentsRepo.findById(client, tournament.id);
  return fullView(client, freshTournament, user);
}

// Internal callers (the game routes, Mini App and bot) check the game revision
// themselves. The tournament match routes require the match revision instead.
// They answer with the game, so they pass omitView and skip the tournament view.
async function confirmResult({ client, user, params, expectedMatchRevision, omitView = false }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  const manager = canManageTournament(user, tournament);
  if (tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS) {
    throw new HttpError(409, "Tournament is not in progress");
  }
  const match = await requireMatch(client, tournament, params.matchId);
  assertTournamentMatchRevision(match, expectedMatchRevision);
  if (match.status !== MATCH_STATUSES.PENDING_CONFIRMATION || !match.pendingResult?.result) {
    throw new HttpError(409, "There is no submitted result to confirm");
  }
  if (match.pendingResult.submittedBy === user.id) {
    throw new HttpError(403, "The other player must confirm this result");
  }

  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const { participantA, participantB } = await resolveTournamentResultSides(client, match, participants);
  if (!manager) assertMatchParticipantUser(match, participantA, participantB, user, "confirm the result");
  const input = await preMatchResultBody(client, tournament, match, match.pendingResult.result, [participantA, participantB]);
  if (tournament.requireMatchTiebreakers && match.pendingResult.result.winnerId == null) {
    throw new HttpError(409, "Tiebreaker rules changed. Resubmit the result");
  }
  const confirmedResult = input === match.pendingResult.result ? input :
    calculateTournamentResult(input, tournament, [participantA, participantB]);
  if (tournament.lockFactions || tournament.swapLimit > 0 || tournament.classifiedOnly) validateResultFactions(tournament, confirmedResult, [participantA, participantB]);
  const completed = await completeMatch(
    client,
    tournament,
    match,
    participants,
    user,
    confirmedResult,
    match.pendingResult.submittedBy
  );
  await audit(client, tournament, user, "match_result_confirm", {
    entityType: "match",
    entityId: match.id,
    before: match,
    after: completed
  });
  if (omitView) return null;
  const freshTournament = await tournamentsRepo.findById(client, tournament.id);
  return fullView(client, freshTournament, user);
}

async function rejectResult({ client, user, params, expectedMatchRevision, omitView = false }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  const manager = canManageTournament(user, tournament);
  const match = await requireMatch(client, tournament, params.matchId);
  assertTournamentMatchRevision(match, expectedMatchRevision);
  if (match.status !== MATCH_STATUSES.PENDING_CONFIRMATION || !match.pendingResult?.result) {
    throw new HttpError(409, "There is no submitted result to reject");
  }
  if (!manager && match.pendingResult.submittedBy === user.id) {
    throw new HttpError(403, "The other player must reject this result");
  }

  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const { participantA, participantB } = await resolveTournamentResultSides(client, match, participants);
  if (!manager) assertMatchParticipantUser(match, participantA, participantB, user, "reject the result");
  if (match.gameId) await gamesRepo.clearResult(client, match.gameId);
  const updated = await matchesRepo.update(client, match.id, {
    status: MATCH_STATUSES.ACTIVE,
    pendingResult: null,
    submittedByUserId: null
  });
  await audit(client, tournament, user, "match_result_reject", {
    entityType: "match",
    entityId: match.id,
    before: match,
    after: updated
  });
  return omitView ? null : fullView(client, tournament, user);
}

async function recordDoubleForfeit(client, tournament, match, user, body, sides) {
  requireExpectedMatchRevision(body);
  if (Object.keys(body).some(key => !["doubleForfeit", "expectedGameId", "expectedMatchRevision"].includes(key))) {
    throw new ValidationError("A double forfeit cannot include scores or a winner");
  }
  const latest = (await roundsRepo.listByTournament(client, tournament.id)).at(-1);
  if (tournament.participantMode === "team" || tournament.format !== TOURNAMENT_FORMATS.SWISS ||
      tournament.roundDraft || match.isBye || match.roundId !== latest?.id ||
      sides.some(side => side.status !== PARTICIPANT_STATUSES.ACTIVE)) {
    throw new HttpError(409, "A double forfeit requires two active players in the latest individual Swiss round");
  }
  const games = await gamesForResultRemoval(client, match, true);
  if (games.some(game => game.id !== match.gameId)) {
    throw new HttpError(409, "Resolve the extra games linked to this pairing before recording a double forfeit");
  }
  const completed = await matchesRepo.update(client, match.id, {
    status: "judge_double_forfeit", gameId: null, winnerParticipantId: null, completedAt: nowIso(),
    participantSnapshots: Object.fromEntries(sides.map(side => [side.id, participantIdentity(side)])),
    matchPoints: { [match.participantAId]: 0, [match.participantBId]: 0 }
  });
  await removeMatchGames(client, match, games);
  await syncSwiss(client, tournament, user, completed);
  return completed;
}

async function saveMatchResultAdmin({ client, user, params, body }) {
  const tournament = await requireTournament(client, params.id, { forUpdate: true });
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
  if (tournament.status !== TOURNAMENT_STATUSES.IN_PROGRESS) {
    throw new HttpError(409, "Tournament is not in progress");
  }
  const match = await requireMatch(client, tournament, params.matchId);
  if (![MATCH_STATUSES.ACTIVE, MATCH_STATUSES.PENDING_CONFIRMATION, MATCH_STATUSES.COMPLETED].includes(match.status)) {
    throw new HttpError(409, "Only active, pending, or editable completed tournament matches can be saved");
  }
  // A judge form opened before the players confirmed must not overwrite their result.
  assertTournamentMatchRevision(match, body.expectedMatchRevision);
  const replaceCompleted = await assertCompletedMatchEditable(client, tournament, match);

  const participants = await participantsRepo.lockByTournament(client, tournament.id);
  const { participantA, participantB } = await resolveTournamentResultSides(client, match, participants);
  assertTournamentResultContext(body, match, { participantA, participantB });
  let completed;
  if (body.doubleForfeit === true) {
    completed = await recordDoubleForfeit(client, tournament, match, user, body, [participantA, participantB]);
  } else {
    let result;
    if (body.technicalWinnerId != null) {
      result = calculateTournamentTechnicalResult(body, [participantA, participantB]);
    } else {
      body = await preMatchResultBody(client, tournament, match, body, [participantA, participantB], { skipUnrevealed: body.skipPreMatch === true });
      result = calculateTournamentResult(body, tournament, [participantA, participantB]);
      validateResultFactions(tournament, result, [participantA, participantB]);
    }
    completed = await completeMatch(client, tournament, match, participants, user, result, user.id, {
      replaceCompleted, adminSave: true
    });
  }
  await audit(client, tournament, user, "match_result_admin", {
    entityType: "match",
    entityId: match.id,
    before: match,
    after: completed
  });
  const freshTournament = await tournamentsRepo.findById(client, tournament.id);
  return fullView(client, freshTournament, user, { includeAudit: true, includePrivate: true });
}

module.exports = {
  auditPage,
  listPublic,
  getPublic,
  getRules,
  listAdmin,
  getAdmin,
  exportAdmin,
  createAdmin,
  updateAdmin,
  deleteAdmin,
  publishAdmin,
  closeDueRegistration,
  closeRegistration: withRegistrationStatus(TOURNAMENT_STATUSES.REGISTRATION_CLOSED),
  reopenRegistration: withRegistrationStatus(TOURNAMENT_STATUSES.REGISTRATION_OPEN),
  join,
  withdraw,
  promoteWaitlistEntry,
  leaveWaitlist,
  addParticipant,
  bulkParticipants,
  updateParticipant,
  removeParticipant,
  restoreParticipant,
  updateRoundDeadlineAdmin,
  getActivePairingsAdmin,
  updateActivePairingsAdmin,
  previewMatchResetAdmin,
  resetMatchResultAdmin,
  updateSeeds,
  regenerateSeeds,
  previewNextRoundAdmin,
  previewRoundShuffleAdmin,
  startAdmin,
  generateNextRoundAdmin,
  rollbackLatestRoundAdmin,
  addTableAdmin,
  updateTableAdmin,
  deleteTableAdmin,
  publishFinalStandingsAdmin,
  recalculateStandingsAdmin,
  submitResult,
  confirmResult,
  rejectResult,
  assertCompletedMatchEditable,
  saveMatchResultAdminRoute: Object.assign(ctx => {
    requireExpectedMatchRevision(ctx.body);
    return module.exports.saveMatchResultAdmin(ctx);
  }, { ratingMutation: true }),
  publishFinalStandingsAdminRoute: ctx => module.exports.publishFinalStandingsAdmin({ ...ctx, requireStandingsRevision: true }),
  confirmResultRoute: Object.assign(ctx => {
    requireExpectedMatchRevision(ctx.body);
    return module.exports.confirmResult({ ...ctx, expectedMatchRevision: ctx.body.expectedMatchRevision });
  }, { ratingMutation: true }),
  rejectResultRoute: Object.assign(ctx => {
    requireExpectedMatchRevision(ctx.body);
    return module.exports.rejectResult({ ...ctx, expectedMatchRevision: ctx.body.expectedMatchRevision });
  }, { ratingMutation: true }),
  saveMatchResultAdmin
};

// These handlers are also used directly by the game API and internal callers.
// A preceding membership change must be visible at every write entry point.
const { withProviderWriteAccess } = require("./authorization");
for (const name of ["updateAdmin","deleteAdmin","publishAdmin","closeRegistration","reopenRegistration",
  "addParticipant","bulkParticipants","updateParticipant","removeParticipant","restoreParticipant","updateActivePairingsAdmin","updateRoundDeadlineAdmin",
  "resetMatchResultAdmin","updateSeeds","regenerateSeeds","startAdmin","generateNextRoundAdmin","rollbackLatestRoundAdmin",
  "addTableAdmin","updateTableAdmin","deleteTableAdmin","publishFinalStandingsAdmin","recalculateStandingsAdmin","saveMatchResultAdmin"]) {
  module.exports[name] = withProviderWriteAccess(module.exports[name]);
}
module.exports.promoteWaitlistEntry = withProviderWriteAccess(promoteWaitlistEntry, "waitlist.manage");
for (const name of ["join","withdraw","leaveWaitlist","submitResult","confirmResult","rejectResult"]) {
  module.exports[name] = withProviderWriteAccess(module.exports[name],"tournament.participate");
}

for (const name of ["deleteAdmin", "resetMatchResultAdmin", "submitResult", "confirmResult", "rejectResult", "saveMatchResultAdmin",
  "updateParticipant", "removeParticipant", "restoreParticipant", "updateActivePairingsAdmin", "recalculateStandingsAdmin", "rollbackLatestRoundAdmin"]) {
  module.exports[name] = require("../db/rating-write-lock").withRatingWriteLock(module.exports[name]);
}
