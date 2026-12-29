const { HttpError } = require('../http/io');
const { gameResultRevision } = require('./views');
const { teamGameNeedsConfirmation } = require('../domain/team-game-permissions');
const games = require('./games');

async function gameDetail(ctx) {
  const { game } = await games.getOne(ctx);
  if (game.tournament?.id && !game.tournament.status) {
    const tournament = await require('../db/repositories/tournaments').findById(ctx.client, game.tournament.id, { compactTournament: ctx.compactTournament === true });
    if (tournament) game.tournament = { ...game.tournament, status: tournament.status, format: tournament.format };
  }
  const participant = game.players.some(player => (player.userId ?? player.id) === ctx.user.id && !player.isProxy);
  const ownSubmission = game.pendingResult?.submittedBy === ctx.user.id;
  const permissions = game.resultPermissions || {
    canSubmit: participant && (game.status === 'open' || (game.status === 'pending_confirmation' && ownSubmission)),
    canReview: participant && game.status === 'pending_confirmation' && !ownSubmission
  };
  if (game.tournament && game.tournament.status !== 'in_progress') {
    permissions.canSubmit = false;
    permissions.canReview = false;
  }
  const confirmationRequired = game.sourceType === 'team_match_game'
    ? teamGameNeedsConfirmation(game.tournament, permissions, game.status)
    : game.sourceType !== 'tournament_match' || game.status === 'pending_confirmation' || game.tournament?.requireResultConfirmation === true;
  return { game: { ...game, resultPermissions: permissions, confirmationRequired, revision: game.resultRevision } };
}

async function changeResult(ctx) {
  await require('../db/rating-write-lock').acquireRatingWriteLock(ctx.client);
  const initial = await games.getOne(ctx);
  // Match the site's provider -> tournament -> pairing -> game lock order.
  if (initial.game.tournament?.id) {
    await require('../db/repositories/tournaments').lockProviderForTournament(ctx.client, initial.game.tournament.id);
    await ctx.client.query('SELECT id FROM tournaments WHERE id=$1 FOR UPDATE', [initial.game.tournament.id]);
    if (initial.game.sourceType === 'team_match_game') {
      await ctx.client.query('SELECT id FROM tournament_team_matches WHERE id=$1 FOR UPDATE', [initial.game.sourceId]);
    }
  }
  // Even identical scores can be submitted again at a different point in the Elo timeline.
  const game = await games.lockGame(ctx.client, ctx.params.id);
  if (ctx.body?.revision !== gameResultRevision(game)) throw new HttpError(409, 'Результат изменился. Обновите матч перед сохранением.');
  if (ctx.params.action === 'result') await games.submitResult(ctx);
  else await games.respondToResult(ctx);
  return gameDetail(ctx);
}

module.exports = { gameDetail, changeResult };
