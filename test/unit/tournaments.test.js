const test = require("node:test");
const assert = require("node:assert/strict");

const { buildSingleElimination, seedSlotOrder } = require("../../src/domain/tournaments/single-elimination");
const { buildSwissRoundOne, buildSwissNextRound } = require("../../src/domain/tournaments/swiss");
const { buildTournamentPreview } = require("../../src/domain/tournaments/preview");
const { buildStandings } = require("../../src/domain/tournaments/standings");
const { normalizeNewTournament, normalizeTournamentPatch, validatePublishable } = require("../../src/domain/tournaments/input");

function participant(id, seed, overrides = {}) {
  return {
    id,
    userId: id,
    displayName: `Player ${id}`,
    seed,
    status: "joined",
    ...overrides
  };
}

function completedSwissMatch(id, participantAId, participantBId, winnerParticipantId) {
  return {
    id,
    status: "completed",
    isBye: false,
    participantAId,
    participantBId,
    winnerParticipantId,
    result: {
      winnerId: winnerParticipantId,
      scores: {
        [participantAId]: { total: winnerParticipantId === participantAId ? 12 : 8 },
        [participantBId]: { total: winnerParticipantId === participantBId ? 12 : 8 }
      }
    }
  };
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function pairingSignature(round) {
  return round.matches
    .filter((match) => !match.isBye)
    .map((match) => [match.participantAId, match.participantBId].sort((a, b) => a - b).join("-"))
    .sort()
    .join("|");
}

test("Swiss proxy matches replace only odd byes, score normally and rotate without adding a ranked seat", () => {
  const people = Array.from({ length: 5 }, (_, i) => participant(i + 1, i + 1, { status: "active" }));
  const tournament = { format: "swiss", swissRoundCount: 3, proxyMatch: true };
  const draw = (players, settings = tournament) => buildTournamentPreview(settings, players).rounds[0].matches;
  assert.ok(draw(people, { ...tournament, proxyMatch: false })[0].isBye);
  assert.ok(draw(people.slice(0, 4)).every(m => !m.isProxyMatch && !m.isBye));
  const [match] = draw(people);
  assert.equal(match.isProxyMatch, true);
  assert.equal(match.participantAId, 5);
  assert.equal(match.isBye, false);
  assert.equal(match.winnerParticipantId, null);
  assert.equal(match.status, "active");
  const opponent = participant(6, null, { userId: null, source: "round_proxy", isProxy: true, status: "withdrawn" });
  const seats = [...people, opponent];
  const games = [completedSwissMatch(1, 1, 3, 1), completedSwissMatch(2, 2, 4, 2), {
    ...match, participantBId: 6, status: "completed", winnerParticipantId: 6,
    result: { winnerId: -6, scores: { 5: { total: 8 }, "-6": { total: 12 } } }
  }];
  const standings = buildStandings(seats, games);
  assert.equal(standings.length, 5);
  const row = standings.find(r => r.participant.id === 5);
  assert.deepEqual([row.byes, row.losses, row.totalVp, row.vpDiff], [0, 1, 8, -4]);
  for (const pairingMode of ["by_tp", "backet_random"]) {
    const next = buildSwissNextRound({ ...tournament, pairingMode }, seats, games, 2);
    assert.equal(next.matches.length, 3);
    assert.ok(next.matches[0].isProxyMatch);
    assert.ok([3, 4].includes(next.matches[0].participantAId));
    assert.deepEqual(next.matches.flatMap(m => [m.participantAId, m.participantBId]).filter(Boolean).sort(), [1, 2, 3, 4, 5]);
  }
});

test("new tournaments default to the current season and retain an explicitly selected season", (t) => {
  for (const [at, seasonId] of [["2026-09-25T19:59:59Z", "2026-q2-dataslate"], ["2026-10-09T10:00:00Z", "2026-q3-dataslate"]]) {
    t.mock.method(Date, "now", () => Date.parse(at));
    assert.equal(normalizeNewTournament({}, 1, "current-default").seasonId, seasonId);
    t.mock.restoreAll();
  }
  assert.equal(normalizeNewTournament({ seasonId: "2026-q2-dataslate" }, 1, "explicit-season").seasonId, "2026-q2-dataslate");
  assert.throws(() => normalizeNewTournament({ seasonId: "unknown-season" }, 1, "invalid-season"), /valid season/);
});

test("new tournaments use pre-match choices only when explicitly enabled", () => {
  for (const participantMode of ["individual", "team"]) {
    assert.equal(normalizeNewTournament({ format: "swiss", participantMode }, 1, "default").tacOpChoice, false);
    assert.equal(normalizeNewTournament({ format: "swiss", participantMode, tacOpChoice: true }, 1, "opt-in").tacOpChoice, true);
  }
});

test("tournament result confirmation defaults off and accepts an explicit boolean independently of pre-match", () => {
  for (const participantMode of ["individual", "team"]) {
    const create = options => normalizeNewTournament({ format: "swiss", participantMode, ...options }, 1, "cup");
    assert.equal(create({ tacOpChoice: true }).requireResultConfirmation, false);
    assert.equal(create({ requireResultConfirmation: true }).requireResultConfirmation, true);
    assert.throws(() => create({ requireResultConfirmation: "true" }), /must be enabled or disabled/);
  }
});

test("tournaments can be published without a scheduled start date in either venue", () => {
  for (const venueMode of ["tts", "irl"]) {
    const tournament = normalizeNewTournament({ name: "Unscheduled Cup", venueMode }, 1, "unscheduled-cup");
    assert.equal(tournament.startsAt, null);
    assert.doesNotThrow(() => validatePublishable(tournament));
  }
});

test("new individual tournaments default to head-to-head, SoS, VP and VP difference only when omitted", () => {
  const create = options => normalizeNewTournament(options, 1, "cup");
  const order = ["head_to_head", "strength_of_schedule", "total_vp", "vp_diff"];
  for (const format of ["swiss", "single_elimination"]) {
    assert.deepEqual(create({ format }).tiebreakerOrder, order);
    for (const tiebreakerOrder of [[], ["buchholz"]]) {
      assert.deepEqual(create({ format, tiebreakerOrder }).tiebreakerOrder, tiebreakerOrder);
    }
  }
  const team = create({ format: "swiss", participantMode: "team" });
  assert.deepEqual(team.tiebreakerOrder, []);
  assert.equal(team.teamTiebreakerOrder, null);
  assert.ok(!Object.hasOwn(normalizeTournamentPatch({ name: "Changed" }), "tiebreakerOrder"));
});

test("Swap settings are opt-in and accept only the supported integer limits and loss conditions", () => {
  const defaults = normalizeNewTournament({}, 1, "cup");
  assert.equal(defaults.swapLimit, 0);
  assert.equal(defaults.swapRequiredLosses, 1);
  for (const swapLimit of [0, 1, 2, 3, 4, 5]) {
    for (const swapRequiredLosses of [0, 1, 2]) {
      const settings = { swapLimit, swapRequiredLosses };
      assert.deepEqual(normalizeTournamentPatch(settings), settings);
    }
  }
  for (const swapLimit of [-1, 6, 1.5, null, true]) assert.throws(() => normalizeTournamentPatch({ swapLimit }));
  for (const swapRequiredLosses of [-1, 3, null, true]) assert.throws(() => normalizeTournamentPatch({ swapRequiredLosses }));
});

test("optional tournament start dates still reject invalid values", () => {
  assert.throws(() => normalizeTournamentPatch({ startsAt: "not-a-date" }), /Start date must be valid/);
  assert.equal(normalizeTournamentPatch({ startsAt: "" }).startsAt, null);
});

test("tournament description keeps its markdown line structure", () => {
  const description = "## Формат\n\n- швейцарка, 5 раундов\n- 2 часа на раунд\n\n> Итоги публикуются в тот же день.";
  const patch = normalizeTournamentPatch({ description }, {});
  assert.equal(patch.description, description);
});

test("tournament rules keep their markdown line structure", () => {
  const tournamentRules = "# Правила\n\n1. Первый пункт\n2. Второй пункт";
  const patch = normalizeTournamentPatch({ tournamentRules }, {});
  assert.equal(patch.description, tournamentRules);
  assert.equal(patch.rulesSummary, tournamentRules);
});

test("single elimination lays out seeds 1-8 into standard slots", () => {
  assert.deepEqual(seedSlotOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);

  const preview = buildSingleElimination([
    participant(1, 1),
    participant(2, 2),
    participant(3, 3),
    participant(4, 4),
    participant(5, 5),
    participant(6, 6),
    participant(7, 7),
    participant(8, 8)
  ], 8);

  assert.equal(preview.bracketSize, 8);
  assert.equal(preview.rounds.length, 3);
  assert.deepEqual(
    preview.rounds[0].matches.map((match) => [match.participantAId, match.participantBId]),
    [
      [1, 8],
      [4, 5],
      [2, 7],
      [3, 6]
    ]
  );
});

test("single elimination rejects incomplete fixed brackets", () => {
  assert.throws(
    () => buildSingleElimination([
      participant(1, 1),
      participant(2, 2),
      participant(3, 3),
      participant(4, 4),
      participant(5, 5),
      participant(6, 6),
      participant(7, 7)
    ], 8),
    /exactly 8 active participants/
  );
});

test("Swiss round 1 pairs top seed half with bottom seed half and gives the last seed a bye", () => {
  const preview = buildSwissRoundOne([
    participant(1, 1),
    participant(2, 2),
    participant(3, 3),
    participant(4, 4),
    participant(5, 5)
  ], 3);

  assert.equal(preview.rounds.length, 1);
  assert.deepEqual(
    preview.rounds[0].matches.map((match) => [match.participantAId, match.participantBId, match.isBye]),
    [
      [5, null, true],
      [1, 3, false],
      [2, 4, false]
    ]
  );
});

test("Swiss round count has no product upper limit", () => {
  const preview = buildSwissRoundOne([
    participant(1, 1),
    participant(2, 2),
    participant(3, 3),
    participant(4, 4)
  ], 100);

  assert.equal(preview.swissRoundCount, 100);
  assert.equal(preview.rounds.length, 1);
});

test("Swiss next round randomizes within score brackets and floats one player down", () => {
  const participants = Array.from({ length: 6 }, (_, index) =>
    participant(index + 1, index + 1, { status: "active" })
  );
  const previousMatches = [
    completedSwissMatch(1, 1, 4, 1),
    completedSwissMatch(2, 2, 5, 2),
    completedSwissMatch(3, 3, 6, 3)
  ];

  const round = buildSwissNextRound(
    { swissRoundCount: 3, tiebreakerOrder: [] },
    participants,
    previousMatches,
    2,
    seededRandom(7)
  );
  const points = new Map([[1, 3], [2, 3], [3, 3], [4, 0], [5, 0], [6, 0]]);
  const crossBracketMatches = round.matches.filter(
    (match) => !match.isBye && points.get(match.participantAId) !== points.get(match.participantBId)
  );

  assert.equal(crossBracketMatches.length, 1);
  assert.deepEqual(
    round.matches.flatMap((match) => [match.participantAId, match.participantBId].filter(Boolean)).sort((a, b) => a - b),
    [1, 2, 3, 4, 5, 6]
  );
});

test("Swiss odd score brackets cascade floaters from the nearest lower bracket", () => {
  const bracketSizes = [3, 4, 3, 4];
  const bracketPoints = [9, 6, 3, 0];
  const participants = [];
  const previousMatches = [];
  const pointsByParticipant = new Map();
  let participantId = 1;
  let matchId = 1;

  bracketSizes.forEach((size, bracketIndex) => {
    for (let index = 0; index < size; index += 1) {
      participants.push(participant(participantId, participantId, { status: "active" }));
      pointsByParticipant.set(participantId, bracketPoints[bracketIndex]);
      for (let win = 0; win < bracketPoints[bracketIndex] / 3; win += 1) {
        previousMatches.push({
          id: matchId,
          status: "completed",
          isBye: true,
          participantAId: participantId,
          participantBId: null,
          winnerParticipantId: participantId,
          result: null
        });
        matchId += 1;
      }
      participantId += 1;
    }
  });

  const round = buildSwissNextRound(
    { swissRoundCount: 4, tiebreakerOrder: [] },
    participants,
    previousMatches,
    4,
    seededRandom(29)
  );
  const crossBracketScores = round.matches
    .filter((match) => pointsByParticipant.get(match.participantAId) !== pointsByParticipant.get(match.participantBId))
    .map((match) => [
      pointsByParticipant.get(match.participantAId),
      pointsByParticipant.get(match.participantBId)
    ].sort((left, right) => right - left))
    .sort((left, right) => right[0] - left[0]);

  assert.deepEqual(crossBracketScores, [[9, 6], [6, 3]]);
});

test("Swiss score brackets produce different valid pairings for different random seeds", () => {
  const participants = Array.from({ length: 8 }, (_, index) =>
    participant(index + 1, index + 1, { status: "active" })
  );
  const previousMatches = [
    completedSwissMatch(1, 1, 5, 1),
    completedSwissMatch(2, 2, 6, 2),
    completedSwissMatch(3, 3, 7, 3),
    completedSwissMatch(4, 4, 8, 4)
  ];
  const signatures = new Set();

  for (let seed = 1; seed <= 12; seed += 1) {
    const round = buildSwissNextRound(
      { swissRoundCount: 3, tiebreakerOrder: [] },
      participants,
      previousMatches,
      2,
      seededRandom(seed)
    );
    signatures.add(pairingSignature(round));
    assert.equal(round.matches.every((match) => {
      const bothWinners = match.participantAId <= 4 && match.participantBId <= 4;
      const bothLosers = match.participantAId > 4 && match.participantBId > 4;
      return bothWinners || bothLosers;
    }), true);
  }

  assert.ok(signatures.size > 1);
});

test("Swiss pairing avoids rematches when a fresh perfect matching exists", () => {
  const participants = Array.from({ length: 4 }, (_, index) =>
    participant(index + 1, index + 1, { status: "active" })
  );
  const previousMatches = [
    completedSwissMatch(1, 1, 2, 1),
    completedSwissMatch(2, 3, 4, 3),
    completedSwissMatch(3, 1, 4, 4),
    completedSwissMatch(4, 2, 3, 2)
  ];

  const round = buildSwissNextRound(
    { swissRoundCount: 3, tiebreakerOrder: [] },
    participants,
    previousMatches,
    3,
    seededRandom(11)
  );

  assert.equal(pairingSignature(round), "1-3|2-4");
});

test("Swiss separates a drawn pair even when they are alone in an even score bracket", () => {
  const participants = Array.from({ length: 4 }, (_, index) =>
    participant(index + 1, index + 1, { status: "active" })
  );
  const previousMatches = [
    completedSwissMatch(1, 1, 3, 1),
    completedSwissMatch(2, 2, 4, 2),
    completedSwissMatch(3, 1, 2, null),
    completedSwissMatch(4, 3, 4, 3)
  ];

  for (const seed of [1, 7, 29]) {
    const round = buildSwissNextRound(
      { swissRoundCount: 3, tiebreakerOrder: [] },
      participants, previousMatches, 3, seededRandom(seed)
    );
    assert.equal(pairingSignature(round), "1-4|2-3");
  }
});

test("Swiss looks beyond the nearest lower bracket when all its players are previous opponents", () => {
  const participants = Array.from({ length: 6 }, (_, index) =>
    participant(index + 1, index + 1, { status: "active" })
  );
  const previousMatches = [
    completedSwissMatch(1, 1, 2, null),
    completedSwissMatch(2, 3, 4, 4),
    completedSwissMatch(3, 5, 6, 5),
    completedSwissMatch(4, 1, 3, null),
    completedSwissMatch(5, 2, 5, 5),
    completedSwissMatch(6, 4, 6, 4)
  ];
  // Player 1 has two points; both one-point players (2 and 3) have faced them.
  const previousPairs = new Set(previousMatches.map(match =>
    [match.participantAId, match.participantBId].sort((a, b) => a - b).join("-")
  ));

  for (const seed of [1, 7, 29]) {
    const round = buildSwissNextRound(
      { swissRoundCount: 3, tiebreakerOrder: [] },
      participants, previousMatches, 3, seededRandom(seed)
    );
    assert.ok(pairingSignature(round).split("|").every(pair => !previousPairs.has(pair)));
    assert.deepEqual(round.matches.flatMap(match => [match.participantAId, match.participantBId])
      .sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
  }
});

test("Swiss still produces a complete round when every opponent has already been played", () => {
  const participants = Array.from({ length: 4 }, (_, index) =>
    participant(index + 1, index + 1, { status: "active" })
  );
  const previousMatches = [[1, 2], [3, 4], [1, 3], [2, 4], [1, 4], [2, 3]]
    .map(([a, b], index) => completedSwissMatch(index + 1, a, b, a));
  const round = buildSwissNextRound(
    { swissRoundCount: 4, tiebreakerOrder: [] },
    participants, previousMatches, 4, seededRandom(7)
  );

  assert.equal(round.matches.length, 2);
  assert.deepEqual(round.matches.flatMap(match => [match.participantAId, match.participantBId])
    .sort((a, b) => a - b), [1, 2, 3, 4]);
});

test("Swiss searches across score brackets for the maximum field of 128 participants", () => {
  const participants = Array.from({ length: 128 }, (_, index) =>
    participant(index + 1, index + 1, { status: "active" })
  );
  const round = buildSwissNextRound(
    { swissRoundCount: 3, tiebreakerOrder: [] },
    participants, [completedSwissMatch(1, 1, 2, null)], 2, seededRandom(7)
  );

  assert.equal(round.matches.length, 64);
  assert.equal(new Set(round.matches.flatMap(match => [match.participantAId, match.participantBId])).size, 128);
  assert.ok(!pairingSignature(round).split("|").includes("1-2"));
});

test("Swiss bye is random in the lowest eligible score bracket and does not repeat while avoidable", () => {
  const participants = Array.from({ length: 5 }, (_, index) =>
    participant(index + 1, index + 1, { status: "active" })
  );
  const previousMatches = [
    completedSwissMatch(1, 1, 3, 1),
    completedSwissMatch(2, 2, 4, 2),
    {
      id: 3,
      status: "completed",
      isBye: true,
      participantAId: 5,
      participantBId: null,
      winnerParticipantId: 5,
      result: null
    }
  ];

  const round = buildSwissNextRound(
    { swissRoundCount: 3, tiebreakerOrder: [] },
    participants,
    previousMatches,
    2,
    seededRandom(17)
  );
  const bye = round.matches.find((match) => match.isBye);

  assert.ok([3, 4].includes(bye.participantAId));
  assert.notEqual(bye.participantAId, 5);
});

test("pending placement is excluded from the current Swiss round preview", () => {
  const preview = buildTournamentPreview(
    { format: "swiss", swissRoundCount: 2 },
    [
      participant(1, 1),
      participant(2, 2),
      participant(3, 3),
      participant(4, 4),
      participant(5, 5, { status: "pending_placement" })
    ]
  );

  const participantIds = preview.rounds[0].matches.flatMap((match) =>
    [match.participantAId, match.participantBId].filter(Boolean)
  );
  assert.deepEqual(participantIds.sort((a, b) => a - b), [1, 2, 3, 4]);
});

test("standings use Total VP and VP Diff only when they are enabled in tiebreakerOrder", () => {
  const participants = [participant(1, 1), participant(2, 2), participant(3, 3), participant(4, 4)];
  const matches = [
    {
      id: 1,
      status: "completed",
      isBye: false,
      participantAId: 1,
      participantBId: 2,
      winnerParticipantId: 1,
      result: { winnerId: 1, scores: { 1: { total: 12 }, 2: { total: 10 } } }
    },
    {
      id: 2,
      status: "completed",
      isBye: false,
      participantAId: 3,
      participantBId: 4,
      winnerParticipantId: 3,
      result: { winnerId: 3, scores: { 3: { total: 9 }, 4: { total: 8 } } }
    }
  ];

  const withoutTiebreakers = buildStandings(participants, matches, []);
  assert.deepEqual(withoutTiebreakers.slice(0, 2).map((row) => row.participant.id), [1, 3]);
  assert.deepEqual(withoutTiebreakers.slice(0, 2).map((row) => row.rank), [1, 1]);

  const withTiebreakers = buildStandings(participants, matches, ["total_vp", "vp_diff"]);
  assert.deepEqual(withTiebreakers.slice(0, 2).map((row) => row.participant.id), [1, 3]);
  assert.deepEqual(withTiebreakers.slice(0, 2).map((row) => row.rank), [1, 2]);
  assert.equal(withTiebreakers[0].totalVp, 12);
  assert.equal(withTiebreakers[0].vpDiff, 2);
});

test("standings retain placed players and recorded results after removal, excluding unused registrations", () => {
  const players = [
    participant(1, 1, { status: "removed", placedAt: "2026-12-27T11:00:00Z" }),
    participant(2, 2, { status: "removed" }),
    participant(3, 3, { status: "withdrawn" }),
    participant(4, 4, { status: "active" }),
    participant(5, 5, { status: "removed" })
  ];
  const rows = buildStandings(players, [completedSwissMatch(1, 4, 5, 5)], ["total_vp"]);
  assert.deepEqual(rows.map(row => [row.participant.id, row.rank, row.matchPoints]), [[5, 1, 3], [4, 2, 0], [1, 3, 0]]);
  assert.equal(rows[1].strengthOfSchedule, 3);
});

test("Total Primary sums bonuses per completed game and only breaks ties when selected", () => {
  const players = [participant(1, 1), participant(2, 2)];
  const rounds = [[1, 3], [2, 1]].map(([a, b], index) => ({
    ...completedSwissMatch(index + 1, 1, 2, null),
    result: { scores: { 1: { total: 10, primaryBonus: a }, 2: { total: 10, primaryBonus: b } } }
  }));
  const matches = [...rounds, { ...rounds[1], status: "pending_confirmation" }];
  const summarize = order => buildStandings(players, matches, order)
    .map(row => [row.participant.id, row.rank, row.totalPrimary]);
  assert.deepEqual(summarize(["total_vp"]), [[1, 1, 3], [2, 1, 4]]);
  assert.deepEqual(summarize(["total_vp", "total_primary"]), [[2, 1, 4], [1, 2, 3]]);
});

test("head-to-head ranks a tied group by wins against participants in that group", () => {
  const participants = [
    participant(1, 3),
    participant(2, 2),
    participant(3, 1),
    participant(4, 4),
    participant(5, 5),
    participant(6, 6)
  ];
  const standings = buildStandings(participants, [
    completedSwissMatch(1, 1, 2, 1),
    completedSwissMatch(2, 1, 3, 1),
    completedSwissMatch(3, 2, 3, 2),
    completedSwissMatch(4, 2, 4, 2),
    completedSwissMatch(5, 3, 5, 3),
    completedSwissMatch(6, 3, 6, 3)
  ], ["head_to_head"]);

  assert.deepEqual(standings.slice(0, 3).map((row) => row.participant.id), [1, 2, 3]);
  assert.deepEqual(standings.slice(0, 3).map((row) => row.headToHeadWins), [2, 1, 0]);
  assert.deepEqual(standings.slice(0, 3).map((row) => row.rank), [1, 2, 3]);
});

test("head-to-head counts wins only inside the bucket left by higher-priority tiebreakers", () => {
  const participants = [participant(1, 3), participant(2, 1), participant(3, 2)];
  const match = (id, participantAId, participantBId, winnerParticipantId, totalA, totalB) => ({
    id,
    status: "completed",
    isBye: false,
    participantAId,
    participantBId,
    winnerParticipantId,
    result: {
      winnerId: winnerParticipantId,
      scores: {
        [participantAId]: { total: totalA },
        [participantBId]: { total: totalB }
      }
    }
  });
  const standings = buildStandings(participants, [
    match(1, 1, 2, 1, 12, 8),
    match(2, 2, 3, 2, 12, 8),
    match(3, 3, 1, 3, 14, 8)
  ], ["total_vp", "head_to_head"]);

  assert.deepEqual(standings.map((row) => row.participant.id), [3, 1, 2]);
  assert.deepEqual(standings.map((row) => row.headToHeadWins), [0, 1, 0]);
  assert.deepEqual(standings.map((row) => row.rank), [1, 2, 3]);
});

test("standings calculate Strength of Schedule and trimmed Buchholz separately", () => {
  const participants = [1, 2, 3, 4, 5].map((id) => participant(id, id));
  const match = (id, participantAId, participantBId, winnerParticipantId) => ({
    id,
    status: "completed",
    isBye: false,
    participantAId,
    participantBId,
    winnerParticipantId,
    result: {
      winnerId: winnerParticipantId,
      scores: {
        [participantAId]: { total: winnerParticipantId === participantAId ? 12 : 8 },
        [participantBId]: { total: winnerParticipantId === participantBId ? 12 : 8 }
      }
    }
  });
  const standings = buildStandings(participants, [
    match(1, 1, 2, 1),
    match(2, 1, 3, 1),
    match(3, 1, 4, 1),
    match(4, 2, 3, 2),
    match(5, 2, 4, 2),
    match(6, 3, 5, 3)
  ], []);

  const row = standings.find((item) => item.participant.id === 1);
  assert.equal(row.strengthOfSchedule, 9);
  assert.equal(row.buchholz, 3);
});

test("IRL venue addresses are optional, trimmed, bounded and cleared when switching online", () => {
  assert.equal(normalizeNewTournament({ venueMode: "irl" }, 1, "address-free").venueAddress, "");
  assert.equal(normalizeNewTournament({ venueMode: "irl", venueAddress: "  Ереван,   улица 1  " }, 1, "address").venueAddress, "Ереван, улица 1");
  assert.deepEqual(normalizeTournamentPatch({}, { venueMode: "irl", venueAddress: "Saved" }), {});
  assert.equal(normalizeTournamentPatch({ venueAddress: null }, { venueMode: "irl" }).venueAddress, "");
  assert.equal(normalizeTournamentPatch({ venueMode: "tts" }, { venueMode: "irl", venueAddress: "Saved" }).venueAddress, "");
  assert.equal(normalizeNewTournament({ venueAddress: "Hidden online" }, 1, "online").venueAddress, "");
  assert.throws(() => normalizeTournamentPatch({ venueAddress: "x".repeat(501) }, { venueMode: "irl" }), /500/);
});
