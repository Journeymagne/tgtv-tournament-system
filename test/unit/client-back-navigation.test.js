const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
function sourceOf(name) {
  const result = source.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
  assert.ok(result, name);
  return result;
}

function navigationHarness(initial = "/tournaments/cup") {
  const entries = [{ url: initial, state: null }];
  let index = 0;
  let selectedRound = "2";
  const state = { tournamentInfoTab: "matches", gameFilters: { playerQuery: "Player" } };
  const window = { location: new URL(initial, "http://localhost:3000"), scrollY: 450 };
  const move = (position) => { index = position; window.location = new URL(entries[index].url, window.location); };
  window.history = {
    get state() { return structuredClone(entries[index].state); },
    replaceState(value, _title, url) {
      entries[index] = { state: structuredClone(value), url: url || entries[index].url };
      move(index);
    },
    pushState(value, _title, url) {
      entries.splice(index + 1);
      entries.push({ state: structuredClone(value), url });
      move(index + 1);
    },
    back() { assert.ok(index > 0, "must never leave the app on a direct link"); move(index - 1); },
    forward() { move(index + 1); }
  };
  let routed = 0;
  const pending = [];
  window.setTimeout = callback => pending.push(callback);
  const canonical = { href: new URL(initial, "https://ktcompanion.ru").href };
  const og = { content: canonical.href };
  const document = { querySelector(selector) {
    if (selector === 'link[rel="canonical"]') return canonical;
    if (selector === 'meta[property="og:url"]') return og;
    return selectedRound ? { dataset: { tournamentRoundTab: selectedRound } } : null;
  } };
  const names = ["syncPublicCanonical", "catalogPageUrl", "navigationUrl", "currentNavigationEntry", "navigationContextKeys", "rememberNavigationContext",
    "restoreNavigationContext", "pushAppLocation", "navigateBack", "gameBackFallback", "gameTeamMatchId"];
  const navigation = new Function("state", "window", "document", "handleHashNavigation", "tournamentPublicPath",
    `${names.map(sourceOf).join("\n")}; return { ${names.join(",")} };`
  )(state, window, document,
    () => { routed += 1; }, (slug) => `/tournaments/${slug}`);
  return { ...navigation, state, window, entries, canonical, og, routed: () => routed, round: (value) => { selectedRound = value; }, settleBack: () => pending.splice(0).forEach(callback => callback()) };
}

test("Back retraces tournament, roster, team match, game and result, preserving the original tournament context", () => {
  const nav = navigationHarness();
  nav.rememberNavigationContext();
  nav.state.tournamentInfoTab = "standings";
  nav.pushAppLocation("/tournament#/rosters/3");
  nav.pushAppLocation("/tournament#/team-matches/7");
  nav.round(null);
  nav.rememberNavigationContext();
  nav.pushAppLocation("/tournament#/games/game/42");
  nav.rememberNavigationContext();
  nav.pushAppLocation("/tournament#/games/game/42/result");
  for (const expected of ["/tournament#/games/game/42", "/tournament#/team-matches/7", "/tournament#/rosters/3", "/tournaments/cup"]) {
    nav.navigateBack("/tournament#/mygames");
    assert.equal(nav.navigationUrl(), expected);
  }
  nav.restoreNavigationContext(nav.currentNavigationEntry().context);
  assert.equal(nav.state.tournamentInfoTab, "matches");
  assert.equal(nav.currentNavigationEntry().context.tournamentRound, "2");
  assert.equal(nav.currentNavigationEntry().context.scrollY, 450);
  assert.equal(nav.entries.length, 5, "Back must not push new copies of earlier screens");
  nav.window.history.forward();
  assert.equal(nav.navigationUrl(), "/tournament#/rosters/3");
});

test("history context survives refresh and list filters are independent between screens", () => {
  const nav = navigationHarness("/tournament#/games/sessions");
  nav.rememberNavigationContext();
  nav.pushAppLocation("/tournament#/games/game/42");
  nav.state.gameFilters.playerQuery = "Changed";
  nav.rememberNavigationContext();
  nav.navigateBack();
  nav.restoreNavigationContext(structuredClone(nav.window.history.state).tgtvNavigation.context);
  assert.equal(nav.navigationUrl(), "/tournament#/games/sessions");
  assert.equal(nav.state.gameFilters.playerQuery, "Player");
});

