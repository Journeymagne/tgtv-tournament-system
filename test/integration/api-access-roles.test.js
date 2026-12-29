const test = require('node:test');
const assert = require('node:assert/strict');
const { TEST_DATABASE_URL } = require('../helpers/db');
process.env.DATABASE_URL = TEST_DATABASE_URL;
const { getPool, closePool, withClient, withTransaction } = require('../../src/db/pool');
const { migrate } = require('../../src/db/migrate');
const { createRouter } = require('../../src/http/router');
const { createRateLimiter } = require('../../src/http/rate-limit');
const { loadUserFromRequest } = require('../../src/api/auth');
const access = require('../../src/db/repositories/access');
const routes = require('../../src/api/routes');
const { startApiServer, createClient } = require('../helpers/client');
const limiter = createRateLimiter({max:1000,windowMs:60000});
let server, owner, organizer, judge, admin, player, cup, other;
const base = event => `/api/admin/tournaments/${event.id}`;
async function expect(request,status=200) {const result=await request; assert.equal(result.status,status,JSON.stringify(result.body));return result.body;}
async function register(name) {
  const headers={};
  const http=createClient(server.baseUrl,headers);
  const {user}=await expect(http.post('/api/register',{name,password:'password123',confirmPassword:'password123',telegramContact:`@${name}`}),201);
  headers['x-faq-account']=String(user.id);
  assert.equal(user.isAdmin,false,'Registration must never grant global rights');
  return {...user,http};
}
async function event(actor,name) {return (await expect(actor.http.post('/api/admin/tournaments',{name,format:'swiss',swissRoundCount:3,startsAt:'2026-10-10T12:00:00Z'}),201)).tournament;}
test.before(async()=>{assert.match(new URL(TEST_DATABASE_URL).pathname,/test/);await migrate(getPool());server=await startApiServer(createRouter(routes,{withClient,withTransaction,loadUser:loadUserFromRequest,authLimiter:limiter}));});
test.after(async()=>{await server?.close();await closePool();});
test.beforeEach(async()=>{
  await getPool().query('TRUNCATE users, tournaments, games, player_teams RESTART IDENTITY CASCADE');limiter.reset();
  owner=await register('Owner');organizer=await register('Organizer');judge=await register('Judge');admin=await register('Administrator');player=await register('Player');
  await withTransaction(client=>access.initializeOwner(client,owner.id));
  await expect(owner.http.patch(`/api/admin/users/${organizer.id}/permissions`,{canCreateTournaments:true}));
  await expect(owner.http.patch(`/api/admin/users/${admin.id}/permissions`,{isAdmin:true}));
  cup=await event(organizer,'Organizer Cup');other=await event(owner,'Other Cup');
});
test('archived tournaments retain public results but use archive-only administration', async () => {
  await getPool().query("UPDATE tournaments SET status='completed', history_key='test-archive' WHERE id=$1", [cup.id]);
  await expect(player.http.get(`/api/tournaments/${cup.slug}`));
  for (const actor of [owner, admin, organizer]) {
    await expect(actor.http.get(`${base(cup)}/audit`), 403);
    await expect(actor.http.get(`${base(cup)}/export.xlsx`), 403);
    await expect(actor.http.patch(base(cup), { name: 'New title' }), 409);
  }
  await expect(owner.http.get(`${base(other)}/audit`));
});

