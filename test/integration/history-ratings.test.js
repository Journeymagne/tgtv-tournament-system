const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { poolOptions, resetSchemas } = require("../helpers/schema");
const { migrateThrough } = require("../helpers/migrate-through");
const { migrate } = require("../../src/db/migrate");
const { calculateElo } = require("../../src/domain/elo");
const { importHistory, rollbackHistory } = require("../../src/api/history-ratings");
const { recalculateTeamRatings } = require("../../src/api/team-tournaments");
const { recalculateCompletedGameRatings, listSeasonRatings } = require("../../src/api/rating-replay");
const games = require("../../src/db/repositories/games");
const { gameInSeason, seasons } = require("../../public/game-data");

let client, pool, players, teams;
const fixture = (winner, extra = {}) => ({
  key: "round-1-1", round: 1, reportedOutcome: winner,
  a: { entryId: "p", score: winner === "a" ? 14 : 9 },
  b: { entryId: "q", score: winner === "a" ? 9 : 14 }, ...extra
});
before(async () => {
  const url = new URL(poolOptions.connectionString);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname) && /test/.test(url.pathname));
  pool = new Pool(poolOptions);
  await resetSchemas(pool);
  await migrateThrough(pool, 184);
  client = await pool.connect();
  await client.query("BEGIN");
  players = (await client.query("INSERT INTO users(name,name_key,password_hash) VALUES ('Archive1','archive1','-'),('Archive2','archive2','-') RETURNING id")).rows;
  teams = (await client.query("INSERT INTO player_teams(slug,name,name_key) VALUES ('archive1','Archive1','archive1'),('archive2','Archive2','archive2') RETURNING id")).rows;
  await client.query("UPDATE users SET rating_irl=1111 WHERE id=$1", [players[0].id]);
  await client.query("UPDATE player_teams SET rating_tts=1234 WHERE id=$1", [teams[0].id]);
  await client.query("COMMIT");
  await migrate(pool);
  await client.query("BEGIN");
});
after(async () => {
  if (client) { await client.query("ROLLBACK"); client.release(); }
  await pool?.end();
});

function entrants(team = false) {
  return ["p", "q"].map((id, i) => ({ id, name: "Entry " + id, rank: i + 1,
    ...team ? { teamId: teams[i].id, members: [{ id, name: id, userId: players[i].id }] }
      : { userId: players[i].id, faction: "Kasrkin" } }));
}
async function ratings(table, id) {
  return (await client.query("SELECT * FROM " + table + " WHERE id=$1", [id])).rows[0];
}

test("the pre-replay baseline captures the ratings from version 184", async () => {
  assert.equal((await client.query("SELECT irl FROM history_before WHERE user_id=$1", [players[0].id])).rows[0].irl, 1111);
  assert.equal((await client.query("SELECT tts FROM history_team_before WHERE team_id=$1", [teams[0].id])).rows[0].tts, 1234);
});

test("late import replays the original timeline, keeps old seasons and counts cross-listed matches once", async () => {
  const [a] = players;
  const tg = { source: "thundergrounds", slug: "turbo4grand", name: "Grand Turbo", start: "2026-05-01T10:00:00Z",
    entries: entrants(), matches: [fixture("b")] };
  const ezl = { source: "ezl", gid: 654, name: "Autumn", start: "2024-11-01T12:00:00Z",
    entries: entrants(), matches: [fixture("a")] };
  const duplicate = { ...ezl, gid: 1392585344 };
  await importHistory(client, [tg]);
  const result = await importHistory(client, [duplicate, ezl, tg]);
  assert.equal(result.inserted.length, 1);
  assert.equal(result.skipped.length, 2);
  const actual = await ratings("users", a.id);
  const win = calculateElo(1000, 1000, 1).deltaA;
  const historical = await listSeasonRatings(client, { userId: a.id });
  assert.equal(historical.length, 2);
  assert.equal(historical.find(r => r.seasonId === "approved-ops-2025").end, 1000 - win);
  assert.equal(historical.find(r => r.seasonId === "approved-ops-2024").end, 1000 + win);
  const rows = (await client.query("SELECT g.*,t.season_id FROM games g JOIN tournament_matches m ON m.game_id=g.id JOIN tournaments t ON t.id=m.tournament_id WHERE $1=ANY(g.player_ids) ORDER BY g.submitted_at", [a.id])).rows;
  assert.deepEqual(rows.map(v => [v.venue_mode,v.season_id,v.approved_ops_id]), [
    ["irl","kt24-launch","approved-ops-2024"],["tts","2026-q2-dataslate","approved-ops-2025"]
  ]);
  assert.equal(rows[0].elo[a.id].before, 1000);
  assert.equal(rows[1].elo.combined[a.id].before, 1000);
  const game = await games.findById(client, rows[0].id);
  assert.deepEqual(seasons.filter(s => gameInSeason(game,s)).map(s=>s.id), ["kt24-launch"]);
  assert.equal((await importHistory(client, [tg, ezl])).inserted.length, 0);
  assert.equal((await ratings("users", a.id)).rating_combined, actual.rating_combined);
});

