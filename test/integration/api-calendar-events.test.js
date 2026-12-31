const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { poolOptions, resetSchemas } = require('../helpers/schema');
const { migrate } = require('../../src/db/migrate');
const users = require('../../src/db/repositories/users');
const calendar = require('../../src/api/calendar-events');
const tournaments = require('../../src/api/tournaments');
const routes = require('../../src/api/routes-tournaments');
let pool, admin, player;
const data = { name: 'Calendar cup', date: '2026-11-21', time: '10:00', city: 'Moscow', venue: 'Club', address: '', tournamentType: 'solo', participantLimit: 32, entryFee: 1500 };
async function tx(action) { const c = await pool.connect(); try { await c.query('BEGIN'); const result = await action(c); await c.query('COMMIT'); return result; } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); } }
test.before(async () => { pool = new Pool(poolOptions); await resetSchemas(pool); await migrate(pool); });
test.after(async () => { await pool.end(); });
test.beforeEach(async () => {
  await pool.query('TRUNCATE accounts.users,tournaments.tournaments RESTART IDENTITY CASCADE');
  admin = await users.insert(pool, { name: 'CalendarAdmin', passwordHash: 's:h', rating: 1000, isAdmin: true });
  player = await users.insert(pool, { name: 'CalendarPlayer', passwordHash: 's:h', rating: 1000 });
});

test('public iCalendar filters city and organizer, folds UTF-8, updates in place and excludes drafts', async () => {
  const date = new Date(Date.now()+86400000).toISOString().slice(0,10);
  const body = { ...data, date, city:'Санкт-Петербург', name:'Турнир, ' + 'ф'.repeat(52), calendarTimeZone:'Europe/Moscow' };
  const { event } = (await tx(client => calendar.create({client,user:admin,body}))).body;
  await tx(client => calendar.create({client,user:admin,body:{...data,date,time:''}}));
  await tx(client => tournaments.createAdmin({client,user:admin,body:{name:'Hidden draft',startsAt:date+'T12:00:00Z',format:'swiss',swissRoundCount:4}}));
  const options = await calendar.subscriptions({client:pool});
  assert.ok(options.cities.includes(body.city));
  assert.ok(options.organizers.some(item => item.id==='user-'+admin.id));
  const feed = async fields => {
    const response = await calendar.feed({client:pool,user:admin,query:new URLSearchParams(fields)});
    assert.match(response.contentType,/text\/calendar/);
    const contents = response.buffer.toString();
    assert.ok(contents.split('\r\n').every(line => Buffer.byteLength(line)<=75));
    return contents.replaceAll('\r\n ','');
  };
  const all = await feed({});
  assert.doesNotMatch(all, /Hidden draft/);
  assert.match(all, /DTSTART;VALUE=DATE:/);
  const selected = await feed({city:'спб',organizer:'user-'+admin.id});
  assert.ok(selected.includes('SUMMARY:Турнир\\, ' + 'ф'.repeat(52)));
  assert.ok(selected.includes('DTSTART:'+date.replaceAll('-','')+'T070000Z'));
  assert.doesNotMatch(selected,/Calendar cup/);
  assert.doesNotMatch(await feed({organizer:'user-'+player.id}),/BEGIN:VEVENT/);
  await tx(client=>calendar.update({client,user:admin,params:{id:event.id},body:{...body,name:'Updated',expectedUpdatedAt:event.updatedAt}}));
  const updated = await feed({city:'спб'});
  assert.match(updated, /SUMMARY:Updated/);
  assert.equal(updated.match(/UID:.+/)[0], selected.match(/UID:.+/)[0]);
  const {body:{tournament}} = await tx(client => tournaments.createAdmin({client,user:admin,body:{
    name:'Venue',startsAt:date+'T12:00:00Z',venueMode:'irl',venueAddress:'г. Казань, улица 2'
  }}));
  await tx(client => tournaments.publishAdmin({client,user:admin,params:{id:tournament.id},body:{}}));
  const venue = await feed({city:'Казань'});
  assert.ok(venue.includes('LOCATION:г. Казань\\, улица 2\r\n'));
  const toggle = showInCalendar => tx(client => tournaments.updateAdmin({client,user:admin,params:{id:tournament.id},body:{showInCalendar}}));
  await toggle(false);
  assert.doesNotMatch(await feed({city:'Казань'}), /SUMMARY:Venue/);
  await toggle(true);
  assert.equal((await feed({city:'Казань'})).match(/UID:.+/)[0],venue.match(/UID:.+/)[0]);
});

