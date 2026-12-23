const { currentRatingSeason } = require("../../../public/game-data");

// Both the live count and the archived replay use the same rated participants.
function playerResults(venue, start, end, includeHistory = "") {
  return `SELECT g.id, COALESCE(g.submitted_at, g.created_at) AS played_at, gp.user_id,
      ${includeHistory ? "t.history_key," : ""}
      CASE WHEN g.result->>'winnerId' IS NULL THEN 'draws'
           WHEN g.result->>'winnerId' = gp.result_key::text THEN 'wins'
           ELSE 'losses' END AS outcome,
      (CASE WHEN ${venue} = 'combined' THEN g.elo->'combined' ELSE g.elo END)->gp.result_key::text AS entry
    FROM games g
    JOIN game_participants gp ON gp.game_id = g.id AND gp.user_id IS NOT NULL AND NOT gp.is_proxy
    ${includeHistory}
    WHERE g.status = 'completed' AND g.result IS NOT NULL AND g.elo IS NOT NULL
      AND (${venue} = 'combined' OR g.venue_mode = ${venue})
      AND (${start}::timestamptz IS NULL OR COALESCE(g.submitted_at,g.created_at) >= ${start})
      AND (${end}::timestamptz IS NULL OR COALESCE(g.submitted_at,g.created_at) < ${end})`;
}

function teamResults(venue, start, end) {
  return `SELECT m.id AS match_id, m.completed_at, t.venue_mode, t.history_key, r.team_id,
      (CASE WHEN ${venue}='combined' THEN m.team_elo->'combined' ELSE m.team_elo END)->r.team_id::text AS elo,
      CASE WHEN r.id=m.roster_a_id THEN m.team_tournament_points_a - m.team_tournament_points_b
           ELSE m.team_tournament_points_b - m.team_tournament_points_a END AS tp_margin
    FROM tournament_team_matches m JOIN tournaments t ON t.id=m.tournament_id
    JOIN tournament_team_rosters r ON r.id IN (m.roster_a_id,m.roster_b_id)
    WHERE m.team_elo IS NOT NULL AND m.phase='completed' AND (${venue}='combined' OR t.venue_mode=${venue})
      AND (${start}::timestamptz IS NULL OR m.completed_at >= ${start})
      AND (${end}::timestamptz IS NULL OR m.completed_at < ${end})`;
}

// Join before ORDER BY and pagination, preserving ranks and inactive accounts.
function seasonStats(enabled, team, mode, params, { allTime = false } = {}) {
  if (!enabled) return { columns: "", join: "", sorts: {} };
  const season = currentRatingSeason();
  const bind = value => "$" + params.push(value);
  const keys = [bind(mode), bind(allTime ? null : season.startsAt), bind(allTime ? null : season.endsAt)];
  const results = team
    ? `SELECT team_id AS participant,
         CASE WHEN tp_margin > 0 THEN 'wins' WHEN tp_margin < 0 THEN 'losses' ELSE 'draws' END AS outcome
       FROM (${teamResults(...keys)}) matches WHERE elo IS NOT NULL AND elo <> 'null'::jsonb`
    : `SELECT user_id AS participant, outcome FROM (${playerResults(...keys)}) games
       WHERE entry IS NOT NULL AND entry <> 'null'::jsonb AND NOT COALESCE((entry->>'fixed')::boolean, false)`;
  return {
    columns: `, COALESCE(stats.games, 0) AS games, COALESCE(stats.wins, 0) AS wins,
      COALESCE(stats.losses, 0) AS losses, COALESCE(stats.draws, 0) AS draws`,
    join: `LEFT JOIN (
      SELECT participant, count(*)::int AS games,
        count(*) FILTER (WHERE outcome='wins')::int AS wins,
        count(*) FILTER (WHERE outcome='losses')::int AS losses,
        count(*) FILTER (WHERE outcome='draws')::int AS draws
      FROM (${results}) results GROUP BY participant
    ) stats ON stats.participant = ${team ? "pt.id" : "users.id"}`,
    sorts: { games: "games", wins: "wins", losses: "losses", draws: "draws",
      winRate: "COALESCE(wins::numeric / NULLIF(games, 0), 0)", end: "selected_rating" }
  };
}

function seasonRecord({ games, wins, losses, draws }) {
  return games === undefined ? {} : { games, wins, losses, draws };
}

module.exports = { playerResults, teamResults, seasonStats, seasonRecord };
