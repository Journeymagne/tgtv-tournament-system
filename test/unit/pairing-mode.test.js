const test = require("node:test");
const assert = require("node:assert/strict");
const { pairByTP, playedPairKey, buildSwissNextRound } = require("../../src/domain/tournaments/swiss");
const { buildTournamentPreview } = require("../../src/domain/tournaments/preview");
const { normalizeNewTournament, normalizeTournamentPatch } = require("../../src/domain/tournaments/input");
const { tournamentSummaryView } = require("../../src/api/views");

const participants = Array.from({ length: 6 }, (_, index) => ({
  id: index + 1, userId: index + 1, seed: index + 1, status: "active", displayName: `Player ${index + 1}`
}));
const rows = participants.map(participant => ({ participant }));
const ids = pairs => pairs.map(pair => pair.map(row => row.participant.id));

test("redrawing round three pairs two of three undefeated players and avoids rematches", () => {
  const players = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, status: "active", seed: i + 1 }));
  const games = [[9, 6], [8, 5], [10, 2], [1, 3], [4, 7], [8, 1], [9, 4], [10, 3], [2, 5], [6, 7]]
    .map(([a, b]) => ({ participantAId: a, participantBId: b, status: "completed", winnerParticipantId: a, result: {} }));
  const history = new Set(games.map(m => playedPairKey(m.participantAId, m.participantBId)));
  const pool = new Set(players.map(p => p.id));
  for (const tiebreakerOrder of [[], ["head_to_head", "strength_of_schedule", "total_vp", "vp_diff"]]) {
    const tournament = { swissRoundCount: 3, pairingMode: "backet_random", tiebreakerOrder };
    for (const choice of [0, 0.27, 0.71, 0.99]) {
      const automatic = buildSwissNextRound(tournament, players, games, 3, () => choice);
      const redraw = buildSwissNextRound(tournament, players, games, 3, () => choice, null, pool);
      assert.deepEqual(redraw, automatic);
      assert.equal(redraw.matches.filter(m => m.participantAId >= 8 && m.participantBId >= 8).length, 1);
      assert.ok(redraw.matches.every(m => !history.has(playedPairKey(m.participantAId, m.participantBId))));
    }
  }
});

test("By TP pairs from top to bottom and skips past opponents", () => {
  assert.deepEqual(ids(pairByTP(rows, new Set([playedPairKey(1, 2)]))), [[1, 3], [2, 4], [5, 6]]);
});

test("By TP revisits an earlier choice to avoid a rematch at the bottom", () => {
  assert.deepEqual(ids(pairByTP(rows.slice(0, 4), new Set([playedPairKey(3, 4)]))), [[1, 3], [2, 4]]);
});

test("By TP accepts the fewest rematches in standings order when fresh opponents run out", () => {
  const history = new Set([playedPairKey(1, 2), playedPairKey(1, 3), playedPairKey(1, 4)]);
  assert.deepEqual(ids(pairByTP(rows.slice(0, 4), history)), [[1, 2], [3, 4]]);
  // Every pair of four players after three rounds: one rematch per pair is unavoidable.
  const all = new Set([[1, 2], [3, 4], [1, 3], [2, 4], [1, 4], [2, 3]].map(([a, b]) => playedPairKey(a, b)));
  assert.deepEqual(ids(pairByTP(rows.slice(0, 4), all)), [[1, 2], [3, 4]]);
  // Player 1 has no fresh opponent. The other two matches must be fresh.
  const six = new Set([[1, 2], [1, 3], [1, 4], [1, 5], [1, 6]].map(([a, b]) => playedPairKey(a, b)));
  const pairs = ids(pairByTP(rows, six));
  assert.equal(pairs.filter(([a, b]) => six.has(playedPairKey(a, b))).length, 1);
  assert.deepEqual(pairs, [[1, 2], [3, 4], [5, 6]]);
});

test("By TP finds the only fresh pairing across two triangles connected by one edge", () => {
  const history = new Set();
  for (const a of [1, 2, 3]) {
    for (const b of [4, 5, 6]) {
      if (a !== 1 || b !== 4) history.add(playedPairKey(a, b));
    }
  }
  assert.deepEqual(ids(pairByTP(rows, history)), [[1, 4], [2, 3], [5, 6]]);
});

