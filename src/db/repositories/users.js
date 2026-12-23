const { seasonStats, seasonRecord } = require("./season-standings");
const { USER_COLUMNS: COLUMNS, mapUser } = require("../rows");
const { avatarUrl } = require("../../domain/avatars");
const { contentVersion } = require("../../domain/data-url");

function nameKeyOf(name) {
  return String(name || "").toLowerCase();
}

function normalizeVenueMode(value) {
  return value === "irl" ? "irl" : "tts";
}

function normalizeRatingMode(value) {
  if (value === "combined") return "combined";
  return normalizeVenueMode(value);
}

function ratingColumn(value) {
  const mode = normalizeRatingMode(value);
  if (mode === "combined") return "rating_combined";
  return mode === "irl" ? "rating_irl" : "rating_tts";
}

function ratingForVenue(user, venueMode) {
  return Number(user?.ratings?.[normalizeRatingMode(venueMode)] ?? user?.rating ?? 1000);
}

async function findById(client, id) {
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
  return mapUser(rows[0]);
}

async function findByIds(client, ids) {
  const unique = [...new Set(ids)].filter((id) => Number.isInteger(id));
  if (!unique.length) return [];
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM users WHERE id = ANY($1::int[]) ORDER BY id`,
    [unique]
  );
  return rows.map(mapUser);
}

async function lockByIds(client, ids) {
  const ordered = [...new Set(ids)].filter((id) => Number.isInteger(id)).sort((a, b) => a - b);
  if (!ordered.length) return [];
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM users WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
    [ordered]
  );
  return rows.map(mapUser);
}

async function findByNameKey(client, nameKey) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM users WHERE name_key = $1`,
    [nameKeyOf(nameKey)]
  );
  return mapUser(rows[0]);
}

