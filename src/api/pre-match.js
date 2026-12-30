const { HttpError, ValidationError } = require("../http/io");
const { requireKillTeam } = require("../domain/kill-teams");
const { primaryInput } = require("../domain/validation");
const { assertClassifiedTeam, registeredFactions } = require("../domain/tournaments/factions");
const tournaments = require("../db/repositories/tournaments");
const cards = require("../../public/approved-ops-2026/manifest");

const customTeams = require("../../public/custom-kill-teams");
const { registeredArchetypes } = require("../db/repositories/approved-kill-teams");

const passed = { faction: "", tacOp: "", primary: "", passed: true };
const cacheHeaders = { "Cache-Control": "private, no-store", Vary: "Authorization, Cookie" };

function usesTournamentDeck(game, tournament = game.tournament) {
  return Boolean(tournament) && game.approvedOpsId === "approved-ops-2026";
}

async function readState(client, gameId) {
  const { rows } = await client.query("SELECT choices, revealed FROM game_pre_match WHERE game_id = $1", [gameId]);
  return rows[0] || { choices: {}, revealed: false };
}

function cannotChoose(player) {
  return player.isProxy || (Object.hasOwn(player, "userId") && player.userId === null);
}

function snapshot(game, user, state) {
  const mine = game.players.find(player => !cannotChoose(player) && (player.userId ?? player.id) === user?.id)?.id ?? null;
  const view = { phase: "off", mine, ready: [], choices: {} };
  if (!usesTournamentDeck(game) || game.players.length !== 2 || game.status === "cancelled") return view;
  if (!state.revealed && game.tournament.tacOpChoice !== true) return view;
  const choices = {};
  for (const player of game.players) {
    const choice = state.choices[player.id] || (cannotChoose(player) ? passed : null);
    if (!choice) continue;
    view.ready.push(player.id);
    choices[player.id] = { faction: choice.faction, tacOp: choice.tacOp, primary: choice.primary, passed: choice.passed };
  }
  if (view.ready.length === 2 && (state.revealed || game.players.every(cannotChoose))) {
    return { ...view, phase: "revealed", choices };
  }
  if (game.status !== "open") return view;
  return { ...view, phase: view.ready.length === 2 ? "ready" : "choosing" };
}

function confirmedChoice(body, player, customArchetypes, tournament) {
  assertClassifiedTeam(tournament, body.faction);
  const custom = customTeams.parse(body.faction);
  const faction = custom ? body.faction : requireKillTeam(body.faction);
  const allowed = registeredFactions(player);
  if ((custom || allowed.length) && !allowed.includes(faction)) throw new ValidationError("Choose a registered faction for this game");
  const card = cards.find(item => item.type === "tac" && item.name === body.tacOp);
  const archetypes = require("../../public/approved-ops-2026/archetypes");
  const available = custom ? customArchetypes?.[custom.id] : archetypes[faction];
  if (!card || !available?.includes(card.archetype)) {
    throw new ValidationError("Choose a Tac Op available to this faction");
  }
  if (faction === "Blades of Khaine" && card.archetype !== "Seek & Destroy" && body.aspectArchetype !== card.archetype) {
    throw new ValidationError("Choose the archetype for the most common Aspect in your kill team");
  }
  return { faction, tacOp: card.name, primary: primaryInput(body.primary), passed: false };
}

async function playerSnapshot(client, game, user, state) {
  const view = snapshot(game, user, state);
  if (view.phase !== "choosing") return view;
  const player = game.players.find(side => side.id === view.mine);
  if (!player) return view;
  const ids = registeredFactions(player).map(customTeams.parse).filter(Boolean).map(team => team.id);
  if (game.tournament?.customAllowed && ids.length) view.customArchetypes = await registeredArchetypes(client, game.tournament.id, ids);
  return view;
}

async function viewForGame(client, game, user) {
  const state = usesTournamentDeck(game) ? await readState(client, game.id) : { choices: {} };
  return playerSnapshot(client, game, user, state);
}

async function get(ctx) {
  const { game } = await require("./games").getOne({ ...ctx, compactTournament: true });
  return { body: await viewForGame(ctx.client, game, ctx.user), headers: cacheHeaders };
}

