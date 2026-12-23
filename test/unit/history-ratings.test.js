const test = require("node:test");
const assert = require("node:assert/strict");
const { seasons, currentSeason, gameInSeason } = require("../../public/game-data");
const { prepareHistory, eventIdentity } = require("../../src/domain/history-ratings");
const { fromChallonge, fromEzl } = require("../../src/domain/history-sources");

const game = { key: "r1-a", a: { entryId: "a", score: 11 }, b: { entryId: "b", score: 10 },
  reportedOutcome: "a", round: 1 };
const cup = { source: "ezl", gid: 341, name: "Autumn", start: "2025-10-31T14:00:00+04:00",
  entries: [{ id: "a", name: "A" }, { id: "b", name: "B" }], matches: [game] };

test("team fixtures use both official TP values without rewriting VP or adjudicating individual boards", () => {
  const win = { ...game, reportedOutcome: "b", a: { ...game.a, score: 36, points: 6 }, b: { ...game.b, score: 38, points: 3 } };
  const tie = { ...win, key: "tie", a: { ...win.a, points: 3 }, reportedOutcome: "draw" };
  const source = { ...cup, teams: true, teamSize: 3, matches: [
    { ...win, boards: [{ ...tie, key: "board" }] }, tie,
    { ...win, key: "technical", a: { ...win.a, score: 0 }, b: { ...win.b, score: 0 } },
    { ...tie, key: "partial", b: { ...tie.b, points: null } },
    { ...win, key: "unsafe", checks: ["inconsistent-team-score"] },
    { ...win, key: "no-vp", a: { ...win.a, score: null } }
  ] };
  const [event] = prepareHistory([source]).events;
  const [first, draw, zero, partial, unsafe, missing] = event.matches;
  assert.deepEqual([first.reportedOutcome, first.heldReason, first.a.score, first.b.score], ["a", null, 36, 38]);
  assert.deepEqual([draw.reportedOutcome, draw.heldReason], ["draw", null]);
  assert.deepEqual([zero.reportedOutcome, zero.heldReason], ["draw", "technical_draw"]);
  assert.equal(first.boards[0].heldReason, "result");
  assert.equal(prepareHistory([{ ...cup, matches: [tie] }]).events[0].matches[0].heldReason, "result");
  assert.equal(partial.heldReason, "result");
  assert.equal(unsafe.heldReason, "inconsistent-team-score");
  assert.equal(missing.heldReason, "missing-score");
  assert.deepEqual(prepareHistory([event]).events[0], event);
});

test("0:0 is a technical draw even for table zero and a previously reported draw, never a missing score", () => {
  const zero = { ...game, a:{...game.a,score:0}, b:{...game.b,score:0}, reportedOutcome:null };
  const [event] = prepareHistory([{ ...cup, matches:[{...zero,checks:["invalid-table"]},
    {...zero,key:"r2",verified:true,reportedOutcome:"draw",resultType:"played"},
    {...game,key:"r3",a:{...game.a,score:null},b:{...game.b,score:null}}] }]).events;
  for (const m of event.matches.slice(0,2)) {
    assert.deepEqual([m.resultType,m.heldReason,m.reportedOutcome,m.technical],["technical_draw","technical_draw","draw",true]);
  }
  assert.equal(event.matches[2].heldReason,"missing-score");
  assert.equal(prepareHistory([event]).events[0].matches[0].heldReason,"technical_draw");
});

test("KT21 stays in the archive even with explicit rating and faction switches enabled", () => {
  const old={...cup,start:"2024-10-04T19:59:59Z",teams:true,teamSize:3,ratedIndividual:true,ratedTeam:true,factionStats:true};
  const [event]=prepareHistory([old]).events;
  assert.equal(event.matches[0].heldReason,null);
  assert.deepEqual([event.previousEdition,event.ratingPolicy,event.teamRatingPolicy,event.factionStats],
    [true,"unranked","unranked",false]);
  const [current]=prepareHistory([{...old,start:"2024-10-04T20:00:00Z"}]).events;
  assert.deepEqual([current.ratingPolicy,current.teamRatingPolicy,current.factionStats],["ranked","ranked",true]);
});

test("source determines rated venue, not names, arbitrary requested policies or host addresses", () => {
  const events = prepareHistory([{ ...cup, venueMode: "tts", ratingPolicy: "unranked" },
    { ...cup, name: "Yerevan Minor", source: "thundergrounds", slug: "minor", venueMode: "irl" }]).events;
  assert.deepEqual(events.map(e => [e.venueMode, e.ratingPolicy, e.seasonId]),
    [["irl", "ranked", "2025-q4-dataslate"], ["tts", "ranked", "2025-q4-dataslate"]]);
  assert.throws(() => eventIdentity({ ...cup, source: "unknown" }), /source/);
  assert.throws(() => prepareHistory([{ ...cup, start: null }]), /date/);
  assert.throws(() => prepareHistory([{ ...cup, seasonId: "unknown" }]), /season/);
});

