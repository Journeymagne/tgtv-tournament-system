const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validateTeamTournament,
  buildFirstTeamRound,
  buildNextTeamRound,
  teamStandings,
  teamMatchProgress,
  normalizeRoundMissions,
  validateTeamTables,
  teamEnvironmentPlan,
  teamNextAction,
  teamRollRound,
  buildShieldSwordPairings,
  gamePointsForTotals,
  teamTournamentPoints
} = require("../../src/domain/team-tournaments");
const { CRIT_OPS } = require("../../src/domain/kill-teams");
const { ValidationError } = require("../../src/http/io");
const { getPairingMatch, redactTeamMatch, tournamentData } = require("../../src/api/team-tournaments");

const tournament = { participantMode: "team", format: "swiss", teamSize: 3, swissRoundCount: 3 };
const rosters = [1, 2, 3, 4].map((id) => ({ id, seed: id }));

test("tournament detail loads all the viewer's current team members in one ordered query", async () => {
  for (const teamIds of [[], [7, 3, 1, 8, 5, 4, 6, 2], [7]]) {
    const membershipQueries = [];
    const client = { async query(sql, params) {
      if (sql.includes("FROM player_team_memberships mine")) {
        return { rows: teamIds.map(id => ({ id, name: "Team " + id })) };
      }
      if (sql.includes("FROM player_team_memberships m")) {
        membershipQueries.push({ sql, params });
        const ids = [params[0]].flat().sort((a, b) => a - b);
        return { rows: ids.flatMap(team_id => [3, 1, 2].map(id => ({
          team_id, id: team_id * 10 + id, role: id === 3 ? "leader" : "member", user_name: "User " + id
        }))) };
      }
      if (sql.includes("to_regclass")) return { rows: [{ available: true }] };
      return { rows: [] };
    } };
    const { viewerTeams } = await tournamentData(client, { ...tournament, id: 1, registrationFields: [] }, { id: 5 });
    assert.equal(membershipQueries.length, teamIds.length ? 1 : 0);
    assert.deepEqual(viewerTeams.map(team => team.id), teamIds);
    if (!teamIds.length) continue;
    const [{ sql, params }] = membershipQueries;
    assert.deepEqual(params, [teamIds]);
    assert.match(sql, /m\.team_id = ANY\(\$1::int\[\]\) AND m\.ended_at IS NULL/);
    assert.match(sql, /ORDER BY m\.team_id, CASE WHEN m\.role = 'leader' THEN 0 ELSE 1 END,\s*m\.joined_at, m\.id/);
    for (const team of viewerTeams) {
      assert.deepEqual(team.members.map(m => m.id), [3, 1, 2].map(id => team.id * 10 + id));
    }
  }
});

test("pairing polling reads rounds once and only loads history after round one", async () => {
  for (const round of [1, 2]) {
    const match = { id: 9, tournament_id: 1, round_id: round, round_number: round,
      phase: "awaiting_roll", roster_a_id: 1, roster_b_id: 2, table_ids: [10] };
    const previous = { ...match, id: 8, round_id: 1, round_number: 1, phase: "completed" };
    const queries = [];
    const client = { async query(sql, params) {
      queries.push(sql);
      if (sql.includes("FROM tournaments t")) return { rows: [{ id: 1, status: "in_progress", participant_mode: "team" }] };
      if (sql.includes("FROM tournament_team_rosters r")) return { rows: rosters.map(r => ({ ...r, name: "Roster " + r.id })) };
      if (sql.includes("FROM tournament_rounds")) return { rows: [1, 2].slice(0, round).map(id => ({
        id, round_number: id, metadata: { tables: [{ id: 10, tableNumber: id + 20 }] }
      })) };
      if (sql.includes("FROM tournament_team_matches")) return { rows:
        round === 2 && sql.includes("WHERE tournament_id") ? [previous, match] : [match] };
      if (sql.includes("FROM tournament_team_match_games l") && params[0].includes(previous.id)) return { rows: [{
        team_match_id: previous.id, game_id: 5, slot: 1, game_status: "completed", table_id: 10, table_number: 21,
        game_players: [{ userId: 3, name: "A" }, { userId: 4, name: "B" }]
      }] };
      return { rows: [] };
    } };
    const { tables, pairingHistory } = await getPairingMatch({ client, user: null, params: { matchId: match.id } });
    assert.equal(queries.length, round === 1 ? 7 : 9);
    assert.equal(queries.filter(sql => sql.includes("FROM tournament_rounds")).length, 1);
    assert.equal(tables[0].tableNumber, 20 + round);
    assert.deepEqual(pairingHistory.teams.map(m => m.a.name), round === 1 ? [] : ["Roster 1"]);
    assert.deepEqual(pairingHistory.players.map(m => [m.a.key, m.b.key, m.tableNumber]),
      round === 1 ? [] : [["user:3", "user:4", 21]]);
  }
});

