const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// The client is two files now: admin.js is fetched on demand and shares app.js
// global scope, so anything extracted by name may live in either.
const appSource = ["app.js", "admin.js"]
  .map((file) => fs.readFileSync(path.join(__dirname, "../../public", file), "utf8"))
  .join("\n");

// Bounded by the first line that closes at column zero rather than by the name
// of whatever follows: admin functions now live in admin.js, so neighbours are
// no longer a stable anchor.
function functionSource(name) {
  return appSource.match(new RegExp(`(?:async )?function ${name}\\([^]*?\\r?\\n\\}`))?.[0];
}

const actionButtonsSource = functionSource("adminTournamentActionButtons");
const tabContentSource = functionSource("tournamentInfoTabContent");
const runActionSource = functionSource("runAdminTournamentAction");

test("each format option has its own accessible hint in both languages", () => {
  const render = new Function("t", functionSource("tournamentFormatCheckbox") + "; return tournamentFormatCheckbox;");
  for (const locale of ["ru", "en"]) {
    const labels = require("../../public/i18n/" + locale);
    const checkbox = render(key => labels[key]);
    for (const [name, key] of [
      ["tacOpChoice", "admin.tournament.field.tacOpChoice"],
      ["requireResultConfirmation", "admin.tournament.field.requireResultConfirmation"],
      ["requireMatchTiebreakers", "admin.tournament.field.requireMatchTiebreakers"],
      ["tbdEnabled", "admin.tournament.field.tbd"],
      ["customAllowed", "tournaments.factions.customAllowed"],
      ["classifiedOnly", "tournaments.factions.classifiedOnly"],
      ["swapEnabled", "admin.tournament.field.swap"]
    ]) {
      const html = checkbox(name, key, false, "");
      const id = "format-" + name + "-hint";
      assert.ok(labels[key + "Hint"] && labels[key + "Help"]);
      assert.ok(html.includes(`aria-describedby="${id}"`));
      assert.ok(html.includes(`aria-controls="${id}" aria-expanded="false" aria-label="${labels[key + "Help"]}"`));
      assert.ok(html.includes(`id="${id}" hidden>${labels[key + "Hint"]}</div>`));
    }
  }
});

test("registration settings allow any positive integer or an empty limit without inline hints", () => {
  const render = new Function("t", functionSource("adminRegistrationLimitField") + "; return adminRegistrationLimitField;")(key => key);
  for (const registrationLimit of [null, 357]) {
    const html = render({ registrationLimit });
    assert.ok(html.includes(`min="1" step="1" value="${registrationLimit || ""}"`));
    assert.doesNotMatch(html, /\bmax=|\brequired\b|field-help|aria-describedby/);
  }
});

test("Swiss registration displays the configured value and no implicit capacity", () => {
  const label = new Function(functionSource("tournamentParticipantLimit") + "\n" +
    functionSource("tournamentParticipantCountLabel") + "\nreturn tournamentParticipantCountLabel;")();
  const base = { format: "swiss", participantCount: 5 };
  assert.equal(label(base), "5");
  assert.equal(label({ ...base, registrationLimit: 137 }), "5/137");
  assert.equal(label({ ...base, participantMode: "team", registrationLimit: 131 }), "5/131");
  assert.equal(label({ ...base, format: "single_elimination", singleEliminationSize: 16 }), "5/16");
});

test("format settings send the local TBD deadline as an instant and exclude it from team events", () => {
  const collect = new Function(["setFormValue", "adminTournamentBodyFromForm", "datetimeLocalToIso"]
    .map(functionSource).join("\n") + "\nreturn adminTournamentBodyFromForm;")();
  const fields = { participantMode: { value: "individual" }, tbdEnabled: { checked: true },
    factionDeadline: { value: "2035-05-25T20:15", defaultValue: "", dataset: {} },
    factionRevealMode: { value: "manual" }, factionsRevealed: { checked: true }, requireMatchTiebreakers: { checked: true } };
  const body = () => collect({ elements: fields, dataset: {}, querySelectorAll: () => [] });
  assert.equal(body().factionDeadline, new Date(fields.factionDeadline.value).toISOString());
  assert.equal(body().factionsRevealed, true);
  assert.equal(body().requireMatchTiebreakers, true);
  fields.factionDeadline.value = "";
  assert.equal(body().tbdAtStart, true);
  assert.equal(body().factionDeadline, null);
  fields.tbdEnabled.checked = false;
  assert.equal(body().tbdAtStart, false);
  assert.equal(body().factionDeadline, null);
  fields.participantMode.value = "team";
  assert.equal(Object.hasOwn(body(), "factionDeadline"), false);
  assert.equal(body().requireMatchTiebreakers, true);
  fields.factionRevealMode.disabled = true;
  assert.equal(Object.hasOwn(body(), "factionsRevealed"), false);
});

