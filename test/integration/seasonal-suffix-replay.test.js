const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { poolOptions, resetSchemas } = require("../helpers/schema");
const { migrate } = require("../../src/db/migrate");
const games = require("../../src/db/repositories/games");
const users = require("../../src/db/repositories/users");
const { recalculateCompletedGameRatings: full, recalculateRatingsAfter: suffix } = require("../../src/api/rating-replay");

test("current-season live suffix equals full seasonal replay after append, correction and deletion", async t => {
  const url = new URL(poolOptions.connectionString);
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname) && /test/.test(url.pathname));
  const pool = new Pool(poolOptions);
  await resetSchemas(pool);
  await migrate(pool);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    t.mock.method(Date,"now",() => Date.parse("2026-12-25T00:00:00Z"));
    const ids=[];
    for(let i=0;i<6;i++) ids.push((await users.insert(c,{name:`Suffix ${i}`,passwordHash:"s:h",rating:1000})).id);
    const at=n=>new Date(Date.UTC(2026,11,20,0,n)).toISOString();
    async function game(a,b,n,venue="tts",when=at(n)) {
      const g=await games.insert(c,{playerIds:[ids[a],ids[b]],venueMode:venue});
      await c.query("UPDATE games SET status='completed',result=$2::jsonb,created_at=$3,submitted_at=$3 WHERE id=$1",[g.id,JSON.stringify({winnerId:ids[a],scores:{}}),when]);
      return games.findById(c,g.id);
    }
    const old = await game(0,1,0,"tts","2026-12-16T00:00:00Z");
    await full(c);
    const first=await game(0,1,1);
    await suffix(c,[first]);
    assert.equal((await games.findById(c,first.id)).elo[ids[0]].before,1000);
    for(let i=2;i<42;i++) await game(i%6,(i+1)%6,i,i%2?"irl":"tts");
    await full(c);
    const snap=async()=>({games:(await c.query("SELECT id,elo FROM games ORDER BY id")).rows,users:(await c.query("SELECT id,rating_tts,rating_irl,rating_combined FROM users ORDER BY id")).rows});
    async function check(changed,expected) {
      const outcome=await suffix(c,changed);
      if(expected) assert.deepEqual([outcome.games,outcome.users],expected);
      const before=await snap(); await full(c); assert.deepEqual(await snap(),before);
      return outcome;
    }
    const latest=await game(0,1,42);
    await check([latest],[1,2]);
    const completed=await games.findById(c,latest.id);
    await c.query("UPDATE games SET result=jsonb_set(result,'{winnerId}',to_jsonb($2::int)) WHERE id=$1",[latest.id,ids[1]]);
    await check([completed,await games.findById(c,latest.id)],[1,2]);
    await c.query("DELETE FROM games WHERE id=$1",[latest.id]);
    await check([completed],[0,2]);
    await c.query("UPDATE games SET result=jsonb_set(result,'{winnerId}',to_jsonb($2::int)) WHERE id=$1",[old.id,ids[1]]);
    await check([old,await games.findById(c,old.id)]);
    assert.equal((await full(c,{from:"invalid date"})).mode,"full");
  } finally { await c.query("ROLLBACK"); c.release(); await pool.end(); }
});