test('the upcoming view includes the grid month and later events in calendar order without changing monthly requests', async () => {
  for (const [date,time] of [['2027-03-03','10:00'],['2027-01-05','16:00'],['2026-12-01','12:00'],['2027-01-05','09:00']]) {
    await tx(client=>calendar.create({client,user:admin,body:{...data,date,time}}));
  }
  const list=async query=>(await calendar.list({client:pool,user:null,query:new URLSearchParams(query)})).events;
  assert.deepEqual((await list('month=2026-12')).map(e=>e.date),['2026-12-01']);
  assert.deepEqual((await list('month=2026-12&upcoming=1')).map(e=>[e.date,e.time]),[
    ['2026-12-01','12:00'],['2027-01-05','09:00'],['2027-01-05','16:00'],['2027-03-03','10:00']
  ]);
});

test('manual pending conditions persist, can be filled, and can be cleared without affecting free entry', async () => {
  const saved = await tx(client=>calendar.create({client,user:admin,body:{...data,participantLimit:'',entryFee:''}}));
  const id=saved.body.event.id;
  assert.equal(saved.body.event.participantLimit,null);
  assert.equal(saved.body.event.entryFee,null);
  const update=async changes=>{
    const current=(await calendar.list({client:pool,user:admin,query:new URLSearchParams('month=2026-11')})).events.find(e=>e.id===id);
    return tx(client=>calendar.update({client,user:admin,params:{id},body:{...data,...changes,expectedUpdatedAt:current.updatedAt}}));
  };
  await update({participantLimit:24,entryFee:0});
  let row=(await pool.query('SELECT participant_limit,entry_fee,auto_created FROM tournaments.calendar_events WHERE id=$1',[id])).rows[0];
  assert.equal(Number(row.participant_limit),24);assert.equal(Number(row.entry_fee),0);assert.equal(row.auto_created,false);
  await update({participantLimit:null,entryFee:null});
  row=(await pool.query('SELECT participant_limit,entry_fee FROM tournaments.calendar_events WHERE id=$1',[id])).rows[0];
  assert.equal(row.participant_limit,null);assert.equal(row.entry_fee,null);
  const created=await tx(client=>tournaments.createAdmin({client,user:admin,body:{name:data.name,gameSystem:'Warhammer 40k Kill Team',calendarEventId:id}}));
  assert.equal(created.body.tournament.registrationLimit,null);
});
test('calendar routes are public to read and require authenticated scoped writes', async () => {
  assert.equal(routes.find(r => r.path === '/api/calendar-events').auth, 'none');
  for (const r of routes.filter(r => r.path.startsWith('/api/admin/calendar-events'))) assert.equal(r.auth, 'user');
  await assert.rejects(tx(client => calendar.create({ client, user: player, body: data })), { status: 403 });
  const saved = await tx(client => calendar.create({ client, user: admin, body: data }));
  const event = saved.body.event;
  const list = await calendar.list({ client: pool, user: null, query: new URLSearchParams('month=2026-11') });
  assert.equal(list.events.length, 1);
  assert.equal(list.events[0].date, data.date);
  const changed = await tx(client => calendar.update({ client, user: admin, params: { id: event.id }, body: { ...data, name: 'New name', expectedUpdatedAt: event.updatedAt } }));
  assert.equal(changed.event.name, 'New name');
  await assert.rejects(tx(client => calendar.update({ client, user: admin, params: { id: event.id }, body: { ...data, expectedUpdatedAt: event.updatedAt } })), { status: 409 });
  await tx(client => calendar.remove({ client, user: admin, params: { id: event.id } }));
  assert.equal((await calendar.list({ client: pool, user: null, query: new URLSearchParams('month=2026-11') })).events.length, 0);
});
test('creating from a calendar event is atomic, prevents duplicates and hides drafts from guests', async () => {
  const event = (await tx(client => calendar.create({ client, user: admin, body: data }))).body.event;
  const body = { name: data.name, gameSystem: 'Warhammer 40k Kill Team', venueMode: 'irl', format: 'swiss', swissRoundCount: 3, calendarEventId: event.id };
  const outcomes = await Promise.allSettled([1, 2].map(() => tx(client => tournaments.createAdmin({ client, user: admin, body }))));
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(r => r.status === 'rejected').reason.status, 409);
  const publicEvent = (await calendar.list({ client: pool, user: null, query: new URLSearchParams('month=2026-11') })).events[0];
  assert.equal(publicEvent.tournamentCreated, true);
  assert.equal(publicEvent.tournament, null);
  await pool.query("UPDATE tournaments SET logo_data='data:image/png;base64,aGVsbG8=' WHERE id=(SELECT tournament_id FROM calendar_events WHERE id=$1)",[event.id]);
  const hiddenPoster=(await calendar.list({client:pool,user:null,query:new URLSearchParams('month=2026-11')})).events[0];
  assert.equal(hiddenPoster.posterUrl,null);
  const adminEvent = (await calendar.getAdmin({ client: pool, user: admin, params: { id: event.id } })).event;
  assert.ok(adminEvent.tournament.id);
  assert.equal(adminEvent.posterUrl,`/api/tournament-logos/${adminEvent.tournament.id}`);
  await pool.query("UPDATE tournaments SET status='registration_open' WHERE id=$1", [adminEvent.tournament.id]);
  const published = (await calendar.list({ client: pool, user: null, query: new URLSearchParams('month=2026-11') })).events[0];
  assert.ok(published.tournament.slug);
  assert.equal(published.posterUrl,adminEvent.posterUrl);
  await pool.query('DELETE FROM tournaments WHERE id=$1', [adminEvent.tournament.id]);
  assert.equal((await calendar.getAdmin({ client: pool, user: admin, params: { id: event.id } })).event.tournamentCreated, false);
});
test('calendar persists participant settings and transfers rounds and roster size to tournament defaults', async()=>{
  const saved=await tx(client=>calendar.create({client,user:admin,body:{...data,participantMode:'team',teamSize:2,swissRoundCount:5,participantLimit:24}}));
  const event=saved.body.event;
  assert.equal(event.participantMode,'team');assert.equal(event.teamSize,2);assert.equal(event.swissRoundCount,5);
  assert.equal(event.tournamentType,'pairs');
  const detail=await calendar.getAdmin({client:pool,user:admin,params:{id:event.id}});
  assert.equal(detail.tournamentDefaults.swissRoundCount,5);assert.equal(detail.tournamentDefaults.registrationLimit,12);
  const updated=await tx(client=>calendar.update({client,user:admin,params:{id:event.id},body:{participantMode:'individual',swissRoundCount:4,expectedUpdatedAt:event.updatedAt}}));
  assert.equal(updated.event.participantMode,'individual');assert.equal(updated.event.teamSize,null);assert.equal(updated.event.swissRoundCount,4);
  const defaults=(await calendar.getAdmin({client:pool,user:admin,params:{id:event.id}})).tournamentDefaults;
  assert.equal(defaults.participantMode,'individual');assert.equal(Object.hasOwn(defaults,'teamSize'),false);
  const legacy=await tx(client=>calendar.update({client,user:admin,params:{id:event.id},body:{tournamentType:'teams',expectedUpdatedAt:updated.event.updatedAt}}));
  assert.equal(legacy.event.teamSize,3);assert.equal(legacy.event.participantMode,'team');assert.equal(legacy.event.swissRoundCount,4);
});

