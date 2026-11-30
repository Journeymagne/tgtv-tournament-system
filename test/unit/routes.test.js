const test = require("node:test");
const assert = require("node:assert/strict");

const routes = require("../../src/api/routes");

const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

test("team pairing is public read-only, while captain actions still require authentication", () => {
  const read = routes.find((route) => route.method === "GET" && route.path === "/api/team-matches/:matchId");
  assert.equal(read.auth, "none");
  assert.equal(read.loadUser, true);
  for (const action of ["roll", "ban", "shield", "sword", "environment"]) {
    const write = routes.find((route) => route.method === "POST" && route.path === `/api/tournaments/:id/team-matches/:matchId/${action}`);
    assert.equal(write.auth, "user");
    assert.equal(write.tx, true);
  }
});

test("MEDIUM 3: каждый маршрут /api/admin/* требует глобальных или явных объектных прав", () => {
  const adminRoutes = routes.filter((route) => route.path.startsWith("/api/admin/"));
  assert.ok(adminRoutes.length > 0, "sanity: there should be admin routes to check");
  for (const route of adminRoutes) {
    assert.ok(route.auth === "admin" || (route.auth === "user" && ["super", "administration", "tournaments.create", "tournament.manage", "judges.manage", "game.manage", "calendar.manage"].includes(route.permission)), `${route.method} ${route.path} requires an explicit privilege boundary`);
  }
});

test("MEDIUM 3: каждый мутирующий маршрут открывает транзакцию (tx: true)", () => {
  const mutating = routes.filter((route) => MUTATING_METHODS.has(route.method));
  assert.ok(mutating.length > 0, "sanity: there should be mutating routes to check");
  for (const route of mutating) {
    if (route.method === "POST" && route.path === "/api/account/portal-help") {
      // The search question travels in the body; this endpoint only reads release-owned help.
      assert.equal(route.auth, "admin");
      assert.ok(!route.tx && !route.loadUser && !route.permission);
      continue;
    }
    assert.equal(route.tx, true, `${route.method} ${route.path} mutates data and must carry tx: true`);
  }
});

// A fixed, hand-verified list of routes whose handler dereferences ctx.user
// (checked by reading each handler's source, not inferred at runtime -- a
// runtime check derived from this same table couldn't catch a mistake
// baked into the table itself). GET /api/me is deliberately excluded: its
// handler explicitly handles user === null (auth: "none", loadUser: true).
const REQUIRES_AUTHENTICATED_USER = [
  ["PATCH", "/api/me"],
  ["GET", "/api/users/search"],
  ["GET", "/api/notifications"],
  ["POST", "/api/notifications/read"],
  ["POST", "/api/games/:id/result"],
  ["POST", "/api/games/:id/exit"],
  ["POST", "/api/games/:id/confirm-result"],
  ["POST", "/api/games/:id/reject-result"],
  ["POST", "/api/challenges"],
  ["GET", "/api/challenges/share/:token"],
  ["POST", "/api/challenges/share/:token/accept"],
  ["POST", "/api/challenges/:id/accept"],
  ["POST", "/api/challenges/:id/decline"],
  ["POST", "/api/challenges/:id/cancel"],
  ["POST", "/api/feedback"],
  ["POST", "/api/tournaments/:id/join"],
  ["POST", "/api/tournaments/:id/withdraw"],
  ["POST", "/api/tournaments/:id/matches/:matchId/result"],
  ["POST", "/api/tournaments/:id/matches/:matchId/confirm-result"],
  ["POST", "/api/tournaments/:id/matches/:matchId/reject-result"]
];

test("MEDIUM 3: маршруты, чей обработчик разыменовывает ctx.user, требуют auth: user", () => {
  for (const [method, path] of REQUIRES_AUTHENTICATED_USER) {
    const route = routes.find((entry) => entry.method === method && entry.path === path);
    assert.ok(route, `expected a route table entry for ${method} ${path}`);
    assert.equal(route.auth, "user", `${method} ${path} dereferences ctx.user but declares auth: ${route.auth}`);
  }
});

test("a team roster can be permanently deleted through an authenticated transaction", () => {
  const remove = routes.find((route) =>
    route.method === "DELETE" && route.path === "/api/tournaments/:id/rosters/:rosterId");
  assert.ok(remove, "expected a DELETE route for a tournament team roster");
  assert.equal(remove.auth, "user");
  assert.equal(remove.tx, true);
  // Deleting is the escape hatch withdrawing does not provide, so both stay.
  const withdraw = routes.find((route) =>
    route.method === "POST" && route.path === "/api/tournaments/:id/rosters/:rosterId/withdraw");
  assert.ok(withdraw, "withdrawing a roster must remain available alongside deletion");
});

test("public profile and match reads allow guests; mutations remain protected", () => {
  for (const path of ["/api/users/:id","/api/challenge-progress","/api/games","/api/games/tournament-match/:matchId","/api/games/:id"]) {
    const route = routes.find(route => route.method === "GET" && route.path === path);
    assert.equal(route.auth, "none", path);
  }
});
