const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
require("../helpers/shared-rules-global");
const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
const names = ["normalizeTournamentMatchSearch", "tournamentMatchSearchText", "tournamentPreviewRound",
  "roundDeadlinePayload", "roundPairingsText", "tournamentRegisteredFactions", "tournamentFactionsLabel", "roundSetupPayload", "teamTableSetupPayload", "datetimeLocalToIso", "datetimeLocalValue"];
const functions = names.map(name => {
  const body = source.match(new RegExp(`function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
  assert.ok(body, name);
  return body;
}).join("\n");
const ui = new Function("t", "TGTVMapCatalog", `${functions}; return { ${names.join(", ")} };`)(key => key, require("../../public/map-catalog"));

test("the overview links the recorded player's live game and never uses organizer or captain rights", () => {
  const state = { me: { id: 12, isAdmin: true } };
  const render = new Function("state", "KTMatchRules", "t", "escapeHtml",
    ["tournamentPreviewCurrentMatch", "currentMatchMarkup"].map(name =>
      source.match(new RegExp(`function ${name}\\([^]*?\\r?\\n\\}`))[0]).join("\n") +
    "; return data => currentMatchMarkup(tournamentPreviewCurrentMatch(data));")(
    state, require("../../public/match-rules"), (key, args) => args?.name || args?.number || key,
    value => String(value).replaceAll("<", "&lt;"));
  const solo = { gameId: 1, status: "active", roundNumber: 2,
    participantA: { userId: 12 }, participantB: { userId: 7, displayName: "<Beta>" } };
  const data = { tournament: { status: "in_progress" }, rounds: [{ status: "active", matches: [solo] }] };
  assert.match(render(data), /href="\/tournament#\/players\/7"[^>]*>&lt;Beta&gt;<\/a>/);
  solo.participantB.isProxy = true;
  assert.doesNotMatch(render(data), /players\/7/);
  solo.participantB.isProxy = false;
  assert.match(render(data), /games\/game\/1\/result" data-app-link data-app-route data-personal-game/);
  solo.participantA = { id: 12, userId: 9 };
  assert.equal(render(data), "");
  data.tournament.participantMode = "team";
  const game = { id: 8, sourceType: "team_match_game", status: "pending_confirmation",
    players: [{ userId: 10, name: "Rival" }, { userId: 12, name: "Player" }],
    pendingResult: { submittedBy: 10, result: {} } };
  data.rounds[0].matches = [{ phase: "in_progress", rosterA: { id: 1, captainUserId: 7 }, rosterB: { id: 2 },
    games: [{ game, mission: { critOp: "Loot" }, permissions: { canReview: true } }] }];
  assert.match(render(data), /Loot[\s\S]*games\/game\/8\/review/);
  game.pendingResult.submittedBy = 7;
  assert.match(render(data), /games\/game\/8"/);
  assert.doesNotMatch(render(data), /\/review|\/result|\/administration/);
  state.me.id = 7;
  assert.equal(render(data), "");
});

test("round search finds nicknames, roster/club names, visible factions and public Telegram contacts", () => {
  const text = ui.tournamentMatchSearchText({ rosterA: {
    name: "МОНКЕ ПАНК СКВАД", team: { name: "Organization" },
    members: [{ displayNameSnapshot: "Player One", user: { name: "NewNickname", telegramContact: "https://t.me/My_User" }, factionSnapshot: "Novitiates" }]
  }, rosterB: { name: "Opponent", members: [{ displayNameSnapshot: "Hidden Faction", factionHidden: true, factionSnapshot: "Kommandos", factions: ["Kommandos"] }] } });
  for (const query of ["монке", "Organization", "Player One", "newnickname", "@MY_USER", "https://t.me/My_User", "Novitiates"]) {
    assert.ok(text.includes(ui.normalizeTournamentMatchSearch(query)), query);
  }
  assert.ok(!text.includes("kommandos"), "search must not reveal hidden factions");
  assert.equal(ui.tournamentMatchSearchText({}), "");
  assert.match(ui.tournamentMatchSearchText({ participantA: { displayName: "Guest", isProxy: true },
    participantB: { user: { registerNickname: "OldNick", telegramContact: "@Solo" }, faction: "Kasrkin" } }), /guest oldnick solo kasrkin/);
});

test("preview shows the active round before future bracket rounds, then the latest completed round", () => {
  // Exercise the browser implementation without changing Array.prototype in Node.
  const preview = vm.runInNewContext(`delete Array.prototype.at; ${functions}; tournamentPreviewRound`);
  const rounds = [{ roundNumber: 3, status: "not_ready" }, { roundNumber: 2, status: "active" }, { roundNumber: 1, status: "completed" }];
  assert.equal(preview(rounds).roundNumber, 2);
  const extraActive = { roundNumber: 4, status: "active" };
  assert.equal(preview([extraActive, ...rounds]), extraActive);
  rounds[1].status = "completed";
  assert.equal(preview(rounds).roundNumber, 2);
  assert.equal(preview([{ roundNumber: 2, status: "not_ready" }, { roundNumber: 1, status: "not_ready" }]).roundNumber, 1);
  assert.equal(preview([]), null);
});

test("solo and team setup send an absolute optional deadline and restore it in the local input", () => {
  const value = "2026-10-30T23:30";
  const form = { elements: { roundEndsAt: { value }, roundKillzone: { value: "Volkus" }, roundLayout: { value: "3" }, roundCritOp: { value: "Loot" } }, querySelectorAll: () => [] };
  for (const participantMode of ["individual", "team"]) {
    const tournament = { participantMode, venueMode: "tts" };
    const payload = ui.roundSetupPayload(form, tournament);
    assert.equal(payload.endsAt, new Date(value).toISOString());
    assert.equal(ui.datetimeLocalValue(payload.endsAt), value);
    if (participantMode === "individual") assert.deepEqual(payload.mission, { killzone: "Volkus", layout: "3", critOp: "Loot" });
  }
  form.elements.roundEndsAt.value = "";
  assert.equal(ui.roundSetupPayload(form, { participantMode: "team" }).endsAt, null);
  delete form.elements.roundEndsAt;
  assert.equal(Object.hasOwn(ui.roundSetupPayload(form, { participantMode: "team" }), "endsAt"), false);
});

test("active pairings send only changed mission fields and retain the pairing revision and removals", () => {
  const fields = { roundCritOp: { value: "Loot" }, roundKillzone: { value: "Tomb World 2025" }, roundLayout: { value: "2" } };
  fields.roundEndsAt = { value: "2027-01-02T12:30", defaultValue: "2027-01-02T12:30" };
  const row = { dataset: { roundMatchId: "6" }, querySelector: selector => ({
    '[name="participantAId"]': { value: "11" }, '[name="participantBId"]': { value: "12" }
  })[selector] };
  const form = { elements: fields, querySelectorAll: () => [row] };
  const preview = { activePairings: true, revision: "current", round: {
    mission: { killzone: "Tomb World", layout: 2, critOp: "Loot" }
  } };
  const payload = () => ui.roundSetupPayload(form, { venueMode: "tts" }, preview, new Set([7]));
  assert.deepEqual(payload(), { expectedRevision: "current", removedMatchIds: [7], matchups: [
    { matchId: "6", participantAId: "11", participantBId: "12", tableId: "" }
  ] });
  fields.roundCritOp.value = "Secure";
  assert.deepEqual(payload().mission, { critOp: "Secure" });
  assert.equal(Object.hasOwn(payload(), "endsAt"), false);
  fields.roundEndsAt.value = "";
  assert.equal(payload().endsAt, null);
  fields.roundKillzone.value = "Volkus Any";
  fields.roundLayout.value = "15";
  assert.deepEqual(payload().mission, { killzone: "Volkus Any", layout: "15", critOp: "Secure" });
  fields.roundKillzone.value = fields.roundLayout.value = fields.roundCritOp.value = "";
  assert.deepEqual(payload().mission, { killzone: "", layout: "", critOp: "" });
});

test("Telegram pairings use match identities, visible factions and one line per assigned match", () => {
  const first = { displayName: "One", user: { telegramContact: "https://t.me/first_player" }, faction: "Deathwatch" };
  const second = { displayName: "Two", user: { telegramContact: "@second_player" }, faction: "Ratlings" };
  const proxy = { displayName: "Guest", user: { telegramContact: "@broken tag" }, faction: "Hidden", factionHidden: true };
  const text = ui.roundPairingsText({ matches: [
    { participantA: first, participantB: second }, { participantA: proxy, isBye: true }, {}
  ] });
  assert.equal(text, "@first_player (Deathwatch) vs @second_player (Ratlings)\nGuest (tournaments.participant.factionHidden) vs tournaments.match.byeUpper");
});
