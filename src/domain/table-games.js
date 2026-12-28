const { approvedOpsPacks, DEFAULT_APPROVED_OPS } = require("../../public/game-data");
const { validLayout } = require("../../public/map-catalog");
const customTeams = require("../../public/custom-kill-teams");
const { HttpError } = require("../http/io");
const { KILLZONES, KILL_TEAMS, optionalKillTeam } = require("./kill-teams");
const { calculateApprovedOps } = require("./scoring");

const SIDES = ["red", "blue"];
const OPS = ["crit", "tac", "kill"];
const OP_NAMES = { crit: "Crit Op", tac: "Tac Op", kill: "Kill Op" };
const STEAM_ID = /^7656119\d{10}$/;
const MATCH_TYPES = ["tournament_match", "team_match_game"];
const KEY = /^[A-Za-z0-9-]{24,80}$/;
// Names on the table that differ from the ones Companion stores.
const TEAM_ALIASES = { exoditedragonmasters: "Dragon Masters", imperialnavybreachers: "Navy Breachers", murderwings: "Murderwing" };
const OP_ALIASES = { archeotech: "Unlock Archeotech" };

const object = value => value && typeof value === "object" && !Array.isArray(value);
// The messages below are read in Tabletop Simulator, where the table speaks English.
const bad = message => { throw new HttpError(400, message); };
const nameKey = value => String(value || "").toLowerCase().replace(/&/g, " and ").replace(/^\s*\d+[.\s]+/, "").replace(/[^a-z0-9]/g, "");
const teamByKey = new Map(KILL_TEAMS.map(team => [nameKey(team), team]));

function text(value, max) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";
}
function steamId(value) {
  return typeof value === "string" && STEAM_ID.test(value) ? value : bad("Invalid Steam ID.");
}
function pickOp(value, options) {
  const key = nameKey(text(value, 80));
  const name = OP_ALIASES[key] || value;
  return key ? options.find(option => nameKey(option) === nameKey(name)) || "" : "";
}
// The table knows a custom team only by its Studio name. Two approved teams with
// one name cannot be told apart, so neither is picked.
function pickCustomTeam(value, approved) {
  const same = approved.filter(team => team.name.trim().toLowerCase() === value.toLowerCase());
  return same.length === 1 ? same[0].value : "";
}
function pickTeam(value, approved) {
  const name = text(value, 200), key = nameKey(name);
  if (TEAM_ALIASES[key] || teamByKey.has(key)) return TEAM_ALIASES[key] || teamByKey.get(key);
  try { return optionalKillTeam(name); } catch { return pickCustomTeam(name, approved); }
}
const unknownTeam = value => Boolean(text(value, 200)) && !pickTeam(value, []);
function points(value) {
  return Number.isInteger(value) && value >= 0 && value <= 6 ? value : bad("Operation points must be whole numbers from 0 to 6.");
}

function side(value, pack, approved) {
  if (!object(value)) bad("Both players are required.");
  return {
    team: pickTeam(value.team, approved), crit: points(value.crit), tac: points(value.tac), kill: points(value.kill),
    primary: OPS.includes(value.primary) ? value.primary : "", tacOp: pickOp(value.tacOp, pack.tacOpOptions)
  };
}

// What an ordinary send must contain. "Force send" skips this list.
function missing(game) {
  const list = [];
  if (!game.critOp) list.push("the Crit Op card");
  if (!game.killzone) list.push("the killzone");
  for (const color of SIDES) {
    const player = game[color], name = color === "red" ? "Red" : "Blue";
    if (!player.team) list.push(`${name}: kill team`);
    for (const op of OPS) if (!player[op]) list.push(`${name}: ${OP_NAMES[op]} points`);
    if (!player.primary) list.push(`${name}: Primary Op`);
    if (!player.tacOp) list.push(`${name}: Tac Op`);
  }
  return list;
}

// The tournament pairing the players chose at the table.
function pickMatch(value) {
  if (value == null) return null;
  if (!object(value) || !MATCH_TYPES.includes(value.type) || !Number.isInteger(value.id) || value.id < 1 || value.id > 2147483647) bad("Invalid tournament match.");
  return { type: value.type, id: value.id };
}

function tableKey(value) {
  return typeof value === "string" && KEY.test(value) ? value : bad("Invalid game key.");
}

// `approved`: the custom teams with the Seal Of Approval, as listApprovedKillTeams returns them.
function tablePayload(body, approved = []) {
  if (!object(body.red) || !object(body.blue)) bad("Both players are required.");
  const players = Object.fromEntries(SIDES.map(color => [color, { steamId: steamId(body[color].steamId), name: text(body[color].name, 80) }]));
  if (players.red.steamId === players.blue.steamId) bad("Red and Blue must be two different players.");
  const packId = typeof body.approvedOpsId === "string" && Object.hasOwn(approvedOpsPacks, body.approvedOpsId) ? body.approvedOpsId : "";
  const force = body.force === true;
  if (!packId && !force) bad("This mission pack is not supported by Companion. Use Approved Ops 2025 or 2026.");
  const pack = approvedOpsPacks[packId || DEFAULT_APPROVED_OPS];
  const killzone = KILLZONES.includes(body.killzone) ? body.killzone : "";
  const game = {
    approvedOpsId: pack.id, critOp: pickOp(body.critOp, pack.critOpOptions), killzone,
    layout: killzone && Number.isInteger(body.layout) && validLayout(killzone, body.layout) ? body.layout : null,
    red: side(body.red, pack, approved), blue: side(body.blue, pack, approved)
  };
  const match = pickMatch(body.match), rated = !match && body.rated === true;
  if (match) game.match = match;
  const gaps = missing(game);
  if (gaps.length && !force) throw new HttpError(422, "The score is not complete. Missing: " + gaps.join(", ") + ".");
  if (gaps.length && match) throw new HttpError(422, "A tournament needs the complete score. Missing: " + gaps.join(", ") + ".");
  // Ratings use the scoring of a Companion game, and it needs both Primary Ops.
  if (rated && SIDES.some(color => !game[color].primary)) {
    throw new HttpError(422, "A rated game needs the Primary Op of both players. Fill them in or send it unrated.");
  }
  if (rated && SIDES.some(color => customTeams.parse(game[color].team))) {
    throw new HttpError(422, "A game with a custom team cannot be rated. Send it unrated.");
  }
  return { rated, players, game };
}

function sideScore(player) {
  if (player.primary) {
    return calculateApprovedOps({ crit: player.crit, tac: player.tac, kill: player.kill, primary: player.primary,
      faction: player.team, tacOp: player.tacOp }, [player.team]);
  }
  return { crit: player.crit, kill: player.kill, tac: player.tac, faction: player.team, tacOp: player.tacOp,
    primary: "", primaryScore: 0, primaryBonus: 0, total: player.crit + player.tac + player.kill };
}

// The same shape as a game result, keyed by the two account ids.
function tableResult(game, redKey, blueKey) {
  const red = sideScore(game.red), blue = sideScore(game.blue);
  const known = game.killzone || game.critOp || game.layout;
  return {
    winnerId: red.total === blue.total ? null : red.total > blue.total ? redKey : blueKey,
    scores: { [redKey]: red, [blueKey]: blue },
    killzone: known ? { killzone: game.killzone, critOp: game.critOp, layout: game.layout } : null,
    tiebreakers: null
  };
}

module.exports = { SIDES, tableKey, tablePayload, tableResult, sideScore, missing, unknownTeam, steamId, text };
