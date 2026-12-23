const crypto = require("node:crypto");
const { HttpError, sessionToken } = require("../http/io");
const guards = require("../http/request-guards");

const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const csrfToken = req => hash("kt-telegram-csrf:" + sessionToken(req));
const equal = guards.tokensEqual;
function authorize(ctx) {
  guards.assertAccount(ctx.req, ctx.user, "x-telegram-account", 401, "Аккаунт изменился. Обновите страницу.");
  guards.assertCsrf(ctx.req, csrfToken(ctx.req), "Обновите страницу перед изменением настроек.");
  guards.assertSameOrigin(ctx.req);
  if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) throw new HttpError(400, "Invalid request body");
}
module.exports = { hash, csrfToken, equal, authorize };
