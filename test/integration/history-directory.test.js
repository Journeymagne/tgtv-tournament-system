const { test } = require('node:test');
const assert = require('node:assert/strict');
const {Pool} = require('pg');
const {poolOptions}=require('../helpers/schema');
const {migrate}=require('../../src/db/migrate');
const {stageHistory, editIdentity, resolveMatch, archiveList, archiveEvent}=require('../../src/api/history-directory');
const {importHistory}=require('../../src/api/history-ratings');

test('the same team uses its existing profile across sources and separate imports', async () => {
  const pool=new Pool(poolOptions);
  await require('../helpers/schema').resetSchemas(pool);
  await migrate(pool);
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const {rows:[club]}=await client.query("INSERT INTO player_teams(slug,name,name_key) VALUES('fresh-meat','Fresh Meat','fresh meat') RETURNING id");
    const event=(gid, name, guest)=>({source:'ezl',gid,start:'2025-05-13T12:00:00Z',name:'Cup '+gid,teams:true,teamSize:3,
      entries:[{id:'home'+gid,name,members:[]},{id:'away'+gid,name:guest,members:[]}],matches:[]});
    const first=event(811,' Fresh   MEAT ','Club X');
    const second={...event(812,'fresh meat','club x'),source:'thundergrounds',slug:'test-cup'};
    const [a,b]=await stageHistory(client,[first,second]);
    assert.equal(a.entries[0].teamId,club.id);
    assert.equal(b.entries[0].teamId,club.id);
    assert.equal(a.entries[1].teamId,b.entries[1].teamId);
    assert.equal(a.entries[1].identityId,b.entries[1].identityId);
    await importHistory(client,[a,b]);
    const [later]=await stageHistory(client,[event(813,'Fresh meat','CLUB X')]);
    assert.equal(later.entries[1].teamId,a.entries[1].teamId);
    const directory=await archiveList({client,query:new URLSearchParams('section=teams&scope=all')});
    assert.equal(directory.teams.length,2);
    const profile=await require('../../src/api/player-teams').get({client,params:{slug:'fresh-meat'},query:new URLSearchParams()});
    assert.deepEqual(profile.rosters.map(r=>r.tournament.historyKey).sort(),[a.key,b.key].sort());
    assert.ok(profile.rosters.every(r=>r.tournament.historyIdentity===a.entries[0].identityId));
    const protocol=await archiveEvent({client,params:{key:a.key}});
    assert.equal(protocol.event.entries[0].teamSlug,'fresh-meat');
    assert.deepEqual(directory.teams.find(t=>t.id===club.id).events.map(e=>e.teamName).sort(),[' Fresh   MEAT ','fresh meat']);
    assert.equal((await client.query("SELECT * FROM player_team_memberships")).rowCount,0);
    assert.equal((await client.query("SELECT * FROM player_teams")).rowCount,2);
    const distinct=await stageHistory(client,[event(814,'Fresh Meat II','Club X')]);
    assert.notEqual(distinct[0].entries[0].teamId,club.id);
    await assert.rejects(stageHistory(client,[event(815,'Fresh Meat','fresh meat')]),/уже есть в турнире/);
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});

test('the archive gives every participant the place from the official table',async()=>{
  const pool=new Pool(poolOptions);
  await require('../helpers/schema').resetSchemas(pool);
  await migrate(pool);
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const start='2025-10-01T00:00:00Z';
    const seat=(id,rank)=>({id,name:id,rank,identityId:'p-'+id});
    await importHistory(client,await stageHistory(client,[
      {source:'ezl',gid:71,name:'Swiss',start,entries:[seat('ann',1),seat('bob',2),seat('cat',2),{id:'dan',name:'dan',identityId:'p-dan'}],matches:[]},
      {source:'thundergrounds',slug:'groups',name:'Groups',start,entries:[seat('ann',3),{id:'bob',name:'bob',identityId:'p-bob'}],matches:[],
        standings:[{stage:'group',group:'Group B',rank:'1',entryId:'ann'},{stage:'group',group:'Group B',rank:'5',entryId:'bob'}]},
      {source:'ezl',gid:72,name:'Teams',start,teams:true,teamSize:2,matches:[],
        entries:[{id:'red',name:'Red',rank:4,members:[seat('ann'),seat('cat')]}]}
    ]));
    const {events,players}=await archiveList({client});
    const key=name=>events.find(e=>e.name===name).key;
    const places=id=>players.find(p=>p.id==='p-'+id).places;
    assert.deepEqual(places('ann'),{[key('Swiss')]:{rank:1},[key('Groups')]:{rank:3},[key('Teams')]:{rank:4,team:'Red'}});
    assert.deepEqual(places('bob'),{[key('Swiss')]:{rank:2},[key('Groups')]:{rank:5,group:'Group B'}});
    assert.deepEqual(places('cat'),{[key('Swiss')]:{rank:2},[key('Teams')]:{rank:4,team:'Red'}});
    assert.deepEqual(places('dan'),{});
  }finally{await client.query('ROLLBACK');client.release();await pool.end();}
});

