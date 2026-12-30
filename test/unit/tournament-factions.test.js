const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeFactions, calculateTournamentResult, validateResultFactions, gameFactionChoices } = require("../../src/domain/tournaments/factions");
const { normalizeNewTournament, normalizeTournamentPatch } = require("../../src/domain/tournaments/input");
const { rosterForViewer } = require("../../src/domain/tournaments/privacy");
const { matchParticipant, participantIdentity } = require("../../src/domain/tournaments/results");

test("locked single-faction results use the registration even for another Classified pick", () => {
  const tournament = { lockFactions: true, classifiedOnly: true, factionCount: 1, swapLimit: 0 };
  const player = { userId: 8, factions: ["Ratlings"] };
  assert.deepEqual(gameFactionChoices(tournament, player.factions), { factions: player.factions });
  const validate = faction => validateResultFactions(tournament, { scores: { 8: { faction } } }, [player]);
  assert.throws(() => validate("Nobz Mob"), /registered faction/);
  assert.doesNotThrow(() => validate("Ratlings"));
});

test("mandatory match tiebreakers resolve equal VP only, even when the client opts out", () => {
  const players = [{ userId: 1 }, { userId: 2 }];
  const tournament = { requireMatchTiebreakers: true };
  const score = { crit: 4, kill: 0, tac: 0, primary: "crit" };
  const body = { scores: { 1: score, 2: { ...score, crit: 2 } }, tiebreakers: { enabled: false } };
  assert.equal(calculateTournamentResult(body, tournament, players).tiebreakers, null);
  body.scores[2].tac = 3;
  const result = calculateTournamentResult(body, tournament, players);
  assert.equal(result.winnerId, 1);
  assert.equal(result.tiebreakers.decidedBy, "primary");
  body.scores[2] = score;
  assert.equal(calculateTournamentResult(body, {}, players).winnerId, null);
  assert.throws(() => calculateTournamentResult(body, tournament, players), /APL/);
  body.tiebreakers.apl = { 1: 2, 2: 2 };
  assert.throws(() => calculateTournamentResult(body, tournament, players), /roll-off/);
  body.tiebreakers.rollOffWinnerId = 2;
  assert.equal(calculateTournamentResult(body, tournament, players).winnerId, 2);
});

test("turn five requires an explicit result after equal APL and never replaces the original VP", () => {
  const participants = [{ id: 7, userId: null }, { userId: 2 }];
  const tournament = { requireMatchTiebreakers: true, fifthTurn: true };
  const score = { crit: 3, kill: 2, tac: 1, primary: "crit" };
  const scores = { [-7]: score, 2: score };
  const submit = (values, rules = tournament) => calculateTournamentResult({
    scores, tiebreakers: { enabled: false, apl: { [-7]: 4, 2: 4 }, ...values }
  }, rules, participants);
  for (const fifthTurnResult of [undefined, null, "", "tie", 99, true, [2]]) {
    assert.throws(() => submit({ fifthTurnResult, rollOffWinnerId: 2 }), /turn five/);
  }
  const winner = submit({ fifthTurnResult: "-7", rollOffWinnerId: 2 });
  assert.deepEqual([winner.winnerId, winner.tiebreakers.decidedBy, winner.tiebreakers.fifthTurnResult, winner.tiebreakers.rollOffWinnerId],
    [-7, "fifthTurn", -7, null]);
  assert.deepEqual([winner.scores[-7].total, winner.scores[2].total], [8, 8]);
  assert.deepEqual(calculateTournamentResult(winner, tournament, participants), winner);
  assert.throws(() => submit({ fifthTurnResult: "draw" }), /roll-off/);
  assert.throws(() => submit({ fifthTurnResult: "draw", rollOffWinnerId: 88 }), /roll-off/);
  const roll = submit({ fifthTurnResult: "draw", rollOffWinnerId: "2" });
  assert.deepEqual([roll.winnerId, roll.tiebreakers.decidedBy, roll.tiebreakers.fifthTurnResult], [2, "rollOff", "draw"]);
  assert.deepEqual(calculateTournamentResult(roll, tournament, participants), roll);
  const apl = submit({ apl: { [-7]: 2, 2: 3 }, fifthTurnResult: -7 });
  assert.deepEqual([apl.winnerId, apl.tiebreakers.decidedBy, apl.tiebreakers.fifthTurnResult], [2, "apl", undefined]);
  const legacy = submit({ fifthTurnResult: -7, rollOffWinnerId: 2 }, { requireMatchTiebreakers: true });
  assert.deepEqual([legacy.winnerId, legacy.tiebreakers.decidedBy, legacy.tiebreakers.fifthTurnResult], [2, "rollOff", undefined]);
});