test("direct game links fall back to the team match, then tournament, without a Back loop", () => {
  const nav = navigationHarness("/tournament#/games/game/42");
  const game = { teamMatch: { id: 7 }, tournament: { slug: "cup" } };
  nav.navigateBack(nav.gameBackFallback(game));
  assert.equal(nav.navigationUrl(), "/tournament#/team-matches/7");
  nav.navigateBack("/tournaments/cup");
  assert.equal(nav.navigationUrl(), "/tournaments/cup");
  assert.equal(nav.entries.length, 1);
  assert.equal(nav.routed(), 2);
  assert.equal(nav.gameBackFallback({ tournament: { slug: "cup" } }), "/tournaments/cup");
  assert.equal(nav.gameBackFallback({}), "/tournament#/games");
  assert.equal(nav.gameBackFallback({ sourceType: "team_match_game", sourceId: 7 }), "/tournament#/team-matches/7");
});

test("reopening the same page does not add a duplicate Back destination", () => {
  const nav = navigationHarness();
  nav.pushAppLocation("/tournaments/cup");
  assert.equal(nav.entries.length, 1);
  nav.pushAppLocation("https://other.example/");
  assert.equal(nav.entries.length, 1);
});

test("returning to My Games leaves the result form before a slow or failed refresh", async () => {
  for (const fail of [false, true]) {
    const state = { view: "gameDetail", selectedGameId: 42, gameDetailMode: "result", games: [{ id: 42 }] };
    const rendered = [];
    let resolveRefresh, rejectRefresh;
    const refresh = new Promise((resolve, reject) => { resolveRefresh = resolve; rejectRefresh = reject; });
    const applyRoute = new Function("state", "renderShell", "refresh",
      `let accountJustLoaded = false; ${sourceOf("applyAppRoute")}; return applyAppRoute;`
    )(state, () => rendered.push({ view: state.view, mode: state.gameDetailMode, games: state.games }), () => refresh);
    const navigation = applyRoute({ view: "play" });
    assert.deepEqual(rendered, [{ view: "play", mode: "", games: [{ id: 42 }] }]);
    if (fail) {
      rejectRefresh(new Error("Account refresh unavailable"));
      await assert.rejects(navigation, /Account refresh unavailable/);
    } else {
      resolveRefresh();
      await navigation;
    }
    assert.equal(state.view, "play");
    assert.equal(state.gameDetailMode, "");
  }
});

test("result Back returns to My Games even when browser history stays on the result URL", () => {
  const nav = navigationHarness("/tournament#/mygames");
  nav.rememberNavigationContext();
  nav.pushAppLocation("/tournament#/games/game/42/result");
  nav.window.history.back = () => {};
  nav.navigateBack("/tournament#/games/game/42");
  nav.settleBack();
  assert.equal(nav.navigationUrl(), "/tournament#/mygames");
  assert.equal(nav.currentNavigationEntry().previous, null);
  assert.equal(nav.routed(), 1);
});

test("Back recovery preserves successful browser navigation and avoids self-referencing entries", () => {
  const nav = navigationHarness("/tournament#/mygames");
  nav.rememberNavigationContext();
  nav.pushAppLocation("/tournament#/games/game/42/result");
  nav.navigateBack("/tournament#/games/game/42");
  nav.settleBack();
  assert.equal(nav.navigationUrl(), "/tournament#/mygames");
  assert.equal(nav.entries.length, 2);
  assert.equal(nav.routed(), 0);
  nav.window.history.replaceState({ tgtvNavigation: { url: nav.navigationUrl(), previous: nav.navigationUrl() } }, "");
  nav.navigateBack("/tournament#/games");
  assert.equal(nav.navigationUrl(), "/tournament#/games");
  assert.equal(nav.routed(), 1);
});

