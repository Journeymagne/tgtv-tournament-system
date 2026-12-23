const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const { createRouter } = require("../../src/http/router");
const admissionModule = require("../../src/resources/admission");
const { createAdmission } = admissionModule;

// Sessions known to the fake database: cookie value -> account.
const SESSIONS = { alpha: { id: 1, isAdmin: false }, bravo: { id: 2, isAdmin: false }, chief: { id: 3, isAdmin: true } };
const sid = (req) => /(?:^|;\s*)sid=([^;]*)/.exec(req.headers.cookie || "")?.[1];

function harness({ max = 2, ttlMs = 60_000 } = {}) {
  let now = 0;
  const lookups = [];
  const validatedSessions = admissionModule.createValidatedSessions({ ttlMs, clock: () => now });
  const deps = {
    withClient: (fn) => fn(null),
    withTransaction: (fn) => fn(null),
    loadUser: async (client, req) => { lookups.push(sid(req)); return SESSIONS[sid(req)] || null; },
    admission: createAdmission({ clock: () => now }),
    validatedSessions,
    requestLimit: { max, seconds: 60 }
  };
  const routes = [
    { method: "GET", path: "/api/me", auth: "user", handler: async ({ user }) => ({ id: user.id }) },
    { method: "GET", path: "/api/public", handler: async () => ({ ok: true }) },
    { method: "POST", path: "/api/write", auth: "user", handler: async ({ user }) => ({ id: user.id }) },
    { method: "POST", path: "/api/admin/write", auth: "admin", handler: async ({ user }) => ({ id: user.id }) }
  ];
  const router = createRouter(routes, deps);
  const server = http.createServer((req, res) => router(req, res));
  const ready = new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  async function call(path, { cookie, authorization, method = "GET" } = {}) {
    await ready;
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(authorization ? { authorization } : {}),
        ...(method === "POST" ? { "content-type": "application/json" } : {}) },
      body: method === "POST" ? "{}" : undefined
    });
    await res.text();
    return res.status;
  }
  return { call, lookups, validatedSessions, advance: (ms) => { now += ms; }, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("guests of one address share the request budget", async () => {
  const site = harness();
  try {
    assert.deepEqual([await site.call("/api/public"), await site.call("/api/public"), await site.call("/api/public")], [200, 200, 429]);
  } finally { await site.close(); }
});

test("a cookie the database does not know never leaves the address budget", async () => {
  const site = harness();
  try {
    assert.deepEqual([
      await site.call("/api/me", { cookie: "sid=forged-1" }),
      await site.call("/api/me", { cookie: "sid=forged-2" }),
      await site.call("/api/me", { cookie: "sid=forged-3" }),
      await site.call("/api/public", { cookie: "sid=forged-1" }),
      await site.call("/api/public", { authorization: "Bearer forged.token" })
    ], [401, 401, 429, 429, 429]);
    // The refused requests never reached the session lookup.
    assert.deepEqual(site.lookups, ["forged-1", "forged-2"]);
    for (const credential of ["sid:forged-1", "sid:forged-2", "sid:forged-3", "bearer:Bearer forged.token"]) {
      assert.equal(site.validatedSessions.lookup(credential), null);
    }
  } finally { await site.close(); }
});

test("signed-in players behind one address each get their own budget", async () => {
  const site = harness();
  try {
    const alpha = { cookie: "sid=alpha" }, bravo = { cookie: "sid=bravo" };
    // The first request of each session is validated at the cost of the address budget.
    assert.deepEqual([await site.call("/api/me", alpha), await site.call("/api/me", bravo)], [200, 200]);
    assert.equal(await site.call("/api/public"), 429);
    // From then on the address being exhausted by guests does not stop them,
    // on public routes included.
    assert.deepEqual([await site.call("/api/me", alpha), await site.call("/api/public", alpha)], [200, 200]);
    // One account spending its budget does not touch the other.
    assert.equal(await site.call("/api/me", alpha), 429);
    assert.equal(await site.call("/api/public", alpha), 429);
    assert.deepEqual([await site.call("/api/me", bravo), await site.call("/api/write", { ...bravo, method: "POST" })], [200, 200]);
    assert.equal(await site.call("/api/me", bravo), 429);
  } finally { await site.close(); }
});

test("a session falls back to the address budget when it was not validated lately or signed out", async () => {
  const site = harness({ max: 1, ttlMs: 1000 });
  try {
    const alpha = { cookie: "sid=alpha" };
    assert.equal(await site.call("/api/me", alpha), 200);
    assert.equal(site.validatedSessions.lookup("sid:alpha"), 1);
    site.advance(1001);
    assert.equal(site.validatedSessions.lookup("sid:alpha"), null);
    // Address budget is spent (window still open), the account one is not in use.
    assert.equal(await site.call("/api/public", alpha), 429);
    site.advance(60_000);
    assert.equal(await site.call("/api/me", alpha), 200);
    site.validatedSessions.forget("sid:alpha");
    assert.equal(await site.call("/api/public", alpha), 429);
  } finally { await site.close(); }
});

test("a cookie header that cannot be decoded is a guest, not an error", async () => {
  const site = harness();
  try {
    assert.equal(await site.call("/api/public", { cookie: "sid=%zz; theme=%E0%A4%A" }), 200);
  } finally { await site.close(); }
});

test("validated sessions expire, are bounded, and do not keep the token itself", () => {
  let now = 0;
  const sessions = admissionModule.createValidatedSessions({ ttlMs: 100, maxEntries: 2, clock: () => now });
  sessions.remember("sid:one", 1);
  sessions.remember("", 9); sessions.remember("sid:none", null);
  now = 50; sessions.remember("sid:two", 2);
  assert.deepEqual([sessions.lookup("sid:one"), sessions.lookup("sid:two"), sessions.lookup("sid:none"), sessions.lookup("")], [1, 2, null, null]);
  // A third session evicts the one validated longest ago.
  sessions.remember("sid:three", 3);
  assert.deepEqual([sessions.lookup("sid:one"), sessions.lookup("sid:two"), sessions.lookup("sid:three")], [null, 2, 3]);
  // Validation again restarts the clock for that session only.
  now = 120; sessions.remember("sid:three", 3); now = 160;
  assert.deepEqual([sessions.lookup("sid:two"), sessions.lookup("sid:three")], [null, 3]);
  assert.equal(JSON.stringify([...sessions.keys()]).includes("three"), false);
  sessions.forget("sid:three");
  assert.equal(sessions.lookup("sid:three"), null);
});

test("credentials are read from the session cookie and a Mini App bearer token only", () => {
  const read = (headers) => admissionModule.requestCredentials({ headers });
  assert.deepEqual(read({}), []);
  assert.deepEqual(read({ cookie: "theme=dark; sid=abc" }), ["sid:abc"]);
  assert.deepEqual(read({ authorization: "Bearer a.b", cookie: "sid=abc" }), ["bearer:Bearer a.b", "sid:abc"]);
  assert.deepEqual(read({ authorization: "Basic abc" }), []);
  assert.deepEqual(read({ authorization: "Bearer " + "x".repeat(2048) }), []);
  assert.deepEqual(read({ cookie: "sid=" + "x".repeat(600) }), []);
  assert.deepEqual(read({ cookie: "sid=%zz" }), []);
});

test("a write from a session this instance already validated loads the account once, inside the route", async () => {
  const site = harness({ max: 50 });
  try {
    // Never seen before: the session is checked before the body is read, then loaded by the route.
    assert.equal(await site.call("/api/write", { cookie: "sid=alpha", method: "POST" }), 200);
    assert.deepEqual(site.lookups.splice(0), ["alpha", "alpha"]);
    // Seen: the route's own load is the only one.
    assert.equal(await site.call("/api/write", { cookie: "sid=alpha", method: "POST" }), 200);
    assert.deepEqual(site.lookups.splice(0), ["alpha"]);
    // An unknown cookie is still refused before the route runs.
    assert.equal(await site.call("/api/write", { cookie: "sid=forged", method: "POST" }), 401);
    assert.deepEqual(site.lookups.splice(0), ["forged"]);
    // A route that needs a role still asks the database for it first: the memory holds only the account.
    assert.equal(await site.call("/api/me", { cookie: "sid=chief" }), 200);
    site.lookups.splice(0);
    assert.equal(await site.call("/api/admin/write", { cookie: "sid=chief", method: "POST" }), 200);
    assert.deepEqual(site.lookups.splice(0), ["chief", "chief"]);
    assert.equal(await site.call("/api/admin/write", { cookie: "sid=alpha", method: "POST" }), 403);
    assert.deepEqual(site.lookups.splice(0), ["alpha"]);
    // Once the memory lapses, the check before the body comes back.
    site.advance(61_000);
    assert.equal(await site.call("/api/write", { cookie: "sid=alpha", method: "POST" }), 200);
    assert.deepEqual(site.lookups.splice(0), ["alpha", "alpha"]);
  } finally { await site.close(); }
});