test('bad tournament creation rolls back the link; removing the event retains the tournament', async () => {
  const event = (await tx(client => calendar.create({ client, user: admin, body: data }))).body.event;
  await assert.rejects(tx(client => tournaments.createAdmin({ client, user: admin, body: { name: data.name, format: 'invalid', calendarEventId: event.id } })));
  assert.equal((await calendar.getAdmin({ client: pool, user: admin, params: { id: event.id } })).event.tournamentCreated, false);
  const created = await tx(client => tournaments.createAdmin({ client, user: admin, body: { name: data.name, gameSystem: 'Warhammer 40k Kill Team', calendarEventId: event.id } }));
  await tx(client => calendar.remove({ client, user: admin, params: { id: event.id } }));
  assert.equal(Number((await pool.query('SELECT count(*) FROM tournaments WHERE id=$1', [created.body.tournament.id])).rows[0].count), 1);
});

test('calendar participation is personal and excludes removed registrations and hidden tournaments', async () => {
  const event = (await tx(client => calendar.create({client,user:admin,body:data}))).body.event;
  const created = await tx(client => tournaments.createAdmin({client,user:admin,body:{name:data.name,gameSystem:'Warhammer 40k Kill Team',calendarEventId:event.id}}));
  const id = created.body.tournament.id;
  const listing = async user => (await calendar.list({client:pool,user,query:new URLSearchParams('month=2026-11')})).events[0];
  assert.equal((await listing(player)).isParticipant,false);
  const participant = await require('../../src/db/repositories/tournament-participants').insert(pool,{
    tournamentId:id,userId:player.id,displayName:player.name,displayNameKey:player.name.toLowerCase(),status:'joined',source:'self_join'
  });
  assert.equal((await listing(player)).isParticipant,false); // Draft stays hidden.
  await pool.query("UPDATE tournaments SET status='registration_open' WHERE id=$1",[id]);
  assert.equal((await listing(player)).isParticipant,true);
  assert.equal((await listing(null)).isParticipant,false);
  assert.equal((await listing(admin)).isParticipant,false); // Ownership is not participation.
  for(const status of ['withdrawn','removed']) {
    await pool.query('UPDATE tournament_participants SET status=$2 WHERE id=$1',[participant.id,status]);
    assert.equal((await listing(player)).isParticipant,false);
  }
});