test("adding a player shows the waiting name or the new match from the refreshed round next to the form", async () => {
  const data = { tournament: { id: 39 }, rounds: [] };
  const first = { id: 10, displayName: "Alpha", status: "pending_placement" };
  const second = { id: 11, displayName: "Bravo", status: "active" };
  const replies = [first, second];
  const form = { reset() {} };
  let feedback;
  const refresh = async () => {
    feedback = { hidden: true, classList: { toggle() {} } };
    if (!replies.length) data.rounds = [{ roundNumber: 2, status: "active", matches: [{
      participantAId: first.id, participantBId: second.id, participantA: first, participantB: second
    }] }];
  };
  const submit = new Function("currentTournamentDetail", "FormData", "tournamentRegistrationAnswersFromForm",
    "factionsFromForm", "api", "refreshTournamentParticipantView", "document", "t",
    [functionSource("tournamentPreviewRound"), functionSource("participantAddFeedback"),
      functionSource("submitAdminTournamentParticipant"), "return submitAdminTournamentParticipant;"].join("\n"))(
    () => data, class { get() { return ""; } }, () => [], () => [], async () => ({ participant: replies.shift() }),
    refresh, { querySelector: selector => selector === "[data-participant-add-feedback]" ? feedback : null },
    (key, args) => [key.split(".").at(-1), ...Object.values(args)].join(" "));
  await submit(form);
  assert.equal(feedback.hidden, false);
  assert.equal(feedback.textContent, "waiting Alpha");
  await submit(form);
  assert.equal(feedback.hidden, false);
  assert.equal(feedback.textContent, "paired 2 Alpha Bravo");
});

test("round setup reserves the hidden bye recipient in player choices", () => {
  const selects = [1, 3, 2, 4].map(value => ({
    value: String(value),
    options: ["", "1", "2", "3", "4", "5"].map(value => ({ value, disabled: false })),
    querySelectorAll() { return this.options; }
  }));
  const document = { querySelectorAll: selector => selector === "[data-round-bye-index]" ? [{ value: "5" }] : selects };
  const update = new Function("document", "syncUserSelect", "wireComboFields",
    `${functionSource("updateRoundSetupPlayerSelects")}; return updateRoundSetupPlayerSelects;`)(document, () => {}, () => {});
  update();
  for (const select of selects) {
    assert.equal(select.options.find(option => option.value === "5").disabled, true);
    assert.equal(select.options.find(option => option.value === select.value).disabled, false);
    assert.equal(select.options[0].disabled, false);
  }
});

test("the pairing summary reflects current selections and names the player with a bye", () => {
  const summary = {};
  const slots = ["8", "11"];
  const row = { querySelector: selector => ({ value: slots[selector.includes("AId") ? 0 : 1] }) };
  const form = { querySelectorAll: () => [row] };
  const preview = { round: { matches: [{ isBye: true, participantAId: 12, participantA: { displayName: "Mira" } }] } };
  const update = new Function("plural", "t", functionSource("updateRoundSetupSummary") + "; return updateRoundSetupSummary;")(
    (key, n) => key.split(".").at(-1) + "=" + n, (_key, { name }) => "bye=" + name
  );
  update(summary, form, preview);
  assert.equal(summary.textContent, "players=3 · pairs=1 · bye=Mira");
  slots[1] = "";
  update(summary, form, preview);
  assert.equal(summary.textContent, "players=2 · pairs=0 · bye=Mira");
  slots[1] = "22";
  update(summary, form, { teamRound: true, round: { matches: [] } });
  assert.equal(summary.textContent, "rosters=2 · pairs=1");
});

