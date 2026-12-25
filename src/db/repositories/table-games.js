const LIFETIME = "7 days";
const FIELDS = `id, status, revision, rated, red_steam_id, blue_steam_id, red_name, blue_name, payload,
  red_confirmed_by, blue_confirmed_by, sent_at, expires_at`;

async function link(client, userId) {
  return (await client.query("SELECT steam_id, steam_name, linked_at FROM tournaments.steam_links WHERE user_id = $1", [userId])).rows[0] || null;
}
async function linkedUsers(client, steamIds) {
  return new Map((await client.query("SELECT steam_id, user_id FROM tournaments.steam_links WHERE steam_id = ANY($1::TEXT[])",
    [steamIds])).rows.map(row => [row.steam_id, row.user_id]));
}
async function findByKey(client, keyHash) {
  return (await client.query(`SELECT ${FIELDS} FROM tournaments.table_games WHERE key_hash = $1 FOR UPDATE`, [keyHash])).rows[0] || null;
}
async function lock(client, id) {
  return (await client.query(`SELECT ${FIELDS} FROM tournaments.table_games WHERE id = $1 FOR UPDATE`, [id])).rows[0] || null;
}
async function pendingCount(client, steamId) {
  return (await client.query(`SELECT count(*)::INT AS count FROM tournaments.table_games
    WHERE status = 'pending' AND expires_at > NOW() AND (red_steam_id = $1 OR blue_steam_id = $1)`, [steamId])).rows[0].count;
}
const values = ({ rated, players, game }) => [rated, players.red.steamId, players.blue.steamId, players.red.name, players.blue.name, JSON.stringify(game)];
async function insert(client, keyHash, sent) {
  return (await client.query(`INSERT INTO tournaments.table_games
    (key_hash, rated, red_steam_id, blue_steam_id, red_name, blue_name, payload, expires_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7::JSONB, NOW() + INTERVAL '${LIFETIME}')
    ON CONFLICT (key_hash) DO NOTHING RETURNING ${FIELDS}`, [keyHash, ...values(sent)])).rows[0] || null;
}
// Sending the same game again changes nothing. Any difference is a new
// revision, and both players confirm it anew.
async function replace(client, id, sent) {
  return (await client.query(`UPDATE tournaments.table_games SET rated = $2, red_steam_id = $3, blue_steam_id = $4,
      red_name = $5, blue_name = $6, payload = $7::JSONB, status = 'pending', revision = revision + 1,
      red_confirmed_by = NULL, blue_confirmed_by = NULL, sent_at = NOW(), expires_at = NOW() + INTERVAL '${LIFETIME}'
    WHERE id = $1 AND (status <> 'pending' OR expires_at <= NOW()
      OR (rated, red_steam_id, blue_steam_id, payload) IS DISTINCT FROM ($2::BOOLEAN, $3::TEXT, $4::TEXT, $7::JSONB))
    RETURNING ${FIELDS}`, [id, ...values(sent)])).rows[0] || null;
}
async function confirmSide(client, id, color, userId) {
  const column = color === "red" ? "red_confirmed_by" : "blue_confirmed_by";
  return (await client.query(`UPDATE tournaments.table_games SET ${column} = $2 WHERE id = $1 RETURNING ${FIELDS}`, [id, userId])).rows[0];
}
async function finish(client, id, { redKey, blueKey, result, gameId }) {
  await client.query(`UPDATE tournaments.table_games SET status = 'confirmed', red_key = $2, blue_key = $3, result = $4::JSONB, game_id = $5
    WHERE id = $1`, [id, redKey, blueKey, JSON.stringify(result), gameId]);
}
async function reject(client, id) {
  await client.query("UPDATE tournaments.table_games SET status = 'rejected', red_confirmed_by = NULL, blue_confirmed_by = NULL WHERE id = $1", [id]);
}
async function pendingFor(client, steamId) {
  return (await client.query(`SELECT ${FIELDS},
      (SELECT account.name FROM tournaments.steam_links link JOIN accounts.users account ON account.id = link.user_id
        WHERE link.steam_id = CASE WHEN red_steam_id = $1 THEN blue_steam_id ELSE red_steam_id END) AS opponent_account
    FROM tournaments.table_games WHERE status = 'pending' AND expires_at > NOW() AND (red_steam_id = $1 OR blue_steam_id = $1)
    ORDER BY sent_at DESC, id DESC`, [steamId])).rows;
}
async function saveCode(client, userId, codeHash) {
  return (await client.query(`INSERT INTO tournaments.steam_link_codes (user_id, code_hash, expires_at)
    VALUES ($1, $2, NOW() + INTERVAL '10 minutes')
    ON CONFLICT (user_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at RETURNING expires_at`,
    [userId, codeHash])).rows[0].expires_at;
}
async function useCode(client, codeHash) {
  return (await client.query("DELETE FROM tournaments.steam_link_codes WHERE code_hash = $1 AND expires_at > NOW() RETURNING user_id", [codeHash])).rows[0]?.user_id ?? null;
}
// The latest code wins, so nobody can keep a Steam profile that is not theirs.
async function saveLink(client, userId, steamId, name) {
  await client.query("DELETE FROM tournaments.steam_links WHERE user_id = $1 OR steam_id = $2", [userId, steamId]);
  await client.query("INSERT INTO tournaments.steam_links (user_id, steam_id, steam_name) VALUES ($1, $2, $3)", [userId, steamId, name]);
}
async function removeLink(client, userId) {
  await client.query("DELETE FROM tournaments.steam_links WHERE user_id = $1", [userId]);
  await client.query("DELETE FROM tournaments.steam_link_codes WHERE user_id = $1", [userId]);
}
module.exports = { saveCode, useCode, saveLink, removeLink, link, linkedUsers, findByKey, lock, pendingCount, insert, replace, confirmSide, finish, reject, pendingFor };
