const test = require("node:test");
const assert = require("node:assert/strict");
const { poolOptions, resetSchemas } = require("../helpers/schema");
const { startApiServer, createClient } = require("../helpers/client");
const { getPool, closePool, withTransaction, withClient } = require("../../src/db/pool");
const { migrate } = require("../../src/db/migrate");
const { createRouter } = require("../../src/http/router");
const { loadUserFromRequest } = require("../../src/api/auth");
const { stageHistory } = require("../../src/api/history-directory");
const { importHistory } = require("../../src/api/history-ratings");

let pool, server, admin, player, other, rival, anonymous;
const path = "/api/history/claims";
async function account(name, isAdmin = false) {
  const { rows: [user] } = await pool.query(`INSERT INTO users(name,name_key,password_hash,is_admin)
    VALUES ($1,lower($1),'-',$2) RETURNING id`, [name, isAdmin]);
  await pool.query("INSERT INTO sessions(token,user_id,expires_at) VALUES($1,$2,now()+interval '1 day')", [name,user.id]);
  return { ...user, http:createClient(server.baseUrl,{cookie:"sid="+name,"X-KT-Account":String(user.id)}) };
}
test.before(async () => {
  pool = getPool(poolOptions.connectionString);
  await resetSchemas(pool);
  await migrate(pool);
  server = await startApiServer(createRouter(require("../../src/api/routes-tournaments"),
    { withClient, withTransaction, loadUser:loadUserFromRequest }));
  admin = await account("Admin",true);
  player = await account("Player");
  other = await account("Other");
  rival = await account("Rival");
  anonymous = createClient(server.baseUrl);
});
test.after(async () => { await server?.close(); await closePool(); });
const archive = async actor => (await actor.http.get("/api/history")).body;
const review = (actor,id,status) => actor.http.post(path+"/"+id,{status,userId:other.id});
const store = events => withTransaction(async client => importHistory(client,await stageHistory(client,events),{replace:true}));
const match = {key:"r1",round:1,a:{entryId:"a",score:13},b:{entryId:"b",score:6},reportedOutcome:"a"};
function cup(gid, identityId, name) {
  return {source:"ezl",gid,start:"2025-10-20T00:00:00Z",name:"Cup "+gid,
    entries:[{id:"a",name,identityId,rank:1},{id:"b",name:"Rival",userId:rival.id,rank:2}],matches:[match]};
}
async function form(identityId) {
  const guest = (await archive(player)).players.find(p=>p.id===identityId);
  return {identityId,version:guest.claimVersion,note:"My original team",userId:other.id};
}

