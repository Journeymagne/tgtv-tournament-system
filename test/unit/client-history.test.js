const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load, filterEvents, eventDetail, tabs, profile, destination } = require("../../public/history/history");
const { standings, directory, archivedRoster, ratingGraph } = require("../../public/history/season-ui");
const seasonUi = require("node:fs").readFileSync(require.resolve("../../public/history/season-ui"), "utf8");
function seasonTable() {
  const avatar = ["userInitials", "escapeHtml", "avatarMarkup"].map(name =>
    app.match(new RegExp(`function ${name}\\([^]*?\\r?\\n\\}`))[0]).join("\n");
  return new Function("t", "state", "module", avatar + "\n" + require("../helpers/statistics-client-source") + "\n" + seasonUi +
    "\nreturn { table: KTSeasonHistory.table, sort: serverSortState };")(key => key, {}, { exports: {} });
}
const app = require("node:fs").readFileSync(require.resolve("../../public/app"), "utf8");

const cup = {
  key: "tg-cup", name: "Cup", start: "2025-12-31T21:00:00Z", organization: "TG", venueMode: "tts",
  seasonId: "s5", teams: true, format: "Groups then Double Elimination", url: "javascript:alert(1)",
  stageLabels: ["Losers Round 1", "Finals Best of 3"],
  entries: [
    { id: "a", name: "Red", identityId: "team-a", members: [{ id: "a", name: "<A>", identityId: "player-a" }] },
    { id: "b", name: "Blue", identityId: "team-b", members: [{ id: "b", name: "B", identityId: "player-b" }] }
  ],
  standings: [{ stage: "group", group: "Group B", entryId: "b", rank: 1, record: "3 - 0 - 1" }],
  byes: [["Group B", null, "<A>"]],
  matches: [
    { stage: "final", no: 12, checks: ["series"], heldReason: "series", a: { entryId: "b", score: 2 }, b: { entryId: "a", score: 1 } },
    { stage: "group", group: "Group B", round: "Round 2", a: { entryId: "a", score: 3 }, b: { entryId: "b", score: 0 },
      boards: [{ a: { entryId: "a", score: 17 }, b: { entryId: "b", score: 11 }, reportedOutcome: "a" }] }
  ]
};

test("archive combines filters, participant aliases and local tournament dates before sorting", () => {
  const events = [cup, { ...cup, key: "new", start: "2026-01-15T00:00:00Z" }, { ...cup, key: "irl", venueMode: "irl" }];
  const filters = { venue: "tts", org: "TG", year: "2026", season: "s5", format: cup.format, mode: "team" };
  assert.deepEqual(filterEvents(events, filters).map(e => e.key), ["new", "tg-cup"]);
  assert.deepEqual(filterEvents(events, { ...filters, q: "oldnick" },
    [{ name: "Player", aliases: ["OldNick"], eventKeys: ["tg-cup"] }]), [cup]);
  assert.deepEqual(filterEvents([cup], { mode: "solo" }), []);
  assert.deepEqual(filterEvents([{ ...cup, needsVenue: true }], { venue: "tts" }), []);
});