test("KT21 protocols survive replay without personal Elo, team Elo or faction rows, and 0:0 leaves review", async () => {
  await client.query("SAVEPOINT before_kt21");
  try {
    const old = { source:"ezl",gid:4301,name:"Previous edition",start:"2024-10-04T19:59:59Z",
      teams:true,teamSize:3,entries:entrants(true),matches:[fixture("a",{boards:[fixture("b",{key:"board1"})]})] };
    const zero = { source:"ezl",gid:4302,name:"Zero",start:"2024-11-08T10:00:00Z",entries:entrants(),
      matches:[fixture("draw",{a:{entryId:"p",score:0},b:{entryId:"q",score:0},checks:["invalid-table"]})] };
    const {inserted}=await importHistory(client,[old,zero]);
    // An older import or an administrator may have left the tournament ranked.
    await client.query("UPDATE tournaments SET rating_policy='ranked',team_rating_policy='ranked' WHERE id=$1",[inserted[0].id]);
    await recalculateCompletedGameRatings(client);
    await recalculateTeamRatings(client);
    const {rows:[board]}=await client.query(`SELECT m.team_elo,g.elo,g.result FROM tournament_team_matches m
      JOIN tournament_team_match_games x ON x.team_match_id=m.id JOIN games g ON g.id=x.game_id WHERE m.tournament_id=$1`,[inserted[0].id]);
    assert.equal(board.team_elo,null);
    assert.equal(board.elo,null);
    assert.equal(board.result.historicalNoStats,true);
    const profile=await require("../../src/api/player-teams").profileData(client,teams[0],null);
    assert.equal(profile.stats.team_matches,0);
    assert.equal(profile.stats.tournaments,0);
    assert.ok(profile.rosters.some(r=>r.tournamentId===inserted[0].id));
    const directory = require("../../src/api/history-directory");
    const read=(path)=>directory.routes.find(r=>r.path==="/api/history/"+path).handler({client,user:{isAdmin:true},query:new URLSearchParams()});
    const stats=await read("ratings");
    assert.equal(stats.factions.some(x=>x.seasonId.startsWith("kt21")),false);
    assert.equal((await read("admin")).held.some(m=>m.eventKey==="ezl-4302"),false);
    const {event}=await directory.archiveEvent({client,params:{key:"ezl-4302"}});
    assert.equal(event.matches[0].resultType,"technical_draw");
    assert.equal(event.matches[0].reportedOutcome,"draw");
    await assert.rejects(directory.resolveMatch({client,user:{isAdmin:true},body:{eventKey:"ezl-4301",ratedTeam:true}}),/редакции/);
  } finally { await client.query("ROLLBACK TO SAVEPOINT before_kt21"); }
});

