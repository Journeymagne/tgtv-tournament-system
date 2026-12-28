const { createHash } = require("node:crypto");
const { HttpError, sessionToken } = require("../http/io");
const guards = require("../http/request-guards");
const model = require("../../public/studio/model");
const store = require("../db/repositories/studio");
const PROJECT_ID = /^[a-zA-Z0-9_-]{1,100}$/;
const PUBLICATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BODY = 100 * 1024 * 1024;

function csrfToken(req) {
  return createHash("sha256").update("kt-studio-csrf:" + sessionToken(req)).digest("hex");
}

function checkAccount({ req, user }) {
  // An editor left open while another account signs in must never upload its
  // old local projects into the new account, including after reconnecting.
  guards.assertAccount(req, user, "x-studio-account", 401, "Аккаунт изменился. Обновите страницу Студии, чтобы продолжить.");
}

function checkWrite(ctx) {
  checkAccount(ctx);
  const { req } = ctx;
  guards.assertCsrf(req, csrfToken(req), "Сессия истекла. Обновите страницу.");
  guards.assertSameOrigin(req, "Недопустимый источник запроса.");
}

async function validate(body, id, publishing, bytes = Infinity) {
  if (!Number.isSafeInteger(body.revision) || body.revision < 0) throw new HttpError(400, "Некорректная версия черновика.");
  try {
    const project = bytes <= 256 * 1024 ? model.validate(model.migrate(body.project))
      : await require('../resources/workers').run('studio', body.project);
    if (!PROJECT_ID.test(id) || project.team.id !== id) throw Error("Некорректный идентификатор команды.");
    if (project.team.name.length > 200 || typeof project.team.subtitle !== "string" || project.team.subtitle.length > 2000 || typeof project.team.version !== "string" || project.team.version.length > 100) throw Error("Проверьте название, подзаголовок и версию команды.");
    if (publishing && !project.team.name.trim()) throw Error("Укажите название команды перед публикацией.");
    return project;
  } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, error.message || "Некорректный проект."); }
}