test("the organizer's next action follows the stage across tabs and in the empty match list", () => {
  const render = new Function("t", "plural", "escapeHtml", "tournamentStatusLabel", "tournamentStatusClass",
    `${functionSource("preparedFirstRound")}; ${functionSource("adminTournamentWorkflow")}; return adminTournamentWorkflow;`
  )(key => key, (key, n) => `${key} ${n}`, String, String, String);
  for (const participantMode of ["individual", "team"]) {
    const data = { tournament: { status: "draft", participantMode }, rounds: [] };
    assert.match(render(data), /data-admin-tournament-action="publish-open"/);
    data.tournament.status = "registration_open";
    data.firstRoundEntryIssue = { reason: participantMode === "team" ? "missingRosters" : "missingPlayers", missing: 1 };
    assert.match(render(data), /data-admin-tournament-action="close-registration"/);
    data.tournament.status = "registration_closed";
    for (const inMatchList of [false, true]) {
      const blocked = render(data, inMatchList);
      assert.match(blocked, /data-tournament-info-tab="participants"/);
      assert.match(blocked, /admin.workflow.missing(Players|Rosters) 1/);
      assert.doesNotMatch(blocked, /data-admin-tournament-action="generate-next-round"/);
    }
    data.firstRoundEntryIssue = null;
    assert.match(render(data), /data-admin-tournament-action="generate-next-round"/);
    assert.match(render(data, true), /data-admin-tournament-action="generate-next-round"/);
    assert.doesNotMatch(render(data), /data-admin-tournament-action="start"/);
    data.rounds = [{ roundNumber: 1, status: "not_ready" }];
    const prepared = render(data);
    assert.match(prepared, /data-admin-tournament-action="generate-next-round">admin.tournament.action.editFirst/);
    assert.match(prepared, /data-admin-tournament-action="start"/);
    assert.match(prepared, /admin.workflow.pairsReady/);
    if (participantMode === "individual") {
      data.firstRoundEntryIssue = { reason: "pendingFactions", count: 2 };
      assert.match(render(data), /admin.workflow.pendingFactions/);
      assert.doesNotMatch(render(data), /data-admin-tournament-action="start"/);
    }
    data.tournament.status = "in_progress";
    assert.equal(render(data), "");
  }
});

test("check-in shows attendance without blocking start or counting ineligible players", () => {
  const render = new Function("t", "plural", "escapeHtml", "tournamentStatusLabel", "tournamentStatusClass",
    ["preparedFirstRound", "tournamentCheckInPlayers", "tournamentCheckInCount", "adminTournamentWorkflow"]
      .map(functionSource).join("\n") + "; return adminTournamentWorkflow;"
  )((key, values) => values?.total ? `${values.count}/${values.total}` : key, String, String, String, String);
  const data = {
    tournament: { status: "registration_closed", participantMode: "individual", checkInEnabled: true },
    rounds: [{ roundNumber: 1, status: "not_ready" }],
    participants: [{ checkedIn: true }, { checkedIn: false }, {}],
  };
  const html = render(data);
  assert.match(html, /data-check-in-count>1\/2/);
  assert.match(html, /admin.workflow.optionalCheckIn/);
  assert.match(html, /data-admin-tournament-action="start"/);
  data.tournament.status = "registration_open";
  assert.doesNotMatch(render(data), /data-check-in-count|admin.workflow.optionalCheckIn/);
  data.tournament.status = "registration_closed";
  data.tournament.checkInEnabled = false;
  assert.doesNotMatch(render(data), /data-check-in-count/);
});

test("reopening registration confirms the saved first round and keeps it on cancel", async () => {
  const detail = { tournament: { id: 17, status: "registration_closed" }, rounds: [{ id: 9, roundNumber: 1, status: "not_ready" }] };
  const calls = [], confirmations = [];
  let accepted = false;
  const run = new Function("state", "api", "confirmAction", "t", "loadTournamentAdmin", "renderTournaments", "setMessage",
    `${functionSource("preparedFirstRound")}; ${runActionSource}; return runAdminTournamentAction;`
  )({ adminTournamentDetail: detail }, async (_, options) => calls.push(options.body),
    async options => { confirmations.push(options); return accepted; }, key => key, async () => {}, () => {}, assert.fail);
  await run("reopen-registration");
  assert.equal(confirmations[0].cancelLabel, "admin.workflow.keepPairs");
  assert.deepEqual(calls, []);
  accepted = true;
  await run("reopen-registration");
  detail.rounds = [];
  await run("reopen-registration");
  assert.equal(confirmations.length, 2);
  assert.deepEqual(calls, [{ expectedFirstRoundId: 9 }, { expectedFirstRoundId: null }]);
});

