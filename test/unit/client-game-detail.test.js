const test = require("node:test");
const assert = require("node:assert/strict");
const { gameFixture, renderDetail } = require("../helpers/game-detail-harness");

test("ordinary players can propose a correction or flag a duplicate only in their own completed challenge", () => {
  const game = gameFixture({ sourceType: "challenge", status: "completed", tournament: null,
    ratingPolicy: "unranked", venueMode: "irl", result: { scores: {} } });
  const own = renderDetail({ game, administrationContext: false });
  assert.match(own.html, /IRL · Unranked/);
  assert.match(own.html, /data-change-annul/);
  own.click("[data-change-correct]");
  assert.deepEqual(own.calls, [["form", game.id]]);
  assert.doesNotMatch(renderDetail({ game }).html, /data-admin-recalculate-rating/);
  assert.doesNotMatch(renderDetail({ game, me: { id: 40 }, administrationContext: false }).html, /data-change-/);
  assert.doesNotMatch(renderDetail({ game: { ...game, sourceType: "tournament_match" }, administrationContext: false }).html, /data-change-/);
  for (const action of ["annul", "correct"]) {
    game.resultChange = { action, requestedBy: 11, result: action === "correct" ? { scores: {} } : null };
    const author = renderDetail({ game, administrationContext: false });
    const opponent = renderDetail({ game, me: { id: 22 }, administrationContext: false, locale: "ru" });
    assert.match(author.html, /data-change-withdraw/);
    assert.doesNotMatch(author.html, /data-change-approve|data-change-reject/);
    assert.match(opponent.html, /data-change-approve/);
    assert.match(opponent.html, /data-change-reject/);
    assert.match(opponent.html, action === "correct" ? /Принять исправление/ : /Отменить дубль/);
    assert.doesNotMatch(opponent.html, /data-change-withdraw/);
  }
});

test("public game details hide staff actions while preserving the admin's own player actions", () => {
  for (const sourceType of ["tournament_match", "team_match_game", "challenge"]) {
    for (const status of ["open", "pending_confirmation", "completed"]) {
      const game = gameFixture({ sourceType, status });
      const spectator = renderDetail({ game, me: { id: 33, isAdmin: true }, administrationContext: false });
      assert.doesNotMatch(spectator.html, /data-admin-|data-game-result=|data-game-review=/);
      const participant = renderDetail({ game, administrationContext: false });
      assert.doesNotMatch(participant.html, /data-admin-/);
      if (status === "open") assert.match(participant.html, /data-game-result=/);
    }
  }
});

for (const sourceType of ["tournament_match", "team_match_game", "challenge"]) {
  for (const status of ["open", "pending_confirmation", "completed"]) {
    test(`admin participant has one result editor: ${sourceType}, ${status}`, () => {
      const result = { scores: {} };
      const view = renderDetail({ game: gameFixture({ sourceType, status,
        result: status === "completed" ? result : null,
        pendingResult: status === "pending_confirmation" ? { submittedBy: 11, result } : null
      }) });
      assert.equal((view.html.match(/data-admin-edit-game=|data-game-result=/g) || []).length, 1);
      const completed = status === "completed";
      assert.doesNotMatch(view.html, completed ? /data-game-result=/ : /data-admin-edit-game=/);
      view.click(completed ? "[data-admin-edit-game]" : "[data-game-result]", { gameResult: "310" });
      assert.equal(view.calls.length, 1);
      assert.equal(view.calls[0][0], "form");
      assert.equal(view.calls[0][1], 310);
      assert.equal(view.calls[0][2]?.adminEdit, completed ? true : undefined,
        "an admin participant must not accidentally bypass the normal confirmation workflow");
      if (status === "completed") assert.match(view.html, /data-admin-recalculate-rating=/);
    });
  }
}

test("locked tournament results and archived challenges have no administrative editor", () => {
  for (const sourceType of ["tournament_match", "team_match_game", "challenge"]) {
    const game = gameFixture({ sourceType, status: "completed", result: { scores: {} } });
    if (sourceType === "challenge") game.players[0].hasProfile = false;
    else game.canEditResult = false;
    assert.doesNotMatch(renderDetail({ game }).html, /data-admin-edit-game=/);
  }
});