test("only an administrator can approve a player's own claim, linking all seats and replaying each season once",async () => {
  const solo = cup(11,"guest","Original");
  const team = {...cup(12,"guest","Alias"),teams:true,teamSize:3,start:"2024-11-20T00:00:00Z"};
  team.entries = team.entries.map(p=>({id:p.id,name:"Team "+p.name,rank:p.rank,members:[p]}));
  team.matches = [{...match,boards:[{...match,key:"board"}]}];
  await store([solo,team]);
  await pool.query(`INSERT INTO gamelog.game_notes(user_id,game_id,note,team)
    SELECT user_id,game_id,tournament_name,'Kasrkin' FROM tournaments.game_log_games WHERE user_id=$1`,[rival.id]);
  const request = await form("guest");
  assert.equal((await anonymous.post(path,request)).status,401);
  assert.equal((await rival.http.post(path,request)).status,409);
  assert.equal((await player.http.post(path,{...request,note:"x".repeat(501)})).status,400);
  const submissions = await Promise.all([player.http.post(path,request),player.http.post(path,request)]);
  assert.deepEqual(submissions.map(r=>r.status).sort(),[200,409]);
  const {id} = submissions.find(r=>r.status===200).body;
  assert.equal((await review(player,id,"approved")).status,403);
  assert.equal((await review(other,id,"declined")).status,403);
  assert.equal((await anonymous.get("/api/history")).body.claims,undefined);
  assert.deepEqual((await archive(other)).claims,{mine:[]});
  assert.equal((await archive(admin)).claims.pending[0].note,request.note);
  assert.equal((await archive(player)).claims.mine[0].status,"pending");
  const profile = async () => (await player.http.get("/api/users/"+player.id)).body;
  assert.equal((await profile()).recentGames.length,0);
  const competing = await other.http.post(path,request);
  assert.equal(competing.status,200);
  const decisions = await Promise.all([review(admin,id,"approved"),review(admin,id,"approved")]);
  assert.deepEqual(decisions.map(r=>r.status).sort(),[200,409]);
  assert.equal((await review(admin,competing.body.id,"approved")).status,409);
  assert.equal((await other.http.post(path,request)).status,409);
  assert.equal((await archive(other)).claims.mine[0].status,"declined");
  assert.equal((await archive(player)).claims.mine[0].status,"approved");
  assert.equal((await archive(admin)).claims.pending.length,0);
  assert.equal((await profile()).recentGames.length,2);
  const {rows:notes} = await pool.query(`SELECT n.user_id,n.note,n.team,g.tournament_name
    FROM gamelog.game_notes n JOIN tournaments.game_log_games g USING(user_id,game_id)`);
  assert.equal(notes.length,2);
  assert.ok(notes.every(n=>n.user_id===rival.id && n.note===n.tournament_name && n.team==="Kasrkin"));
  const ratings = (await anonymous.get("/api/history/ratings?board=players")).body.ratings;
  assert.deepEqual(ratings.filter(r=>r.userId===player.id).map(r=>[r.seasonId,r.games,r.end]),
    [["approved-ops-2024",1,1016],["approved-ops-2025",1,1016]]);
  await store([solo,team]);
  const guest = (await archive(player)).players.find(p=>p.id==="guest");
  assert.equal(guest.userId,player.id);
  assert.deepEqual(guest.aliases.sort(),["Alias","Original"]);
  assert.deepEqual(guest.places,{"ezl-11":{rank:1},"ezl-12":{rank:1,team:"Team Alias"}});
  const {rows} = await pool.query("SELECT payload FROM history_events");
  for (const {payload} of rows) {
    const fixture = payload.matches[0];
    assert.deepEqual([fixture.a.score,fixture.b.score,fixture.reportedOutcome],[13,6,"a"]);
  }
  assert.equal((await pool.query("SELECT actor_id FROM history_changes WHERE details->>'claimId'=$1",[String(id)])).rows[0].actor_id,admin.id);
});

test("declines and changed or unavailable identities leave tournament results untouched",async () => {
  const source = cup(13,"another","Old nick");
  await store([source,{...cup(14,"hidden","Not public"),needsDate:true}]);
  const request = await form("another");
  for (const identityId of ["hidden","unknown"]) {
    assert.equal((await player.http.post(path,{...request,identityId})).status,409);
  }
  const first = await player.http.post(path,request);
  assert.equal((await review(admin,first.body.id,"declined")).status,200);
  assert.equal((await review(admin,first.body.id,"approved")).status,409);
  const next = await player.http.post(path,request);
  assert.equal(next.status,200);
  await store([cup(13,"another","Replacement")]);
  assert.equal((await other.http.post(path,request)).status,409);
  assert.equal((await review(admin,next.body.id,"approved")).status,409);
  assert.equal((await archive(admin)).claims.pending[0].canApprove,false);
  assert.equal((await review(admin,next.body.id,"declined")).status,200);
  const guest = (await archive(player)).players.find(p=>p.id==="another");
  assert.deepEqual([guest.userId,guest.name],[null,"Replacement"]);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM history_changes WHERE label='Replacement'")).rows[0].n,0);
});

test("a manual link wins over pending requests, and proxies, teams and empty seats cannot be claimed",async () => {
  const source = cup(15,"manual","Guest");
  source.entries.push({id:"proxy",name:"Proxy",identityId:"proxy",isProxy:true},
    {id:"empty",name:"Empty",identityId:"empty",placeholder:true});
  await store([source]);
  const request = await form("manual");
  const {teams} = await archive(player);
  for (const identityId of ["proxy","empty",...teams.map(t=>t.id)]) {
    assert.equal((await player.http.post(path,{...request,identityId})).status,409);
  }
  const claim = await player.http.post(path,request);
  assert.equal(claim.status,200);
  assert.equal((await admin.http.post("/api/history/identity",{id:"manual",userId:other.id})).status,200);
  assert.equal((await review(admin,claim.body.id,"approved")).status,409);
  const current = await archive(player);
  assert.equal(current.players.find(p=>p.id==="manual").userId,other.id);
  assert.equal(current.claims.mine.find(c=>c.identityId==="manual").status,"declined");
});
