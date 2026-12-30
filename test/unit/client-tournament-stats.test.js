const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
require("../helpers/shared-rules-global");
const path = require("node:path");
const { createI18n } = require("../../public/i18n.js");

const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
const i18n = createI18n({ en: require("../../public/i18n/en.js"), ru: require("../../public/i18n/ru.js") });
const names = ["tournamentRegisteredFactions", "tournamentStatsContent", "tournamentFactionPicks", "tournamentKillTeamStatsTable",
  "tournamentKillTeamStats", "addTournamentStatLine", "tournamentTacOpStats", "tournamentTacOpStatsTable",
  "tacOpWinrateSummary", "killTeamOfScore", "gameScoreEntries", "statsTeamFilterMatchesWithFilters", "formatAverage"];
const functions = names.map(name => {
  const body = source.match(new RegExp(`function ${name}\\([^]*?\\r?\\n\\}`))?.[0];
  assert.ok(body, name);
  return body;
}).join("\n");
const escapeHtml = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const { tournamentStatsContent: render, tournamentFactionPicks: picks, tournamentKillTeamStats: results,
  tournamentTacOpStats: tacOps } = new Function("KTCustomKillTeams", "t", "escapeHtml", "metricCard", "seasonLabel", "signed",
  "canonicalKillTeamName", "isPreviousEdition", "countsForTeamStatistics", "adminLabel",
  `${functions}; return { ${names.join(", ")} };`)(
  require("../../public/custom-kill-teams"), i18n.t, escapeHtml, (label, value) => `<div>${label}: ${value}</div>`, String, String, String,
  require("../../public/game-data").isPreviousEdition, require("../../public/game-data").countsForTeamStatistics, ru=>ru);

test("KT21 tournaments keep their protocol without showing faction tables",()=>{
  assert.match(render({tournament:{startsAt:"2024-09-20T07:00:00Z"}}),/Прошлая редакция/);
});

const result = { winnerId: 1, scores: {
  1: { total: 16, faction: "Kommandos", tacOp: "Plant Banner", tac: 4, primary: "tac" },
  2: { total: 12, faction: "Death Korps", tacOp: "Retrieval", tac: 2, primary: "kill" }
} };
const game = (id, status) => ({ id, status,
  players: [{ id: 1, faction: "Kommandos" }, { id: 2, faction: "Death Korps" }],
  result: status === "completed" ? result : null,
  pendingResult: status === "pending_confirmation" ? { result } : null,
  teamMatch: { phase: "in_progress" }
});

test("individual completed results count while the team match continues; pending and reopened games do not", () => {
  i18n.setLocale("en");
  const data = { tournament: { participantMode: "team" },
    teamMatches: [{ phase: "in_progress" }],
    tournamentGames: [game(1, "completed"), game(2, "pending_confirmation"), game(3, "open")] };
  assert.match(render(data), /Completed games: 1/);
  assert.match(render(data), /Plant Banner/);
  assert.match(render(data), /1-0-0/);
  assert.equal(results([data.tournamentGames[0]]).find(row => row.name === "Kommandos").wins, 1);
  assert.equal(tacOps(data.tournamentGames).find(row => row.tacOp === "Plant Banner").games, 1);
  data.tournamentGames[1] = game(2, "completed");
  assert.match(render(data), /Completed games: 2/);
  assert.match(render(data), /2-0-0/);
  data.tournamentGames[0] = game(1, "open");
  assert.match(render(data), /Completed games: 1/);
});