test('organizer owns one event; assigned judge operates it but cannot appoint judges, transfer ownership or cross event boundaries',async()=>{
  await expect(player.http.post('/api/admin/tournaments',{}),403);
  assert.deepEqual((await expect(organizer.http.get('/api/admin/tournaments'))).tournaments.map(item=>item.id),[cup.id]);
  await expect(organizer.http.get(base(other)),403);
  await expect(judge.http.get(base(cup)),403);
  await expect(organizer.http.post(`${base(cup)}/judges`,{userId:judge.id}));
  const me=await expect(judge.http.get('/api/me'));assert.equal(me.user.isAdmin,false);assert.equal(me.user.capabilities.canOpenAdministration,true);
  await expect(judge.http.get(base(cup)));
  await expect(judge.http.patch(base(cup),{description:'Judge can edit'}));
  await expect(judge.http.post(`${base(cup)}/judges`,{userId:player.id}),403);
  await expect(judge.http.del(`${base(cup)}/judges/${judge.id}`),403);
  await expect(judge.http.patch(`${base(cup)}/owner`,{userId:judge.id,reason:'Escalation'}),403);
  await expect(judge.http.patch(base(cup),{ownerUserId:judge.id}),403);
  await expect(judge.http.get(base(other)),403);
  await expect(judge.http.get('/api/admin/users'),403);
  await expect(judge.http.get('/api/admin/documentation'),404);
  await expect(organizer.http.del(`${base(cup)}/judges/${judge.id}`));
  await expect(judge.http.patch(base(cup),{description:'Revoked'}),403);
});
test('platform administrators manage judge assignments across all tournaments',async()=>{
  for(const tournament of [cup,other]) {
    await expect(admin.http.get(base(tournament)));
    await expect(admin.http.patch(base(tournament),{description:'Automatic judge'}));
    const roster=await expect(admin.http.get(`${base(tournament)}/staff`));
    assert.equal(roster.canManageJudges,true);
    assert.ok(!roster.staff.some(person=>person.userId===admin.id));
    assert.ok(roster.staff.some(person=>person.userId===tournament.ownerUserId && person.role==="organizer"));
    await expect(admin.http.post(`${base(tournament)}/judges`,{userId:player.id}));
    await expect(admin.http.del(`${base(tournament)}/judges/${player.id}`));
  }
  const owned=await event(admin,'Admin Own Cup');
  await expect(admin.http.post(`${base(owned)}/judges`,{userId:judge.id}));
  await expect(organizer.http.del(`${base(cup)}/judges/${admin.id}`),409);
  await expect(admin.http.post(`${base(cup)}/judges`,{userId:admin.id}));
  await expect(admin.http.del(`${base(cup)}/judges/${admin.id}`));
  await expect(admin.http.get(base(cup))); // Automatic global-admin access remains.
  await expect(owner.http.patch(`/api/admin/users/${admin.id}/permissions`,{isAdmin:false}));
  await expect(admin.http.get(base(cup)),403);
  await expect(admin.http.get(base(owned)));
});
test('calendar editing and removal follow tournament ownership without granting judge access',async()=>{
  const month = '/api/calendar-events?month=2026-10';
  const list = async actor => (await expect(actor.http.get(month))).events;
  const card = async actor => (await list(actor)).find(event=>event.tournament?.id===cup.id);
  const initial = await card(organizer);
  const url = '/api/admin/calendar-events/'+initial.id;
  const patch = {venue:'Club',expectedUpdatedAt:initial.updatedAt};
  assert.deepEqual(initial.viewer,{canEdit:true,canDelete:true,canCreateTournament:false});
  assert.equal((await expect(organizer.http.get(url))).event.viewer.canDelete,true);
  await expect(organizer.http.post(`${base(cup)}/judges`,{userId:judge.id}));
  assert.equal((await card(judge)).viewer.canEdit,false);
  assert.equal((await card(judge)).viewer.canDelete,false);
  for (const actor of [judge,player]) {
    await expect(actor.http.get(url),403);
    await expect(actor.http.patch(url,patch),403);
    await expect(actor.http.del(url),403);
  }
  const otherCard = (await list(admin)).find(event=>event.tournament?.id===other.id);
  await expect(organizer.http.del('/api/admin/calendar-events/'+otherCard.id),403);
  await expect(organizer.http.patch('/api/admin/calendar-events/'+otherCard.id,{...patch,expectedUpdatedAt:otherCard.updatedAt}),403);
  const {event} = await expect(organizer.http.patch(url,patch));
  assert.equal(event.viewer.canDelete,true);
  assert.equal((await card(admin)).venue,'Club');
  assert.equal((await card(admin)).viewer.canDelete,true);
  await expect(organizer.http.patch(url,patch),409);
  await expect(admin.http.patch(`${base(cup)}/owner`,{userId:player.id,reason:'New organizer'}));
  const changes = {venue:'New venue',expectedUpdatedAt:event.updatedAt};
  await expect(organizer.http.patch(url,changes),403);
  await expect(organizer.http.del(url),403);
  assert.equal((await card(player)).viewer.canEdit,true);
  assert.equal((await card(player)).viewer.canDelete,true);
  await expect(player.http.patch(url,changes));
  assert.equal((await card(admin)).venue,'New venue');
  await expect(player.http.del(url));
  assert.equal(await card(admin),undefined);
  await expect(player.http.get(url),404);
  assert.equal((await expect(player.http.get(base(cup)))).tournament.id,cup.id);
  assert.ok((await list(admin)).some(event=>event.id===otherCard.id));
});
test('removing a calendar listing preserves the tournament schedule, fee, players, payments and rounds',async()=>{
  await expect(organizer.http.patch(base(cup),{entryFee:1500}));
  await expect(organizer.http.post(`${base(cup)}/publish`));
  await expect(organizer.http.post(`${base(cup)}/participants/bulk`,{names:'One\nTwo\nThree\nFour'}),201);
  const detail=()=>expect(organizer.http.get(base(cup)));
  const first=(await detail()).participants[0];
  await expect(organizer.http.patch(`${base(cup)}/participants/${first.id}/payment`,{paid:true}));
  await expect(organizer.http.post(`${base(cup)}/registration/close`));
  await expect(organizer.http.post(`${base(cup)}/rounds/next`));
  const before=await detail();
  const listing=async()=> (await expect(player.http.get('/api/calendar-events?month=2026-10'))).events.find(e=>e.tournament?.id===cup.id);
  const entry=await listing();
  await expect(organizer.http.del('/api/admin/calendar-events/'+entry.id));
  assert.equal(await listing(),undefined);
  const after=await detail();
  assert.equal(after.tournament.entryFee,1500);
  assert.equal(after.tournament.calendarTimeZone,before.tournament.calendarTimeZone);
  assert.equal(after.tournament.startsAt,before.tournament.startsAt);
  assert.deepEqual(after.participants,before.participants);
  assert.deepEqual(after.rounds,before.rounds);
  await expect(organizer.http.patch(base(cup),{name:'Renamed tournament'}));
  assert.equal(await listing(),undefined);
});
test('only organizers and administrators can toggle calendar visibility, including after the event',async()=>{
  const path=base(cup);
  const detail=async actor=>(await expect(actor.http.get(path))).tournament;
  const list=async()=> (await expect(player.http.get('/api/calendar-events?month=2026-10'))).events.filter(e=>e.tournament?.id===cup.id);
  await expect(organizer.http.post(path+'/judges',{userId:judge.id}));
  await expect(organizer.http.post(path+'/publish'));
  const initial=await detail(organizer);
  assert.equal(initial.showInCalendar,true);
  assert.equal(initial.viewer.canManageCalendar,true);
  assert.equal((await detail(judge)).viewer.canManageCalendar,false);
  const [listing]=await list();
  for (const actor of [judge,player]) await expect(actor.http.patch(path,{showInCalendar:false}),403);
  await expect(organizer.http.patch(base(other),{showInCalendar:false}),403);
  await expect(organizer.http.patch(path,{showInCalendar:'false'}),400);
  await expect(organizer.http.patch(path,{showInCalendar:false}));
  assert.equal((await detail(admin)).showInCalendar,false);
  assert.deepEqual(await list(),[]);
  await expect(organizer.http.patch(path,{showInCalendar:true,expectedUpdatedAt:initial.updatedAt}),409);
  await expect(judge.http.patch(path,{startsAt:'2026-10-15T15:30:00Z'}));
  assert.deepEqual(await list(),[]);
  await expect(admin.http.patch(path,{showInCalendar:true}));
  const [moved]=await list();
  assert.equal(moved.id,listing.id);
  assert.equal(moved.date,'2026-10-15');
  await expect(organizer.http.del('/api/admin/calendar-events/'+moved.id));
  assert.equal((await detail(organizer)).showInCalendar,false);
  for(const status of ['in_progress','completed','cancelled']) {
    await getPool().query('UPDATE tournaments SET status=$2 WHERE id=$1',[cup.id,status]);
    await expect(organizer.http.patch(path,{showInCalendar:true}));
    assert.deepEqual((await list()).map(e=>e.id),[listing.id]);
    assert.equal((await detail(organizer)).startsAt,'2026-10-15T15:30:00.000Z');
    await expect(organizer.http.patch(path,{showInCalendar:false,name:'Locked'}),409);
    await expect(organizer.http.patch(path,{showInCalendar:false}));
    assert.deepEqual(await list(),[]);
  }
});
test('payment access follows the organizer of each tournament in the same session',async()=>{
  await expect(owner.http.post(`${base(other)}/publish`));
  const {participants}=await expect(owner.http.post(`${base(other)}/participants/bulk`,{names:'Newcomer'}),201);
  const payment=`${base(other)}/participants/${participants[0].id}/payment`;
  await expect(organizer.http.patch(payment,{paid:true}),403);
  await expect(owner.http.post(`${base(other)}/judges`,{userId:organizer.id}));
  await expect(organizer.http.patch(payment,{paid:true}),403);
  assert.equal((await expect(organizer.http.get(base(other)))).tournament.viewer.canManagePayments,false);
  await expect(owner.http.patch(`${base(other)}/owner`,{userId:organizer.id,reason:'New organizer'}));
  await expect(organizer.http.patch(payment,{paid:true}));
  await expect(owner.http.patch(`${base(other)}/owner`,{userId:owner.id,reason:'Return ownership'}));
  await expect(organizer.http.patch(payment,{paid:false}),403);
  assert.equal((await expect(owner.http.get(base(other)))).participants[0].paid,true);
});
test('judge can manage registration, round preparation, launch and rollback without payment access',async()=>{
  await expect(organizer.http.post(`${base(cup)}/judges`,{userId:judge.id}));
  await expect(judge.http.post(`${base(cup)}/publish`));
  await expect(judge.http.post(`${base(cup)}/participants/bulk`,{names:'One\nTwo\nThree\nFour'}),201);
  const detail=await expect(judge.http.get(base(cup)));
  const payment = `${base(cup)}/participants/${detail.participants[0].id}/payment`;
  await expect(judge.http.patch(payment,{paid:true}),403);
  await expect(admin.http.patch(payment,{paid:true}));
  await expect(judge.http.post(`${base(cup)}/registration/close`));
  assert.doesNotMatch(JSON.stringify(await expect(judge.http.get(`${base(cup)}/rounds/next/preview`))), /"paid"/);
  const prepared=await expect(judge.http.post(`${base(cup)}/rounds/next`));
  assert.doesNotMatch(JSON.stringify(prepared), /"paid"|registration_payment_update/);
  assert.ok(prepared.rounds.length);
  await expect(judge.http.post(`${base(cup)}/start`));
  await expect(judge.http.del(`${base(cup)}/rounds/latest`));
});
test('a judge cannot delete a tournament; organizers delete unfinished ones and only the super admin deletes a completed one',async()=>{
  await expect(organizer.http.post(`${base(cup)}/judges`,{userId:judge.id}));
  assert.equal((await expect(judge.http.get(base(cup)))).tournament.viewer.canDelete,false);
  assert.equal((await expect(organizer.http.get(base(cup)))).tournament.viewer.canDelete,true);
  await expect(judge.http.del(base(cup)),403);
  await expect(organizer.http.get(base(cup)));
  await getPool().query("UPDATE tournaments SET status='completed', completed_at=NOW() WHERE id=$1",[cup.id]);
  await expect(judge.http.del(base(cup)),403);
  await expect(organizer.http.del(base(cup)),403);
  await expect(admin.http.del(base(cup)),403);
  assert.equal((await expect(owner.http.get(base(cup)))).tournament.viewer.canDelete,true);
  await expect(owner.http.del(base(cup)));
  await expect(owner.http.get(base(cup)),404);
  await expect(organizer.http.del(base(other)),403);
  await expect(admin.http.del(base(other)));
});
test('expiry, account suspension and owner protections take effect on existing sessions',async()=>{
  await expect(organizer.http.post(`${base(cup)}/judges`,{userId:judge.id,expiresAt:new Date(Date.now()+60000).toISOString()}));
  await getPool().query('UPDATE tournament_judges SET expires_at=NOW()-INTERVAL \'1 second\' WHERE user_id=$1',[judge.id]);
  await expect(judge.http.get(base(cup)),403);
  await expect(admin.http.patch(`/api/admin/users/${owner.id}/permissions`,{isAdmin:false}),403);
  await expect(admin.http.post(`/api/admin/users/${owner.id}/reset-password`),403);
  await expect(owner.http.patch(`/api/admin/users/${owner.id}/permissions`,{isAdmin:false}),400);
  await expect(owner.http.del(`/api/admin/users/${owner.id}`),404);
  // Accounts are deleted only on request by the platform owner outside the API.
  await expect(owner.http.del(`/api/admin/users/${player.id}`),404);
  assert.equal((await getPool().query('SELECT count(*)::int n FROM users WHERE id=$1',[player.id])).rows[0].n,1);
  await expect(admin.http.patch(`/api/admin/users/${player.id}/suspension`,{until:new Date(Date.now()+60000).toISOString(),reason:'Test suspension'}));
  await expect(player.http.get('/api/me')).then(result=>assert.equal(result.user,null));
  await expect(player.http.post('/api/login',{name:player.name,password:'password123'}),403);
});
test('any platform administrator transfers tournament ownership; previous organizer loses inherited access',async()=>{
  await expect(organizer.http.patch(`${base(cup)}/owner`,{userId:player.id,reason:'Transfer'}),403);
  await expect(admin.http.patch(`${base(cup)}/owner`,{userId:player.id,reason:'New organizer'}));
  assert.equal((await expect(player.http.get(base(cup)))).tournament.ownerUserId,player.id);
  await expect(player.http.post(`${base(cup)}/judges`,{userId:judge.id}));
  await expect(organizer.http.get(base(cup)),403);
  const log=await expect(owner.http.get('/api/admin/audit'));
  assert.ok(log.events.some(event=>event.event_type==='organizer_changed'));
});
test('public setup endpoint cannot claim platform ownership',async()=>{
  await expect(createClient(server.baseUrl).post('/api/setup-admin',{name:'Attacker',password:'password123'}),410);
});

