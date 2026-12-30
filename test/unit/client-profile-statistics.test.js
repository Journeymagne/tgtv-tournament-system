const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
const seasonUi = require("../../public/history/season-ui");
const extract = name => source.match(new RegExp(`function ${name}\\([^]*?\\r?\\n\\}`))[0];

function client(locale = "en") {
  const messages = require(`../../public/i18n/${locale}.js`);
  const t = (key, params = {}) => {
    assert.ok(key in messages, `missing translation: ${key}`);
    return messages[key].replace(/\{(\w+)\}/g, (_, name) => params[name]);
  };
  const state = {};
  const names = ["recentGamesMarkup", "profileStatisticsMarkup", "profileStatisticsElo", "profileStatisticsTable", "statDecimal", "metricCard"];
  const render = new Function("state", "t", "plural", "i18n", "KTSeasonHistory", "KTEntityLinks", "escapeHtml",
    `${require("../helpers/statistics-client-source")}\n${names.map(extract).join("\n")}; return profileStatisticsMarkup;`)(
    state, t, (key, count) => { assert.ok(key in messages, key); return `${count} ${key}`; }, { getLocale: () => locale }, seasonUi,
    require("../../public/entity-links"), value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;"));
  return { state, render };
}
const row = (name, games, wins, extra = {}) => ({ name, games, wins, draws: 0, losses: games - wins, winRate: Math.round(wins / games * 100), avgPoints: 12.5, ...extra });
const data = (extra = {}) => ({ games: 12, wins: 7, draws: 1, losses: 4, score: { games: 10, own: 13.9, opponent: 11 }, bestStreak: 4,
  recentGames: ["wins", "wins", "draws", "wins", "losses"].map((outcome, i) =>
    ({ outcome, playedAt: `2026-12-${24 - i}T21:00:00Z` })), opponents: 6, teams: [row("Kasrkin", 8, 6), row("<b>Custom</b>", 4, 1)], matchups: [],
  operations: { games: 9, own: { crit: 4, tac: 3.5, kill: 4, primary: 2 }, opponent: { crit: 3, tac: 3, kill: 3.2, primary: 1.5 } },
  tacOps: [row("Plant Banner", 3, 2)], killzones: [row("Volkus", 6, 4)], rivals: [row("Beta", 3, 1, { userId: 9 })], ...extra });
const history = { data: { seasons: [{ id: "s1", name: "Season one" }, { id: "s2", name: "Season two" }], games: [
  { at: "2025-10-01T00:00:00Z", seasonId: "s1", venueMode: "tts", before: 1000, after: 1016, combinedBefore: 1000, combinedAfter: 1016 },
  { at: "2026-12-10T00:00:00Z", seasonId: "s2", venueMode: "irl", before: 1000, after: 990, combinedBefore: 1000, combinedAfter: 991 }] } };
const view = (extra = {}) => ({ userId: 7, venue: "combined", season: "", expanded: [], ...extra });

test("both languages render every block with escaped names and a link to a rival", () => {
  for (const locale of ["ru", "en"]) {
    const html = client(locale).render(data(), history, view());
    assert.match(html, locale === "ru" ? /13,9 : 11/ : /13\.9 : 11/);
    assert.match(html, /&lt;b&gt;Custom/);
    assert.match(html, /href="\/tournament#\/stats\/team\/Kasrkin" data-app-link[^>]* data-app-route/);
    assert.match(html, /href="\/tournament#\/players\/9" data-app-link[^>]* data-app-route/, "the application router opens the rival");
    assert.doesNotMatch(html, /undefined|NaN|<b>Custom/);
  }
});

test("opponent teams link by publication and other statistics stay plain", () => {
  const value = "studio:542b959e-e85b-4033-945f-8c4f8c3b9431:Kasrkin";
  const html = client().render(data({ matchups: [row("Kasrkin", 3, 2, { value })] }), history, view());
  assert.ok(html.includes('href="/tournament#/stats/team/' + encodeURIComponent(value) + '"'));
  assert.doesNotMatch(html, /stats\/team\/(?:Volkus|Plant|%3C)/);
});

test("the profile shows the latest results first, with localized Yerevan dates and a readable outcome", () => {
  for (const locale of ["ru", "en"]) {
    const html = client(locale).render(data(), history, view());
    assert.deepEqual([...html.matchAll(/data-outcome="(\w+)"/g)].map(match => match[1]), ["wins", "wins", "draws", "wins", "losses"]);
    assert.match(html, locale === "ru" ? /25\.12[\s\S]+21\.12/ : /Dec 25[\s\S]+Dec 21/);
    assert.match(html, locale === "ru" ? /Ничья/ : /Draw/);
    assert.doesNotMatch(html, /latest on the right|самая новая справа/);
  }
});

test("only a mixed history needs a separate explanation of the public record", () => {
  const { render } = client();
  assert.match(render(data({ formGames: 14 }), history, view()), /full history \(14 games.count\)/);
  assert.doesNotMatch(render(data({ formGames: 12 }), history, view()), /full history/);
});

test("a log-only player can have a short streak and an undated result", () => {
  const html = client().render(data({ games: 0, bestStreak: 1, recentGames: [{ outcome: "wins", playedAt: null }] }), history, view());
  assert.match(html, /Last 5 games/);
  assert.equal(html.match(/data-outcome=/g).length, 1);
  assert.doesNotMatch(html, /Invalid Date|Jan 1|No completed games/);
});

test("a win rate over fewer than five games is not highlighted", () => {
  const html = client().render(data(), history, view());
  assert.match(html, /rating-pill stat-rate">75%/);
  assert.match(html, /<span class="muted">25%/);
});

test("the graph follows the filters and names its season; without a season it shows the latest one played", () => {
  const { render } = client();
  assert.match(render(data(), history, view()), /Season two[^]*1000 → 991/);
  const filtered = render(data(), history, view({ season: "s1", venue: "tts" }));
  assert.match(filtered, /Season one[^]*1000 → 1016/);
  assert.doesNotMatch(filtered, /graphSeason/);
});

test("long tables offer the remaining rows and remember that they are open", () => {
  const teams = Array.from({ length: 7 }, (_, index) => row("Team " + index, 7 - index, 1));
  const { render } = client();
  assert.match(render(data({ teams }), history, view()), /data-profile-statistics-more="teams" aria-expanded="false">Show all · 7/);
  const open = render(data({ teams }), history, view({ expanded: ["teams"] }));
  assert.match(open, /data-statistics-table="profile:7:teams"[^>]* data-expanded/);
  assert.match(render(data({ teams: teams.slice(0, 4) }), history, view()), /is-cards-only" data-profile-statistics-more="teams"/);
});

test("the most played rows come first until the viewer picks another column", () => {
  const { state, render } = client();
  const order = () => [...render(data(), history, view()).matchAll(/<td><strong>(?:<a [^>]+>)?(Kasrkin|&lt;b&gt;)/g)].map(match => match[1]);
  assert.deepEqual(order(), ["Kasrkin", "&lt;b&gt;"]);
  state.statisticsSorts["profile:7:teams"] = { key: "winRate", dir: "asc" };
  assert.deepEqual(order(), ["&lt;b&gt;", "Kasrkin"]);
});

test("missing data is said in words, and a failed graph leaves the other blocks", () => {
  const { render } = client();
  assert.match(render(data({ games: 0, recentGames: [] }), history, view()), /No completed games/);
  const html = render(data({ operations: { games: 0 }, score: { games: 0, own: null, opponent: null } }), { data: null, error: "Offline" }, view());
  for (const text of ["No games with a points breakdown", "Offline", "Not enough data", "Kasrkin"]) assert.ok(html.includes(text), text);
});