test("team Elo follows the protocol TP, including a draw despite unequal VP", async () => {
  await client.query("SAVEPOINT team_tp");
  try {
    const entry = { source: "ezl", gid: 4303, name: "TP", start: "2025-02-01T12:00:00Z",
      teams: true, teamSize: 3, entries: entrants(true) };
    const a = { entryId: "p", score: 36, points: 6 }, b = { entryId: "q", score: 38, points: 3 };
    for (const tp of [6, 3]) {
      const matches = [fixture("b", { a: { ...a, points: tp }, b })];
      const { inserted: [row], held } = await importHistory(client, [{ ...entry, matches }], { replace: true });
      assert.deepEqual(held, []);
      await recalculateTeamRatings(client);
      const { rows: [m] } = await client.query("SELECT * FROM tournament_team_matches WHERE tournament_id=$1", [row.id]);
      assert.deepEqual([m.team_tournament_points_a, m.team_tournament_points_b, m.team_game_points_a, m.team_game_points_b],
        [tp, 3, 36, 38]);
      assert.equal(m.team_elo[teams[0].id].delta, tp === 6 ? calculateElo(1000, 1000, 1).deltaA : 0);
    }
  } finally { await client.query("ROLLBACK TO SAVEPOINT team_tp"); }
});

test("an archived solo event can become doubles, retaining bye points without rating the bye", async () => {
  await client.query("SAVEPOINT junior_bye");
  try {
    const event = {name:"Junior",source:"ezl",gid:613383594,start:"2025-11-23T12:00:00Z",entries:entrants(),matches:[fixture("a")]};
    const {inserted:[initial]}=await importHistory(client,[event]);
    const pair={...event,teams:true,teamSize:2,entries:entrants(true),matches:[fixture("a"),
      {key:"round-2",round:2,a:{entryId:"p",points:3,score:28},resultType:"bye"}]};
    await importHistory(client,[pair],{replace:true});
    const {rows}=await client.query(`SELECT m.team_elo,
      t.participant_mode,t.team_size FROM tournament_team_matches m JOIN tournaments t ON t.id=m.tournament_id
      WHERE m.tournament_id=$1 ORDER BY m.round_number`,[initial.id]);
    assert.equal(rows.length,1);
    assert.ok(rows[0].team_elo);
    assert.equal(rows[0].participant_mode,"team");
    assert.equal(rows[0].team_size,2);
    const {event:archive}=await require("../../src/api/history-directory").archiveEvent({client,params:{key:"ezl-613383594"}});
    const bye=archive.matches[1];
    assert.deepEqual([bye.heldReason,bye.a.points,bye.a.score],["bye",3,28]);
    const {inserted:[hog]}=await importHistory(client,[{...event,gid:953091542,name:"Hog",archiveOnly:true}]);
    assert.equal((await client.query("SELECT * FROM tournament_matches WHERE tournament_id=$1",[hog.id])).rowCount,0);
  } finally { await client.query("ROLLBACK TO SAVEPOINT junior_bye"); }
});

test("team Elo uses the event venue, only verified individual boards also affect players", async () => {
  const [a] = players;
  const initial = await ratings("users", a.id);
  const base = { teams: true, teamSize: 3, entries: entrants(true), start: "2025-03-09T13:00:00Z" };
  const result = await importHistory(client, [
    { ...base, name: "Team EZL", source: "ezl", gid: 1234, matches: [fixture("a")] },
    { ...base, name: "TGTT", source: "thundergrounds", slug: "tgtt2",
      matches: [fixture("b", { boards: [fixture("a", { key: "board-1" })] })] }
  ]);
  assert.equal(result.inserted.length, 2);
  const win = calculateElo(1000,1000,1).deltaA;
  const team = await ratings("player_teams", teams[0].id);
  assert.deepEqual([team.rating_irl, team.rating_tts], [1000 + win, 1000 - win]);
  const board = await listSeasonRatings(client, { userId: a.id, venueMode: "tts", seasonId: "approved-ops-2024" });
  assert.equal(board.length, 1);
  assert.equal(board[0].end, 1000 + win);
  await recalculateCompletedGameRatings(client);
  assert.deepEqual(await listSeasonRatings(client, { userId: a.id, venueMode: "tts", seasonId: "approved-ops-2024" }), board);
  await client.query("UPDATE tournaments SET rating_policy='unranked',team_rating_policy='unranked' WHERE id=ANY($1::int[])", [result.inserted.map(o=>o.id)]);
  await recalculateTeamRatings(client);
  await recalculateCompletedGameRatings(client);
  assert.equal((await ratings("users",a.id)).rating_tts,initial.rating_tts);
  const reset = await ratings("player_teams",teams[0].id);
  assert.deepEqual([reset.rating_irl,reset.rating_tts],[1000,1000]);
  await rollbackHistory(client, result.inserted.map(t => t.key));
  assert.equal((await client.query("SELECT count(*)::int n FROM games WHERE source_type='team_match_game' AND $1=ANY(player_ids)", [a.id])).rows[0].n, 0);
});