test('ordinary admins edit all global grants but only the owner can revoke administrator status',async()=>{
  const endpoint=`/api/admin/users/${player.id}/permissions`;
  await expect(admin.http.patch(endpoint,{isAdmin:true,canCreateTournaments:true,isFAQModerator:true,reason:'Grant platform roles'}));
  let me=(await expect(player.http.get('/api/me'))).user;
  assert.equal(me.isAdmin,true);assert.equal(me.canCreateTournaments,true);assert.equal(me.isFAQModerator,true);
  assert.equal(me.capabilities.canAssignGlobalRoles,true);assert.equal(me.capabilities.canRevokeAdministrators,false);
  await expect(admin.http.patch(endpoint,{canCreateTournaments:false,isFAQModerator:false}));
  me=(await expect(player.http.get('/api/me'))).user;
  assert.equal(me.isAdmin,true);assert.equal(me.canCreateTournaments,false);assert.equal(me.isFAQModerator,false);
  await expect(admin.http.patch(endpoint,{isAdmin:false,isFAQModerator:true}),403);
  me=(await expect(player.http.get('/api/me'))).user;
  assert.equal(me.isAdmin,true);assert.equal(me.isFAQModerator,false,'Denied mixed writes must not change other roles');
  await expect(player.http.patch(endpoint,{isAdmin:false}),403);
  await expect(admin.http.patch(endpoint,{isSuperAdmin:true}),400);
  await expect(owner.http.patch(endpoint,{isAdmin:false}));
  await expect(player.http.patch(`/api/admin/users/${admin.id}/permissions`,{isFAQModerator:true}),403);
  const {rows}=await getPool().query("SELECT before,after FROM administrative_audit_events WHERE event_type='user_permissions_changed' AND actor_user_id=$1 AND entity_id=$2 ORDER BY id",[admin.id,String(player.id)]);
  assert.ok(rows.some(row=>row.after.isAdmin===true&&row.after.canCreateTournaments===true&&row.after.isFAQModerator===true));
  await expect(admin.http.post(`/api/admin/users/${owner.id}/reset-password`),403);
  await expect(admin.http.del(`/api/admin/users/${admin.id}`),404);
});

