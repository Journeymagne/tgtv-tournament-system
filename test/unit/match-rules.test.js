const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("../../public/match-rules");

test("current match prioritizes review, then new scores and then the player's own submission", () => {
  const game = {
    id: 51, status: "open", sourceType: "tournament_match",
    tournament: { name: "Cup", status: "in_progress", approvedOpsId: "approved-ops-2026", tacOpChoice: true },
    tournamentMatch: { status: "active", roundNumber: 4, table: { tableNumber: 6 }, mission: { critOp: "Loot" } },
    players: [{ id: 21, userId: 21, name: "Alpha" }, { id: 9, userId: 9, name: "Beta" }]
  };
  const pending = { ...game, id: 40, status: "pending_confirmation",
    tournamentMatch: { ...game.tournamentMatch, status: "pending_confirmation" },
    pendingResult: { submittedBy: 21, result: { scores: {} } } };
  assert.equal(rules.currentTournamentMatch([game, pending], 9).mode, "review");
  const mine = rules.currentTournamentMatch([pending, game], 21);
  assert.equal(mine.gameId, game.id);
  assert.equal(mine.preMatch, true);
  assert.equal(mine.opponent, "Beta");
  assert.equal(mine.opponentUserId, 9);
  for (const guest of [{ isProxy: true }, { hasProfile: false }, { userId: null }]) {
    const opponent = { ...game.players[1], ...guest };
    assert.equal(rules.currentTournamentMatch([{ ...game, players: [game.players[0], opponent] }], 21).opponentUserId, null);
  }
  assert.equal(mine.tableNumber, 6);
  assert.equal(mine.mission, "Loot");
  assert.equal(rules.currentTournamentMatch([game, { ...game, id: 52 }], 21).gameId, 52);
  assert.equal(rules.currentTournamentMatch([game], null), null);
  assert.equal(rules.currentTournamentMatch([game], 11), null);
  assert.equal(rules.currentTournamentMatch([
    { ...game, sourceType: "challenge" }, { ...game, status: "completed" },
    { ...game, tournament: { status: "registration_closed" } },
    { ...game, tournamentMatch: { ...game.tournamentMatch, isBye: true } },
    { ...game, players: [{ id: 21, userId: null, hasProfile: false }, game.players[1]] }
  ], 21), null);
});

test("the primary operation adds half of its points rounded up", () => {
  assert.deepEqual(rules.operationsScore({ crit: 5, kill: 4, tac: 3, primary: "crit" }), { primaryScore: 5, primaryBonus: 3, total: 15 });
  assert.deepEqual(rules.operationsScore({ crit: 5, kill: 4, tac: 3, primary: "" }), { primaryScore: 0, primaryBonus: 0, total: 12 });
  assert.equal(rules.operationsScore(undefined).total, 0);
});

test("a tie is decided by the first difference: primary, critical and tactical, APL, roll-off", () => {
  const side = (primaryBonus, crit, tac) => ({ primaryBonus, crit, tac });
  const decide = (a, b, aplA, aplB, roll) => {
    const { winnerId, decidedBy } = rules.tieBreakers(1, 2, a, b, { 1: aplA, 2: aplB }, roll);
    return [winnerId, decidedBy];
  };
  assert.deepEqual(decide(side(3, 0, 0), side(2, 6, 6), 0, 9, 2), [1, "primary"]);
  assert.deepEqual(decide(side(2, 3, 3), side(2, 4, 3), 9, 0, 1), [2, "critTac"]);
  assert.deepEqual(decide(side(2, 3, 3), side(2, 4, 2), 5, 4, 2), [1, "apl"]);
  assert.deepEqual(decide(side(2, 3, 3), side(2, 3, 3), 4, 4, 2), [2, "rollOff"]);
  assert.deepEqual(decide(side(2, 3, 3), side(2, 3, 3), 4, 4, null), [null, null]);
  assert.deepEqual(decide(side(2, 3, 3), side(2, 3, 3), 4, 4, 77), [null, null]);
});
