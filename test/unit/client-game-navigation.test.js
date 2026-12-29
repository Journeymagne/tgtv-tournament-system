const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const appSource = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
// Administration entry points were split into their own on-demand file.
const adminSource = fs.readFileSync(path.join(__dirname, "../../public/admin.js"), "utf8");
const openGameDetailSource = appSource.match(
  /async function openGameDetail\(gameId\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nfunction renderGames)/
)?.[0];
const sourceOf = name => appSource.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))[0];
const loadGameSource = ["tournamentMatchSourceId", "cacheGame", "loadGame"].map(sourceOf).join("\n");
const getKnownPublicTournamentSource = appSource.match(
  /function getKnownPublicTournament\(slug\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nasync function loadPublicTournament)/
)?.[0];
const loadPublicTournamentSource = appSource.match(
  /async function loadPublicTournament\(slug, options = \{\}\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nasync function renderPublicTournamentRoute)/
)?.[0];
const renderPublicTournamentRouteSource = appSource.match(
  /async function renderPublicTournamentRoute\(slug, options = \{\}\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nfunction publicTournamentContainer)/
)?.[0];
const navigateToPlayerTeamSource = appSource.match(
  /function navigateToPlayerTeam\(slug\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nfunction clearPlayerTeamRoute)/
)?.[0];
const loadTournamentAdminSource = adminSource.match(
  /async function loadTournamentAdmin\(\) \{[\s\S]*?\r?\n\}/
)?.[0];
const appRouteFromHashSource = appSource.match(
  /function appRouteFromHash\([^)]*\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nasync function applyAppRouteFromHash)/
)?.[0];
const appHashForStateSource = appSource.match(
  /function appHashForState\(\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nfunction syncAppHash)/
)?.[0];
const loadPlayerProfileSource = appSource.match(
  /async function loadPlayerProfile\(userId\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nasync function openPlayerProfile)/
)?.[0];
const loadChallengeProgressSource = appSource.match(
  /async function loadChallengeProgress\(userId = null\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nfunction selectedChallengeProgress)/
)?.[0];

function openGameDetailHarness({ knownGame }) {
  assert.ok(openGameDetailSource, "could not find openGameDetail in public/app.js");
  const state = {};
  const loadedIds = [];
  let hashSyncCount = 0;
  let renderCount = 0;
  const factory = new Function(
    "state",
    "normalizedGameDetailId",
    "getKnownGame",
    "loadGame",
    "syncAppHash",
    "renderShell",
    `${openGameDetailSource}; return openGameDetail;`
  );
  const openGameDetail = factory(
    state,
    (id) => Number(id),
    () => knownGame,
    async (id) => {
      loadedIds.push(id);
      return knownGame || { id };
    },
    () => { hashSyncCount += 1; },
    () => { renderCount += 1; }
  );
  return {
    openGameDetail,
    state,
    counts: () => ({ loadedIds, hashSyncCount, renderCount })
  };
}

test("My Games lists reviews, new scores and waiting games once in feed order within each group", () => {
  const functions = ["activeGameCards", "gameCardAction", "gameCardPlayerId", "teamGameResultPermissions"]
    .map(name => appSource.match(new RegExp(`function ${name}\\([^]*?\\r?\\n\\}`))[0]).join("\n");
  const cards = new Function("state", "KTMatchRules", "canManageGameUi", "gameCard",
    `${functions}; return activeGameCards;`)({ me: { id: 11 } }, require("../../public/match-rules"),
    () => false, (game, options) => [game.id, options.action]);
  const open = { status: "open", sourceType: "tournament_match", players: [{ id: 71, userId: 11 }, { id: 22, userId: 22 }] };
  const teamMatch = { rosterA: { id: 1, captainUserId: 33 }, rosterB: { id: 2, captainUserId: 44 } };
  const pending = { ...open, status: "pending_confirmation", pendingResult: { submittedBy: 22, result: {} } };
  const games = [
    { ...pending, id: 9, pendingResult: { submittedBy: 11, result: {} } },
    { ...open, id: 3 },
    { ...pending, id: 6, sourceType: "team_match_game", teamMatch, pendingResult: { submittedBy: 44, result: {} } },
    { ...pending, id: 5, sourceType: "challenge", players: [{ id: 11 }, { id: 22 }] },
    { ...open, id: 7 },
    { ...pending, id: 8, sourceType: "team_match_game", teamMatch },
    { ...pending, id: 1, pendingResult: null },
    { ...open, id: 4, status: "completed" }, { ...open, id: 2, status: "cancelled" }
  ];
  assert.deepEqual(cards(games), [[5, "review"], [8, "review"], [3, "enter"], [7, "enter"],
    [9, "edit"], [6, ""], [1, ""]]);
  assert.deepEqual(cards([games[1]]), [[3, "enter"]]);
  assert.deepEqual(cards([]), []);
});

