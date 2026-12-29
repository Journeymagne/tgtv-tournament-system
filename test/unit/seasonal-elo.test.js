const { test } = require("node:test");
const assert = require("node:assert/strict");
const { currentRatingSeason, ratingSeasons } = require("../../public/game-data");
const { replaySeasons } = require("../../src/api/rating-replay");

const users = [{ id: 1 }, { id: 2 }, { id: 3 }];
const game = (id, date, venueMode = "irl", winnerId = 1) => ({
  id, sourceType: "challenge", playerIds: [1, 2], venueMode,
  submittedAt: date, result: { winnerId }, elo: null
});

test("replaying a stored draw with zero Elo deltas schedules no database updates", () => {
  const at = "2026-12-10T12:00:00Z";
  const draw = game(1, at, "irl", null);
  const first = replaySeasons(users, [draw], [], at);
  const stored = JSON.parse(JSON.stringify(first.changes[0].elo));
  const second = replaySeasons(users, [{ ...draw, elo: stored }], [], at);
  assert.deepEqual(second.changes, []);
  assert.deepEqual(second.ratings, first.ratings);
});

test("pre-KT24 and zero-score draws lose stale Elo without affecting the first KT24 game", () => {
  const past = {...game(1,"2024-10-04T19:59:59Z"),elo:{1:{after:1040}}};
  const zero = {...game(2,"2024-10-04T20:00:00Z"),elo:{1:{after:1010}},
    result:{winnerId:null,scores:{1:{total:0},2:{total:0}}}};
  const replay=replaySeasons(users,[past,zero,game(3,"2024-10-04T20:01:00Z")],[],"2024-10-05T08:00:00Z");
  assert.deepEqual(replay.changes.slice(0,2),[{id:1,elo:null},{id:2,elo:null}]);
  assert.equal(replay.ratings.irl.get(1),1016);
  assert.equal(replay.ratings.combined.get(1),1016);
});

test("every Approved Ops release resets TTS, IRL and combined, including inactive players", () => {
  for (const [i, period] of ratingSeasons.entries()) {
    if (!i) continue;
    const start = Date.parse(period.startsAt);
    assert.equal(currentRatingSeason(start - 1).id, ratingSeasons[i - 1].id);
    assert.equal(currentRatingSeason(start).id, period.id);
    const before = [game(1, start - 2), game(2, start - 1, "tts")];
    const empty = replaySeasons(users, before, [], start);
    for (const map of Object.values(empty.ratings)) assert.deepEqual([...map.values()], [1000, 1000, 1000]);
    const after = game(3, start, "tts", 2);
    after.approvedOpsId = "approved-ops-2025";
    const replay = replaySeasons(users, [after, ...before], [], start);
    if (period.id === "approved-ops-2023") {
      assert.deepEqual(replay.changes, []);
      continue;
    }
    if (period.id === "approved-ops-2024") assert.equal(replay.changes.length, 1);
    else assert.equal(replay.changes[1].elo.combined[1].before, 1016);
    assert.equal(replay.changes.at(-1).elo.combined[1].before, 1000);
    assert.equal(replay.ratings.tts.get(1), 984);
    assert.equal(replay.ratings.irl.get(1), 1000);
    assert.equal(replay.ratings.combined.get(1), 984);
  }
});

test("balance updates, chosen deck and separate tournament seasons do not reset Elo", () => {
  const first = game(2, "2026-04-28T20:00:00Z");
  const last = { ...game(1, "2026-11-15T18:00:00+04:00"),
    sourceType: "team_match_game", approvedOpsId: "approved-ops-2026", ratingPolicy: "ranked" };
  const { ratings, changes } = replaySeasons(users, [last, first], [], last.submittedAt);
  assert.equal(changes[1].elo[1].before, 1016);
  assert.equal(ratings.irl.get(1), 1031);
  assert.equal(ratings.combined.get(1), 1031);
  assert.equal(ratings.tts.get(1), 1000);
});

test("archived guest snapshots survive replay and stable event keys break ties across reimports", () => {
  const at = "2025-09-28T10:00:00Z";
  const old = { ...game(1, at), elo: { legacy: 7 }, playerIds: [],
    ratingParticipants: [{ userId: null, resultKey: -1 }, { userId: null, resultKey: -2 }] };
  const early = { ...game(10, at), historyKey: "ezl-12" };
  const late = { ...game(5, at, "irl", 2), historyKey: "tg-12" };
  const { changes } = replaySeasons(users, [late, old, early], [], at);
  assert.deepEqual(changes.map(item => item.id), [10, 5]);
  assert.equal(changes[1].elo.combined[1].before, 1016);
  assert.deepEqual(old.elo, { legacy: 7 });
});

test("only verified ranked boards affect real players, applying dated administration changes once", () => {
  const at = "2025-01-15T12:00:00Z";
  const board = { ...game(7, at), sourceType: "team_match_game", ratingPolicy: "ranked",
    ratingParticipants: [{ userId: 1, resultKey: 1 }, { userId: null, resultKey: -2 }] };
  const games = [board, { ...board, id: 8, ratingPolicy: "unranked" },
    { ...board, id: 9, result: { technical: true } }];
  const overrides = [{ adjustment: true, userId: 1, submittedAt: "2025-01-01T00:00:00Z", venueMode: "irl", after: 1200 }];
  const { ratings, changes } = replaySeasons(users, games, overrides, at);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].elo[1].before, 1200);
  assert.equal(changes[0].elo[-2].fixed, true);
  assert.equal(ratings.combined.get(1), 1016);
  assert.equal(ratings.irl.get(1), 1208);
  assert.equal(ratings.irl.get(2), 1000);
  const second = replaySeasons(users, [{ ...board, elo: changes[0].elo }], overrides, at);
  assert.deepEqual(second.changes, []);
  assert.deepEqual(second.ratings, ratings);
});

 test("AO 2026 begins on the Companion release at midnight in Yerevan", () => {
   assert.equal(currentRatingSeason("2026-12-02T19:59:59Z").id, "approved-ops-2025");
   assert.equal(currentRatingSeason("2026-12-02T20:00:00Z").id, "approved-ops-2026");
   const replay=replaySeasons(users,[game(1,"2026-12-02T19:59:59Z"),game(2,"2026-12-02T20:00:00Z"),game(3,"2026-12-10T12:00:00Z")],[],"2026-12-24T00:00:00Z");
   assert.equal(replay.changes[1].elo[1].before,1000);
   assert.equal(replay.changes[2].elo[1].before,1016);
   assert.equal(replay.ratings.irl.get(1),1031);
 });