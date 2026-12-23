const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { seasons } = require("../../public/game-data");
const { inSeason, eligibleGames, aggregateTeam, orderSummary } = require("../../src/domain/kill-team-statistics");
// The two steps the statistics API runs for one team.
const summarizeTeam = (team, games, season, options) => orderSummary(aggregateTeam(team, games, season), options);
const { createHandler } = require("../../src/api/kill-team-statistics");
const q2 = seasons.find(s => s.id === "2026-q2-dataslate");
const season = seasons.find(s => s.id === "2026-q3-dataslate"), team = "Kasrkin";
function game(id, { opponent = "Legionaries", winnerId = 1, players, ...extra } = {}) {
  return { id, status: "completed", sourceType: "challenge", submittedAt: "2026-10-01T00:00:00Z",
    players: players || [{ id: 1, userId: 1, name: "Alpha" }, { id: 2, userId: 2, name: "Beta" }],
    result: { winnerId, scores: { 1: { faction: team, tacOp: "Plant Banner", tac: 4 },
      2: { faction: opponent, tacOp: "Retrieval", tac: 2 } } }, ...extra };
}
test("season membership matches the public screen at boundaries, tournament overrides and legacy timestamps", () => {
  const source = fs.readFileSync(require.resolve("../../public/app.js"), "utf8")
    .match(/function filterGamesBySeason\([^]*?\r?\n\}/)[0];
  const clientFilter = new Function('gameInSeason', source + "; return filterGamesBySeason;")(require('../../public/game-data').gameInSeason);
  const values = [
    game(1, { submittedAt: "2026-09-25T19:59:59Z" }),
    game(2, { submittedAt: "2026-09-25T20:00:00Z" }),
    game(3, { submittedAt: "", createdAt: "", result: { confirmedAt: "2026-09-25T19:59:59Z" } }),
    game(4, { submittedAt: "", createdAt: "" }), game(5, { submittedAt: "bad timestamp" }),
    game(6, { sourceType: "tournament_match", tournament: { seasonId: season.id }, submittedAt: "2020-01-01" }),
    game(7, { sourceType: "team_match_game", tournament: { seasonId: q2.id } })
  ];
  for (const available of seasons) {
    assert.deepEqual(values.filter(item => inSeason(item, available)).map(item => item.id),
      clientFilter(values, available).map(item => item.id));
  }
});
test("completed published sources alone qualify; drafts, missing links and pending results are excluded", () => {
  const games = [game(1), game(2, { status: "pending_confirmation" }), game(3, { result: null }),
    game(4, { sourceType: "tournament_match", tournament: { id: 10 } }),
    game(5, { sourceType: "team_match_game", tournament: { id: 20 } }),
    game(6, { sourceType: "team_match_game" })];
  assert.deepEqual(eligibleGames(games, season, new Set([10])).map(item => item.id), [1, 4]);
});
test("mirrors are counted separately and excluded from performance; draws stay in denominator", () => {
  const summary = summarizeTeam(team, [game(1, { opponent: team }), game(2, { winnerId: null })], season);
  assert.deepEqual([summary.games, summary.wins, summary.losses, summary.draws, summary.winRate], [1, 0, 0, 1, 0]);
  assert.equal(summary.matchGames, 2); assert.equal(summary.mirrorGames, 1);
  assert.deepEqual(summary.topPlayers, []);
  assert.deepEqual(summary.provisionalPlayers.map(row => row.games), [1]);
  const empty = summarizeTeam("Dragon Masters", [game(1)], season);
  assert.equal(empty.winRate, null); assert.equal(empty.games, 0); assert.deepEqual(empty.topPlayers, []);
});

test("summary orders all candidates before selecting five players and three Tac Ops and retains official rank", () => {
  const games = ["Alpha", "Beta", "Gamma", "Zulu"].flatMap((name, index) => {
    const row = game(index + 1, { players: [{ id: 1, userId: index + 1, name }, { id: 2 }] });
    row.result.scores[1].tacOp = ["Flank", "Plant Banner", "Retrieval", "Rout"][index];
    row.result.scores[1].tac = index;
    return Array.from({ length: 10 }, (_, copy) => ({ ...row, id: index * 10 + copy }));
  });
  const summary = summarizeTeam(team, games, season, {
    playerSort: "name", playerDirection: "desc", tacOpSort: "avgPoints", tacOpDirection: "desc"
  });
  assert.deepEqual(summary.topPlayers.map(row => [row.name, row.rank]), [["Zulu", 4], ["Gamma", 3], ["Beta", 2], ["Alpha", 1]]);
  assert.deepEqual(summary.topTacOps.map(row => row.name), ["Rout", "Retrieval", "Plant Banner"]);
  const invalid = summarizeTeam(team, games, season, { playerSort: "__proto__", playerDirection: "DROP TABLE" });
  assert.deepEqual(invalid.topPlayers.map(row => row.name), ["Alpha", "Beta", "Gamma", "Zulu"]);
});

