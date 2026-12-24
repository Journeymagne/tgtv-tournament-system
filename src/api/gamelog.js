const { createHash } = require("node:crypto");
const { HttpError, sessionToken } = require("../http/io");
const guards = require("../http/request-guards");
const domain = require("../domain/gamelog");
const store = require("../db/repositories/gamelog");
const { requirePositiveIntId } = require("./params");

function csrfToken(req) {
  const token = sessionToken(req);
  if (!token) throw new HttpError(401, "Войдите в KT Companion.");
  return createHash("sha256").update("kt-gamelog-csrf:" + token).digest("hex");
}
function authorize(ctx, write = false) {
  if (!ctx.user) throw new HttpError(401, "Войдите в KT Companion.");
  if (!write) return;
  guards.assertAccount(ctx.req, ctx.user, "x-gamelog-account", 401, "Аккаунт изменился. Обновите страницу журнала.");
  guards.assertCsrf(ctx.req, csrfToken(ctx.req), "Сессия входа изменилась. Обновите страницу.");
  guards.assertSameOrigin(ctx.req, "Недопустимый источник запроса.");
}
function response(ctx, body, status = 200) {
  return { status, body: { ...body, accountId: ctx.user.id, csrfToken: csrfToken(ctx.req) }, headers: { "Cache-Control": "no-store" } };
}
function manualId(ctx) {
  if (!domain.validId(ctx.params.id)) throw new HttpError(404, "Игра не найдена.");
  return ctx.params.id;
}
async function conflict(ctx, id) {
  if (!await store.exists(ctx.client, ctx.user.id, id)) throw new HttpError(404, "Игра не найдена.");
  throw new HttpError(409, "Игра изменена в другом окне. Обновите журнал.");
}

function catalog() { return { body: domain.catalog(), headers: { "Cache-Control": "no-cache" } }; }

async function list(ctx) {
  authorize(ctx);
  const selected = domain.filters(ctx.query);
  const companion = (await store.companionGames(ctx.client, ctx.user.id)).map(domain.companionGame);
  const manual = (await store.manualGames(ctx.client, ctx.user.id)).map(domain.manualGame);
  const games = [...companion, ...manual].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  return response(ctx, domain.gameLog(games, ctx.user.id, selected));
}
async function note(ctx) {
  authorize(ctx, true);
  const gameId = requirePositiveIntId(ctx.params.id, 404, "Игра не найдена.");
  const value = domain.note(ctx.body);
  if (gameId > 2147483647 || !await store.hasCompanionGame(ctx.client, ctx.user.id, gameId)) throw new HttpError(404, "Игра не найдена.");
  await store.saveNote(ctx.client, ctx.user.id, gameId, value);
  return response(ctx, { note: value });
}
async function create(ctx) {
  authorize(ctx, true);
  return response(ctx, { id: await store.create(ctx.client, ctx.user.id, domain.manualPayload(ctx.body)) }, 201);
}
async function update(ctx) {
  authorize(ctx, true);
  const id = manualId(ctx);
  if (!await store.update(ctx.client, ctx.user.id, id, domain.manualPayload(ctx.body, { update: true }))) await conflict(ctx, id);
  return response(ctx, { id });
}
async function remove(ctx) {
  authorize(ctx, true);
  const id = manualId(ctx);
  if (!await store.remove(ctx.client, ctx.user.id, id, domain.revision(ctx.body?.revision))) await conflict(ctx, id);
  return response(ctx, { deleted: true });
}
module.exports = { catalog, list, note, create, update, remove, csrfToken };
