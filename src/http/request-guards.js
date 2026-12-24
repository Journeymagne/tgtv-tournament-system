const crypto = require("node:crypto");
const { HttpError } = require("./io");
const { siteOrigin } = require("./sites");
const config = require("../config");

// Whether the Origin header names this site. A browser sends the origin of the
// page that made the request, so a page of another site cannot pass. This site
// is the configured origin that answers the request's host, else SITE_URL, and
// only with neither set the host the request reached. TLS usually ends at the
// proxy, so the scheme of that last case follows the cookie setting.
function sameOrigin(req, { secure = config.COOKIE_SECURE, sites = config.COMPANION_SITES, siteUrl = process.env.SITE_URL } = {}) {
  const expected = siteOrigin(req, sites) || siteUrl || `${secure || req.socket?.encrypted ? "https" : "http"}://${req.headers.host}`;
  return req.headers.origin === expected.replace(/\/+$/, "");
}

// Requests made outside a browser carry no Origin; the session, account and
// CSRF checks of the route still apply to them. `required` refuses those too.
function assertSameOrigin(req, message = "Invalid origin", { required = false, ...options } = {}) {
  if (!req.headers.origin ? required : !sameOrigin(req, options)) throw new HttpError(403, message);
}

// A page left open while another account signs in must not act for the new
// account: each client names, in its own header, the account it was loaded for.
function assertAccount(req, user, header, status, message) {
  if (req.headers[header] !== String(user.id)) throw new HttpError(status, message);
}

// Any other write of the site: the page says which account it shows. Clients
// that send no header, such as the Mini App and the bot, are served as before.
function assertPageAccount(req, user) {
  const expected = req.headers["x-kt-account"];
  if (!user || expected === undefined || expected === String(user.id)) return;
  const error = new HttpError(409, "Another account is signed in now. Reload the page to continue");
  error.accountChanged = true;
  throw error;
}

// The same promise for routes whose clients have no header of their own: the
// body may name the account the page was loaded for. Clients that predate the
// field leave it out and are served as before.
function expectsOtherAccount(body, user) {
  const expected = body?.expectedAccountId;
  return expected !== undefined && expected !== user.id && expected !== String(user.id);
}

function tokensEqual(given, expected) {
  const a = Buffer.from(String(given || "")), b = Buffer.from(String(expected || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function assertCsrf(req, expected, message) {
  if (!tokensEqual(req.headers["x-csrf-token"], expected)) throw new HttpError(403, message);
}

module.exports = { sameOrigin, assertSameOrigin, assertAccount, assertPageAccount, expectsOtherAccount, assertCsrf, tokensEqual };
