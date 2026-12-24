const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("../../public/match-rules");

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
