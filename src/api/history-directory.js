const { avatarUrl } = require("../domain/avatars");
const { teamLogoColumn } = require("../db/repositories/player-teams");
const { teamResults } = require("../db/repositories/season-standings");
const { createHash } = require("node:crypto");
const { HttpError } = require("../http/io");
const { acquireRatingWriteLock } = require("../db/rating-write-lock");
const { eventIdentity, canShareHistoricalClub } = require("../domain/history-ratings");
const { importHistory, noFactionStats, archiveTeams, removeUnusedTeams } = require("./history-ratings");
const { listSeasonRatings } = require("./rating-replay");
const { ratingSeasons, currentRatingSeason, seasons, isPreviousEdition } = require("../../public/game-data");
const rankedSeasons = ratingSeasons.filter(s => s.startsAt && !isPreviousEdition(s.startsAt));
const { scoreTeam } = require("../domain/kill-team-statistics");
const { normalizeName } = require("../domain/validation");
const { requirePositiveIntId } = require("./params");

function fail(message, code=400) { throw new HttpError(code, message); }
function ensureAdmin(user) { if (!user?.isAdmin) fail("Administrator rights required",403); }
const digest = key => createHash("sha256").update(key).digest("hex").slice(0,24);
const eventPeople = event => event.teams ? event.entries.flatMap(t=>t.members || []) : event.entries;
const eventTeams = event => event.teams ? event.entries : [];
const clubName = value => normalizeName(String(value || "").normalize("NFKC")).toLocaleLowerCase("en-US");
const organization = event => event.key.startsWith("tg-") ? "Thundergrounds" : "Engage Zone League";

async function archiveRows(client, includePending=false) {
  const result = await client.query(`SELECT tournament_id, payload FROM history_events` +
    (includePending ? " UNION ALL SELECT NULL, payload FROM history_pending" : ""));
  return result.rows.map(row=>({...row.payload, tournamentId:row.tournament_id}));
}

// The number printed in the source table. Entrants eliminated before the
// playoffs have no overall place there, only the one in their group.
function officialPlace(event,seat) {
  if (Number.isSafeInteger(seat.rank)) return {rank:seat.rank};
  // Group tables keep the rank as it was printed, for example "5".
  const row=event.standings?.find(r=>r.entryId===seat.id && r.group && /^[1-9]\d*$/.test(r.rank));
  return row && {rank:Number(row.rank),group:row.group};
}
function addPlaces(players,events) {
  for (const player of players.values()) player.places={};
  for (const event of events) for (const seat of event.entries) {
    const place=officialPlace(event,seat);
    if (!place) continue;
    for (const person of event.teams ? seat.members || [] : [seat]) {
      const player=players.get(person.identityId);
      if (player) player.places[event.key]=event.teams ? {...place,team:seat.name} : place;
    }
  }
}

function makeDirectory(events) {
  const players = new Map(), teams = new Map();
  function add(entry,event,group) {
    if (entry.placeholder || entry.isProxy || !entry.identityId) return;
    const id = entry.identityId;
    if (!group.has(id)) group.set(id,{id,name:entry.name,userId:entry.userId || null,
      teamId:entry.teamId || null,aliases:[],eventKeys:[]});
    const person = group.get(id);
    if (!person.aliases.includes(entry.name)) person.aliases.push(entry.name);
    if (!person.eventKeys.includes(event.key)) person.eventKeys.push(event.key);
  }
  for(const event of events) {
    for(const entry of eventPeople(event)) add(entry,event,players);
    for(const entry of eventTeams(event)) add(entry,event,teams);
  }
  return {players,teams};
}