test("archived games show the recorded date and keep corrections in the archive", () => {
  for (const sourceType of ["tournament_match", "team_match_game"]) {
    const game = gameFixture({ sourceType, status: "completed", submittedAt: "2024-03-07T12:00:00Z",
      result: { historicalKey: "arc-1", scores: {} } });
    const { html } = renderDetail({ game });
    assert.doesNotMatch(html, /data-admin-edit-game|data-admin-recalculate-rating|data-game-result/);
    assert.match(html, /datetime="2024-03-07T12:00:00Z"/);
    assert.doesNotMatch(html, /2026-09-18/);
  }
});

test("admin outside the match retains the administrative editor", () => {
  for (const sourceType of ["tournament_match", "team_match_game", "challenge"]) {
    const view = renderDetail({ me: { id: 33, isAdmin: true }, game: gameFixture({ sourceType }) });
    assert.equal((view.html.match(/data-admin-edit-game=/g) || []).length, 1);
    assert.doesNotMatch(view.html, /data-game-result=|data-game-review=/);
    view.click("[data-admin-edit-game]");
    assert.equal(view.calls[0][2].adminEdit, true);
  }
});

test("ordinary tournament participant retains result entry without admin controls", () => {
  const view = renderDetail({ me: { id: 11, isAdmin: false } });
  assert.equal((view.html.match(/data-game-result=/g) || []).length, 1);
  assert.doesNotMatch(view.html, /data-admin-edit-game=/);
  view.click("[data-game-result]", { gameResult: "310" });
  assert.deepEqual(view.calls, [["form", 310]]);
});

test("spectators do not receive result controls", () => {
  const view = renderDetail({ me: { id: 33, isAdmin: false } });
  assert.doesNotMatch(view.html, /data-admin-edit-game=|data-game-result=|data-game-review=/);
});

for (const sourceType of ["challenge", "tournament_match"]) test(`pending ${sourceType} keeps author editing and opponent review`, () => {
  const game = gameFixture({ sourceType, status: "pending_confirmation",
    pendingResult: { submittedBy: 11, result: { scores: {} } } });
  const author = renderDetail({ game, me: { id: 11, isAdmin: false } });
  assert.match(author.html, /data-game-result=/);
  assert.equal(author.html.includes("data-exit-game="), sourceType === "challenge");
  const opponent = renderDetail({ game, me: { id: 22, isAdmin: false } });
  assert.match(opponent.html, /data-game-review=/);
  assert.doesNotMatch(opponent.html, /data-game-result=/);
  opponent.click("[data-game-review]", { gameReview: "310" });
  assert.deepEqual(opponent.calls, [["review", 310]]);
});

test("team captain can submit and review even when not playing this game", () => {
  for (const review of [false, true]) {
    const view = renderDetail({ me: { id: 33, isAdmin: false }, game: gameFixture({
      sourceType: "team_match_game", status: review ? "pending_confirmation" : "open",
      resultPermissions: { canSubmit: !review, canReview: review }
    }) });
    assert.match(view.html, new RegExp(review ? "data-game-review=" : "data-game-result="));
    assert.doesNotMatch(view.html, /data-admin-edit-game=/);
  }
});

test("player-reported team games offer review to the opponent or opposing captain", () => {
  for (const metadata of [{}, { submittedAs: "player", submittedRosterId: 10 }]) {
    const game = gameFixture({ sourceType: "team_match_game", status: "pending_confirmation",
      teamMatch: { rosterA: { id: 10, captainUserId: 33 }, rosterB: { id: 20, captainUserId: 44 } },
      pendingResult: { submittedBy: 11, result: { scores: {} }, ...metadata }
    });
    for (const id of [11, 22, 33, 44, 55]) {
      const view = renderDetail({ game, me: { id, isAdmin: false } });
      assert.equal(view.html.includes("data-game-review="), [22, 44].includes(id));
      assert.match(view.html, /Awaiting confirmation from the opponent or the opposing captain/);
    }
    game.teamMatch.rosterB.captainUserId = 22;
    const opponentCaptain = renderDetail({ game, me: { id: 22, isAdmin: false } });
    assert.match(opponentCaptain.html, /data-game-review=/);
  }
});