test("preparation only opens setup, while Start explicitly activates either tournament mode", async () => {
  for (const participantMode of ["individual", "team"]) {
    const state = { adminTournamentDetail: { tournament: { id: 17, participantMode } } };
    const requests = [];
    const opened = [];
    const confirmations = [];
    const run = new Function("state", "api", "openNextRoundSetupModal", "confirmAction", "t", "loadTournamentAdmin", "renderTournaments", "setMessage",
      `${runActionSource}; return runAdminTournamentAction;`)(
      state, async (...args) => requests.push(args), async (id) => opened.push(id),
      async (options) => { confirmations.push(options); return true; }, (key) => key,
      async () => {}, () => {}, (message) => assert.fail(message)
    );
    await run("generate-next-round");
    assert.deepEqual(opened, [17]);
    assert.deepEqual(requests, []);
    assert.deepEqual(confirmations, []);
    await run("start");
    assert.equal(confirmations.length, 1);
    assert.deepEqual(requests, [["/api/admin/tournaments/17/start", { method: "POST" }]]);
    assert.equal(state.tournamentInfoTab, "matches");
  }
});

test("start notification opens freshly loaded tournament matches", async () => {
  const state = { notificationsOpen: true };
  const opened = [];
  const open = new Function("state", "renderNotificationControl", "navigateToPublicTournament",
    `${functionSource("openNotificationItem")}; return openNotificationItem;`)(state, () => {}, (...args) => opened.push(args));
  await open({ type: "tournament_started", tournament: { slug: "cup" } });
  assert.equal(state.notificationsOpen, false);
  assert.deepEqual(opened, [["cup", { tab: "matches", force: true }]]);
  const rendered = [];
  const navigate = new Function("state", "window", "tournamentPublicPath", "renderPublicTournamentRoute", "pushAppLocation",
    `${functionSource("navigateToPublicTournament")}; return navigateToPublicTournament;`)(
    state, { history: { pushState() {} } }, (slug) => `/tournaments/${slug}`, (...args) => rendered.push(args), () => {}
  );
  navigate(...opened[0]);
  assert.equal(state.tournamentInfoTab, "matches");
  assert.deepEqual(rendered, [["cup", { tab: "matches", force: true }]]);
});

test("completed rounds leave publishing to the completion banner", () => {
  assert.ok(actionButtonsSource, "could not find adminTournamentActionButtons in public/app.js");
  const translatedKeys = [];
  const factory = new Function(
    "tournamentFinalStandingsReady",
    "rollbackRoundActionState",
    "nextRoundActionState",
    "escapeHtml",
    "t",
    "canFinishTournamentUi",
    `${actionButtonsSource}; return adminTournamentActionButtons;`
  );
  const renderButtons = factory(
    () => true,
    () => ({ canRollback: false }),
    () => ({ canGenerate: true, message: "" }),
    String,
    (key) => {
      translatedKeys.push(key);
      return key;
    },
    () => true
  );

  const markup = renderButtons({
    tournament: { status: "in_progress" },
    rounds: [{ matches: [{ status: "completed" }] }]
  });

  assert.doesNotMatch(markup, /data-admin-tournament-action="close-tournament"/);
  assert.doesNotMatch(markup, /generate-next-round/);
  assert.deepEqual(translatedKeys, ["admin.tournament.action.recalculateStandings"]);
});

test("the admin standings tab reuses the existing standings table only", () => {
  assert.ok(tabContentSource, "could not find tournamentInfoTabContent in public/app.js");
  const factory = new Function(
    "adminTournamentSettingsContent",
    "adminTournamentParticipantsContent",
    "adminTournamentTablesContent",
    "tournamentStatsContent",
    "tournamentMatchesContent",
    "publicStandingsTable",
    `${tabContentSource}; return tournamentInfoTabContent;`
  );
  const renderTab = factory(
    () => "settings",
    () => "participants",
    () => "tables",
    () => "stats",
    () => "matches",
    () => "shared standings"
  );

  assert.equal(renderTab("standings", {}, { admin: true }), "shared standings");
  assert.doesNotMatch(tabContentSource, /FinalStandings|final-standings/i);
});