// One guest can cover several aliases, solo events and team rosters. A
// request covers exactly these seats, even if the source is later reimported.
function claimCandidates(events,requestedId) {
  const candidates=new Map(), blocked=new Set();
  for (const event of events) {
    const rosters=new Map();
    for (const team of eventTeams(event)) {
      blocked.add(team.identityId);
      for (const member of team.members || []) rosters.set(member,team.id);
    }
    const people=eventPeople(event);
    const occupied=new Set(people.map(p=>p.userId).filter(Boolean));
    for (const p of people) {
      const id=p.identityId;
      if (requestedId && id!==requestedId) continue;
      if (!id || p.userId || p.placeholder || p.isProxy) { blocked.add(id); continue; }
      if (!candidates.has(id)) candidates.set(id,{seats:[],publicSeats:[],occupied:[]});
      const candidate=candidates.get(id);
      const seat=JSON.stringify([event.key,event.tournamentId,event.start,rosters.get(p),p.id,p.name,p.bindingReviewed]);
      candidate.seats.push(seat);
      candidate.occupied.push(occupied);
      if (event.tournamentId) {
        candidate.name ||= p.name;
        candidate.publicSeats.push(seat);
      }
    }
  }
  for (const [id,candidate] of candidates) {
    if (blocked.has(id) || !candidate.publicSeats.length) { candidates.delete(id); continue; }
    candidate.publicVersion=digest(JSON.stringify(candidate.publicSeats.sort()));
    candidate.version=candidate.seats.length===candidate.publicSeats.length ? candidate.publicVersion
      : digest(JSON.stringify(candidate.seats.sort()));
  }
  return candidates;
}

function canClaim(candidate,userId) {
  return candidate && !candidate.occupied.some(ids=>ids.has(userId));
}

async function archiveClaims(client,user,events,players) {
  const candidates=claimCandidates(events);
  for (const [id,candidate] of candidates) {
    if (canClaim(candidate,user.id)) players.get(id).claimVersion=candidate.publicVersion;
  }
  const {rows:mine}=await client.query(`SELECT DISTINCT ON (identity_id) identity_id AS "identityId",
      guest_name AS "guestName",status FROM history_identity_claims
    WHERE user_id=$1 ORDER BY identity_id,id DESC`,[user.id]);
  if (!user.isAdmin) return {mine};
  const {rows}=await client.query(`SELECT c.id,c.identity_id AS "identityId",c.guest_name AS "guestName",
      c.user_id AS "userId",u.name AS "userName",c.note,c.created_at AS "createdAt",c.seat_version
    FROM history_identity_claims c JOIN users u ON u.id=c.user_id
    WHERE c.status='pending' ORDER BY c.id`);
  return {mine,pending:rows.map(({seat_version,...claim})=>{
    const candidate=candidates.get(claim.identityId);
    return {...claim,canApprove:!!canClaim(candidate,claim.userId) && candidate.version===seat_version};
  })};
}

