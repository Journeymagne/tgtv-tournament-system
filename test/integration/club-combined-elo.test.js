const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Pool}=require('pg');
const {poolOptions,resetSchemas}=require('../helpers/schema');
const {migrate}=require('../../src/db/migrate');
const {importHistory}=require('../../src/api/history-ratings');
const {recalculateTeamRatings}=require('../../src/api/team-tournaments');
const teamsRepo=require('../../src/db/repositories/player-teams');
const {calculateElo}=require('../../src/domain/elo');

test('mixed-venue club Elo replays chronologically and qualifies only after five meetings',async()=>{
 const pool=new Pool(poolOptions);await resetSchemas(pool);await migrate(pool);const c=await pool.connect();
 try{await c.query('BEGIN');
 const {rows:clubs}=await c.query("INSERT INTO player_teams(slug,name,name_key) VALUES ('alpha','Alpha','alpha'),('beta','Beta','beta'),('provisional','Provisional','provisional') RETURNING id");
 const [a,b,provisional]=clubs;
 const {rows:players}=await c.query("INSERT INTO users(name,name_key,password_hash) VALUES ('One','one','-'),('Two','two','-') RETURNING id");
 const entries=[a,b].map((team,i)=>({id:String(i),name:i?'Beta':'Alpha',teamId:team.id,members:[{id:'p'+i,name:'Player '+i,userId:players[i].id}]}));
 function event(i,venue,win){
  const fixture={key:'fixture',round:1,reportedOutcome:win?'a':'b',a:{entryId:'0',score:win?12:8},b:{entryId:'1',score:win?8:12}};
  return {source:'ezl',gid:890000+i,start:'2026-12-'+String(4+i).padStart(2,'0')+'T12:00:00Z',venueOverride:venue,name:'Mix '+i,teams:true,teamSize:3,entries,matches:[{...fixture,boards:[{...fixture,key:'board',a:{...fixture.a,entryId:'p0'},b:{...fixture.b,entryId:'p1'}}]}]};
 }
 const schedule=[['irl',true],['tts',true],['irl',true],['tts',false],['tts',true]];
 await importHistory(c,schedule.slice(0,4).map(([v,w],i)=>event(i,v,w)));
 assert.equal((await teamsRepo.listPage(c,new URLSearchParams(),'leaderboard')).teams.length,0);
 await importHistory(c,[event(4,'tts',true)]);
 let expected=1000;for(const [,w] of schedule)expected+=calculateElo(expected,2000-expected,w?1:0).deltaA;
 const profile=await teamsRepo.findById(c,a.id);
 assert.equal(profile.ratings.combined,expected);
 assert.notEqual(profile.ratings.combined,profile.ratings.irl+profile.ratings.tts-1000);
 const board=(await teamsRepo.listPage(c,new URLSearchParams('seasonStats=1'),'leaderboard')).teams;
 assert.deepEqual(board.map(t=>[t.id,t.rating,t.games,t.wins,t.losses]),[[a.id,expected,5,4,1],[b.id,2000-expected,5,1,4]]);
 assert.equal((await teamsRepo.listPage(c,new URLSearchParams('limit=1&page=2'),'leaderboard')).teams[0].id,b.id);
 assert.equal((await teamsRepo.listPage(c,new URLSearchParams('q=beta'),'leaderboard')).teams[0].rank,2);
 assert.equal((await teamsRepo.listPage(c,new URLSearchParams('sort=losses&direction=desc'),'leaderboard')).teams[0].id,b.id);
 assert.equal((await teamsRepo.listPage(c,new URLSearchParams('venue=tts'),'leaderboard')).teams.length,0);
 assert.equal((await teamsRepo.listPage(c,new URLSearchParams('venue=irl'),'leaderboard')).teams.length,0);
 assert.ok((await teamsRepo.listPage(c,new URLSearchParams(),'admin')).teams.some(t=>t.id===provisional.id));
 const {rows:before}=await c.query('SELECT id,team_elo FROM tournament_team_matches ORDER BY id');
 assert.ok(before.every(r=>r.team_elo.combined[a.id]));
 assert.equal(before.at(-1).team_elo.combined[a.id].after,expected);
 await recalculateTeamRatings(c);
 assert.deepEqual((await c.query('SELECT id,team_elo FROM tournament_team_matches ORDER BY id')).rows,before);
 const {routes}=require('../../src/api/history-directory');
 const ratings=await routes.find(r=>r.path==='/api/history/ratings').handler({client:c,query:new URLSearchParams('board=teams&venueMode=combined')});
 assert.deepEqual(ratings.teamHistory.filter(r=>r.teamId===a.id).map(r=>[r.venueMode,r.opening,r.end,r.games]),[['combined',1000,expected,5]]);
 const graph=await routes.find(r=>r.path==='/api/history/graph').handler({client:c,query:new URLSearchParams('teamId='+a.id)});
 assert.equal(graph.games.at(-1).combinedAfter,expected);
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
});