test("Close tournament confirms and publishes the displayed standings order", async () => {
  assert.ok(runActionSource, "could not find runAdminTournamentAction in public/app.js");
  const state = {
    adminTournamentDetail: {
      tournament: { id: 17 },
      standings: [{ participantId: 4 }, { participantId: 9 }],
      standingsRevision: "a".repeat(64)
    }
  };
  const confirmations = [];
  const requests = [];
  const factory = new Function(
    "state",
    "confirmAction",
    "confirmDelete",
    "t",
    "api",
    "openNextRoundSetupModal",
    "rollbackRoundActionState",
    "loadTournamentAdmin",
    "renderTournaments",
    "openAdminTournamentList",
    "setMessage",
    `${runActionSource}; return runAdminTournamentAction;`
  );
  const runAction = factory(
    state,
    async ({ message }) => { confirmations.push(message); return true; },
    async (message) => { confirmations.push(message); return true; },
    (key) => key,
    async (requestPath, options) => { requests.push([requestPath, options]); },
    async () => {},
    () => ({ roundNumber: 1 }),
    async () => {},
    () => {},
    async () => {},
    () => {}
  );

  await runAction("close-tournament");
  assert.equal(state.tournamentInfoTab, "results");

  assert.deepEqual(confirmations, ["dialog.admin.closeTournament"]);
  assert.deepEqual(requests, [[
    "/api/admin/tournaments/17/standings/publish",
    { method: "POST", body: { participantIds: [4, 9], standingsRevision: "a".repeat(64) } }
  ]]);
});

test("table editing remains available after results while Undo round is disabled", () => {
  const render = new Function("t", "tournamentFinalStandingsReady", "nextRoundActionState", "escapeHtml",
    functionSource("rollbackRoundActionState") + ";" + actionButtonsSource + "; return adminTournamentActionButtons;"
  )(key => key, () => false, () => ({ canGenerate: false, message: "" }), String);
  const html = render({ tournament: { status: "in_progress", participantMode: "team" },
    rounds: [{ id: 9, roundNumber: 1, status: "active", matches: [{ phase: "in_progress", games: [{ game: { status: "pending_confirmation" } }] }] }] });
  assert.match(html, /data-admin-tournament-action="edit-round-tables">/);
  assert.match(html, /data-admin-tournament-action="rollback-latest-round" disabled/);
  assert.doesNotMatch(html, /editFirstStarted/);
});

test("Edit only opens table settings; Undo sends DELETE only after confirmation and opens the full draft", async () => {
  const data = { tournament: { id: 17, participantMode: "team", status: "in_progress" }, rounds: [{ id: 4, roundNumber: 1, status: "active", matches: [] }] };
  const calls = [], opened = [];
  let accepted = false, confirms = 0;
  const run = new Function("state", "api", "renderRoundSetupModal", "openNextRoundSetupModal", "confirmAction", "t", "loadTournamentAdmin", "renderTournaments", "setMessage",
    functionSource("rollbackRoundActionState") + ";" + runActionSource + "; return runAdminTournamentAction;"
  )({ adminTournamentDetail: data }, async (url, options) => { calls.push([url, options]); return { round: data.rounds[0], tables: [] }; },
    preview => opened.push(preview), async id => opened.push({ draft: id }),
    async () => { confirms++; return accepted; }, key => key, async () => {}, () => {}, message => assert.fail(message));
  await run("edit-round-tables");
  assert.equal(confirms, 0);
  assert.deepEqual(calls, [["/api/admin/tournaments/17/rounds/4/tables", undefined]]);
  assert.equal(opened[0].tableOnly, true);
  await run("rollback-latest-round");
  assert.equal(calls.length, 1);
  assert.equal(confirms, 1);
  accepted = true;
  await run("rollback-latest-round");
  assert.deepEqual(calls[1], ["/api/admin/tournaments/17/rounds/latest", { method: "DELETE", body: { roundId: 4 } }]);
  assert.deepEqual(opened[1], { draft: 17 });
});

