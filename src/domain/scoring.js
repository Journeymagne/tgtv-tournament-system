const { approvedOpsPacks, DEFAULT_APPROVED_OPS, LEGACY_APPROVED_OPS } = require("../../public/game-data");
const { validLayout, editionName } = require("../../public/map-catalog");
const customTeams = require("../../public/custom-kill-teams");
const { ValidationError } = require("../http/io");
const { KILLZONES, CRIT_OPS, optionalKillTeam } = require("./kill-teams");
const {
  scoreInput,
  primaryInput,
  aplInput,
  optionalTextInput
} = require("./validation");

function normalizeApprovedOpsId(value = DEFAULT_APPROVED_OPS) {
  if (typeof value !== "string" || !Object.hasOwn(approvedOpsPacks, value)) {
    throw new ValidationError("Choose a valid Approved Ops pack");
  }
  return value;
}

function calculateApprovedOps(player = {}, registeredFactions = []) {
  const ops = {
    crit: scoreInput(player.crit),
    kill: scoreInput(player.kill),
    tac: scoreInput(player.tac)
  };
  const primary = primaryInput(player.primary);
  const primaryBonus = Math.ceil(ops[primary] / 2);

  return {
    crit: ops.crit,
    kill: ops.kill,
    tac: ops.tac,
    faction: registeredFactions.includes(player.faction) && customTeams.parse(player.faction)
      ? player.faction : optionalKillTeam(player.faction),
    tacOp: optionalTextInput(player.tacOp, "Tac Op"),
    primary,
    primaryScore: ops[primary],
    primaryBonus,
    total: ops.crit + ops.kill + ops.tac + primaryBonus
  };
}

function parseKillzone(input, critOps = CRIT_OPS) {
  const source = input || {};
  const killzone = optionalTextInput(source.killzone, "Killzone");
  const critOp = optionalTextInput(source.critOp, "Crit Op");
  const layoutText = String(source.layout || "").trim();

  const layout = layoutText ? Number(layoutText) : null;
  if (layout !== null && !validLayout(killzone, layout)) throw new ValidationError("Choose a valid layout for this map set");
  if (killzone && !KILLZONES.includes(editionName(killzone))) {
    throw new ValidationError("Choose a valid Killzone");
  }
  if (critOp && !critOps.includes(critOp)) {
    throw new ValidationError("Choose a valid Crit Op");
  }
  return killzone || critOp || layout ? { killzone, critOp, layout } : null;
}

function calculateTieBreakers(input, playerAId, playerBId, scoreA, scoreB) {
  const primary = { [playerAId]: scoreA.primaryBonus, [playerBId]: scoreB.primaryBonus };
  const critTac = {
    [playerAId]: scoreA.crit + scoreA.tac,
    [playerBId]: scoreB.crit + scoreB.tac
  };
  const apl = {
    [playerAId]: aplInput(input.apl?.[playerAId]),
    [playerBId]: aplInput(input.apl?.[playerBId])
  };
  const rollOffWinnerId = input.rollOffWinnerId ? Number(input.rollOffWinnerId) : null;

  let winnerId = null;
  let decidedBy = null;

  if (primary[playerAId] !== primary[playerBId]) {
    winnerId = primary[playerAId] > primary[playerBId] ? playerAId : playerBId;
    decidedBy = "primary";
  } else if (critTac[playerAId] !== critTac[playerBId]) {
    winnerId = critTac[playerAId] > critTac[playerBId] ? playerAId : playerBId;
    decidedBy = "critTac";
  } else if (apl[playerAId] !== apl[playerBId]) {
    winnerId = apl[playerAId] > apl[playerBId] ? playerAId : playerBId;
    decidedBy = "apl";
  } else {
    if (![playerAId, playerBId].includes(rollOffWinnerId)) {
      throw new ValidationError("Choose the roll-off winner for this tied match");
    }
    winnerId = rollOffWinnerId;
    decidedBy = "rollOff";
  }

  return {
    enabled: true,
    winnerId,
    decidedBy,
    primary,
    critTac,
    apl,
    rollOffWinnerId: decidedBy === "rollOff" ? rollOffWinnerId : null
  };
}

const TECHNICAL_WIN_SCORE = 12;

// Nobody played this match, so neither side has a kill team or operation points.
function calculateTechnicalResult(winnerId, playerAId, playerBId) {
  if (![playerAId, playerBId].includes(winnerId)) {
    throw new ValidationError("Choose one of the two match players as the technical winner");
  }
  const score = total => ({
    crit: 0, kill: 0, tac: 0, faction: "", tacOp: "", primary: "crit", primaryScore: 0, primaryBonus: 0, total
  });
  return {
    technical: true,
    winnerId,
    scores: {
      [playerAId]: score(winnerId === playerAId ? TECHNICAL_WIN_SCORE : 0),
      [playerBId]: score(winnerId === playerBId ? TECHNICAL_WIN_SCORE : 0)
    },
    killzone: null,
    tiebreakers: null
  };
}

function calculateSubmittedResult(body, playerAId, playerBId, pack = null, registeredFactions = []) {
  if (body.technicalWinnerId != null) {
    throw new ValidationError("Only a tournament organizer can record a technical win");
  }
  const scoresByUser = body.scores || {};
  const scoreA = calculateApprovedOps(scoresByUser[playerAId] || {}, registeredFactions[0]);
  const scoreB = calculateApprovedOps(scoresByUser[playerBId] || {}, registeredFactions[1]);

  const invalidTacOp = score => score.tacOp && !pack.tacOpOptions.includes(score.tacOp) &&
    (pack.id !== LEGACY_APPROVED_OPS || approvedOpsPacks[DEFAULT_APPROVED_OPS].tacOpOptions.includes(score.tacOp));
  if (pack && [scoreA, scoreB].some(invalidTacOp)) {
    throw new ValidationError("Choose a Tac Op from this Approved Ops pack");
  }
  let winnerId = null;
  let tiebreakers = null;

  if (scoreA.total > scoreB.total) {
    winnerId = playerAId;
  } else if (scoreB.total > scoreA.total) {
    winnerId = playerBId;
  } else if (body.tiebreakers?.enabled) {
    tiebreakers = calculateTieBreakers(body.tiebreakers, playerAId, playerBId, scoreA, scoreB);
    winnerId = tiebreakers.winnerId;
  }

  return {
    winnerId,
    scores: { [playerAId]: scoreA, [playerBId]: scoreB },
    killzone: parseKillzone(body.killzone, pack?.critOpOptions),
    tiebreakers
  };
}

function matchScoreFor(result, playerAId, playerBId) {
  if (result.winnerId === playerAId) return 1;
  if (result.winnerId === playerBId) return 0;
  return 0.5;
}

module.exports = {
  normalizeApprovedOpsId,
  calculateApprovedOps,
  parseKillzone,
  calculateTieBreakers,
  calculateSubmittedResult,
  calculateTechnicalResult,
  matchScoreFor
};
