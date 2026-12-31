const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
require("../helpers/shared-rules-global");
const path = require("node:path");
const source = ["app.js", "admin.js"].map(file => fs.readFileSync(path.join(__dirname, "../../public", file), "utf8")).join("\n");
function sourceOf(name) {
  const body = source.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
  assert.ok(body, name);
  return body;
}

test("the result form and the saved review show the turn-five decision only when played", () => {
  const ui = new Function("t", "escapeHtml", "KTMatchRules",
    ["matchTiebreakerMenu", "tieBreakerReviewSummary", "primaryBonusForReview"].map(sourceOf).join("\n") +
    ";return {matchTiebreakerMenu, tieBreakerReviewSummary};")(String, String, require("../../public/match-rules"));
  const game = { players: [{id: -7, name: "Guest"}, {id: 2, name: "Player"}] };
  assert.doesNotMatch(ui.matchTiebreakerMenu(game), /fifthTurnResult/);
  game.tournament = { fifthTurn: true, requireMatchTiebreakers: true };
  const tiebreakers = { apl: { [-7]: 4, 2: 4 }, fifthTurnResult: "draw", rollOffWinnerId: 2 };
  assert.match(ui.matchTiebreakerMenu(game, tiebreakers), /name="fifthTurnResult"[\s\S]*value="draw" selected[\s\S]*name="rollOffWinnerId"[\s\S]*value="2"[^>]* selected/);
  const summary = () => ui.tieBreakerReviewSummary(game, { tiebreakers });
  assert.equal(summary().decidedBy, "rollOff");
  tiebreakers.fifthTurnResult = -7;
  tiebreakers.rollOffWinnerId = null;
  assert.equal(summary().decidedBy, "fifthTurn");
  assert.equal(summary().winnerId, -7);
});

test("joined players see their faction, optional arrival action and separate registration controls", () => {
  const render = new Function("state", "t", "escapeHtml", "tournamentParticipantLimit", "tournamentRegistrationCount",
    ["publicTournamentViewerActions", "tournamentCheckInButton", "tournamentFactionsMarkup", "tournamentRegisteredFactions"].map(sourceOf).join("\n") + "; return publicTournamentViewerActions;"
  )({ me: { id: 11 } }, key => key, String, () => 8, () => 8);
  const data = { tournament: { id: 2, status: "registration_open", venueMode: "irl", viewer: { participantId: 7 },
    checkInEnabled: true, myCheckIn: false }, participants: [{ id: 7, faction: "Novitiates" }] };
  const html = render(data);
  assert.match(html, /tournaments.registration.joined · <a [^>]*href="\/tournament#\/stats\/team\/Novitiates"[^>]*>Novitiates<\/a>/);
  assert.doesNotMatch(html, /data-arrival-hint|data-my-check-in/);
  assert.match(html, /data-focus-registration/);
  assert.match(html, /data-public-tournament-withdraw="2"/);
  data.tournament.status = "registration_closed";
  assert.match(render(data), /tournaments.registration.onArrival/);
  assert.match(render(data), /data-my-check-in="2"/);
  data.participants[0].factionHidden = true;
  data.tournament.checkInEnabled = false;
  assert.doesNotMatch(render(data), /Novitiates|data-my-check-in/);
  data.tournament.status = "in_progress";
  assert.equal(render(data), "");
});