async function findByVerifiedEmail(client, email) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM users
     WHERE id = (SELECT user_id FROM user_email_accounts
                 WHERE email = $1 AND verified_at IS NOT NULL)`,
    [String(email || "").trim().toLowerCase()]
  );
  return mapUser(rows[0]);
}

async function isNameTaken(client, name, excludeId = null) {
  const { rows } = await client.query(
    `SELECT 1 FROM users WHERE name_key = $1 AND ($2::int IS NULL OR id <> $2) LIMIT 1`,
    [nameKeyOf(name), excludeId]
  );
  return rows.length > 0;
}

async function listLeaderboard(client, venueMode = "combined", query = "", paging) {
  const mode = normalizeRatingMode(venueMode), column = ratingColumn(mode);
  const term = String(query || '').trim().toLowerCase().slice(0,200);
  const telegramTerm = term.replace(/^(?:https?:\/\/)?(?:t\.me\/)?@?/, '').replace(/\/$/, '');
  const params = [term, telegramTerm];
  const stats = seasonStats(paging?.get("seasonStats") === "1", false, mode, params);
  const order = require('../../domain/statistics-sorting').sqlOrder(
    { rank: 'rank', name: 'name', rating: 'selected_rating', ...stats.sorts }, paging?.get('sort'), paging?.get('direction'), 'rank', 'rank');
  const result = await require('../../resources/pages').select(client, `SELECT * FROM (
    SELECT id,name,avatar_version,rating_tts,rating_irl,rating_combined,${column} AS selected_rating,
      is_admin,register_nickname,telegram_contact,row_number() OVER(ORDER BY ${column} DESC,name,id) AS rank${stats.columns}
    FROM users ${stats.join}) ranked WHERE $1='' OR strpos(lower(name),$1)>0 OR strpos(lower(COALESCE(register_nickname,'')),$1)>0
      OR ($2<>'' AND strpos(lower(COALESCE(telegram_contact,'')),$2)>0)
    ORDER BY ${order}`, params, paging);
  return Object.assign(result.rows.map(row => ({ id:row.id,name:row.name,rank:Number(row.rank), ...seasonRecord(row),
    avatarUrl:avatarUrl(row.id,row.avatar_version), rating:row.selected_rating,
    ratings:{tts:row.rating_tts,irl:row.rating_irl,combined:row.rating_combined},venueMode:mode,isAdmin:row.is_admin })), { pagination:result.pagination });
}

async function listWithGameCounts(client, query = new URLSearchParams()) {
  const term = String(query.get('q') || '').trim().toLowerCase().slice(0,200);
  // Players type their Telegram contact as a username, "@username" or a t.me
  // link, and so does the administrator who looks for them: compare the bare username.
  const username = term.replace(/^(?:https?:\/\/)?(?:t\.me\/)?@?/, '').replace(/\/$/, '');
  const mode = query.get('access') || '';
  if (!['', 'special'].includes(mode)) throw new (require('../../http/io').ValidationError)('Invalid access filter');
  const owner = 'EXISTS (SELECT 1 FROM tournaments t WHERE t.owner_user_id=users.id AND t.provider_id IS NULL)';
  const organizationOwner = 'EXISTS (SELECT 1 FROM tournament_providers p WHERE p.owner_user_id=users.id)';
  const judge = 'EXISTS (SELECT 1 FROM tournament_judges j WHERE j.user_id=users.id AND j.revoked_at IS NULL AND (j.expires_at IS NULL OR j.expires_at>NOW()))';
  const special = `is_admin OR can_create_tournaments OR is_faq_moderator OR EXISTS (SELECT 1 FROM platform_ownership p WHERE p.owner_user_id=users.id) OR ${owner} OR ${organizationOwner} OR ${judge}`;
  const result = await require('../../resources/pages').select(client, `SELECT ${COLUMNS},is_faq_moderator,
    ${owner} AS has_owned_tournaments,${organizationOwner} AS has_owned_organizations,${judge} AS has_judge_assignments,
    (SELECT count(*)::int FROM games WHERE status='completed' AND player_ids @> ARRAY[users.id]) AS games_played
    FROM users WHERE ($1='' OR strpos(lower(name),$1)>0 OR strpos(lower(COALESCE(register_nickname,'')),$1)>0
      OR ($3<>'' AND strpos(lower(COALESCE(telegram_contact,'')),$3)>0)) AND (NOT $2::boolean OR (${special}))
    ORDER BY rating_tts DESC,name,id`, [term, mode === 'special', username], query);
  return Object.assign(result.rows.map(row => ({...mapUser(row),gamesPlayed:row.games_played,
    isFAQModerator:Boolean(row.is_faq_moderator),hasOwnedTournaments:Boolean(row.has_owned_tournaments),
    hasOwnedOrganizations:Boolean(row.has_owned_organizations),hasJudgeAssignments:Boolean(row.has_judge_assignments)})), {pagination:result.pagination});
}

async function listForRatingReplay(client, { includeCombined = true, ids = null } = {}) {
  // Keep the migration/replay query intentionally minimal. Migration 012 calls
  // this immediately after adding the venue rating columns, so selecting the
  // evolving public USER_COLUMNS list would make it depend on future schema.
  const combinedColumn = includeCombined ? ", rating_combined" : "";
  const { rows } = await client.query(
    `SELECT id, rating, rating_tts, rating_irl${combinedColumn} FROM users${ids ? " WHERE id = ANY($1::int[])" : ""} ORDER BY id FOR UPDATE`,
    ids ? [ids] : []
  );
  return rows.map(mapUser);
}

// Escapes LIKE metacharacters (\, %, _) so a search term is matched as a
// literal substring, matching the plain `.includes()` semantics of the
// legacy in-memory search this repository replaces.
function escapeLikeTerm(term) {
  return term.replace(/([\\%_])/g, "\\$1");
}

async function search(client, { q, excludeId, limit = 10 }) {
  const term = escapeLikeTerm(String(q || "").toLowerCase());
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM users
     WHERE ($1::int IS NULL OR id <> $1)
       AND ($2 = '' OR name_key LIKE '%' || $2 || '%' ESCAPE '\\'
            OR LOWER(COALESCE(register_nickname, '')) LIKE '%' || $2 || '%' ESCAPE '\\'
            OR LOWER(COALESCE(telegram_contact, '')) LIKE '%' || $2 || '%' ESCAPE '\\')
     ORDER BY rating_tts DESC, name ASC
     LIMIT $3`,
    [excludeId, term, limit]
  );
  return rows.map(mapUser);
}

async function insert(client, user) {
  const { rows } = await client.query(
    `INSERT INTO users
       (name, name_key, password_hash, avatar_data, avatar_version, register_nickname,
        telegram_contact, challenge_credits, rating, rating_tts, rating_irl, rating_combined, is_admin, bcp_email)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $9, $9, $9, $10, $11)
     RETURNING ${COLUMNS}`,
    [
      user.name,
      nameKeyOf(user.name),
      user.passwordHash,
      user.avatarData || null,
      contentVersion(user.avatarData),
      user.registerNickname || null,
      user.telegramContact || null,
      JSON.stringify(user.challengeCredits || []),
      user.rating,
      Boolean(user.isAdmin),
      user.bcpEmail || null
    ]
  );
  return mapUser(rows[0]);
}

