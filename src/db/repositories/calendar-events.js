const { providerSummarySql, PUBLISHED_STATUSES } = require('./tournaments');
const { isPlatformAdmin, canManageTournament, calendarEventPermissions } = require('../../domain/access');

const COLUMNS = `e.id,e.name,e.provider_id,p.archived_at AS provider_archived_at,${providerSummarySql('e.provider_id')},to_char(e.event_date,'YYYY-MM-DD') AS date,
  to_char(e.start_time,'HH24:MI') AS time,e.time_zone,e.city,e.venue,e.address,e.tournament_type,
  to_char(
    ((e.event_date + COALESCE(e.start_time,TIME '00:00')) AT TIME ZONE e.time_zone) AT TIME ZONE 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS starts_at,
  e.participant_limit,e.entry_fee,e.tournament_id,e.swiss_round_count,e.team_size,e.auto_created,e.is_listed,
  CASE WHEN e.provider_id IS NULL THEN (
    SELECT jsonb_build_object('id', u.id, 'name', u.name) FROM accounts.users u WHERE u.id=e.created_by
  ) END AS organizer,
  to_char(e.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
  t.slug AS tournament_slug,t.status AS tournament_status,t.venue_mode,t.classified_only,
  (t.logo_data IS NOT NULL AND t.logo_data<>'') AS has_poster`;
const FROM = `tournaments.calendar_events e
  LEFT JOIN tournaments.tournaments t ON t.id=e.tournament_id
  LEFT JOIN tournaments.tournament_providers p ON p.id=e.provider_id`;
const FIELDS = ['name','event_date','start_time','city','venue','address','tournament_type','participant_limit','entry_fee','swiss_round_count','team_size'];
const values = e => [e.name,e.date,e.time,e.city,e.venue,e.address,e.tournamentType,e.participantLimit,e.entryFee,e.swissRoundCount,e.teamSize];

