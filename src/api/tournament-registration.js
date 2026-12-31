const { canManageTournament, canManageWaitlist, canManagePayments } = require("../domain/access");
const { HttpError, ValidationError } = require("../http/io");
const { requirePositiveIntId } = require("./params");
const tournaments = require("../db/repositories/tournaments");
const participants = require("../db/repositories/tournament-participants");
const rosters = require("../db/repositories/team-rosters");
const audit = require("../db/repositories/tournament-audit-events");
const teams = require("../db/repositories/player-teams");

function paymentHandler(team) {
  return async ({ client, user, params, body }) => {
    if (typeof body.paid !== "boolean") throw new ValidationError("Paid must be true or false");
    const id = requirePositiveIntId(params.id, 404, "Tournament not found");
    const tournament = await tournaments.lockById(client, id);
    if (!tournament || (tournament.participantMode === "team") !== team) throw new HttpError(404, "Tournament not found");
    if (tournament.providerId != null) user = await require("./authorization").freshUser(client,user);
    if (!canManagePayments(user, tournament)) throw new HttpError(403, "Tournament payment access required");
    const entryId = requirePositiveIntId(team ? params.rosterId : params.participantId, 404, "Registration not found");
    const entry = team ? await rosters.findById(client, entryId, true) : await participants.lockById(client, entryId);
    if (!entry || entry.tournamentId !== id) throw new HttpError(404, "Registration not found");
    if (!team && (entry.isProxy || entry.proxySeatId)) throw new HttpError(409, "This registration is held by a proxy");
    const repo = team ? rosters : participants;
    const updated = await repo.update(client, entryId, { paid: body.paid });
    if (entry.paid !== updated.paid) {
      const event = {
        tournamentId: id, actorUserId: user.id,
        eventType: "registration_payment_update", entityType: team ? "roster" : "participant", entityId: entryId,
        before: { paid: entry.paid }, after: { paid: updated.paid }
      };
      if (team) await teams.audit(client, { ...event, teamId: entry.teamId });
      else await audit.insert(client, event);
    }
    return { id: entryId, paid: updated.paid };
  };
}

const answerTables = new Map([
  ["participants", "tournament_participants"],
  ["rosters", "tournament_team_rosters"],
  ["waitlist", "tournament_waitlist"]
]);

async function getAnswers({ client, params, user }) {
  const id = requirePositiveIntId(params.id, 404, "Tournament not found");
  const entryId = requirePositiveIntId(params.entryId, 404, "Registration not found");
  const table = answerTables.get(params.kind);
  if (!table || entryId > 2147483647) throw new HttpError(404, "Registration not found");
  const waiting = params.kind === "waitlist";
  const column = waiting ? "entry.registration->'registrationAnswers'" : "entry.registration_answers";
  const { rows: [row] } = await client.query(`SELECT ${column} AS registration_answers, t.owner_user_id, t.provider_id
    FROM ${table} entry JOIN tournaments t ON t.id = entry.tournament_id
    WHERE entry.id = $1 AND entry.tournament_id = $2`, [entryId, id]);
  if (!row) throw new HttpError(404, "Registration not found");
  const canView = waiting ? canManageWaitlist : canManageTournament;
  if (!canView(user, { id, ownerUserId: row.owner_user_id, providerId: row.provider_id })) {
    throw new HttpError(403, "Tournament access required");
  }
  return { answers: row.registration_answers };
}

module.exports = { getAnswers, participantPayment: paymentHandler(false), rosterPayment: paymentHandler(true) };
