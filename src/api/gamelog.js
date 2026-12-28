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
  guards.assertAccount(ctx.req, ctx.user, "x-gamelog-account", 401, "Аккаунт изменился. Обновите страницу.");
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
  throw new HttpError(409, "Игра изменена в другом окне. Обновите страницу.");
}

function catalog() { return { body: domain.catalog(), headers: { "Cache-Control": "no-cache" } }; }

async function readGames(client, userId, options) {
  const companion = (await store.companionGames(client, userId, null, options)).map(domain.companionGame);
  const manual = (await store.manualGames(client, userId, options)).map(domain.manualGame);
  return [...companion, ...manual];
}
async function readLog(client, userId, selected = {}, options = {}) {
  const games = (await readGames(client, userId, options)).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  return domain.gameLog(games, userId, selected, options);
}
async function profile(ctx) {
  authorize(ctx);
  const userId = requirePositiveIntId(ctx.params.id, 404, "Игрок не найден.");
  const playerName = userId <= 2147483647 && await store.playerName(ctx.client, userId);
  if (!playerName) throw new HttpError(404, "Игрок не найден.");
  const log = await readLog(ctx.client, userId, domain.filters(ctx.query), { profile: true });
  return { body: { ...log, accountId: ctx.user.id, playerName }, headers: { "Cache-Control": "no-store" } };
}
async function saveNote(ctx) {
  // Unrated games from the table have negative ids in the log.
  const gameId = Math.sign(Number(ctx.params.id)) * requirePositiveIntId(Math.abs(Number(ctx.params.id)), 404, "Игра не найдена.");
  const value = domain.note(ctx.body);
  const [row] = Math.abs(gameId) > 2147483647 ? [] : await store.companionGames(ctx.client, ctx.user.id, gameId);
  if (!row) throw new HttpError(404, "Игра не найдена.");
  if (value.team && !domain.companionGame(row).teamEditable) throw new HttpError(409, "Киллтим этой игры уже записан в турнире. Обновите страницу.");
  const saved = { note: value.note, team: value.team ?? row.entered_team ?? "" };
  await store.saveNote(ctx.client, ctx.user.id, gameId, saved);
  return saved;
}
// Linking a player never adds the entry to the opponent's log or changes Elo.
async function manualGame(ctx, options) {
  const game = domain.manualPayload(ctx.body, options);
  if (game.opponentUserId === null) return game;
  if (game.opponentUserId === ctx.user.id) throw new HttpError(400, "Нельзя выбрать соперником себя.");
  const name = await store.playerName(ctx.client, game.opponentUserId);
  if (!name) throw new HttpError(400, "Игрок не найден. Выберите его заново или впишите имя.");
  return { ...game, opponentName: name };
}
async function findPlayers(ctx) {
  const query = String(ctx.query.get("q") || "").trim().replace(/\s+/g, " ").slice(0, 80);
  return { players: query.length < 2 ? [] : await store.players(ctx.client, ctx.user.id, query) };
}
async function createManual(ctx) {
  return { id: await store.create(ctx.client, ctx.user.id, await manualGame(ctx)) };
}
async function updateManual(ctx) {
  const id = manualId(ctx);
  if (!await store.update(ctx.client, ctx.user.id, id, await manualGame(ctx, { update: true }))) await conflict(ctx, id);
  return { id };
}
async function removeManual(ctx) {
  const id = manualId(ctx);
  if (!await store.remove(ctx.client, ctx.user.id, id, domain.revision(ctx.body?.revision))) await conflict(ctx, id);
  return { deleted: true };
}
const actions = { list: ctx => readLog(ctx.client, ctx.user.id, domain.filters(ctx.query)),
  players: findPlayers, note: saveNote, create: createManual, update: updateManual, remove: removeManual };

const website = (action, { write = true, status = 200 } = {}) => async ctx => {
  authorize(ctx, write);
  return response(ctx, await action(ctx), status);
};
module.exports = { catalog, csrfToken, readGames, readLog, actions, profile,
  list: website(actions.list, { write: false }), players: website(actions.players, { write: false }), note: website(actions.note), create: website(actions.create, { status: 201 }),
  update: website(actions.update), remove: website(actions.remove) };