test("original bracket and source data survive incomplete rounds, unresolved series, byes and roster ID collisions", () => {
  const html = eventDetail(cup);
  for (const text of ["Double Elimination", "Losers Round 1", "Finals Best of 3", "3 - 0 - 1", "BYE",
    "teams/archive/team-a", "player=player-a", "&lt;A&gt;", "17", "11", "№12", "Группа B", "Раунд 2"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /javascript:|<A>|undefined|null|Раунд 12/);
});

test("team results label deciding TP and original VP separately without relabelling board scores", () => {
  const m = { ...cup.matches[1], reportedOutcome: "a",
    a: { entryId: "a", score: 36, points: 6 }, b: { entryId: "b", score: 38, points: 3 } };
  const html = eventDetail({ ...cup, matches: [m] });
  assert.match(html, /TP 6\s*:\s*3<small>VP 36\s*:\s*38<\/small><small>← Победа/);
  assert.doesNotMatch(html, /VP 17|TP 17/);
});

test("bye points, technical victories and archive-only events have unambiguous labels", () => {
  const bye = { key: "bye", resultType: "bye", heldReason: "bye", reportedOutcome:"a", a: { entryId:"a", score:32, points:2 } };
  const html = eventDetail({ ...cup, matches: [bye] });
  assert.match(html,/BYE/);
  assert.match(html,/2 TP · 32 VP/);
  assert.doesNotMatch(html,/Победа|32\s*:\s*—/);
  const technical = eventDetail({ ...cup, matches: [{...cup.matches[1],boards:[],reportedOutcome:"a",resultType:"forfeit",heldReason:"forfeit"}] });
  assert.match(technical,/Техническая победа/);
  const history = eventDetail({...cup,archiveOnly:true},null,true);
  assert.match(history,/Только история/);
  assert.doesNotMatch(history,/name="ratedTeam"|name="ratedIndividual"/);
});

test("KT21 archive keeps results and labels technical draws without enabling rating switches",()=>{
  const html=eventDetail({...cup,previousEdition:true,matches:[
    {...cup.matches[0],a:{entryId:"a",score:0},b:{entryId:"b",score:0},heldReason:"technical_draw",
      reportedOutcome:"draw",resultType:"technical_draw",checks:["invalid-table"]}]},null,true);
  assert.match(html,/Прошлая редакция/);
  assert.match(html,/Техническая ничья/);
  assert.doesNotMatch(html,/name="ratedTeam"|name="ratedIndividual"|Неоднозначный состав/);
});

test("one linked player retains the original entry in each tournament", () => {
  const data = { events: [cup, { ...cup, key: "new" }], players: [
    { id: "early", name: "Early", userId: 1, eventKeys: [cup.key] },
    { id: "later", name: "Later", userId: 1, eventKeys: ["new"] }
  ] };
  const html = profile(data, null, "1");
  assert.doesNotMatch(html, /data-graph|data-edit/);
  assert.match(html, /event=tg-cup&amp;focus=early/);
  assert.match(html, /event=new&amp;focus=later/);
  assert.match(html, /История участия<\/h3><span>2</);
});

test("a player's history shows the official place, the team's place or the group place, and nothing without data", () => {
  const solo = { ...cup, teams: false };
  const events = ["win", "sixth", "team", "group", "unknown"].map((key, i) =>
    ({ ...(key === "team" ? cup : solo), key, name: key, start: `2026-0${i + 1}-10T00:00:00Z` }));
  const places = { win: { rank: 1 }, sixth: { rank: 6 }, team: { rank: 2, team: "<Red>" }, group: { rank: 1, group: "Group A" } };
  const data = { events, players: [
    { id: "early", name: "Early", userId: 1, eventKeys: ["win", "team", "unknown"], places: { win: places.win, team: places.team } },
    { id: "later", name: "Later", userId: 1, eventKeys: ["sixth", "group"], places: { sixth: places.sixth, group: places.group } }
  ] };
  const card = (html, key) => html.match(new RegExp(`<a [^>]*event=${key}&[^]*?</a>`))[0];
  const badge = (html, key) => card(html, key).match(/<span class="status archive-place([^"]*)">([^<]*)</)?.slice(1);
  const html = profile(data, null, "1");
  assert.deepEqual(badge(html, "win"), [" place-1", "1-е место"]);
  assert.deepEqual(badge(html, "sixth"), ["", "6-е место"]);
  assert.deepEqual(badge(html, "team"), [" place-2", "Команда: 2-е место"]);
  assert.match(card(html, "team"), /&lt;Red&gt; · /);
  assert.deepEqual(badge(html, "group"), ["", "Группа A: 1-е место"], "a group place never gets a medal colour");
  assert.equal(badge(html, "unknown"), undefined);
  assert.doesNotMatch(html, /undefined|null|<Red>/);

  globalThis.KTAppearance = { locale: "en" };
  try {
    const ranks = [1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111];
    const many = profile({ events: ranks.map(rank => ({ ...solo, key: "r" + rank })), players: [
      { id: "p", name: "P", eventKeys: ranks.map(rank => "r" + rank), places: Object.fromEntries(ranks.map(rank => ["r" + rank, { rank }])) }
    ] }, "p");
    assert.deepEqual(ranks.map(rank => badge(many, "r" + rank)[1]),
      ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "103rd", "111th"].map(place => place + " place"));
    assert.equal(badge(profile(data, null, "1"), "group")[1], "Group A: 1st place");
  } finally { delete globalThis.KTAppearance; }
});