test('calendar recognises a team roster member or captain, excluding replaced members and withdrawn rosters', async () => {
  const event = (await tx(client => calendar.create({client,user:admin,body:{...data,participantMode:'team',teamSize:3}}))).body.event;
  const created = await tx(client => tournaments.createAdmin({client,user:admin,body:{name:data.name,gameSystem:'Warhammer 40k Kill Team',participantMode:'team',teamSize:3,format:'swiss',pairingType:'shield_sword',calendarEventId:event.id}}));
  const id = created.body.tournament.id;
  await pool.query("UPDATE tournaments SET status='registration_open' WHERE id=$1",[id]);
  const team = await require('../../src/db/repositories/player-teams').insert(pool,{slug:'calendar-team',name:'Calendar team',nameKey:'calendar team',leaderUserId:admin.id});
  const roster = await require('../../src/db/repositories/team-rosters').insert(pool,{
    tournamentId:id,teamId:team.id,name:team.name,nameKey:team.nameKey,captainUserId:admin.id,registeredByUserId:admin.id,teamNameSnapshot:team.name
  },[{userId:player.id,slot:1,displayNameSnapshot:player.name,factionSnapshot:'Kommandos'}]);
  const participating = async user => (await calendar.list({client:pool,user,query:new URLSearchParams('month=2026-11')})).events[0].isParticipant;
  assert.equal(await participating(player),true);
  assert.equal(await participating(admin),true);
  assert.equal(await participating(null),false);
  await pool.query('UPDATE tournament_team_roster_members SET ended_at=NOW() WHERE roster_id=$1',[roster.id]);
  assert.equal(await participating(player),false);
  await pool.query("UPDATE tournament_team_rosters SET status='withdrawn' WHERE id=$1",[roster.id]);
  assert.equal(await participating(admin),false);
});

