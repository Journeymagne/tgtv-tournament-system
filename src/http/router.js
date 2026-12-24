const { HttpError, readBody, clientKey, sendJson, sendBinary } = require("./io");
const { errorText, pageLocale } = require("./error-text");
const { logRequest, logError } = require("./logger");
const { createRateLimiter } = require("./rate-limit");
const { LOGIN_RATE_LIMIT, TRUST_PROXY, REQUEST_RATE, WRITE_RATE } = require("../config");

// Module-level singleton by default (one counter per process, see
// rate-limit.js). createRouter accepts an override through deps.authLimiter
// so callers that need an isolated instance - e.g. tests that drive many
// auth requests through the real router - can inject one instead of reaching
// into this module's internals. Every production call site (server.js)
// passes nothing extra and keeps getting this shared instance.
const defaultAuthLimiter = createRateLimiter(LOGIN_RATE_LIMIT);

function normalizeApiPath(pathname) {
  let normalized = pathname || "/";
  if (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

function segmentsOf(path) {
  return path.split("/").filter(Boolean);
}

function matchSegments(routeSegments, pathSegments) {
  if (routeSegments.length !== pathSegments.length) return null;
  const params = {};
  for (let index = 0; index < routeSegments.length; index += 1) {
    const routeSegment = routeSegments[index];
    const pathSegment = pathSegments[index];
    if (routeSegment.startsWith(":")) {
      // A malformed percent-encoding (e.g. "%zz") is bad client input, not
      // a server fault: treat it as no-match so the request falls through
      // to the normal 404 instead of throwing inside the router's try block.
      let decoded;
      try {
        decoded = decodeURIComponent(pathSegment);
      } catch {
        return null;
      }
      params[routeSegment.slice(1)] = decoded;
      continue;
    }
    if (routeSegment !== pathSegment) return null;
  }
  return params;
}

function dynamicCount(path) {
  return segmentsOf(path).filter((segment) => segment.startsWith(":")).length;
}

// Orders routes so the more specific one wins a match. Fewer dynamic
// segments wins first; if that ties, break it by positional specificity
// (leftmost differing segment) rather than declaration order, so route
// table order never silently decides which endpoint handles a request.
function compareSpecificity(a, b) {
  const countDiff = dynamicCount(a.path) - dynamicCount(b.path);
  if (countDiff !== 0) return countDiff;

  const segsA = segmentsOf(a.path);
  const segsB = segmentsOf(b.path);
  const len = Math.min(segsA.length, segsB.length);
  for (let index = 0; index < len; index += 1) {
    const aDynamic = segsA[index].startsWith(":");
    const bDynamic = segsB[index].startsWith(":");
    if (aDynamic !== bDynamic) return aDynamic ? 1 : -1;
  }
  return 0;
}

// Sorting a few hundred routes on every request is wasted work: a route table
// is built once at startup. The ordered candidates are kept per table and
// method, and rebuilt if the table grows or shrinks afterwards.
const candidateCache = new WeakMap();

function candidatesFor(routes, method) {
  let cached = candidateCache.get(routes);
  if (!cached || cached.size !== routes.length) {
    cached = { size: routes.length, byMethod: new Map() };
    candidateCache.set(routes, cached);
  }
  let candidates = cached.byMethod.get(method);
  if (!candidates) {
    candidates = routes
      .filter((route) => route.method === method)
      .sort(compareSpecificity)
      .map((route) => ({ route, segments: segmentsOf(route.path) }));
    cached.byMethod.set(method, candidates);
  }
  return candidates;
}

function matchRoute(routes, method, pathname) {
  const pathSegments = segmentsOf(pathname);
  for (const { route, segments } of candidatesFor(routes, method)) {
    const params = matchSegments(segments, pathSegments);
    if (params) return { route, params };
  }
  return null;
}

const METHODS_WITH_BODY = new Set(["POST", "PATCH", "PUT", "DELETE"]);

// A session renewal rides along on whatever the route already returns, but the
// handler's own Set-Cookie always wins: sign-in, sign-up and sign-out set that
// header deliberately, and a renewal must never overwrite a fresh or cleared
// session cookie.
function withRenewedSession(headers, cookie) {
  if (!cookie || headers["Set-Cookie"]) return headers;
  return { ...headers, "Set-Cookie": cookie };
}

function createRouter(routes, deps) {
  const {
    withClient,
    withTransaction,
    loadUser,
    enforceResources = require('../resources/enforce').before,
    authLimiter = defaultAuthLimiter,
    trustProxy = TRUST_PROXY,
    admission = require('../resources/admission').admission,
    validatedSessions = require('../resources/admission').validatedSessions,
    requestLimit = REQUEST_RATE,
    writeLimit = WRITE_RATE
  } = deps;
  const { requestCredentials } = require('../resources/admission');

  // loadUser returns a user only for a session the database holds, so this is
  // the one place a session cookie earns its account's request budget.
  async function identify(client, req) {
    const user = await loadUser(client, req);
    if (user) for (const credential of requestCredentials(req)) {
      if (credential.startsWith('sid:')) validatedSessions.remember(credential, user.id);
    }
    return user;
  }

  async function runRoute(route, params, req, url) {
    const { MAX_REQUEST_BYTES } = require('../config');
    const hasBody = METHODS_WITH_BODY.has(route.method);
    // A signed-in player has their own budget, so a venue behind one address
    // does not share one; guests and unknown credentials spend the address's.
    let accountId = null;
    for (const credential of requestCredentials(req)) if ((accountId = validatedSessions.lookup(credential)) != null) break;
    admission.rate(accountId != null ? 'account:' + accountId : 'ip:' + clientKey(req, trustProxy), requestLimit.max, requestLimit.seconds);
    const maximum = route.maxBodyBytes || MAX_REQUEST_BYTES;
    const declared = req.headers['content-length'];
    // HTTP framing enforces Content-Length. Unknown/chunked uploads reserve the
    // full route allowance; small autosaves can run concurrently within the pool.
    const weight = declared !== undefined && /^\d+$/.test(declared) && Number(declared) <= maximum
      ? Number(declared) : maximum;
    const release = admission.enter(hasBody ? weight : 0);
    try {
      if (hasBody && route.auth && route.auth !== 'none') {
        // This check only keeps a stranger's body out and finds whose write
        // budget to spend; the route loads the account again inside its
        // transaction and decides there. A session this instance validated
        // minutes ago therefore needs no query and no pool connection here,
        // unless the route needs a role, which that memory does not hold.
        // The route signs in by the session cookie, so only that credential counts here.
        const session = requestCredentials(req).find(credential => credential.startsWith('sid:'));
        let writer = route.auth === 'admin' || route.permission === 'super' || !session ? null : validatedSessions.lookup(session);
        if (writer == null) {
          const identity = await withClient(client => identify(client, req));
          if (!identity) throw new HttpError(401, 'You need to sign in');
          if (route.auth === 'admin' && !identity.isAdmin || route.permission === 'super' && !identity.isSuperAdmin) throw new HttpError(403, 'Administrator rights required');
          writer = identity.id;
        }
        admission.rate('writes:' + writer, writeLimit.max, writeLimit.seconds);
      }
      return await executeRoute(route, params, req, url);
    } finally {
      if (req.readableEnded || req.complete || req.destroyed) release();
      else {
        // A rejected upload still occupies a slot while its remaining bytes drain.
        // Keep the socket long enough for the client to receive the JSON error.
        const timer = setTimeout(() => { req.destroy(); release(); }, 30000);
        timer.unref();
        const drained = () => { clearTimeout(timer); release(); };
        req.once('end', drained); req.once('close', drained);
      }
    }
  }

  async function executeRoute(route, params, req, url) {
    // Checked before any connection is acquired, and check() alone never
    // spends budget - only recordFailure does, in the catch below - so a
    // burst of successful sign-ins behind one shared address can't exhaust
    // the same budget a burst of guesses would (Blocker 1). trustProxy is
    // overridable via deps purely so tests can exercise both branches of
    // clientKey (see src/http/io.js) without touching process.env.
    const limiterKey = route.rateLimit === "auth" ? clientKey(req, trustProxy) : null;
    if (limiterKey) authLimiter.check(limiterKey);

    // Read before any pool connection is acquired (Blocker 2): the old order
    // held a transaction - and its pool client - open for as long as the
    // request body took to arrive (e.g. a ~1MB avatar PATCH over poor
    // Wi-Fi), and a handful of concurrent uploads exhausted the pool and
    // stalled every other request, including plain GETs. readBody needs no
    // client, so it now runs first. Side effect: an unauthenticated caller
    // who also sends malformed JSON now sees 400 before 401 (was: reverse).
    const body = METHODS_WITH_BODY.has(route.method) ? await readBody(req, route.maxBodyBytes, route.rawBody) : {};
    // Handlers read fields off the body. A JSON null, array or scalar would reach
    // them as a TypeError and a 500 in every service that has no shape check of its own.
    if (!route.rawBody && (body === null || typeof body !== "object" || Array.isArray(body))) {
      throw new HttpError(400, "Invalid request body");
    }

    // Persist linking budgets independently of the transaction that may reject a
    // password/proof. Cookie-based bootstrap retains its existing request rules.
    if (route.miniappLinkLimit && (route.miniappLinkLimit !== 'challenge' || body?.initData !== undefined)) {
      try {
        await withClient(async client => {
          if (route.miniappLinkPreflight) await route.miniappLinkPreflight(client, req, body);
          else await require('../domain/miniapp-link-security').checkRequest(client, req, body, route.miniappLinkLimit);
        });
      } catch (error) {
        if (limiterKey) authLimiter.recordFailure(limiterKey);
        throw error;
      }
    }

    if (route.emailLimit && (route.emailLimit !== "when-enabled" || require("../email/config").configuration().enabled)) {
      if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers["content-type"] || ""))) throw new HttpError(415, "Use application/json");
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid request body");
      await withClient(client => require("../email/security").checkRequest(client, req));
    }
    const runner = route.tx ? withTransaction : withClient;
    const execute = () =>
      runner(async (client) => {
        if (route.repeatableRead) await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
        if (route.ratingMutation) await require("../db/rating-write-lock").acquireRatingWriteLock(client);
        const auth = route.auth || "none";
        let user = null;

        if (auth !== "none") {
          user = await identify(client, req);
          if (!user) throw new HttpError(401, "You need to sign in");
          if (auth === "admin" && !user.isAdmin) {
            throw new HttpError(403, "Administrator rights required");
          }
        } else if (route.loadUser) {
          user = await identify(client, req);
        }

        if (!["GET", "HEAD"].includes(route.method)) require("./request-guards").assertPageAccount(req, user);

        if (route.permission) user = await require("../api/authorization").authorize({ client, user, params, route, body });
        const context = { params, query: url.searchParams, body, user, client, req };
        await enforceResources(route, context);
        return route.handler(context);
      });

    if (!limiterKey) {
      try { return await execute(); }
      catch (error) {
        // Two snapshot reads can simultaneously renew the same expiring session. Retry on a fresh snapshot.
        if (route.repeatableRead && error.code === '40001') return execute();
        throw error;
      }
    }
    try {
      return await execute();
    } catch (err) {
      // The route's outcome IS the report: throwing spends budget (a wrong
      // password, a taken name, ...), returning normally doesn't. The router
      // never inspects *why* it threw, so this generalizes to any future
      // rateLimit: "auth" route without teaching the router about auth.
      authLimiter.recordFailure(limiterKey);
      throw err;
    }
  }

  return async function router(req, res) {
    const startedAt = Date.now();
    let url;
    try { url = new URL(req.url, "http://localhost"); } catch { sendJson(res, 400, { error: "Invalid URL" }); return; }
    const pathname = normalizeApiPath(url.pathname);
    const method = req.method || "GET";
    let status = 500;

    try {
      const match = matchRoute(routes, method, pathname);
      if (!match) {
        status = 404;
        sendJson(res, 404, { error: "Route not found" });
        return;
      }

      const result = await runRoute(match.route, match.params, req, url);
      if (match.route.minResponseMs) {
        const remaining = match.route.minResponseMs - (Date.now() - startedAt);
        if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
      }
      // Only read once the route has completed: a handler that threw took its
      // transaction - and any session extension inside it - down with it.
      const renewal = req.renewedSessionCookie;

      if (result === undefined) {
        status = 204;
        sendJson(res, 204, {}, withRenewedSession({}, renewal));
        return;
      }
      // Binary escape hatch: routes that serve a stored file (avatars,
      // tournament rules PDFs) return bytes instead of a JSON body.
      if (result && typeof result === "object" && "buffer" in result) {
        status = result.status || 200;
        sendBinary(res, status, result.buffer, result.contentType,
          withRenewedSession(result.headers || {}, renewal));
        return;
      }
      if (result && typeof result === "object" && "body" in result) {
        status = result.status || 200;
        sendJson(res, status, result.body, withRenewedSession(result.headers || {}, renewal));
        return;
      }
      status = 200;
      sendJson(res, 200, result, withRenewedSession({}, renewal));
    } catch (err) {
      if (['57014','55P03','40P01'].includes(err.code)) {
        err = new HttpError(503, 'Операция заняла слишком много времени. Повторите попытку.');
        err.headers = { 'Retry-After': '5' };
      }
      if (!req.readableEnded && METHODS_WITH_BODY.has(method)) req.resume();
      if (err instanceof HttpError) {
        status = err.status;
        sendJson(res, err.status, { error: errorText(err.message, pageLocale(req.headers, pathname)), ...(err.quota ? { quota: err.quota } : {}),
          ...(err.accountChanged ? { accountChanged: true } : {}),
          ...(err.pairingWarningReview ? { pairingWarningReview: err.pairingWarningReview } : {})
        }, { ...(matchLinkingPath(pathname) ? { 'Cache-Control': 'private, no-store' } : {}), ...err.headers });
      } else {
        status = 500;
        logError(`unhandled error on ${method} ${pathname}`, err);
        sendJson(res, 500, { error: errorText("Server error", pageLocale(req.headers, pathname)) }, matchLinkingPath(pathname) ? { 'Cache-Control': 'private, no-store' } : {});
      }
    } finally {
      logRequest({ method, path: pathname, status, durationMs: Date.now() - startedAt });
    }
  };
}

module.exports = { matchRoute, normalizeApiPath, createRouter };

function matchLinkingPath(pathname) {
  return pathname === '/api/auth/telegram-link' || pathname === '/api/miniapp/session' || pathname.startsWith('/api/miniapp/link/');
}
