const TOURNAMENT = { id: 39, slug: "unlimited" };
// Every 12-0 recorded by hand in Turbo: Unlimited before technical wins existed.
// The organizer asked for them to count as technical wins. Later rounds already
// lock these results in the application.
const MATCH_IDS = [604, 638, 648, 727, 731, 732, 734];
const WIN = 12;

function technicalResult(result) {
  if (!result || result.technical) return null;
  const totals = Object.entries(result.scores || {}).map(([key, score]) => [key, Number(score?.total)]);
  if (totals.length !== 2) return null;
  const winner = String(result.winnerId);
  if (!totals.every(([key, total]) => total === (key === winner ? WIN : 0))) return null;
  if (!totals.some(([key]) => key === winner)) return null;
  const { scoresByParticipantId, ...kept } = result;
  return {
    ...kept,
    technical: true,
    scores: Object.fromEntries(totals.map(([key, total]) => [key, {
      crit: 0, kill: 0, tac: 0, faction: "", tacOp: "", primary: "crit", primaryScore: 0, primaryBonus: 0, total
    }])),
    killzone: null,
    tiebreakers: null,
    challengeCredit: false
  };
}

module.exports = {
  version: 187,
  name: "turbo_unlimited_technical_wins",
  // Winner, total, match points and Elo stay as they were. The audit event keeps
  // the original result, so any match can be restored from it.
  async up(client) {
    const { rows } = await client.query(
      `SELECT m.id AS match_id, g.id AS game_id, g.result
       FROM tournaments.tournament_matches m
       JOIN tournaments.tournaments t ON t.id = m.tournament_id
       JOIN tournaments.games g ON g.id = m.game_id
       WHERE t.id = $1 AND t.slug = $2 AND m.id = ANY($3::int[])
         AND m.status = 'completed' AND g.status = 'completed'
       ORDER BY g.id FOR UPDATE OF g`,
      [TOURNAMENT.id, TOURNAMENT.slug, MATCH_IDS]
    );
    for (const row of rows) {
      const result = technicalResult(row.result);
      if (!result) continue;
      await client.query("UPDATE tournaments.games SET result = $2::jsonb WHERE id = $1", [row.game_id, JSON.stringify(result)]);
      await client.query(
        `INSERT INTO tournaments.tournament_audit_events
           (tournament_id, event_type, entity_type, entity_id, before, after, metadata)
         VALUES ($1, 'technical_win_converted', 'match', $2, $3::jsonb, $4::jsonb, $5::jsonb)`,
        [TOURNAMENT.id, row.match_id, JSON.stringify({ result: row.result }), JSON.stringify({ result }),
          JSON.stringify({ gameId: row.game_id, reason: "organizer_request" })]
      );
    }
  }
};