test("played faction wins over registration, with legacy registration fallback", () => {
  const legacy = game(1);
  delete legacy.result.scores[1].faction;
  legacy.players[0].faction = team;
  const played = game(2);
  played.players[0].faction = "Legionaries";
  assert.equal(summarizeTeam(team, [legacy, played], season).games, 2);
});

test("summary cache preserves independent query orders across the top-three boundary", async () => {
  let loads = 0;
  const values = ["Alpha", "Beta", "Gamma", "Zulu"].flatMap((name, index) =>
    Array.from({ length: 10 }, (_, copy) => game(index * 10 + copy, { players: [{ id: 1, userId: index + 1, name }, { id: 2 }] })));
  const get = createHandler({ getSeason: () => season, clock: () => Date.parse("2026-10-01"),
    loadCompleted: async () => { loads++; return { games: values }; }, loadPublishedIds: async () => new Set() });
  const request = extra => get({ query: new URLSearchParams({ team, ...extra }) });
  const original = await request({});
  const changed = await request({ playerSort: "name", playerDirection: "desc" });
  assert.deepEqual(original.body.topPlayers.map(row => row.name), ["Alpha", "Beta", "Gamma", "Zulu"]);
  assert.deepEqual(changed.body.topPlayers.map(row => row.name), ["Zulu", "Gamma", "Beta", "Alpha"]);
  assert.deepEqual((await request({})).body.topPlayers, original.body.topPlayers);
  assert.ok(loads <= 2);
});

test("every summary sort column selects from complete candidates with stable rank tie-breaks", () => {
  const games = [];
  for (const [index, name, count, wins] of [[0, 'Alpha', 1, 1], [1, 'Beta', 2, 1], [2, 'Gamma', 3, 2], [3, 'Zulu', 4, 0]]) {
    for (let match = 0; match < count * 10; match++) {
      const row = game(games.length + 1, { winnerId: match < wins * 10 ? 1 : 2,
        players: [{ id: 1, userId: index + 10, name }, { id: 2 }] });
      row.result.scores[1].tacOp = ['Flank', 'Plant Banner', 'Retrieval', 'Rout'][index];
      row.result.scores[1].tac = index + 1;
      games.push(row);
    }
  }
  for (const [key, direction, expected] of [
    ['rank', 'desc', ['Zulu', 'Beta', 'Gamma', 'Alpha']], ['name', 'desc', ['Zulu', 'Gamma', 'Beta', 'Alpha']],
    ['games', 'desc', ['Zulu', 'Gamma', 'Beta', 'Alpha']], ['wins', 'desc', ['Gamma', 'Alpha', 'Beta', 'Zulu']],
    ['winRate', 'asc', ['Zulu', 'Beta', 'Gamma', 'Alpha']]
  ]) {
    const response = summarizeTeam(team, games, season, { playerSort: key, playerDirection: direction,
      tacOpSort: key, tacOpDirection: direction });
    assert.deepEqual(response.topPlayers.map(row => row.name), expected, key);
    const tacExpected = key === 'rank' ? ['Zulu', 'Beta', 'Gamma'] : expected.slice(0, 3);
    if (key !== 'name') assert.deepEqual(response.topTacOps.map(row => row.games), tacExpected.map(name => ({Alpha: 10, Beta: 20, Gamma: 30, Zulu: 40})[name]), key);
  }
});
test("real players use userId while guests and proxies are scoped by tournament and historical identity", () => {
  const games = [
    game(1, { players: [{ id: 1, userId: 7, name: "Account" }, { id: 2, userId: 2, name: "Other" }] }),
    game(2, { players: [{ id: 1, userId: 7, name: "Account" }, { id: 2, userId: 2, name: "Other" }] }),
    game(3, { tournament: { id: 10 }, players: [{ id: 1, userId: null, isProxy: true, name: "Proxy" }, { id: 2 }] }),
    game(4, { tournament: { id: 20 }, players: [{ id: 1, userId: null, isProxy: true, name: "Proxy" }, { id: 2 }] })
  ];
  const top = summarizeTeam(team, games, season).provisionalPlayers;
  assert.equal(top.length, 3);
  assert.deepEqual(top.map(row => row.games), [2, 1, 1]);
  assert.deepEqual(top.map(row => row.userId), [7, null, null]);
});
test("top players and tac ops use existing win-rate, wins, sample-size and points tie-breaks", () => {
  const games = Array.from({ length: 40 }, (_, index) => {
    const i = Math.floor(index / 10);
    const row = game(index + 1, { players: [{ id: 1, userId: i + 1, name: ["Zulu", "Beta", "Alpha", "Last"][i] }, { id: 2 }] });
    row.result.scores[1].tacOp = ["flank", "Plant Banner", "Retrieval", "Rout"][i];
    row.result.scores[1].tac = [1, 5, 3, 0][i];
    return row;
  });
  const summary = summarizeTeam(team, games, season);
  assert.deepEqual(summary.topPlayers.map(row => row.name), ["Alpha", "Beta", "Last", "Zulu"]);
  assert.deepEqual(summary.topTacOps.map(row => row.name), ["Plant Banner", "Retrieval", "Flank"]);
  assert.equal(summary.topTacOps[0].avgPoints, 5);
});
test("public aggregate cache shares one source load across teams, expires, and rejects invalid teams before I/O", async () => {
  let now = Date.parse("2026-10-01T00:00:00Z"), loads = 0;
  const get = createHandler({ clock: () => now, getSeason: () => season,
    loadCompleted: async () => { loads++; return { games: [game(1)] }; }, loadPublishedIds: async () => new Set() });
  const request = name => get({ query: new URLSearchParams({ team: name }) });
  await assert.rejects(() => request("not-a-team"), error => error.status === 400);
  assert.equal(loads, 0);
  const [a, b] = await Promise.all([request(team), request("Legionaries")]);
  assert.equal(loads, 1); assert.equal(a.body.wins, 1); assert.equal(b.body.losses, 1);
  assert.equal(a.headers["Cache-Control"], "public, max-age=60");
  now += 59_000; await request(team); assert.equal(loads, 1);
  now += 1_000; await request(team); assert.equal(loads, 2);
});
test("cache changes at season rollover and never caches a failed load", async () => {
  let active = q2, loads = 0, fail = true;
  const get = createHandler({ getSeason: () => active, clock: () => Date.parse("2026-09-25T19:59:30Z"),
    loadCompleted: async () => { loads++; if (fail) throw Error("database unavailable"); return { games: [] }; },
    loadPublishedIds: async () => new Set() });
  const ctx = { query: new URLSearchParams({ team }) };
  await assert.rejects(() => get(ctx), /database unavailable/);
  fail = false;
  assert.equal((await get(ctx)).headers["Cache-Control"], "public, max-age=30");
  active = season;
  assert.equal((await get(ctx)).body.season.id, season.id);
  assert.equal(loads, 3);
});