test('dated tournaments appear automatically, hide drafts, and move the same event across months in the supplied time zone', async () => {
  const created = await tx(client => tournaments.createAdmin({client,user:admin,body:{name:'Automatic cup',startsAt:'2026-11-30T21:30:00Z',calendarTimeZone:'Europe/Moscow',format:'swiss',swissRoundCount:4}}));
  const id=created.body.tournament.id;
  const list=async(month,user=admin)=>(await calendar.list({client:pool,user,query:new URLSearchParams({month})})).events;
  assert.equal((await list('2026-11')).length,0);
  const [event]=await list('2026-12');
  assert.equal(event.date,'2026-12-01');assert.equal(event.time,'00:30');
  assert.equal(event.entryFee,null);assert.equal(event.participantLimit,null);
  assert.equal(event.city,'');assert.equal(event.venue,'');assert.equal(event.swissRoundCount,4);
  const edited=await tx(client=>calendar.update({client,user:admin,params:{id:event.id},body:{name:'Custom announcement',participantLimit:'',entryFee:'',expectedUpdatedAt:event.updatedAt}}));
  assert.equal(edited.event.entryFee,null);assert.equal(edited.event.participantLimit,null);
  await tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:{description:'Description only',startsAt:'2026-11-30T21:30:00Z',calendarTimeZone:'Europe/London'}}));
  assert.equal((await list('2026-12'))[0].time,'00:30');
  assert.equal((await list('2026-12',null)).length,0);
  await tx(client=>tournaments.publishAdmin({client,user:admin,params:{id},body:{}}));
  assert.equal((await list('2026-12',null))[0].id,event.id);
  const patch={startsAt:'2026-12-31T21:15:00Z'};
  await tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:patch}));
  const [moved]=await list('2027-01');
  assert.equal(moved.id,event.id);assert.equal(moved.date,'2027-01-01');assert.equal(moved.time,'00:15');
  assert.equal((await list('2026-12')).length,0);
  await tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:patch}));
  assert.equal((await list('2027-01')).length,1);
  await tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:{
    startsAt:'2027-01-02T02:15:00Z',calendarTimeZone:'America/Los_Angeles'
  }}));
  const [relocated]=await list('2027-01');
  assert.equal(relocated.id,event.id);
  assert.equal(relocated.date,'2027-01-01');
  assert.equal(relocated.time,'18:15');
  assert.equal(relocated.timeZone,'America/Los_Angeles');
  assert.equal(Number((await pool.query('SELECT count(*) FROM calendar_events WHERE tournament_id=$1',[id])).rows[0].count),1);
});

test('visibility migration keeps previously removed listings hidden until restored', async () => {
  const {body:{tournament}} = await tx(client => tournaments.createAdmin({client,user:admin,body:{
    name:'Removed',startsAt:'2026-11-21T07:00:00Z',calendarTimeZone:'Europe/Moscow',entryFee:1500
  }}));
  const params = {id:tournament.id};
  const list = async () => (await calendar.list({client:pool,user:admin,query:new URLSearchParams('month=2026-11')})).events;
  await tx(async client => {
    await client.query('ALTER TABLE tournaments.calendar_events DROP COLUMN is_listed');
    await client.query('UPDATE tournaments.calendar_events SET event_date=NULL,start_time=NULL WHERE tournament_id=$1',[tournament.id]);
    await require('../../src/db/migrations/258_calendar_visibility').up(client);
  });
  assert.deepEqual(await list(),[]);
  const detail = await tournaments.getAdmin({client:pool,user:admin,params,query:new URLSearchParams()});
  assert.equal(detail.tournament.showInCalendar,false);
  await tx(client => tournaments.updateAdmin({client,user:admin,params,body:{showInCalendar:true}}));
  const [restored] = await list();
  assert.equal(restored.date,'2026-11-21');
  assert.equal(restored.time,'10:00');
  assert.equal(restored.entryFee,1500);
});

test('a hidden calendar choice survives scheduling, rescheduling and fee changes',async()=>{
  const {body:{tournament}}=await tx(client=>tournaments.createAdmin({client,user:admin,body:{name:'Hidden',showInCalendar:false}}));
  const params={id:tournament.id};
  const edit=body=>tx(client=>tournaments.updateAdmin({client,user:admin,params,body}));
  const list=async()=> (await calendar.list({client:pool,user:admin,query:new URLSearchParams('month=2026-11')})).events;
  assert.equal(tournament.showInCalendar,false);
  await edit({startsAt:'2026-11-04T09:00:00Z',calendarTimeZone:'Europe/Moscow',entryFee:1700});
  await edit({name:'Rescheduled',startsAt:'2026-11-07T10:00:00Z',calendarTimeZone:'Europe/Moscow'});
  assert.deepEqual(await list(),[]);
  await edit({showInCalendar:true});
  const [restored]=await list();
  assert.equal(restored.name,'Rescheduled');
  assert.equal(restored.date,'2026-11-07');
  assert.equal(restored.time,'13:00');
  assert.equal(restored.entryFee,1700);
  await edit({showInCalendar:true});
  assert.equal((await list()).length,1);
});

