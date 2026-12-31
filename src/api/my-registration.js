const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { HttpError, ValidationError } = require("../http/io");
const { requirePositiveIntId } = require("./params");
const tournaments = require("../db/repositories/tournaments");
const swaps = require("../db/repositories/tournament-swaps");
const { registrationCatalog } = require("../db/repositories/approved-kill-teams");
const { normalizeFactions, registeredFactions, tbdEnabled, factionDeadline, canDeferFaction, registrationFactionsLocked } = require("../domain/tournaments/factions");
const customTeams = require("../../public/custom-kill-teams");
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
      AND r.status NOT IN ('withdrawn','finished')
      AND ($3 = false OR (r.status = 'active' AND NOT r.is_reserve))`, [...params, tournament.status === "in_progress"]);
  return rows[0];
}

async function waitingEntry(client, tournamentId, userId) {
  const { rows: [row] } = await client.query(`SELECT w.id, w.registration, EXISTS (
      SELECT 1 FROM player_team_memberships tm WHERE tm.team_id = (w.registration->>'teamId')::integer
      AND tm.user_id = $2 AND tm.ended_at IS NULL AND tm.role = 'leader') AS leader
    FROM tournament_waitlist w WHERE w.tournament_id = $1 AND $2 = ANY(w.user_ids)`, [tournamentId, userId]);
  if (!row) return;
  const waiting = row.registration;
  const member = waiting.members?.find(item => item.userId === userId);
  return { id: row.id, waiting, member_id: member?.slot, factions: (member || waiting).factions,
    answers: waiting.registrationAnswers, can_answer: !member || waiting.captainUserId === userId || row.leader };
}

async function load(ctx, operation) {
  const { client, params, user } = ctx;
  const id = requirePositiveIntId(params.id, 404, "Tournament not found");
  const tournament = await (operation === "get" ? tournaments.findById : tournaments.lockById)(client, id);
  if (!tournament) throw new HttpError(404, "Tournament not found");
  const live = tournament.status === "in_progress" && tournament.swapLimit > 0;
  const beforeStart = !tournament.startedAt && ["draft", "registration_open", "registration_closed"].includes(tournament.status);
  if (operation === "swap" && !live) throw new HttpError(409, "Swap is not available in this tournament");
  if (!beforeStart && (!live || operation === "edit")) {
    throw new HttpError(409, "Registration can only be edited before the tournament starts");
  }
  const entry = await ownEntry(client, tournament, user.id) || (beforeStart && await waitingEntry(client, tournament.id, user.id));
  if (!entry) throw new HttpError(403, "An active registration is required");
  const fields = entry.can_answer ? tournament.registrationFields.filter(field => field.visible) : [];
  const visible = new Set(fields.map(field => field.id));
  const answers = Object.fromEntries(entry.answers.filter(answer => visible.has(answer.id)).map(answer => [answer.id, answer.value]));
  const currentFactions = registeredFactions(entry);
  const selection = live ? await swaps.selection(client, tournament, user.id, entry, currentFactions) : null;
  const factions = selection?.factions ?? currentFactions;
  const tbd = beforeStart && tbdEnabled(tournament);
  const version = createHash("sha256").update(JSON.stringify([...(entry.waiting ? ["waitlist"] : []), entry.id, entry.member_id, fields,
    tournament.factionCount, tournament.customAllowed, tournament.classifiedOnly, factions, answers, entry.can_answer,
    ...(tbd ? [factionDeadline(tournament)] : []),
    ...(selection ? [selection.swap, selection.history[0]?.id] : [])])).digest("hex");
  const form = { fields, answers, factions, canEditAnswers: !live && Boolean(entry.can_answer), version };
  if (tbd) {
    form.factionDeadline = factionDeadline(tournament);
    form.tbdAtStart = tournament.tbdAtStart === true;
    form.factionsLocked = !canDeferFaction(tournament);
  }
  // A deferred entry may still make its first choice until the separate TBD deadline.
  if (beforeStart && registrationFactionsLocked(tournament) && (factions.length || !canDeferFaction(tournament))) {
    form.factionsLocked = true;
  }
  if (selection) form.swap = selection.swap;
  return { tournament, entry, visible, form, history: selection?.history };
}

async function get(ctx) {
  return (await load(ctx, "get")).form;
}

async function update(ctx) {
  const { client, body } = ctx;
  const { tournament, entry, visible, form } = await load(ctx, "edit");
  if (body.version !== form.version) throw new HttpError(409, "The registration changed. Reload the form.");
  if (form.factionsLocked && !isDeepStrictEqual(body.factions, form.factions)) {
    throw new HttpError(409, "The faction deadline has passed. Contact the organizer.");
  }
  const factions = normalizeFactions(body, tournament, {
    allowEmpty: tbdEnabled(tournament) && !form.factions.length,
    existing: form.factions, approved: await registrationCatalog(client, tournament, [body])
  });
  let answers;
  if (entry.can_answer) {
    if (!Object.hasOwn(body, "registrationAnswers")) throw new ValidationError("Registration answers are required");
    answers = [...entry.answers.filter(answer => !visible.has(answer.id)), ...registrationAnswerSnapshot(form.fields, body.registrationAnswers)];
  } else if (Object.hasOwn(body, "registrationAnswers")) {
    throw new HttpError(403, "Only the roster captain or team leader can edit team answers");
  }
  if (entry.waiting) {
    const member = entry.waiting.members?.find(item => item.slot === entry.member_id);
    if (member) Object.assign(member, { factions, factionSnapshot: factions[0] || "" });
    else Object.assign(entry.waiting, { factions, faction: factions[0] || "" });
    if (answers) entry.waiting.registrationAnswers = answers;
    await client.query("UPDATE tournament_waitlist SET registration=$2 WHERE id=$1", [entry.id, JSON.stringify(entry.waiting)]);
  } else if (entry.member_id) {
    await client.query(`UPDATE tournament_team_roster_members SET faction_snapshot=$2, factions=$3, updated_at=NOW()
      WHERE id=$1`, [entry.member_id, factions[0], factions]);
    if (answers) await client.query("UPDATE tournament_team_rosters SET registration_answers=$2, updated_at=NOW() WHERE id=$1",
      [entry.id, JSON.stringify(answers)]);
  } else {
    await client.query(`UPDATE tournament_participants SET faction=$2, factions=$3, registration_answers=$4, updated_at=NOW()
      WHERE id=$1`, [entry.id, factions[0] || null, factions, JSON.stringify(answers)]);
  }
  return { saved: true };
}

async function swap(ctx) {
  const { client, user, body } = ctx;
  const { tournament, entry, form, history } = await load(ctx, "swap");
  if (!Array.isArray(body.factions) || Object.keys(body).some(key => !["factions", "version"].includes(key))) {
    throw new ValidationError("Choose a replacement team");
  }
  if (body.version !== form.version) {
    const previous = history.find(row => row.request_version === body.version);
    if (previous && isDeepStrictEqual(previous.next_factions, body.factions)) return form;
    throw new HttpError(409, "The registration changed. Reload the form.");
  }
  if (!form.swap.canUse) throw new HttpError(409, "Swap is not available for this player");
  const factions = normalizeFactions(body, tournament, {
    existing: form.factions, approved: await registrationCatalog(client, tournament, [body])
  });
  const identity = value => customTeams.parse(value)?.id || value;
  if (factions.length !== form.factions.length ||
      factions.filter((value, index) => identity(value) !== identity(form.factions[index])).length !== 1) {
    throw new ValidationError("Replace exactly one registered team");
  }
  await swaps.insert(client, tournament.id, user.id, entry, form, factions);
  return get(ctx);
}

module.exports = { get, update, swap };