const PROFILE_COLUMNS = {
  name: "name",
  avatarData: "avatar_data",
  registerNickname: "register_nickname",
  telegramContact: "telegram_contact",
  bcpEmail: "bcp_email"
};

// The bytes are the only thing that ever writes avatar_data, and the
// fingerprint has to move with them or a cached avatar URL would go stale.
async function readAvatar(client, id) {
  const { rows } = await client.query("SELECT avatar_data FROM users WHERE id = $1", [id]);
  return rows[0]?.avatar_data || null;
}

async function updateProfile(client, id, patch) {
  const assignments = [];
  const values = [id];

  for (const [field, column] of Object.entries(PROFILE_COLUMNS)) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
    values.push(patch[field]);
    assignments.push(`${column} = $${values.length}`);
    if (field === "name") {
      values.push(nameKeyOf(patch.name));
      assignments.push(`name_key = $${values.length}`);
    }
    if (field === "avatarData") {
      values.push(contentVersion(patch.avatarData));
      assignments.push(`avatar_version = $${values.length}`);
    }
  }
  if (!assignments.length) return findById(client, id);

  const { rows } = await client.query(
    `UPDATE users SET ${assignments.join(", ")}, updated_at = NOW()
     WHERE id = $1 RETURNING ${COLUMNS}`,
    values
  );
  return mapUser(rows[0]);
}

async function setPasswordHash(client, id, passwordHash) {
  const { rows } = await client.query(
    `UPDATE users SET password_hash = $2, updated_at = NOW()
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, passwordHash]
  );
  return mapUser(rows[0]);
}

async function addRating(client, id, delta, venueMode = "tts") {
  const mode = normalizeRatingMode(venueMode);
  const column = ratingColumn(mode);
  const legacyAssignment = mode === "tts" ? ", rating = rating + $2" : "";
  const { rows } = await client.query(
    `UPDATE users SET ${column} = ${column} + $2${legacyAssignment}, updated_at = NOW()
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, delta]
  );
  return mapUser(rows[0]);
}

async function setRating(client, id, rating, venueMode = "tts") {
  const mode = normalizeRatingMode(venueMode);
  const column = ratingColumn(mode);
  const legacyAssignment = mode === "tts" ? ", rating = $2" : "";
  const { rows } = await client.query(
    `UPDATE users SET ${column} = $2${legacyAssignment}, updated_at = NOW()
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, rating]
  );
  return mapUser(rows[0]);
}

async function setRatings(client, id, ratings) {
  if (Number.isInteger(ratings.combined)) {
    await client.query(
      `UPDATE users
       SET rating = $2, rating_tts = $2, rating_irl = $3, rating_combined = $4, updated_at = NOW()
       WHERE id = $1`,
      [id, ratings.tts, ratings.irl, ratings.combined]
    );
    return;
  }
  await client.query(
    `UPDATE users
     SET rating = $2, rating_tts = $2, rating_irl = $3, updated_at = NOW()
     WHERE id = $1`,
    [id, ratings.tts, ratings.irl]
  );
}

async function setAdmin(client, id, isAdmin) {
  const { rows } = await client.query(
    `UPDATE users SET is_admin = $2, updated_at = NOW()
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, Boolean(isAdmin)]
  );
  return mapUser(rows[0]);
}

async function appendChallengeCredit(client, id, credit) {
  const { rows } = await client.query(
    `UPDATE users
     SET challenge_credits = COALESCE(challenge_credits, '[]'::jsonb) || $2::jsonb,
         updated_at = NOW()
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, JSON.stringify([credit])]
  );
  return mapUser(rows[0]);
}

async function remove(client, id) {
  await client.query("DELETE FROM users WHERE id = $1", [id]);
}

async function countAdmins(client) {
  const { rows } = await client.query("SELECT COUNT(*)::int AS count FROM users WHERE is_admin");
  return rows[0].count;
}

async function hasAdmin(client) {
  return (await countAdmins(client)) > 0;
}

module.exports = {
  findById,
  findByIds,
  lockByIds,
  findByNameKey,
  findByVerifiedEmail,
  isNameTaken,
  listLeaderboard,
  listWithGameCounts,
  listForRatingReplay,
  search,
  insert,
  readAvatar,
  updateProfile,
  setPasswordHash,
  normalizeVenueMode,
  normalizeRatingMode,
  ratingForVenue,
  addRating,
  setRating,
  setRatings,
  setAdmin,
  appendChallengeCredit,
  remove,
  countAdmins,
  hasAdmin
};
