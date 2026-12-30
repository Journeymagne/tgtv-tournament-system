const { HttpError } = require("../http/io");
const { opsForGame } = require("../../public/game-data");
const { registeredFactions, isClassifiedKillTeam } = require("../domain/tournaments/factions");
const { participantResultKey } = require("../domain/tournaments/results");
const { resolveTournamentResultSides } = require("./tournament-result-context");
const { sideScore, SIDES } = require("../domain/table-games");
const usersRepo = require("../db/repositories/users");
const gamesRepo = require("../db/repositories/games");
const participantsRepo = require("../db/repositories/tournament-participants");
const gameParticipantsRepo = require("../db/repositories/game-participants");
const matchesRepo = require("../db/repositories/tournament-matches");
const tournamentsRepo = require("../db/repositories/tournaments");
const store = require("../db/repositories/table-games");

// Red's and Blue's seats in the match, or null when somebody else plays it now.
async function seats(client, match, ids) {
  let sides;
  if (match.type === "tournament_match") {
    const row = await matchesRepo.findById(client, match.id);
    const resolved = await resolveTournamentResultSides(client, row, await participantsRepo.listByTournament(client, match.tournament_id));
    sides = [resolved.participantA, resolved.participantB].map(side => ({ userId: side.isProxy ? null : side.userId, key: participantResultKey(side), factions: registeredFactions(side) }));
  } else {
    sides = (await gameParticipantsRepo.listByGameIds(client, [match.id]))
      .map(side => ({ userId: side.isProxy ? null : side.userId, key: side.resultKey, factions: registeredFactions(side) }));
  }
  const [red, blue] = ids.map(id => sides.find(side => side.userId === id));
  return red && blue ? { red, blue } : null;
}

// The players' running tournament matches. A match fits the game on the table
// when both kill teams are the registered ones and the mission pack is the same.
async function findMatches(client, game, redId, blueId) {
  const found = [];
  for (const match of await store.openMatches(client, redId, blueId)) {
    const sides = await seats(client, match, [redId, blueId]);
    if (!sides) continue;
    const tournament = await tournamentsRepo.findById(client, match.tournament_id);
    const teams = SIDES.every(color => (!tournament.classifiedOnly || isClassifiedKillTeam(game[color].team)) &&
      (!sides[color].factions.length || sides[color].factions.includes(game[color].team)));
    found.push({ type: match.type, id: match.id, tournament, round: match.round_number, sides,
      problem: opsForGame(tournament).id !== game.approvedOpsId ? "pack" : teams ? null : "teams" });
  }
  return found;
}

// Red submits and Blue confirms through the same functions as on the site: both
// agreed to this score at the table.
async function saveMatch(client, game, redId, blueId) {
  const match = (await findMatches(client, game, redId, blueId)).find(item => item.type === game.match.type && item.id === game.match.id);
  if (!match) throw new HttpError(409, "This tournament match is no longer open. Its result may already be in Companion.");
  if (match.problem === "pack") throw new HttpError(409, `${match.tournament.name} uses another mission pack.`);
  if (match.problem) throw new HttpError(409, `The kill teams differ from the ones registered for ${match.tournament.name}.`);
  const individual = match.type === "tournament_match";
  const read = () => individual ? matchesRepo.findById(client, match.id) : gamesRepo.findById(client, match.id);
  const { freshUser } = require("./authorization");
  const people = {};
  for (const [color, id] of [["red", redId], ["blue", blueId]]) people[color] = await freshUser(client, (await usersRepo.findByIds(client, [id]))[0]);
  const scores = {};
  for (const color of SIDES) {
    const { crit, tac, kill, primary, team, tacOp } = game[color];
    scores[match.sides[color].key] = { crit, tac, kill, primary, faction: team, tacOp };
  }
  const tied = sideScore(game.red).total === sideScore(game.blue).total;
  const body = { scores, killzone: { killzone: game.killzone, critOp: game.critOp, layout: game.layout },
    ...(tied && (match.tournament.format === "single_elimination" || match.tournament.requireMatchTiebreakers) && { tiebreakers: { enabled: true, apl: Object.fromEntries(SIDES.map(color => [match.sides[color].key, 0])) } }) };
  // A result entered on the site but not confirmed yet can only be replaced by its author.
  const waiting = (await read()).pendingResult?.submittedBy === blueId;
  const [author, other] = waiting ? [people.blue, people.red] : [people.red, people.blue];
  const act = (action, user) => individual
    ? require("./tournaments")[action === "submit" ? "submitResult" : "confirmResult"]({ client, user, omitView: true, body,
      params: { id: match.tournament.id, matchId: match.id } })
    : require("./team-tournaments").handleGameRequest({ client, user, body, params: { id: match.id } }, action);
  try { await act("submit", author); } catch (error) {
    // APL, turn five and the roll-off must be reported in Companion.
    if (tied && /turn five|roll-off/.test(error.message)) throw new HttpError(409, "The score is tied and the tournament needs a winner. Enter this result in Companion with its tiebreakers.");
    throw error;
  }
  if ((await read()).status === "pending_confirmation") await act("confirm", other);
  const saved = await read();
  // Choices the players revealed on the site before the game replace the ones sent from the table.
  for (const color of SIDES) {
    const result = saved.result?.scores?.[match.sides[color].key];
    if (!result) throw new HttpError(409, "The tournament did not accept this result. Enter it in Companion.");
    if (result.total !== sideScore(game[color]).total || result.tacOp !== game[color].tacOp) {
      throw new HttpError(409, `${color === "red" ? "Red" : "Blue"} revealed another Primary Op or Tac Op in Companion before the game. Correct it on the scoreboard and send again.`);
    }
  }
  return { gameId: individual ? saved.gameId : saved.id, result: saved.result };
}

module.exports = { findMatches, saveMatch };
