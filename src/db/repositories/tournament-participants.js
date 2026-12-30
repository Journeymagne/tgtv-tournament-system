const {
  TOURNAMENT_PARTICIPANT_COLUMNS: COLUMNS,
  mapTournamentParticipant
} = require("../rows");

const ACTIVE_NAME_STATUSES = ["joined", "active", "pending_placement", "eliminated", "finished"];

const FIELD_COLUMNS = {
  userId: "user_id",
  isProxy: "is_proxy",
  displayName: "display_name",
  displayNameKey: "display_name_key",
  faction: "faction",
  factions: "factions",
  factionRules: "faction_rules",
  seed: "seed",
  status: "status",
  paid: "paid",
  source: "source",
  withdrawnAt: "withdrawn_at",
  removedAt: "removed_at",
  placedAt: "placed_at"
};

async function maxSeed(client, tournamentId) {
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(seed), 0)::int AS seed
     FROM tournament_participants
     WHERE tournament_id = $1 AND status = ANY($2::text[])`,
    [tournamentId, ACTIVE_NAME_STATUSES]
  );
  return rows[0].seed;
}

async function insert(client, participant) {
  const seed =
    participant.seed === undefined ? (await maxSeed(client, participant.tournamentId)) + 1 : participant.seed;
  const { rows } = await client.query(
    `INSERT INTO tournament_participants
       (tournament_id, user_id, display_name, display_name_key, faction,
        faction_rules, seed, status, source, factions, registration_answers, registration_contact)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11::jsonb, $12)
     RETURNING ${COLUMNS}`,
    [
      participant.tournamentId,
      participant.userId || null,
      participant.displayName,
      participant.displayNameKey,
      participant.faction || null,
      participant.factionRules || null,
      seed,
      participant.status,
      participant.source,
      participant.factions || (participant.faction ? [participant.faction] : []),
      JSON.stringify(participant.registrationAnswers || []),
      participant.registrationContact ?? null
    ]
  );
  return mapTournamentParticipant(rows[0]);
}

// One seat per played proxy match keeps opponents' scores independent across rounds.
// A withdrawn seat is available to game history but never enters the registration or draw.
async function insertRoundProxy(client, tournamentId, roundNumber) {
  const name = `Proxy · R${roundNumber}`;
  const { rows } = await client.query(
    `INSERT INTO tournament_participants
       (tournament_id, display_name, display_name_key, status, source, is_proxy)
     VALUES ($1, $2, lower($2), 'withdrawn', 'round_proxy', true)
     RETURNING ${COLUMNS}`, [tournamentId, name]);
  return mapTournamentParticipant(rows[0]);
}

async function removeUnusedRoundProxies(client, tournamentId) {
  await client.query(
    `DELETE FROM tournament_participants p WHERE p.tournament_id = $1 AND p.source = 'round_proxy'
       AND NOT EXISTS (SELECT 1 FROM tournament_matches m WHERE m.tournament_id = p.tournament_id
         AND p.id IN (m.participant_a_id, m.participant_b_id))`, [tournamentId]);
}

// Keep private contacts out of shared participant views, audit records and match snapshots.
async function registrationContacts(client, tournamentId) {
  const { rows } = await client.query(
    `SELECT id, user_id, registration_contact FROM tournament_participants
     WHERE tournament_id = $1 AND registration_contact IS NOT NULL`, [tournamentId]);
  return new Map(rows.map(row => [row.id, row]));
}

async function listByTournament(client, tournamentId, { forUpdate = false } = {}) {
  // Lock seats by ID, then return the same seed order used by open editors.
  const { rows } = await client.query(
    `SELECT * FROM (
       SELECT ${COLUMNS} FROM tournament_participants
       WHERE tournament_id = $1
       ${forUpdate ? "ORDER BY id FOR UPDATE" : ""}
     ) AS seats
     ORDER BY COALESCE(seed, 2147483647), id`,
    [tournamentId]
  );
  return rows.map(mapTournamentParticipant);
}

async function findByTournamentUser(client, tournamentId, userId, options = {}) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM tournament_participants
     WHERE tournament_id = $1 AND user_id = $2
       AND status NOT IN ('withdrawn','removed')
     ORDER BY id
     LIMIT 1
     ${options.forUpdate ? "FOR UPDATE" : ""}`,
    [tournamentId, userId]
  );
  return mapTournamentParticipant(rows[0]);
}

