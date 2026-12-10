const { toIso } = require("../rows");
const { teamMatchProgress } = require("../../domain/team-tournaments");

function mapTeamMatch(row) {
  if (!row) return null;
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    roundId: row.round_id,
    roundNumber: row.round_number,
    bracketPosition: row.bracket_position,
    rosterAId: row.roster_a_id,
    rosterBId: row.roster_b_id,
    phase: row.phase,
    resolution: row.resolution || null,
    rollResult: row.roll_result,
    pairingVersion: row.pairing_version || 1,
    pairingType: row.pairing_type || "shield_sword",
    teamSize: row.team_size || (["doubles", "wtc_doubles"].includes(row.pairing_type) ? 2 : 3),
    scoringVersion: row.scoring_version || 1,
    captainPairingEnabled: row.captain_pairing_enabled !== false,
    lineNumber: row.line_number || null,
    rollHistory: row.roll_history || [],
    missionBans: row.mission_bans || [],
    pairingHistory: row.pairing_history || [],
    pairingRevision: row.pairing_revision || 0,
    attackerRosterId: row.attacker_roster_id,
    defenderRosterId: row.defender_roster_id,
    shieldAMemberId: row.shield_a_member_id,
    shieldBMemberId: row.shield_b_member_id,
    shieldAConfirmed: Boolean(row.shield_a_confirmed),
    shieldBConfirmed: Boolean(row.shield_b_confirmed),
    swordAMemberId: row.sword_a_member_id,
    swordBMemberId: row.sword_b_member_id,
    swordAConfirmed: Boolean(row.sword_a_confirmed),
    swordBConfirmed: Boolean(row.sword_b_confirmed),
    pairings: row.pairings || null,
    missions: row.missions || null,
    tableIds: row.table_ids || [],
    environment: row.environment || null,
    gamePoints: row.game_points || null,
    teamGamePointsA: row.team_game_points_a,
    teamGamePointsB: row.team_game_points_b,
    teamTournamentPointsA: row.team_tournament_points_a,
    teamTournamentPointsB: row.team_tournament_points_b,
    teamElo: row.team_elo || null,
    completedAt: toIso(row.completed_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    games: []
  };
}

function mapGameLink(row) {
  if (!row) return null;
  const roundTable = row.round_tables?.find(table => table.id === row.table_id);
  return {
    id: row.id,
    teamMatchId: row.team_match_id,
    gameId: row.game_id,
    slot: row.slot,
    rosterAMemberId: row.roster_a_member_id,
    rosterBMemberId: row.roster_b_member_id,
    mission: row.mission || {},
    tableId: row.table_id,
    gamePointsA: row.game_points_a,
    gamePointsB: row.game_points_b,
    game: row.game_id
      ? {
          id: row.game_id,
          status: row.game_status,
          sourceType: row.source_type || "team_match_game",
          sourceId: row.source_id || row.team_match_id || null,
          submittedBy: row.submitted_by,
          submittedAt: toIso(row.submitted_at),
          playerIds: row.player_ids || [],
          players: row.game_players || [],
          resultPlayerIds: row.game_players?.length ? row.game_players.map((player) => player.id) : row.player_ids || [],
          playerUserIds: row.game_players?.length ? row.game_players.map((player) => player.userId) : row.player_ids || [],
          hasProxy: (row.game_players || []).some((player) => player.isProxy),
          pendingResult: row.pending_result || null,
          result: row.result || null,
          elo: row.elo || null,
          venueMode: row.venue_mode || "tts"
        }
      : null,
    table: row.table_id ? { id: row.table_id, tableNumber: roundTable?.tableNumber ?? row.table_number,
      ...(row.mission?.imageId ? { imageId: row.mission.imageId, imageUrl: `/api/tournament-table-images/${row.mission.imageId}` } : {}),
      killzone: row.mission?.killzone ?? row.killzone ?? "", deployment: row.mission?.layout ?? row.deployment } : null
  };
}