test('merging teams awaiting an event date removes only the unused historical roster',async()=>{
  const pool=new Pool(poolOptions);
  await require('../helpers/schema').resetSchemas(pool);
  await migrate(pool);
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const {rows:[user]}=await client.query("INSERT INTO users(name,name_key,password_hash,is_admin) VALUES('Host','host','-',true) RETURNING id,is_admin AS \"isAdmin\"");
    await stageHistory(client,[1,2].map(gid=>({source:'ezl',gid,name:'Pending '+gid,teams:true,
      needsDate:true,entries:[{id:'club'+gid,name:'Club '+gid,members:[]}],matches:[]})));
    const {teams}=await archiveList({client,user});
    const from=teams.find(t=>t.name==='Club 1'), to=teams.find(t=>t.name==='Club 2');
    await editIdentity({client,user,body:{id:from.id,mergeInto:to.id}});
    assert.deepEqual((await client.query("SELECT id FROM player_teams WHERE id=ANY($1::int[])",[[from.teamId,to.teamId]])).rows,[{id:to.teamId}]);
    const {teams:[merged]}=await archiveList({client,user});
    assert.deepEqual(merged.eventKeys.sort(),['ezl-1','ezl-2']);
  }finally{await client.query('ROLLBACK');client.release();await pool.end();}
});

