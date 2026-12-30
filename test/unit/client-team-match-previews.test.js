const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
require("../helpers/shared-rules-global");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
const messages = require("../../public/i18n/en.js");
function sourceOf(name) {
  const result = source.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
  assert.ok(result, name);
  return require("../helpers/client-map-source") + "\n" + require("../helpers/client-access-source") + "\n" + result;
}
const translate = (key, values = {}) => (messages[key] || key).replace(/\{(\w+)\}/g, (_, name) => values[name]);
const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

function previewRenderer(me) {
  return new Function("state", "t", "escapeHtml", "teamRosterLabel", "teamTournamentTables", require("../helpers/statistics-client-source") + "\n" + [
    "teamTournamentMatchPreviewMarkup", "teamMatchProgressMarkup", "teamMatchGamesMarkup", "tournamentGameDetailsLink", "teamMatchPhaseLabel",
    "teamRosterMemberLabel", "teamPairingMemberLabel", "teamMissionLabel", "tableLabel",
    "teamGameResultPermissions", "teamGamePendingMessage", "teamMatchScoreLabel", "teamPairingPhaseLabel"
  ].map(sourceOf).join("\n") + ";return teamTournamentMatchPreviewMarkup;")(
    { me }, translate, escape, roster => escape(roster.name), () => []);
}

function matchFixture() {
  return { id: 7, phase: "in_progress", canUndo: true,
    rosterA: { name: "Alpha", members: [1, 2, 3].map(id => ({ id, displayNameSnapshot: `A${id}`, factionSnapshot: "Novitiates" })) },
    rosterB: { name: "Beta", members: [4, 5, 6].map(id => ({ id, displayNameSnapshot: `B${id}`, factionSnapshot: "Kasrkin" })) },
    progress: { completed: 1, total: 3, gpA: 14, gpB: 6 },
    pairings: [{ slot: 1, rosterAMemberId: 1, rosterBMemberId: 4, shieldOwner: "a" }],
    games: ["completed", "pending_confirmation", "open"].map((status, i) => ({
      slot: i + 1, rosterAMemberId: i + 1, rosterBMemberId: i + 4, gamePointsA: 14, gamePointsB: 6,
      permissions: { canSubmit: true, canReview: true }, mission: { critOp: "Orb", killzone: "Volkus", layout: 6 },
      game: { id: i + 10, status, playerIds: [i + 1, i + 4],
        result: status === "completed" ? { scores: { 1: { total: 18 }, 4: { total: 14 } } } : null,
        pendingResult: status === "pending_confirmation" ? { submittedAs: "captain", result: { scores: { 2: { total: 21 }, 5: { total: 0 } } } } : null }
    })) };
}

test("tournament previews show scores and expose pending result review only to tournament managers", () => {
  for (const me of [null, { id: 1 }, { id: 1, isAdmin: true }]) {
    const render = previewRenderer(me);
    const html = render(matchFixture(), { id: 6, status: "in_progress" });
    assert.match(html, /Alpha vs Beta/);
    assert.match(html, /Completed 1\/3 games · Current GP: 14:6/);
    assert.match(html, /18:14 VP · 14:6 GP/);
    assert.match(html, /Awaiting confirmation · 21:0 VP · Not included in GP yet/);
    assert.match(html, /Not played yet/);
    for (const resultState of ["completed", "pending", "unplayed"]) {
      assert.match(html, new RegExp(`class="match-result-state" data-result-state="${resultState}"`));
    }
    assert.match(html.replace(/<[^>]+>/g, ""), /A1 \(Novitiates\) vs B4 \(Kasrkin\)/);
    assert.match(html, /href="\/tournament#\/stats\/team\/Novitiates"[^>]*>Novitiates<\/a>/);
    assert.match(html, /Orb · Volkus · Layout 6/);
    assert.equal((html.match(/class="team-match-game"/g) || []).length, 3);
    assert.match(html, /data-team-pairing-open="7"/);
    assert.doesNotMatch(html, /<form|data-team-pair-action|data-team-match-undo|data-team-match-reset|shield A|Three games in progress/);
    if (me?.isAdmin) assert.match(html, /data-team-game-review="11"[^>]*>Review result/);
    else assert.doesNotMatch(html, /data-team-game-review/);
    const completed = render({ ...matchFixture(), phase: "completed", teamTournamentPointsA: 2, teamTournamentPointsB: 0, teamGamePointsA: 40, teamGamePointsB: 20 }, { status: "in_progress" });
    assert.match(completed, /2:0 TTP · 40:20 GP/);
  }
});