test("archive preserves original format, official TP, guest identities, held games and series", async () => {
  const entries = entrants();
  entries[0].points = 9;
  entries[1].userId = null;
  entries[1].name = entries[0].name;
  const event = { source: "thundergrounds", slug: "minore1", name: "Minor", start: "2025-01-19T12:00:00+04:00",
    entries, format: "Groups then Single Elimination", byeLabels: [["Group A", null, "Entry p"]],
    matches: [
      fixture("a", { stage: "group", group: "A", round: 1, checks: ["tiebreak"],
        a: { entryId: "p", score: 12, points: 5 }, b: { entryId: "q", score: 12, points: 0 } }),
      fixture("b", { key: "held", checks: ["placeholder"] }),
      fixture("a", { key: "bye", b: null }),
      fixture("b", { key: "series", stage: "final", checks: ["series"] }),
      fixture("b", { key: "detailed", stage: "final", checks: ["series"], boards: [
        fixture("a", { key: "game1" }), fixture("b", { key: "game2" })] })
    ] };
  const { inserted: [row] } = await importHistory(client, [event]);
  assert.equal(row.venueMode, "irl");
  const { rows: [{ payload }] } = await client.query("SELECT * FROM history_events WHERE tournament_id=$1", [row.id]);
  assert.equal(payload.format, event.format);
  assert.deepEqual(payload.byeLabels, event.byeLabels);
  assert.equal((await ratings("tournaments", row.id)).final_results[0].matchPoints, 9);
  assert.equal(payload.matches.length, 5);
  assert.equal(payload.matches[1].heldReason, "placeholder");
  const seats = (await client.query("SELECT * FROM history_entries WHERE tournament_id=$1 ORDER BY entry_id", [row.id])).rows;
  assert.deepEqual(seats.map(r => r.entry_id), ["p", "q"]);
  const { rows } = await client.query(`SELECT m.match_points,g.id,g.result,gp.faction_snapshot FROM tournament_matches m
    JOIN games g ON g.id=m.game_id JOIN game_participants gp ON gp.game_id=g.id AND gp.slot=1
    WHERE m.tournament_id=$1 ORDER BY g.id`, [row.id]);
  assert.deepEqual(rows.map(v => v.result.historicalKey), ["round-1-1", "series", "game1", "game2"]);
  assert.equal(rows[0].match_points[seats[0].participant_id], 5);
  assert.equal(rows[1].result.historicalSeries, true);
  assert.equal(rows[1].faction_snapshot, "");
  assert.equal(rows[1].result.scores[players[0].id].faction, "");
  assert.ok(rows[2].faction_snapshot);
  const corrected = { ...payload, entries: entrants(), matches: [fixture("b")] };
  const replaced = await importHistory(client, [corrected], { replace: true });
  assert.equal(replaced.inserted[0].id, row.id);
  assert.equal((await client.query("SELECT * FROM games WHERE id=ANY($1::int[])", [rows.map(g => g.id)])).rowCount, 0);
  assert.equal((await client.query("SELECT * FROM tournament_matches WHERE tournament_id=$1", [row.id])).rowCount, 1);
  await rollbackHistory(client, [row.key]);
  await rollbackHistory(client, [row.key]);
  assert.equal((await client.query("SELECT * FROM history_events WHERE tournament_id=$1", [row.id])).rowCount, 0);
  assert.equal((await client.query("SELECT * FROM tournaments WHERE id=$1", [row.id])).rowCount, 0);
});

