const { seasonStats, seasonRecord } = require("./season-standings");
const teamLogoColumn = `CASE WHEN pt.logo_data IS NOT NULL THEN '/api/team-logos/'||pt.id||'?v='||left(encode(sha256(convert_to(pt.logo_data,'UTF8')),'hex'),16) END AS logo_data`;
const { toIso } = require("../rows");
const { avatarUrl } = require("../../domain/avatars");

function mapTeam(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    nameKey: row.name_key,
    description: row.description || "",
    logoData: row.logo_data || null,
    leaderUserId: row.leader_user_id,
    ratings: { tts: Number(row.rating_tts ?? 1000), irl: Number(row.rating_irl ?? 1000), combined: Number(row.rating_combined ?? 1000) },
    archivedAt: toIso(row.archived_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    memberCount: row.member_count === undefined ? undefined : Number(row.member_count || 0)
  };
}

function mapMembership(row) {
  if (!row) return null;
  return {
    id: row.id,
    teamId: row.team_id,
    userId: row.user_id,
    displayNameSnapshot: (!row.ended_at && row.user_name) || row.display_name_snapshot,
    role: row.role,
    joinedAt: toIso(row.joined_at),
    endedAt: toIso(row.ended_at),
    endReason: row.end_reason || null,
    endedByUserId: row.ended_by_user_id,
    user: row.user_id
      ? { id: row.user_id, name: row.user_name || row.display_name_snapshot, avatarUrl: avatarUrl(row.user_id, row.avatar_version) }
      : null
  };
}

function mapInvitation(row) {
  if (!row) return null;
  return {
    id: row.id,
    teamId: row.team_id,
    inviteeUserId: row.invitee_user_id,
    invitedByUserId: row.invited_by_user_id,
    status: row.status,
    createdAt: toIso(row.created_at),
    respondedAt: toIso(row.responded_at),
    revokedAt: toIso(row.revoked_at),
    team: row.team_name ? { id: row.team_id, slug: row.team_slug, name: row.team_name } : null,
    invitee: row.invitee_name ? { id: row.invitee_user_id, name: row.invitee_name } : null,
    invitedBy: row.invited_by_name ? { id: row.invited_by_user_id, name: row.invited_by_name } : null
  };
}

async function isSlugTaken(client, slug) {
  const { rows } = await client.query("SELECT 1 FROM player_teams WHERE slug = $1 LIMIT 1", [slug]);
  return rows.length > 0;
}

