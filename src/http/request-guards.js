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

function tokensEqual(given, expected) {
  const a = Buffer.from(String(given || "")), b = Buffer.from(String(expected || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function assertCsrf(req, expected, message) {
  if (!tokensEqual(req.headers["x-csrf-token"], expected)) throw new HttpError(403, message);
}

module.exports = { sameOrigin, assertSameOrigin, assertAccount, assertCsrf, tokensEqual };
