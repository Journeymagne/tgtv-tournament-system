(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KTMiniSorting = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const columns = {
    standings: { rank: 'number', name: 'text', points: 'number', totalVp: 'number', strengthOfSchedule: 'number', totalPrimary: 'number',
      individualWins: 'number', vpDiff: 'number', tacOpPoints: 'number' }
  };
  const teamMetricByTiebreaker = { individual_wins: 'individualWins', vp_diff: 'vpDiff', total_primary: 'totalPrimary',
    total_vp: 'totalVp', strength_of_schedule: 'strengthOfSchedule', tac_op: 'tacOpPoints' };
  // The figures a standings table shows after the points. Team rosters are
  // ranked by the tie-breakers of their tournament, so the table shows those,
  // in that order, as teamStandingsTable() of the website does.
  function standingsMetrics(tournament) {
    if (tournament.participantMode !== 'team') {
      return ['totalVp', 'strengthOfSchedule', ...(tournament.tiebreakerOrder?.includes('total_primary') ? ['totalPrimary'] : [])];
    }
    const order = tournament.pairingType === 'wtc_doubles' ? ['individual_wins', 'strength_of_schedule', 'total_vp', 'tac_op']
      : tournament.teamTiebreakerOrder ?? (tournament.pairingType === 'doubles' ? ['strength_of_schedule', 'total_vp'] : ['individual_wins', 'total_vp', 'tac_op']);
    const metrics = order.map(key => teamMetricByTiebreaker[key]).filter(Boolean);
    // The classic format scores each player, so its table always carries these four.
    if (tournament.pairingType === 'sword_shield_classic') {
      for (const key of ['individualWins', 'vpDiff', 'totalVp', 'tacOpPoints']) if (!metrics.includes(key)) metrics.push(key);
    }
    return metrics;
  }
  function sortRows(rows, view, fields, locale) {
    if (!view.key || !Object.hasOwn(fields, view.key)) return rows.slice();
    const type = fields[view.key], sign = view.direction === 'asc' ? 1 : -1;
    const value = row => {
      const raw = row[view.key];
      if (raw == null || String(raw).trim() === '' || ['—', '–', '-'].includes(String(raw).trim())) return null;
      if (type === 'text') return String(raw);
      const number = Number(raw);
      return Number.isFinite(number) ? number : null;
    };
    return rows.map((row, index) => ({ row, index, value: value(row) })).sort((a, b) => {
      if (a.value === null || b.value === null) return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1;
      const difference = type === 'text' ? a.value.localeCompare(b.value, locale, { numeric: true, sensitivity: 'base' }) : a.value - b.value;
      return difference * sign || a.index - b.index;
    }).map(item => item.row);
  }
  function toggle(view, key, fields) {
    if (!Object.hasOwn(fields, key)) return;
    view.direction = view.key === key ? (view.direction === 'asc' ? 'desc' : 'asc') : fields[key] === 'text' || key === 'rank' ? 'asc' : 'desc';
    view.key = key;
  }
  return { columns, sortRows, toggle, standingsMetrics };
});
