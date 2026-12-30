// Kill team totals: which games count, who won, and the averages. The server
// builds the tier list panel with these functions and the Statistics page its
// tables, so the same games give the same numbers in both places.
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./custom-kill-teams') : root.KTCustomKillTeams,
    node ? require('./game-data') : root.KTGameData, node ? require('./match-rules') : root.KTMatchRules);
  if (node) module.exports = api;
  else root.KTTeamTotals = api;
})(globalThis, function (customTeams, gameData, matchRules) {
  'use strict';

  function factionKey(team) {
    const custom = customTeams.parse(team);
    return custom ? 'studio:' + custom.id : team;
  }

  function realUserId(player, game) {
    const raw = player.userId === undefined && game.sourceType === 'challenge' ? player.id : player.userId;
    const id = Number(raw);
    return !player.isProxy && player.hasProfile !== false && Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  // Guest and proxy keys are local identities. Never merge equal numeric keys
  // from different tournaments, or distinct replacements at one seat.
  function playerKey(player, game) {
    const userId = realUserId(player, game);
    return userId ? 'user:' + userId : JSON.stringify(['guest', game.sourceType, game.tournament?.id ?? 'game:' + game.id,
      player.id, player.name || 'Player']);
  }

  // Kill teams did not play a technical win.
  function counted(game) {
    return game.status === 'completed' && Boolean(game.result) && !game.result.technical;
  }

  function outcome(game, player) {
    const winner = game.result?.winnerId ? Number(game.result.winnerId) : null;
    return !winner ? 'draws' : winner === Number(player.id) ? 'wins' : 'losses';
  }

  // teamOf(score, player) names the team in the official spelling.
  function entries(game, teamOf) {
    return (game.players || []).map(player => {
      const score = game.result?.scores?.[player.id] || {};
      const team = teamOf(score, player);
      return { player, score, team, custom: customTeams.parse(team), key: factionKey(team) };
    }).filter(entry => entry.team);
  }

  // Both sides of a game with known teams, or null.
  function sides(game, teamOf) {
    if ((game.players || []).length < 2) return null;
    const pair = entries({ ...game, players: game.players.slice(0, 2) }, teamOf);
    return pair.length === 2 ? pair : null;
  }

  const record = labels => ({ ...labels, games: 0, wins: 0, losses: 0, draws: 0 });
  function add(row, result) { row.games += 1; row[result] += 1; }
  function winRate(row) { return row.games ? Math.round(row.wins / row.games * 100) : null; }
  function average(points, games) { return games ? Math.round(points / games * 10) / 10 : null; }

  function rowFor(map, key, create) {
    if (!map.has(key)) map.set(key, create());
    return map.get(key);
  }

  const nameKey = value => String(value || '').trim().toLowerCase().replace(/[`']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const tacOpNames = new Map();
  // The official spelling of a tactical operation in the game's own pack.
  function tacOpName(value, game) {
    const raw = String(value || '').trim(), options = gameData.opsForGame(game).tacOpOptions;
    if (!tacOpNames.has(options)) tacOpNames.set(options, new Map(options.map(option => [nameKey(option), option])));
    return tacOpNames.get(options).get(nameKey(raw)) || raw;
  }

  function addTacOp(map, game, entry, result) {
    const name = tacOpName(entry.score.tacOp, game);
    if (!name) return;
    const row = rowFor(map, name, () => ({ ...record({ name }), points: 0, primaryGames: 0, primaryPoints: 0 }));
    const number = Number(entry.score.tac), points = Number.isFinite(number) ? number : 0;
    add(row, result);
    row.points += points;
    if (entry.score.primary === 'tac') {
      const bonus = entry.score.primaryBonus === undefined ? matchRules.primaryBonus(points) : Number(entry.score.primaryBonus) || 0;
      row.primaryGames += 1;
      row.primaryPoints += points + bonus;
    }
  }

  function tacOpRows(map) {
    return [...map.values()].map(({ points, primaryPoints, ...row }) => ({ ...row, winRate: winRate(row),
      avgPoints: average(points, row.games), avgPrimaryPoints: average(primaryPoints, row.primaryGames) }))
      .sort((a, b) => b.winRate - a.winRate || b.wins - a.wins || b.games - a.games ||
        b.avgPoints - a.avgPoints || a.name.localeCompare(b.name));
  }

  // One team's record, players, tactical operations and opponents. Mirror
  // matches are counted apart and leave the record alone. An official team's
  // record leaves out games against a custom one.
  function teamTotals(team, games, teamOf) {
    const custom = customTeams.parse(team), key = factionKey(team);
    const totals = { ...record(), matchGames: 0, mirrorGames: 0 };
    const players = new Map(), tacOps = new Map(), matchups = new Map(), played = [];
    for (const game of games) {
      if (!counted(game)) continue;
      const pair = sides(game, teamOf);
      if (!pair || (!custom && pair.some(entry => entry.custom))) continue;
      const own = pair.filter(entry => entry.key === key);
      if (!own.length) continue;
      totals.matchGames += 1;
      if (own.length === 2) { totals.mirrorGames += 1; continue; }
      const entry = own[0], opponent = pair.find(item => item !== entry), result = outcome(game, entry.player);
      add(totals, result);
      add(rowFor(players, playerKey(entry.player, game), () => record({ id: entry.player.id,
        userId: realUserId(entry.player, game), name: entry.player.name || 'Player' })), result);
      add(rowFor(matchups, opponent.key, () => record({ team: opponent.custom?.name || opponent.team, value: opponent.team })), result);
      addTacOp(tacOps, game, entry, result);
      played.push({ game, entry, opponent, result });
    }
    return { totals, players: rankPlayers([...players.values()]), tacOps: tacOpRows(tacOps), matchups: [...matchups.values()], played };
  }

  function rankPlayers(rows) {
    let rank = 0;
    return rows.map(row => ({ ...row, winRate: winRate(row), wilsonScore: gameData.wilsonScore(row.wins, row.games) }))
      .sort((a, b) => b.wilsonScore - a.wilsonScore || b.wins - a.wins || b.games - a.games || a.name.localeCompare(b.name))
      .map(row => {
        const provisional = row.games < gameData.FACTION_RANKING_MIN_GAMES;
        return { ...row, provisional, rank: provisional ? null : ++rank };
      });
  }

  return { factionKey, realUserId, playerKey, counted, outcome, entries, sides, record, add, winRate, average, tacOpName, addTacOp, tacOpRows, teamTotals };
});
