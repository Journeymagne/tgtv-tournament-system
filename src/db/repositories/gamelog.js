const { randomUUID } = require("node:crypto");
const { HttpError } = require("../../http/io");
const MAX_MANUAL = 2000;
const FIELDS = `id, user_id, to_char(played_on, 'YYYY-MM-DD') AS played_on, venue_mode, approved_ops_id, team, opponent_team,
  COALESCE((SELECT name FROM accounts.users WHERE id = opponent_user_id), opponent_name) AS opponent_name, opponent_user_id, killzone, crit_op, tac_op, crit, tac, kill, primary_op, opponent_score, created_at`;
const COLUMNS = ["played_on", "venue_mode", "approved_ops_id", "team", "opponent_team", "opponent_name", "opponent_user_id", "killzone",
  "crit_op", "tac_op", "crit", "tac", "kill", "primary_op", "opponent_score", "note"];
const values = game => [game.playedOn, game.venueMode, game.approvedOpsId, game.team, game.opponentTeam, game.opponentName, game.opponentUserId,
  game.killzone, game.critOp, game.tacOp, game.crit, game.tac, game.kill, game.primary, game.opponentScore, game.note];

async function companionGames(client, userId, gameId = null, { profile = false, tableOnly = false } = {}) {
  return (await client.query(`SELECT log.*${profile ? "" : ", saved.note, saved.team AS entered_team"}
    FROM tournaments.game_log_with_rating log
    ${profile ? "" : "LEFT JOIN gamelog.game_notes saved ON saved.user_id = log.user_id AND saved.game_id = log.game_id"}
    WHERE log.user_id = $1 AND ($2::INTEGER IS NULL OR log.game_id = $2)
      ${tableOnly ? "AND log.source_type = 'table_game'" : ""}
    ORDER BY log.played_at DESC, log.game_id DESC`, [userId, gameId])).rows;
}
async function manualGames(client, userId, { profile = false } = {}) {
  return (await client.query(`SELECT ${FIELDS}${profile ? "" : ", note, revision"} FROM gamelog.manual_games WHERE user_id = $1
    ORDER BY COALESCE(played_on, created_at::DATE) DESC, created_at DESC, id`, [userId])).rows;
}
// Names are public in the leaderboard. Nothing else about a player leaves here.
async function players(client, userId, query) {
  return (await client.query(`SELECT id, name FROM accounts.users WHERE id <> $1 AND strpos(name_key, $2) > 0
    ORDER BY strpos(name_key, $2) > 1, char_length(name), name LIMIT 8`, [userId, query.toLowerCase()])).rows;
}
async function playerName(client, id) {
  return (await client.query("SELECT name FROM accounts.users WHERE id = $1", [id])).rows[0]?.name;
}
async function saveNote(client, userId, gameId, { note, team }) {
  if (!note && !team) await client.query("DELETE FROM gamelog.game_notes WHERE user_id = $1 AND game_id = $2", [userId, gameId]);
  else await client.query(`INSERT INTO gamelog.game_notes (user_id, game_id, note, team) VALUES ($1, $2, $3, $4)
    ON CONFLICT (user_id, game_id) DO UPDATE SET note = EXCLUDED.note, team = EXCLUDED.team, updated_at = NOW()`, [userId, gameId, note, team]);
}
async function create(client, userId, game) {
  // Caller supplies a transaction; the lock covers only this account's limit.
  await client.query("SELECT pg_advisory_xact_lock(918729, $1::INTEGER)", [userId]);
  const { rows } = await client.query("SELECT count(*)::INT AS count FROM gamelog.manual_games WHERE user_id = $1", [userId]);
  if (rows[0].count >= MAX_MANUAL) throw new HttpError(409, `В истории уже ${MAX_MANUAL} добавленных игр. Удалите ненужные.`);
  const id = randomUUID();
  await client.query(`INSERT INTO gamelog.manual_games (id, user_id, ${COLUMNS.join(", ")})
    VALUES ($1, $2, ${COLUMNS.map((_, index) => "$" + (index + 3)).join(", ")})`, [id, userId, ...values(game)]);
  return id;
}
async function update(client, userId, id, game) {
  return (await client.query(`UPDATE gamelog.manual_games SET ${COLUMNS.map((name, index) => `${name} = $${index + 4}`).join(", ")},
    revision = revision + 1, updated_at = NOW() WHERE id = $1 AND user_id = $2 AND revision = $3`,
  [id, userId, game.revision, ...values(game)])).rowCount > 0;
}
async function remove(client, userId, id, revision) {
  return (await client.query("DELETE FROM gamelog.manual_games WHERE id = $1 AND user_id = $2 AND revision = $3", [id, userId, revision])).rowCount > 0;
}
async function exists(client, userId, id) {
  return (await client.query("SELECT 1 FROM gamelog.manual_games WHERE id = $1 AND user_id = $2", [id, userId])).rowCount > 0;
}
module.exports = { companionGames, manualGames, players, playerName, saveNote, create, update, remove, exists };
