const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
// The client is two files now: admin.js is fetched on demand and shares app.js
// global scope, so anything extracted by name may live in either.
const source = ["app.js", "admin.js"]
  .map((file) => fs.readFileSync(path.join(__dirname, "../../public", file), "utf8"))
  .join("\n");

function extract(name) {
  const match = source.match(new RegExp(`(?:async )?function ${name}\\([^]*?\\r?\\n\\}`));
  assert.ok(match, `Missing function ${name}`);
  return match[0];
}

function harness(state = {}) {
  const content = { innerHTML: "", querySelector: () => ({ addEventListener() {} }) };
  const helpers = ["escapeHtml", "pageTabs", "paginate", "remotePage", "paginationMarkup", "teamsTable", "renderTop", "adminTeamsPanel"];
  const factory = new Function("state", "document", "t", "plural", "avatarMarkup", "ratingSeasons", "isPreviousEdition", `
    ${fs.readFileSync(path.join(__dirname, "../../public/history/season-ui.js"), "utf8")}
    const LEADERBOARD_PAGE_SIZE = 20;
    const currentRatingSeason = () => ratingSeasons.find(s => s.id === "approved-ops-2026");
    const wirePageTabs = () => {}, wireVenueTabs = () => {}, wirePaginationControls = () => {}, wireTeamLinks = () => {}, wireLeaderboardProfiles = () => {}, wireLeaderboardSearch = () => {}, wireAdminUserControls = () => {};
    const venueTabs = () => '', usersTable = () => 'player rows', adminUsersPanel = () => 'user admin';
    ${require("../helpers/statistics-client-source")}
    ${helpers.map(extract).join("\n")}
    return { pageTabs, renderTop, teamsTable, adminTeamsPanel };
  `);
  const { ratingSeasons, isPreviousEdition } = require("../../public/game-data");
  return { ...factory(state, { querySelector: () => content, addEventListener() {} }, (key) => key, (key) => key, () => "logo", ratingSeasons, isPreviousEdition), content, state };
}

test("player leaderboard offers team rankings without administrative tabs", () => {
  for (const isAdmin of [false, true]) {
    const ui = harness({ me: { isAdmin }, leaderboardTab: "teams", leaderboardVenue: "combined", teamLeaderboard: [] });
    ui.renderTop();
    assert.match(ui.content.innerHTML, /data-page-tab-value="teams"/);
    assert.equal(ui.content.innerHTML.includes('data-page-tab-value="users"'), false);
    assert.match(ui.content.innerHTML, /teams.leaderboard.title/);
    assert.match(ui.content.innerHTML, /name="leaderboardSeason"/);
    assert.match(ui.content.innerHTML, /approved-ops-2025/);
    assert.equal(ui.content.innerHTML.match(/Approved Ops 2026/g).length, 1);
    assert.ok(ui.content.innerHTML.includes('<option value="" selected>\u0417\u0430 \u0432\u0441\u0451 \u0432\u0440\u0435\u043c\u044f</option>'));
    assert.ok(ui.content.innerHTML.includes('<option value="approved-ops-2026">Approved Ops 2026</option>'));
    assert.doesNotMatch(ui.content.innerHTML, /Текущий рейтинг/);
    assert.doesNotMatch(ui.content.innerHTML, /kt21|approved-ops-2023/);
    assert.equal(ui.state.leaderboardTab, "teams");
    assert.equal(Boolean(ui.pageTabs("games", [{ id: "sessions", label: "admin" }], "sessions")), isAdmin);
  }
  const restricted = harness({ me: { isAdmin: false }, leaderboardTab: "users", leaderboardVenue: "tts" });
  restricted.renderTop();
  assert.equal(restricted.state.leaderboardTab, "leaderboard");
  assert.doesNotMatch(restricted.content.innerHTML, /user admin/);
});

test("team ranking keeps global ranks across pages and escapes team names", () => {
  const teams = Array.from({ length: 23 }, (_, index) => ({ id: index + 1, slug: `team-${index}`, name: index === 20 ? '<img onerror="bad">' : `Team ${index}`, rating: 1100 - index, memberCount: 3 }));
  const ui = harness({ teamLeaderboardPage: 2 });
  const html = ui.teamsTable(teams);
  assert.match(html, /<td class="rank">21<\/td>/);
  assert.match(html, /<td class="rank">23<\/td>/);
  assert.doesNotMatch(html, /<img onerror/);
  assert.match(html, /&lt;img/);
  assert.match(html, /data-pagination-target="team-leaderboard"/);
  assert.match(html, /<strong>1080<\/strong>/);
  assert.match(html, /class="leaderboard-avatar">logo/);
});