async function insert(client, match) {
  const { rows } = await client.query(
    `INSERT INTO tournament_team_matches
       (tournament_id, round_id, round_number, bracket_position, roster_a_id, roster_b_id,
        phase, missions, table_ids, pairing_version, resolution,
        team_game_points_a, team_game_points_b, team_tournament_points_a, team_tournament_points_b, completed_at, pairing_type, captain_pairing_enabled, line_number, team_size, scoring_version)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $10 THEN 'completed' WHEN NOT $12 THEN 'environment_selection' ELSE 'awaiting_roll' END,
       $7::jsonb, $8::int[], $9, CASE WHEN $10 THEN 'bye' END,
       CASE WHEN $10 AND $11 <> 'sword_shield_classic' THEN 60 END, CASE WHEN $10 AND $11 <> 'sword_shield_classic' THEN 0 END,
       CASE WHEN $10 THEN CASE WHEN $11 = 'sword_shield_classic' THEN 9 ELSE 2 END END, CASE WHEN $10 THEN 0 END, CASE WHEN $10 THEN NOW() END, $11, $12, $13, $14, $15) RETURNING *`,
    [match.tournamentId, match.roundId, match.roundNumber, match.bracketPosition, match.rosterAId,
      match.rosterBId, JSON.stringify(match.missions || null), match.tableIds || [], match.pairingVersion || 1, match.rosterBId == null, match.pairingType || "shield_sword",
      match.captainPairingEnabled !== false, match.lineNumber || null, ["doubles", "wtc_doubles"].includes(match.pairingType) ? 2 : 3, match.scoringVersion || 1]
  );
  return mapTeamMatch(rows[0]);
}

async function findById(client, id, forUpdate = false) {
  const { rows } = await client.query(
    `SELECT * FROM tournament_team_matches WHERE id = $1${forUpdate ? " FOR UPDATE" : ""}`,
    [id]
  );
  const match = mapTeamMatch(rows[0]);
  if (match) match.games = await listGameLinks(client, match.id);
  return match;
}

async function listByTournament(client, tournamentId) {
  const { rows } = await client.query(
    `SELECT * FROM tournament_team_matches WHERE tournament_id = $1
     ORDER BY round_number, bracket_position, id`,
    [tournamentId]
  );
  const matches = rows.map(mapTeamMatch);
  if (!matches.length) return matches;
  const links = await listGameLinksForMatches(client, matches.map((match) => match.id));
  const byMatch = new Map();
  for (const link of links) {
    if (!byMatch.has(link.teamMatchId)) byMatch.set(link.teamMatchId, []);
    byMatch.get(link.teamMatchId).push(link);
  }
  for (const match of matches) match.games = byMatch.get(match.id) || [];
  return matches;
}

async function listByRound(client, roundId) {
  const { rows } = await client.query(
    "SELECT * FROM tournament_team_matches WHERE round_id = $1 ORDER BY bracket_position, id",
    [roundId]
  );
  return rows.map(mapTeamMatch);
}

async function listActivePairingsForCaptain(client, userId) {
  const { rows } = await client.query(
    `SELECT tm.id, tm.tournament_id, tm.round_number, tm.phase, tm.created_at, tm.pairing_type, tm.line_number,
            t.slug AS tournament_slug, t.name AS tournament_name, t.venue_mode,
            ra.id AS roster_a_id, ra.name AS roster_a_name, ra.team_name_snapshot AS team_a_name,
            rb.id AS roster_b_id, rb.name AS roster_b_name, rb.team_name_snapshot AS team_b_name,
            CASE WHEN ra.captain_user_id = $1 OR EXISTS (SELECT 1 FROM tournament_team_roster_members m WHERE m.roster_id = ra.id AND m.user_id = $1 AND m.ended_at IS NULL) THEN 'a' ELSE 'b' END AS captain_side
     FROM tournament_team_matches tm
     JOIN tournaments t ON t.id = tm.tournament_id
     JOIN tournament_team_rosters ra ON ra.id = tm.roster_a_id
     JOIN tournament_team_rosters rb ON rb.id = tm.roster_b_id
     WHERE t.status = 'in_progress'
       AND tm.phase IN ('awaiting_roll', 'mission_ban', 'shield_selection', 'sword_selection', 'environment_selection', 'in_progress')
       AND (ra.captain_user_id = $1 OR rb.captain_user_id = $1 OR EXISTS (
         SELECT 1 FROM tournament_team_roster_members m
         WHERE m.roster_id IN (ra.id, rb.id) AND m.user_id = $1 AND m.ended_at IS NULL))
     ORDER BY tm.created_at DESC, tm.id DESC`,
    [userId]
  );
  const gamesByMatch = new Map();
  for (const link of await listGameLinksForMatches(client, rows.map((row) => row.id))) {
    if (!gamesByMatch.has(link.teamMatchId)) gamesByMatch.set(link.teamMatchId, []);
    gamesByMatch.get(link.teamMatchId).push(link);
  }
  return rows.map((row) => {
    const progress = teamMatchProgress({ pairingType: row.pairing_type, games: gamesByMatch.get(row.id) || [] });
    return {
      id: row.id,
      tournamentId: row.tournament_id,
      roundNumber: row.round_number,
      phase: row.phase,
      captainSide: row.captain_side,
      progress,
      pairingType: row.pairing_type,
      lineNumber: row.line_number,
      createdAt: toIso(row.created_at),
      tournament: {
        id: row.tournament_id,
        slug: row.tournament_slug,
        name: row.tournament_name,
        venueMode: row.venue_mode
      },
      rosterA: { id: row.roster_a_id, name: row.roster_a_name, teamName: row.team_a_name },
      rosterB: { id: row.roster_b_id, name: row.roster_b_name, teamName: row.team_b_name }
    };
  });
}