test("faction limit defaults to one and applies to every tournament format", () => {
  assert.equal(normalizeNewTournament({}, 1, "default").factionCount, 1);
  for (const body of [{ format: "swiss", swissRoundCount: 3 }, { format: "single_elimination" },
    ...["shield_sword", "sword_shield_classic", "doubles"].map(pairingType => ({ participantMode: "team", format: "swiss", swissRoundCount: 3, venueMode: pairingType === "doubles" ? "irl" : "tts", pairingType }))]) {
    for (const factionCount of [1, 2, 3]) {
      assert.equal(normalizeNewTournament({ ...body, factionCount }, 1, "cup").factionCount, factionCount);
    }
  }
  for (const factionCount of [0, 4, 1.5, true, null, "invalid"]) {
    assert.throws(() => normalizeTournamentPatch({ factionCount }), /Faction count/);
  }
});

test("Classified only follows the Approved Ops 2026 rotation in all slots, independently of challenge steps", () => {
  const { KILL_TEAMS } = require("../../src/domain/kill-teams");
  const { classifiedTeams, classifiedTeamList } = require("../../public/entity-links");
  const rotatedOut = [
    "Kasrkin", "Exaction Squad", "Farstalker Kinband", "Fellgor Ravagers",
    "Hand of the Archon", "Hearthkyn Salvagers", "Hierotek Circle", "Navy Breachers"
  ];
  assert.equal(classifiedTeams.length, 28);
  const help = classifiedTeamList();
  for (const team of rotatedOut) {
    assert.ok(!help.includes(team), team);
    assert.throws(() => normalizeFactions({ faction: team }, { classifiedOnly: true }), /Classified/, team);
  }
  for (const team of ["Chaos Cult", "Inquisitorial Agents", "XV26 Stealth Battlesuits", "Nobz Mob"]) {
    assert.ok(help.includes(team), team);
  }
  assert.equal(normalizeNewTournament({}, 1, "cup").classifiedOnly, false);
  assert.throws(() => normalizeTournamentPatch({ classifiedOnly: "true" }), /enabled or disabled/);
  assert.throws(() => normalizeNewTournament({ classifiedOnly: true, customAllowed: true }, 1, "cup"), /custom/);
  assert.throws(() => normalizeTournamentPatch({ customAllowed: true }, { classifiedOnly: true }), /custom/);
  const cup = normalizeNewTournament({ classifiedOnly: true, factionCount: 3 }, 1, "cup");
  for (const team of KILL_TEAMS) {
    assert.deepEqual(normalizeFactions({ faction: team }, {}), [team]);
    if (classifiedTeams.includes(team)) assert.deepEqual(normalizeFactions({ faction: team }, cup), [team]);
    else assert.throws(() => normalizeFactions({ factions: ["Deathwatch", "Ratlings", team] }, cup), /Classified/);
  }
  assert.deepEqual(normalizeFactions({ faction: "Angel of Death" }, cup), ["Angels of Death"]);
  assert.throws(() => normalizeFactions({ faction: "Warp Coven" }, cup), /Classified/);
  assert.throws(() => normalizeFactions({ faction: "Imperial Navy Breachers" }, cup), /Classified/);
  const studio = "studio:aaaaaaaa-0000-0000-0000-000000000001:Deathwatch";
  assert.throws(() => normalizeFactions({ faction: studio }, cup, { existing: [studio] }), /Classified/);
  assert.deepEqual(normalizeFactions({ factions: [] }, cup, { allowEmpty: true }), []);
  const players = [{ userId: 1 }, { userId: 2 }];
  const result = { scores: { 1: { faction: "Kasrkin" }, 2: { faction: "Ratlings" } } };
  assert.throws(() => validateResultFactions(cup, result, players), /Classified/);
  validateResultFactions({}, result, players);
});

