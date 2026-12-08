const { encode, parse } = require("../../../public/custom-kill-teams");

function selection({ id, name }) {
  return { id, name, value: encode(id, name) };
}

async function listApprovedKillTeams(client) {
  const { rows } = await client.query("SELECT id, name FROM studio.approved_kill_teams ORDER BY lower(name), id");
  return rows.map(selection);
}

// Selection cards use uppercase archetype labels. Match them against the current deck.
async function registeredArchetypes(client, tournamentId, ids) {
  if (!ids.length) return {};
  const { rows } = await client.query(
    `SELECT publication_id AS id, archetypes FROM tournament_studio_teams
     WHERE tournament_id = $1 AND publication_id = ANY($2::uuid[])`, [tournamentId, ids]
  );
  const cards = require("../../../public/approved-ops-2026/manifest");
  const labels = [...new Set(cards.filter(card => card.type === "tac").map(card => card.archetype))];
  return Object.fromEntries(rows.map(({ id, archetypes }) => {
    const recorded = new Set(archetypes.map(value => String(value).trim().toUpperCase()));
    return [id, labels.filter(label => recorded.has(label.toUpperCase()))];
  }));
}

async function registrationCatalog(client, tournament, entries) {
  if (!tournament.customAllowed) return [];
  const ids = entries.flatMap(entry => {
    const values = Array.isArray(entry?.factions) ? entry.factions : [entry?.faction];
    return values.map(value => parse(value)?.id).filter(Boolean);
  });
  if (!ids.length) return [];
  // Registration and the first snapshot use the same approved publication.
  // All players in this tournament use its original set of Tac Op archetypes.
  const { rows } = await client.query(`WITH eligible AS (
    SELECT id, name, archetypes FROM studio.approved_kill_teams WHERE id = ANY($2::uuid[])
  ), snapshot AS (
    INSERT INTO tournament_studio_teams (tournament_id, publication_id, archetypes)
    SELECT $1, id, archetypes FROM eligible ON CONFLICT (tournament_id, publication_id) DO NOTHING
  ) SELECT id, name FROM eligible`, [tournament.id, ids]);
  return rows.map(selection);
}

// The caller locks the tournament, as do all participant and roster writers.
async function hasRegisteredCustomTeams(client, tournamentId) {
  const { rows } = await client.query(`SELECT EXISTS (
    SELECT 1 FROM (
      SELECT array_append(factions, faction) AS choices FROM tournament_participants
      WHERE tournament_id = $1 AND status NOT IN ('withdrawn', 'removed')
      UNION ALL
      SELECT array_append(m.factions, m.faction_snapshot) FROM tournament_team_roster_members m
      JOIN tournament_team_rosters r ON r.id = m.roster_id
      WHERE r.tournament_id = $1 AND r.status <> 'withdrawn' AND m.ended_at IS NULL
    ) AS registrations CROSS JOIN LATERAL unnest(choices) AS choice(value)
    WHERE choice.value LIKE 'studio:%'
  ) AS registered`, [tournamentId]);
  return rows[0].registered;
}

module.exports = { listApprovedKillTeams, registeredArchetypes, registrationCatalog, hasRegisteredCustomTeams };