test("team leaderboard venue and administration links round-trip through routing", () => {
  const parse = new Function("hashSegments", `const tournamentSlugFromLocation = () => '', sharedChallengeTokenFromHash = () => ''; ${extract("appRouteFromHash")}; return appRouteFromHash;`);
  const hash = new Function("state", `${extract("appHashForState")}; return appHashForState;`);
  for (const venue of ["combined", "tts", "irl"]) {
    const url = hash({ view: "top", leaderboardTab: "teams", leaderboardVenue: venue })();
    const route = parse(() => url.replace(/^#\//, "").split("/"))();
    assert.deepEqual(route, { view: "top", leaderboardTab: "teams", leaderboardVenue: venue });
  }
  const url = hash({ view: "teams", teamsTab: "admin", me: { isAdmin: true } })();
  assert.equal(url, "#/teams/admin");
  assert.deepEqual(parse(() => ["teams", "admin"])(), { view: "administration", adminHubTab: "people", adminPeopleTab: "teams", administrationContext: true });
});

test("a bookmarked current season opens the live leaderboard while older releases keep their own URLs", () => {
  const { ratingSeasons, isPreviousEdition, currentRatingSeason } = require("../../public/game-data");
  const parse = new Function("ratingSeasons", "isPreviousEdition", "currentRatingSeason",
    `const tournamentSlugFromLocation = () => '', sharedChallengeTokenFromHash = () => ''; ${extract("appRouteFromHash")}; return appRouteFromHash;`
  )(ratingSeasons, isPreviousEdition, () => currentRatingSeason("2026-12-20"));
  for (const route of [["leaderboard"], ["leaderboard", "teams", "irl"], ["leaderboard", "tts"]]) {
    if (route.includes("teams")) assert.equal(parse([...route, "season", "approved-ops-2026"]).leaderboardSeason, "approved-ops-2026");
    else assert.deepEqual(parse([...route, "season", "approved-ops-2026"]), parse(route));
    assert.equal(parse([...route, "season", "approved-ops-2025"]).leaderboardSeason, "approved-ops-2025");
  }
});

test("opening teams uses the shared navigation history", () => {
  const destinations = [];
  const navigate = new Function("pushAppLocation", "playerTeamPublicPath", "leavePublicTournamentRoute", "renderPlayerTeamRoute", `const state = {}; ${extract("navigateToPlayerTeam")}; return navigateToPlayerTeam;`)(
    (url) => destinations.push(url), (slug) => `/teams/${slug}`, () => {}, () => {}
  );
  navigate("amber");
  assert.deepEqual(destinations, ["/teams/amber"]);
});

test("logo removal sends null while an unchanged logo is omitted", async () => {
  const readLogo = new Function("resizeTournamentLogo", "t", `${extract("teamLogoFileError")}; ${extract("teamLogoFromForm")}; return teamLogoFromForm;`)(async () => "uploaded-logo", key => key);
  assert.equal(await readLogo({ elements: {} }), undefined);
  assert.equal(await readLogo({ elements: { removeLogo: { checked: true } } }), null);
  assert.equal(await readLogo({ elements: { logo: { files: [{ type: "image/png", size: 100 }] } } }), "uploaded-logo");
});


test("team display sorting never renumbers official ranks", () => {
  const ui = harness({ teamLeaderboardPage: 1, teamLeaderboardPagination: { total: 2, totalPages: 1, currentPage: 1, start: 0, end: 2 } });
  const html = ui.teamsTable([{ id: 2, slug: 'b', name: 'B', rank: 9, rating: 1200 }, { id: 1, slug: 'a', name: 'A', rank: 2, rating: 1300 }]);
  assert.match(html, /<td class="rank">9<\/td>/);
  assert.match(html, /<td class="rank">2<\/td>/);
  assert.match(html, /data-statistics-server-sort="team-leaderboard"/);
});