test("team picks count current roster members once, including players with no completed games", () => {
  const data = { tournament: { participantMode: "team" }, rosters: [
    { status: "active", members: [{ factionSnapshot: "Kommandos" }, { factionSnapshot: "Death Korps" },
      { factionSnapshot: "Mandrakes", endedAt: "2026-09-01" }] },
    { status: "finished", members: [{ factionSnapshot: "Kommandos" }, { factionSnapshot: " " }] },
    { status: "withdrawn", members: [{ factionSnapshot: "Mandrakes" }] },
    { status: "registered", isReserve: true, members: [] }
  ], tournamentGames: [game(1, "completed"), game(2, "completed"), game(3, "completed")] };
  assert.deepEqual(picks(data), { hidden: false, rows: [
    { name: "Kommandos", picks: 2 }, { name: "Death Korps", picks: 1 }
  ] });
  const kommandos = results(data.tournamentGames, picks(data).rows).find(row => row.name === "Kommandos");
  assert.equal(kommandos.picks, 2);
  assert.equal(kommandos.matches, 3);
  data.tournamentGames = [];
  assert.equal(picks(data).rows[0].picks, 2);
  for (const [locale, title, pickLabel, empty, factionLabel] of [["en", "Kill Team stats", "Picks", "No completed tournament games yet", "Kill Team"],
    ["ru", "Статистика киллтимов", "Пики", "Пока нет завершённых турнирных игр", "Киллтим"]]) {
    i18n.setLocale(locale);
    const html = render(data);
    assert.ok(html.includes(title));
    assert.ok(html.includes(empty));
    assert.equal((html.match(/class="admin-subpanel tournament-stat-table"/g) || []).length, 1);
    assert.match(html, new RegExp(`<th>${factionLabel}</th>\\s*<th>${pickLabel}</th>`));
    assert.match(html, /href="\/tournament#\/stats\/team\/Kommandos"[^>]*>Kommandos<\/a><\/td>\s*<td>2<\/td>\s*<td>0-0-0<\/td>/);
    assert.doesNotMatch(html, /tournament-faction-picks/);
  }
});

test("solo picks exclude withdrawn and removed participants; tied counts sort by faction", () => {
  assert.deepEqual(picks({ tournament: { participantMode: "individual" }, participants: [
    { faction: "Kommandos", status: "active" }, { faction: "Death Korps", status: "finished" },
    { faction: "Mandrakes", status: "withdrawn" }, { faction: "Mandrakes", status: "removed" }
  ] }), { hidden: false, rows: [{ name: "Death Korps", picks: 1 }, { name: "Kommandos", picks: 1 }] });
});

test("every registered faction counts once per player even when extra slots are empty", () => {
  const participants = [
    { status: "active", faction: "Kommandos", factions: ["Kommandos", "Kasrkin", ""] },
    { status: "active", faction: "Kasrkin", factions: ["Kasrkin"] }
  ];
  const expected = { hidden: false, rows: [{ name: "Kasrkin", picks: 2 }, { name: "Kommandos", picks: 1 }] };
  assert.deepEqual(picks({ participants }), expected);
  assert.deepEqual(picks({ tournament: { participantMode: "team" }, rosters: [{ status: "active",
    members: participants.map(({ faction, factions }) => ({ factionSnapshot: faction, factions })) }] }), expected);
});

test("hidden factions never produce a misleading partial pick table", () => {
  const member = { faction: "Kommandos" };
  const hidden = { faction: "Secret faction", factionHidden: true };
  for (const data of [
    { participants: [member, hidden] },
    { tournament: { participantMode: "team" }, rosters: [{ members: [member, hidden]
      .map(p => ({ factionSnapshot: p.faction, factionHidden: p.factionHidden })) }] }
  ]) {
    assert.deepEqual(picks(data), { hidden: true, rows: [] });
    assert.doesNotMatch(render(data), /Secret faction|Kommandos/);
  }
});

test("empty tournaments still render the combined statistics table and faction labels are escaped", () => {
  i18n.setLocale("en");
  assert.match(render({}), /Participants have not picked any factions yet/);
  const html = render({ participants: [{ faction: "<img src=x>" }] });
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<img src=x>/);
});

test("a technical win is its own row in tournament statistics and leaves both kill teams untouched", () => {
  for (const [locale, label] of [["en", "Technical win"], ["ru", "Техническая победа"]]) {
    i18n.setLocale(locale);
    const technical = winnerId => ({ ...game(10 + winnerId, "completed"), result: { technical: true, winnerId, scores: {
      1: { total: winnerId === 1 ? 12 : 0, faction: "" }, 2: { total: winnerId === 2 ? 12 : 0, faction: "" } } } });
    const rows = results([game(1, "completed"), technical(1), technical(2)]);
    const row = name => rows.find(item => item.name === name);
    assert.equal(rows.length, 3);
    assert.deepEqual([row(label).matches, row(label).wins, row(label).losses, row(label).totalVp, row(label).vpDiff], [2, 2, 0, 24, 24]);
    assert.equal(row("Kommandos").matches, 1);
    assert.equal(row("Death Korps").matches, 1);
    assert.deepEqual(tacOps([technical(1)]), []);
    const html = render({ tournament: { participantMode: "team" }, tournamentGames: [game(1, "completed"), technical(1)] });
    assert.ok(html.includes(`<div>${i18n.t("tournaments.stats.killTeamsCount")}: 2</div>`));
  }
});