test('the special-user list filters every global/scoped role before paging and omits ordinary players',async()=>{
  const moderator=await register('FaqOnly');const ownedOnly=await register('OwnedOnly');
  await expect(admin.http.patch(`/api/admin/users/${moderator.id}/permissions`,{isFAQModerator:true}));
  await expect(admin.http.post(`${base(cup)}/judges`,{userId:judge.id}));
  await expect(admin.http.patch(`${base(other)}/owner`,{userId:ownedOnly.id,reason:'Assign organizer'}));
  const repo=require('../../src/db/repositories/users');
  for(let i=0;i<25;i++)await repo.insert(getPool(),{name:'Ordinary '+i,passwordHash:'s:h',rating:2500,isAdmin:false});
  const expected=new Set([owner.id,admin.id,organizer.id,judge.id,moderator.id,ownedOnly.id]);
  const first=await expect(admin.http.get('/api/admin/users?access=special&limit=2&page=1'));
  assert.equal(first.pagination.total,expected.size);assert.equal(first.users.length,2);
  const collected=[];
  for(let page=1;page<=first.pagination.totalPages;page++){
    const body=await expect(admin.http.get('/api/admin/users?access=special&limit=2&page='+page));
    collected.push(...body.users);
  }
  assert.deepEqual(new Set(collected.map(user=>user.id)),expected);
  assert.equal(collected.find(user=>user.id===moderator.id).isFAQModerator,true);
  assert.equal(collected.find(user=>user.id===ownedOnly.id).hasOwnedTournaments,true);
  assert.equal(collected.find(user=>user.id===ownedOnly.id).hasOwnedOrganizations,false);
  assert.equal(collected.find(user=>user.id===ownedOnly.id).canCreateTournaments,false);
  assert.equal(collected.find(user=>user.id===judge.id).hasJudgeAssignments,true);
  assert.equal((await expect(admin.http.get('/api/admin/users?access=special&q=Ordinary'))).pagination.total,0);
  assert.deepEqual((await expect(admin.http.get('/api/admin/users?access=special&q=FaqOnly'))).users.map(user=>user.id),[moderator.id]);
  await expect(player.http.get('/api/admin/users?access=special'),403);
  await expect(admin.http.get('/api/admin/users?access=invalid'),400);
  const detail=await expect(admin.http.get(`/api/admin/users/${judge.id}/tournament-roles`));
  assert.deepEqual(detail.tournamentRoles.map(role=>[role.tournamentId,role.role]),[[cup.id,'judge']]);
  assert.equal(Object.hasOwn(detail.user,'passwordHash'),false);
  const ownerDetail=await expect(admin.http.get(`/api/admin/users/${ownedOnly.id}/tournament-roles`));
  assert.deepEqual(ownerDetail.tournamentRoles.map(role=>[role.tournamentId,role.role]),[[other.id,'organizer']]);
  await expect(player.http.get(`/api/admin/users/${judge.id}/tournament-roles`),403);
  await getPool().query("UPDATE tournament_judges SET expires_at=NOW()-INTERVAL '1 second' WHERE user_id=$1",[judge.id]);
  assert.equal((await expect(admin.http.get(`/api/admin/users/${judge.id}/tournament-roles`))).tournamentRoles.length,0);
  assert.equal((await expect(admin.http.get('/api/admin/users?access=special&q=Judge'))).pagination.total,0);
  await expect(admin.http.post(`${base(cup)}/judges`,{userId:judge.id}));
  await expect(admin.http.del(`${base(cup)}/judges/${judge.id}`));
  assert.equal((await expect(admin.http.get('/api/admin/users?access=special&q=Judge'))).pagination.total,0);
});