test("table-only dialog contains no pairing or mission controls and saves through PATCH", async () => {
  let html = "", previewWired, submitHandler;
  const state = { adminTournamentDetail: { tournament: { id: 17, participantMode: "team", venueMode: "tts", format: "swiss" } } };
  const render = new Function("state", "closeRoundSetupModal", "document", "venueModeLabel", "escapeHtml", "t", "teamTableSetupFields", "wireRoundSetupModal",
    functionSource("renderRoundSetupModal") + "; return renderRoundSetupModal;"
  )(state, () => {}, { body: { insertAdjacentHTML: (_position, value) => { html = value; } } }, value => value, String, key => key,
    () => '<input name="teamTableNumber-0"><input name="teamImageData-0">', (_tournament, _tables, preview) => { previewWired = preview; });
  const preview = { tableOnly: true, teamRound: true, round: { id: 4, roundNumber: 1, updatedAt: null,
    matches: [{ rosterAId: 3, rosterBId: 8 }] }, tables: [] };
  render(preview);
  assert.equal(previewWired, preview);
  assert.match(html, /admin.round.tablesTitle/);
  assert.match(html, /teamTableNumber-0/);
  assert.match(html, /<dialog [^>]*data-round-setup-modal aria-labelledby="round-setup-title"/);
  assert.match(html, /<h2 id="round-setup-title">/);
  assert.doesNotMatch(html, /rosterAId|rosterBId|roundCritOp|round-setup-add-empty|round-setup-shuffle/);

  const calls = [], notices = [], button = { disabled: false }, message = { classList: { add() {} } };
  const form = { elements: {}, querySelector: selector => selector === '[type="submit"]' ? button : null,
    addEventListener: (event, handler) => { if (event === "submit") submitHandler = handler; } };
  for (let index = 0; index < 3; index++) {
    for (const [name, value] of Object.entries({ teamTableId: index + 10, teamTableNumber: index + 50, teamKillzone: ["Volkus", "Gallowdark", "Octarius"][index], teamLayout: 6 })) {
      form.elements[name + "-" + index] = { value: String(value) };
    }
  }
  const document = { querySelector: selector => selector === "[data-round-setup-form]" ? form : selector === "[data-round-setup-message]" ? message : null,
    querySelectorAll: () => [] };
  const wire = new Function("document", "wireTeamTableImages", "closeRoundSetupModal", "updateRoundSetupPlayerSelects", "updateRoundSetupTableDeployment", "api", "adminUi", "state", "renderTournaments", "setMessage", "t",
    functionSource("teamTableSetupPayload") + ";" + functionSource("wireRoundSetupModal") + "; return wireRoundSetupModal;"
  )(document, () => {}, () => {}, () => {}, () => {}, async (url, options) => { assert.equal(button.disabled, true); calls.push([url, options]); },
    () => ({ loadTournamentAdmin: async () => {} }), state, () => {}, text => notices.push(text), key => key);
  wire(state.adminTournamentDetail.tournament, [], preview);
  await submitHandler({ preventDefault() {}, currentTarget: form });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/api/admin/tournaments/17/rounds/4/tables");
  assert.equal(calls[0][1].method, "PATCH");
  assert.deepEqual(Object.keys(calls[0][1].body), ["tables", "expectedUpdatedAt"]);
  assert.deepEqual(calls[0][1].body.tables.map(table => [table.id, table.tableNumber]), [[10, 50], [11, 51], [12, 52]]);
  assert.equal(button.disabled, false);
  assert.deepEqual(notices, ["admin.round.tablesSaved"]);
});

const shuffleUi = new Function(
  ["roundSetupShuffleFields", "shuffleRoundSetupPairings"].map(functionSource).join("\n") + "; return shuffleRoundSetupPairings;"
)();

test("shuffle redistributes individuals and team rosters across pairs without changing empty slots or table assignments", () => {
  for (const prefix of ["participant", "roster"]) {
    const fields = ["1", "2", "3", "4", ""].map((value, index) => ({ name: `${prefix}${index % 2 ? "B" : "A"}Id`, value }));
    const table = { name: "tableId", value: "8" }, line = { name: "lineNumber", value: "2" };
    const locked = { name: `${prefix}AId`, value: "9", disabled: true };
    const form = { querySelectorAll: selector => {
      assert.equal(selector, ".round-setup-match-row select");
      return [...fields, table, line, locked];
    } };
    assert.equal(shuffleUi(form, () => 0), true);
    assert.deepEqual(fields.map(field => field.value), ["2", "3", "4", "1", ""]);
    assert.deepEqual([table.value, line.value, locked.value], ["8", "2", "9"]);
  }
  assert.equal(shuffleUi({ querySelectorAll: () => [{ name: "participantAId", value: "1" }] }), false);
  assert.equal(shuffleUi({ querySelectorAll: () => [] }), false);
});