async function insert(client, team) {
  const { rows } = await client.query(
    `INSERT INTO player_teams (slug, name, name_key, description, logo_data, leader_user_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [team.slug, team.name, team.nameKey, team.description || "", team.logoData || null, team.leaderUserId]
  );
  return mapTeam(rows[0]);
}

async function findById(client, id, forUpdate = false) {
  const { rows } = await client.query(
    `SELECT * FROM player_teams WHERE id = $1${forUpdate ? " FOR UPDATE" : ""}`,
    [id]
  );
  return mapTeam(rows[0]);
}

async function findBySlug(client, slug) {
  const { rows } = await client.query("SELECT * FROM player_teams WHERE slug = $1", [slug]);
  return mapTeam(rows[0]);
}

async function listPublic(client, search = "") {
  const value = String(search || "").trim();
  const { rows } = await client.query(
    `SELECT pt.*, COUNT(ptm.id) FILTER (WHERE ptm.ended_at IS NULL)::int AS member_count
     FROM player_teams pt
     LEFT JOIN player_team_memberships ptm ON ptm.team_id = pt.id
     WHERE ($1 = '' OR pt.name ILIKE '%' || $1 || '%')
     GROUP BY pt.id
     ORDER BY (pt.archived_at IS NOT NULL), pt.name_key, pt.id
     LIMIT 200`,
    [value]
  );
  return rows.map(mapTeam);
}

async function listForUser(client, userId) {
  const { rows } = await client.query(
    `SELECT pt.*, COUNT(all_members.id) FILTER (WHERE all_members.ended_at IS NULL)::int AS member_count
     FROM player_team_memberships mine
     JOIN player_teams pt ON pt.id = mine.team_id
     LEFT JOIN player_team_memberships all_members ON all_members.team_id = pt.id
     WHERE mine.user_id = $1 AND mine.ended_at IS NULL
     GROUP BY pt.id, mine.joined_at
     ORDER BY mine.joined_at, pt.id`,
    [userId]
  );
  return rows.map(mapTeam);
}

async function listLeaderboard(client, venueMode = "combined") {
  const mode = ["tts", "irl"].includes(venueMode) ? venueMode : "combined";
  const rating = `pt.rating_${mode}`;
  const params = [], stats = seasonStats(true, true, mode, params, { allTime: true });
  const { rows } = await client.query(
    `SELECT pt.*, ${rating} AS selected_rating,
            (SELECT COUNT(*)::int FROM player_team_memberships m
             WHERE m.team_id = pt.id AND m.ended_at IS NULL) AS member_count${stats.columns}
     FROM player_teams pt ${stats.join}
     WHERE COALESCE(stats.games,0) >= 5
     ORDER BY selected_rating DESC, games DESC, pt.name_key, pt.id`, params
  );
  return rows.map((row) => ({ ...mapTeam(row), ...seasonRecord(row), rating: Number(row.selected_rating), venueMode: mode }));
}

async function listMemberships(client, teamId) {
  const { rows } = await client.query(
    `SELECT m.*, u.name AS user_name, u.avatar_version
     FROM player_team_memberships m
     LEFT JOIN users u ON u.id = m.user_id
     WHERE m.team_id = $1
     ORDER BY (m.ended_at IS NOT NULL), CASE WHEN m.role = 'leader' THEN 0 ELSE 1 END,
              m.joined_at, m.id`,
    [teamId]
  );
  return rows.map(mapMembership);
}

async function listActiveMembershipsByTeam(client, teamIds) {
  if (!teamIds.length) return new Map();
  const { rows } = await client.query(
    `SELECT m.*, u.name AS user_name, u.avatar_version
     FROM player_team_memberships m
     LEFT JOIN users u ON u.id = m.user_id
     WHERE m.team_id = ANY($1::int[]) AND m.ended_at IS NULL
     ORDER BY m.team_id, CASE WHEN m.role = 'leader' THEN 0 ELSE 1 END, m.joined_at, m.id`,
    [teamIds]
  );
  return Map.groupBy(rows.map(mapMembership), membership => membership.teamId);
}

async function activeMembership(client, teamId, userId, forUpdate = false) {
  const { rows } = await client.query(
    `SELECT m.*, u.name AS user_name, u.avatar_version
     FROM player_team_memberships m
     LEFT JOIN users u ON u.id = m.user_id
     WHERE m.team_id = $1 AND m.user_id = $2 AND m.ended_at IS NULL
     ORDER BY m.id DESC LIMIT 1${forUpdate ? " FOR UPDATE OF m" : ""}`,
    [teamId, userId]
  );
  return mapMembership(rows[0]);
}

async function membershipById(client, id, forUpdate = false) {
  const { rows } = await client.query(
    `SELECT m.*, u.name AS user_name, u.avatar_version
     FROM player_team_memberships m
     LEFT JOIN users u ON u.id = m.user_id
     WHERE m.id = $1${forUpdate ? " FOR UPDATE OF m" : ""}`,
    [id]
  );
  return mapMembership(rows[0]);
}

async function addMembership(client, teamId, user, role = "member") {
  const { rows } = await client.query(
    `INSERT INTO player_team_memberships (team_id, user_id, display_name_snapshot, role)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [teamId, user.id, user.name, role]
  );
  return mapMembership(rows[0]);
}

async function endMembership(client, id, reason, actorUserId) {
  const { rows } = await client.query(
    `UPDATE player_team_memberships
     SET ended_at = NOW(), end_reason = $2, ended_by_user_id = $3, updated_at = NOW()
     WHERE id = $1 AND ended_at IS NULL RETURNING *`,
    [id, reason, actorUserId || null]
  );
  return mapMembership(rows[0]);
}