for (const locale of ["en", "ru"]) test(`pending team games name and escape the confirming team (${locale})`, () => {
  const dictionary = require(`../../public/i18n/${locale}.js`);
  const names = ["Alpha <team>", 'Beta & "team"'];
  for (const submittedBy of [11, 22, 33, 44]) {
    for (const playerMetadata of [
      { playerIds: [11, 22], players: [] },
      { players: [{ id: 101, userId: 11 }, { id: 102, userId: 22 }] }
    ]) {
      const captainReport = submittedBy > 22;
      const submittedRosterId = [11, 33].includes(submittedBy) ? 10 : 20;
      const game = gameFixture({ sourceType: "team_match_game", status: "pending_confirmation",
        ...playerMetadata,
        teamMatch: {
          rosterA: { id: 10, captainUserId: 33, teamName: names[0] },
          rosterB: { id: 20, captainUserId: 44, teamNameSnapshot: names[1] }
        },
        pendingResult: { submittedBy, submittedRosterId, submittedAs: captainReport ? "captain" : "player", result: { scores: {} } }
      });
      const team = names[submittedRosterId === 10 ? 1 : 0];
      const key = captainReport ? "teams.results.awaitingCaptainForTeam" : "teams.results.awaitingOpponentOrCaptainForTeam";
      const expected = dictionary[key].replace("{team}", team)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const view = renderDetail({ game, locale, me: { id: 55, isAdmin: false } });
      assert.ok(view.html.includes(expected), `expected ${expected} for submitter ${submittedBy}`);
      assert.doesNotMatch(view.html, /<team>/);
    }
  }
});

test("a captain's own pending game offers review to the opponent or opposing captain", () => {
  for (const submittedAs of [undefined, "player", "captain"]) {
    const game = gameFixture({ sourceType: "team_match_game", status: "pending_confirmation",
      teamMatch: { rosterA: { id: 10, captainUserId: 11 }, rosterB: { id: 20, captainUserId: 44 } },
      pendingResult: { submittedBy: 11, submittedAs, submittedRosterId: 10, result: { scores: {} } }
    });
    for (const id of [11, 22, 33, 44, 55]) {
      const view = renderDetail({ game, me: { id, isAdmin: false } });
      assert.equal(view.html.includes("data-game-review="), [22, 44].includes(id));
    }
  }
});

test("captain-reported team games still offer review only to the opposing captain", () => {
  const game = gameFixture({ sourceType: "team_match_game", status: "pending_confirmation",
    teamMatch: { rosterA: { id: 10, captainUserId: 33 }, rosterB: { id: 20, captainUserId: 44 } },
    pendingResult: { submittedBy: 33, submittedAs: "captain", submittedRosterId: 10, result: { scores: {} } }
  });
  for (const id of [11, 22, 33, 44, 55]) {
    const view = renderDetail({ game, me: { id, isAdmin: false } });
    assert.equal(view.html.includes("data-game-review="), id === 44);
    assert.match(view.html, /Awaiting confirmation from the opposing captain/);
  }
});

test("long tournament name appears once as text and navigation still works", () => {
  const game = gameFixture();
  const view = renderDetail({ game });
  assert.equal(view.html.split(game.tournament.name).length - 1, 1);
  assert.doesNotMatch(view.html, /class="profile-grid"|class="card metric-card"/);
  assert.match(view.html, /href="\/tournaments\/autumn2026"/);
  view.click("[data-detail-tournament-open]", { detailTournamentOpen: "autumn2026" });
  assert.equal(view.calls[0][0], "tournament");
  assert.equal(view.calls[0][1], "autumn2026");
  assert.equal(view.calls[0][2].tab, "matches");
  view.click("[data-back-games]");
  assert.equal(view.calls[1][0], "back");
});