test("one Thundergrounds event across both sources, even when imported out of order", () => {
  for (const [gid, slug] of [[1392585344, "turbo4grand"], [1631397578, "foryourcritsonly"],
    [316997992, "hyperturbo"], [1194692858, "nowolfs"], [1588994285, "freshbloodscasinoroyale"]]) {
    const mirror = { ...cup, gid };
    const tournament = { ...cup, source: "thundergrounds", slug };
    for (const input of [[tournament, mirror], [mirror, tournament]]) {
      const result = prepareHistory(input);
      assert.equal(result.events.length, 1);
      assert.equal(result.events[0].venueMode, "tts");
      assert.equal(result.events[0].matches.length, 1);
      assert.equal(result.events[0].key, eventIdentity(mirror).key);
      assert.equal(result.skipped.length, 1);
    }
    assert.equal(prepareHistory([mirror]).events.length, 0);
  }
  assert.equal(prepareHistory([{ ...cup, existingTournamentId: 12 }]).events.length, 0);
  assert.equal(prepareHistory([{ ...cup, gid: 144516649 }]).events[0].venueMode, "tts");
});

test("confirmed Thundergrounds IRL events never default to TTS on a fresh import", () => {
  for (const slug of ["Andreapol_Open_2026", "kt24ru_geekmo_special_hobbiton", "vvm8xnfy", "msdoniqw"]) {
    const [event] = prepareHistory([{ ...cup, source: "thundergrounds", slug }]).events;
    assert.equal(event.venueMode, "irl");
    assert.equal(event.ratingPolicy, "ranked");
  }
});

test("Yerevan slugs are IRL and only an explicit override can change a TG venue", () => {
  const tg = { ...cup, source: "thundergrounds" };
  for (const slug of ["minore1", "d473valy", "YerevanQuickDraw"]) {
    assert.equal(eventIdentity({ ...tg, slug }).venueMode, "irl");
  }
  assert.equal(eventIdentity({ ...tg, slug: "minor", venueOverride: "irl" }).venueMode, "irl");
  assert.equal(eventIdentity({ ...tg, slug: "minore1", venueOverride: "tts" }).venueMode, "irl");
  assert.equal(eventIdentity({ ...tg, slug: "turbo4grand", venueOverride: "irl" }).venueMode, "tts");
  assert.equal(eventIdentity({ ...cup, venueOverride: "tts" }).venueMode, "tts");
  assert.throws(() => eventIdentity({ ...tg, slug: "minor", venueOverride: "other" }), /venue/);
  const [uncertain] = prepareHistory([{ ...tg, slug: "unknown", needsVenue: true }]).events;
  assert.equal(uncertain.ratingPolicy, "unranked");
  assert.equal(uncertain.matches[0].heldReason, "unverified-venue");
});

test("keep byes, forfeits and unresolved results for review, deduplicate replayed keys", () => {
  const matches = [game, game, { ...game, key: "r2-a", round: 2 },
    { ...game, key: "bye", b: null }, { ...game, key: "bot", checks: ["placeholder"] },
    { ...game, key: "result", reportedOutcome: null }, { ...game, key: "diff", checks: ["ezl_winner"] },
    { ...game, key: "ff", a: { ...game.a, forfeit: true } }];
  const result = prepareHistory([{ ...cup, matches }]);
  const archive = result.events[0].matches;
  assert.equal(archive.length, 7);
  assert.deepEqual(archive.filter(m => !m.heldReason).map(m => m.key), ["r1-a", "r2-a"]);
  assert.deepEqual(archive.slice(2).map(m => m.heldReason), ["bye", "placeholder", "unresolved", "ezl_winner", "forfeit"]);
  assert.equal(result.held.length, 6);
  assert.throws(() => prepareHistory([{ ...cup, matches: [game, { ...game, reportedOutcome: "b" }] }]), /conflict/);
});

test("series retain their official result and detailed games, including held boards", () => {
  const summary = { ...game, checks: ["series"] };
  const [event] = prepareHistory([{ ...cup, matches: [summary, { ...summary, key: "series-2",
    boards: [{ ...game, key: "b1" }, { ...game, key: "b2", checks: ["forfeit"] }] }] }]).events;
  assert.ok(event.matches.every(match => match.series && !match.heldReason));
  assert.equal(event.matches[1].boards[1].heldReason, "forfeit");
  assert.deepEqual(prepareHistory([event]).events[0], event);
});

test("board keys identify one game per event and series boards omit factions", () => {
  const parent = { ...game, key: "first", boards: [{ ...game, resultType: "series" }] };
  const [prepared] = prepareHistory([{ ...cup, matches: [parent] }]).events;
  assert.equal(prepared.matches[0].boards[0].series, true);
  for (const matches of [[parent, game], [game, parent], [parent, { ...parent, key: "another" }]]) {
    assert.throws(() => prepareHistory([{ ...cup, matches }]), /Duplicate historical board/);
  }
});