test('calendar visibility preserves curated dates and details on a linked announcement',async()=>{
  const {body:{event}}=await tx(client=>calendar.create({client,user:admin,body:data}));
  const {body:{tournament}}=await tx(client=>tournaments.createAdmin({client,user:admin,body:{
    name:'Other title',calendarEventId:event.id,startsAt:'2026-11-21T10:00:00Z',showInCalendar:false
  }}));
  const params={id:tournament.id};
  await tx(client=>tournaments.publishAdmin({client,user:admin,params,body:{}}));
  const list=async()=> (await calendar.list({client:pool,user:null,query:new URLSearchParams('month=2026-11')})).events;
  assert.deepEqual(await list(),[]);
  await tx(client=>tournaments.updateAdmin({client,user:admin,params,body:{showInCalendar:true}}));
  const [restored]=await list();
  for (const field of ['id','name','date','time','city','venue','address','entryFee']) assert.equal(restored[field],event[field]);
});

test('automatic events follow venue, roster, capacity and round edits without rescheduling', async () => {
  const {body:{tournament}} = await tx(client => tournaments.createAdmin({client,user:admin,body:{
    name:'Moscow', venueMode:'irl', venueAddress:'Москва, улица 1', startsAt:'2026-11-21T09:00:00Z',
    calendarTimeZone:'Europe/Moscow', entryFee:'1250,50', format:'swiss', swissRoundCount:4
  }}));
  const params = {id:tournament.id};
  const edit = body => tx(client => tournaments.updateAdmin({client,user:admin,params,body}));
  const current = async () => (await calendar.list({client:pool,user:admin,query:new URLSearchParams('month=2026-11')})).events[0];
  const first = await current();
  assert.equal(first.city,'Москва');
  assert.equal(first.entryFee,1250.5);
  await edit({name:'Kazan',venueAddress:'г. Казань, улица 2',participantMode:'team',pairingType:'shield_sword',
    teamSize:3,registrationLimit:12,swissRoundCount:5});
  const moved = await current();
  assert.equal(moved.id,first.id);
  assert.equal(moved.name,'Kazan');
  assert.equal(moved.address,'г. Казань, улица 2');
  assert.equal(moved.city,'Казань');
  assert.equal(moved.tournamentType,'teams');
  assert.equal(moved.teamSize,3);
  assert.equal(moved.participantLimit,36);
  assert.equal(moved.swissRoundCount,5);
  assert.equal(moved.time,'12:00');
  assert.equal(moved.entryFee,1250.5);
  await edit({startsAt:'2026-11-21T09:30:00Z',calendarTimeZone:'Asia/Yerevan'});
  const rescheduled = await current();
  assert.equal(rescheduled.timeZone,'Europe/Moscow');
  assert.equal(rescheduled.time,'12:30');
  await edit({venueMode:'tts',participantMode:'individual',format:'single_elimination',registrationLimit:null,singleEliminationSize:16});
  const online = await current();
  assert.equal(online.city,'');
  assert.equal(online.address,'');
  assert.equal(online.teamSize,null);
  assert.equal(online.tournamentType,'solo');
  assert.equal(online.participantLimit,16);
  assert.equal(online.swissRoundCount,4);
});

