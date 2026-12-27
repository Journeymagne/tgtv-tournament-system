// Earlier removals cleared the seat in an unplayed match. Follow only an
// uninterrupted chain of removals ending at the exact version still on file.
async function repairRemovedPairings(client) {
  const { rows } = await client.query(`
    SELECT m.id, m.tournament_id, m.round_id, m.participant_a_id, m.participant_b_id, m.updated_at
    FROM tournaments.tournament_matches m
    JOIN tournaments.tournaments t ON t.id=m.tournament_id
    JOIN tournaments.tournament_rounds r ON r.id=m.round_id
    WHERE t.format='swiss' AND t.participant_mode='individual' AND t.status='in_progress'
      AND r.status='active' AND NOT m.is_bye AND m.status='not_ready' AND m.updated_at IS NOT NULL
      AND (m.participant_a_id IS NULL OR m.participant_b_id IS NULL)
      AND m.game_id IS NULL AND m.completed_at IS NULL AND m.winner_participant_id IS NULL
      AND (m.match_points IS NULL OR m.match_points='null'::jsonb)
      AND NOT EXISTS (SELECT 1 FROM tournaments.games g WHERE g.source_type='tournament_match' AND g.source_id=m.id)
      AND NOT EXISTS (SELECT 1 FROM tournaments.tournament_rounds later
        WHERE later.tournament_id=t.id AND later.round_number>r.round_number)
    FOR UPDATE OF m`);
  // Maintenance also deleted one empty pairing to let its round finish.
  // Only consider that specific cleanup, never a normal organizer edit.
  const { rows: deleted } = await client.query(`
    SELECT e.id AS cleanup_id, t.id AS tournament_id, r.id AS round_id, r.round_number, seat
    FROM tournaments.tournament_audit_events e
    JOIN tournaments.tournaments t ON t.id=e.tournament_id
    JOIN tournaments.tournament_rounds r ON r.tournament_id=t.id AND r.id=e.entity_id
    CROSS JOIN LATERAL jsonb_array_elements(e.before->'matches') seat
    WHERE e.event_type='round_pairings_edit' AND e.entity_type='round'
      AND e.metadata @> '{"source":"server_maintenance","reason":"requested_empty_pairing_removal"}'
      AND e.metadata->'removedMatchIds'=jsonb_build_array(seat->'id')
      AND e.after->>'status'='completed' AND r.status='completed'
      AND t.format='swiss' AND t.participant_mode='individual' AND t.status='in_progress'
      AND seat @> '{"status":"not_ready","participantAId":null,"participantBId":null,
        "gameId":null,"result":null,"pendingResult":null,"isBye":false,"tableId":null,
        "matchPoints":null,"winnerParticipantId":null,"completedAt":null}'
      AND NOT EXISTS (SELECT 1 FROM tournaments.tournament_matches m
        WHERE m.id::text=seat->>'id' OR (m.round_id=r.id AND m.bracket_position::text=seat->>'bracketPosition'))
    FOR UPDATE OF r`);
  for (const match of deleted) {
    const { seat } = match;
    if (seat.roundId !== match.round_id || seat.tournamentId !== match.tournament_id ||
        seat.roundNumber !== match.round_number || !Number.isInteger(seat.id) || !Number.isInteger(seat.bracketPosition)) continue;
    rows.push({ ...match, id: seat.id, participant_a_id: null, participant_b_id: null, updated_at: new Date(seat.updatedAt) });
  }
  const rounds = new Set();
  for (const match of rows) {
    const { rows: events } = await client.query(`
      SELECT a.id, a.entity_id, change->'before' AS before, change->'after' AS after
      FROM tournaments.tournament_audit_events a
      JOIN tournaments.tournament_participants p ON p.id=a.entity_id AND p.tournament_id=a.tournament_id
      CROSS JOIN LATERAL jsonb_array_elements(a.metadata->'changedMatches') change
      WHERE a.tournament_id=$1 AND a.event_type='participant_remove' AND p.status='removed'
        AND change->'after'->>'id'=$2 ORDER BY a.id DESC LIMIT 2`, [match.tournament_id, String(match.id)]);
    if (match.seat && (events.length !== 2 || events[0].id >= match.cleanup_id ||
        !require("node:util").isDeepStrictEqual(events[0].after, match.seat))) continue;
    let a = match.participant_a_id, b = match.participant_b_id, stamp = match.updated_at.toISOString();
    for (const { entity_id: id, before, after } of events) {
      if (!before || before.id !== match.id || before.roundId !== match.round_id || after.updatedAt !== stamp ||
          after.participantAId !== a || after.participantBId !== b || after.status !== "not_ready") break;
      if (a === null && before.participantAId === id && before.participantBId === b) a = id;
      else if (b === null && before.participantBId === id && before.participantAId === a) b = id;
      else break;
      stamp = before.updatedAt;
      if (a && b) break;
    }
    if (!a || !b || a === b) continue;
    if (match.seat) {
      const seat = match.seat;
      const result = await client.query(`
        INSERT INTO tournaments.tournament_matches (id,tournament_id,round_id,round_number,bracket_position,
          participant_a_id,participant_b_id,status,match_points,mission,created_at,completed_at,updated_at)
        SELECT $1,$2,$3,$4,$5,$6,$7,'double_forfeit',jsonb_build_object($6::int::text,0,$7::int::text,0),
          $8::jsonb,$9,$10,NOW()
        WHERE NOT EXISTS (SELECT 1 FROM tournaments.games WHERE source_type='tournament_match' AND source_id=$1)
          AND NOT EXISTS (SELECT 1 FROM tournaments.tournament_matches WHERE round_id=$3 AND
            (bracket_position=$5 OR participant_a_id IN ($6,$7) OR participant_b_id IN ($6,$7)))
        ON CONFLICT DO NOTHING`, [seat.id, seat.tournamentId, seat.roundId, seat.roundNumber, seat.bracketPosition,
        a, b, seat.mission, seat.createdAt, seat.updatedAt]);
      if (result.rowCount) await client.query(`
        INSERT INTO tournaments.tournament_audit_events (tournament_id,event_type,entity_type,entity_id,after,metadata)
        VALUES ($1,'double_forfeit_restored','match',$2,$3,$4)`, [seat.tournamentId, seat.id,
        { participantAId: a, participantBId: b, status: "double_forfeit" }, { cleanupEventId: match.cleanup_id }]);
      continue;
    }
    const both = !match.participant_a_id && !match.participant_b_id;
    const result = await client.query(`
      UPDATE tournaments.tournament_matches SET participant_a_id=$2, participant_b_id=$3,
        status=CASE WHEN $4 THEN 'double_forfeit' ELSE 'not_ready' END,
        match_points=CASE WHEN $4 THEN jsonb_build_object($2::int::text,0,$3::int::text,0) END,
        completed_at=CASE WHEN $4 THEN updated_at END, updated_at=NOW()
      WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM tournaments.tournament_matches other
        WHERE other.round_id=$5 AND other.id<>$1 AND
          (other.participant_a_id IN ($2,$3) OR other.participant_b_id IN ($2,$3)))`,
    [match.id, a, b, both, match.round_id]);
    if (both && result.rowCount) rounds.add(match.round_id);
  }
  if (rounds.size) await client.query(`
    UPDATE tournaments.tournament_rounds r SET status='completed', completed_at=NOW(), updated_at=NOW()
    WHERE id=ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM tournaments.tournament_matches m
      WHERE m.round_id=r.id AND m.status NOT IN ('completed','double_forfeit'))`, [[...rounds]]);
}

module.exports = {
  version: 232,
  name: "swiss_double_forfeit",
  async up(client) {
    // An unplayed pairing can be closed without inventing a rated game or a draw.
    await client.query(`
      ALTER TABLE tournaments.tournament_matches DROP CONSTRAINT tournament_matches_status_check,
        ADD CONSTRAINT tournament_matches_status_check CHECK (
          status IN ('not_ready','active','pending_confirmation','completed') OR
          (status='double_forfeit' AND NOT is_bye AND game_id IS NULL AND winner_participant_id IS NULL
            AND participant_a_id IS NOT NULL AND participant_b_id IS NOT NULL AND completed_at IS NOT NULL
            AND match_points IS NOT DISTINCT FROM jsonb_build_object(participant_a_id::text,0,participant_b_id::text,0))
        )`);
    await repairRemovedPairings(client);
  }
};