async function session(ctx) {
  checkAccount(ctx);
  return { userId: ctx.user.id, csrfToken: csrfToken(ctx.req) };
}
async function drafts(ctx) {
  checkAccount(ctx);
  return { teams: await store.drafts(ctx.client, ctx.user.id), deletedIds: await store.deletedIds(ctx.client, ctx.user.id) };
}
async function draft(ctx) {
  checkAccount(ctx);
  if (!PROJECT_ID.test(ctx.params.id)) throw new HttpError(404, "Черновик не найден.");
  const result = await store.draft(ctx.client, ctx.user.id, ctx.params.id);
  if (!result) throw new HttpError(404, "Черновик не найден.");
  return result;
}
async function save(ctx, publishing = false) {
  checkWrite(ctx);
  const project = await validate(ctx.body, ctx.params.id, publishing, ctx.req.bodyBytes);
  const recoveryId = ctx.body.recoveryId;
  if (recoveryId !== undefined && (typeof recoveryId !== "string" || !PROJECT_ID.test(recoveryId) || recoveryId === ctx.params.id)) {
    throw new HttpError(400, "Некорректный идентификатор копии правок.");
  }
  const contestEntry = ctx.body.contestEntry;
  if (contestEntry !== undefined && (!publishing || typeof contestEntry !== "boolean")) {
    throw new HttpError(400, "Отметку конкурса можно задать при публикации.");
  }
  return store.save(ctx.client, ctx.user.id, project, ctx.body.revision, publishing, recoveryId, contestEntry);
}
async function library(ctx) {
  const offset = Number(ctx.query.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw new HttpError(400, "Некорректная страница.");
  const filters = { contest: ctx.query.get("contest") === "true", approved: ctx.query.get("approved") === "true" };
  return store.library(ctx.client, (ctx.query.get("q") || "").slice(0, 200), offset, 32, libraryOwner(ctx), canDeletePublication(ctx), filters);
}

function canDeletePublication(ctx) {
  return libraryOwner(ctx) != null && !!ctx.user?.isSuperAdmin;
}

function libraryOwner(ctx) {
  return ctx.user && ctx.req.headers["x-studio-account"] === String(ctx.user.id) ? ctx.user.id : null;
}

async function rename(ctx) {
  checkWrite(ctx);
  if (!PROJECT_ID.test(ctx.params.id)) throw new HttpError(404, "Команда не найдена.");
  if (!Number.isSafeInteger(ctx.body?.revision) || ctx.body.revision < 0) throw new HttpError(400, "Некорректная версия черновика.");
  const name = typeof ctx.body.name === "string" ? ctx.body.name.trim() : "";
  if (!name || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) throw new HttpError(400, "Введите название команды от 1 до 200 символов в одну строку.");
  return store.rename(ctx.client, ctx.user.id, ctx.params.id, name, ctx.body.revision);
}

async function remove(ctx) {
  checkWrite(ctx);
  if (!PROJECT_ID.test(ctx.params.id)) throw new HttpError(404, "Команда не найдена.");
  if (!Number.isSafeInteger(ctx.body?.revision) || ctx.body.revision < 0) throw new HttpError(400, "Некорректная версия черновика.");
  return store.remove(ctx.client, ctx.user.id, ctx.params.id, ctx.body.revision);
}
function checkSavedDraft(ctx) {
  checkWrite(ctx);
  if (!PROJECT_ID.test(ctx.params.id)) throw new HttpError(404, "Команда не найдена.");
  if (!Number.isSafeInteger(ctx.body.revision) || ctx.body.revision < 1) throw new HttpError(400, "Некорректная версия черновика.");
}
async function manage(ctx) {
  checkSavedDraft(ctx);
  const { action, contestEntry } = ctx.body;
  if (!["publish", "withdraw", "restore", "contest", "playtest", "revoke"].includes(action) ||
      (["publish", "contest"].includes(action) ? typeof contestEntry !== "boolean" : contestEntry !== undefined)) {
    throw new HttpError(400, "Проверьте параметры публикации.");
  }
  return store.manage(ctx.client, ctx.user.id, ctx.params.id, ctx.body);
}
async function duplicate(ctx) {
  checkSavedDraft(ctx);
  return store.duplicate(ctx.client, ctx.user.id, ctx.params.id, ctx.body.revision);
}
async function previousPublication(ctx) {
  checkAccount(ctx);
  if (!PROJECT_ID.test(ctx.params.id)) throw new HttpError(404, "Команда не найдена.");
  return store.previousPublication(ctx.client, ctx.user.id, ctx.params.id);
}
async function playtest(ctx) {
  // Keep the link key out of request paths and access logs.
  const key = ctx.req.headers["x-studio-playtest"];
  if (!PUBLICATION_ID.test(key)) throw new HttpError(404, "Ссылка недоступна.");
  return store.playtest(ctx.client, key);
}
async function publication(ctx) {
  if (!PUBLICATION_ID.test(ctx.params.id)) throw new HttpError(404, "Команда не найдена.");
  const result = await store.publication(ctx.client, ctx.params.id, libraryOwner(ctx), canDeletePublication(ctx));
  if (!result) throw new HttpError(404, "Команда не найдена.");
  return result;
}

async function removePublication(ctx) {
  checkWrite(ctx);
  if (!ctx.user.isSuperAdmin) throw new HttpError(403, "Удалять чужие команды может только superadmin.");
  if (!PUBLICATION_ID.test(ctx.params.id)) throw new HttpError(404, "Команда не найдена.");
  if (!Number.isSafeInteger(ctx.body?.revision) || ctx.body.revision < 1) throw new HttpError(400, "Некорректная версия команды.");
  return store.removePublication(ctx.client, ctx.user, ctx.params.id, ctx.body.revision);
}

async function setApproval(ctx) {
  checkWrite(ctx);
  if (!ctx.user.isSuperAdmin) throw new HttpError(403, "Выдавать Seal Of Approval может только superadmin.");
  if (!PUBLICATION_ID.test(ctx.params.id)) throw new HttpError(404, "Команда не найдена.");
  const input = ctx.body || {};
  if (typeof input.approved !== 'boolean' || !Number.isSafeInteger(input.revision) || input.revision < 0 ||
      !Number.isSafeInteger(input.publicationRevision) || input.publicationRevision < 1) throw new HttpError(400, "Некорректные параметры печати.");
  return store.setApproval(ctx.client, ctx.user, ctx.params.id, input);
}

module.exports = { session, drafts, draft, save, remove, removePublication, rename, setApproval, publish: ctx => save(ctx, true),
  manage, duplicate, previousPublication, playtest, library, publication, MAX_BODY, checkWrite, checkAccount };