test("archive navigation contains only tournaments and players, even for administrators", () => {
  const html = tabs("events", true);
  assert.deepEqual([...html.matchAll(/view=(\w+)/g)].map(m => m[1]), ["events", "players"]);
  assert.doesNotMatch(eventDetail(cup, null, true), /data-edit|data-action="settings"|data-graph/);
  const match = { ...cup.matches[0], checks: ["ezl_diff"], heldReason: "invalid-table", resultType: "played" };
  assert.doesNotMatch(eventDetail({ ...cup, matches: [match] }), /Расхождение|Неоднозначный|рейтинг|Elo/i);
  for (const view of ["identities", "review", "audit"]) assert.equal(destination({ view }), "/history/");
});

test("every internal archive link stays inside the tournament app", () => {
  const data = { events: [cup], players: [{ id: "early", name: "Early", userId: 1, eventKeys: [cup.key] }] };
  for (const html of [tabs("events"), eventDetail(cup), profile(data, "early")]) {
    const links = html.match(/<a [^>]*href="\/[^>]*>/g);
    assert.ok(links.length);
    for (const link of links) assert.match(link, /data-app-link data-app-route/);
  }
});

test("archive opens records on one address and hands legacy views back to the app", async () => {
  const requests = [];
  const api = async path => { requests.push(path); return { event: cup }; };
  assert.deepEqual(await load("?view=teams", api), { redirect: "/tournament#/teams/archive" });
  assert.deepEqual(await load("?event=tg%2Fcup", api), { event: cup });
  await load("?q=cup&venue=irl", api);
  assert.deepEqual(requests, ["/api/history/events/tg%2Fcup", "/api/history"]);
});

test("old deep links open the corresponding leaderboard or team", () => {
  assert.equal(destination({ view: "ratings", venue: "irl", mode: "team", season: "approved-ops-2025" }),
    "/tournament#/leaderboard/teams/irl/season/approved-ops-2025");
  assert.equal(destination({ view: "ratings", mode: "factions", venue: "tts" }), "/tournament#/stats/tts");
  assert.equal(destination({ view: "teams" }), "/tournament#/teams/archive");
  assert.equal(destination({ team: "team-a" }), "/tournament#/teams/archive/team-a");
  assert.equal(destination({ teamId: "2" }), "/tournament#/teams/archive/2");
  assert.equal(destination({ player: "player-a" }), "");
});

test("the tournament app links to the original protocol and excludes aggregates from faction tables", async () => {
  const code = name => app.match(new RegExp(`(?:async )?function ${name}\\([^]*?\\r?\\n\\}`))[0];
  const state = {};
  const games = [{ id: 1, result: {} }, { id: 2, result: { historicalSeries: true } }, { id: 3, result: { historicalNoStats: true } }];
  games.push({ id: 4, submittedAt:"2024-09-30T00:00:00Z", result:{} },
    { id: 5, result:{scores:{1:{total:0},2:{total:0}}} });
  const { loadStatisticsGames, historyTournamentLink } = new Function("state", "api", "adminLabel", "countsForTeamStatistics",
    `${code("loadStatisticsGames")}\n${code("historyTournamentLink")}\nreturn { loadStatisticsGames, historyTournamentLink };`)(
    state, async () => ({ games }), ru => ru, require("../../public/game-data").countsForTeamStatistics);
  await loadStatisticsGames();
  assert.deepEqual(state.statisticsGames, [games[0]]);
  assert.match(historyTournamentLink({ historyKey: "tg-cup" }), /href="\/history\/\?event=tg-cup"/);
});

test("season standings filter players by venue and keep absolute rank in search", () => {
  const { table } = seasonTable();
  const row = { userId: 1, name: "First", venueMode: "irl", seasonId: "s4", opening: 1000, peak: 1050, end: 1040,
    games: 4, wins: 2, losses: 1, draws: 1 };
  const rows = standings({ ratings: [row, { ...row, seasonId: "s5" }, { ...row, venueMode: "tts" },
    { ...row, name: "Second", userId: 2, end: 1100 }] }, "s4", "irl", false);
  assert.deepEqual(rows.map(r => r.userId), [2, 1]);
  const html = table(rows, false, "first");
  assert.deepEqual([...html.matchAll(/data-sort-key="([^"]+)"/g)].map(m => m[1]),
    ["rank", "name", "games", "wins", "losses", "draws", "winRate", "end"]);
  assert.equal(html.match(/<td\b/g).length, 8);
  assert.doesNotMatch(html, /Старт|Пик|Δ/);
  assert.match(html, />50%</);
  assert.match(html, /<strong>1040<\/strong>/);
  assert.match(html, /class="rank">2</);
  assert.match(html, /players\/1/);
  assert.doesNotMatch(html, /Second/);
});

test("live and archived rows share columns, profile links, avatars and initials", () => {
  const { table } = seasonTable();
  for (const team of [false, true]) {
    const image = team ? "/api/team-logos/7?v=abc" : "/api/users/7/avatar?v=abc";
    const row = { rank: 4, name: "First Last", games: 4, wins: 2, losses: 1, draws: 1,
      ...team ? { slug: "first", logoData: image } : { avatarUrl: image } };
    const live = table([{ ...row, id: 7, rating: 1080 }], team, "", team ? "team-leaderboard" : "leaderboard");
    const past = table([{ ...row, userId: 7, teamId: 7, end: 1080 }], team);
    const keys = html => [...html.matchAll(/data-sort-key="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(keys(live), keys(past));
    assert.equal(live.slice(live.indexOf("<tbody>")), past.slice(past.indexOf("<tbody>")));
    assert.ok(live.includes(`src="${image}"`));
    assert.ok(live.includes(team ? 'href="/teams/first"' : 'href="/tournament#/players/7"'));
    const fallback = table([{ ...row, avatarUrl: null, logoData: null, userId: 7, end: 1000 }], team);
    assert.match(fallback, /class="leaderboard-avatar"><span>FL<\/span>/);
  }
});

test("seasonal sorts preserve official places and use the unrounded win fraction", () => {
  const { table, sort } = seasonTable();
  const rows = standings({ ratings: [
    { name: "Cup 10", userId: 1, end: 1200, games: 2, wins: 1, losses: 1, draws: 0 },
    { name: "Cup 2", userId: 2, end: 1100, games: 101, wins: 51, losses: 48, draws: 2 }
  ].map(r => ({ ...r, seasonId: "s5", venueMode: "irl" })) }, "s5", "irl", false);
  const order = () => [...table(rows, false, "cup").matchAll(/class="rank">(\d+)/g)].map(m => Number(m[1]));
  const state = sort("season-players");
  for (const key of ["wins", "games", "losses", "draws", "winRate", "rank"]) {
    Object.assign(state, { key, dir: "desc" });
    assert.deepEqual(order(), [2, 1], key);
    state.dir = "asc";
    assert.deepEqual(order(), [1, 2], key);
  }
  for (const key of ["name", "end"]) {
    Object.assign(state, { key, dir: "asc" });
    assert.deepEqual(order(), [2, 1], key);
  }
  assert.deepEqual(sort("season-teams"), { key: "rank", dir: "asc" });
  assert.deepEqual(rows.map(r => r.rank), [1, 2]);
});

test("combined club history uses the stored chronological track and career qualification", () => {
  const { table } = seasonTable();
  const row = { teamId: 1, name: "A", venueMode: "combined", seasonId: "s4", opening: 1000, end: 1098, games: 4, wins: 2, losses: 1, draws: 1, careerGames: 4 };
  const data = { teamHistory: [row, { ...row, venueMode: "irl", end: 1040 },
    { ...row, seasonId: "s5", opening: 1098, end: 1082, games: 1, wins: 0, losses: 1, draws: 0, careerGames: 5 },
    { ...row, teamId: 2, seasonId: "s5", careerGames: 4 }] };
  const rows = standings(data, "s5", "combined", true);
  assert.deepEqual(rows.map(r => [r.opening, r.end, r.games]), [[1098, 1082, 1]]);
  assert.deepEqual(standings(data, "s4", "combined", true), []);
  assert.ok(table(rows, true).includes("teams/archive/1"));
  assert.deepEqual([rows[0].wins, rows[0].losses, rows[0].draws], [0, 1, 0]);
});

test("team directory searches historical rosters and links to the right seat after a rename", () => {
  const team = { id: 1, name: "Later", slug: "later", tournaments: 2, ratings: { irl: 1010, tts: 1000 }, events: [
    { key: "cup", name: "Cup", identity: "original", teamName: "Early", members: ["A", "<B>"] },
    { key: "league", name: "League", identity: "later", teamName: "Later", members: ["A", "C"] }
  ] };
  assert.match(directory([team], "early <B>"), /teams\/later/);
  assert.equal((directory([team], " EARLY   ").match(/class="past-team"/g) || []).length, 1);
  assert.match(directory([team], "", "archive"), /teams\/later\?tab=history/);
  assert.doesNotMatch(directory([team], "", "mine"), /teams\/later/);
  const html = team.events.map(event => archivedRoster({
    name: event.teamName, members: event.members.map(displayNameSnapshot => ({ displayNameSnapshot })),
    tournament: { name: event.name, historyKey: event.key, historyIdentity: event.identity }
  })).join("");
  assert.match(html, /event=cup&amp;focus=original/);
  assert.match(html, /event=league&amp;focus=later/);
  assert.match(html, /A · &lt;B&gt;/);
  assert.match(html, /A · C/);
});

test("graphs select one season, track combined Elo independently and sort the actual games before drawing", () => {
  const data = { seasons: [{ id: "s4", name: "AO 2024" }, { id: "s5", name: "AO 2025" }], games: [
    { at: "2025-12-23T00:00:00Z", seasonId: "s5", venueMode: "irl", before: 1000, after: 1014, combinedBefore: 1012, combinedAfter: 1026 },
    { at: "2025-11-23T00:00:00Z", seasonId: "s5", venueMode: "tts", before: 1000, after: 1012, combinedBefore: 1000, combinedAfter: 1012 },
    { at: "2024-12-23T00:00:00Z", seasonId: "s4", venueMode: "tts", before: 1100, after: 1137 }
  ] };
  const combined = ratingGraph(data, "player", "s5", "combined");
  assert.match(combined, /1000 → 1026/);
  assert.match(combined, /<polyline/);
  assert.doesNotMatch(combined, /1137|1014/);
  const team = ratingGraph(data, "team", "s4", "tts");
  assert.match(team, /1100 → 1137/);
  assert.doesNotMatch(team, /1026/);
  assert.match(team, /value="combined"/);
  assert.ok(ratingGraph(data, "team", "s5", "combined").includes("1026"));
  assert.doesNotMatch(ratingGraph(data, "team", "s4", "irl"), /<polyline/);
});