test('personal organizers can manage their tournament fee, including before scheduling', async () => {
  await pool.query('UPDATE accounts.users SET can_create_tournaments=TRUE WHERE id=$1',[player.id]);
  const organizer = await require('../../src/db/repositories/access').hydrate(pool,player);
  const create = entryFee => tx(client => tournaments.createAdmin({client,user:organizer,body:{
    name:'Personal',venueMode:'irl',entryFee,calendarTimeZone:'Europe/Moscow'
  }}));
  await assert.rejects(create('1.001'),{status:400});
  const {body:{tournament}} = await create(0);
  assert.equal(tournament.entryFee,0);
  const params = {id:tournament.id};
  const edit = (body,user=organizer) => tx(client => tournaments.updateAdmin({client,user,params,body}));
  const linked = async () => (await pool.query('SELECT id,event_date,entry_fee FROM calendar_events WHERE tournament_id=$1',[params.id])).rows;
  const [first] = await linked();
  assert.equal(first.event_date,null);
  assert.equal(Number(first.entry_fee),0);
  const {event} = await calendar.getAdmin({client:pool,user:organizer,params:{id:first.id}});
  assert.equal(event.viewer.canEdit,true);
  assert.equal(event.viewer.canDelete,true);
  await assert.rejects(edit({entryFee:100},{id:999,managedTournamentIds:[params.id]}),{status:403});
  await assert.rejects(edit({entryFee:100},{id:999}),{status:403});
  await assert.rejects(edit({entryFee:-1}),{status:400});
  const {tournament:initial} = await edit({description:'Before fee change'});
  const paid = await edit({entryFee:900.5,expectedEntryFee:0,expectedUpdatedAt:initial.updatedAt});
  assert.equal(paid.tournament.entryFee,900.5);
  assert.notEqual(paid.tournament.updatedAt,initial.updatedAt);
  await assert.rejects(edit({entryFee:10,expectedUpdatedAt:initial.updatedAt}),{status:409});
  await edit({startsAt:'2026-11-21T09:00:00Z'});
  assert.equal((await linked()).length,1);
  const get = async () => (await calendar.getAdmin({client:pool,user:admin,params:{id:first.id}})).event;
  assert.equal((await get()).entryFee,900.5);
  const before = await get();
  await tx(client => calendar.update({client,user:admin,params:{id:first.id},body:{entryFee:300,expectedUpdatedAt:before.updatedAt}}));
  await assert.rejects(edit({entryFee:null,expectedEntryFee:900.5}),{status:409});
  await edit({venueAddress:'Тула, улица 2'});
  assert.equal((await get()).entryFee,300);
  for (const entryFee of [null,0,1500]) {
    const result = await edit({entryFee});
    assert.equal(result.tournament.entryFee,entryFee);
    assert.equal((await get()).entryFee,entryFee);
  }
});

test('sync reuses a linked announcement and preserves its custom details while moving the date', async () => {
  const event=(await tx(client=>calendar.create({client,user:admin,body:data}))).body.event;
  const created=await tx(client=>tournaments.createAdmin({client,user:admin,body:{name:'Different tournament title',calendarEventId:event.id,startsAt:'2026-11-22T07:00:00Z',calendarTimeZone:'Europe/Moscow'}}));
  const id=created.body.tournament.id;
  await tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:{startsAt:'2026-12-01T08:00:00Z',
    name:'New tournament title',venueMode:'irl',venueAddress:'Казань, улица 1',registrationLimit:4}}));
  const moved=(await calendar.getAdmin({client:pool,user:admin,params:{id:event.id}})).event;
  await pool.query("UPDATE tournaments SET status='registration_open' WHERE id=$1",[id]);
  const query=new URLSearchParams();
  const params={slug:created.body.tournament.slug};
  const detail=async()=> (await tournaments.getPublic({client:pool,user:null,params,query})).tournament;
  const list=await tournaments.listPublic({client:pool,user:null,query});
  const management=await tournaments.getAdmin({client:pool,user:admin,params:{id},query});
  for (const item of [list.tournaments[0],await detail(),management.tournament]) {
    assert.equal(item.calendarTimeZone,'Europe/Moscow');
    assert.equal(item.entryFee,data.entryFee);
  }
  for (const value of [0,null]) {
    await pool.query('UPDATE calendar_events SET entry_fee=$1 WHERE tournament_id=$2',[value,id]);
    assert.equal((await detail()).entryFee,value);
  }
  assert.equal(moved.id,event.id);assert.equal(moved.date,'2026-12-01');assert.equal(moved.time,'11:00');
  for(const field of ['name','city','venue','address','entryFee','participantLimit'])assert.equal(moved[field],event[field]);
  assert.equal(Number((await pool.query('SELECT count(*) FROM calendar_events WHERE tournament_id=$1',[id])).rows[0].count),1);
});