test("all team formats offer managers review beside Details only for valid pending results", () => {
  for (const pairingType of ["shield_sword", "sword_shield_classic", "doubles"]) {
    for (const me of [{ id: 99, isAdmin: true }, { id: 99, managedTournamentIds: [6] }, { id: 99, managedTournamentIds: [7] }, null]) {
      const render = previewRenderer(me);
      const match = { ...matchFixture(), pairingType };
      const html = render(match, { id: 6, status: "in_progress" });
      const canManage = Boolean(me?.isAdmin || me?.managedTournamentIds?.includes(6));
      assert.equal((html.match(/data-team-game-review=/g) || []).length, canManage ? 1 : 0);
      assert.match(html, /href="\/tournament#\/games\/game\/11" data-app-link data-app-route/);
      assert.equal((html.match(/data-team-game-admin-result="1"/g) || []).length, canManage ? 1 : 0);
      if (canManage) assert.match(html, /data-team-game-admin-review="1"/);
      for (const resolution of ["bye", "forfeit"]) {
        assert.doesNotMatch(render({ ...match, resolution }, { id: 6, status: "in_progress" }), /data-team-game-review/);
      }
      for (const status of ["registration_closed", "completed", "cancelled"]) {
        assert.doesNotMatch(render(match, { id: 6, status }), /data-team-game-review/);
      }
      delete match.games[1].game.pendingResult;
      assert.doesNotMatch(render(match, { id: 6, status: "in_progress" }), /data-team-game-review/);
      assert.doesNotMatch(render(matchFixture(), { id: 6, status: "in_progress", viewer: { canAdmin: false } }), /data-team-game-review/);
    }
  }
});

test("previews grow from empty slots to partial pairings, retain faction privacy, and handle byes", () => {
  const render = previewRenderer({ id: 1, isAdmin: true });
  const match = { ...matchFixture(), phase: "awaiting_roll", games: [], pairings: [] };
  const html = render(match, { status: "registration_closed" });
  assert.equal((html.match(/Players not paired yet/g) || []).length, 3);
  assert.doesNotMatch(html, /Novitiates|Kasrkin|VP|team-match-progress/);
  match.phase = "environment_selection";
  match.rosterA.members[0].factionHidden = true;
  match.pairings = [{ slot: 1, rosterAMemberId: 1, rosterBMemberId: 4, shieldOwner: "a" }];
  const partial = render(match, { status: "in_progress" });
  assert.match(partial, /A1/);
  assert.match(partial, /Kasrkin/);
  assert.doesNotMatch(partial, /Novitiates|shield A/);
  assert.equal((partial.match(/Players not paired yet/g) || []).length, 2);
  const bye = render({ ...match, phase: "completed", resolution: "bye", rosterB: null, pairings: [], teamTournamentPointsA: 2, teamTournamentPointsB: 0, teamGamePointsA: 60, teamGamePointsB: 0 }, { status: "in_progress" });
  assert.match(bye, /60:0 GP/);
  assert.doesNotMatch(bye, /team-match-game|data-team-pairing-open| vs /);
});

test("both tournament routes render previews rather than the captain workspace", () => {
  const render = new Function("t", "teamTournamentMatchPreviewMarkup", "tournamentRoundsTabbedMarkup",
    ["teamTournamentRoundsMarkup", "teamTournamentMatchPreviewsMarkup"].map(sourceOf).join("\n") + ";return teamTournamentRoundsMarkup;")(
    translate, match => `PREVIEW ${match.id}`, (rounds, callback) => rounds.flatMap(round => round.matches.map(callback)).join(" "));
  for (const options of [{ publicRoute: true }, { admin: true }]) {
    assert.match(render({ tournament: { id: 4 }, rounds: [{ matches: [{ id: 7 }, { id: 8 }] }] }, options), /data-team-match-previews="4">PREVIEW 7 PREVIEW 8/);
  }
});

test("Classic previews never show GP for completed, pending or unplayed games", () => {
  const render = previewRenderer({ id: 1, isAdmin: true });
  const match = { ...matchFixture(), pairingType: "sword_shield_classic", progress: { completed: 1, total: 3, winsA: 1, winsB: 0 } };
  const html = render(match, { status: "in_progress" });
  assert.doesNotMatch(html, /\bGP\b/);
  assert.match(html, /18:14 VP/);
  assert.match(html, /Awaiting confirmation · 21:0 VP/);
  assert.match(html, /Not played yet/);
  const finished = render({ ...match, phase: "completed", teamTournamentPointsA: 6, teamTournamentPointsB: 3 }, { status: "in_progress" });
  assert.match(finished, /6:3 TP/);
  assert.doesNotMatch(finished, /\bGP\b|\bTTP\b/);
});
