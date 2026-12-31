const { HttpError } = require("../http/io");
const { canManageWaitlist } = require("../domain/access");
const { defaultRosterName } = require("../domain/player-teams");
const { requirePositiveIntId } = require("./params");

function isOpen(tournament) {
  if (tournament.status === "in_progress") {
    return tournament.participantMode === "individual" && tournament.format === "swiss";
  }
  return !tournament.startedAt && ["draft", "registration_open", "registration_closed"].includes(tournament.status);
}

// All writes are serialized by the tournament lock, including a race for the last seat.
async function list(client, tournamentId) {
  const { rows } = await client.query(
    `SELECT id, name_key, user_ids, created_at, registration - 'registrationAnswers' AS registration
     FROM tournament_waitlist WHERE tournament_id = $1 ORDER BY id`, [tournamentId]);
  return rows;
}

async function identities(client, tournamentId) {
  const { rows } = await client.query(
    "SELECT name_key, user_ids FROM tournament_waitlist WHERE tournament_id = $1", [tournamentId]);
  return rows;
}

function canWithdraw(entry, userId) {
  return Boolean(userId && [entry.userId, entry.registeredByUserId, entry.captainUserId].includes(userId));
}

function summary(row) {
  const entry = row.registration;
  return { id: row.id, createdAt: row.created_at, userId: entry.userId, name: entry.displayName || entry.name,
    members: entry.members?.map(m => ({ userId: m.userId, name: m.displayNameSnapshot, isProxy: m.isProxy })) };
}

async function attach(client, tournament, user, detail, publicView) {
  const viewer = detail.tournament.viewer;
  viewer.canManageWaitlist = canManageWaitlist(user, tournament);
  viewer.waitlistOpen = isOpen(tournament);
  // Older schemas predate both the flag and the table. A disabled queue still retains its entries.
  const rows = tournament.waitlistEnabled === undefined ? [] : await list(client, tournament.id);
  if (rows.length && detail.viewerTeams?.length) {
    const rosters = [...detail.rosters, ...rows.map(row => row.registration)];
    for (const team of detail.viewerTeams) team.defaultRosterName = defaultRosterName(team, rosters);
  }
  detail.waitlist = rows.map((row, index) => {
    const entry = row.registration;
    if (user && row.user_ids.includes(user.id)) {
      viewer.waitlistId = row.id;
      viewer.waitlistPosition = index + 1;
      viewer.canWithdrawWaitlist = canWithdraw(entry, user.id);
    }
    const visible = summary(row);
    if (!publicView && viewer.canManageWaitlist) {
      visible.registrationContact = entry.registrationContact;
      visible.factions = entry.factions;
      visible.members?.forEach((member, i) => { member.factions = entry.members[i].factions; });
    }
    return visible;
  });
  return detail;
}

function assertAvailable(rows, userIds, nameKey) {
  if (rows.some(row => row.name_key === nameKey || row.user_ids.some(id => userIds.includes(id)))) {
    throw new HttpError(409, "Registration already on the waitlist");
  }
}

// Keep the same validated registration as a normal seat, including the original question snapshots.
async function add(client, tournament, entry) {
  const ids = entry.members ? entry.members.map(m => m.userId).filter(Boolean) : [entry.userId];
  const { rows: [row] } = await client.query(
    `INSERT INTO tournament_waitlist (tournament_id, name_key, user_ids, registration)
     VALUES ($1, $2, $3, $4::jsonb) RETURNING id, created_at, registration`,
    [tournament.id, entry.displayNameKey || entry.nameKey, ids, JSON.stringify(entry)]);
  return { waitlistEntry: summary(row) };
}

async function take(client, tournament, entryId, user, promote) {
  if (!isOpen(tournament)) throw new HttpError(409, "The waitlist is closed");
  const id = requirePositiveIntId(entryId, 404, "Waitlist entry not found");
  const { rows: [row] } = await client.query(
    "SELECT registration FROM tournament_waitlist WHERE tournament_id = $1 AND id = $2 FOR UPDATE",
    [tournament.id, id]);
  if (!row) throw new HttpError(404, "Waitlist entry not found");
  if (!canManageWaitlist(user, tournament) && (promote || !canWithdraw(row.registration, user.id))) {
    throw new HttpError(403, "Waitlist access required");
  }
  // Promotion inserts the seat within this transaction. Any validation error restores the application.
  await client.query("DELETE FROM tournament_waitlist WHERE tournament_id = $1 AND id = $2", [tournament.id, id]);
  return row.registration;
}

module.exports = { list, identities, attach, assertAvailable, add, take };