test("By TP finds twelve fresh pairs after three groups of eight have played round robins", () => {
  const { buildNextTeamRound } = require("../../src/domain/team-tournaments");
  const field = Array.from({ length: 24 }, (_, index) => ({ id: index + 1, seed: index + 1, status: "active" }));
  const matches = [];
  for (let start = 1; start <= 17; start += 8) {
    for (let a = start; a < start + 8; a++) {
      for (let b = a + 1; b < start + 8; b++) matches.push([a, b]);
    }
  }
  const tournament = { format: "swiss", pairingMode: "by_tp", swissRoundCount: 8 };
  const solo = buildSwissNextRound(tournament, field, matches.map(([participantAId, participantBId]) => ({
    participantAId, participantBId, status: "completed", winnerParticipantId: null, result: { winnerId: null }
  })), 8);
  const teams = buildNextTeamRound({ ...tournament, participantMode: "team", teamSize: 3 }, field,
    matches.map(([rosterAId, rosterBId]) => ({ rosterAId, rosterBId, phase: "completed" })), 8);
  for (const pairs of [solo.matches.map(m => [m.participantAId, m.participantBId]),
    teams.pairings.map(p => [p.rosterAId, p.rosterBId])]) {
    assert.deepEqual(pairs.flat().sort((a, b) => a - b), field.map(p => p.id));
    assert.ok(pairs.every(([a, b]) => Math.floor((a - 1) / 8) !== Math.floor((b - 1) / 8)));
  }
});

test("By TP breaks a bye tie to prevent a rematch and honours an explicit eligible bye", () => {
  const { buildNextTeamRound } = require("../../src/domain/team-tournaments");
  const history = [[1, 2], [3, 4], [5, 6], [1, 3], [2, 5], [4, 6], [1, 4], [2, 6], [3, 5]];
  const field = participants.map(p => p.id === 6 ? { ...p, status: "removed" } : p);
  const tournament = { format: "swiss", pairingMode: "by_tp", swissRoundCount: 4, status: "in_progress" };
  const draws = history.map(([participantAId, participantBId]) => ({
    participantAId, participantBId, status: "completed", winnerParticipantId: null, result: { winnerId: null }
  }));
  const solo = bye => buildSwissNextRound(tournament, field, draws, 4, undefined, bye)
    .matches.map(m => [m.participantAId, m.participantBId]);
  assert.deepEqual(solo(), [[4, null], [1, 5], [2, 3]]);
  assert.deepEqual(solo(5), [[5, null], [1, 3], [2, 4]]);
  assert.throws(() => solo(6), /no longer eligible/);
  const teams = buildNextTeamRound({ ...tournament, participantMode: "team", teamSize: 3 }, field.slice(0, 5),
    history.map(([rosterAId, rosterBId]) => ({
      rosterAId, rosterBId, phase: "completed", teamTournamentPointsA: 1, teamTournamentPointsB: 1
    })), 4);
  assert.deepEqual(teams.pairings.map(p => [p.rosterAId, p.rosterBId]), [[1, 5], [2, 3], [4, null]]);
});

test("By TP generates a full fourth round after four players met everyone", () => {
  const field = participants.slice(0, 4);
  const played = (a, b) => ({ participantAId: a, participantBId: b, winnerParticipantId: a, status: "completed",
    result: { winnerId: a, scoresByParticipantId: { [a]: { total: 12 }, [b]: { total: 8 } } } });
  const matches = [played(1, 2), played(3, 4), played(1, 3), played(2, 4), played(1, 4), played(2, 3)];
  const round = buildSwissNextRound({ swissRoundCount: 4, pairingMode: "by_tp" }, field, matches, 4,
    () => { throw new Error("randomness is forbidden"); });
  const pairs = round.matches.filter(m => !m.isBye).map(m => [m.participantAId, m.participantBId].sort());
  assert.equal(pairs.length, 2);
  assert.deepEqual(pairs.flat().sort(), [1, 2, 3, 4]);
});

test("By TP preview pairs adjacent seeds in round one", () => {
  const preview = buildTournamentPreview({ format: "swiss", swissRoundCount: 3, pairingMode: "by_tp" }, participants);
  assert.deepEqual(preview.rounds[0].matches.map(m => [m.participantAId, m.participantBId]), [[1, 2], [3, 4], [5, 6]]);
});

test("By TP does not use randomness, including when assigning a bye", () => {
  const round = buildSwissNextRound({ swissRoundCount: 3, pairingMode: "by_tp" }, participants.slice(0, 5), [], 2,
    () => { throw new Error("randomness is forbidden"); });
  assert.equal(round.matches.find(m => m.isBye).participantAId, 5);
  assert.deepEqual(round.matches.filter(m => !m.isBye).map(m => [m.participantAId, m.participantBId]), [[1, 2], [3, 4]]);
});

test("pairing mode defaults, validation and API summary preserve the setting", () => {
  assert.equal(normalizeNewTournament({}, 1, "test").pairingMode, "backet_random");
  assert.equal(normalizeNewTournament({ pairingMode: "by_tp" }, 1, "test").pairingMode, "by_tp");
  assert.deepEqual(normalizeTournamentPatch({ pairingMode: "by_tp" }), { pairingMode: "by_tp" });
  assert.throws(() => normalizeTournamentPatch({ pairingMode: "invalid" }), /By TP/);
  assert.equal(tournamentSummaryView({ pairingMode: "by_tp" }).pairingMode, "by_tp");
});