async function change(ctx) {
  const { client, body } = ctx;
  let user = ctx.user;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ValidationError("Invalid pre-match request");
  const games = require("./games");
  const candidate = (await games.getOne({ ...ctx, compactTournament: true })).game;
  if (candidate.tournament?.id) {
    const tournament = await tournaments.lockById(client, candidate.tournament.id);
    if (tournament?.providerId) user = await require("./authorization").freshUser(client, user);
    if (tournament?.status !== "in_progress") throw new HttpError(409, "Tournament is not in progress");
  }
  // All writers take the game lock before reading the sealed choices. The two
  // sides therefore become visible in the same commit, including on retries.
  const locked = await games.lockGame(client, candidate.id);
  const game = await games.viewOf(client, locked, { compactTournament: true });
  const state = await readState(client, game.id);
  const current = await playerSnapshot(client, game, user, state);
  if (current.mine === null) throw new HttpError(403, "Only a player in this game can set or reveal choices");
  if (game.status !== "open" || current.phase === "off") throw new HttpError(409, "Pre-match choices are unavailable");
  const player = game.players.find(side => side.id === current.mine);
  const opponent = game.players.find(side => side.id !== current.mine);
  const ownChoice = state.choices[player.id];
  const action = body.action;
  if (Object.hasOwn(body, "passOpponent") && typeof body.passOpponent !== "boolean") throw new ValidationError("Invalid opponent pass");
  if (action === "reveal") {
    if (current.phase === "revealed") return { body: current, headers: cacheHeaders };
    if (current.phase !== "ready") throw new HttpError(409, "Both players must be ready before revealing choices");
    state.revealed = true;
  } else {
    if (!["pass", "confirm", "pass-opponent"].includes(action)) throw new ValidationError("Invalid pre-match action");
    if (current.phase === "revealed") throw new HttpError(409, "The choices have already been revealed");
    if (action === "pass-opponent") {
      if (!ownChoice) throw new HttpError(409, "Confirm your own choice first");
    } else {
      const sameConfirmation = action === "confirm" && ownChoice && !ownChoice.passed && !ownChoice.byOpponent &&
        ["faction", "tacOp", "primary"].every(key => ownChoice[key] === body[key]);
      const choice = sameConfirmation ? ownChoice : action === "pass" ? passed :
        confirmedChoice(body, player, current.customArchetypes, game.tournament);
      if (ownChoice && !ownChoice.byOpponent && Object.keys(choice).some(key => ownChoice[key] !== choice[key])) {
        throw new HttpError(409, "Your choice has already been confirmed");
      }
      state.choices[player.id] = choice;
    }
    if ((action === "pass-opponent" || body.passOpponent) && !state.choices[opponent.id]) {
      state.choices[opponent.id] = { ...passed, byOpponent: true };
    }
  }
  await client.query(`INSERT INTO game_pre_match (game_id, choices, revealed) VALUES ($1, $2::jsonb, $3)
    ON CONFLICT (game_id) DO UPDATE SET choices = EXCLUDED.choices, revealed = EXCLUDED.revealed`,
  [game.id, JSON.stringify(state.choices), state.revealed]);
  return { body: await playerSnapshot(client, game, user, state), headers: cacheHeaders };
}

async function resultBody(client, game, body, tournament = null, participants = [], { skipUnrevealed = false } = {}) {
  if (!usesTournamentDeck(game, tournament) || (participants.length === 2 && participants.every(cannotChoose))) return body;
  const state = await readState(client, game.id);
  if (!state.revealed) {
    // Previously recorded results can predate this workflow or come from a
    // round played with it disabled. The persisted result identifies them.
    if (skipUnrevealed || tournament.tacOpChoice !== true || game.result || game.pendingResult) return body;
    throw new HttpError(409, "Reveal pre-match choices before submitting the result");
  }
  if (skipUnrevealed) throw new HttpError(409, "Players have revealed their choices. Review the result before saving.");
  const scores = { ...body.scores };
  for (const [key, choice] of Object.entries(state.choices)) {
    if (choice.passed) continue;
    scores[key] = { ...scores[key], faction: choice.faction, tacOp: choice.tacOp, primary: choice.primary };
  }
  return { ...body, scores };
}

module.exports = { get, change, viewForGame, resultBody };