test('guest linking changes the historical game, prevents duplicate seats, and can be undone', async()=>{
  const db=new URL(poolOptions.connectionString);
  assert.ok(/test/.test(db.pathname) && ['localhost','127.0.0.1'].includes(db.hostname));
  const pool = new Pool(poolOptions);
  const client = await pool.connect();
  try {
    await require('../helpers/schema').resetSchemas(pool);
    await migrate(pool);
    await client.query('BEGIN');
    const {rows:[user,b]}=await client.query("INSERT INTO users(name,name_key,password_hash,is_admin) VALUES ('TestArchiveA','testarchivea','-',true),('TestArchiveB','testarchiveb','-',false) RETURNING id,is_admin AS \"isAdmin\"");
    const input=[{name:'Archive',source:'ezl',gid:66503,start:'2025-10-01T00:00:00Z',
      entries:[{id:'a',name:'Guest'},{id:'b',name:'Registered',userId:b.id}],
      matches:[{key:'m',round:1,a:{entryId:'a',score:5},b:{entryId:'b',score:2},reportedOutcome:'a'}]}];
    const prepared=await stageHistory(client,input);
    await importHistory(client,prepared);
    const key='ezl-66503';
    const guest=(await archiveList({client})).players.find(p=>p.name==='Guest');
    const update=userId=>editIdentity({client,user,body:{id:guest.id,userId}});
    const participants=async()=> (await client.query("SELECT p.user_id FROM tournament_participants p JOIN tournaments t ON t.id=p.tournament_id WHERE t.history_key='ezl-66503' AND display_name='Guest'")).rows[0].user_id;
    await assert.rejects(update(b.id),/duplicate|уже/iu);
    await update(user.id);
    assert.equal(await participants(),user.id);
    const graph=require('../../src/api/history-directory').routes.find(r=>r.path==='/api/history/graph').handler;
    const timeline=()=>graph({client,query:new URLSearchParams({userId:user.id})});
    const {games:[game]}=await timeline();
    assert.deepEqual([game.before,game.after,game.combinedAfter,game.venueMode,game.seasonId],
      [1000,1016,1016,'irl','approved-ops-2025']);
    await update(null);
    assert.deepEqual((await timeline()).games,[]);
    assert.equal(await participants(),null);
    await assert.rejects(editIdentity({client,user:b,body:{id:guest.id,userId:user.id}}),/admin/i);
    await resolveMatch({client,user,body:{eventKey:key,key:'m',reportedOutcome:'technical'}});
    const {event}=await archiveEvent({client,params:{key}});
    assert.ok(event.matches[0].heldReason);
    const leaderboard=await require('../../src/api/history-directory').routes.find(r=>r.path==='/api/history/ratings')
      .handler({client,query:new URLSearchParams('venueMode=irl'),user:b});
    assert.deepEqual(leaderboard.before,[]);
    assert.equal(leaderboard.ratings.some(r=>r.userId===user.id),false);
    assert.equal((await client.query("SELECT COUNT(*)::int AS n FROM tournament_matches m JOIN tournaments t ON t.id=m.tournament_id WHERE t.history_key='ezl-66503' AND game_id IS NOT NULL")).rows[0].n,0);
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});
test('source replacement preserves a reviewed identity and match',async()=>{
  const pool=new Pool(poolOptions);
  await require('../helpers/schema').resetSchemas(pool);
  await migrate(pool);
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const {rows:[user]}=await client.query("INSERT INTO users(name,name_key,password_hash,is_admin) VALUES('Host','host','-',true) RETURNING id,is_admin AS \"isAdmin\"");
    const source=[1,2].map(gid=>({source:'ezl',gid,name:'Event '+gid,start:'2025-10-20T00:00:00Z',
      entries:[{id:'p'+gid,name:'Nick '+gid},{id:'q'+gid,name:'Rival '+gid}],
      matches:[{key:'r1',round:1,reportedOutcome:'a',a:{entryId:'p'+gid,score:13},b:{entryId:'q'+gid,score:6}}]}));
    await importHistory(client,await stageHistory(client,structuredClone(source)));
    const {players}=await archiveList({client});
    const guest=n=>players.find(p=>p.name==='Nick '+n).id;
    await editIdentity({client,user,body:{id:guest(2),userId:user.id}});
    await editIdentity({client,user,body:{id:guest(1),mergeInto:guest(2)}});
    await resolveMatch({client,user,body:{eventKey:'ezl-1',key:'r1',resultType:'played',reportedOutcome:'b',scoreA:7,scoreB:18}});
    await importHistory(client,await stageHistory(client,source),{replace:true});
    const {event}=await archiveEvent({client,params:{key:'ezl-1'}});
    assert.equal(event.entries[0].identityId,guest(2));
    assert.equal(event.entries[0].userId,user.id);
    assert.equal(event.matches[0].b.score,18);
  }finally{await client.query('ROLLBACK');client.release();await pool.end();}
});
test('reviewed lineups of one historical club retain distinct seats and can be reimported', async()=>{
  const pool=new Pool(poolOptions);
  await require('../helpers/schema').resetSchemas(pool);
  await migrate(pool);
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const {rows:[club]}=await client.query("INSERT INTO player_teams(slug,name,name_key) VALUES('reviewed-shared-club','Reviewed shared club','reviewed shared club') RETURNING id");
    const source={source:'ezl',gid:812345,start:'2025-11-10T12:00:00Z',name:'Shared club archive',teams:true,teamSize:3,
      entries:[{id:'first',name:'Lineup A',rank:1,members:[],teamId:club.id,identityId:'shared-club',bindingReviewed:true,sharedClubReviewed:true},
        {id:'second',name:'Lineup B',rank:3,members:[],teamId:club.id,identityId:'shared-club',bindingReviewed:true,sharedClubReviewed:true}],matches:[]};
    const unreviewed=structuredClone(source);
    delete unreviewed.entries[1].sharedClubReviewed;
    await assert.rejects(stageHistory(client,[unreviewed]));
    const [ready]=await stageHistory(client,[source]);
    const {inserted}=await importHistory(client,[ready]);
    assert.equal(inserted.length,1);
    const rosterQuery=()=>client.query("SELECT name,team_id,final_place FROM tournament_team_rosters WHERE tournament_id=$1 ORDER BY seed",[inserted[0].id]);
    assert.deepEqual((await rosterQuery()).rows,[{name:'Lineup A',team_id:club.id,final_place:1},{name:'Lineup B',team_id:club.id,final_place:3}]);
    const refreshed=structuredClone(source);
    for(const entry of refreshed.entries){delete entry.bindingReviewed;delete entry.sharedClubReviewed;delete entry.identityId;delete entry.teamId;}
    const [reviewed]=await stageHistory(client,[refreshed]);
    assert.ok(reviewed.entries.every(e=>e.sharedClubReviewed&&e.teamId===club.id));
    await importHistory(client,[reviewed],{replace:true});
    assert.deepEqual((await rosterQuery()).rows,[{name:'Lineup A',team_id:club.id,final_place:1},{name:'Lineup B',team_id:club.id,final_place:3}]);
  }finally{await client.query('ROLLBACK');client.release();await pool.end();}
});