async function requestClaim({client,user,body}) {
  if (!user) fail("You need to sign in",401);
  const {identityId,version,note=""}=body;
  if (typeof identityId!=="string" || !identityId || typeof version!=="string" ||
      typeof note!=="string" || note.length>500 || note.includes("\0")) fail("Invalid request");
  await acquireRatingWriteLock(client);
  const candidate=claimCandidates(await archiveRows(client,true),identityId).get(identityId);
  if (!canClaim(candidate,user.id) || candidate.publicVersion!==version) fail("Guest record unavailable",409);
  const result=await client.query(`INSERT INTO history_identity_claims(user_id,identity_id,guest_name,seat_version,note)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
    [user.id,identityId,candidate.name,candidate.version,note.trim()]);
  if (!result.rowCount) fail("Request already pending",409);
  return {id:result.rows[0].id,status:"pending"};
}

async function reviewClaim({client,user,params,body}) {
  ensureAdmin(user);
  const id=requirePositiveIntId(params.id,404,"Request not found");
  if (id>2147483647) fail("Request not found",404);
  if (!["approved","declined"].includes(body.status)) fail("Invalid decision");
  await acquireRatingWriteLock(client);
  const {rows:[claim]}=await client.query("SELECT * FROM history_identity_claims WHERE id=$1 FOR UPDATE",[id]);
  if (!claim) fail("Request not found",404);
  if (claim.status!=="pending") fail("Request already reviewed",409);
  if (body.status==="approved") {
    return editIdentity({client,user,body:{id:claim.identity_id,userId:claim.user_id},claim});
  }
  await client.query(`UPDATE history_identity_claims SET status='declined',reviewed_at=now(),reviewed_by=$2
    WHERE id=$1`,[id,user.id]);
  return {ok:true};
}

function uniqueSeats(event) {
  for(const [group,field] of [[eventPeople(event),"userId"],[eventTeams(event),"teamId"]]) {
    const bound = new Map(), seen = new Map();
    for(const item of group) {
      const id=item[field];
      const repeated = [id && bound.get(id), item.identityId && seen.get(item.identityId)].filter(Boolean);
      if (repeated.some(prior => field !== "teamId" || !canShareHistoricalClub(prior, item))) {
        fail("Игрок или команда уже есть в турнире «"+event.name+"»",409);
      }
      if(id) bound.set(id,item);
      if(item.identityId) seen.set(item.identityId,item);
    }
  }
}

async function historicalTeam(client, entry) {
  const slug="archive-"+digest(entry.identityId);
  const prior=(await client.query("SELECT id FROM player_teams WHERE slug=$1",[slug])).rows[0];
  if (prior) return prior.id;
  // No rights, invitation or active membership for an unclaimed historical roster.
  const {rows:[row]}=await client.query(`INSERT INTO player_teams(slug,name,name_key,archived_at)
    VALUES($1,$2,$1,now()) RETURNING id`,[slug,entry.name]);
  return row.id;
}

// A refreshed export can add new rounds. Keep the administrator's decisions
// on existing seats and fixtures, even when two historical names were merged.
function retainReviews(event, previous) {
  if (!previous) return;
  for (const entries of [eventPeople,eventTeams]) {
    const prior=new Map(entries(previous).map(p=>[p.id,p]));
    for (const entry of entries(event)) {
      const seat=prior.get(entry.id);
      if (!seat?.bindingReviewed) continue;
      if (seat.name!==entry.name) fail("Изменился участник в проверенной строке турнира "+event.name,409);
      Object.assign(entry,{bindingReviewed:true,identityId:seat.identityId,userId:seat.userId,teamId:seat.teamId,sharedClubReviewed:seat.sharedClubReviewed===true});
    }
  }
  const fixtures=e=>e.matches.flatMap(m=>[m,...(m.boards||[])]);
  const corrections=new Map(fixtures(previous).filter(m=>m.reviewed).map(m=>[m.key,m]));
  for (const m of fixtures(event)) {
    const saved=corrections.get(m.key);
    if(!saved) continue;
    for (const side of ["a","b"]) {
      if(saved[side]?.entryId!==m[side]?.entryId) fail("Состав проверенной пары изменился в турнире "+event.name,409);
      if(m[side]) m[side].score=saved[side].score;
    }
    for(const field of ["reviewed","resultType","technical","verified","reportedOutcome","excluded"]) m[field]=saved[field];
  }
  if(previous.reviewSettings) {
    event.reviewSettings={...previous.reviewSettings};
    Object.assign(event,previous.reviewSettings);
  }
}
async function stageHistory(client, input) {
  await acquireRatingWriteLock(client);
  const providers=(await client.query("SELECT id,name FROM tournament_providers WHERE archived_at IS NULL")).rows;
  const stored=await archiveRows(client,true);
  const directory=makeDirectory(stored);
  // Match only unambiguous names. A reviewed association always takes precedence.
  const clubs=new Map();
  const byTeam=new Map([...directory.teams.values()].map(t=>[t.teamId,t.id]));
  if (input.some(e=>e.teams)) {
    const {rows}=await client.query("SELECT id,name FROM player_teams WHERE archived_at IS NULL OR (slug=name_key AND slug LIKE 'archive-%')");
    for (const row of rows) {
      const name=clubName(row.name);
      if (name) clubs.set(name,clubs.has(name) ? null : row.id);
    }
  }
  const prior=new Map(stored.map(e=>[e.key,e]));
  const out=[];
  for(const source of input) {
    const {key,mirror,venueMode}=eventIdentity(source);
    const event={...structuredClone(source),key,venueMode};
    if(mirror || event.existingTournamentId || !event.entries?.length) { out.push(event); continue; }
    retainReviews(event,prior.get(key));
    const org=organization(event);
    event.providerId ??= providers.find(p=>p.name===org || p.name===org+" Tournament System")?.id;
    for(const p of eventPeople(event)) {
      p.identityId ||= "p-"+digest(p.userId ? "user:"+p.userId : "seat:"+p.id);
      const previous=directory.players.get(p.identityId);
      if(previous) p.userId=previous.userId;
    }
    for(const team of eventTeams(event)) {
      const name=clubName(team.name);
      const previous=directory.teams.get(team.identityId);
      const match=previous?.teamId || team.teamId || clubs.get(name);
      team.identityId ||= byTeam.get(match) || "t-"+digest(match ? "team:"+match : name ? "team-name:"+name : "seat:"+team.id);
      team.teamId = match || await historicalTeam(client,team);
      if (name && !clubs.has(name)) clubs.set(name,team.teamId);
      if (!byTeam.has(team.teamId)) byTeam.set(team.teamId,team.identityId);
    }
    uniqueSeats(event);
    if(event.needsDate) {
      await client.query(`INSERT INTO history_pending(history_key,payload)
        SELECT $1,$2 WHERE NOT EXISTS (SELECT 1 FROM history_events WHERE history_key=$1)
        ON CONFLICT DO NOTHING`,[key,event]);
    } else {
      await client.query("DELETE FROM history_pending WHERE history_key=$1",[key]);
    }
    out.push(event);
  }
  return out;
}

function summary(event) {
  const {key,name,start,venueMode,format,seasonId,teams,teamSize,url,tournamentId,needsVenue,needsDate}=event;
  return {key,name,start:needsDate?null:start,venueMode,organization:organization(event),seasonId,format,teams:!!teams,
    teamSize,url,tournamentId,needsVenue,needsDate,previousEdition:!!event.previousEdition,archiveOnly:!!event.archiveOnly,
    entryCount:event.entries.length,matchCount:event.matches.length,
    heldCount:event.matches.filter(m=>m.heldReason).length,
    ratedTeam:event.ratedTeam!==false,ratedIndividual:event.ratedIndividual!==false,factionStats:event.factionStats!==false};
}
async function archiveList({client,user,query}) {
  const events=await archiveRows(client,user?.isAdmin);
  if (query?.get("section")==="teams") {
    const all=query.get("scope")==="all";
    const clubs=await client.query(`SELECT p.id,p.name,p.slug,p.archived_at,p.rating_tts,p.rating_irl,p.rating_combined,
        COUNT(DISTINCT r.tournament_id)::int AS tournaments,
        (SELECT count(*)::int FROM player_team_memberships m WHERE m.team_id=p.id AND m.ended_at IS NULL) AS member_count
      FROM player_teams p LEFT JOIN tournament_team_rosters r ON r.team_id=p.id GROUP BY p.id`);
    const teams=new Map();
    for(const club of clubs.rows) {
      teams.set(club.id,{id:club.id,name:club.name,slug:club.slug,archived:Boolean(club.archived_at),
        memberCount:club.member_count,tournaments:club.tournaments,ratings:{tts:club.rating_tts,irl:club.rating_irl,combined:club.rating_combined},events:[]});
    }
    for (const e of events.filter(e=>e.teams && !e.needsDate)) for (const entry of e.entries) {
      const club=teams.get(entry.teamId);
      if (!club) continue;
      club.events.push({key:e.key,name:e.name,start:e.start,venue:e.venueMode,
        identity:entry.identityId,teamName:entry.name,rank:entry.rank,members:(entry.members||[]).map(m=>m.name)});
    }
    return {teams:[...teams.values()].filter(t=>all || t.events.length)};
  }
  const {players,teams}=makeDirectory(events);
  const archived=new Set((await client.query("SELECT id FROM player_teams WHERE archived_at IS NOT NULL")).rows.map(t=>t.id));
  for (const team of teams.values()) team.guest=archived.has(team.teamId);
  addPlaces(players,events);
  const claims=user && await archiveClaims(client,user,events,players);
  return {events:events.map(summary),players:[...players.values()],teams:[...teams.values()],...(claims && {claims})};
}
function entryView(e) {
  const {id,name,identityId,teamId,userId,rank,faction,points,placeholder,isProxy}=e;
  return {id,name,identityId,teamId,userId,rank,faction,points,placeholder,isProxy,members:e.members?.map(entryView)};
}
function matchView(m,names) {
  const {key,stage,round,no,group,reportedOutcome,playedAt,series,heldReason,checks,resultType}=m;
  const side = x=>x && ({entryId:x.entryId, name:names.entries.get(x.entryId) || x.name,score:x.score,
    faction:x.faction,points:x.points,forfeit:x.forfeit});
  return {key,stage,round,no,group,reportedOutcome,playedAt,series,heldReason,checks:m.reviewed?[]:checks,resultType,
    a:side(m.a),b:side(m.b),boards:m.boards?.map(b=>matchView(b,{entries:names.members}))};
}
function namesIn(event) {
  return {entries:new Map(event.entries.map(e=>[e.id,e.name])),members:new Map(eventPeople(event).map(e=>[e.id,e.name]))};
}
async function archiveEvent({client,params,user}) {
  const result=await client.query("SELECT tournament_id,payload FROM history_events WHERE history_key=$1"+
    (user?.isAdmin?" UNION ALL SELECT NULL,payload FROM history_pending WHERE history_key=$1":""),[params.key]);
  const row=result.rows[0];
  if(!row) fail("Турнир не найден",404);
  const e=row.payload, names=namesIn(e);
  const slugs=e.teams ? new Map((await client.query("SELECT id,slug FROM player_teams WHERE id=ANY($1::int[])",
    [e.entries.map(team=>team.teamId).filter(Boolean)])).rows.map(team=>[team.id,team.slug])) : null;
  const entries=e.entries.map(entry=>slugs ? {...entryView(entry),teamSlug:slugs.get(entry.teamId)} : entryView(entry));
  return {event:{...summary({...e,tournamentId:row.tournament_id}), entries,period:e.period,
    byes:e.byes||[],stageLabels:e.stageLabels,links:{standings:e.links?.standings},
    standings:e.standings?.map(({stage,group,rank,name,record,entryId})=>({stage,group,rank,name,record,entryId})),
    matches:e.matches.map(m=>matchView(m,names))}};
}

async function admin({client,user}) {
  ensureAdmin(user);
  const held=[],comparisons=[];
  for(const e of await archiveRows(client,true)) {
    const names=namesIn(e);
    for(const m of e.matches.flatMap(x=>[x,...(x.boards||[])])) {
      const pending=m.heldReason && !["unverified-venue","bye","placeholder","forfeit","technical","technical_draw","excluded","cancelled","double_forfeit"].includes(m.heldReason);
      const compare=m.ezl?.sameScore===false && Array.isArray(m.ezl.scores) && m.ezl.scores.length===2;
      if(!pending && !compare) continue;
      const lookup=e.teams && !e.matches.includes(m)?{entries:names.members}:names;
      const item={...matchView(m,lookup),eventKey:e.key,eventName:e.name,reason:m.heldReason};
      if(compare) {
        item.ezlScores=m.ezl.scores;
        item.sourceScores=m.sourceScores;
        item.differentWinner=m.ezl.sameOutcome===false;
        item.reviewed=!!m.reviewed;
        comparisons.push(item);
      }
      if(pending) held.push(item);
    }
  }
  return {held,comparisons,users:(await client.query("SELECT id,name FROM users ORDER BY name")).rows,
    teams:(await client.query("SELECT id,name FROM player_teams WHERE archived_at IS NULL ORDER BY name")).rows,
    audit:(await client.query("SELECT action,created_at AS at,label AS name FROM history_changes ORDER BY id DESC LIMIT 150")).rows};
}
async function save(client,user,events,action,label,details) {
  const ready=[];
  const pendingKeys=events.filter(e=>e.needsDate && e.teams).map(e=>e.key);
  const oldTeams=pendingKeys.length ? await archiveTeams(client,pendingKeys) : [];
  for(const event of events) {
    uniqueSeats(event);
    if(event.needsDate) {
      await client.query("UPDATE history_pending SET payload=$2 WHERE history_key=$1",[event.key,event]);
    } else ready.push(event);
  }
  if(ready.length) {
    await client.query("DELETE FROM history_pending WHERE history_key=ANY($1::text[])",[ready.map(e=>e.key)]);
    const result=await importHistory(client,ready,{replace:true});
    if(result.inserted.length!==ready.length) fail("Конфликт с существующим турниром",409);
  }
  await removeUnusedTeams(client,oldTeams);
  await client.query("INSERT INTO history_changes(actor_id,action,label,details) VALUES($1,$2,$3,$4)",
    [user.id,action,label,{...details,keys:events.map(e=>e.key)}]);
  return {ok:true};
}

async function editIdentity({client,user,body,claim}) {
  ensureAdmin(user);
  await acquireRatingWriteLock(client);
  const events=await archiveRows(client,true);
  if (claim) {
    const candidate=claimCandidates(events,claim.identity_id).get(claim.identity_id);
    if (!canClaim(candidate,claim.user_id) || candidate.version!==claim.seat_version) fail("Guest record changed",409);
  }
  const {players,teams}=makeDirectory(events);
  const isTeam=teams.has(body.id);
  const group=isTeam?teams:players, field=isTeam?"teamId":"userId";
  const old=group.get(body.id);
  if(!old) fail("Запись не найдена",404);
  const target=group.get(body.mergeInto);
  if(body.mergeInto && (!target || target===old)) fail("Выберите другую запись");
  const id=target?target[field]:body[field];
  if(!target && id!==null) {
    if(!Number.isSafeInteger(id) || id<=0) fail("Неверный идентификатор");
    const result=await client.query(isTeam?"SELECT id FROM player_teams WHERE id=$1 AND archived_at IS NULL":
      "SELECT id FROM users WHERE id=$1",[id]);
    if(!result.rowCount) fail("Профиль не найден",404);
  }
  const changed=events.filter(e=>old.eventKeys.includes(e.key));
  for(const event of changed) {
    for(const item of isTeam?eventTeams(event):eventPeople(event)) {
      if(item.identityId!==old.id) continue;
      item.identityId=target?.id || old.id;
      item.bindingReviewed=true;
      item[field]=id || (isTeam?await historicalTeam(client,item):null);
    }
  }
  // The archive replay rebuilds games with new IDs. Preserve private game
  // notes by matching the same author, tournament and source fixture.
  const tournamentIds=changed.map(e=>e.tournamentId).filter(Boolean);
  const notes=tournamentIds.length ? (await client.query(`SELECT n.user_id,n.game_id,g.tournament_id,
      g.result->>'historicalKey' AS fixture
    FROM gamelog.game_notes n JOIN tournaments.game_log_games g USING(user_id,game_id)
    WHERE g.tournament_id=ANY($1::int[]) FOR UPDATE OF n`,[tournamentIds])).rows : [];
  const result=await save(client,user,changed,target?"Объединение":id?"Привязка":"Отвязка",old.name,
    {id:old.id,previous:old[field],next:id,mergedInto:target?.id,claimId:claim?.id});
  if (notes.length) await client.query(`UPDATE gamelog.game_notes n SET game_id=g.game_id
    FROM jsonb_to_recordset($1::jsonb) AS prior(user_id int,game_id int,tournament_id int,fixture text)
    JOIN tournaments.game_log_games g ON g.user_id=prior.user_id AND g.tournament_id=prior.tournament_id
      AND g.result->>'historicalKey'=prior.fixture
    WHERE n.user_id=prior.user_id AND n.game_id=prior.game_id`,[JSON.stringify(notes)]);
  // Manual links and merges also invalidate any requests for the previous seats.
  if (!isTeam) await client.query(`UPDATE history_identity_claims
    SET status=CASE WHEN id=$1 THEN 'approved' ELSE 'declined' END,reviewed_at=now(),reviewed_by=$2
    WHERE identity_id=ANY($3::text[]) AND status='pending'`,[claim?.id,user.id,[old.id,target?.id].filter(Boolean)]);
  return result;
}
async function resolveMatch({client,user,body}) {
  ensureAdmin(user);
  await acquireRatingWriteLock(client);
  const event=(await archiveRows(client,true)).find(e=>e.key===body.eventKey);
  if(!event) fail("Турнир не найден",404);
  if(body.key) {
    const match=event.matches.flatMap(m=>[m,...(m.boards||[])]).find(m=>m.key===body.key);
    if(!match) fail("Партия не найдена",404);
    const kind=body.resultType || (body.reportedOutcome==="technical"?"forfeit":"played");
    if(!["played","forfeit","bye","cancelled","double_forfeit","technical_draw","concession","disputed","series","winner_only"].includes(kind)) fail("Неверный тип результата");
    if(kind==="technical_draw") {
      if(!match.a || !match.b) fail("Для технической ничьей нужны два участника");
      match.a.score=match.b.score=0;
      match.reportedOutcome="draw";
    }
    const played=["played","series","winner_only","concession"].includes(kind);
    if(played) {
      if(!match.a || !match.b || !["a","b","draw"].includes(body.reportedOutcome)) fail("Укажите результат");
      for(const [s,value] of [[match.a,body.scoreA],[match.b,body.scoreB]]) {
        if(value==null && ["winner_only","concession"].includes(kind)) {s.score=null;continue;}
        if(!Number.isSafeInteger(value)||value<0||value>9999) fail("Проверьте счёт");
        s.score=value;
      }
      match.reportedOutcome=body.reportedOutcome;
    }
    delete match.excluded;
    match.technical=!played && kind!=="disputed";
    match.resultType=kind;
    match.reviewed=true;
    match.verified=played;
  } else if(body.start) {
    const date=String(body.start);
    if(!event.needsDate || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10)!==date) fail("Проверьте дату турнира");
    event.start=date+"T12:00:00+03:00";
    event.needsDate=false;
    event.reviewSettings={...event.reviewSettings,start:event.start,needsDate:false};
  } else if(body.venueMode) {
    if(!["irl","tts"].includes(body.venueMode)) fail("Неизвестная площадка");
    event.venueOverride=body.venueMode;
    event.needsVenue=false;
    event.teamRatingPolicy=null;
    event.reviewSettings={...event.reviewSettings,venueOverride:event.venueOverride,needsVenue:false};
  } else {
    const keys=["ratedIndividual","ratedTeam","factionStats"].filter(k=>typeof body[k]==="boolean");
    if(!keys.length) fail("Нет изменений");
    if(event.previousEdition && keys.some(key=>body[key])) fail("Матчи прошлой редакции исключены из Elo и статистики",409);
    if(event.archiveOnly && keys.some(key=>body[key])) fail("Турнир сохранён только в истории",409);
    event.reviewSettings ||= {};
    for(const key of keys) event.reviewSettings[key]=event[key]=body[key];
  }
  return save(client,user,[event],"Исправление",event.name,{key:body.key,kind:body.resultType,venueMode:body.venueMode});
}
function aggregateFactions(events,venue) {
  const summary=new Map();
  for(const e of events) {
    if(e.factionStats===false || e.needsVenue || (venue!=="combined" && e.venueMode!==venue)) continue;
    const names=new Map(eventPeople(e).map(p=>[p.id,p.faction]));
    for(const m of e.matches.flatMap(m=>e.teams || m.boards?.length?m.boards:[m])) {
      if(!m || m.heldReason || !m.a || !m.b || noFactionStats(e,m)) continue;
      const pair=[m.a,m.b].map(s=>scoreTeam({faction:s.faction || names.get(s.entryId)}));
      if(!pair[0] || !pair[1] || pair[0]===pair[1]) continue;
      for(const [i,name] of pair.entries()) {
        const key=JSON.stringify([e.seasonId,name]);
        if(!summary.has(key)) summary.set(key,{name,seasonId:e.seasonId,games:0,wins:0,draws:0,losses:0});
        const row=summary.get(key);
        row.games++;
        row[m.reportedOutcome==="draw"?"draws":m.reportedOutcome===(i?"b":"a")?"wins":"losses"]++;
      }
    }
  }
  return [...summary.values()];
}
async function ratings({client,query,user}) {
  const venueMode=query.get("venueMode") || "combined";
  const board=query.get("board");
  if (!["combined","irl","tts"].includes(venueMode)) fail("Неизвестная площадка");
  const rows=board==="teams"?[]:await listSeasonRatings(client,{venueMode});
  const compare=user?.isAdmin && board!=="teams" && board!=="players";
  const users=board==="teams" ? new Map() : new Map((await client.query("SELECT id,name,avatar_version FROM users")).rows
    .map(u=>[u.id,{name:u.name,avatarUrl:avatarUrl(u.id,u.avatar_version)}]));
  const players=rows.map(r=>({...r,...users.get(r.userId)}));
  if (board==="players") return {ratings:players,seasons:rankedSeasons};
  const before=compare?(await client.query(`SELECT b.*,u.rating_tts,u.rating_irl,u.rating_combined
    FROM history_before b JOIN users u ON u.id=b.user_id`)).rows.map(b=>({
    userId:b.user_id,name:users.get(b.user_id)?.name,venueMode,end:b[venueMode],after:b["rating_"+venueMode]})):[];
  const teamHistory=new Map(), totals=new Map();
  const matches=await client.query(`WITH clubs AS MATERIALIZED (
      SELECT pt.id,pt.name,pt.slug,${teamLogoColumn} FROM player_teams pt
    )
    SELECT m.*, p.id,p.name,p.slug,p.logo_data,b.irl,b.tts FROM (${teamResults("$1","NULL","NULL")}) m
    JOIN clubs p ON p.id=m.team_id LEFT JOIN history_team_before b ON b.team_id=p.id
    ORDER BY m.completed_at,COALESCE(m.history_key,'') COLLATE "C",m.match_id`,[venueMode]);
  for(const row of matches.rows) {
    if(!row.elo) continue;
    const track=venueMode==="combined" ? "combined" : row.venue_mode;
    const key=track+"/"+row.id;
    const seasonId=currentRatingSeason(row.completed_at).id;
    const base={teamId:row.id,name:row.name,slug:row.slug,logoData:row.logo_data,venueMode:track,
      games:0,wins:0,losses:0,draws:0,opening:row.elo.before};
    const outcome=row.tp_margin>0 ? "wins" : row.tp_margin<0 ? "losses" : "draws";
    if(!totals.has(key)) totals.set(key,{...base,...(compare && {before:row[track]??1000})});
    const seasonKey=key+"/"+seasonId;
    if(!teamHistory.has(seasonKey)) teamHistory.set(seasonKey,{...base,seasonId});
    for(const record of [totals.get(key),teamHistory.get(seasonKey)]) {
      record.games++;
      record[outcome]++;
      record.end=row.elo.after;
    }
    teamHistory.get(seasonKey).careerGames=totals.get(key).games;
  }
  if (board==="teams") return {teamHistory:[...teamHistory.values()],seasons:rankedSeasons};
  return {ratings:players,seasons:rankedSeasons,teams:[...totals.values()],
    teamHistory:[...teamHistory.values()],before,
    balanceSeasons:seasons.filter(s=>!isPreviousEdition(s.startsAt)).map(({id,name})=>({id,name})),factions:aggregateFactions(await archiveRows(client),venueMode)};
}
async function graph({client,query}) {
  const team=query.has("teamId");
  const id=Number(query.get(team?"teamId":"userId"));
  if(!Number.isSafeInteger(id) || id<=0 || id>2147483647 || (team && query.has("userId"))) fail("Выберите профиль");
  let games;
  if(team) {
    const matches=await client.query(`SELECT m.completed_at, t.venue_mode, m.team_elo->r.team_id::text AS elo, m.team_elo->'combined'->r.team_id::text AS combined
      FROM tournament_team_matches m JOIN tournaments t ON t.id=m.tournament_id
      JOIN tournament_team_rosters r ON r.id IN (m.roster_a_id,m.roster_b_id)
      WHERE r.team_id=$1 AND m.phase='completed' AND m.team_elo IS NOT NULL
      ORDER BY m.completed_at, COALESCE(t.history_key,'') COLLATE "C", m.id`,[id]);
    games=matches.rows.filter(r=>r.elo).map(r=>({at:r.completed_at,seasonId:currentRatingSeason(r.completed_at).id,
      venueMode:r.venue_mode,before:r.elo.before,after:r.elo.after,
      combinedBefore:r.combined?.before,combinedAfter:r.combined?.after}));
  } else {
    const {listRatingEvents}=require("../db/repositories/games");
    const events=await listRatingEvents(client,{userId:id,venueMode:"combined"});
    const combined=new Map(events.map(e=>[e.id,e]));
    const tracks=[];
    for(const venueMode of ["tts","irl"]) {
      const rows=await listRatingEvents(client,{userId:id,venueMode});
      for(const row of rows) tracks.push({...row,venueMode});
    }
    games=tracks.sort(require("./rating-replay").ratingReplayOrder).map(r=>({
      at:r.submittedAt,seasonId:currentRatingSeason(r.submittedAt).id,venueMode:r.venueMode,
      before:r.before,after:r.after,combinedBefore:combined.get(r.id)?.before,combinedAfter:combined.get(r.id)?.after}));
  }
  return {seasons:rankedSeasons,games};
}
const routes=[
  {method:"GET",path:"/api/history/graph",auth:"none",handler:graph},
  {method:"GET",path:"/api/history",auth:"none",loadUser:true,handler:archiveList},
  {method:"GET",path:"/api/history/events/:key",auth:"none",loadUser:true,handler:archiveEvent},
  {method:"GET",path:"/api/history/ratings",auth:"none",loadUser:true,handler:ratings},
  {method:"GET",path:"/api/history/admin",auth:"admin",handler:admin},
  {method:"POST",path:"/api/history/claims",auth:"user",tx:true,maxBodyBytes:4096,handler:requestClaim},
  {method:"POST",path:"/api/history/claims/:id",auth:"admin",tx:true,ratingMutation:true,handler:reviewClaim},
  {method:"POST",path:"/api/history/identity",auth:"admin",tx:true,ratingMutation:true,handler:editIdentity},
  {method:"POST",path:"/api/history/resolve",auth:"admin",tx:true,ratingMutation:true,handler:resolveMatch}
];
module.exports={routes,stageHistory,archiveList,archiveEvent,editIdentity,resolveMatch};