async function setMembershipRole(client, id, role) {
  const { rows } = await client.query(
    `UPDATE player_team_memberships SET role = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [id, role]
  );
  return mapMembership(rows[0]);
}

async function update(client, id, patch) {
  const fields = { name: "name", nameKey: "name_key", description: "description", logoData: "logo_data", leaderUserId: "leader_user_id", archivedAt: "archived_at" };
  const values = [id];
  const assignments = [];
  for (const [field, column] of Object.entries(fields)) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
    values.push(patch[field] === undefined ? null : patch[field]);
    assignments.push(`${column} = $${values.length}`);
  }
  if (!assignments.length) return findById(client, id);
  const { rows } = await client.query(
    `UPDATE player_teams SET ${assignments.join(", ")}, updated_at = NOW() WHERE id = $1 RETURNING *`,
    values
  );
  return mapTeam(rows[0]);
}

async function insertInvitation(client, invitation) {
  const { rows } = await client.query(
    `INSERT INTO player_team_invitations (team_id, invitee_user_id, invited_by_user_id)
     VALUES ($1, $2, $3) RETURNING *`,
    [invitation.teamId, invitation.inviteeUserId, invitation.invitedByUserId]
  );
  return mapInvitation(rows[0]);
}

async function invitationById(client, id, forUpdate = false) {
  const { rows } = await client.query(
    `SELECT i.*, pt.name AS team_name, pt.slug AS team_slug,
            invitee.name AS invitee_name, inviter.name AS invited_by_name
     FROM player_team_invitations i
     JOIN player_teams pt ON pt.id = i.team_id
     JOIN users invitee ON invitee.id = i.invitee_user_id
     LEFT JOIN users inviter ON inviter.id = i.invited_by_user_id
     WHERE i.id = $1${forUpdate ? " FOR UPDATE OF i" : ""}`,
    [id]
  );
  return mapInvitation(rows[0]);
}

async function listInvitationsForUser(client, userId) {
  const { rows } = await client.query(
    `SELECT i.*, pt.name AS team_name, pt.slug AS team_slug,
            invitee.name AS invitee_name, inviter.name AS invited_by_name
     FROM player_team_invitations i
     JOIN player_teams pt ON pt.id = i.team_id
     JOIN users invitee ON invitee.id = i.invitee_user_id
     LEFT JOIN users inviter ON inviter.id = i.invited_by_user_id
     WHERE (i.invitee_user_id = $1 OR i.invited_by_user_id = $1)
       AND i.status = 'pending'
       AND pt.archived_at IS NULL
     ORDER BY i.created_at DESC, i.id DESC`,
    [userId]
  );
  return rows.map(mapInvitation);
}

async function updateInvitationStatus(client, id, status) {
  const { rows } = await client.query(
    `UPDATE player_team_invitations
     SET status = $2,
         responded_at = CASE WHEN $2 IN ('accepted','declined') THEN NOW() ELSE responded_at END,
         revoked_at = CASE WHEN $2 = 'revoked' THEN NOW() ELSE revoked_at END,
         updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [id, status]
  );
  return mapInvitation(rows[0]);
}

async function revokePendingInvitations(client, teamId, userId) {
  const { rows } = await client.query(
    `UPDATE player_team_invitations
     SET status = 'revoked', revoked_at = NOW(), updated_at = NOW()
     WHERE team_id = $1 AND invitee_user_id = $2 AND status = 'pending'
     RETURNING *`,
    [teamId, userId]
  );
  return rows.map(mapInvitation);
}

async function hasLockedActiveRoster(client, teamId, userId = null) {
  const { rows } = await client.query(
    `SELECT 1
     FROM tournament_team_rosters r
     JOIN tournaments t ON t.id = r.tournament_id
     JOIN tournament_team_roster_members rm ON rm.roster_id = r.id AND rm.ended_at IS NULL
     WHERE r.team_id = $1 AND t.status = 'in_progress' AND r.status = 'active'
       AND ($2::int IS NULL OR rm.user_id = $2)
     LIMIT 1`,
    [teamId, userId]
  );
  return rows.length > 0;
}

async function hasUnfinishedRoster(client, teamId) {
  const { rows } = await client.query(
    `SELECT 1
     FROM tournament_team_rosters r
     JOIN tournaments t ON t.id = r.tournament_id
     WHERE r.team_id = $1
       AND r.status NOT IN ('withdrawn', 'finished')
       AND t.status IN ('draft', 'registration_open', 'registration_closed', 'in_progress')
     LIMIT 1`,
    [teamId]
  );
  return rows.length > 0;
}

async function deletionBlockReason(client, teamId) {
  const { rows } = await client.query(
    `SELECT CASE
       WHEN EXISTS (
         SELECT 1 FROM tournament_team_matches m
         JOIN tournament_team_rosters r ON r.id = m.roster_a_id OR r.id = m.roster_b_id
         WHERE r.team_id = $1
       ) THEN 'matches'
       WHEN EXISTS (
         SELECT 1 FROM tournament_team_rosters r
         JOIN tournaments t ON t.id = r.tournament_id
         WHERE r.team_id = $1 AND t.status = 'in_progress'
           AND r.status NOT IN ('withdrawn', 'finished')
       ) THEN 'activeTournament'
       ELSE NULL END AS reason`,
    [teamId]
  );
  return rows[0].reason;
}

async function remove(client, teamId) {
  await client.query("DELETE FROM tournament_team_rosters WHERE team_id = $1", [teamId]);
  await client.query("DELETE FROM player_teams WHERE id = $1", [teamId]);
}

