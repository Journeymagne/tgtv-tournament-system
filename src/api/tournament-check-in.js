const { HttpError, ValidationError } = require("../http/io");
const { canManageTournament } = require("../domain/access");
const { requirePositiveIntId } = require("./params");
const { withProviderWriteAccess } = require("./authorization");
const tournaments = require("../db/repositories/tournaments");
const audit = require("../db/repositories/tournament-audit-events");
const teams = require("../db/repositories/player-teams");

const open = new Set(["registration_open", "registration_closed", "in_progress"]);

// Apply the same eligibility rules on the tournament cards, the organizer's
// list and writes. One query per format covers a whole page of tournaments.
async function entries(client, ids, team, userId, entryId = null, lock = false) {
  const source = team
    ? `tournament_team_roster_members p JOIN tournament_team_rosters r ON r.id = p.roster_id
       WHERE p.ended_at IS NULL AND p.user_id IS NOT NULL AND r.status <> 'withdrawn'`
    : `tournament_participants p WHERE p.status NOT IN ('withdrawn', 'removed')`;
  const { rows } = await client.query(
    `SELECT p.tournament_id, p.id, p.user_id, p.checked_in FROM ${source}
       AND NOT p.is_proxy AND p.tournament_id = ANY($1::int[])
       AND ($2::int IS NULL OR p.user_id = $2) AND ($3::int IS NULL OR p.id = $3)
       ${lock ? "FOR UPDATE OF p" : ""}`, [ids, userId, entryId]);
  return rows;
}

async function attach(client, user, events, detail = null) {
  if (!user?.id) return;
  const admin = detail?.tournament.viewer?.canAdmin === true;
  const included = events.filter(t => t.checkInEnabled && !t.historyKey &&
    (open.has(t.status) || (admin && t.status === "completed")));
  for (const team of [false, true]) {
    const byId = new Map(included.filter(t => (t.participantMode === "team") === team).map(t => [t.id, t]));
    if (!byId.size) continue;
    const rows = await entries(client, [...byId.keys()], team, admin ? null : user.id);
    for (const row of rows) {
      const event = byId.get(row.tournament_id);
      if (row.user_id === user.id && open.has(event.status)) event.myCheckIn = row.checked_in;
    }
    if (admin) {
      const checks = new Map(rows.map(row => [row.id, row.checked_in]));
      // Match sides and standings may reference the same player objects.
      const mark = player => checks.has(player.id) ? { ...player, checkedIn: checks.get(player.id) } : player;
      if (team) detail.rosters = detail.rosters.map(r => ({ ...r, members: r.members.map(mark) }));
      else detail.participants = detail.participants.map(mark);
    }
  }
}

function handler(kind) {
  const self = kind === "self";
  return withProviderWriteAccess(async ({ client, user, params, body }) => {
    if (!user?.id) throw new HttpError(401, "You need to sign in");
    const id = requirePositiveIntId(params.id, 404, "Tournament not found");
    const tournament = await tournaments.lockById(client, id);
    if (!tournament) throw new HttpError(404, "Tournament not found");
    if (!self && !canManageTournament(user, tournament)) throw new HttpError(403, "Tournament access required");
    if (!tournament.checkInEnabled || !open.has(tournament.status) || tournament.historyKey) {
      throw new HttpError(409, "Check-in is not available for this tournament");
    }
    if (typeof body?.checkedIn !== "boolean" ||
        Object.keys(body).some(key => key !== "checkedIn" && (self || key !== "expectedUserId"))) {
      throw new ValidationError("Invalid check-in request");
    }
    const team = tournament.participantMode === "team";
    if (!self && team !== (kind === "member")) throw new HttpError(404, "Registration not found");
    const entryId = self ? null : requirePositiveIntId(params.entryId, 404, "Registration not found");
    const [player] = await entries(client, [id], team, self ? user.id : null, entryId, true);
    if (!player) throw new HttpError(self ? 403 : 409, "Only current players can check in");
    if (Object.hasOwn(body, "expectedUserId") && player.user_id !== body.expectedUserId) {
      throw new HttpError(409, "The player changed. Refresh the participant list");
    }
    if (player.checked_in !== body.checkedIn) {
      const table = team ? "tournament_team_roster_members" : "tournament_participants";
      await client.query(`UPDATE ${table} SET checked_in = $2 WHERE id = $1`, [player.id, body.checkedIn]);
      const event = { tournamentId: id, actorUserId: user.id, eventType: "participant_check_in",
        entityType: team ? "roster_member" : "participant", entityId: player.id,
        before: { checkedIn: player.checked_in }, after: { checkedIn: body.checkedIn } };
      if (team) await teams.audit(client, event);
      else await audit.insert(client, event);
    }
    return { id: player.id, checkedIn: body.checkedIn };
  }, self ? "tournament.participate" : "tournament.manage");
}

module.exports = { attach, self: handler("self"), participant: handler("participant"), member: handler("member") };