test("By TP applies to team rounds and never calls the random source", () => {
  const { buildFirstTeamRound, buildNextTeamRound } = require("../../src/domain/team-tournaments");
  const tournament = { participantMode: "team", format: "swiss", teamSize: 3, swissRoundCount: 3, pairingMode: "by_tp" };
  const rosters = participants.slice(0, 4).map(({ id, seed }) => ({ id, seed }));
  const first = buildFirstTeamRound(tournament, rosters);
  assert.deepEqual(first.pairings.map(p => [p.rosterAId, p.rosterBId]), [[1, 2], [3, 4]]);
  const next = buildNextTeamRound(tournament, rosters, [{ rosterAId: 1, rosterBId: 2, phase: "awaiting_roll" }], 2,
    () => { throw new Error("randomness is forbidden"); });
  assert.deepEqual(next.pairings.map(p => [p.rosterAId, p.rosterBId]), [[1, 3], [2, 4]]);
});

test("By TP team rounds pair with the fewest rematches once every roster has met", () => {
  const { buildNextTeamRound } = require("../../src/domain/team-tournaments");
  const tournament = { participantMode: "team", format: "swiss", teamSize: 3, swissRoundCount: 4, pairingMode: "by_tp" };
  const rosters = participants.slice(0, 4).map(({ id, seed }) => ({ id, seed }));
  const met = [[1, 2], [3, 4], [1, 3], [2, 4], [1, 4], [2, 3]].map(([rosterAId, rosterBId]) => ({ rosterAId, rosterBId, phase: "completed" }));
  const next = buildNextTeamRound(tournament, rosters, met, 4, () => { throw new Error("randomness is forbidden"); });
  const pairs = next.pairings.map(p => [p.rosterAId, p.rosterBId]);
  assert.equal(pairs.length, 2);
  assert.deepEqual(pairs.flat().sort(), [1, 2, 3, 4]);
});

test("By TP retains removed opponents' VP when ordering the next round", () => {
  // Seeds A,E,B,F,C,D; A wins 12-10, B and C win 12-8.
  const field = participants.map(p => ({ ...p, status: [2, 4].includes(p.id) ? "removed" : "active" }));
  const matches = [[1, 2, 12, 10], [3, 4, 12, 8], [5, 6, 12, 8]].map(([a, b, avp, bvp]) => ({
    participantAId: a, participantBId: b, winnerParticipantId: a, status: "completed",
    result: { winnerId: a, scoresByParticipantId: { [a]: { total: avp }, [b]: { total: bvp } } }
  }));
  const next = buildSwissNextRound({ swissRoundCount: 3, pairingMode: "by_tp", tiebreakerOrder: ["vp_diff"] }, field, matches, 2);
  assert.deepEqual(next.matches.map(m => [m.participantAId, m.participantBId]), [[3, 5], [1, 6]]);
});

test("By TP retains removed opponents' earned points in strength of schedule", () => {
  const field = participants.map(p => ({ ...p, status: [2, 4].includes(p.id) ? "removed" : "active" }));
  const matches = [[1, 2], [3, 4], [5, 6], [4, 2]].map(([a, b]) => ({
    participantAId: a, participantBId: b, winnerParticipantId: a, status: "completed",
    result: { winnerId: a, scoresByParticipantId: { [a]: { total: 12 }, [b]: { total: 8 } } }
  }));
  const next = buildSwissNextRound({ swissRoundCount: 5, pairingMode: "by_tp", tiebreakerOrder: ["strength_of_schedule"] }, field, matches, 3);
  assert.deepEqual(next.matches.map(m => [m.participantAId, m.participantBId]), [[3, 5], [1, 6]]);
});

test("By TP preserves removed opponents in trimmed Buchholz after repeated manual pairings", () => {
  const field = participants.map(p => ({ ...p, status: [2, 4].includes(p.id) ? "removed" : "active" }));
  const match = (a, b, winner = a) => ({
    participantAId: a, participantBId: b, winnerParticipantId: winner, status: "completed",
    result: { winnerId: winner, scoresByParticipantId: { [a]: { total: 12 }, [b]: { total: winner === null ? 12 : 8 } } }
  });
  const matches = Array.from({ length: 3 }, () => [match(1, 2), match(3, 4), match(5, 6)]).flat();
  matches.push(match(1, 3, null), match(4, 2), match(5, 6));
  // C has 12 TP. B and A have 10 TP; B's trimmed Buchholz is 6, A's is 0.
  const next = buildSwissNextRound({ swissRoundCount: 5, pairingMode: "by_tp", tiebreakerOrder: ["buchholz"] }, field, matches, 5);
  assert.deepEqual(next.matches.map(m => [m.participantAId, m.participantBId]), [[5, 3], [1, 6]]);
});