test("a live score on My Games takes precedence over previously opened details", async () => {
  const previous = { id: 42, status: "open" };
  const updated = { ...previous, status: "pending_confirmation", pendingResult: { submittedBy: 22, result: {} } };
  const state = { view: "play", games: [updated], allGames: [previous] };
  const lookup = appSource.match(/function getKnownGame\(gameId\) \{[\s\S]*?\r?\n\}/)[0];
  const { getKnownGame, openGameDetail } = new Function("state", "normalizedGameDetailId", "tournamentMatchIdFromGameId",
    "syncAppHash", "renderShell", `${lookup}; ${openGameDetailSource}; return { getKnownGame, openGameDetail };`)(
    state, Number, () => 0, () => {}, () => {});
  assert.equal(getKnownGame(42), updated);
  await openGameDetail(42);
  assert.equal(state.view, "gameDetail");
  assert.equal(getKnownGame(42), updated);
  assert.deepEqual(state.allGames, [updated]);
});

test("two quick returns to My Games each render once despite paired history events", () => {
  const source = appSource.match(/let locationHandled = [\s\S]*?\r?\n\}/)[0];
  let calls = 0;
  const handle = new Function("window", "Date", "handleHashNavigation", `${source}; return handleLocationEvent;`)(
    { location: { href: "/tournament#/mygames" } }, { now: () => 1000 }, () => { calls += 1; });
  for (let i = 1; i <= 2; i += 1) {
    handle({ type: "popstate" });
    handle({ type: "hashchange" });
    assert.equal(calls, i);
  }
});

test("opening a game already loaded by Games does not reload the full archive", async () => {
  const harness = openGameDetailHarness({ knownGame: { id: 42 } });

  await harness.openGameDetail(42);

  assert.deepEqual(harness.counts(), { loadedIds: [], hashSyncCount: 1, renderCount: 1 });
  assert.equal(harness.state.selectedGameId, 42);
  assert.equal(harness.state.view, "gameDetail");
});

test("opening an uncached game loads only that game by id", async () => {
  const harness = openGameDetailHarness({ knownGame: null });

  await harness.openGameDetail(42);

  assert.deepEqual(harness.counts(), { loadedIds: [42], hashSyncCount: 1, renderCount: 1 });
});

test("players opening a challenge from public history fetch any outstanding private request", async () => {
  const harness = openGameDetailHarness({ knownGame: { id: 42, sourceType: "challenge", playerIds: [12, 14], status: "completed" } });
  harness.state.me = { id: 14 };
  await harness.openGameDetail(42);
  assert.deepEqual(harness.counts().loadedIds, [42]);
});

test("single-game loader requests the canonical game endpoint and caches its response", async () => {
  assert.ok(loadGameSource, "could not find loadGame in public/app.js");
  const state = { allGames: [], gamesError: "old error" };
  const requestedPaths = [];
  const factory = new Function(
    "state",
    "normalizedGameDetailId",
    "tournamentMatchIdFromGameId",
    "api",
    `${loadGameSource}; return loadGame;`
  );
  const loadGame = factory(
    state,
    (id) => Number(id),
    () => 0,
    async (requestPath) => {
      requestedPaths.push(requestPath);
      return { game: { id: 42, status: "completed" } };
    }
  );

  const game = await loadGame(42);

  assert.deepEqual(requestedPaths, ["/api/games/42"]);
  assert.equal(game.id, 42);
  assert.deepEqual(state.allGames, [game]);
  assert.equal(state.gamesError, "");
});

