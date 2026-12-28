const { FEEDBACK_COLUMNS: COLUMNS, mapFeedback } = require("../rows");
const { createHash } = require("node:crypto");
const { HttpError } = require("../../http/io");

async function findById(client, id) {
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM feedback WHERE id = $1`, [id]);
  return mapFeedback(rows[0]);
}

async function listAll(client, query) {
  const result = await require('../../resources/pages').select(client, `SELECT ${COLUMNS},
    (SELECT count(*)::int FROM accounts.feedback_screenshots s WHERE s.feedback_id=feedback.id) AS screenshot_count
    FROM feedback ORDER BY created_at DESC,id DESC`, [], query);
  return Object.assign(result.rows.map(row => ({ ...mapFeedback(row), screenshotCount: row.screenshot_count })), {pagination:result.pagination});
}

function contentHash(screen, description, screenshots) {
  const hash = createHash("sha256").update(JSON.stringify([screen, description]));
  for (const image of screenshots) hash.update(createHash("sha256").update(image).digest());
  return hash.digest("hex");
}

async function replay(client, { userId, screen, description, clientRequestId, screenshots = [] }) {
  const { rows: [receipt] } = await client.query(
    "SELECT feedback_id, content_hash, created_at FROM accounts.feedback_receipts WHERE user_id=$1 AND request_id=$2",
    [userId, clientRequestId]);
  if (!receipt) return null;
  if (receipt.content_hash !== contentHash(screen, description, screenshots)) {
    throw new HttpError(409, "This clientRequestId was already used for different feedback");
  }
  return mapFeedback({ id: receipt.feedback_id, user_id: userId, screen, description, resolved_by: null, created_at: receipt.created_at });
}

async function insert(client, { userId, screen, description, clientRequestId, screenshots = [] }) {
  const { rows } = await client.query(
    `INSERT INTO feedback (user_id, screen, description, status)
     VALUES ($1, $2, $3, 'open') RETURNING ${COLUMNS}`,
    [userId, screen, description]
  );
  const item = mapFeedback(rows[0]);
  for (const [index, image] of screenshots.entries()) {
    await client.query("INSERT INTO accounts.feedback_screenshots(feedback_id, position, image) VALUES ($1,$2,$3)",
      [item.id, index + 1, image]);
  }
  if (clientRequestId) {
    await client.query(
      "INSERT INTO accounts.feedback_receipts(user_id, request_id, feedback_id, content_hash, created_at) VALUES($1,$2,$3,$4,$5)",
      [userId, clientRequestId, item.id, contentHash(screen, description, screenshots), item.createdAt]);
  }
  return item;
}

async function setStatus(client, id, status, adminId) {
  const resolved = status === "resolved";
  const { rows } = await client.query(
    `UPDATE feedback
     SET status = $2,
         resolved_by = CASE WHEN $3 THEN $4::int ELSE NULL END,
         resolved_at = CASE WHEN $3 THEN NOW() ELSE NULL END,
         updated_at = NOW()
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, resolved ? "resolved" : "open", resolved, adminId]
  );
  return mapFeedback(rows[0]);
}

async function remove(client, id) {
  await client.query("DELETE FROM feedback WHERE id = $1", [id]);
}

async function screenshot(client, id, position) {
  const { rows } = await client.query("SELECT image FROM accounts.feedback_screenshots WHERE feedback_id=$1 AND position=$2",
    [id, position]);
  return rows[0]?.image;
}

module.exports = { screenshot, findById, listAll, replay, insert, setStatus, remove };
