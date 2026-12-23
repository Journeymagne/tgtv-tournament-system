const test = require('node:test');
const assert = require('node:assert/strict');
const {Pool}=require('pg');
const {poolOptions,resetSchemas}=require('../helpers/schema');
const {migrate}=require('../../src/db/migrate');
const {importHistory,rollbackHistory}=require('../../src/api/history-ratings');
const {recalculateCompletedGameRatings}=require('../../src/api/rating-replay');
const {assertRatingHistorySettled}=require('../helpers/rating-history');

test('historical four-player event imports all boards while regular tournaments remain limited to three',async()=>{
  const url=new URL(poolOptions.connectionString);
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&/test/.test(url.pathname));
  const pool=new Pool(poolOptions);await resetSchemas(pool);await migrate(pool);
  const c=await pool.connect();
  try {
    await c.query('BEGIN');
    const {rows:players}=await c.query("INSERT INTO users(name,name_key,password_hash) SELECT 'Four '||n,'four '||n,'-' FROM generate_series(1,8) n RETURNING id");
    const {rows:teams}=await c.query("INSERT INTO player_teams(slug,name,name_key) VALUES('four-a','Four A','four a'),('four-b','Four B','four b') RETURNING id");
    const entries=teams.map((t,i)=>({id:String(i),name:`Four ${i}`,teamId:t.id,rank:i+1,members:players.slice(i*4,i*4+4).map((p,j)=>({id:`${i}-${j}`,name:`P ${i}-${j}`,userId:p.id,faction:'Kasrkin'}))}));
    const fixture={key:'fixture',round:1,reportedOutcome:'a',a:{entryId:'0',score:8,points:8},b:{entryId:'1',score:0,points:0},boards:entries[0].members.map((p,i)=>({key:`board-${i}`,reportedOutcome:'a',verified:true,resultType:'played',a:{entryId:p.id,score:15,points:2},b:{entryId:entries[1].members[i].id,score:8,points:0}}))};
    const event={source:'thundergrounds',slug:'test-four',name:'Four archive',start:'2026-12-20T10:00:00Z',teams:true,teamSize:4,entries,matches:[fixture]};
    const result=await importHistory(c,[event]);assert.equal(result.inserted.length,1);assert.equal(result.held.length,0);
    const {rows:[t]}=await c.query("SELECT id,team_size FROM tournaments WHERE history_key='tg-test-four'");assert.equal(t.team_size,4);
    const {rows:[m]}=await c.query('SELECT id,team_size FROM tournament_team_matches WHERE tournament_id=$1',[t.id]);assert.equal(m.team_size,4);
    const {rows:slots}=await c.query('SELECT l.slot,g.elo FROM tournament_team_match_games l JOIN games g ON g.id=l.game_id WHERE l.team_match_id=$1 ORDER BY l.slot',[m.id]);
    assert.deepEqual(slots.map(s=>s.slot),[1,2,3,4]);assert.ok(slots[3].elo[players[3].id]);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM tournament_team_roster_members WHERE tournament_id=$1 AND slot=4 AND ended_at IS NULL',[t.id])).rows[0].n,2);
    await assertRatingHistorySettled(c,'four-player archive');
    await c.query('SAVEPOINT guard');
    await assert.rejects(c.query('UPDATE tournaments SET history_key=NULL WHERE id=$1',[t.id]),e=>e.code==='23514');
    await c.query('ROLLBACK TO SAVEPOINT guard');
    await rollbackHistory(c,['tg-test-four']);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM tournaments WHERE history_key=$1',['tg-test-four'])).rows[0].n,0);
  }finally{await c.query('ROLLBACK');c.release();await pool.end()}
});