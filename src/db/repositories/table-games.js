const LIFETIME = "7 days";
// How long a player can take back a game that is already saved.
const UNDO = "24 hours";
const FIELDS = `id, status, revision, rated, tournament, red_steam_id, blue_steam_id, red_name, blue_name, payload,
  red_user_id, blue_user_id, game_id, sent_at, expires_at, saved_at, COALESCE(saved_at > NOW() - INTERVAL '${UNDO}', FALSE) AS undoable`;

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
// A corrected game takes the place of the one sent before with the same key.
async function replace(client, id, sent) {
  return (await client.query(`UPDATE tournaments.table_games SET rated = $2, red_steam_id = $3, blue_steam_id = $4,
      red_name = $5, blue_name = $6, payload = $7::JSONB, status = 'pending', revision = revision + 1, tournament = FALSE,
      red_user_id = NULL, blue_user_id = NULL, red_key = NULL, blue_key = NULL, result = NULL, game_id = NULL, saved_at = NULL,
      sent_at = NOW(), expires_at = NOW() + INTERVAL '${LIFETIME}'
    WHERE id = $1 RETURNING ${FIELDS}`, [id, ...values(sent)])).rows[0];
}
async function finish(client, id, { redId, blueId, redKey, blueKey, result, gameId, tournament }) {
  return (await client.query(`UPDATE tournaments.table_games SET status = 'confirmed', red_user_id = $2, blue_user_id = $3, red_key = $7, blue_key = $8,
      result = $4::JSONB, game_id = $5, tournament = $6, saved_at = NOW()
    WHERE id = $1 RETURNING ${FIELDS}`, [id, redId, blueId, JSON.stringify(result), gameId, tournament, redKey, blueKey])).rows[0];
}
// Games saved without this Steam profile's account get it when the profile is
// linked within the week. The day to take a game back starts again, because this
// player sees it for the first time. A negative key marks a side saved without an
// account, so games of a deleted account are never handed over.
async function join(client, steamId, userId) {
  return (await client.query(`UPDATE tournaments.table_games SET revision = revision + 1, saved_at = NOW(),
      red_user_id = CASE WHEN red_steam_id = $1 THEN $2 ELSE red_user_id END,
      blue_user_id = CASE WHEN blue_steam_id = $1 THEN $2 ELSE blue_user_id END
    WHERE status = 'confirmed' AND expires_at > NOW()
      AND (red_steam_id = $1 AND red_user_id IS NULL AND red_key < 0 AND blue_user_id IS DISTINCT FROM $2
        OR blue_steam_id = $1 AND blue_user_id IS NULL AND blue_key < 0 AND red_user_id IS DISTINCT FROM $2)
    RETURNING ${FIELDS}`, [steamId, userId])).rows;
}
async function reject(client, id) {
  await client.query("UPDATE tournaments.table_games SET status = 'rejected' WHERE id = $1", [id]);
}
async function undoableFor(client, userId) {
  return (await client.query(`SELECT ${FIELDS} FROM tournaments.table_games WHERE status = 'confirmed' AND NOT tournament
    AND saved_at > NOW() - INTERVAL '${UNDO}' AND (red_user_id = $1 OR blue_user_id = $1)`, [userId])).rows;
}
// Running Tabletop Simulator matches of exactly these two accounts, newest first.
async function openMatches(client, redId, blueId) {
  const player = side => `CASE WHEN m.participant_snapshots ? m.participant_${side}_id::TEXT
    THEN (m.participant_snapshots->(m.participant_${side}_id::TEXT)->>'userId')::INT ELSE ${side}.user_id END`;
  return (await client.query(`SELECT * FROM (
      SELECT 'tournament_match' AS type, m.id, m.tournament_id, m.round_number, m.created_at
      FROM tournaments.tournament_matches m JOIN tournaments.tournaments t ON t.id = m.tournament_id
      JOIN tournaments.tournament_participants a ON a.id = m.participant_a_id
      JOIN tournaments.tournament_participants b ON b.id = m.participant_b_id
      WHERE t.status = 'in_progress' AND t.venue_mode = 'tts' AND m.status IN ('active', 'pending_confirmation')
        AND ARRAY[${player("a")}, ${player("b")}] IN (ARRAY[$1::INT, $2::INT], ARRAY[$2::INT, $1::INT])
      UNION ALL
      SELECT 'team_match_game', g.id, t.id, m.round_number, g.created_at
      FROM tournaments.games g JOIN tournaments.tournament_team_match_games l ON l.game_id = g.id
      JOIN tournaments.tournament_team_matches m ON m.id = l.team_match_id JOIN tournaments.tournaments t ON t.id = m.tournament_id
      WHERE t.status = 'in_progress' AND t.venue_mode = 'tts' AND m.phase = 'in_progress' AND g.status IN ('open', 'pending_confirmation')
        AND g.player_ids @> ARRAY[$1::INT, $2::INT]
    ) found ORDER BY created_at DESC, id DESC LIMIT 10`, [redId, blueId])).rows;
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
module.exports = { saveCode, useCode, saveLink, removeLink, link, linkedUsers, findByKey, lock, pendingCount, insert, replace, finish, join, reject, undoableFor, openMatches, pendingFor };