// Locks every team for a rating replay and returns its ratings.
async function lockRatings(client) {
  // Migration 198 calls the replay on databases that do not yet have Combined.
  const { rows: [schema] } = await client.query("SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('player_teams') AND attname='rating_combined' AND NOT attisdropped) AS combined");
  const column = schema.combined ? "rating_combined" : "NULL::integer AS rating_combined";
  const { rows } = await client.query(`SELECT id, rating_tts, rating_irl, ${column} FROM player_teams ORDER BY id FOR UPDATE`);
  return rows.map((row) => ({ id: row.id, tts: row.rating_tts, irl: row.rating_irl, combined: row.rating_combined }));
}

async function setRatings(client, teamId, { tts, irl, combined }) {
  if (combined === undefined) {
    await client.query("UPDATE player_teams SET rating_tts = $2, rating_irl = $3, updated_at = NOW() WHERE id = $1", [teamId, tts, irl]);
    return;
  }
  await client.query("UPDATE player_teams SET rating_tts = $2, rating_irl = $3, rating_combined = $4, updated_at = NOW() WHERE id = $1", [teamId, tts, irl, combined]);
}

async function setRating(client, teamId, venue, rating) {
  const column = venue === "irl" ? "rating_irl" : "rating_tts";
  const { rows } = await client.query(
    `UPDATE player_teams SET ${column} = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [teamId, rating]
  );
  return mapTeam(rows[0]);
}

async function audit(client, event) {
  await client.query(
    `INSERT INTO player_team_audit_events
       (team_id, tournament_id, actor_user_id, event_type, entity_type, entity_id, before, after, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb)`,
    [event.teamId || null, event.tournamentId || null, event.actorUserId || null, event.eventType,
      event.entityType || null, event.entityId || null, require('../../resources/audit').auditJson(event.before),
      require('../../resources/audit').auditJson(event.after), require('../../resources/audit').auditJson(event.metadata)]
  );
}

module.exports = {
  mapTeam,
  mapMembership,
  mapInvitation,
  isSlugTaken,
  insert,
  findById,
  findBySlug,
  listPublic,
  listForUser,
  listLeaderboard,
  listMemberships,
  listActiveMembershipsByTeam,
  activeMembership,
  membershipById,
  addMembership,
  endMembership,
  setMembershipRole,
  update,
  insertInvitation,
  invitationById,
  listInvitationsForUser,
  updateInvitationStatus,
  revokePendingInvitations,
  hasLockedActiveRoster,
  hasUnfinishedRoster,
  deletionBlockReason,
  remove,
  lockRatings,
  setRatings,
  setRating,
  audit
};

async function listPage(client,query=new URLSearchParams(),mode='public') {
  const venue=['tts','irl'].includes(query.get('venue'))?query.get('venue'):'combined';
  const rating=`pt.rating_${venue}`;
  const term=String(query.get('q')||'').trim().toLowerCase().slice(0,200);
  const params = [term];
  const stats = seasonStats(mode === "leaderboard", true, venue, params, { allTime: true });
  const order = require('../../domain/statistics-sorting').sqlOrder({ ...stats.sorts, rank: 'rank', name: 'name_key',
    leaderName: 'leader_name', memberCount: 'member_count', rating: 'selected_rating',
    ratingTts: 'rating_tts', ratingIrl: 'rating_irl', ratingCombined: 'rating_combined' }, query.get('sort'), query.get('direction'),
    mode === 'leaderboard' ? 'rank' : '(archived_at IS NOT NULL), name_key, id', 'rank');
  const result=await require('../../resources/pages').select(client,`SELECT * FROM (SELECT pt.id,pt.slug,pt.name,pt.name_key,pt.description,pt.leader_user_id,
    pt.rating_tts,pt.rating_irl,pt.rating_combined,pt.archived_at,pt.created_at,pt.updated_at,${rating} AS selected_rating,
    ${teamLogoColumn}, leader.name AS leader_name,
    (SELECT count(*)::int FROM player_team_memberships WHERE team_id=pt.id AND ended_at IS NULL) AS member_count,
    row_number() OVER (ORDER BY ${rating} DESC${mode === "leaderboard" ? ", stats.games DESC" : ""}, pt.name_key, pt.id) AS rank${stats.columns}
    FROM player_teams pt LEFT JOIN users leader ON leader.id=pt.leader_user_id ${stats.join}
    ${mode === "leaderboard" ? "WHERE COALESCE(stats.games,0) >= 5" : ""}
    ) ranked WHERE $1='' OR strpos(lower(name),$1)>0
    ORDER BY ${order}`,params,query);
  return {teams:result.rows.map(row=>({...mapTeam(row),...seasonRecord(row),rank:Number(row.rank),leaderName:row.leader_name||null,rating:Number(row.selected_rating),venueMode:venue})),pagination:result.pagination};
}
module.exports.listPage=listPage;
module.exports.teamLogoColumn=teamLogoColumn;