test("TBD requires a future deadline with a time zone and only applies to individual events", () => {
  const deadline = new Date(Date.now() + 86400000).toISOString();
  const team = { participantMode: "team", format: "swiss", swissRoundCount: 3 };
  assert.equal(normalizeNewTournament({ factionDeadline: deadline }, 1, "cup").factionDeadline, deadline);
  for (const factionDeadline of ["2035-01-01T12:00", "2035-02-31T12:00:00Z", "2020-01-01T12:00Z", 12]) {
    assert.throws(() => normalizeTournamentPatch({ factionDeadline }), /deadline/);
  }
  assert.throws(() => normalizeTournamentPatch({ ...team, factionDeadline: deadline }), /individual/);
  assert.throws(() => normalizeTournamentPatch({ factionRevealMode: "always" }), /reveal/);
  assert.throws(() => normalizeTournamentPatch({ factionsRevealed: true }), /manual/);
  assert.throws(() => normalizeTournamentPatch({ requireMatchTiebreakers: "true" }), /enabled or disabled/);
  assert.equal(normalizeTournamentPatch({ factionRevealMode: "first_round" }, { factionsRevealed: true }).factionsRevealed, false);
});

test("extra registration slots are optional while limits and unique canonical factions are enforced", () => {
  assert.deepEqual(normalizeFactions({ faction: "Kommandos" }, { factionCount: 3 }), ["Kommandos"]);
  assert.deepEqual(normalizeFactions({ factions: ["Kommandos", "", " "] }, { factionCount: 3 }), ["Kommandos"]);
  assert.deepEqual(normalizeFactions({ factions: ["Kommandos", "Kasrkin"] }, { factionCount: 3 }), ["Kommandos", "Kasrkin"]);
  assert.deepEqual(normalizeFactions({ factions: [] }, { factionCount: 3 }, { allowEmpty: true }), []);
  assert.throws(() => normalizeFactions({ factions: [] }, { factionCount: 3 }), /at least one/);
  assert.throws(() => normalizeFactions({ factions: ["Kommandos", "kommandos"] }, { factionCount: 3 }), /unique/);
  assert.throws(() => normalizeFactions({ factions: ["Kommandos", "Kasrkin"] }, { factionCount: 1 }), /Too many/);
  assert.throws(() => normalizeFactions({ factions: ["Unknown"] }, { factionCount: 3 }), /valid Kill Team/);
  assert.throws(() => normalizeFactions({ factions: "Kommandos" }, { factionCount: 3 }), /valid factions/);
});

test("multi-faction reports use each player's own registration including proxy result keys", () => {
  const players = [{ id: 8, userId: 10, factions: ["Kommandos", "Kasrkin"] },
    { id: 12, userId: null, factionSnapshot: "Legionaries" }];
  const result = { scores: { 10: { faction: "Kasrkin" }, [-12]: { faction: "Legionaries" } } };
  assert.doesNotThrow(() => validateResultFactions({ factionCount: 3 }, result, players));
  assert.throws(() => validateResultFactions({ factionCount: 3 }, { scores: {
    10: { faction: "Legionaries" }, [-12]: { faction: "Legionaries" }
  } }, players), /registered faction/);
  assert.throws(() => validateResultFactions({ factionCount: 3 }, { scores: {} }, players), /registered faction/);
  assert.doesNotThrow(() => validateResultFactions({ factionCount: 3 }, { scores: {} }, [{ id: 1, isProxy: true }]));
  assert.doesNotThrow(() => validateResultFactions({ factionCount: 1 }, { scores: {} }, players));
});