test("later rounds request server pairings, keep incomplete rows and reject stale players before applying any change", async () => {
  for (const teamRound of [false, true]) {
    const values = [["1", "2"], ["3", "4"], ...(teamRound ? [["5", ""]] : [["", "5"]])];
    const rows = values.map(pair => {
      const fields = pair.map(value => ({ value }));
      return { fields, querySelector: selector => fields[selector.includes("AId") ? 0 : 1] };
    });
    const form = { querySelectorAll: selector => { assert.equal(selector, ".round-setup-match-row"); return rows; } };
    const preview = { teamRound, round: { roundNumber: 3, id: 91 }, activePairings: !teamRound, revision: "current" };
    let pairs = [[1, 3], [2, 4], ...(teamRound ? [[5, null]] : [])];
    const api = async (path, options) => {
      assert.equal(path, "/api/admin/tournaments/23/rounds/shuffle");
      assert.equal(options.method, "POST");
      assert.deepEqual(options.body, teamRound ? { roundNumber: 3 } : {
        roundNumber: 3, activeRoundId: 91, expectedRevision: "current",
        participantIds: rows.slice(0, 2).flatMap(row => row.fields.map(field => Number(field.value)))
      });
      return { pairs };
    };
    const redraw = new Function("api", "t", functionSource("redrawRoundSetupPairings") + "; return redrawRoundSetupPairings;")(api, key => key);
    const run = () => redraw(form, { id: 23 }, preview);
    assert.equal(await run(), true);
    const read = () => rows.map(row => row.fields.map(field => field.value));
    const expected = [["1", "3"], ["2", "4"], values[2]];
    assert.deepEqual(read(), expected);
    assert.equal(await run(), false);
    pairs = [[1, 2], [3, 99], ...pairs.slice(2)];
    await assert.rejects(run, /playersChanged/);
    assert.deepEqual(read(), expected);
  }
});

test("first-round shuffle in preparation and active pairing editors refreshes controls and warnings without saving", async () => {
  for (const preview of [{ prepared: true }, { activePairings: true }]) {
    const fields = ["1", "2", "3", "4"].map((value, index) => ({ name: `participant${index % 2 ? "B" : "A"}Id`, value }));
    let shuffleHandler, refreshes = 0, warnings = 0;
    const button = { disabled: false, addEventListener: (event, handler) => { if (event === "click") shuffleHandler = handler; } };
    const message = { textContent: "", classList: { remove() {} } };
    const form = { querySelectorAll: () => fields, addEventListener() {}, classList: { toggle() {} },
      elements: { roundKillzone: { value: "Gallowdark", addEventListener() {} }, roundLayout: { value: "3" } },
      querySelector: selector => selector === "[data-round-setup-shuffle]" ? button : selector === "[data-round-setup-message]" ? message : null };
    const document = { querySelector: selector => selector === "[data-round-setup-form]" ? form : null, querySelectorAll: () => [] };
    const wire = new Function("document", "wireTeamTableImages", "closeRoundSetupModal", "updateRoundSetupPlayerSelects",
      "updateRoundSetupWarnings", "updateRoundSetupTableDeployment", "shuffleRoundSetupPairings", "t",
      functionSource("roundSetupShuffleFields") + "\n" + functionSource("wireRoundSetupModal") + "; return wireRoundSetupModal;"
    )(document, () => {}, () => {}, () => { refreshes++; }, () => { warnings++; }, () => {},
      form => shuffleUi(form, () => 0), key => key);
    wire({ venueMode: "irl" }, [], { ...preview, round: { roundNumber: 1, matches: [] } });
    assert.equal(button.disabled, false);
    const previousRefreshes = refreshes, previousWarnings = warnings;
    await shuffleHandler();
    assert.deepEqual(fields.map(field => field.value), ["2", "3", "4", "1"]);
    assert.equal(form.elements.roundKillzone.value, "Gallowdark");
    assert.equal(form.elements.roundLayout.value, "3");
    assert.equal(refreshes, previousRefreshes + 1);
    assert.equal(warnings, previousWarnings + 1);
    assert.equal(message.textContent, "admin.roundSetup.shuffled");
  }
});