test("team tournaments require an even number of 4-128 rosters and never create a bye", () => {
  assert.doesNotThrow(() => validateTeamTournament(tournament, rosters));
  assert.throws(() => validateTeamTournament(tournament, rosters.slice(0, 3)), ValidationError);
  assert.throws(() => validateTeamTournament(tournament, [...rosters, { id: 5, seed: 5 }]), /bye is not supported/);
});

test("first team round pairs top seed half against bottom seed half", () => {
  const round = buildFirstTeamRound(tournament, rosters);
  assert.deepEqual(round.pairings, [
    { bracketPosition: 1, rosterAId: 1, rosterBId: 3 },
    { bracketPosition: 2, rosterAId: 2, rosterBId: 4 }
  ]);
  assert.equal(round.pairings.some((pairing) => pairing.isBye), false);
});

test("next team round avoids rematches when another opponent exists", () => {
  const matches = [
    { phase: "completed", rosterAId: 1, rosterBId: 3, teamTournamentPointsA: 2, teamTournamentPointsB: 0, teamGamePointsA: 40, teamGamePointsB: 20 },
    { phase: "completed", rosterAId: 2, rosterBId: 4, teamTournamentPointsA: 2, teamTournamentPointsB: 0, teamGamePointsA: 36, teamGamePointsB: 24 }
  ];
  const next = buildNextTeamRound(tournament, rosters, matches, 2);
  assert.equal(next.pairings.some((pairing) => (pairing.rosterAId === 1 && pairing.rosterBId === 3) || (pairing.rosterAId === 2 && pairing.rosterBId === 4)), false);
});

test("next team round avoids a greedy rematch trap when a fresh full matching exists", () => {
  const matches = [
    { phase: "awaiting_roll", rosterAId: 3, rosterBId: 4 }
  ];
  const next = buildNextTeamRound(tournament, rosters, matches, 2);
  assert.equal(next.pairings.some((pairing) => pairKeyForTest(pairing.rosterAId, pairing.rosterBId) === "3:4"), false);
});