test('undated tournaments appear after scheduling and retain their linked event when unscheduled and scheduled again', async () => {
  const created=await tx(client=>tournaments.createAdmin({client,user:admin,body:{name:'Later',participantMode:'team',teamSize:2,pairingType:'doubles',venueMode:'irl',format:'swiss',registrationLimit:12}}));
  const id=created.body.tournament.id;
  const linked=()=>pool.query('SELECT * FROM calendar_events WHERE tournament_id=$1',[id]);
  assert.equal((await linked()).rows.length,0);
  await tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:{startsAt:'2026-11-25T09:00:00Z'}}));
  const [first]=(await linked()).rows;
  assert.equal(first.tournament_type,'pairs');assert.equal(first.team_size,2);assert.equal(Number(first.participant_limit),24);
  await tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:{startsAt:null}}));
  assert.equal((await linked()).rows[0].event_date,null);
  assert.equal((await calendar.list({client:pool,user:admin,query:new URLSearchParams('month=2026-11')})).events.length,0);
  await tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:{startsAt:'2026-11-26T09:00:00Z'}}));
  assert.equal((await linked()).rows[0].id,first.id);
  await assert.rejects(tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:{startsAt:'2026-11-27T09:00:00Z',calendarTimeZone:'invalid/zone'}})),{status:400});
  await assert.rejects(tx(client=>tournaments.updateAdmin({client,user:admin,params:{id},body:{startsAt:'2100-01-01T09:00:00Z'}})),{status:400});
});


test('creating an unlinked calendar announcement does not grant tournament organizer access', async () => {
  let organizer = await users.insert(pool, { name: 'CalendarOrganizer', passwordHash: 's:h', rating: 1000 });
  await pool.query('UPDATE accounts.users SET can_create_tournaments=TRUE WHERE id=$1', [organizer.id]);
  organizer = await require('../../src/db/repositories/access').hydrate(pool, organizer);
  assert.equal(organizer.isAdmin, false);
  const route = routes.find(r => r.path === '/api/admin/calendar-events' && r.method === 'POST');
  const authorized = await require('../../src/api/authorization').authorize({ client: pool, user: organizer, params: {}, route });
  const saved = await tx(client => calendar.create({ client, user: authorized, body: data }));
  assert.equal(saved.status, 201);
  const event = saved.body.event;
  const stored = await pool.query('SELECT created_by FROM tournaments.calendar_events WHERE id=$1', [event.id]);
  assert.equal(event.viewer.canEdit, false);
  assert.equal(event.viewer.canCreateTournament, false);
  assert.equal(stored.rows[0].created_by, organizer.id);
  const visible = await calendar.list({ client: pool, user: null, query: new URLSearchParams('month=2026-11') });
  assert.deepEqual(visible.events.find(e => e.id === event.id)?.organizer, { id: organizer.id, name: organizer.name });
  await assert.rejects(calendar.getAdmin({ client: pool, user: organizer, params: { id: event.id } }), { status: 403 });
  await assert.rejects(tx(client => calendar.update({ client, user: organizer, params: { id: event.id }, body: { ...data, expectedUpdatedAt: event.updatedAt } })), { status: 403 });
  await assert.rejects(tx(client => calendar.remove({ client, user: organizer, params: { id: event.id } })), { status: 403 });
  await assert.rejects(tx(client => calendar.create({ client, user: { ...player, managedTournamentIds: [1] }, body: data })), { status: 403 });
  await pool.query('UPDATE accounts.users SET can_create_tournaments=FALSE WHERE id=$1', [organizer.id]);
  const revoked = await require('../../src/db/repositories/access').hydrate(pool, organizer);
  await assert.rejects(require('../../src/api/authorization').authorize({ client: pool, user: revoked, params: {}, route }), { status: 403 });
  await assert.rejects(tx(client => calendar.create({ client, user: revoked, body: data })), { status: 403 });
});