test("waitlist needs a limit, works for players and teams, and distinguishes a queued entry from a seat", () => {
  const state = { me: { id: 11 } };
  const { actions, settings } = new Function("state", "t",
    ["publicTournamentViewerActions", "canOpenMyRegistration", "tournamentParticipantLimit", "tournamentRegistrationCount",
      "adminRegistrationLimitField"].map(sourceOf).join("\n") +
      "; return { actions: publicTournamentViewerActions, settings: adminRegistrationLimitField };"
  )(state, key => key);
  assert.match(settings(), /name="waitlistEnabled"[^>]*disabled/);
  for (const participantMode of ["individual", "team"]) {
    const tournament = { id: 2, participantMode, status: "registration_open", registrationLimit: 1, viewer: {} };
    const data = { tournament, participants: [{ status: "joined" }], rosters: [{ status: "registered" }] };
    assert.match(actions(data), /disabled.*tournaments.registration.full/);
    tournament.waitlistEnabled = true;
    assert.match(settings(tournament), /name="waitlistEnabled"[^>]*checked/);
    assert.doesNotMatch(settings(tournament), /disabled/);
    assert.match(actions(data), /tournaments.waitlist.join/);
    assert.doesNotMatch(actions(data), /disabled/);
    tournament.viewer = { waitlistId: 9, waitlistPosition: 1, canWithdrawWaitlist: true, waitlistOpen: true };
    assert.match(actions(data), /data-waitlist-remove="9"/);
    assert.match(actions(data), /data-focus-registration/);
    assert.doesNotMatch(actions(data), /data-my-check-in|data-public-tournament-join/);
    tournament.status = "in_progress";
    tournament.viewer.waitlistOpen = false;
    assert.doesNotMatch(actions(data), /data-waitlist-remove|data-focus-registration/);
  }
});

function adminMatchRenderer(state = {}) {
  return new Function("state", "t", "escapeHtml", "publicMatchScore", "TGTVMapCatalog", "tournamentMatchStatusLabel", "pairingWarningsMarkup", "individualPairingWarnings",
    `${["matchPreviewMission", "matchSetupMeta", "mapLayoutLabel", "teamTableImageMarkup", "tournamentRegisteredFactions", "tournamentFactionsLabel", "tournamentFactionsMarkup", "tournamentParticipantProfileLink", "playerProfileLink", "publicMatchMarkup"].map(sourceOf).join("\n")}; ${sourceOf("tournamentGameDetailsLink")}; ${sourceOf("adminCompletedMatchEditable")}; ${sourceOf("adminTournamentMatchMarkup")}; return adminTournamentMatchMarkup;`
  )(state, (key, args) => args?.layout || key, String, () => "13:12", require("../../public/map-catalog"), String, () => "", () => []);
}

test("individual participant rows keep the seed and identity visible and defer forms until the menu opens", () => {
  const render = new Function("t", "tournamentParticipantStatusLabel",
    `${["escapeHtml", "playerProfileLink", "tournamentParticipantProfileLink", "participantContactMarkup",
      "tournamentFactionsMarkup", "tournamentFactionsLabel", "tournamentRegisteredFactions", "participantIcon", "registrationPaymentCheckbox", "participantCheckIn", "adminTournamentParticipantAdminRow"].map(sourceOf).join("\n")}
      return adminTournamentParticipantAdminRow;`
  )((key, args) => args?.name || key, String);
  const player = { id: 8, seed: 12, displayName: "Mira <9>", status: "joined", faction: "Kasrkin",
    user: { telegramContact: "@mira" }, paid: true };
  const open = render(player, true);
  assert.doesNotMatch(sourceOf("adminTournamentParticipantsContent"), /admin\.players\.status/);
  assert.doesNotMatch(open, /participant-state/);
  assert.match(open, /role="group" aria-label="Mira &lt;9&gt;, joined"/);
  assert.match(open, /data-participant-seed="8"/);
  assert.match(open, /https:\/\/t.me\/mira/);
  const privateRow = render({ ...player, registrationContact: "Call <Anna>" }, false);
  assert.match(privateRow, /Call &lt;Anna&gt;/);
  assert.doesNotMatch(privateRow, /t\.me|<Anna>/);
  assert.match(open, /Kasrkin/);
  assert.doesNotMatch(open, /data-registration-paid|participant-payment/);
  const paidOnly = render(player, false, null, { showPayment: true });
  assert.match(paidOnly, /data-registration-paid="8" data-registration-kind="participants"\s+aria-label="Mira &lt;9&gt;" checked/);
  assert.doesNotMatch(paidOnly, /data-check-in-entry/);
  assert.equal(open.match(/<button /g).length, 1);
  assert.match(open, /aria-expanded="false" data-participant-menu="8"/);
  assert.doesNotMatch(open, /<select|<form|<team-picker|data-registration-answers|<9>/);
  const organizer = render({ ...player, checkedIn: false }, false, null, { showCheckIn: true, showPayment: true, canManagePayments: false });
  assert.match(organizer, /data-registration-paid="8"[^>]*checked disabled/);
  assert.doesNotMatch(organizer, /data-check-in-entry="8"[^>]*disabled/);
  const options = { showCheckIn: true, showPayment: true, canManagePayments: true };
  const arrived = render({ ...player, checkedIn: true }, false, null, options);
  assert.match(arrived, /data-check-in-entry="8" aria-label="Mira &lt;9&gt;"\s+checked/);
  assert.doesNotMatch(arrived, /disabled/);
  assert.match(arrived, /data-check-in-entry="8"[^]*data-registration-paid="8"/);
  const judge = render({ ...player, checkedIn: true }, false, null, { showCheckIn: true });
  assert.match(judge, /data-check-in-entry/);
  assert.doesNotMatch(judge, /data-registration-paid|participant-payment/);
  const finished = render({ ...player, checkedIn: false }, false, null, { ...options, readOnly: true });
  assert.match(finished, /data-check-in-entry="8"[^>]*disabled/);
  assert.doesNotMatch(finished, /data-registration-paid="8"[^>]*disabled/);
  const removed = render({ ...player, status: "removed" }, false, null, options);
  assert.match(removed, /<s>Mira &lt;9&gt;<\/s>/);
  assert.match(removed, /data-registration-paid="8"[^>]*disabled/);
  const proxy = render({ id: 9, seed: 12, isProxy: true, status: "active", displayName: "Proxybot 1" }, false, player, options);
  assert.match(proxy, /Proxybot 1/);
  assert.match(proxy, /Mira &lt;9&gt;/);
  assert.doesNotMatch(proxy, /data-registration-paid|t\.me|<9>|data-check-in-entry/);
});

