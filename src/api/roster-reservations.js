const waitlist = require("./tournament-waitlist");
const { registrationAnswerSnapshot } = require("../domain/tournaments/registration-fields");
const { canManageTournament } = require("../domain/access");
const { registrationForViewer } = require("../domain/tournaments/privacy");
const { HttpError } = require("../http/io");
const { requirePositiveIntId } = require("./params");
const rosters = require("../db/repositories/team-rosters");
const teams = require("../db/repositories/player-teams");
const { normalizeRosterName } = require("../domain/player-teams");
const { teamNameKey } = require("../domain/player-teams");
const { clearPreparedRounds } = require("./tournament-preparation");

function requireReservationAccess(tournament, user) {
  if (!canManageTournament(user, tournament)) throw new HttpError(403, "Administrator rights required");
  if (!["draft", "registration_open", "registration_closed"].includes(tournament.status) || tournament.startedAt) {
    throw new HttpError(409, "Fill reserved rosters before tournament start");
  }
}

async function create(client, tournament, user, body) {
  requireReservationAccess(tournament, user);
  const existing = await rosters.listByTournament(client, tournament.id, { includeWithdrawn: false });
  if (tournament.registrationLimit && existing.length >= tournament.registrationLimit) throw new HttpError(409, "Registration limit reached");
  const name = normalizeRosterName(body.name);
  waitlist.assertAvailable(await waitlist.identities(client, tournament.id), [], teamNameKey(name));
  const seed = await rosters.maxSeed(client, tournament.id) + 1;
  const { rows: [row] } = await client.query(`INSERT INTO tournament_team_rosters
    (tournament_id, name, name_key, registered_by_user_id, seed, status, team_name_snapshot, is_reserve)
    VALUES ($1,$2,$3,$4,$5,'incomplete','',TRUE) RETURNING *`, [tournament.id, name, teamNameKey(name), user.id, seed]);
  const roster = rosters.mapRoster(row);
  await clearPreparedRounds(client, tournament);
  await teams.audit(client, { tournamentId: tournament.id, actorUserId: user.id, eventType: "roster_reserve", entityType: "roster", entityId: roster.id, after: roster });
  return { status: 201, body: { roster: registrationForViewer(roster, user) } };
}

async function fill(client, tournament, roster, user, body) {
  requireReservationAccess(tournament, user);
  const team = await teams.findById(client, requirePositiveIntId(body.teamId, 400, "Choose a team"), true);
  if (!team || team.archivedAt) throw new HttpError(409, "Choose an active team");
  const rosterApi = require("./team-tournaments");
  const members = await rosterApi.normalizeRosterMembers(client, team, body.members, { allowProxies: true, teamSize: tournament.teamSize || 3, tournament });
  const captainUserId = rosterApi.rosterCaptainUserId(members, body.captainUserId, { allowNoCaptain: true });
  const name = normalizeRosterName(body.name || roster.name);
  waitlist.assertAvailable(await waitlist.identities(client, tournament.id), members.map(m => m.userId), teamNameKey(name));
  const registrationAnswers = registrationAnswerSnapshot(tournament.registrationFields, body.registrationAnswers);
  const updated = await rosters.update(client, roster.id, { teamId: team.id, name, nameKey: teamNameKey(name), captainUserId,
    teamNameSnapshot: team.name, teamLogoSnapshot: team.logoData, status: "registered", isReserve: false, registrationAnswers });
  for (const member of members) await rosters.insertMember(client, updated, member, user.id);
  await clearPreparedRounds(client, tournament);
  await teams.audit(client, { teamId: team.id, tournamentId: tournament.id, actorUserId: user.id, eventType: "roster_reserve_fill", entityType: "roster", entityId: roster.id, before: roster, after: { ...updated, members } });
  return { roster: registrationForViewer(await rosters.findById(client, roster.id), user) };
}

const withConflictMessage = handler => async (...args) => {
  try { return await handler(...args); }
  catch (error) {
    if (error.code === "23505") throw new HttpError(409, "Roster name, seed, or player is already used in this tournament");
    throw error;
  }
};

module.exports = { create: withConflictMessage(create), fill: withConflictMessage(fill) };
