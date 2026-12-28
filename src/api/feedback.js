const { HttpError } = require("../http/io");
const usersRepo = require("../db/repositories/users");
const feedbackRepo = require("../db/repositories/feedback");
const { notifyFeedback } = require("../email/service");
const quotas = require("../resources/quotas");
const { requiredProfileText } = require("../domain/validation");
const { feedbackView } = require("./views");
const { requirePositiveIntId } = require("./params");
const { expectsOtherAccount } = require("../http/request-guards");

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function checkOpenQuota(client, userId) {
  const limits = await quotas.limits(client, userId);
  const { rows } = await client.query("SELECT count(*) AS count FROM feedback WHERE user_id=$1 AND status='open'", [userId]);
  const open = Number(rows[0].count);
  quotas.check("feedbackOpen", limits.feedbackOpen, open, open + 1);
  return limits;
}

async function create({ client, user, body, req }) {
  const { clientRequestId } = body || {};
  if (expectsOtherAccount(body, user)) {
    return { status: 409, body: { code: "account_changed", error: "Your account changed. Reopen support before sending." } };
  }
  const screen = requiredProfileText(body?.screen, "Screen", 80);
  const description = requiredProfileText(body?.description, "Description", 1200);
  if (clientRequestId !== undefined && (typeof clientRequestId !== "string" || !uuid.test(clientRequestId))) {
    throw new HttpError(400, "clientRequestId must be a UUID");
  }
  const draft = { userId: user.id, screen, description, clientRequestId,
    screenshots: require("../domain/feedback-screenshots").screenshots(body.screenshots) };
  await quotas.lock(client, user.id);
  let item = clientRequestId && await feedbackRepo.replay(client, draft);
  if (!item) {
    const limits = await checkOpenQuota(client, user.id);
    await quotas.spend(client, user.id, "feedbackDay", 86400, "", limits);
    item = await feedbackRepo.insert(client, draft);
    await notifyFeedback(client, item, user.name, req);
  }
  const people = await usersRepo.findByIds(client, [user.id]);

  return { status: 201, body: { feedback: feedbackView(item, people) } };
}

async function list({ client, query }) {
  const items = await feedbackRepo.listAll(client, query);
  const ids = new Set();
  for (const item of items) {
    if (item.userId) ids.add(item.userId);
    if (item.resolvedBy) ids.add(item.resolvedBy);
  }
  const people = await usersRepo.findByIds(client, [...ids]);
  return { pagination:items.pagination, feedback: items.map((item) => feedbackView(item, people)) };
}

async function requireItem(client, id) {
  // Old server.js matched this route with /^\/api\/admin\/feedback\/(\d+)$/, so a
  // non-numeric id never reached the handler at all -- it fell through to the
  // generic 404 "Route not found". The new router matches on segment count, not
  // digits, so guard here instead of letting NaN reach the query as 22P02.
  const feedbackId = requirePositiveIntId(id, 404, "Route not found");
  const existing = await feedbackRepo.findById(client, feedbackId);
  if (!existing) throw new HttpError(404, "Feedback not found");
  return existing;
}

async function updateStatus({ client, user, params, body }) {
  const existing = await requireItem(client, params.id);
  const status = body.status === "resolved" ? "resolved" : "open";
  if (existing.status === status) return { feedback: feedbackView(existing, await usersRepo.findByIds(client, [existing.userId, existing.resolvedBy].filter(Boolean))) };
  if (status === 'open' && existing.userId) {
    await quotas.lock(client, existing.userId);
    await checkOpenQuota(client, existing.userId);
  }
  const updated = await feedbackRepo.setStatus(client, existing.id, status, user.id);
  const people = await usersRepo.findByIds(
    client,
    [updated.userId, updated.resolvedBy].filter(Boolean)
  );
  return { feedback: feedbackView(updated, people) };
}

async function remove({ client, params }) {
  const existing = await requireItem(client, params.id);
  await feedbackRepo.remove(client, existing.id);
  return { ok: true };
}

async function screenshot({ client, params }) {
  const id = requirePositiveIntId(params.id, 404, "Feedback not found");
  if (!/^[1-3]$/.test(params.position)) throw new HttpError(404, "Screenshot not found");
  const buffer = await feedbackRepo.screenshot(client, id, Number(params.position));
  if (!buffer) throw new HttpError(404, "Screenshot not found");
  return { buffer, contentType: "image/jpeg", headers: {
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"
  } };
}

module.exports = { create, list, screenshot, updateStatus, remove };