async function update(client, id, patch) {
  const fields = {
    resolution: "resolution",
    captainPairingEnabled: "captain_pairing_enabled", lineNumber: "line_number",
    pairingHistory: "pairing_history", pairingRevision: "pairing_revision",
    pairingVersion: "pairing_version", rollHistory: "roll_history", missionBans: "mission_bans",
    phase: "phase", rollResult: "roll_result", attackerRosterId: "attacker_roster_id",
    defenderRosterId: "defender_roster_id", shieldAMemberId: "shield_a_member_id",
    shieldBMemberId: "shield_b_member_id", shieldAConfirmed: "shield_a_confirmed",
    shieldBConfirmed: "shield_b_confirmed", swordAMemberId: "sword_a_member_id",
    swordBMemberId: "sword_b_member_id", swordAConfirmed: "sword_a_confirmed",
    swordBConfirmed: "sword_b_confirmed", pairings: "pairings", missions: "missions",
    tableIds: "table_ids", environment: "environment", gamePoints: "game_points",
    teamGamePointsA: "team_game_points_a", teamGamePointsB: "team_game_points_b",
    teamTournamentPointsA: "team_tournament_points_a", teamTournamentPointsB: "team_tournament_points_b",
    teamElo: "team_elo", completedAt: "completed_at"
  };
  const jsonFields = new Set(["pairings", "missions", "environment", "gamePoints", "teamElo", "rollHistory", "missionBans", "pairingHistory"]);
  const values = [id];
  const assignments = [];
  for (const [field, column] of Object.entries(fields)) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
    const value = patch[field] === undefined ? null : patch[field];
    values.push(jsonFields.has(field) ? JSON.stringify(value) : value);
    const cast = jsonFields.has(field) ? "::jsonb" : field === "tableIds" ? "::int[]" : "";
    assignments.push(`${column} = $${values.length}${cast}`);
  }
  const { rows } = await client.query(
    `UPDATE tournament_team_matches SET ${assignments.join(", ")}, updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    values
  );
  return mapTeamMatch(rows[0]);
}

async function insertGameLink(client, link) {
  const { rows } = await client.query(
    `INSERT INTO tournament_team_match_games
       (team_match_id, game_id, slot, roster_a_member_id, roster_b_member_id, mission, table_id)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
     ON CONFLICT (team_match_id, slot) DO UPDATE SET
       game_id = EXCLUDED.game_id, roster_a_member_id = EXCLUDED.roster_a_member_id,
       roster_b_member_id = EXCLUDED.roster_b_member_id, mission = EXCLUDED.mission,
       table_id = EXCLUDED.table_id, updated_at = NOW()
     RETURNING *`,
    [link.teamMatchId, link.gameId, link.slot, link.rosterAMemberId, link.rosterBMemberId,
      JSON.stringify(link.mission || {}), link.tableId || null]
  );
  return mapGameLink(rows[0]);
}

async function updateRoundTableMissions(client, roundId, tables) {
  for (const table of tables) {
    const terrain = { killzone: table.killzone, layout: table.deployment,
      ...(table.imageId ? { imageId: table.imageId } : {}) };
    await client.query(
      `UPDATE tournament_team_match_games l
       SET mission = (l.mission - 'imageId') || $3::jsonb, updated_at = NOW()
       FROM tournament_team_matches tm
       WHERE l.team_match_id = tm.id AND tm.round_id = $1 AND l.table_id = $2`,
      [roundId, table.id, JSON.stringify(terrain)]
    );
  }
}

async function updateGamePoints(client, id, a, b) {
  await client.query(
    `UPDATE tournament_team_match_games SET game_points_a = $2, game_points_b = $3, updated_at = NOW()
     WHERE id = $1`,
    [id, a, b]
  );
}

async function listGameLinks(client, teamMatchId) {
  return listGameLinksForMatches(client, [teamMatchId]);
}

async function listGameLinksForMatches(client, teamMatchIds) {
  if (!teamMatchIds.length) return [];
  const { rows } = await client.query(
    `SELECT l.*, g.status AS game_status, g.player_ids, g.pending_result, g.result, g.elo, g.venue_mode,
            g.source_type, g.source_id, g.submitted_by, g.submitted_at,
            (SELECT jsonb_agg(jsonb_build_object('id', gp.result_key, 'userId', gp.user_id,
              'name', gp.display_name_snapshot,
              'faction', COALESCE(NULLIF(gp.faction_snapshot, ''), CASE WHEN NOT gp.is_proxy THEN
                CASE WHEN gp.slot = 1 AND gp.user_id = ma.user_id THEN ma.faction_snapshot
                     WHEN gp.slot = 2 AND gp.user_id = mb.user_id THEN mb.faction_snapshot END
              END, ''),
              'isProxy', gp.is_proxy, 'hasProfile', gp.user_id IS NOT NULL)
              || CASE WHEN gp.frozen_factions IS NULL THEN '{}'::jsonb
                 ELSE jsonb_build_object('frozenFactions', gp.frozen_factions) END ORDER BY gp.slot)
             FROM game_participants gp WHERE gp.game_id = g.id) AS game_players,
            tt.table_number, tt.killzone, tt.deployment, tr.metadata->'tables' AS round_tables
     FROM tournament_team_match_games l
     JOIN games g ON g.id = l.game_id
     JOIN tournament_team_matches tm ON tm.id = l.team_match_id
     JOIN tournament_rounds tr ON tr.id = tm.round_id
     LEFT JOIN tournament_team_roster_members ma ON ma.id = l.roster_a_member_id
     LEFT JOIN tournament_team_roster_members mb ON mb.id = l.roster_b_member_id
     LEFT JOIN tournament_tables tt ON tt.id = l.table_id
     WHERE l.team_match_id = ANY($1::int[]) ORDER BY l.team_match_id, l.slot`,
    [teamMatchIds]
  );
  return rows.map(mapGameLink);
}

async function findByGameId(client, gameId) {
  const { rows } = await client.query(
    `SELECT tm.* FROM tournament_team_matches tm
     JOIN tournament_team_match_games l ON l.team_match_id = tm.id
     WHERE l.game_id = $1 FOR UPDATE OF tm`,
    [gameId]
  );
  const match = mapTeamMatch(rows[0]);
  if (match) match.games = await listGameLinks(client, match.id);
  return match;
}

async function listCompletedForRatingReplay(client) {
  const { rows } = await client.query(
    `SELECT tm.*, t.venue_mode, ra.team_id AS team_a_id, rb.team_id AS team_b_id,
            EXISTS (SELECT 1 FROM tournament_team_match_games link
              JOIN game_participants gp ON gp.game_id = link.game_id
              WHERE link.team_match_id = tm.id AND gp.is_proxy) AS has_proxy
     FROM tournament_team_matches tm
     JOIN tournaments t ON t.id = tm.tournament_id
     JOIN tournament_team_rosters ra ON ra.id = tm.roster_a_id
     JOIN tournament_team_rosters rb ON rb.id = tm.roster_b_id
     WHERE tm.phase = 'completed' AND tm.resolution IS NULL
     ORDER BY tm.completed_at, tm.id FOR UPDATE OF tm`
  );
  return rows;
}

async function removeByRound(client, roundId) {
  const { rows } = await client.query(
    "DELETE FROM tournament_team_matches WHERE round_id = $1 RETURNING *",
    [roundId]
  );
  return rows.map(mapTeamMatch);
}

module.exports = {
  mapTeamMatch,
  mapGameLink,
  insert,
  findById,
  listByTournament,
  listByRound,
  listActivePairingsForCaptain,
  update,
  insertGameLink,
  updateGamePoints,
  updateRoundTableMissions,
  listGameLinks,
  findByGameId,
  listCompletedForRatingReplay,
  removeByRound
};
