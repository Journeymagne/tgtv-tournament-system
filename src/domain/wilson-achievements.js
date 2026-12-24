const { FACTION_RANKING_MIN_GAMES, wilsonScore } = require('../../public/game-data');
const { canonicalKillTeam } = require('./kill-teams');
const { realUserId, scoreTeam } = require('./kill-team-statistics');

const TIERS = [
  { key: 'experienced', threshold: 50, name: 'Опытный', nameEn: 'Experienced', emoji: '🥉' },
  { key: 'connoisseur', threshold: 60, name: 'Знаток', nameEn: 'Connoisseur', emoji: '🥈' },
  { key: 'master', threshold: 70, name: 'Мастер', nameEn: 'Master', emoji: '🥇' }
];

// Input must contain only publicly visible games. This is a current projection,
// so correcting/deleting a result or unpublishing an event also revokes badges.
function playerAchievements(games, userId) {
  if (!Number.isSafeInteger(userId) || userId <= 0) return [];
  const records = new Map();
  for (const game of games) {
    if (game.status !== 'completed' || !game.result || game.result.technical || game.players?.length !== 2) continue;
    const entries = game.players.map(player => ({ player,
      team: canonicalKillTeam(scoreTeam(game.result.scores?.[player.id] || {}) || scoreTeam(player)) }));
    if (entries.some(entry => !entry.team) || entries[0].team === entries[1].team) continue;
    const own = entries.find(entry => realUserId(entry.player, game) === userId);
    if (!own) continue;
    if (!records.has(own.team)) records.set(own.team, { team: own.team, games: 0, wins: 0 });
    const row = records.get(own.team);
    row.games++;
    if (Number(game.result.winnerId) === Number(own.player.id)) row.wins++;
  }
  return [...records.values()].sort((a, b) => a.team.localeCompare(b.team)).flatMap(row => {
    if (row.games < FACTION_RANKING_MIN_GAMES) return [];
    const score = wilsonScore(row.wins, row.games);
    return TIERS.filter(tier => score >= tier.threshold).map(tier => ({
      ...row, ...tier, wilsonScore: score, automatic: true, kind: 'player', userId
    }));
  });
}

const WIN_RATE = { percent: 67, minGames: 10, name: '67%', nameEn: '67%', emoji: '🎯' };

// Awarded for the game after which the win rate over all public results reads
// exactly 67%, the way the profile shows it. Later games do not take it away,
// but correcting an old result recounts it like the badges above.
// Input is newest first, as in the profile statistics.
function winRateAchievement(games, userId) {
  let played = 0, wins = 0;
  for (const game of [...games].reverse()) {
    if (game.status !== 'completed' || !game.result) continue;
    const player = game.players?.find(item => realUserId(item, game) === userId);
    if (!player) continue;
    played++;
    if (Number(game.result.winnerId) === Number(player.id)) wins++;
    if (played >= WIN_RATE.minGames && Math.round(wins / played * 100) === WIN_RATE.percent) {
      return { key: 'win-rate-67', ...WIN_RATE, wins, games: played, automatic: true, kind: 'player', userId };
    }
  }
  return null;
}

module.exports = { TIERS, WIN_RATE, playerAchievements, winRateAchievement };