test("proxies and partially resolved team boards use the source identities", async () => {
  const entries = entrants(true);
  entries[1].members[0] = { id: "q", name: "Sub", isProxy: true };
  const { inserted: [row] } = await importHistory(client, [{
    source: "ezl", gid: 202, name: "Pair", teams: true, teamSize: 2, start: "2025-04-07T00:00:00Z",
    entries, matches: [fixture(null, { boards: [fixture("a", { key: "single" })] })]
  }]);
  const { rows: [match] } = await client.query("SELECT * FROM tournament_team_matches WHERE tournament_id=$1", [row.id]);
  assert.equal(match.team_elo, null);
  const { rows } = await client.query(`SELECT p.is_proxy,e.entry_id FROM tournament_team_match_games l
    JOIN game_participants p ON p.game_id=l.game_id AND p.slot=2 JOIN history_entries e ON e.member_id=l.roster_b_member_id
    WHERE l.tournament_id=$1`, [row.id]);
  assert.deepEqual(rows, [{ is_proxy: true, entry_id: "q" }]);
});

test("independent policies preserve unknown scores and separate personal and team Elo", async () => {
  const event = { source: "ezl", gid: 203, name: "Policies", teams: true, teamSize: 2,
    start: "2025-05-01T13:00:00Z", entries: entrants(true), ratedTeam: false, factionStats: false,
    matches: [fixture("a", { boards: [fixture("a", { key: "winner", resultType: "winner_only",
      a: { entryId: "p", faction: "Kasrkin" }, b: { entryId: "q", faction: "Kasrkin" } })] })] };
  const { inserted: [row] } = await importHistory(client, [event]);
  const read = async () => (await client.query(`SELECT g.result,g.elo,m.team_elo
    FROM tournament_team_matches m JOIN tournament_team_match_games l ON l.team_match_id=m.id
    JOIN games g ON l.game_id=g.id WHERE m.tournament_id=$1`, [row.id])).rows[0];
  const first = await read();
  assert.equal(first.team_elo, null);
  assert.ok(first.elo);
  assert.equal(first.result.historicalNoStats, true);
  assert.deepEqual(first.result.scores[players[0].id], { total: null, faction: "" });
  await importHistory(client, [{ ...event, ratedTeam: true, ratedIndividual: false }], { replace: true });
  const second = await read();
  assert.equal(second.elo, null);
  assert.ok(second.team_elo);
  const revised = { ...event.matches[0], reportedOutcome: "b", verified: true, resultType: "played",
    a: { entryId: "p", score: 1, points: 2 }, b: { entryId: "q", score: 3, points: 0 } };
  await importHistory(client, [{ ...event, ratedTeam: true, matches: [revised] }], { replace: true });
  assert.ok((await read()).team_elo[teams[0].id].delta < 0, "an official correction supersedes the old points");
});

test("extended rosters keep every member, including substitutes with a known board", async () => {
  const entries = entrants(true);
  entries[0].members.push(...["x", "y", "z"].map(id => ({ id, name: id })));
  const { inserted: [row] } = await importHistory(client, [{
    source: "ezl", gid: 205, name: "Extended", teams: true, teamSize: 3, start: "2025-04-08T00:00:00Z",
    entries, matches: [fixture("a", { boards: [fixture("b", { key: "board", a: { entryId: "z", score: 7 } })] })]
  }]);
  assert.equal((await client.query("SELECT * FROM history_entries WHERE tournament_id=$1 AND member_id IS NOT NULL", [row.id])).rowCount, 5);
  const { rows } = await client.query(`SELECT e.entry_id FROM tournament_team_match_games l
    JOIN history_entries e ON e.member_id=l.roster_a_member_id WHERE l.tournament_id=$1`, [row.id]);
  assert.deepEqual(rows, [{ entry_id: "z" }]);
});