function view(row, user = null) {
  if (!row) return null;
  if (user === true) user = { isAdmin: true };
  const visibleTournament = PUBLISHED_STATUSES.includes(row.tournament_status) || canManageTournament(user,row.tournament_id);
  const viewer = calendarEventPermissions(user, row.provider_id, row.tournament_id);
  viewer.canCreateTournament = viewer.canEdit && !row.provider_archived_at && !row.tournament_id;
  return { id: row.id, providerId:row.provider_id ?? null, provider:row.provider || null, viewer, name: row.name, date: row.date, time: row.time, timeZone:row.time_zone, city: row.city, venue: row.venue,
    organizer: row.organizer ?? null,
    ...(row.provider_id != null || (visibleTournament && row.venue_mode === 'tts') ? { startsAt:row.starts_at } : {}),
    address: row.address, tournamentType: row.tournament_type, participantMode:row.tournament_type==='solo'?'individual':'team',
    teamSize:row.team_size,swissRoundCount:row.swiss_round_count,participantLimit: row.participant_limit==null?null:Number(row.participant_limit),
    entryFee: row.entry_fee==null?null:Number(row.entry_fee), autoCreated:row.auto_created, venueMode:visibleTournament ? row.venue_mode : null,
    updatedAt: row.updated_at, tournamentCreated: !!row.tournament_id,
    isParticipant: Boolean(row.is_participant && visibleTournament),
    posterUrl:row.has_poster && row.tournament_id && visibleTournament ? `/api/tournament-logos/${row.tournament_id}` : null,
    tournament: row.tournament_id && visibleTournament
      ? { id: row.tournament_id, slug: row.tournament_slug, status: row.tournament_status, ...(row.classified_only && { classifiedOnly: true }) } : null };
}
async function list(client, range, user = null) {
  const { rows } = await client.query(`SELECT ${COLUMNS},
    CASE WHEN $3::int IS NULL THEN FALSE
      WHEN t.participant_mode='individual' THEN EXISTS (
        SELECT 1 FROM tournaments.tournament_participants p
        WHERE p.tournament_id=t.id AND p.user_id=$3 AND p.status NOT IN ('withdrawn','removed')
      )
      WHEN t.participant_mode='team' THEN EXISTS (
        SELECT 1 FROM tournaments.tournament_team_rosters r
        WHERE r.tournament_id=t.id AND r.status<>'withdrawn' AND (
          r.captain_user_id=$3 OR EXISTS (
            SELECT 1 FROM tournaments.tournament_team_roster_members m
            WHERE m.roster_id=r.id AND m.user_id=$3 AND m.ended_at IS NULL
          )
        )
      ) ELSE FALSE END AS is_participant
    FROM ${FROM}
    WHERE e.is_listed AND e.event_date >= $1::date AND e.event_date < $2::date
      AND (NOT e.auto_created OR (t.id IS NOT NULL AND ($4::boolean OR t.status=ANY($5::text[]) OR t.id=ANY($6::int[]))))
    ORDER BY e.event_date,e.start_time NULLS LAST,e.id`, [range.from, range.until, user?.id || null, isPlatformAdmin(user), PUBLISHED_STATUSES, user?.managedTournamentIds || []]);
  return rows.map(row => range.forSubscription ? { ...view(row), startsAt: row.starts_at } : view(row, user));
}
async function find(client, id, user = false, lock = false) {
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE e.id=$1 AND e.is_listed${lock ? ' FOR UPDATE OF e' : ''}`, [id]);
  return view(rows[0], user);
}
async function insert(client, event, userId, timeZone = null, viewer = false) {
  const { rows } = await client.query(`INSERT INTO tournaments.calendar_events (${FIELDS.join(',')},created_by,provider_id,time_zone)
    VALUES (${FIELDS.map((_, i) => '$'+(i+1)).join(',')},$${FIELDS.length+1},$${FIELDS.length+2},$${FIELDS.length+3}) RETURNING id`, [...values(event), userId, event.providerId ?? null, timeZone || 'UTC']);
  return find(client, rows[0].id, viewer);
}
async function update(client, id, event, user) {
  await client.query(`UPDATE tournaments.calendar_events SET ${FIELDS.map((name,i)=>`${name}=$${i+2}`).join(',')},updated_at=clock_timestamp() WHERE id=$1`, [id,...values(event)]);
  return find(client, id, user);
}
async function link(client, id, tournamentId, timeZone = null) {
  // Legacy personal announcements take the scheduled tournament's zone on conversion.
  await client.query(`UPDATE tournaments.calendar_events SET tournament_id=$2,
    time_zone=CASE WHEN provider_id IS NULL THEN COALESCE($3,time_zone) ELSE time_zone END,
    updated_at=clock_timestamp() WHERE id=$1`, [id,tournamentId,timeZone]);
}
async function findLinked(client, tournamentId) {
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM ${FROM}
    WHERE e.tournament_id=$1 FOR UPDATE OF e`, [tournamentId]);
  return rows[0] ? { ...view(rows[0], true), isListed: rows[0].is_listed } : null;
}

function tournamentFields(tournament, previous, event) {
  const changed = (...keys) => !previous || keys.some(key => tournament[key] !== previous[key]);
  const size = tournament.participantMode === 'team' ? tournament.teamSize : 1;
  const fields = {};
  if (changed('name')) fields.name = tournament.name;
  if (changed('venueMode','venueAddress')) {
    fields.address = tournament.venueAddress || '';
    const {indexMonth} = require('../../../public/calendar');
    const cities = require('../../../public/cities/cities.json');
    const city = indexMonth([{venueMode:tournament.venueMode,address:fields.address}], cities).events[0].filterCity;
    // The full address can already occupy all 500 characters in the event editor.
    fields.city = [city,event?.venue,fields.address].filter(Boolean).join(', ').length <= 500 ? city : '';
  }
  if (changed('participantMode','teamSize','format','singleEliminationSize','registrationLimit')) {
    fields.tournament_type = size === 1 ? 'solo' : size === 2 ? 'pairs' : 'teams';
    fields.team_size = size === 1 ? null : size;
    fields.participant_limit = tournament.registrationLimit ? Number(tournament.registrationLimit) * size :
      tournament.format === 'single_elimination' ? tournament.singleEliminationSize : null;
  }
  if (changed('swissRoundCount','format','singleEliminationSize')) {
    fields.swiss_round_count = tournament.swissRoundCount || Math.log2(tournament.singleEliminationSize || 8);
  }
  return fields;
}

