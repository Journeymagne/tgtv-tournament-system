const { createHash } = require("node:crypto");
const { HttpError, ValidationError } = require("../http/io");
const { requirePositiveIntId } = require("./params");
const tournaments = require("../db/repositories/tournaments");
const { registrationCatalog } = require("../db/repositories/approved-kill-teams");
const { normalizeFactions } = require("../domain/tournaments/factions");
const { registrationAnswerSnapshot } = require("../domain/tournaments/registration-fields");

async function ownEntry(client, tournament, userId) {
  const params = [tournament.id, userId];
  if (tournament.participantMode !== "team") {
    const { rows } = await client.query(`SELECT id, factions, faction, registration_answers AS answers,
        true AS can_answer FROM tournament_participants
      WHERE tournament_id = $1 AND user_id = $2 AND status IN ('joined','active','pending_placement')`, params);
    return rows[0];
  }
  const { rows } = await client.query(`SELECT r.id, m.id AS member_id, m.factions, m.faction_snapshot AS faction,
      r.registration_answers AS answers, (r.captain_user_id = $2 OR EXISTS (
        SELECT 1 FROM player_team_memberships tm WHERE tm.team_id = r.team_id AND tm.user_id = $2
        AND tm.ended_at IS NULL AND tm.role = 'leader')) AS can_answer
    FROM tournament_team_rosters r JOIN tournament_team_roster_members m ON m.roster_id = r.id
    WHERE r.tournament_id = $1 AND m.user_id = $2 AND m.ended_at IS NULL
      AND r.status NOT IN ('withdrawn','finished')`, params);
  return rows[0];
}

async function load(ctx, editing) {
  const { client, params, user } = ctx;
  const id = requirePositiveIntId(params.id, 404, "Tournament not found");
  const tournament = await (editing ? tournaments.lockById : tournaments.findById)(client, id);
  if (!tournament) throw new HttpError(404, "Tournament not found");
  if (tournament.startedAt || !["draft", "registration_open", "registration_closed"].includes(tournament.status)) {
    throw new HttpError(409, "Registration can only be edited before the tournament starts");
  }
  const entry = await ownEntry(client, tournament, user.id);
  if (!entry) throw new HttpError(403, "An active registration is required");
  const fields = entry.can_answer ? tournament.registrationFields.filter(field => field.visible) : [];
  const visible = new Set(fields.map(field => field.id));
  const answers = Object.fromEntries(entry.answers.filter(answer => visible.has(answer.id)).map(answer => [answer.id, answer.value]));
  const factions = entry.factions?.length ? entry.factions : entry.faction ? [entry.faction] : [];
  const version = createHash("sha256").update(JSON.stringify([entry.id, entry.member_id, fields,
    tournament.factionCount, tournament.customAllowed, factions, answers, entry.can_answer])).digest("hex");
  return { tournament, entry, visible, form: { fields, answers, factions, canEditAnswers: Boolean(entry.can_answer), version } };
}

async function get(ctx) {
  return (await load(ctx, false)).form;
}

async function update(ctx) {
  const { client, body } = ctx;
  const { tournament, entry, visible, form } = await load(ctx, true);
  if (body.version !== form.version) throw new HttpError(409, "The registration changed. Reload the form.");
  const factions = normalizeFactions(body, tournament, {
    existing: form.factions, approved: await registrationCatalog(client, tournament, [body])
  });
  let answers;
  if (entry.can_answer) {
    if (!Object.hasOwn(body, "registrationAnswers")) throw new ValidationError("Registration answers are required");
    answers = [...entry.answers.filter(answer => !visible.has(answer.id)), ...registrationAnswerSnapshot(form.fields, body.registrationAnswers)];
  } else if (Object.hasOwn(body, "registrationAnswers")) {
    throw new HttpError(403, "Only the roster captain or team leader can edit team answers");
  }
  if (entry.member_id) {
    await client.query(`UPDATE tournament_team_roster_members SET faction_snapshot=$2, factions=$3, updated_at=NOW()
      WHERE id=$1`, [entry.member_id, factions[0], factions]);
    if (answers) await client.query("UPDATE tournament_team_rosters SET registration_answers=$2, updated_at=NOW() WHERE id=$1",
      [entry.id, JSON.stringify(answers)]);
  } else {
    await client.query(`UPDATE tournament_participants SET faction=$2, factions=$3, registration_answers=$4, updated_at=NOW()
      WHERE id=$1`, [entry.id, factions[0], factions, JSON.stringify(answers)]);
  }
  return { saved: true };
}

module.exports = { get, update };