test("legacy tournament-match links resolve one canonical game instead of loading the archive", async () => {
  assert.ok(loadGameSource, "could not find loadGame in public/app.js");
  const state = { allGames: [], gamesError: "" };
  const requestedPaths = [];
  const factory = new Function(
    "state",
    "normalizedGameDetailId",
    "tournamentMatchIdFromGameId",
    "api",
    `${loadGameSource}; return loadGame;`
  );
  const loadGame = factory(
    state,
    () => "tournament-match-9",
    () => 9,
    async (requestPath) => {
      requestedPaths.push(requestPath);
      return { game: { id: 42, tournamentMatch: { id: 9 } } };
    }
  );

  const game = await loadGame("tournament-match-9");

  assert.deepEqual(requestedPaths, ["/api/games/tournament-match/9"]);
  assert.equal(game.id, 42);
  assert.equal(state.allGames[0], game);
});

test("a tournament notification reads the just-loaded result even when My Games still has the old score", async () => {
  const game = { id: 42, sourceType: "tournament_match", sourceId: 9, status: "completed", resultRevision: "r2" };
  const other = { id: 43, sourceType: "tournament_match", sourceId: 10 };
  const state = { games: [{ ...game, status: "open", resultRevision: "r1" }, other], allGames: [] };
  const sources = ["getKnownGame", "getKnownTournamentGame", "tournamentMatchIdFromGameId",
    "normalizedGameDetailId"].map(sourceOf);
  const { loadGame, getKnownGame } = new Function("state", "api",
    `${sources.join("\n")}; ${loadGameSource}; return { loadGame, getKnownGame };`
  )(state, async () => ({ game }));
  const target = "tournament-match-9";
  assert.equal(getKnownGame(target).resultRevision, "r1");
  assert.equal(await loadGame(target), game);
  assert.equal(getKnownGame(target), game);
  assert.equal(getKnownGame(42), game);
  assert.deepEqual(state.games, [game, other]);
});

test("a late game response cannot overwrite a newer result or repopulate another account's cache", async () => {
  const old = { id: 42, status: "open" };
  const current = { ...old, status: "completed" };
  const state = { me: { id: 1 }, games: [old], allGames: [] };
  const pending = [];
  const loadGame = new Function("state", "normalizedGameDetailId", "tournamentMatchIdFromGameId", "api",
    `${loadGameSource}; return loadGame;`
  )(state, Number, () => 0, () => new Promise(resolve => pending.push(resolve)));
  const first = loadGame(42);
  const second = loadGame(42);
  pending[1]({ game: current });
  await second;
  pending[0]({ game: old });
  await first;
  assert.deepEqual(state.allGames, [current]);
  assert.deepEqual(state.games, [current]);

  const previousAccount = loadGame(42);
  Object.assign(state, { me: { id: 2 }, games: [], allGames: [] });
  pending[2]({ game: old });
  assert.equal(await previousAccount, undefined);
  assert.deepEqual(state.allGames, []);
});

test("a superseded pairing notification cannot redirect a newer opening to history", async () => {
  const state = { me: { id: 1 }, games: [], allGames: [] };
  const item = { type: "tournament_pairing", sourceId: 9 };
  const game = { id: 42, sourceType: "tournament_match", sourceId: 9, status: "open" };
  const pending = [];
  const errors = [];
  const noop = () => {};
  const sources = ["getKnownTournamentGame", "tournamentMatchIdFromGameId", "normalizedGameDetailId", "openNotificationItem"];
  const open = new Function("state", "api", "renderNotificationControl", "syncAppHash", "renderShell",
    "loadGamesSection", "setMessage", "t", `${sources.map(sourceOf).join("\n")}; ${loadGameSource}; return openNotificationItem;`
  )(state, () => new Promise((resolve, reject) => pending.push({ resolve, reject })), noop, noop, noop, noop,
    message => errors.push(message), key => key);
  const first = open(item);
  const second = open(item);
  const latest = open(item);
  pending[2].resolve({ game });
  await latest;
  pending[1].reject(Error("late error"));
  pending[0].resolve({ game });
  await Promise.all([first, second]);
  assert.equal(state.view, "gameDetail");
  assert.equal(state.selectedGameId, "tournament-match-9");
  assert.deepEqual(errors, []);

  const unavailable = open(item);
  pending[3].reject(Error("unavailable"));
  await unavailable;
  assert.equal(state.gamesTab, "history");
  assert.deepEqual(errors, ["notifications.unavailable"]);
});