test("individual registration saves the profile only after joining and only with consent", async () => {
  async function register(saveContact, fail) {
    const calls = [], messages = [], button = { disabled: false }, container = {};
    const state = { me: { id: 1, telegramContact: "@public" } };
    const form = new Map([["telegramContact", " @private "], ["faction", "Kasrkin"]]);
    if (saveContact) form.set("saveContact", "on");
    form.querySelector = () => button;
    form.addEventListener = (type, handler) => { form[type] = handler; };
    const api = async (path, { method, body }) => {
      calls.push({ path, method, body });
      if (method === fail) throw new Error("failed");
      return { user: { ...state.me, ...body } };
    };
    const notify = message => messages.push(message);
    const render = new Function("state", "document", "window", "api", "setMessage", "renderPublicTournamentRoute",
      "publicTournamentContainer", "FormData", "t", "escapeHtml", "tournamentFactionFields", "tournamentRegistrationFieldsHtml",
      "wireComboFields", "factionsFromForm", "tournamentRegistrationAnswersFromForm",
      `${sourceOf("renderTournamentJoinForm")}; return renderTournamentJoinForm;`
    )(state, { querySelector: () => form }, { alert: notify }, api, notify, () => notify("refresh"),
      () => container, Map, String, String, () => "", () => "", () => {}, () => ["Kasrkin"], () => ({}));
    render({ tournament: { id: 5, slug: "cup" } });
    assert.match(container.innerHTML, /<input type="checkbox" name="saveContact">/);
    await form.submit({ preventDefault() {}, currentTarget: form });
    return { calls, messages, contact: state.me.telegramContact, disabled: button.disabled };
  }
  const join = { method: "POST", path: "/api/tournaments/5/join",
    body: { registrationContact: "@private", factions: ["Kasrkin"], registrationAnswers: {} } };
  const patch = { method: "PATCH", path: "/api/me", body: { telegramContact: "@private", expectedProfile: { telegramContact: "@public" } } };
  assert.deepEqual(await register(false), { calls: [join], messages: ["refresh"], contact: "@public", disabled: true });
  assert.deepEqual(await register(true, "POST"), { calls: [join, { path: "/api/tournaments/cup", method: undefined, body: undefined }], messages: ["failed"], contact: "@public", disabled: false });
  assert.deepEqual(await register(true), { calls: [join, patch], messages: ["refresh"], contact: "@private", disabled: true });
  assert.deepEqual(await register(true, "PATCH"), { calls: [join, patch],
    messages: ["tournaments.registration.profileSaveFailed", "refresh"], contact: "@public", disabled: true });
});