test("native tournament and game writes reject history, even for administrators, with no podium or notifications", async () => {
  const { authorize } = require("../../src/api/authorization");
  const handlers = require("../../src/api/tournaments");
  const routes = require("../../src/api/routes-tournaments");
  const admin = players[0];
  await client.query("UPDATE users SET is_admin=true WHERE id=$1", [admin.id]);
  const { inserted: [row] } = await importHistory(client, [{ source: "ezl", gid: 204, name: "Archive",
    start: "2025-06-06T12:00:00Z", entries: entrants(), matches: [fixture("a")] }]);
  const { rows: [match] } = await client.query("SELECT * FROM tournament_matches WHERE tournament_id=$1", [row.id]);
  for (const [method, path, user] of [
    ["POST", "/api/tournaments/:id/join", players[1]],
    ["DELETE", "/api/admin/tournaments/:id", admin],
    ["PATCH", "/api/admin/tournaments/:id", admin],
    ["POST", "/api/admin/tournaments/:id/standings/publish", admin],
    ["PATCH", "/api/admin/tournaments/:id/matches/:matchId/result", admin],
    ["POST", "/api/games/:id/result", players[1]],
    ["PATCH", "/api/admin/games/:id/result", admin]
  ]) {
    const route = routes.find(r => r.method === method && r.path === path);
    const id = path.includes("/games/") ? match.game_id : row.id;
    await assert.rejects(authorize({ client, route, params: { id }, user }), { status: 409 });
  }
  await assert.rejects(handlers.deleteAdmin({ client, user: admin, params: { id: row.id } }), { status: 409 });
  assert.equal((await client.query("SELECT * FROM achievements WHERE tournament_id=$1", [row.id])).rowCount, 0);
  assert.deepEqual(await require("../../src/notifications/tournament-source").listActive(client, admin.id), []);
  const view = await require("../../src/api/games").getOne({ client, params: { id: match.game_id }, user: { ...admin, isAdmin: true } });
  assert.equal(view.game.status, "completed");
  assert.ok(!view.game.canEditResult);
});

test("rollback only removes the requested archive and pending keys", async () => {
  const pending = { source: "ezl", gid: 206, name: "Undated", needsDate: true, entries: entrants(), matches: [fixture("a")] };
  const { stageHistory } = require("../../src/api/history-directory");
  await stageHistory(client, [pending, { ...pending, gid: 207 }]);
  const { rows: [native] } = await client.query(`INSERT INTO tournaments(slug,status,format)
    VALUES ('history-ezl-206','completed','swiss') RETURNING id`);
  const result = await rollbackHistory(client, ["ezl-206"]);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.pending, [{ key: "ezl-206" }]);
  assert.ok(await ratings("tournaments", native.id));
  assert.equal((await client.query("SELECT * FROM history_pending WHERE history_key='ezl-207'")).rowCount, 1);
});

test("only unreferenced archive-created teams disappear on replacement or rollback", async () => {
  const { stageHistory } = require("../../src/api/history-directory");
  const team = (id) => ({ id, name: "Club " + id, members: [] });
  const event = { source: "ezl", gid: 208, name: "Clubs", teams: true, teamSize: 3,
    start: "2025-07-01T09:00:00Z", entries: [team("p"), team("q"), team("audit")], matches: [fixture("a")] };
  const [ready, pending] = await stageHistory(client, [event, { ...event, gid: 209, needsDate: true, entries: [team("q")] }]);
  const [p, q, audited] = ready.entries.map(e => e.teamId);
  await client.query("INSERT INTO player_team_audit_events(team_id,event_type) VALUES ($1,'retained')", [audited]);
  await importHistory(client, [ready]);
  await importHistory(client, [{ ...ready, entries: [{ ...ready.entries[0], teamId: teams[0].id }, ready.entries[1]] }], { replace: true });
  assert.equal(await ratings("player_teams", p), undefined);
  assert.ok(await ratings("player_teams", audited));
  await rollbackHistory(client, [ready.key]);
  assert.ok(await ratings("player_teams", teams[0].id));
  assert.ok(await ratings("player_teams", q), "pending reference still needs this team");
  await rollbackHistory(client, [pending.key]);
  assert.equal(await ratings("player_teams", q), undefined);
});