test("public tournament loader reuses a complete cached aggregate and otherwise requests only its slug", async () => {
  assert.ok(getKnownPublicTournamentSource, "could not find getKnownPublicTournament in public/app.js");
  assert.ok(loadPublicTournamentSource, "could not find loadPublicTournament in public/app.js");
  const cached = { tournament: { slug: "summer-cup" }, rounds: [] };
  const state = { publicTournamentDetail: cached };
  const requestedPaths = [];
  const factory = new Function(
    "state",
    "api",
    `${getKnownPublicTournamentSource}; ${loadPublicTournamentSource}; return loadPublicTournament;`
  );
  const loadPublicTournament = factory(state, async (requestPath) => {
    requestedPaths.push(requestPath);
    return { tournament: { slug: "winter cup" }, rounds: [] };
  });

  assert.equal(await loadPublicTournament("summer-cup"), cached);
  const loaded = await loadPublicTournament("winter cup");

  assert.deepEqual(requestedPaths, ["/api/tournaments/winter%20cup"]);
  assert.equal(loaded.tournament.slug, "winter cup");
  assert.equal(state.publicTournamentDetail, cached, "only the current route renderer commits a loaded response");
});

test("team tournament polling cannot redraw a tournament after its route is left", async () => {
  const { liveHarness } = require("../helpers/live-refresh");
  const h = liveHarness();
  const current = h.current;
  h.controller.schedule();
  h.controller.schedule();
  assert.equal(h.timers.size, 1);
  assert.equal([...h.timers.values()][0].delay, 5000);
  h.current = null;
  await h.tick();
  assert.deepEqual(h.renders, []);
  assert.deepEqual(h.requests, []);
  h.current = current;
  h.controller.schedule();
  await h.tick();
  assert.deepEqual(h.renders, [2]);
});

test("pairing refresh preserves a draft only for the same match, action and step", () => {
  const source = appSource.match(/function preserveTeamPairingDrafts\(\) \{[\s\S]*?\r?\n\}(?=\r?\n\r?\nfunction isCurrentTeamPairingRoute)/)?.[0];
  assert.ok(source);
  const makeForm = (step, value, options = ["Orb", "Data"]) => {
    const select = { name: "mission", value, options: options.map((value) => ({ value })) };
    return { dataset: { teamMatchId: "7", teamPairingForm: "environment", step },
      querySelectorAll: () => [select], elements: { namedItem: () => select }, select };
  };
  let forms = [makeForm("3", "Data")];
  const preserve = new Function("document", "syncUserSelect", `${source}; return preserveTeamPairingDrafts;`)({ querySelectorAll: (selector) => selector.includes("[data-team-pairing-form]") ? forms : [] }, () => {});
  const restore = preserve();
  forms = [makeForm("3", "Orb")];
  restore();
  assert.equal(forms[0].select.value, "Data");
  forms = [makeForm("4", "Orb")];
  restore();
  assert.equal(forms[0].select.value, "Orb");
  forms = [makeForm("3", "Orb", ["Orb"])];
  restore();
  assert.equal(forms[0].select.value, "Orb");
});

test("table labels never come from another cached tournament", () => {
  const source = appSource.match(/function teamTournamentTables\(tournamentId\) \{[\s\S]*?\r?\n\}/)?.[0];
  assert.ok(source);
  const tables = new Function("state", `${source}; return teamTournamentTables;`)({
    teamPairingDetail: { tournament: { id: 1 }, tables: [{ id: 11, killzone: "Volkus" }] },
    publicTournamentDetail: { tournament: { id: 2 }, tables: [{ id: 22, killzone: "Gallowdark" }] }
  });
  assert.deepEqual(tables(2), [{ id: 22, killzone: "Gallowdark" }]);
  assert.deepEqual(tables(3), []);
});