test("historical statistics use the requested season for metrics and Tac Ops and keep all-time player rankings", async () => {
  let loads = 0;
  const latest = seasons.find(s => s.id === "2026-q4-dataslate");
  const pastGame = game(1, { winnerId: 2 });
  const recentGame = game(2, { submittedAt: "2026-11-12T12:00:00Z" });
  recentGame.result.scores[1].tacOp = "Flank";
  const get = createHandler({ clock: () => Date.parse("2026-11-19"),
    loadCompleted: async () => { loads++; return { games: [pastGame, recentGame] }; },
    loadPublishedIds: async () => new Set() });
  const request = (params = {}) => get({ query: new URLSearchParams({ team, ...params }) });
  await assert.rejects(request({ seasonId: "unknown-season" }), error => error.status === 400);
  assert.equal(loads, 0);
  const [current, past] = await Promise.all([request(), request({ seasonId: season.id })]);
  assert.deepEqual([current.body.season.id, current.body.wins, current.body.topTacOps[0].name], [latest.id, 1, "Flank"]);
  assert.deepEqual([past.body.season.id, past.body.losses, past.body.topTacOps[0].name], [season.id, 1, "Plant Banner"]);
  assert.deepEqual(past.body.provisionalPlayers, current.body.provisionalPlayers);
  assert.equal(past.body.provisionalPlayers[0].games, 2);
  assert.deepEqual(past.body.availableSeasons.map(item => item.id).sort(), seasons.map(item => item.id).sort());
  assert.equal(past.headers["Cache-Control"], "public, max-age=60");
  const initialLoads = loads;
  await request({ seasonId: season.id });
  await request({ seasonId: latest.id });
  assert.equal(loads, initialLoads);
});

