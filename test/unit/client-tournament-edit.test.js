const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// The client is two files now: admin.js is fetched on demand and shares app.js
// global scope, so anything extracted by name may live in either.
const appSource = ["app.js", "admin.js"]
  .map((file) => fs.readFileSync(path.join(__dirname, "../../public", file), "utf8"))
  .join("\n");

function sourceOf(name) {
  const source = appSource.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
  assert.ok(source, `could not find ${name} in public/app.js`);
  return require("../helpers/client-access-source") + "\n" + source;
}

test("public tournament Edit is limited to administrators and assigned tournament managers", () => {
  for (const me of [null, { id: 2 }, { id: 2, isAdmin: false }, { id: 1, isAdmin: true }, { id: 3, managedTournamentIds: [6] }, { id: 4, managedTournamentIds: [7] }]) {
    const button = new Function("state", "t", `${sourceOf("tournamentEditButton")}; return tournamentEditButton;`)(
      { me }, () => "Edit"
    );
    for (const participantMode of ["individual", "team"]) {
      for (const status of ["draft", "registration_open", "registration_closed", "in_progress", "completed", "cancelled"]) {
        const html = button({ id: 6, participantMode, status, viewer: { canAdmin: true } });
        const allowed = Boolean(me?.isAdmin || me?.managedTournamentIds?.includes(6));
        if (allowed) assert.match(html, /data-tournament-edit="6"/);
        else assert.equal(html, "");
      }
    }
    for (const id of [undefined, null, "", 0, -1, 1.5, "6<script>", Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(button({ id }), "");
    }
  }
});

test("public tournament cards offer Edit only to authorized users", () => {
  for (const isAdmin of [false, true]) {
    const render = new Function("state", "t", "escapeHtml", "formatLabel", "tournamentStatusLabel", "tournamentStatusClass", "tournamentParticipantCountLabel", "tournamentRoundCountLabel", "tournamentDateLabel", "venueModeLabel", "tournamentPublicPath",
      `${sourceOf("tournamentEditButton")}; ${sourceOf("tournamentCheckInButton")}; ${sourceOf("tournamentCardFact")}; ${sourceOf("tournamentFormatLabel")}; ${sourceOf("tournamentFactionPolicy")}; ${sourceOf("publicTournamentCard")}; return publicTournamentCard;`
    )({ me: { isAdmin } }, (key) => require("../../public/i18n/en")[key] || key, String, () => "Swiss", String, () => "open", () => "24", () => "4", String, () => "Tabletop Simulator", slug => `/tournaments/${slug}`);
    for (const participantMode of ["individual", "team"]) {
      for (const status of ["registration_open", "registration_closed", "in_progress", "completed", "cancelled"]) {
        const html = render({ id: 6, slug: "test-cup", participantMode, status, classifiedOnly: true });
        assert.doesNotMatch(html, /data-classified-help|classified-badge|Factions per player|tournaments\.factions\.tag/);
        const facts = html.match(/<dl class="tournament-card-facts">([\s\S]*?)<\/dl>/)[1];
        assert.match(facts, /Rounds[\s\S]*<dd>Classified Only<\/dd>/);
        assert.doesNotMatch(render({ id: 6, slug: "test-cup", participantMode, status }), /tournament-card-policy|classified-badge/);
        assert.match(html, /class="tournament-card-actions">\s*<span class="status [^"]+">[^<]+<\/span>\s*<div class="tournament-card-buttons">/);
        const buttons = html.match(/class="tournament-card-buttons">([\s\S]*?)<\/div>/)[1];
        assert.match(buttons, /data-tournament-open="test-cup"/);
        assert.equal(buttons.includes('data-tournament-edit="6"'), isAdmin);
        assert.equal((buttons.match(/<a /g) || []).length, isAdmin ? 2 : 1);
        assert.doesNotMatch(buttons, /class="status/);
        assert.doesNotMatch(buttons, /data-my-check-in/);
        if (["registration_closed", "in_progress"].includes(status)) {
          for (const myCheckIn of [false, true]) {
            const card = render({ id: 6, slug: "test-cup", participantMode, status, checkInEnabled: true, myCheckIn });
            assert.match(card, /data-my-check-in="6"/);
            assert.ok(card.includes(`aria-pressed="${myCheckIn}"`));
          }
        } else {
          assert.doesNotMatch(render({ id: 6, slug: "test-cup", participantMode, status, checkInEnabled: true, myCheckIn: false }), /data-my-check-in/);
        }
      }
    }
  }
});

test("admin tournament rows share the same card button layout for every status", () => {
  const render = new Function("t", "escapeHtml", "tournamentFormatLabel", "tournamentStatusLabel", "tournamentStatusClass", "tournamentDateLabel",
    `${sourceOf("adminTournamentRow")}; return adminTournamentRow;`
  )((key) => key, String, () => "Swiss", String, () => "open", String);
  for (const status of ["draft", "registration_open", "registration_closed", "in_progress", "completed", "cancelled"]) {
    const html = render({ id: 6, name: "Test", slug: "test-cup", status, classifiedOnly: true });
    assert.doesNotMatch(html, /classified-badge/);
    assert.match(html, /class="row-card tournament-card"/);
    assert.match(html, /class="tournament-card-actions">\s*<span class="status [^"]+">[^<]+<\/span>\s*<div class="tournament-card-buttons">\s*<a href="\/tournament#\/administration\/tournaments\/admin\/6" data-app-link class="small-button" data-admin-tournament-open="6"/);
  }
});

function editorHarness(options = {}) {
  const state = {
    me: { id: 1, isAdmin: true }, view: "tournaments", tournamentsTab: "public",
    selectedTournamentId: 99, adminTournamentDetail: { tournament: { id: 99 } },
    tournamentInfoTab: "matches", ...options.state
  };
  const calls = [];
  const data = { tournament: { id: 6, slug: "cup", name: "Fresh tournament" }, rounds: [] };
  let currentUrl = "/tournaments/cup";
  const open = new Function("state", "api", "leavePublicTournamentRoute", "navigationUrl", "renderPublicTournament", "loadAdminUi", "window", "tournamentSlugFromLocation", "tournamentPublicPath", "pushAppLocation", "rememberNavigationContext",
    `${sourceOf("openTournamentEditor")}; return openTournamentEditor;`
  )(state, async (...args) => {
    calls.push(["api", ...args]);
    if (options.error) throw options.error;
    return data;
  }, () => calls.push(["invalidate"]), () => currentUrl, data => calls.push(["render", data]), async () => true, { scrollTo() {} },
    () => currentUrl.startsWith("/tournaments/") ? currentUrl.slice(13) : "", slug => `/tournaments/${slug}`,
    url => { calls.push(["navigate", url]); currentUrl = url; }, () => calls.push(["remember"]));
  return { state, calls, data, open, navigate: url => { currentUrl = url; } };
}

test("Edit opens settings on the current tournament page without administrative navigation", async () => {
  const { state, calls, data, open } = editorHarness();
  await open("6");
  assert.deepEqual(calls, [["api", "/api/admin/tournaments/6"], ["invalidate"], ["render", { ...data, management: true }], ["remember"]]);
  assert.equal(state.view, "tournaments");
  assert.equal(state.tournamentsTab, "admin");
  assert.equal(state.adminTournamentMode, "detail");
  assert.equal(state.selectedTournamentId, 6);
  assert.equal(state.adminTournamentDetail, data);
  assert.equal(state.tournamentInfoTab, "settings");
  assert.equal(state.administrationContext, false);
});

test("Edit from a list navigates directly to the canonical tournament page", async () => {
  const { calls, open, navigate } = editorHarness();
  navigate("/tournament#/tournaments");
  await open(6);
  assert.deepEqual(calls.find(call => call[0] === "navigate"), ["navigate", "/tournaments/cup"]);
});

test("an Edit response cannot return the user to a tournament after navigation", async () => {
  const { open, calls, state, navigate } = editorHarness({ error: null });
  // Delay the administrative module so navigation can overtake the request.
  const original = structuredClone(state);
  const pending = open(6);
  navigate("/tournaments/other");
  await pending;
  assert.deepEqual(state, original);
  assert.deepEqual(calls, [["api", "/api/admin/tournaments/6"]]);
});

test("Edit does not leave the current page or overwrite state if loading fails", async () => {
  const error = new Error("Forbidden");
  const { state, calls, open } = editorHarness({ error });
  const original = structuredClone(state);
  await assert.rejects(open(6), error);
  assert.deepEqual(state, original);
  assert.deepEqual(calls, [["api", "/api/admin/tournaments/6"]]);
});

test("non-admins and invalid tournament IDs cannot trigger editor navigation", async () => {
  for (const me of [null, { id: 2, isAdmin: false }]) {
    const { open, calls } = editorHarness({ state: { me } });
    await open(6);
    assert.deepEqual(calls, []);
  }
  const { open, calls } = editorHarness();
  for (const id of [undefined, null, "", 0, -1, 1.5, "bad", Infinity]) await open(id);
  assert.deepEqual(calls, []);
});

test("synchronizing management state keeps the canonical public URL", () => {
  const state = { view: "tournaments", tournamentsTab: "admin", adminTournamentMode: "detail", selectedTournamentId: 6, adminTournamentDetail: { tournament: { slug: "test-cup" } }, me: { isAdmin: true } };
  const urls = [];
  const sync = new Function("state", "window", "tournamentSlugFromPath", "playerTeamSlugFromPath", "pushAppLocation",
    `${sourceOf("appHashForState")}; ${sourceOf("syncAppHash")}; return syncAppHash;`
  )(state, {
    location: { pathname: "/tournaments/test-cup", search: "", hash: "" },
    history: { pushState: (_state, _title, url) => urls.push(url) }
  }, () => "test-cup", () => "", (url) => urls.push(url));
  sync();
  assert.deepEqual(urls, []);
});

test("Edit click gives error feedback and re-enables the button after a failed request", async () => {
  let listener;
  let reject;
  const messages = [];
  const button = { dataset: { tournamentEdit: "6" }, isConnected: true, disabled: false,
    addEventListener: (event, callback) => { assert.equal(event, "click"); listener = callback; } };
  const wire = new Function("document", "openTournamentEditor", "setMessage", "onLive",
    `${sourceOf("wireTournamentEditButtons")}; return wireTournamentEditButtons;`
  )({ querySelectorAll: () => [button] }, (id) => {
    assert.equal(id, "6");
    return new Promise((_resolve, rejectPromise) => { reject = rejectPromise; });
  }, (...args) => messages.push(args), (element, type, handler) => element.addEventListener(type, handler));
  wire();
  const pending = listener();
  assert.equal(button.disabled, true);
  reject(new Error("Loading failed"));
  await pending;
  assert.equal(button.disabled, false);
  assert.deepEqual(messages, [["Loading failed", true]]);
});