test("an in-flight tournament refresh is ignored after navigation", async () => {
  assert.ok(renderPublicTournamentRouteSource, "could not find renderPublicTournamentRoute in public/app.js");
  let currentRoute = true;
  let resolveLoad;
  const rendered = [];
  const container = { innerHTML: "" };
  const factory = new Function(
    "state",
    "isCurrentPublicTournamentRoute",
    "getKnownPublicTournament",
    "publicTournamentContainer",
    "t",
    "loadPublicTournament",
    "renderPublicTournament",
    "wirePublicTournamentNav",
    "escapeHtml",
    `let publicTournamentRequestId = 0; ${renderPublicTournamentRouteSource}; return renderPublicTournamentRoute;`
  );
  const renderPublicTournamentRoute = factory(
    { publicTournamentDetail: null, me: { id: 1 } },
    () => currentRoute,
    () => null,
    () => container,
    (key) => key,
    () => new Promise((resolve) => { resolveLoad = resolve; }),
    (data) => { rendered.push(data); },
    () => {},
    String
  );

  const refresh = renderPublicTournamentRoute("summer-cup", { force: true });
  currentRoute = false;
  resolveLoad({ tournament: { slug: "summer-cup" } });
  await refresh;

  assert.deepEqual(rendered, []);
});

test("only a missing public tournament shows the not-found screen", async () => {
  const container = {};
  for (const [error, expected] of [
    [{ status: 404, requestPath: "/api/tournaments/cup" }, "tournaments.notFound.title"],
    [{ status: 404, requestPath: "/api/admin/tournaments/1" }, "tournaments.loadError"],
    [{ status: 503, requestPath: "/api/tournaments/cup" }, "tournaments.loadError"],
    [new TypeError("render failed"), "tournaments.loadError"]
  ]) {
    const cached = error instanceof TypeError ? { tournament: {} } : null;
    const fail = () => { throw error; };
    const render = new Function("state", "isCurrentPublicTournamentRoute", "getKnownPublicTournament",
      "publicTournamentContainer", "loadPublicTournament", "renderPublicTournament", "window", "console",
      "t", "wirePublicTournamentNav",
      `let publicTournamentRequestId = 0; ${renderPublicTournamentRouteSource}; return renderPublicTournamentRoute;`
    )({}, () => true, () => cached, () => container, fail, fail, { location: {} }, { error() {} }, key => key, () => {});
    await render("cup");
    assert.ok(container.innerHTML.includes(`<h2>${expected}</h2>`));
    assert.ok(!container.innerHTML.includes("render failed"));
  }
});

test("opening a team explicitly leaves the tournament polling route", () => {
  assert.ok(navigateToPlayerTeamSource, "could not find navigateToPlayerTeam in public/app.js");
  const calls = [];
  const factory = new Function(
    "state",
    "appHashForState",
    "window",
    "playerTeamPublicPath",
    "leavePublicTournamentRoute",
    "renderPlayerTeamRoute",
    "pushAppLocation",
    `${navigateToPlayerTeamSource}; return navigateToPlayerTeam;`
  );
  const navigateToPlayerTeam = factory(
    { view: "tournaments" },
    () => "#/tournaments",
    { history: { pushState: (_state, _title, url) => { calls.push(["push", url]); } } },
    (slug) => `/teams/${slug}`,
    () => { calls.push(["leave"]); },
    (slug, options) => { calls.push(["render", slug, options]); },
    (url) => { calls.push(["push", url]); }
  );

  navigateToPlayerTeam("amber-ravens");

  assert.deepEqual(calls, [
    ["push", "/teams/amber-ravens"],
    ["leave"],
    ["render", "amber-ravens", { force: true }]
  ]);
});

test("admin tournament loader opens a selected tournament directly without loading catalogs", async () => {
  assert.ok(loadTournamentAdminSource, "could not find loadTournamentAdmin in public/app.js");
  const state = { selectedTournamentId: 7, adminTournamentMode: "detail" };
  const calls = [];
  const factory = new Function(
    "state",
    "loadAdminTournamentDetail",
    "loadAdminTournaments",
    `${loadTournamentAdminSource}; return loadTournamentAdmin;`
  );
  const loadTournamentAdmin = factory(
    state,
    async (id) => { calls.push(["detail", id]); },
    async () => { calls.push(["list"]); }
  );

  await loadTournamentAdmin();

  assert.deepEqual(calls, [["detail", 7]]);
});