test("result and review URLs restore their screen on reload or Forward", () => {
  for (const mode of ["", "result", "edit", "review"]) {
    const segments = ["games", "game", "42", mode];
    const parse = new Function("tournamentSlugFromLocation", "sharedChallengeTokenFromHash", "hashSegments",
      `${sourceOf("appRouteFromHash")}; return appRouteFromHash;`)(() => "", () => "", () => segments);
    const route = parse();
    assert.deepEqual(route, { view: "gameDetail", selectedGameId: 42, gameDetailMode: mode, ...(mode === "edit" ? { administrationContext: true } : {}) });
    const hash = new Function("state", "tournamentMatchIdFromGameId",
      `${sourceOf("appHashForState")}; return appHashForState;`)(route, () => 0);
    assert.equal(hash(), `#/${mode === "edit" ? "administration/" : ""}games/game/42${mode ? `/${mode}` : ""}`);
  }
});

test("a live pairing opens the fresh review and falls back to details after a score or participant change", async () => {
  const game = { id: 12, sourceType: "tournament_match", status: "pending_confirmation",
    tournament: { status: "in_progress" }, tournamentMatch: { status: "pending_confirmation" },
    players: [{ userId: 7 }, { userId: 8 }], pendingResult: { submittedBy: 8, result: {} } };
  for (const [fresh, expected] of [[game, "review"], [{ ...game, status: "completed" }, ""],
    [{ ...game, players: [{ userId: 6 }, { userId: 8 }] }, ""], [null, ""]]) {
    const state = { me: { id: 7 } };
    const applyRoute = new Function("state", "normalizedGameDetailId", "getKnownGame", "loadGame", "KTMatchRules",
      `let accountJustLoaded = false; ${sourceOf("applyAppRoute")}; return applyAppRoute;`)(
      state, Number, () => ({ ...game, status: "open" }), async () => fresh, require("../../public/match-rules"));
    await applyRoute({ view: "gameDetail", selectedGameId: game.id, gameDetailMode: "review" });
    assert.equal(state.gameDetailMode, expected);
  }
});

test("public navigation keeps the server origin, catalog page and no tracking or tab parameters", () => {
  const nav = navigationHarness("/tournament");
  for (const [path, canonical] of [
    ["/tournaments?page=2&utm_source=test", "/tournaments?page=2"],
    ["/tournaments?page=1", "/tournaments"],
    ["/leagues/cup?track=org", "/leagues/cup"],
    ["/history/?view=events&q=cup", "/history/"],
    ["/history/?event=tg-cup&focus=p-1", "/history/?event=tg-cup"],
    ["/teams/club#members", "/teams/club"],
    ["/tournament#/leaderboard", "/tournament"]
  ]) {
    nav.pushAppLocation(path);
    assert.equal(nav.canonical.href, "https://ktcompanion.ru" + canonical);
    assert.equal(nav.og.content, nav.canonical.href);
  }
  nav.window.history.back();
  nav.syncPublicCanonical();
  assert.equal(nav.canonical.href, "https://ktcompanion.ru/teams/club");
  assert.equal(nav.og.content, nav.canonical.href);
});

test("the first route after boot reuses the account boot has just loaded", async () => {
  const state = { view: "top", games: [] };
  let refreshes = 0;
  const make = (fresh) => new Function("state", "renderShell", "refresh",
    `let accountJustLoaded = ${fresh}; ${sourceOf("applyAppRoute")}; return applyAppRoute;`
  )(state, () => {}, async () => { refreshes += 1; });
  const afterBoot = make(true);
  await afterBoot({ view: "play" });
  assert.equal(refreshes, 0, "boot already asked for the account");
  await afterBoot({ view: "play" });
  assert.equal(refreshes, 1, "only the first route is covered");
  await make(false)({ view: "play" });
  assert.equal(refreshes, 2);
});

test("the own profile shows the Elo change the server counted, not a sum of its own", () => {
  const state = { me: { id: 7 }, challenges: [], myStats: { matches: 1, eloDelta: 9 },
    games: [{ status: "completed", result: { winnerId: 7 }, elo: { 7: { delta: 16 }, combined: { 7: { delta: 12 } } } }] };
  const stats = new Function("state", `${sourceOf("getProfileStats")}; return getProfileStats;`)(state);
  assert.equal(stats().eloDelta, 9);
  assert.equal(stats().wins, 1);
  state.myStats = null;
  assert.equal(stats().eloDelta, 0);
});