test("the participant menu offers only actions allowed by the current round and player state", () => {
  const options = new Function("canManageTournamentUi",
    `${["tournamentParticipantHasMatch", "participantResultPending", "canRemoveTournamentParticipant", "participantMenuOptions"].map(sourceOf).join("\n")}
      return participantMenuOptions;`
  )(() => true);
  const data = { tournament: { id: 3, status: "in_progress", format: "swiss" }, rounds: [] };
  const player = { id: 8, status: "active", paid: false };
  assert.deepEqual(options(player, data), ["contacts", "team", "swap", "remove"]);
  const proxy = { ...player, isProxy: true };
  const owner = { id: 12, status: "removed", proxySeatId: proxy.id };
  data.participants = [proxy];
  assert.deepEqual(options(proxy, data), ["account", "remove"]);
  data.removedParticipants = [owner];
  assert.deepEqual(options(proxy, data), ["account", "restore", "remove"]);
  assert.deepEqual(options(owner, data), ["contacts", "restore"]);
  data.rounds.push({ matches: [{ participantAId: 8, status: "pending_confirmation" }] });
  assert.deepEqual(options(proxy, data), []);
  assert.deepEqual(options(owner, data), ["contacts"]);
  assert.deepEqual(options({ ...player, paid: true }, data), ["contacts", "team", "swap"]);
  const removed = { ...player, status: "removed" };
  assert.deepEqual(options(removed, data), ["contacts", "restore"]);
  data.tournament.roundDraft = { roundNumber: 2 };
  assert.deepEqual(options(removed, data), ["contacts"]);
  data.tournament.status = "completed";
  assert.deepEqual(options(player, data), ["contacts"]);
  assert.deepEqual(options(removed, data), ["contacts"]);
});

test("individual match summaries use the played or registered faction and respect hidden lineups", () => {
  const render = adminMatchRenderer();
  const match = {
    participantA: { id: 10, displayName: "Alpha", factions: ["Kasrkin", "Kommandos"] },
    participantB: { id: 12, displayName: "Bravo", faction: "Deathwatch", factionHidden: true }
  };
  const before = render(match);
  assert.match(before.replace(/<a [^>]*>|<\/a>/g, ""), /Alpha .*\(Kasrkin \/ Kommandos\).* vs Bravo/);
  assert.match(before, /href="\/tournament#\/stats\/team\/Kasrkin"[^>]*>Kasrkin<\/a> \/ <a [^>]*href="\/tournament#\/stats\/team\/Kommandos"/);
  assert.doesNotMatch(before, /Deathwatch/);
  match.result = { scoresByParticipantId: { 10: { faction: "Kommandos" }, 12: { faction: "Deathwatch" } } };
  assert.match(render(match), /Alpha .*\(<a [^>]*>Kommandos<\/a>\)/);
  assert.doesNotMatch(render(match), /Kasrkin|Deathwatch/);
  match.participantB.factionHidden = false;
  match.participantB.resultKey = -22;
  match.result = { scores: { "-22": { faction: "Pathfinders" } } };
  assert.match(render(match), /Bravo .*\(<a [^>]*>Pathfinders<\/a>\)/);
});