async function syncTournament(client, tournament, {previous, event, timeZone, entryFee = event?.entryFee ?? null, listed = event?.isListed ?? !previous?.startsAt}) {
  const reschedule = previous ? previous.startsAt !== tournament.startsAt : Boolean(tournament.startsAt);
  if (!event && !tournament.startsAt && entryFee == null && listed) return {showInCalendar:true};
  // Preserve the content of curated announcements when editing tournament settings.
  const fields = !event || event.autoCreated ? tournamentFields(tournament, event && previous, event) : {};
  if (!event || entryFee !== event.entryFee) fields.entry_fee = entryFee;
  if (event && listed !== (event.isListed ?? true)) fields.is_listed = listed;
  const zone = event?.providerId != null ? event.timeZone : timeZone || event?.timeZone || 'UTC';
  const summary = {calendarTimeZone:zone, entryFee, showInCalendar:listed};
  try {
    if (!event) {
      await client.query(`INSERT INTO tournaments.calendar_events
        (name,event_date,start_time,city,venue,address,tournament_type,participant_limit,entry_fee,
          tournament_id,swiss_round_count,team_size,created_by,auto_created,time_zone,provider_id,is_listed)
        VALUES ($1,($2::timestamptz AT TIME ZONE $3)::date,($2::timestamptz AT TIME ZONE $3)::time,
          $4,'',$5,$6,$7,$8,$9,$10,$11,$12,TRUE,$3,$13,$14)`,
        [fields.name,tournament.startsAt,zone,fields.city,fields.address,fields.tournament_type,fields.participant_limit,
          entryFee,tournament.id,fields.swiss_round_count,fields.team_size,tournament.ownerUserId,tournament.providerId ?? null,listed]);
      return summary;
    }
    const params = [event.id];
    const assignments = Object.entries(fields).map(([key,value]) => `${key}=$${params.push(value)}`);
    if (reschedule) {
      const start = params.push(tournament.startsAt);
      const tz = params.push(zone);
      const local = `($${start}::timestamptz AT TIME ZONE $${tz})`;
      assignments.push(`event_date=${local}::date`, `start_time=${local}::time`, `time_zone=$${tz}`);
    }
    if (assignments.length) {
      await client.query(`UPDATE tournaments.calendar_events SET ${assignments.join(',')},updated_at=clock_timestamp() WHERE id=$1`, params);
    }
    return summary;
  } catch(error) {
    if(error.code==='23514'&&error.constraint==='calendar_events_event_date_check') {
      throw new (require('../../http/io').ValidationError)('Calendar date must be between 2000-01-01 and 2099-12-31');
    }
    if(error.code==='22023'&&/time zone/i.test(error.message))throw new (require('../../http/io').ValidationError)('Invalid calendar time zone');
    throw error;
  }
}
async function remove(client, event) {
  if (event.tournamentCreated) {
    await client.query('UPDATE tournaments.calendar_events SET is_listed=FALSE, updated_at=clock_timestamp() WHERE id=$1',[event.id]);
  } else {
    await client.query('DELETE FROM tournaments.calendar_events WHERE id=$1',[event.id]);
  }
}
module.exports = { COLUMNS, view, list, find, findLinked, insert, update, link, syncTournament, remove };