test("challenge progress routes retain the selected user id", () => {
  assert.ok(appRouteFromHashSource, "could not find appRouteFromHash in public/app.js");
  assert.ok(appHashForStateSource, "could not find appHashForState in public/app.js");
  const routeFactory = new Function(
    "tournamentSlugFromLocation",
    "sharedChallengeTokenFromHash",
    "hashSegments",
    `${appRouteFromHashSource}; return appRouteFromHash;`
  );
  const appRouteFromHash = routeFactory(() => "", () => "", () => ["challenge", "17"]);
  const hashFactory = new Function(
    "state",
    "tournamentMatchIdFromGameId",
    `${appHashForStateSource}; return appHashForState;`
  );
  const appHashForState = hashFactory(
    { view: "challenge", selectedChallengeUserId: 17, me: { id: 3 } },
    () => 0
  );

  assert.deepEqual(appRouteFromHash(), { view: "challenge", selectedChallengeUserId: 17 });
  assert.equal(appHashForState(), "#/challenge/17");
});

test("notification routes retain challenge and team invitation targets", () => {
  assert.ok(appRouteFromHashSource, "could not find appRouteFromHash in public/app.js");
  assert.ok(appHashForStateSource, "could not find appHashForState in public/app.js");
  const routeFactory = (segments) => new Function(
    "tournamentSlugFromLocation",
    "sharedChallengeTokenFromHash",
    "hashSegments",
    `${appRouteFromHashSource}; return appRouteFromHash;`
  )(() => "", () => "", () => segments);
  const hashFactory = new Function(
    "state",
    "tournamentMatchIdFromGameId",
    `${appHashForStateSource}; return appHashForState;`
  );

  assert.deepEqual(routeFactory(["matchmaking", "challenge", "41"])(), {
    view: "play",
    focusChallengeId: 41
  });
  assert.deepEqual(routeFactory(["teams", "invitation", "73"])(), {
    view: "teams",
    teamsTab: "mine",
    teamSlug: "",
    focusInvitationId: 73
  });
  assert.equal(
    hashFactory({ view: "play", focusChallengeId: 41 }, () => 0)(),
    "#/mygames/challenge/41"
  );
  assert.equal(
    hashFactory({ view: "teams", focusInvitationId: 73, teamProfile: null }, () => 0)(),
    "#/teams/invitation/73"
  );
});

test("player profile loader requests one user and caches its challenge subentity", async () => {
  assert.ok(loadPlayerProfileSource, "could not find loadPlayerProfile in public/app.js");
  const state = { adminPasswordReset: null, playerProfile: null };
  const requestedPaths = [];
  const cachedProgress = [];
  const factory = new Function(
    "state",
    "api",
    "upsertChallengeProgress",
    `${require("../helpers/statistics-client-source")}\n${loadPlayerProfileSource}; return loadPlayerProfile;`
  );
  const loadPlayerProfile = factory(
    state,
    async (requestPath) => {
      requestedPaths.push(requestPath);
      return { user: { id: 17 }, challengeProgress: { user: { id: 17 } } };
    },
    (progress) => { cachedProgress.push(progress); }
  );

  const profile = await loadPlayerProfile(17);

  assert.deepEqual(requestedPaths, ["/api/users/17"]);
  assert.equal(state.playerProfile, profile);
  assert.deepEqual(cachedProgress, [profile.challengeProgress]);
});

test("challenge progress loader requests only the selected user", async () => {
  assert.ok(loadChallengeProgressSource, "could not find loadChallengeProgress in public/app.js");
  const state = {
    selectedChallengeUserId: 17,
    me: { id: 3 },
    challengeError: "old error"
  };
  const requestedPaths = [];
  const cachedProgress = [];
  const factory = new Function(
    "state",
    "api",
    "upsertChallengeProgress",
    `${loadChallengeProgressSource}; return loadChallengeProgress;`
  );
  const loadChallengeProgress = factory(
    state,
    async (requestPath) => {
      requestedPaths.push(requestPath);
      return { users: [{ user: { id: 17 } }] };
    },
    (progress) => { cachedProgress.push(progress); }
  );

  await loadChallengeProgress(17);

  assert.deepEqual(requestedPaths, ["/api/challenge-progress?userId=17"]);
  assert.deepEqual(cachedProgress, [{ user: { id: 17 } }]);
  assert.equal(state.challengeError, "");
});