test('the existing FAQ role endpoints obey the same administrator policy',async()=>{
  await expect(admin.http.get('/api/faq/moderators'));
  await expect(admin.http.patch(`/api/faq/moderators/${player.id}`,{enabled:true}));
  assert.equal((await expect(player.http.get('/api/me'))).user.isFAQModerator,true);
  assert.equal((await expect(admin.http.get('/api/faq'))).canManageRoles,true);
  assert.equal((await expect(player.http.get('/api/faq'))).canManageRoles,false);
  await expect(player.http.patch(`/api/faq/moderators/${judge.id}`,{enabled:true}),403);
  await expect(admin.http.patch(`/api/faq/moderators/${player.id}`,{enabled:false}));
  assert.equal((await expect(player.http.get('/api/me'))).user.isFAQModerator,false);
});

test('a stale administrator identity cannot mutate grants after its role is revoked',async()=>{
  const blocker=await getPool().connect();
  try{
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[admin.id]);
    const pending=withTransaction(client=>require('../../src/api/access-management').setPermissions({client,user:{...admin,isAdmin:true},params:{id:player.id},body:{isFAQModerator:true}}));
    const rejected=assert.rejects(pending,{status:403});
    await blocker.query('UPDATE users SET is_admin=FALSE WHERE id=$1',[admin.id]);
    await blocker.query('COMMIT');
    await rejected;
    assert.equal((await getPool().query('SELECT is_faq_moderator FROM users WHERE id=$1',[player.id])).rows[0].is_faq_moderator,false);
  }finally{await blocker.query('ROLLBACK');blocker.release();}
});