test("keep events with only provisional results and preserve the reported winner on verified ties", () => {
  const [event] = prepareHistory([{ ...cup, matches: [{ ...game, reportedOutcome: null }] }]).events;
  assert.equal(event.matches[0].heldReason, "unresolved");
  const [verified] = prepareHistory([{ ...event, matches: [{ ...event.matches[0], verified: true, reportedOutcome: "b" }] }]).events;
  assert.equal(verified.matches[0].heldReason, null);
  assert.equal(verified.matches[0].reportedOutcome, "b");
});

test("result types distinguish reported winners, concessions and technical decisions", () => {
  const kinds = ["played", "forfeit", "bye", "cancelled", "double_forfeit", "concession", "disputed", "series", "winner_only"];
  const fixtures = kinds.map(resultType => ({ ...game, key: resultType, resultType, verified: true }));
  fixtures.at(-1).a = { entryId: "a" };
  fixtures.at(-1).b = { entryId: "b" };
  const [event] = prepareHistory([{ ...cup, matches: fixtures, ratedIndividual: false }]).events;
  assert.equal(event.ratingPolicy, "unranked");
  assert.deepEqual(event.matches.map(m => m.heldReason), [null, "forfeit", "bye", "cancelled", "double_forfeit", null, "disputed", null, null]);
  assert.ok(event.matches.at(-2).series);
  assert.equal(event.matches.at(-1).a.score, undefined);
  const [corrected] = prepareHistory([{ ...cup, matches: [{ ...game, resultType: "played", verified: true,
    checks: ["forfeit"], a: { ...game.a, forfeit: true } }] }]).events;
  assert.equal(corrected.matches[0].heldReason, null);
  assert.throws(() => prepareHistory([{ ...cup, matches: [{ ...game, resultType: "bogus" }] }]), /result type/);
});

test("edition, dataslate and mission boundaries use historical time, including explicit frozen rules", () => {
  for (const [at, seasonId] of [["2023-08-14", "kt21-2023-q3"], ["2024-09-01", "kt21-2024-q3"],
    ["2024-10-05", "kt24-launch"], ["2025-01-29", "2025-q1-dataslate"],
    ["2025-09-19", "2025-q3-dataslate"], ["2025-09-20", "2025-q3-ao-2025"],
    ["2026-04-28", "2026-q1-dataslate"], ["2026-04-29", "2026-q2-dataslate"],
    ["2026-09-26", "2026-q3-dataslate"]]) {
    const start = at + "T00:00:00+04:00";
    const [event] = prepareHistory([{ ...cup, start }]).events;
    assert.equal(event.seasonId, seasonId);
    assert.equal(currentSeason(start).id, seasonId);
    const row = { sourceType: "tournament_match", submittedAt: start, tournament: event };
    assert.deepEqual(seasons.filter(s => gameInSeason(row, s)).map(s => s.id), [seasonId]);
  }
  const [frozen] = prepareHistory([{ ...cup, seasonId: "2025-q3-dataslate" }]).events;
  assert.equal(frozen.seasonId, "2025-q3-dataslate");
  assert.equal(frozen.approvedOpsId, "approved-ops-2024");
});

test("EZL table and TP columns identify opponents and the official outcome, ambiguous tables are held", () => {
  const event = fromEzl({ gid: 10, name: "Cup", rows: [
    ["[Clash] 23.07.25"], [], ["Player", "Faction", "Table", "VP", "TP", "Table", "VP", "TP"],
    ["A","Kasrkin",2,12,3,1,11,0], ["B","Kommandos",2,12,0,1,12,3],
    ["C","Kommandos",3,8,0,1,17,3]
  ] }, { players: { "ezl:10:8": 6 } });
  const plan = prepareHistory([event]);
  assert.equal(plan.events[0].venueMode, "irl");
  assert.equal(plan.events[0].seasonId, "2025-q3-dataslate");
  assert.equal(plan.events[0].entries[0].userId, 6);
  assert.deepEqual(plan.events[0].matches.filter(m => !m.heldReason).map(m => m.reportedOutcome), ["a"]);
  assert.equal(plan.held.length, 2);
});

test("Challonge official order, no inferred individual results from rosters", () => {
  const event = fromChallonge({ ...cup, slug: "tgtt2", teams: true,
    entries: [{ id: "a", name: "A", members: ["ch:captain"] }, { id: "b", name: "B" }],
    standings: [{ stage: "final", entryId: "b", rank: "1" }] },
    { teams: { a: 1, b: 2 }, players: { "ch:captain": 11 } });
  const [prepared] = prepareHistory([event]).events;
  assert.equal(prepared.venueMode, "tts");
  assert.equal(prepared.entries[0].members[0].userId, 11);
  assert.equal(prepared.entries[1].rank, 1);
  assert.deepEqual(prepared.matches[0].boards, []);
});