test("custom factions resolve by publication ID and preserve earlier selections", () => {
  const id = "b7047ffe-dad1-4431-b749-9652e928837d";
  const value = `studio:${id}:First edition`;
  const renamed = `studio:${id}:Revised name`;
  const tournament = { factionCount: 3, customAllowed: true };
  const approved = [{ id, name: "Revised name", value: renamed }];
  assert.equal(normalizeNewTournament({}, 1, "cup").customAllowed, false);
  assert.equal(normalizeNewTournament({ customAllowed: true }, 1, "cup").customAllowed, true);
  assert.throws(() => normalizeNewTournament({ customAllowed: "true" }, 1, "cup"));
  assert.deepEqual(normalizeFactions({ faction: value }, tournament, { approved }), [renamed]);
  assert.throws(() => normalizeFactions({ faction: value }, {}, { approved }), /approved custom/);
  assert.throws(() => normalizeFactions({ faction: value }, tournament), /approved custom/);
  assert.deepEqual(normalizeFactions({ factions: [value, "Kasrkin"] }, tournament, { existing: [value] }), [value, "Kasrkin"]);
  assert.throws(() => normalizeFactions({ factions: [value, renamed] }, tournament, { existing: [value], approved }), /unique/);
  const players = [{ id: 3, factions: [value] }, { userId: 7, faction: "Kasrkin" }];
  const score = { crit: 1, tac: 2, kill: 3, primary: "crit" };
  const body = { scores: { [-3]: { ...score, faction: value }, 7: { ...score, faction: "Kasrkin" } } };
  assert.equal(calculateTournamentResult(body, tournament, players).scores[-3].faction, value);
  assert.throws(() => calculateTournamentResult(body, {}, players));
  const officialInstead = { scores: { [-3]: { ...score, faction: "Kommandos" } } };
  assert.throws(() => validateResultFactions({ customAllowed: true, factionCount: 1 }, officialInstead, players), /registered faction/);
  body.scores[7].faction = value;
  assert.throws(() => calculateTournamentResult(body, tournament, players));
});

test("Swap events limit score entry and its picker to the factions for the match round", () => {
  const tournament = { factionCount: 1, swapLimit: 2 };
  const player = { userId: 9, factions: ["Kommandos"] };
  const score = faction => ({ scores: { 9: { faction } } });
  assert.deepEqual(gameFactionChoices(tournament, player.factions), { factions: ["Kommandos"] });
  assert.doesNotThrow(() => validateResultFactions(tournament, score("Kommandos"), [player]));
  assert.throws(() => validateResultFactions(tournament, score("Kasrkin"), [player]), /registered faction/);
  assert.deepEqual(gameFactionChoices({ ...tournament, swapLimit: 0 }, player.factions), {});
  assert.doesNotThrow(() => validateResultFactions({ ...tournament, swapLimit: 0 }, score("Kasrkin"), [player]));
});

test("hidden and historical participants do not leak additional factions", () => {
  const member = { id: 8, userId: 10, factionSnapshot: "Kommandos", factions: ["Kommandos", "Kasrkin"] };
  const roster = { id: 1, tournamentId: 2, members: [member] };
  const hidden = rosterForViewer(roster, { id: 99 });
  assert.deepEqual(hidden.members[0].factions, []);
  assert.deepEqual(member.factions, ["Kommandos", "Kasrkin"]);
  assert.equal(rosterForViewer(roster, { id: 10 }), roster);
  const participant = { ...member, faction: "Kommandos", factionHidden: true };
  const snapshots = { [member.id]: participantIdentity(participant) };
  assert.deepEqual(matchParticipant({ participantSnapshots: snapshots }, participant).factions, []);
  const replacement = { ...member, faction: "Legionaries", factions: ["Legionaries", "Blooded"] };
  assert.deepEqual(matchParticipant({ participantSnapshots: { [member.id]: { faction: "Kommandos" } } }, replacement).factions, ["Kommandos"]);
});

test("the result form offers registered factions exactly where the result check requires one", () => {
  const custom = "studio:b7047ffe-dad1-4431-b749-9652e928837d:Home brew";
  const foreign = { scores: { 9: { faction: "Legionaries" } } };
  for (const swapLimit of [0, 2]) for (const factionCount of [1, 3]) for (const pairingType of [null, "doubles", "wtc_doubles"])
    for (const customAllowed of [false, true]) for (const factions of [["Kommandos"], [custom]]) {
      const tournament = { swapLimit, factionCount, pairingType, customAllowed };
      const offered = Boolean(gameFactionChoices(tournament, factions, factions[0]).factions);
      let required = false;
      try { validateResultFactions(tournament, foreign, [{ userId: 9, factions }]); } catch { required = true; }
      assert.equal(offered, required, JSON.stringify({ ...tournament, factions }));
    }
  assert.deepEqual(gameFactionChoices({ factionCount: 1, pairingType: "wtc_doubles" }, ["Kommandos"]), { factions: ["Kommandos"] });
});
