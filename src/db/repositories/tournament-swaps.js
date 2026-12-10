// Read the recorded player identity on the canonical game: a seat may have
// changed hands, and a team match contains one result per personal table.
async function lossCount(client, tournament, userId) {
  const source = tournament.participantMode === "team"
    ? "tournament_team_match_games"
    : "tournament_matches";
  const { rows: [row] } = await client.query(`SELECT count(*)::int AS losses
    FROM ${source} link JOIN games g ON g.id = link.game_id
    JOIN game_participants p ON p.game_id = g.id
    WHERE link.tournament_id = $1 AND p.user_id = $2 AND NOT p.is_proxy
      AND g.status = 'completed' AND g.result->>'winnerId' <> p.result_key::text
      ${tournament.participantMode === "team" ? "" : "AND NOT link.is_bye"}`, [tournament.id, userId]);
  return row.losses;
}

async function selection(client, tournament, userId, entry, currentFactions) {
  const { rows: [round] } = await client.query(`SELECT COALESCE(MAX(round_number),0) AS current
    FROM tournament_rounds WHERE tournament_id = $1 AND status IN ('active','completed')`, [tournament.id]);
  const finalRound = tournament.format === "single_elimination"
    ? Math.log2(tournament.singleEliminationSize) : tournament.swissRoundCount;
  const effectiveRound = round.current < finalRound ? round.current + 1 : null;
  const { rows } = await client.query(`SELECT id, participant_id, member_id, effective_round,
      next_factions, request_version, superseded_at
    FROM tournament_swaps WHERE tournament_id = $1 AND user_id = $2 ORDER BY id DESC`, [tournament.id, userId]);
  const pending = rows.find(row => !row.superseded_at && row.effective_round === effectiveRound &&
    (entry.member_id ? row.member_id === entry.member_id : row.participant_id === entry.id));
  const remaining = Math.max(0, tournament.swapLimit - rows.length);
  const losses = await lossCount(client, tournament, userId);
  return {
    factions: pending ? pending.next_factions : currentFactions,
    history: rows,
    swap: {
      limit: tournament.swapLimit,
      remaining,
      losses,
      requiredLosses: tournament.swapRequiredLosses,
      effectiveRound,
      currentFactions,
      pending: Boolean(pending),
      canUse: effectiveRound !== null && remaining > 0 && losses >= tournament.swapRequiredLosses && currentFactions.length > 0
    }
  };
}

async function insert(client, tournamentId, userId, entry, form, factions) {
  await client.query(`INSERT INTO tournament_swaps
      (tournament_id, user_id, participant_id, member_id, effective_round, previous_factions, next_factions, request_version)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [tournamentId, userId, entry.member_id ? null : entry.id,
    entry.member_id || null, form.swap.effectiveRound, form.factions, factions, form.version]);
}

module.exports = { selection, insert };
