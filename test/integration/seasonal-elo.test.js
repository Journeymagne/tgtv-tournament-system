const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { poolOptions } = require("../helpers/schema");
const { migrate } = require("../../src/db/migrate");
const games = require("../../src/db/repositories/games");
const users = require("../../src/db/repositories/users");
const { importHistory, rollbackHistory } = require("../../src/api/history-ratings");
const { recalculateCompletedGameRatings, listSeasonRatings } = require("../../src/api/rating-replay");
const { recalculateTeamRatings } = require("../../src/api/team-tournaments");

test("native and historical boards reset personal Elo while team Elo crosses releases once", async t => {
  const url = new URL(poolOptions.connectionString);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname) && /test/.test(url.pathname));
  const pool = new Pool(poolOptions);
  const client = await pool.connect();
  try {
    await migrate(pool);
    await client.query("BEGIN");
    const { rows: players } = await client.query(`INSERT INTO users(name,name_key,password_hash)
      VALUES ('SeasonA','seasona','-'), ('SeasonB','seasonb','-') RETURNING id`);
    const { rows: teams } = await client.query(`INSERT INTO player_teams(slug,name,name_key)
      VALUES ('season-a','Season A','season a'), ('season-b','Season B','season b') RETURNING id`);
    const entries = ["a","b"].map((id,i) => ({ id, name: "Season " + id, teamId: teams[i].id,
      members: [{ id, name: "Player " + id, userId: players[i].id }] }));
    const fixture = { key: "first", round: 1, reportedOutcome: "a",
      a: { entryId: "a", score: 11 }, b: { entryId: "b", score: 10 } };
    const teamCup = (gid, start) => ({ source: "ezl", gid, start, teams: true, teamSize: 3,
      name: "Cup " + gid, entries, matches: [{ ...fixture, boards: [{ ...fixture, key: "single" }] }] });
    const old = teamCup(7101, "2025-09-19T19:59:59Z");
    const fresh = teamCup(7102, "2025-09-19T20:00:00Z");
    const userId = players[0].id;
    const native = await games.insert(client, { playerIds: players.map(p => p.id), venueMode: "tts" });
    await games.saveFinalResult(client, native.id, { result: { winnerId: userId }, elo: null });
    await client.query("UPDATE games SET submitted_at='2025-09-20T12:00:00Z' WHERE id=$1", [native.id]);
    await importHistory(client, [fresh]);
    await importHistory(client, [old]);
    const score = async () => (await client.query("SELECT rating_irl FROM player_teams WHERE id=$1",
      [teams[0].id])).rows[0].rating_irl;
    assert.equal(await score(), 1031);
    const { archiveList, routes } = require("../../src/api/history-directory");
    const { teams: archived } = await archiveList({ client, query: new URLSearchParams({ section: "teams" }) });
    const appearances = archived.find(team => team.id === teams[0].id).events;
    assert.deepEqual(appearances.map(e => e.name).sort(), ["Cup 7101", "Cup 7102"]);
    assert.deepEqual(appearances[0].members, ["Player a"]);
    const ratings = routes.find(r => r.path === "/api/history/ratings").handler;
    const boardFor = board => ratings({ client, user: { isAdmin: true }, query: new URLSearchParams({ board }) });
    await client.query("UPDATE users SET avatar_version='avatar1' WHERE id=$1", [userId]);
    await client.query("UPDATE player_teams SET logo_data='data:image/png;base64,AA==' WHERE id=$1", [teams[0].id]);
    const teamSeason = await boardFor("teams");
    const live = async (team, options = {}) => {
      const query = new URLSearchParams({ q: "season", seasonStats: "1", ...options });
      if (team) return (await require("../../src/api/player-teams").leaderboard({ client, query })).teams;
      return (await require("../../src/api/users").list({ client, query })).users;
    };
    assert.deepEqual(Object.keys(teamSeason).sort(), ["seasons", "teamHistory"]);
    assert.deepEqual(teamSeason.teamHistory.filter(t => t.teamId === teams[0].id).map(t => [t.seasonId, t.opening, t.end]),
      [["approved-ops-2024", 1000, 1016], ["approved-ops-2025", 1016, 1031]]);
    const outcomes = row => [row.games, row.wins, row.losses, row.draws];
    for (const row of teamSeason.teamHistory) {
      assert.deepEqual(outcomes(row), row.teamId === teams[0].id ? [1, 1, 0, 0] : [1, 0, 1, 0]);
    }
    const personal = await boardFor("players");
    const asOf = t.mock.method(Date, "now", () => Date.parse("2025-10-01"));
    const liveTeam = (await live(true)).find(row => row.id === teams[0].id);
    const livePlayer = (await live(false)).find(row => row.id === userId);
    assert.match(liveTeam.logoData, /^\/api\/team-logos\//);
    assert.equal(teamSeason.teamHistory.find(r => r.teamId === liveTeam.id).logoData, liveTeam.logoData);
    assert.equal(livePlayer.avatarUrl, `/api/users/${userId}/avatar?v=avatar1`);
    assert.equal(personal.ratings.find(r => r.userId === userId).avatarUrl, livePlayer.avatarUrl);
    assert.deepEqual(outcomes(liveTeam), [1, 1, 0, 0]);
    assert.deepEqual(outcomes(livePlayer), [2, 2, 0, 0]);
    assert.deepEqual(outcomes((await live(false, { venue: "tts" })).find(r => r.id === userId)), [1, 1, 0, 0]);
    assert.deepEqual(outcomes((await live(true, { venue: "tts" })).find(r => r.id === teams[0].id)), [0, 0, 0, 0]);
    for (const team of [true, false]) {
      const [winner, loser] = team ? teams : players;
      const byLoss = await live(team, { sort: "losses", direction: "desc", limit: 1 });
      assert.equal(byLoss[0].id, loser.id);
      const page2 = await live(team, { sort: "winRate", direction: "asc", limit: 1, page: 2 });
      assert.equal(page2[0].id, winner.id);
      assert.equal(page2[0].rank, team ? liveTeam.rank : livePlayer.rank);
    }
    assert.deepEqual(Object.keys(personal).sort(), ["ratings", "seasons"]);
    assert.equal(personal.ratings.find(p => p.userId === userId && p.seasonId === "approved-ops-2025").end, 1031);
    assert.deepEqual(outcomes(personal.ratings.find(p => p.userId === players[1].id && p.seasonId === "approved-ops-2025")), [2, 0, 2, 0]);
    await client.query("SAVEPOINT season_draw");
    await client.query("UPDATE tournament_team_matches SET team_tournament_points_a=1, team_tournament_points_b=1");
    await client.query("UPDATE games SET result=jsonb_set(result, '{winnerId}', 'null') WHERE id=$1", [native.id]);
    await recalculateTeamRatings(client);
    await recalculateCompletedGameRatings(client, { asOf: "2025-10-01" });
    for (const row of (await boardFor("teams")).teamHistory) assert.deepEqual(outcomes(row), [1, 0, 0, 1]);
    const drawn = await listSeasonRatings(client, { userId, seasonId: "approved-ops-2025" });
    assert.deepEqual(outcomes(drawn[0]), [2, 1, 0, 1]);
    assert.deepEqual(outcomes((await live(false)).find(r => r.id === userId)), [2, 1, 0, 1]);
    assert.deepEqual(outcomes((await live(true)).find(r => r.id === teams[0].id)), [1, 0, 0, 1]);
    await client.query("ROLLBACK TO SAVEPOINT season_draw");
    asOf.mock.mockImplementation(() => Date.parse("2026-12-19"));
    assert.deepEqual(outcomes((await live(false)).find(r => r.id === userId)), [0, 0, 0, 0]);
    const carried = (await live(true)).find(r => r.id === teams[0].id);
    assert.deepEqual(outcomes(carried), [0, 0, 0, 0]);
    assert.equal(carried.rating, 1031);
    asOf.mock.restore();
    const verify = async () => {
      await recalculateCompletedGameRatings(client, { asOf: "2025-10-01" });
      assert.deepEqual((await users.findById(client, userId)).ratings, { tts: 1016, irl: 1016, combined: 1031 });
      const board = await games.findById(client, native.id);
      assert.equal(board.elo[userId].before, 1000);
      assert.equal(board.elo.combined[userId].before, 1016);
      assert.deepEqual(await listSeasonRatings(client, { userId, seasonId: "approved-ops-2025" }), [{
        userId, seasonId: "approved-ops-2025", venueMode: "combined", opening: 1000, peak: 1031, end: 1031, games: 2,
        wins: 2, losses: 0, draws: 0
      }]);
      await recalculateCompletedGameRatings(client, { asOf: "2026-12-19" });
      assert.deepEqual((await users.findById(client, userId)).ratings, { tts: 1000, irl: 1000, combined: 1000 });
      await recalculateTeamRatings(client);
    };
    await verify();
    assert.equal(await score(), 1031);
    await rollbackHistory(client, ["ezl-7101"]);
    await verify();
    assert.equal(await score(), 1016);
    await client.query(`UPDATE tournament_team_matches SET resolution='forfeit'
      WHERE tournament_id=(SELECT id FROM tournaments WHERE history_key='ezl-7102')`);
    await recalculateTeamRatings(client);
    assert.equal(await score(), 1000);
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