test("match disclosure links real profiles directly and keeps proxy and seat IDs out of the href", () => {
  const match = { id: 91, gameId: 17, participantA: { id: 71, userId: 5, displayName: "Ann" },
    participantB: { id: 72, userId: 6, isProxy: true, displayName: "Proxy" } };
  const html = adminMatchRenderer()(match);
  assert.match(html, /<summary>[^]*href="\/tournament#\/players\/5"[^>]*>Ann<\/a> vs Proxy[^]*<\/summary>/);
  assert.doesNotMatch(html, /players\/(6|71|72)"/);
  assert.match(html, /href="\/tournament#\/games\/game\/17"/);
});

test("double forfeits show both crossed out names and individual returns instead of score editing", () => {
  const render = adminMatchRenderer();
  const participantA = { id: 12, displayName: "Alpha", status: "removed" };
  const participantB = { id: 13, displayName: "Bravo", status: "removed" };
  const match = { id: 7, participantA, participantB, roundId: 2, status: "completed", doubleForfeit: true };
  const data = { tournament: { id: 8, format: "swiss", status: "in_progress" }, rounds: [{ id: 2, matches: [match] }],
    removedParticipants: [participantA, participantB] };
  const html = render(match, data);
  assert.ok(html.includes("<s>Alpha</s> vs <s>Bravo</s>"));
  for (const p of data.removedParticipants) assert.ok(html.includes(`data-admin-participant-restore="${p.id}"`));
  assert.doesNotMatch(html, /data-admin-tournament-match-(result|reset)/);
  const ruling = render({ ...match, judgeDoubleForfeit: true, participantA: { ...participantA, status: "active" },
    participantB: { ...participantB, status: "active" } }, data);
  assert.doesNotMatch(ruling, /<s>|data-admin-participant-restore|data-admin-tournament-match-result/);
  assert.match(ruling, /data-admin-tournament-match-reset="7"/);
  data.tournament.status = "completed";
  assert.doesNotMatch(render(match, data), /data-admin-participant-restore/);
});

test("expanded match shows the assigned layout or the map recorded with the score", () => {
  const render = adminMatchRenderer();
  const mission = { killzone: "Volkus 2026", critOp: "Signal Pulse", layout: null };
  const result = { killzone: { ...mission, layout: 2 } };
  const map2 = '/maps/Volkus%202026/Map-02.png';
  const match = { mission, result, status: "completed" };
  const html = render(match);
  assert.ok(html.includes(`src="${map2}"`));
  assert.match(html, / \/ 2<\/div>/);
  assert.ok(render({ ...match, result: null, pendingResult: { result } }).includes(map2));
  assert.ok(render({ ...match, mission: { ...mission, layout: 1 } }).includes('/maps/Volkus%202026/Map-01.png'));
  assert.ok(render({ ...match, mission: { ...mission, killzone: "Volkus Any" } }).includes(map2));
  assert.ok(!render({ ...match, mission: { ...mission, killzone: "Gallowdark" } }).includes(map2));
  assert.ok(render({ ...match, table: { imageId: 7 } }).includes('src="/api/tournament-table-images/7"'));
  assert.doesNotMatch(render({ ...match, result: null }), /class="team-table-image"/);
  assert.doesNotMatch(render({ ...match, isBye: true }), /class="team-table-image"/);
});

test("solo Swiss and elimination lists offer direct review of pending results and retain editing", () => {
  const render = adminMatchRenderer();
  for (const format of ["swiss", "single_elimination"]) {
    const data = { tournament: { id: 6, format, status: "in_progress" }, rounds: [] };
    const match = { id: 9, gameId: 73, participantA: { displayName: "Alpha" }, participantB: { displayName: "Beta" }, status: "pending_confirmation", pendingResult: { result: { scores: {} } } };
    const html = render(match, data);
    assert.match(html, /class="primary-button" data-admin-tournament-match-review="9">play.action.reviewResult/);
    assert.match(html, /data-admin-tournament-match-result="9"/);
    const details = 'href="/tournament#/games/game/73" data-app-link data-app-route';
    assert.ok(html.includes(details));
    assert.ok(render({ ...match, status: "completed" }, data).includes(details));
    assert.ok(!render({ ...match, isBye: true }, data).includes(details));
    assert.doesNotMatch(render({ ...match, gameId: null }, data), /play.action.details/);
    for (const status of ["active", "completed", "cancelled"]) assert.doesNotMatch(render({ ...match, status }, data), /data-admin-tournament-match-review/);
    assert.doesNotMatch(render({ ...match, isBye: true }, data), /data-admin-tournament-match-review/);
    assert.doesNotMatch(render({ ...match, pendingResult: null }, data), /data-admin-tournament-match-review/);
    assert.doesNotMatch(render(match, { ...data, tournament: { ...data.tournament, status: "completed" } }), /data-admin-tournament-match-review/);
  }
});

function reviewHarness({ deferred = false, status = "pending_confirmation", canReview = true } = {}) {
  const state = { me: { id: 2, managedTournamentIds: [6] }, administrationContext: false };
  let listener, resolve, url = "/tournaments/cup";
  const reviewed = [], forms = [];
  const button = { dataset: { teamGameReview: "11", teamGameAdminReview: "1" } };
  const game = { id: 11, tournament: { id: 6 }, playerIds: [2, 3], status,
    pendingResult: status === "pending_confirmation" ? { result: { scores: {} } } : null, resultPermissions: { canReview } };
  const wire = new Function("state", "onLive", "navigationUrl", "stopTeamPairingPoll", "loadGame", "renderResultReview", "renderResultForm", "setMessage", "t", "getKnownGame", "normalizedGameDetailId", "syncAppHash", "renderShell",
    `${require("../helpers/client-access-source")}; ${sourceOf("teamGameResultPermissions")}; ${sourceOf("openGameDetail")}; ${sourceOf("wireTeamGameResultButtons")}; return wireTeamGameResultButtons;`
  )(state, (_button, _event, handler) => { listener = handler; }, () => url, () => {},
    () => deferred ? new Promise(done => { resolve = done; }) : Promise.resolve(game),
    id => reviewed.push({ id, admin: state.administrationContext }), (...args) => forms.push(args), error => assert.fail(error), key => key,
    () => game, Number, () => {}, () => {});
  wire({ querySelectorAll: () => [button] });
  return { state, click: () => listener(), reviewed, forms, navigate: () => { url = "/tournament#/profile"; }, resolve: () => resolve(game) };
}

test("a manager's preview button opens review directly even when the manager is a player", async () => {
  const h = reviewHarness();
  await h.click();
  assert.deepEqual(h.reviewed, [{ id: 11, admin: true }]);
  assert.deepEqual(h.forms, []);
});

test("a delayed preview review request cannot open after leaving the tournament", async () => {
  const h = reviewHarness({ deferred: true });
  const pending = h.click();
  h.navigate();
  h.resolve();
  await pending;
  assert.deepEqual(h.reviewed, []);
});

test("results resolved during loading open details for the selected game instead of a stale review", async () => {
  for (const options of [{ status: "completed" }, { status: "open" }, { canReview: false }]) {
    const h = reviewHarness(options);
    await h.click();
    assert.deepEqual(h.reviewed, []);
    assert.equal(h.state.view, "gameDetail");
    assert.equal(h.state.selectedGameId, 11);
    assert.equal(h.state.gameDetailMode, "");
  }
});

function publicActions(me) {
  return new Function("state", "t", `${sourceOf("publicMatchActions")}; return publicMatchActions;`)({ me }, key => key);
}

test("public match buttons follow the player recorded for the match, not the seat", () => {
  const actions = publicActions({ id: 7 });
  const tournament = { status: "in_progress", viewer: { participantId: 21 } };
  // Seat 21 was taken over by user 7, but the match still belongs to user 5.
  const replaced = { id: 3, participantAId: 21, participantBId: 22, participantA: { id: 21, userId: 5 }, participantB: { id: 22, userId: 6 } };
  for (const status of ["active", "pending_confirmation"]) {
    assert.equal(actions({ ...replaced, status, pendingResult: { result: {}, submittedBy: 6 } }, tournament), "");
  }
  const own = { ...replaced, participantA: { id: 21, userId: 7 } };
  assert.match(actions({ ...own, status: "active" }, tournament), /data-public-tournament-result="3"/);
  assert.match(actions({ ...own, status: "pending_confirmation", pendingResult: { result: {}, submittedBy: 6 } }, tournament), /data-public-tournament-review="3"/);
  assert.match(actions({ ...own, status: "pending_confirmation", pendingResult: { result: {}, submittedBy: 7 } }, tournament), /play.action.editResult/);
  // A frozen identity keeps the original player's buttons after the seat changes hands.
  assert.match(publicActions({ id: 5 })({ ...replaced, status: "active" }, { ...tournament, viewer: {} }), /data-public-tournament-result="3"/);
  for (const status of ["registration_closed", "completed", "cancelled"]) {
    assert.equal(actions({ ...own, status: "active" }, { ...tournament, status }), "");
  }
  assert.equal(publicActions(null)({ ...own, status: "active" }, tournament), "");
  assert.equal(actions({ ...own, status: "active", isBye: true }, tournament), "");
});

test("admin match buttons match what the server accepts", () => {
  const render = adminMatchRenderer();
  const base = { id: 9, roundId: 1, roundNumber: 1, participantA: { displayName: "Alpha" }, participantB: { displayName: "Beta" } };
  const data = (tournament, matches = []) => ({ tournament: { id: 6, format: "swiss", status: "in_progress", ...tournament },
    rounds: [{ id: 1, roundNumber: 1, matches: [base] }, ...(matches.length ? [{ id: 2, roundNumber: 2, matches }] : [])] });
  const result = /data-admin-tournament-match-result="9"/;
  for (const status of ["registration_closed", "completed", "cancelled"]) {
    assert.doesNotMatch(render({ ...base, status: "active" }, data({ status })), result);
  }
  assert.match(render({ ...base, status: "completed" }, data()), result);
  assert.doesNotMatch(render({ ...base, status: "completed" }, data({}, [{ id: 10, roundNumber: 2, status: "active" }])), result);
  const bracket = { format: "single_elimination" };
  assert.match(render({ ...base, status: "completed" }, data(bracket, [{ id: 10, roundNumber: 2, sourceMatchAId: 9, status: "not_ready" }])), result);
  assert.doesNotMatch(render({ ...base, status: "completed" }, data(bracket, [{ id: 10, roundNumber: 2, sourceMatchAId: 9, status: "active" }])), result);
  const pending = { ...base, status: "pending_confirmation", pendingResult: { result: { scores: {} }, submittedBy: 4 } };
  assert.match(render(pending, data()), /data-admin-tournament-match-review="9"/);
  const own = adminMatchRenderer({ me: { id: 4 } })(pending, data());
  assert.doesNotMatch(own, /data-admin-tournament-match-review/);
  assert.match(own, result);
});

test("score drafts restore only local changes for the same account, game and revision", () => {
  const cache = new Map(), state = { me: { id: 7 } };
  const storage = { getItem: k => cache.get(k), setItem: (k, v) => cache.set(k, v), removeItem: k => cache.delete(k) };
  const wire = new Function("state", "sessionStorage", "opsForGame", "document", "t",
    sourceOf("wireScoreDraft") + ";return wireScoreDraft;")(state, storage, () => ({id:"ops"}), {createElement:()=>({})}, String);
  function open(scope = "game:1", revision = "r1", mission = "A") {
    const event = {}, field = (name, value) => ({ name, value, matches: () => false });
    const points = field("crit-7", "0"), critOp = field("critOp", mission);
    const form = { querySelectorAll: () => [points, critOp], prepend() {}, addEventListener: (k, fn) => event[k] = fn };
    const saved = wire(form, { players: [{id:7},{id:8}] }, scope, revision);
    return { points, critOp, event, saved };
  }
  const first = open();
  first.points.value = "4";
  first.event.input();
  assert.equal(open("game:2").points.value, "0");
  state.me.id = 8;
  assert.equal(open().points.value, "0");
  state.me.id = 7;
  const restored = open("game:1", "r1", "B");
  assert.equal(restored.points.value, "4");
  assert.equal(restored.critOp.value, "B");
  assert.equal(open("game:1", "r2").points.value, "0");
  first.event.change();
  restored.saved();
  assert.equal(cache.size, 0);
});

test("a captain rename leaves player slots untouched, team and personal positions stay separate", () => {
  const run = new Function("state", ["activeRosterMembersForUi","tournamentRegisteredFactions","rosterEditPatch",
    "displayedStandings","viewerStanding"].map(sourceOf).join("\n") + ";return {rosterEditPatch,viewerStanding};")({me:{id:7}});
  const roster = {id:1,name:"Old",captainUserId:7,members:[{id:10,userId:7,slot:1,factions:["Kasrkin"]}]};
  const patch = run.rosterEditPatch(roster, {name:"New",captainUserId:7,members:[{userId:7,factions:["Kasrkin"]}]});
  assert.equal(patch.name,"New");
  assert.equal(patch.members,undefined);
  assert.equal(patch.captainUserId,undefined);
  const data = {tournament:{participantMode:"team"},rosters:[roster],standings:[{rosterId:1,rank:1}],
    individualStandings:[{userId:7,rank:8}]};
  assert.equal(run.viewerStanding(data).rank,1);
  assert.equal(run.viewerStanding(data,true).rank,8);
});
