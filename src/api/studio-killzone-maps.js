const { HttpError } = require('../http/io');
const { checkAccount, checkWrite } = require('./studio');
const { validateDocument } = require('../domain/studio-killzone-map');
const store = require('../db/repositories/studio-killzone-maps');

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const MAX_BODY = 512 * 1024;
function id(ctx) {
  if (!UUID.test(ctx.params.id)) throw new HttpError(404, 'Карта не найдена.');
  return ctx.params.id;
}
function revision(ctx) {
  const value = ctx.body?.revision;
  if (!Number.isSafeInteger(value) || value < 1) throw new HttpError(400, 'Некорректная версия карты.');
  return value;
}
function viewer(ctx) {
  if (!ctx.user || ctx.req.headers['x-studio-account'] === undefined) return null;
  checkAccount(ctx);
  return ctx.user.id;
}
async function list(ctx) {
  const scope = ctx.query.get('scope') ?? 'public';
  if (scope !== 'public' && scope !== 'mine') throw new HttpError(400, 'Некорректная библиотека карт.');
  const offset = Number(ctx.query.get('offset') ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw new HttpError(400, 'Некорректная страница.');
  if (scope === 'mine') {
    if (!ctx.user) throw new HttpError(401, 'Войдите в аккаунт.');
    checkAccount(ctx);
  }
  return store.list(ctx.client, scope === 'mine' ? ctx.user.id : null, offset);
}
async function get(ctx) {
  return { map: await store.get(ctx.client, id(ctx), viewer(ctx)) };
}
async function create(ctx) {
  checkWrite(ctx);
  const creationId = ctx.body?.creationId;
  if (creationId !== undefined && (typeof creationId !== 'string' || !UUID.test(creationId))) {
    throw new HttpError(400, 'Некорректный идентификатор сохранения.');
  }
  return store.create(ctx.client, ctx.user.id, validateDocument(ctx.body?.document), creationId ?? null);
}
async function save(ctx) {
  checkWrite(ctx);
  return store.save(ctx.client, ctx.user.id, id(ctx), revision(ctx), validateDocument(ctx.body?.document));
}
async function publish(ctx) {
  checkWrite(ctx);
  if (typeof ctx.body?.published !== 'boolean') throw new HttpError(400, 'Укажите статус публикации.');
  return store.publish(ctx.client, ctx.user.id, id(ctx), revision(ctx), ctx.body.published);
}
async function remove(ctx) {
  checkWrite(ctx);
  return store.remove(ctx.client, ctx.user.id, id(ctx), revision(ctx));
}
module.exports = { list, get, create, save, publish, remove, MAX_BODY };
