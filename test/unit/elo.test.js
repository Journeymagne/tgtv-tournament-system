const test = require("node:test");
const assert = require("node:assert/strict");

const { ELO_K, calculateElo } = require("../../src/domain/elo");

test("K равен 32", () => {
  assert.equal(ELO_K, 32);
});

test("победа при равных рейтингах даёт +16 и -16", () => {
  assert.deepEqual(calculateElo(1000, 1000, 1), { deltaA: 16, deltaB: -16 });
});

test("при ничьей округление даёт обычный ноль обоим игрокам", () => {
  assert.deepEqual(calculateElo(1000, 1000, 0.5), { deltaA: 0, deltaB: 0 });
  assert.deepEqual(calculateElo(1001, 1000, 0.5), { deltaA: 0, deltaB: 0 });
});

test("поражение при равных рейтингах даёт -16", () => {
  assert.deepEqual(calculateElo(1000, 1000, 0), { deltaA: -16, deltaB: 16 });
});

test("дельты всегда симметричны", () => {
  for (const [a, b, score] of [
    [1000, 1400, 1],
    [1400, 1000, 1],
    [1200, 1000, 0.5],
    [800, 1600, 0]
  ]) {
    const { deltaA, deltaB } = calculateElo(a, b, score);
    assert.equal(deltaA + deltaB, 0, `несимметрично для ${a}/${b}/${score}`);
  }
});

test("победа над сильным даёт больше, чем над слабым", () => {
  const overStronger = calculateElo(1000, 1400, 1).deltaA;
  const overWeaker = calculateElo(1400, 1000, 1).deltaA;
  assert.ok(overStronger > overWeaker);
  assert.ok(overStronger <= ELO_K);
});

test("удалённый соперник остаётся с рейтингом на момент игры", () => {
  const { calculateParticipantElo, frozenRatingParticipant } = require("../../src/domain/elo");
  const recorded = { 7: { before: 1000, after: 1029, delta: 29 }, 9: { before: 1400, after: 1371, delta: -29 } };
  const participants = [{ userId: 7, resultKey: 7 }, { userId: null, resultKey: 9 }]
    .map(participant => frozenRatingParticipant(participant, recorded));
  assert.equal(participants[1].fixedRating, 1400);
  const elo = calculateParticipantElo(participants, new Map([[7, 1000]]), { winnerId: 7 });
  assert.deepEqual(elo[7], { before: 1000, after: 1029, delta: 29 });
  assert.deepEqual(elo[9], recorded[9]);
  const corrected = calculateParticipantElo(participants, new Map([[7, 1000]]), { winnerId: 9 });
  assert.deepEqual(corrected[7], { before: 1000, after: 997, delta: -3 });
  assert.deepEqual(corrected[9], { before: 1400, after: 1403, delta: 3 });
  assert.equal(frozenRatingParticipant({ userId: null, resultKey: 9 }, { 9: { before: "1400" } }).fixedRating, 1400);
});

test("гость, прокси и удалённый аккаунт без записанного Elo считаются как раньше", () => {
  const { calculateParticipantElo, frozenRatingParticipant } = require("../../src/domain/elo");
  const recorded = { [-3]: { before: 1200, after: 1200, delta: 0 }, 9: { before: null } };
  assert.equal(frozenRatingParticipant({ userId: null, resultKey: 9 }, null).fixedRating, undefined);
  for (const opponent of [{ userId: null, resultKey: -3 }, { userId: null, resultKey: 9, isProxy: true }, { userId: null, resultKey: 9 }]) {
    const participant = frozenRatingParticipant(opponent, recorded);
    assert.equal(participant.fixedRating, undefined);
  }
  const elo = calculateParticipantElo([{ userId: 7, resultKey: 7 }, { userId: null, resultKey: -3 }], new Map([[7, 1000]]), { winnerId: 7 });
  assert.deepEqual(elo[-3], { before: 1000, after: 1000, delta: 0, fixed: true });
  assert.equal(elo[7].delta, 16);
});