test("concurrent Approved Ops packs have separate season totals, all-time player rankings and caches", async () => {
  const at = "2026-12-03T00:00:00+03:00";
  const archived = game(1, { submittedAt: at });
  const current = game(2, { submittedAt: at, approvedOpsId: "approved-ops-2026" });
  current.result.scores[1].tacOp = "Scan Enemy Position";
  const earlier = game(3, { submittedAt: "2026-11-20T00:00:00Z" });
  let loads = 0;
  const get = createHandler({ clock: () => Date.parse(at),
    loadCompleted: async () => { loads++; return { games: [archived, current, earlier] }; },
    loadPublishedIds: async () => new Set() });
  const request = (params = {}) => get({ query: new URLSearchParams({ team, ...params }) });
  const [old, active] = await Promise.all([
    request({ approvedOpsId: "approved-ops-2025" }), request({ approvedOpsId: "approved-ops-2026" })]);
  assert.equal(old.body.season.id, "2026-q4-dataslate");
  assert.equal(old.body.provisionalPlayers[0].games, 2);
  assert.deepEqual(old.body.topTacOps.map(row => row.name), ["Plant Banner"]);
  assert.equal(active.body.season.id, "2026-q4-ao-2026");
  assert.equal(active.body.provisionalPlayers[0].games, 1);
  assert.deepEqual(active.body.topTacOps.map(row => row.name), ["Scan Enemy Position"]);
  await request({ approvedOpsId: "approved-ops-2026", seasonId: active.body.season.id });
  await assert.rejects(request({ approvedOpsId: "approved-ops-2025", seasonId: active.body.season.id }), { status: 400 });
  await assert.rejects(request({ approvedOpsId: "unknown" }), { status: 400 });
  assert.equal(loads, 2);
});

test("legacy challenge ids merge real players while hidden profiles and guest namespaces never link", () => {
  const legacy = id => game(id, { players: [{ id: 1, name: "Legacy account" }, { id: 2, name: "Other" }] });
  const legacySummary = summarizeTeam(team, [legacy(1), legacy(2)], season);
  assert.equal(legacySummary.provisionalPlayers[0].userId, 1);
  assert.equal(legacySummary.provisionalPlayers[0].games, 2);
  const guest = (id, sourceType) => game(id, { sourceType, tournament: { id: 9 },
    players: [{ id: 1, userId: 123, hasProfile: false, name: "No profile" }, { id: 2 }] });
  const top = summarizeTeam(team, [guest(3, "tournament_match"), guest(4, "team_match_game")], season).provisionalPlayers;
  assert.equal(top.length, 2);
  assert.ok(top.every(row => row.userId === null && row.games === 1));
});
test("a slow load that crosses season end cannot publish the old season with a fresh cache lifetime", async () => {
  let now = Date.parse("2026-09-25T19:59:59Z");
  const get = createHandler({ clock: () => now,
    loadCompleted: async () => { now += 2_000; return { games: [] }; },
    loadPublishedIds: async () => new Set() });
  const ctx = { query: new URLSearchParams({ team }) };
  const old = await get(ctx);
  assert.equal(old.body.season.id, q2.id);
  assert.equal(old.headers["Cache-Control"], "public, max-age=0");
  const next = await get(ctx);
  assert.equal(next.body.season.id, season.id);
  assert.equal(next.headers["Cache-Control"], "public, max-age=60");
});


test("summary API isolates Studio games, merges historic titles by publication and counts custom mirrors", async () => {
  const { encode } = require("../../public/custom-kill-teams");
  const id = "12345678-1234-4321-8321-123456789abc";
  const first = encode(id, team), renamed = encode(id, "Renamed");
  const different = encode("22345678-1234-4321-8321-123456789abc", team);
  const games = [game(1, { opponent: first }), game(2, { opponent: different }), game(3, { opponent: renamed }),
    game(4, { winnerId: 2 }), game(5, { opponent: team, submittedAt: "2026-08-01" })];
  games[0].result.scores[1].tacOp = "Flank";
  games[1].result.scores[1].faction = renamed;
  games[2].result.scores[1].faction = first;
  delete games[4].result.scores[1].faction;
  games[4].players[0].faction = first;
  const get = createHandler({ getSeason: () => season, clock: () => Date.parse("2026-10-02"),
    loadCompleted: async () => ({ games }), loadPublishedIds: async () => new Set() });
  const request = async name => (await get({ query: new URLSearchParams({ team: name }) })).body;
  const custom = await request(renamed);
  assert.equal(custom.publicationId, id);
  assert.equal(custom.team, team);
  assert.deepEqual([custom.games, custom.wins, custom.losses, custom.mirrorGames], [2, 1, 1, 1]);
  assert.deepEqual(custom.provisionalPlayers.map(row => [row.userId, row.games]), [[1, 2], [2, 1]]);
  assert.deepEqual(await request(first), custom);
  const official = await request(team);
  assert.deepEqual([official.games, official.wins, official.losses, official.matchGames, official.publicationId],
    [1, 0, 1, 1, undefined]);
  assert.deepEqual(official.topTacOps.map(row => [row.name, row.games]), [["Plant Banner", 1]]);
  assert.deepEqual(official.provisionalPlayers.map(row => [row.userId, row.games]), [[1, 1]]);
  assert.equal((await request(different)).losses, 1);
});

test("technical wins stay out of kill team statistics", () => {
  const technical = game(2);
  technical.result = { ...technical.result, technical: true };
  assert.deepEqual(eligibleGames([game(1), technical], null, new Set()).map(item => item.id), [1]);
  assert.equal(summarizeTeam(team, [game(1), technical], season).games, 1);
});