async function findProxyOwner(client, tournamentId, userId, nameKey) {
  const { rows } = await client.query(
    `SELECT id FROM tournament_participants
     WHERE tournament_id = $1 AND proxy_seat_id IS NOT NULL
       AND (user_id = $2 OR display_name_key = $3) LIMIT 1`, [tournamentId, userId, nameKey]);
  return rows[0];
}

async function lockById(client, id) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM tournament_participants WHERE id = $1 FOR UPDATE`,
    [id]
  );
  return mapTournamentParticipant(rows[0]);
}

async function lockByTournament(client, tournamentId) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM tournament_participants
     WHERE tournament_id = $1
     ORDER BY id
     FOR UPDATE`,
    [tournamentId]
  );
  return rows.map(mapTournamentParticipant);
}

async function update(client, id, patch, { clearRegistrationAnswers = false } = {}) {
  const assignments = [];
  const values = [id];
  for (const [field, column] of Object.entries(FIELD_COLUMNS)) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
    values.push(patch[field] === undefined ? null : patch[field]);
    assignments.push(`${column} = $${values.length}`);
  }
  // Registration answers and attendance belong to the person.
  if (clearRegistrationAnswers) assignments.push("registration_answers = '[]'::jsonb", "registration_contact = NULL", "checked_in = FALSE");
  if (!assignments.length) {
    const locked = await lockById(client, id);
    return locked;
  }

  const { rows } = await client.query(
    `UPDATE tournament_participants
     SET ${assignments.join(", ")}, updated_at = NOW()
     WHERE id = $1
     RETURNING ${COLUMNS}`,
    values
  );
  return mapTournamentParticipant(rows[0]);
}

// Matches always reference the competitive seat. Keep the displaced person's
// registration separately for as long as a proxy occupies that seat.
async function saveProxyOwner(client, seatId) {
  const { rows } = await client.query(
    `INSERT INTO tournament_participants
      (tournament_id, proxy_seat_id, user_id, display_name, display_name_key, faction, factions,
       faction_rules, seed, status, source, paid, joined_at, placed_at, removed_at, registration_answers, registration_contact, checked_in)
     SELECT tournament_id, id, user_id, display_name, display_name_key, faction, factions,
       faction_rules, seed, 'removed', source, paid, joined_at, placed_at, NOW(), registration_answers, registration_contact, checked_in
     FROM tournament_participants WHERE id = $1 AND NOT is_proxy
     RETURNING ${COLUMNS}`, [seatId]);
  return mapTournamentParticipant(rows[0]);
}

async function releaseProxyOwner(client, owner, returning) {
  if (returning) {
    await client.query(
      `UPDATE tournament_participants seat
       SET registration_answers = original.registration_answers, registration_contact = original.registration_contact,
           paid = original.paid, checked_in = original.checked_in,
           source = original.source, joined_at = original.joined_at
       FROM tournament_participants original
       WHERE original.id = $1 AND original.proxy_seat_id = seat.id AND seat.is_proxy`, [owner.id]);
  }
  await client.query("DELETE FROM tournament_participants WHERE id = $1 AND proxy_seat_id = $2",
    [owner.id, owner.proxySeatId]);
}

async function setAllCompetitiveStatus(client, tournamentId, status) {
  const { rows } = await client.query(
    `UPDATE tournament_participants
     SET status = $2, placed_at = CASE WHEN $2 = 'active' THEN NOW() ELSE placed_at END,
         updated_at = NOW()
     WHERE tournament_id = $1 AND status = ANY($3::text[])
     RETURNING ${COLUMNS}`,
    [tournamentId, status, ["joined"]]
  );
  return rows.map(mapTournamentParticipant);
}

module.exports = {
  ACTIVE_NAME_STATUSES,
  insert,
  insertRoundProxy,
  removeUnusedRoundProxies,
  registrationContacts,
  listByTournament,
  findByTournamentUser,
  findProxyOwner,
  lockById,
  lockByTournament,
  saveProxyOwner,
  releaseProxyOwner,
  update,
  setAllCompetitiveStatus,
  maxSeed
};