function pairKeyForTest(a, b) {
  return [a, b].sort((left, right) => left - right).join(":");
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function winningFirstRound(count) {
  return Array.from({ length: count / 2 }, (_, index) => ({
    phase: "completed", rosterAId: index + 1, rosterBId: index + count / 2 + 1,
    teamTournamentPointsA: 2, teamTournamentPointsB: 0,
    gamePoints: [{ winnerSide: "a", vpA: 30 - index, vpB: index, tacA: 6, tacB: 0 }]
  }));
}

test("team pairings randomize opponents inside each TP group despite different tiebreakers", () => {
  const field = Array.from({ length: 8 }, (_, index) => ({ id: index + 1, seed: index + 1 }));
  const matches = winningFirstRound(field.length);
  const before = structuredClone({ field, matches });
  const signatures = new Set();
  const opponents = new Set();
  for (let seed = 1; seed <= 24; seed++) {
    const { pairings } = buildNextTeamRound(tournament, field, matches, 2, seededRandom(seed));
    signatures.add(pairings.map(pair => pairKeyForTest(pair.rosterAId, pair.rosterBId)).sort().join("|"));
    assert.deepEqual(pairings.flatMap(pair => [pair.rosterAId, pair.rosterBId]).sort((a, b) => a - b), field.map(row => row.id));
    assert.ok(pairings.every(pair => (pair.rosterAId <= 4) === (pair.rosterBId <= 4)));
    const first = pairings.find(pair => pair.rosterAId === 1 || pair.rosterBId === 1);
    opponents.add(first.rosterAId === 1 ? first.rosterBId : first.rosterAId);
  }
  assert.ok(signatures.size > 1, "changing the random seed must change opponents, not just table order or sides");
  assert.deepEqual([...opponents].sort(), [2, 3, 4]);
  assert.deepEqual({ field, matches }, before, "drawing opponents must not change seeds, standings or past results");
});

test("odd team TP groups need only one cross-group pair and avoid previous opponents", () => {
  const field = Array.from({ length: 6 }, (_, index) => ({ id: index + 1, seed: index + 1 }));
  const matches = winningFirstRound(field.length);
  const history = new Set(matches.map(match => pairKeyForTest(match.rosterAId, match.rosterBId)));
  for (let seed = 1; seed <= 12; seed++) {
    const { pairings } = buildNextTeamRound(tournament, field, matches, 2, seededRandom(seed));
    assert.equal(pairings.filter(pair => (pair.rosterAId <= 3) !== (pair.rosterBId <= 3)).length, 1);
    assert.ok(pairings.every(pair => !history.has(pairKeyForTest(pair.rosterAId, pair.rosterBId))));
    assert.equal(new Set(pairings.flatMap(pair => [pair.rosterAId, pair.rosterBId])).size, 6);
  }
});

test("team groups may cross when necessary to avoid an otherwise forced rematch", () => {
  const matches = [
    { phase: "completed", rosterAId: 1, rosterBId: 2, teamTournamentPointsA: 1, teamTournamentPointsB: 1 },
    { phase: "awaiting_roll", rosterAId: 3, rosterBId: 4 }
  ];
  for (let seed = 1; seed <= 8; seed++) {
    const { pairings } = buildNextTeamRound(tournament, rosters, matches, 2, seededRandom(seed));
    assert.ok(pairings.every(pair => !["1:2", "3:4"].includes(pairKeyForTest(pair.rosterAId, pair.rosterBId))));
  }
});

test("team draw completes with unavoidable repeats and with the maximum field of 128 rosters", () => {
  const playedEveryone = rosters.flatMap(a => rosters.filter(b => b.id > a.id).map(b => ({
    phase: "completed", rosterAId: a.id, rosterBId: b.id, teamTournamentPointsA: 1, teamTournamentPointsB: 1
  })));
  const repeated = buildNextTeamRound(tournament, rosters, playedEveryone, 3, seededRandom(8));
  assert.deepEqual(repeated.pairings.flatMap(pair => [pair.rosterAId, pair.rosterBId]).sort(), [1, 2, 3, 4]);
  const field = Array.from({ length: 128 }, (_, index) => ({ id: index + 1, seed: index + 1 }));
  const { pairings } = buildNextTeamRound(tournament, field, winningFirstRound(field.length), 2, seededRandom(9));
  assert.equal(pairings.length, 64);
  assert.equal(new Set(pairings.flatMap(pair => [pair.rosterAId, pair.rosterBId])).size, 128);
  assert.ok(pairings.every(pair => (pair.rosterAId <= 64) === (pair.rosterBId <= 64)));
});

test("started tournaments keep pairing after withdrawals, including odd fields and a single roster", () => {
  const started = { ...tournament, status: "in_progress" };
  for (const count of [1, 2, 3]) {
    const active = rosters.slice(0, count);
    for (const round of [buildFirstTeamRound(started, active), buildNextTeamRound(started, active, [], 2)]) {
      assert.deepEqual(round.pairings.flatMap((m) => [m.rosterAId, m.rosterBId]).filter(Boolean).sort(), active.map((r) => r.id));
      assert.equal(round.pairings.filter((m) => m.rosterBId === null).length, count % 2);
    }
  }
  assert.throws(() => buildFirstTeamRound(started, []), /No active rosters/);
});

test("bye allocation avoids a second free win while another roster has received none", () => {
  const active = rosters.slice(0, 3);
  const matches = [{ rosterAId: 3, rosterBId: null, resolution: "bye", phase: "completed", teamTournamentPointsA: 2, teamGamePointsA: 60 }];
  const next = buildNextTeamRound({ ...tournament, status: "in_progress" }, active, matches, 2);
  assert.notEqual(next.pairings.find((m) => m.rosterBId === null).rosterAId, 3);
});

test("opponents retain points against a removed roster and byes do not invent personal results", () => {
  const matches = [
    { rosterAId: 1, rosterBId: 2, phase: "completed", teamTournamentPointsA: 2, teamTournamentPointsB: 0, teamGamePointsA: 40, teamGamePointsB: 20 },
    { rosterAId: 1, rosterBId: null, phase: "completed", resolution: "bye", teamTournamentPointsA: 2, teamGamePointsA: 60 }
  ];
  const winner = teamStandings([rosters[0]], matches)[0];
  assert.equal(winner.teamTournamentPoints, 4);
  assert.equal(winner.teamGamePoints, 100);
  assert.equal(winner.played, 2);
  assert.equal(winner.wins, 2);
  assert.equal(winner.individualWins, 0);
  assert.equal(winner.totalVp, 0);
  assert.equal(teamStandings([rosters[1]], matches)[0].losses, 1);
});

test("legacy team rounds require three distinct canonical Crit Ops", () => {
  assert.deepEqual(normalizeRoundMissions(CRIT_OPS.slice(0, 3)), CRIT_OPS.slice(0, 3).map((critOp) => ({ critOp })));
  assert.throws(() => normalizeRoundMissions([CRIT_OPS[0], CRIT_OPS[0], CRIT_OPS[1]]), ValidationError);
});

test("shared team tables require three valid tables and layouts 1-6", () => {
  const tables = ["Volkus", "Gallowdark", "Tomb World"].map((killzone, index) => ({ killzone, deployment: index + 1 }));
  assert.doesNotThrow(() => validateTeamTables(tables));
  for (const invalid of [null, tables.slice(0, 2), [...tables, tables[0]], [null, ...tables.slice(1)],
    [{ ...tables[0], killzone: "Unknown Killzone" }, ...tables.slice(1)],
    ...[0, 7, 1.5, true, null, ""].map((deployment) => [{ ...tables[0], deployment }, ...tables.slice(1)])]) {
    assert.throws(() => validateTeamTables(invalid), ValidationError);
  }
});

test("team tables allow repeated Killzones and deployments in TTS and IRL", () => {
  for (const venueMode of ["tts", "irl"]) {
    const tables = Array.from({ length: 3 }, () => ({ killzone: "Volkus", deployment: 1 }));
    assert.deepEqual(validateTeamTables(tables, venueMode), tables);
    assert.doesNotThrow(() => validateTeamTables([tables[0], tables[1], { killzone: "Gallowdark", deployment: 2 }], venueMode));
  }
});

test("Defender and Attacker each ban once; table chooser attacks each Shield", () => {
  for (const attacker of ["a", "b"]) {
    const defender = attacker === "a" ? "b" : "a";
    const match = { pairingVersion: 2, phase: "mission_ban", rosterAId: 1, rosterBId: 2,
      attackerRosterId: attacker === "a" ? 1 : 2, missionBans: [],
      pairings: [{ slot: 1, shieldOwner: "a" }, { slot: 2, shieldOwner: "b" }, { slot: 3, shieldOwner: null }] };
    assert.deepEqual(teamNextAction(match), { kind: "ban", side: defender });
    assert.deepEqual(teamNextAction({ ...match, missionBans: [{ side: defender, mission: CRIT_OPS[0] }] }), { kind: "ban", side: attacker });
    const defenderSlot = defender === "a" ? 1 : 2;
    const attackerSlot = attacker === "a" ? 1 : 2;
    const plan = [
      { side: attacker, kind: "table", slot: defenderSlot },
      { side: defender, kind: "mission", slot: defenderSlot },
      { side: defender, kind: "table", slot: attackerSlot },
      { side: attacker, kind: "mission", slot: attackerSlot },
      { side: defender, kind: "mission", slot: 3 }
    ];
    assert.deepEqual(teamEnvironmentPlan(match), plan);
    for (let step = 0; step < plan.length; step += 1) {
      assert.deepEqual(teamNextAction({ ...match, phase: "environment_selection", environment: { step } }), plan[step]);
    }
    assert.equal(teamNextAction({ ...match, phase: "in_progress" }), null);
    assert.equal(teamNextAction({ ...match, pairingVersion: 1 }), null);
  }
});

test("roll rounds advance only after both dice are recorded", () => {
  assert.equal(teamRollRound({}), 1);
  assert.equal(teamRollRound({ rollHistory: [{ a: 3, b: null }] }), 1);
  assert.equal(teamRollRound({ rollHistory: [{ a: null, b: 3 }] }), 1);
  assert.equal(teamRollRound({ rollHistory: [{ a: 3, b: 3 }] }), 2);
  assert.equal(teamRollRound({ rollHistory: [{ a: 3, b: 3 }, { a: 6, b: null }] }), 2);
});

test("Shield-Sword produces exactly three unique player pairings", () => {
  const membersA = [11, 12, 13].map((id) => ({ id }));
  const membersB = [21, 22, 23].map((id) => ({ id }));
  const pairings = buildShieldSwordPairings(membersA, membersB, { shieldA: 11, shieldB: 21, swordA: 22, swordB: 12 });
  assert.deepEqual(pairings.map((pairing) => [pairing.rosterAMemberId, pairing.rosterBMemberId]), [[11, 22], [12, 21], [13, 23]]);
  assert.equal(new Set(pairings.map((pairing) => pairing.rosterAMemberId)).size, 3);
  assert.equal(new Set(pairings.map((pairing) => pairing.rosterBMemberId)).size, 3);
});

test("captain choices stay hidden from the opponent until both are confirmed", () => {
  const rosterA = { captainUserId: 101 };
  const rosterB = { captainUserId: 202 };
  const match = {
    shieldAMemberId: 11,
    shieldBMemberId: null,
    shieldAConfirmed: true,
    shieldBConfirmed: false,
    swordAMemberId: null,
    swordBMemberId: null,
    swordAConfirmed: false,
    swordBConfirmed: false
  };
  assert.equal(redactTeamMatch(match, rosterA, rosterB, { id: 101 }).shieldAMemberId, 11);
  assert.equal(redactTeamMatch(match, rosterA, rosterB, { id: 202 }).shieldAMemberId, null);
  assert.equal(redactTeamMatch(match, rosterA, rosterB, { id: 303 }).shieldAMemberId, null);
  const revealed = redactTeamMatch({ ...match, shieldBMemberId: 21, shieldBConfirmed: true }, rosterA, rosterB, { id: 303 });
  assert.equal(revealed.shieldAMemberId, 11);
  assert.equal(revealed.shieldBMemberId, 21);
});

test("administrators who captain either side cannot inspect the opponent's pending choices", () => {
  const rosterA = { captainUserId: 101 }, rosterB = { captainUserId: 202 };
  for (const privilege of [{ isAdmin: true }, { isSuperAdmin: true }, { managedTournamentIds: [7] }]) {
    for (const [id, side, opponent] of [[101, "A", "B"], [202, "B", "A"]]) {
      for (const kind of ["shield", "sword"]) {
        const match = { tournamentId: 7, [`${kind}AMemberId`]: 11, [`${kind}BMemberId`]: 21,
          [`${kind}${opponent}Confirmed`]: true, [`${kind}${side}Confirmed`]: false };
        const viewer = { id, ...privilege };
        const hidden = redactTeamMatch(match, rosterA, rosterB, viewer);
        assert.equal(hidden[`${kind}${opponent}MemberId`], null);
        assert.equal(hidden[`${kind}${side}MemberId`], match[`${kind}${side}MemberId`]);
        assert.equal(redactTeamMatch(match, rosterA, rosterB, { id: 303, ...privilege })[`${kind}${opponent}MemberId`], match[`${kind}${opponent}MemberId`]);
        const revealed = redactTeamMatch({ ...match, [`${kind}${side}Confirmed`]: true }, rosterA, rosterB, viewer);
        assert.equal(revealed[`${kind}${opponent}MemberId`], match[`${kind}${opponent}MemberId`]);
      }
    }
  }
});

test("game points are clamped to 0-20 and always sum to 20", () => {
  assert.deepEqual(gamePointsForTotals(30, 10), { a: 20, b: 0 });
  assert.deepEqual(gamePointsForTotals(10, 30), { a: 0, b: 20 });
  assert.deepEqual(gamePointsForTotals(12, 9), { a: 13, b: 7 });
});

test("team points use the 28-32 draw band symmetrically", () => {
  assert.deepEqual(teamTournamentPoints(27), { a: 0, b: 2 });
  assert.deepEqual(teamTournamentPoints(28), { a: 1, b: 1 });
  assert.deepEqual(teamTournamentPoints(32), { a: 1, b: 1 });
  assert.deepEqual(teamTournamentPoints(33), { a: 2, b: 0 });
  for (let gp = 0; gp <= 60; gp += 1) {
    const points = teamTournamentPoints(gp);
    const opposite = teamTournamentPoints(60 - gp);
    assert.equal(points.a, opposite.b);
    assert.equal(points.a + points.b, 2);
  }
});

test("team standings use team points, individual wins, VP, Tac Op VP, then seed; never GP", () => {
  const match = { phase: "completed", rosterAId: 1, rosterBId: 2,
    teamTournamentPointsA: 1, teamTournamentPointsB: 1, teamGamePointsA: 34, teamGamePointsB: 26 };
  const rank = (details, overrides = {}) => teamStandings(rosters.slice(0, 2), [{ ...match, ...overrides, gamePoints: details }]);
  assert.equal(rank([{ winnerSide: "b", vpA: 50, vpB: 1, tacA: 6, tacB: 0 }])[0].roster.id, 2);
  assert.equal(rank([{ winnerSide: null, vpA: 30, vpB: 31, tacA: 6, tacB: 0 }])[0].roster.id, 2);
  assert.equal(rank([{ winnerSide: null, vpA: 30, vpB: 30, tacA: 5, tacB: 6 }])[0].roster.id, 2);
  assert.equal(rank([{ winnerSide: "a", vpA: 50, vpB: 1, tacA: 6, tacB: 0 }], { teamTournamentPointsA: 0, teamTournamentPointsB: 2 })[0].roster.id, 2);
  assert.equal(rank([{ winnerSide: null, vpA: 30, vpB: 30, tacA: 6, tacB: 6 }])[0].roster.id, 1);
});

test("live GP, wins, VP and raw Tac Op VP include only finished games, even before the team match finishes", () => {
  const scores = { 11: { total: 18, tac: 6, primaryBonus: 3 }, 21: { total: 14, tac: 4, primaryBonus: 2 } };
  const finished = { slot: 1, game: { status: "completed", playerIds: [11, 21], result: { scores, winnerId: 11 } } };
  const pending = { slot: 2, game: { status: "pending_confirmation", playerIds: [12, 22], pendingResult: { result: { scores } } } };
  const open = { slot: 3, game: { status: "open", playerIds: [13, 23] } };
  const match = { phase: "in_progress", rosterAId: 1, rosterBId: 2, games: [finished, pending, open] };
  const progress = teamMatchProgress(match);
  assert.equal(progress.completed, 1);
  assert.equal(progress.gpA, 14);
  assert.equal(progress.gpB, 6);
  const [a, b] = teamStandings(rosters.slice(0, 2), [match]);
  assert.equal(a.teamTournamentPoints, 0);
  assert.equal(a.played, 0);
  assert.equal(a.individualWins, 1);
  assert.equal(a.totalVp, 18);
  assert.equal(a.tacOpPoints, 6);
  assert.equal(b.tacOpPoints, 4);
  const secondPlayer = { slot: 2, game: { status: "completed", playerIds: [12, 22], result: {
    scores: { 12: { total: 16, tac: 5, primaryBonus: 3 }, 22: { total: 14, tac: 4 } }
  } } };
  const next = { ...match, games: [finished, secondPlayer, open] };
  const cumulative = teamStandings(rosters.slice(0, 2), [match, next]);
  assert.equal(cumulative[0].tacOpPoints, 17, "sum raw Tac Op VP across players and rounds, excluding Primary bonus");
  assert.deepEqual(cumulative.map(row => row.totalPrimary), [9, 4]);
  assert.equal(cumulative[0].totalVp, 52);
  assert.equal(cumulative[0].individualWins, 3);
  const tied = structuredClone(match);
  tied.games[0].game.result.scores[21].total = 18;
  assert.equal(teamMatchProgress(tied).details[0].winnerSide, null, "equal VP cannot count a historical personal tiebreaker win");
  tied.games[0].game.result.tiebreakers = { enabled: true, required: true };
  assert.equal(teamMatchProgress(tied).details[0].winnerSide, "a");
  assert.equal(teamMatchProgress(tied).gpA, teamMatchProgress(tied).gpB);
});

test("Classic bye allocation avoids consecutive three-point free wins", () => {
  const matches = [{ pairingType: "sword_shield_classic", rosterAId: 3, rosterBId: null, resolution: "bye", phase: "completed", teamTournamentPointsA: 3 }];
  for (const id of [1, 2]) matches.push({ rosterAId: id, rosterBId: 4, phase: "completed", teamTournamentPointsA: 3, teamTournamentPointsB: 0 });
  const round = buildNextTeamRound({ ...tournament, status: "in_progress", pairingType: "sword_shield_classic" }, rosters.slice(0, 3), matches, 2);
  assert.notEqual(round.pairings.find(match => match.rosterBId === null).rosterAId, 3);
});

test("a captain keeps pairing undo until a personal game is completed; organizers keep it afterwards", () => {
  const rosterA = { captainUserId: 101 }, rosterB = { captainUserId: 202 };
  const base = { tournamentId: 7, pairingType: "captains", pairingHistory: [{ before: {} }], resolution: null };
  const withGames = (...statuses) => ({ ...base, games: statuses.map((status, index) => ({ slot: index + 1, game: { status } })) });
  const view = (match, user) => {
    const { canUndo, undoRequiresOrganizer, undoResetsResults } = redactTeamMatch(match, rosterA, rosterB, user);
    return { canUndo, undoRequiresOrganizer, undoResetsResults };
  };
  const captain = { id: 101 }, otherCaptain = { id: 202 }, outsider = { id: 303 };
  const admin = { id: 1, isAdmin: true }, manager = { id: 2, managedTournamentIds: [7] };
  const captainManager = { id: 101, managedTournamentIds: [7] }, otherManager = { id: 3, managedTournamentIds: [8] };

  for (const match of [withGames(), withGames("open", "open"), withGames("open", "pending_confirmation")]) {
    for (const user of [captain, otherCaptain, admin, manager, captainManager]) {
      assert.deepEqual({ ...view(match, user), undoResetsResults: undefined }, { canUndo: true, undoRequiresOrganizer: false, undoResetsResults: undefined });
    }
    assert.equal(view(match, outsider).canUndo, false);
  }
  assert.equal(view(withGames("open", "pending_confirmation"), captain).undoResetsResults, true);

  const completed = withGames("completed", "open", "pending_confirmation");
  for (const user of [captain, otherCaptain]) {
    assert.deepEqual(view(completed, user), { canUndo: false, undoRequiresOrganizer: true, undoResetsResults: true });
  }
  for (const user of [admin, manager, captainManager]) {
    assert.deepEqual(view(completed, user), { canUndo: true, undoRequiresOrganizer: false, undoResetsResults: true });
  }
  for (const user of [outsider, otherManager, null]) {
    assert.deepEqual(view(completed, user), { canUndo: false, undoRequiresOrganizer: false, undoResetsResults: true });
  }
  // Nothing to undo, or a match the organizer resolved: no button and no note.
  assert.deepEqual(view({ ...completed, resolution: { type: "bye" } }, captain), { canUndo: false, undoRequiresOrganizer: false, undoResetsResults: true });
});
