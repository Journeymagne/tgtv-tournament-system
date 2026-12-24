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
// The website and the Mini App sign players in differently. The functions down
// to "actions" expect that their caller has already checked the account.
async function conflict(ctx, id) {
  if (!await store.exists(ctx.client, ctx.user.id, id)) throw new HttpError(404, "Игра не найдена.");
  throw new HttpError(409, "Игра изменена в другом окне. Обновите журнал.");
}

function catalog() { return { body: domain.catalog(), headers: { "Cache-Control": "no-cache" } }; }

async function readLog(client, userId, selected = {}) {
  const companion = (await store.companionGames(client, userId)).map(domain.companionGame);
  const manual = (await store.manualGames(client, userId)).map(domain.manualGame);
  const games = [...companion, ...manual].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  return domain.gameLog(games, userId, selected);
}
async function saveNote(ctx) {
  const gameId = requirePositiveIntId(ctx.params.id, 404, "Игра не найдена.");
  const value = domain.note(ctx.body);
  const [row] = gameId > 2147483647 ? [] : await store.companionGames(ctx.client, ctx.user.id, gameId);
  if (!row) throw new HttpError(404, "Игра не найдена.");
  if (value.team && !domain.companionGame(row).teamEditable) throw new HttpError(409, "Киллтим этой игры уже записан в турнире. Обновите журнал.");
  const saved = { note: value.note, team: value.team ?? row.entered_team ?? "" };
  await store.saveNote(ctx.client, ctx.user.id, gameId, saved);
  return saved;
}
async function createManual(ctx) {
  return { id: await store.create(ctx.client, ctx.user.id, domain.manualPayload(ctx.body)) };
}
async function updateManual(ctx) {
  const id = manualId(ctx);
  if (!await store.update(ctx.client, ctx.user.id, id, domain.manualPayload(ctx.body, { update: true }))) await conflict(ctx, id);
  return { id };
}
async function removeManual(ctx) {
  const id = manualId(ctx);
  if (!await store.remove(ctx.client, ctx.user.id, id, domain.revision(ctx.body?.revision))) await conflict(ctx, id);
  return { deleted: true };
}
const actions = { list: ctx => readLog(ctx.client, ctx.user.id, domain.filters(ctx.query)),
  note: saveNote, create: createManual, update: updateManual, remove: removeManual };

const website = (action, { write = true, status = 200 } = {}) => async ctx => {
  authorize(ctx, write);
  return response(ctx, await action(ctx), status);
};
module.exports = { catalog, csrfToken, readLog, actions,
  list: website(actions.list, { write: false }), note: website(actions.note), create: website(actions.create, { status: 201 }),
  update: website(actions.update), remove: website(actions.remove) };
