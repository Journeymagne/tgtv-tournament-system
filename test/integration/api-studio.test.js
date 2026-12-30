const test = require("node:test");
const assert = require("node:assert/strict");
const { rateKey } = require('../../src/resources/quotas');
const http = require("node:http");
const { Pool } = require("pg");
const { TEST_DATABASE_URL } = require("../helpers/db");
const { migrate } = require("../../src/db/migrate");
const { createRouter } = require("../../src/http/router");
const { sendStatic } = require("../../src/http/static");
const { loadUserFromRequest } = require("../../src/api/auth");
const routes = require("../../src/api/routes");
const model = require("../../public/studio/model");
const { randomUUID } = require("node:crypto");

let pool, server, origin;
test.before(async () => {
  pool = new Pool(require("../helpers/schema").poolOptions);
  await migrate(pool);
  const withClient = async fn => { const client = await pool.connect(); try { return await fn(client); } finally { client.release(); } };
  const withTransaction = fn => withClient(async client => {
    await client.query("BEGIN");
    try { const result = await fn(client); await client.query("COMMIT"); return result; }
    catch (error) { await client.query("ROLLBACK"); throw error; }
  });
  const router = createRouter(routes, { withClient, withTransaction, loadUser: loadUserFromRequest });
  server = http.createServer((req, res) => req.url.startsWith("/api/") ? router(req, res) : sendStatic(req, res));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
// Distinct users must not inherit a previous test's in-memory write budget.
test.beforeEach(async () => { await pool.query("TRUNCATE users CASCADE"); });
test.after(async () => { await new Promise(resolve => server.close(resolve)); await pool.end(); await require("../../src/db/pool").closePool(); });

async function request(path, account, options = {}) {
  if (path.startsWith("/api/notifications")) await require("../helpers/notifications").deliverNotifications();
  const response = await fetch(origin + path, { ...options, headers: {
    "Content-Type": "application/json", ...(account ? { Cookie: account.cookie, "X-Studio-Account": String(account.id), "X-CSRF-Token": account.csrf || "" } : {}),
    ...options.headers
  }, ...(options.body ? { body: JSON.stringify(options.body) } : {}) });
  return { status: response.status, headers: response.headers, body: await response.json() };
}
async function account(name, login = false) {
  const result = await request(login ? "/api/login" : "/api/register", null, { method: "POST", body: {
    name, password: "test-password-123", confirmPassword: "test-password-123", telegramContact: "@test", registerNickname: name
  } });
  assert.equal(result.status, login ? 200 : 201);
  const user = { id: result.body.user.id, cookie: result.headers.get("set-cookie").split(";")[0] };
  user.csrf = (await request("/api/studio/session", user)).body.csrfToken;
  return user;
}
const save = (user, project, revision = 0, publish = false, headers = {}) => request(
  "/api/studio/drafts/" + project.team.id + (publish ? "/publish" : ""), user,
  { method: publish ? "POST" : "PUT", body: { project, revision }, headers }
);

const reviewBody = (overrides = {}) => ({ body: "Thoughtful review", themeScore: 4, balanceScore: 3,
  loreScore: 5, clientRequestId: randomUUID(), ...overrides });

test('Killzone maps use Companion identity, private ownership and revision-safe publication', async () => {
  const owner = await account('Mapper'), other = await account('Visitor');
  const base = '/api/studio/killzone-maps';
  const document = { version: 1, title: 'My map', boardId: 'open', grid: true, texture: false, objects: [] };
  const creationId = randomUUID();
  const create = (actor, headers = {}) => request(base, actor, { method: 'POST', body: { document, creationId }, headers });
  assert.equal((await create(null)).status, 401);
  assert.equal((await create(owner, { 'X-CSRF-Token': 'bad' })).status, 403);
  assert.equal((await create(owner, { 'X-Studio-Account': String(other.id) })).status, 401);
  assert.equal((await create(owner, { Origin: 'https://other.invalid' })).status, 403);
  const duplicates = await Promise.all([create(owner), create(owner)]);
  assert.deepEqual(duplicates.map(result => result.status).sort(), [200, 201]);
  const { map } = duplicates[0].body;
  assert.equal(duplicates[1].body.map.id, map.id);
  assert.deepEqual(map.author, { id: owner.id, name: 'Mapper' });
  assert.equal(map.owned, true);
  assert.equal(map.published, false);
  assert.equal(map.revision, 1);
  const url = base + '/' + map.id;
  const change = (actor, method, body) => request(url, actor, { method, body });
  assert.equal((await request(base + '?scope=mine')).status, 401);
  assert.deepEqual((await request(base + '?scope=mine', owner)).body.maps.map(item => item.id), [map.id]);
  assert.deepEqual((await request(base + '?scope=mine', other)).body.maps, []);
  assert.deepEqual((await request(base)).body.maps, []);
  for (const actor of [null, other]) assert.equal((await request(url, actor)).status, 404);
  assert.equal((await change(other, 'PUT', { document, revision: 1 })).status, 404);
  assert.equal((await change(other, 'PATCH', { published: true, revision: 1 })).status, 404);
  assert.equal((await change(other, 'DELETE', { revision: 1 })).status, 404);
  const published = await change(owner, 'PATCH', { published: true, revision: 1 });
  assert.equal(published.body.map.revision, 2);
  assert.equal((await request(base)).body.maps[0].title, document.title);
  assert.equal((await request(url, other)).body.map.owned, false);
  assert.deepEqual((await request(url)).body.map.document, document);
  const updates = await Promise.all(['First revision', 'Second revision'].map(title =>
    change(owner, 'PUT', { document: { ...document, title }, revision: 2 })));
  assert.deepEqual(updates.map(result => result.status).sort(), [200, 409]);
  const updated = updates.find(result => result.status === 200).body.map;
  assert.equal((await change(owner, 'PATCH', { published: false, revision: 2 })).status, 409);
  assert.deepEqual((await request(url)).body.map.document, updated.document);
  assert.equal((await create(owner)).body.map.title, updated.title);
  assert.equal((await change(owner, 'PATCH', { published: false, revision: 3 })).body.map.revision, 4);
  assert.equal((await request(url)).status, 404);
  assert.equal((await change(owner, 'DELETE', { revision: 3 })).status, 409);
  assert.deepEqual((await change(owner, 'DELETE', { revision: 4 })).body, { id: map.id, deleted: true });
  assert.equal((await request(url, owner)).status, 404);
  assert.equal((await create(owner)).status, 410);
  assert.equal((await create(other)).status, 201);
});

test('Studio project quotas count private Killzone maps and release the slot on deletion', async () => {
  const owner = await account('Mapper'), base = '/api/studio/killzone-maps';
  await pool.query('INSERT INTO accounts.resource_quotas(user_id,limits,reason) VALUES ($1,$2,$3)',
    [owner.id, { studioProjects: 1 }, 'Test shared project limit']);
  const document = { version: 1, title: 'Map', boardId: 'volkus', grid: true, texture: false, objects: [] };
  const { map } = (await request(base, owner, { method: 'POST', body: { document } })).body;
  const project = model.newProject('project', 'Team');
  assert.equal((await save(owner, project)).body.quota.key, 'studioProjects');
  const accountUsage = await pool.query('SELECT accounts.resource_usage($1) AS usage', [owner.id]);
  assert.equal(accountUsage.rows[0].usage.studioProjects, 1);
  assert.ok(accountUsage.rows[0].usage.studioStorageBytes > 0);
  await request(base + '/' + map.id, owner, { method: 'DELETE', body: { revision: 1 } });
  assert.equal((await save(owner, project)).status, 200);
  assert.equal((await request(base, owner, { method: 'POST', body: { document } })).body.quota.key, 'studioProjects');
});
async function ageReviewWrites(user) {
  await pool.query("UPDATE resource_budgets SET expires_at=NOW() WHERE key=$1", [rateKey("studioReviewPause", user.id)]);
}

test("superadmin publication deletion verifies identity and revision, cleans dependencies and records the actor", async () => {
  const owner = await account("Author"), superadmin = await account("Superadmin"), admin = await account("Administrator");
  await require("../helpers/access").grantOwner(pool, superadmin);
  await pool.query("UPDATE users SET is_admin=TRUE WHERE id=$1", [admin.id]);
  const project = model.newProject("moderated-publication", "Published team");
  const publication = (await save(owner, project, 0, true)).body.publicationId;
  const itemPath = `/api/studio/library/${publication}`, deletePath = `/api/studio/admin/library/${publication}`;
  const controls = (await request("/api/studio/library", superadmin)).body.teams[0];
  assert.equal(controls.canDeletePublication, true);
  assert.equal(controls.revision, 1);
  for (const actor of [null, owner, admin, { ...superadmin, id: owner.id }]) {
    assert.notEqual((await request("/api/studio/library", actor)).body.teams[0].canDeletePublication, true);
    assert.notEqual((await request(itemPath, actor)).body.canDeletePublication, true);
  }
  for (const [actor, status] of [[null, 401], [owner, 403], [admin, 403], [{ ...superadmin, id: owner.id }, 401], [{ ...superadmin, csrf: "bad" }, 403]]) {
    assert.equal((await request(deletePath, actor, { method: "DELETE", body: { revision: 1 } })).status, status);
  }
  const review = await request(itemPath + "/reviews", admin, { method: "POST", body: reviewBody() });
  assert.equal(review.status, 200);
  assert.equal((await request(itemPath + "/comments", owner, { method: "POST", body: { body: "Keep until deletion", clientRequestId: randomUUID() } })).status, 200);
  assert.equal((await request(deletePath, superadmin, { method: "DELETE", body: { revision: 2 } })).status, 409);
  assert.equal((await request(itemPath)).status, 200);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM administrative_audit_events WHERE event_type='studio.project.delete'")).rows[0].count, 0);
  assert.equal((await request(deletePath, superadmin, { method: "DELETE", body: { revision: 1 } })).status, 200);
  assert.equal((await request(itemPath)).status, 404);
  assert.equal((await request("/api/studio/drafts/" + project.team.id, owner)).status, 404);
  assert.equal((await request("/api/studio/library")).body.total, 0);
  for (const table of ["studio_reviews", "studio_comments", "studio_review_ratings"]) {
    assert.equal((await pool.query(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count, 0);
  }
  const { rows: [audit] } = await pool.query("SELECT * FROM administrative_audit_events WHERE event_type='studio.project.delete'");
  assert.equal(audit.actor_user_id, superadmin.id);
  assert.equal(audit.before.publicationId, publication);
  assert.equal(audit.before.ownerId, owner.id);
  assert.equal(audit.after.deleted, true);
  assert.equal((await request(deletePath, superadmin, { method: "DELETE", body: { revision: 1 } })).status, 404);
});

test("superadmins delete visible and hidden reviews without permission to edit other authors", async () => {
  const owner = await account("Author"), superadmin = await account("Superadmin"), admin = await account("Administrator");
  const reviewer = await account("Reviewer"), otherReviewer = await account("OtherReviewer");
  await require("../helpers/access").grantOwner(pool, superadmin);
  await pool.query("UPDATE users SET is_admin=TRUE WHERE id=$1", [admin.id]);
  const publication = (await save(owner, model.newProject("superadmin-reviews", "Reviews"), 0, true)).body.publicationId;
  const base = `/api/studio/library/${publication}/reviews`;
  const created = (await request(base, reviewer, { method: "POST", body: reviewBody() })).body;
  const itemPath = base + "/" + created.id;
  assert.equal((await request(itemPath, superadmin)).body.canDelete, true);
  assert.equal((await request(itemPath, superadmin)).body.canEdit, false);
  assert.equal((await request(itemPath, admin)).body.canDelete, false);
  assert.equal((await request(itemPath, admin, { method: "DELETE", body: { revision: 1 } })).status, 403);
  assert.equal((await request(itemPath, superadmin, { method: "PATCH", body: reviewBody({ revision: 1 }) })).status, 403);
  assert.equal((await request(itemPath, superadmin, { method: "DELETE", body: { revision: 2 } })).status, 409);
  const removed = await request(itemPath, superadmin, { method: "DELETE", body: { revision: 1 } });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.ratingSummary.overall.count, 0);
  assert.equal((await request("/api/studio/library")).body.teams[0].ratingSummary.count, 0);
  const hidden = (await request(base, otherReviewer, { method: "POST", body: reviewBody() })).body;
  const adminBase = `/api/studio/admin/library/${publication}/reviews`;
  assert.equal((await request(adminBase + "/" + hidden.id + "/moderation", admin, { method: "POST", body: { revision: 1, hidden: true, reason: "Moderation" } })).status, 200);
  const hiddenView = (await request(adminBase, superadmin)).body.items.find(item => item.id === hidden.id);
  assert.equal(hiddenView.hidden, true);
  assert.equal(hiddenView.canDelete, true);
  await ageReviewWrites(superadmin);
  assert.equal((await request(base + "/" + hidden.id, superadmin, { method: "DELETE", body: { revision: 2 } })).status, 200);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM studio_review_audit WHERE actor_id=$1 AND action='delete'", [superadmin.id])).rows[0].count, 2);
});

test("superadmin comment deletion preserves other authors' replies and the revision audit", async () => {
  const owner = await account("Author"), writer = await account("Writer"), superadmin = await account("Superadmin"), admin = await account("Administrator");
  await require("../helpers/access").grantOwner(pool, superadmin);
  await pool.query("UPDATE users SET is_admin=TRUE WHERE id=$1", [admin.id]);
  const publication = (await save(owner, model.newProject("superadmin-comments", "Discussion"), 0, true)).body.publicationId;
  const base = `/api/studio/library/${publication}/comments`;
  const root = (await request(base, writer, { method: "POST", body: { body: "Root comment", clientRequestId: randomUUID() } })).body;
  const reply = (await request(base, owner, { method: "POST", body: { body: "Preserve this reply", replyToCommentId: root.id, clientRequestId: randomUUID() } })).body;
  const itemPath = base + "/" + root.id;
  assert.equal((await request(base, superadmin)).body.items[0].canDelete, true);
  assert.equal((await request(itemPath, admin, { method: "DELETE", body: { revision: 1 } })).status, 403);
  assert.equal((await request(itemPath, superadmin, { method: "PATCH", body: { body: "Not my comment", revision: 1 } })).status, 403);
  assert.equal((await request(itemPath, superadmin, { method: "DELETE", body: { revision: 2 } })).status, 409);
  const adminBase = `/api/studio/admin/library/${publication}/comments`;
  assert.equal((await request(adminBase + "/" + root.id + "/moderation", admin, { method: "POST", body: { revision: 1, hidden: true, reason: "Moderation" } })).status, 200);
  assert.equal((await request(adminBase, superadmin)).body.items[0].canDelete, true);
  assert.equal((await request(itemPath, superadmin, { method: "DELETE", body: { revision: 2 } })).status, 200);
  const thread = (await request(base)).body.items[0];
  assert.equal(thread.deleted, true);
  assert.equal(thread.body, null);
  assert.equal(thread.replies[0].id, reply.id);
  assert.equal(thread.replies[0].body, "Preserve this reply");
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM studio_comment_audit WHERE comment_id=$1 AND actor_id=$2 AND action='delete'", [root.id, superadmin.id])).rows[0].count, 1);
});

test("Studio reviews enforce identity, ownership and one vote, with idempotent notifications", async () => {
  const owner = await account("Owner"), reviewer = await account("Reviewer"), outsider = await account("Outsider");
  const publication = (await save(owner, model.newProject("review-team", "Review team"), 0, true)).body.publicationId;
  const path = `/api/studio/library/${publication}/reviews`, body = reviewBody();
  const empty = (await request(path)).body;
  assert.equal(empty.ratingSummary.count, 0);
  assert.equal(empty.ratingSummary.overallAverage, null);
  for (const [actor, options, status] of [
    [null, {}, 401], [owner, {}, 403], [{ ...reviewer, csrf: "bad" }, {}, 403],
    [{ ...reviewer, id: owner.id }, {}, 401], [reviewer, { headers: { Origin: "https://other.invalid" } }, 403]
  ]) assert.equal((await request(path, actor, { method: "POST", body, ...options })).status, status);
  assert.equal((await request(path, reviewer, { method: "POST", body: { ...body, themeScore: 6 } })).status, 400);
  const created = await request(path, reviewer, { method: "POST", body });
  assert.equal(created.status, 200);
  assert.equal(created.body.ratingSummary.overallAverage, 4);
  const retried = await request(path, reviewer, { method: "POST", body });
  assert.equal(retried.body.id, created.body.id);
  assert.equal((await request(path, reviewer, { method: "POST", body: reviewBody() })).status, 409);
  const list = (await request(path)).body;
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].body, body.body);
  assert.equal((await request(path + '/' + created.body.id, outsider, { method: "PATCH", body: { ...body, revision: 1 } })).status, 403);
  const notifications = (await request('/api/notifications', owner)).body;
  assert.equal(notifications.items.filter(item => item.id === `studio_review:${created.body.id}`).length, 1);
  const note = notifications.items.find(item => item.id === `studio_review:${created.body.id}`);
  assert.equal(note.authorId, reviewer.id);
  assert.equal(note.publicationId, publication);
  assert.equal((await request('/api/notifications/read', owner, { method: "POST", body: { id: `studio_review:${created.body.id}` } })).status, 200);
});

test("review edits replace ratings, track republished versions and respect rate limits", async () => {
  const owner = await account("Owner"), reviewer = await account("Reviewer");
  const project = model.newProject("versioned-reviews", "Versioned team");
  const publication = (await save(owner, project, 0, true)).body.publicationId;
  const path = `/api/studio/library/${publication}/reviews`, body = reviewBody();
  const created = (await request(path, reviewer, { method: "POST", body })).body;
  const itemPath = path + '/' + created.id;
  const edited = { ...body, revision: 1, themeScore: 5, balanceScore: 5, loreScore: 5, reevaluate: true };
  const limited = await request(itemPath, reviewer, { method: "PATCH", body: edited });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  project.team.version = "2.0";
  assert.equal((await save(owner, project, 1, true)).status, 200);
  assert.equal((await request(itemPath)).body.previousVersion, true);
  const newVersion = (await request(path)).body.ratingSummary;
  assert.equal(newVersion.currentVersion.count, 0);
  assert.equal(newVersion.currentVersion.overallAverage, null);
  assert.equal(newVersion.overall.overallAverage, 4);
  await ageReviewWrites(reviewer);
  const updated = await request(itemPath, reviewer, { method: "PATCH", body: edited });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.ratingSummary.count, 1);
  assert.equal(updated.body.ratingSummary.currentVersion.overallAverage, 5);
  assert.equal(updated.body.ratingSummary.overall.overallAverage, 4.5);
  assert.equal(updated.body.ratingSummary.overall.count, 2);
  const detail = (await request(itemPath)).body;
  assert.equal(detail.versionLabel, '2.0');
  assert.equal(detail.previousVersion, false);
  assert.equal(detail.versionRatings.length, 2);
  assert.equal((await request(itemPath, reviewer, { method: "PATCH", body: edited })).status, 409);
  await ageReviewWrites(reviewer);
  assert.equal((await request(itemPath, reviewer, { method: "DELETE", body: { revision: 2 } })).status, 200);
  assert.equal((await request(path)).body.ratingSummary.overallAverage, null);
  assert.equal((await request('/api/studio/library')).body.teams[0].ratingSummary.count, 0);
});

test("review moderation hides votes, resolves reports and locks discussion without blocking deletion", async () => {
  const owner = await account("Owner"), reviewer = await account("Reviewer"), reporter = await account("Reporter");
  await pool.query('UPDATE users SET is_admin=TRUE WHERE id=$1', [owner.id]);
  const publication = (await save(owner, model.newProject("moderated-reviews", "Moderated team"), 0, true)).body.publicationId;
  const path = `/api/studio/library/${publication}/reviews`, body = reviewBody();
  const created = (await request(path, reviewer, { method: "POST", body })).body;
  const itemPath = path + '/' + created.id, adminPath = `/api/studio/admin/library/${publication}`;
  assert.equal((await request(adminPath + '/reviews', reporter)).status, 403);
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await request(itemPath + '/reports', reporter, { method: 'POST', body: { reason: 'spam', details: 'Please review' } })).status, 200);
  }
  assert.equal((await request('/api/studio/admin/review-reports', owner)).body.items.length, 1);
  const moderation = adminPath + '/reviews/' + created.id + '/moderation';
  assert.equal((await request(moderation, owner, { method: 'POST', body: { hidden: true, revision: 1, reason: 'Spam' } })).status, 200);
  assert.equal((await request(path)).body.ratingSummary.count, 0);
  assert.equal((await request(itemPath)).status, 404);
  assert.equal((await request(path, reviewer)).body.myReview.body, null);
  assert.equal((await request(itemPath, reviewer, { method: 'PATCH', body: { ...body, revision: 2 } })).status, 403);
  assert.equal((await request(path, reviewer, { method: 'POST', body: reviewBody() })).status, 409);
  assert.equal((await request('/api/studio/admin/review-reports', owner)).body.items.length, 0);
  assert.equal((await request(moderation, owner, { method: 'POST', body: { hidden: false, revision: 2, reason: 'Reviewed' } })).status, 200);
  assert.equal((await request(path)).body.ratingSummary.count, 1);
  assert.equal((await request(adminPath + '/discussion', owner, { method: 'PATCH', body: { locked: true, reason: 'Closed' } })).status, 200);
  assert.equal((await request(path, reporter, { method: 'POST', body: reviewBody() })).status, 403);
  await ageReviewWrites(reviewer);
  assert.equal((await request(itemPath, reviewer, { method: 'DELETE', body: { revision: 3 } })).status, 200);
});

test("Studio and the library are public; personal drafts and mutations require a session", async () => {
  for (const path of ["/", "/initiative", "/tracker", "/tournament", "/studio"]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /data-companion-nav/);
  }
  assert.deepEqual((await request("/api/session")).body, { user: null });
  for (const path of ["session", "drafts", "drafts/example"]) assert.equal((await request("/api/studio/" + path)).status, 401);
  assert.equal((await request("/api/studio/library")).status, 200);
  const project = model.newProject("guest-team", "Guest team");
  assert.equal((await save(null, project)).status, 401);
  assert.equal((await save(null, project, 0, true)).status, 401);
  const anonymousCookie = { cookie: "kt_studio_owner=" + "a".repeat(64), id: 1 };
  assert.equal((await request("/api/studio/drafts", anonymousCookie)).status, 401);
});

test("one login works in both sections and on another device without disclosing private account fields", async () => {
  const alpha = await account("Alpha");
  const identity = (await request("/api/session", alpha)).body.user;
  assert.deepEqual(Object.keys(identity).sort(), ["avatarUrl", "id", "isAdmin", "isFAQModerator", "isSuperAdmin", "name", "rating"]);
  assert.equal(identity.isFAQModerator, false);
  const tournamentUser = (await request("/api/me", alpha)).body.user;
  assert.equal(identity.id, tournamentUser.id);
  assert.equal(identity.rating, tournamentUser.ratings.combined);
  assert.equal(identity.avatarUrl, tournamentUser.avatarUrl || null);
  const project = model.newProject("shared-device", "My team");
  assert.equal((await save(alpha, project)).status, 200);
  const otherDevice = await account("Alpha", true);
  assert.notEqual(otherDevice.cookie, alpha.cookie);
  assert.equal((await request("/api/studio/drafts/shared-device", otherDevice)).body.project.team.name, "My team");
});

test("drafts are isolated by account, including identical project ids and stale tabs", async () => {
  const alpha = await account("Alpha"), bravo = await account("Bravo");
  const project = model.newProject("same-id", "Alpha secret");
  assert.equal((await save(alpha, project)).status, 200);
  assert.deepEqual((await request("/api/studio/drafts", bravo)).body.teams, []);
  assert.equal((await request("/api/studio/drafts/same-id", bravo)).status, 404);
  assert.equal((await save({ ...bravo, id: alpha.id }, project)).status, 401);
  assert.equal((await request("/api/studio/session", { ...bravo, id: alpha.id })).status, 401);
  project.team.name = "Bravo own team";
  assert.equal((await save(bravo, project)).status, 200);
  assert.equal((await request("/api/studio/drafts/same-id", alpha)).body.project.team.name, "Alpha secret");
});

test("writes verify CSRF, origin and project identity; logout revokes Studio access", async () => {
  const alpha = await account("Alpha"), project = model.newProject("secure-team", "Team");
  assert.equal((await save({ ...alpha, csrf: "wrong" }, project)).status, 403);
  assert.equal((await save(alpha, project, 0, false, { Origin: "https://other.invalid" })).status, 403);
  const malformed = await request("/api/studio/drafts/different-id", alpha, { method: "PUT", body: { project, revision: 0 } });
  assert.equal(malformed.status, 400);
  assert.equal((await save(alpha, project, 0, false, { Origin: origin })).status, 200);
  await request("/api/logout", alpha, { method: "POST" });
  assert.equal((await request("/api/studio/drafts", alpha)).status, 401);
  assert.equal((await request("/api/me", alpha)).body.user, null);
});

test("concurrent saves detect conflicts and the library keeps the last published snapshot", async () => {
  const alpha = await account("Alpha"), bravo = await account("Bravo");
  const project = model.newProject("published-team", "Published name");
  const concurrent = await Promise.all([save(alpha, project), save(alpha, project)]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
  const published = await save(alpha, project, 1, true);
  assert.equal(published.status, 200);
  const id = published.body.publicationId;
  project.team.name = "Private unpublished changes";
  assert.equal((await save(alpha, project, 2)).status, 200);
  const library = await request("/api/studio/library?q=Published", bravo);
  assert.equal(library.body.total, 1);
  assert.equal(library.body.teams[0].name, "Published name");
  assert.deepEqual(library.body.teams[0].author, { id: alpha.id, name: "Alpha" });
  assert.equal((await request("/api/studio/library/" + id, bravo)).body.project.team.name, "Published name");
  assert.equal((await request("/api/studio/library/" + id)).body.project.team.name, "Published name");
  for (const viewer of [null, alpha, bravo]) {
    const detail = await request("/api/studio/library/" + id, viewer);
    assert.deepEqual(detail.body.author, { id: alpha.id, name: "Alpha" });
    const list = await request("/api/studio/library?q=Published", viewer);
    assert.deepEqual(list.body.teams[0].author, detail.body.author);
  }
  assert.equal((await request("/api/studio/drafts/published-team", bravo)).status, 404);
});

const remove = (user, id, revision, headers = {}) => request('/api/studio/drafts/' + id, user, {
  method: 'DELETE', body: { revision }, headers
});
const rename = (user, id, name, revision, headers = {}) => request('/api/studio/drafts/' + id + '/name', user, {
  method: 'PATCH', body: { name, revision }, headers
});

const manage = (user, id, revision, action, contestEntry) => request('/api/studio/drafts/' + id + '/publication', user, {
  method: 'PATCH', body: { action, revision, contestEntry }
});

test('withdrawal keeps the last release, discussion, approval and TTS while closing every public entry point', async () => {
  const owner = await account('Author'), reader = await account('Reader');
  await require('../helpers/access').grantOwner(pool, reader);
  const id = 'release', project = model.newProject(id, 'Stable');
  const published = (await save(owner, project, 0, true)).body;
  const uuid = published.publicationId, path = '/api/studio/library/' + uuid;
  const catalog = async () => (await pool.query('SELECT id FROM studio.approved_kill_teams WHERE id=$1', [uuid])).rowCount;
  assert.equal((await request('/api/studio/admin/library/' + uuid + '/approval', reader, {
    method: 'PATCH', body: { approved: true, revision: 0, publicationRevision: 1 }
  })).status, 200);
  assert.equal(await catalog(), 1);
  assert.equal((await request(path + '/reviews', reader, { method: 'POST', body: reviewBody() })).status, 200);
  assert.equal((await request(path + '/comments', owner, { method: 'POST', body: { body: 'Old comment', clientRequestId: randomUUID() } })).status, 200);
  await pool.query("INSERT INTO studio_tts_exports (id,owner_id,project_id,name,manifest,byte_size) VALUES ($1,$2,$3,'Test','{}',1)", [randomUUID(),owner.id,id]);
  assert.equal((await rename(owner, id, 'Renamed', 1)).body.hasChanges, false);
  project.team.name = 'Renamed';
  project.strategicPloys[0].body = 'Private rule';
  assert.equal((await save(owner, project, 2)).body.hasChanges, true);
  const tagged = await manage(owner, id, 3, 'contest', true);
  assert.equal(tagged.body.contestEntry, true);
  const mine = (await request('/api/studio/drafts', owner)).body.teams[0];
  assert.equal(mine.ratingSummary.count, 1);
  assert.equal(mine.commentCount, 1);
  assert.equal(mine.hasChanges, true);
  const before = (await request(path)).body;
  assert.notEqual(before.project.strategicPloys[0].body, 'Private rule');
  assert.equal(before.publishedRevision, 1);
  const hidden = (await manage(owner, id, 4, 'withdraw')).body;
  assert.equal(hidden.listed, false);
  assert.equal(hidden.publicationId, uuid);
  assert.equal(await catalog(), 0);
  assert.equal((await request('/api/studio/library?q=Renamed')).body.total, 0);
  for (const suffix of ['', '/comments', '/reviews']) assert.equal((await request(path + suffix)).status, 404);
  const preview = '/api/studio/drafts/release/publication';
  assert.equal((await request(preview, reader)).status, 404);
  assert.deepEqual((await request(preview, owner)).body.project, before.project);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM studio_tts_exports')).rows[0].n, 1);
  project.team.version = '2';
  assert.equal((await save(owner, project, 5)).body.listed, false);
  const restored = (await manage(owner, id, 6, 'restore')).body;
  assert.equal(restored.listed, true);
  assert.equal(restored.publishedAt, published.publishedAt);
  assert.equal(restored.hasChanges, true);
  assert.equal(restored.publishedVersion, '1.0');
  assert.equal(restored.version, '2');
  assert.deepEqual((await request(path)).body, before);
  assert.equal(await catalog(), 1);
  assert.equal((await manage(owner, id, 7, 'publish', false)).body.hasChanges, false);
  assert.equal((await request(path)).body.project.strategicPloys[0].body, 'Private rule');
  assert.equal((await request(path)).body.publishedRevision, 2);
});

test('playtest links are isolated snapshots and can be revoked independently of the public release', async () => {
  const owner = await account('Tester'), id = 'test-link', project = model.newProject(id, 'Draft');
  const link = key => request('/api/studio/playtest', null, { headers: { 'X-Studio-Playtest': key } });
  assert.equal((await request('/api/studio/playtest')).status, 404);
  await save(owner, project);
  const shared = (await manage(owner, id, 1, 'playtest')).body;
  assert.ok(shared.playtestId);
  assert.equal(shared.publicationId, null);
  project.team.name = 'Changed';
  assert.equal((await save(owner, project, 2)).body.playtestChanges, true);
  const testView = (await link(shared.playtestId)).body;
  assert.equal(testView.project.team.name, 'Draft');
  assert.equal((await request('/api/studio/drafts', owner)).body.teams[0].playtestName, 'Draft');
  assert.deepEqual(Object.keys(testView).sort(), ['project', 'updatedAt']);
  assert.equal((await manage(owner, id, 3, 'playtest')).body.playtestId, shared.playtestId);
  assert.equal((await link(shared.playtestId)).body.project.team.name, 'Changed');
  const released = (await manage(owner, id, 4, 'publish', false)).body;
  const publication = released.publicationId;
  assert.equal(released.playtestId, shared.playtestId);
  assert.equal((await link(shared.playtestId)).body.project.team.name, 'Changed');
  assert.equal((await manage(owner, id, 5, 'revoke')).body.playtestId, null);
  assert.equal((await link(shared.playtestId)).status, 404);
  const path = '/api/studio/library/' + publication;
  const stable = (await request(path)).body;
  project.team.name = 'Experimental';
  await save(owner, project, 6);
  const next = (await manage(owner, id, 7, 'playtest')).body;
  assert.notEqual(next.playtestId, shared.playtestId);
  assert.equal((await link(shared.playtestId)).status, 404);
  assert.notEqual(next.playtestId, publication);
  assert.equal(next.listed, true);
  assert.deepEqual((await request(path)).body, stable);
  assert.equal((await request('/api/studio/library/' + next.playtestId)).status, 404);
  const library = (await request('/api/studio/library')).body;
  assert.deepEqual(library.teams.map(t => t.name), ['Changed']);
  assert.equal(JSON.stringify(library).includes(next.playtestId), false);
  assert.equal((await link(next.playtestId)).body.project.team.name, 'Experimental');
  assert.equal((await manage(owner, id, 8, 'revoke')).body.listed, true);
  assert.equal((await link(next.playtestId)).status, 404);
  assert.deepEqual((await request(path)).body, stable);
  const last = (await manage(owner, id, 9, 'playtest')).body;
  assert.equal((await remove(owner, id, 10)).status, 200);
  assert.equal((await link(last.playtestId)).status, 404);
  assert.equal((await request(path)).status, 404);
  const { rows: [row] } = await pool.query('SELECT storage_bytes,withdrawn,playtest FROM studio_projects WHERE project_id=$1', [id]);
  assert.deepEqual(row, { storage_bytes: '2', withdrawn: null, playtest: null });
});

test('the draft, playtest and library can all have different versions across unpublish, restore and publish', async () => {
  const owner = await account('Author'), id = 'parallel', project = model.newProject(id, 'Alpha');
  const first = (await save(owner, project, 0, true)).body;
  const path = '/api/studio/library/' + first.publicationId;
  const stable = (await request(path)).body;
  project.team.version = '1.1';
  await save(owner, project, 1);
  const shared = (await manage(owner, id, 2, 'playtest')).body;
  const readLink = async () => (await request('/api/studio/playtest', null, { headers: { 'X-Studio-Playtest': shared.playtestId } })).body;
  assert.equal(shared.hasChanges, true);
  assert.equal(shared.playtestChanges, false);
  project.team.version = '1.2';
  await save(owner, project, 3);
  const team = (await request('/api/studio/drafts', owner)).body.teams[0];
  assert.deepEqual([team.publishedVersion, team.playtestVersion, team.version], ['1.0', '1.1', '1.2']);
  assert.ok(team.hasChanges && team.playtestChanges);
  assert.equal((await manage(owner, id, 4, 'withdraw')).body.playtestId, shared.playtestId);
  assert.equal((await request(path)).status, 404);
  assert.equal((await readLink()).project.team.version, '1.1');
  assert.equal((await manage(owner, id, 5, 'playtest')).body.playtestId, shared.playtestId);
  const testBuild = await readLink();
  assert.equal(testBuild.project.team.version, '1.2');
  assert.equal((await request(path)).status, 404);
  assert.equal((await manage(owner, id, 6, 'restore')).body.playtestId, shared.playtestId);
  assert.deepEqual((await request(path)).body, stable);
  assert.deepEqual(await readLink(), testBuild);
  project.team.version = '1.3';
  await save(owner, project, 7);
  const update = (await manage(owner, id, 8, 'publish', true)).body;
  assert.equal(update.playtestId, shared.playtestId);
  assert.equal(update.hasChanges, false);
  assert.equal(update.playtestChanges, true);
  assert.equal((await request(path)).body.version, '1.3');
  assert.deepEqual(await readLink(), testBuild);
  const refreshed = (await manage(owner, id, 9, 'playtest')).body;
  assert.equal(refreshed.playtestId, shared.playtestId);
  assert.equal(refreshed.contestEntry, true);
  assert.equal((await readLink()).project.team.version, '1.3');
  assert.equal((await request(path)).body.publishedRevision, 2);
});

test('exact reversions clear the changed flag and a playtest cannot exceed the snapshot storage quota', async () => {
  const owner = await account('Storage'), id = 'versions', project = model.newProject(id, 'Version test');
  const published = (await save(owner, project, 0, true)).body;
  project.team.subtitle = 'private';
  assert.equal((await save(owner, project, 1)).body.hasChanges, true);
  project.team.subtitle = '';
  assert.equal((await save(owner, project, 2)).body.hasChanges, false);
  await pool.query(`INSERT INTO accounts.resource_quotas(user_id, limits, reason)
    SELECT owner_id,jsonb_build_object('studioStorageBytes',storage_bytes),'test' FROM studio_projects WHERE project_id=$1`, [id]);
  const denied = await manage(owner, id, 3, 'playtest');
  assert.equal(denied.status, 409);
  assert.equal(denied.body.quota.key, 'studioStorageBytes');
  const publicPath = '/api/studio/library/' + published.publicationId;
  assert.equal((await request(publicPath)).status, 200);
  await pool.query('DELETE FROM accounts.resource_quotas WHERE user_id=$1', [owner.id]);
  const link = (await manage(owner, id, 3, 'playtest')).body;
  assert.ok(link.playtestId);
  project.team.subtitle = 'Next build';
  await save(owner, project, 4);
  await pool.query(`INSERT INTO accounts.resource_quotas(user_id, limits, reason)
    SELECT owner_id,jsonb_build_object('studioStorageBytes',storage_bytes),'test' FROM studio_projects WHERE project_id=$1`, [id]);
  const overLimit = await save(owner, project, 5, true);
  assert.equal(overLimit.status, 409);
  assert.equal(overLimit.body.quota.key, 'studioStorageBytes');
  assert.equal((await request(publicPath)).body.subtitle, '');
  await pool.query('DELETE FROM accounts.resource_quotas WHERE user_id=$1', [owner.id]);
  const submitted = (await save(owner, project, 5, true)).body;
  assert.equal(submitted.playtestId, link.playtestId);
  assert.equal(submitted.publicationId, published.publicationId);
  assert.equal((await request(publicPath)).body.subtitle, 'Next build');
  assert.equal((await request('/api/studio/playtest', null, {headers:{'X-Studio-Playtest':link.playtestId}})).body.project.team.subtitle, '');
});

test('only an owner with the confirmed revision may change visibility or make an independent private copy', async () => {
  const owner = await account('Owner'), other = await account('Other'), id = 'original';
  await pool.query('UPDATE users SET is_admin=TRUE WHERE id=$1', [other.id]);
  const project = model.newProject(id, 'Original');
  await save(owner, project, 0, true);
  await manage(owner, id, 1, 'contest', true);
  await pool.query('UPDATE studio_projects SET approved_at=NOW() WHERE project_id=$1', [id]);
  const copy = (user, revision) => request('/api/studio/drafts/' + id + '/duplicate', user, {method:'POST', body:{revision}});
  for (const [actor, status] of [[null,401], [other,404], [{...owner,csrf:'bad'},403], [{...owner,id:other.id},401]]) {
    assert.equal((await manage(actor, id, 2, 'withdraw')).status, status);
    assert.equal((await copy(actor, 2)).status, status);
  }
  assert.equal((await manage(owner, id, 2, 'contest', 'yes')).status, 400);
  assert.equal((await manage(owner, id, 2, 'restore')).status, 409);
  assert.equal((await manage(owner, id, 1, 'playtest')).status, 409);
  assert.equal((await copy(owner, 1)).status, 409);
  const draft = (await copy(owner, 2)).body;
  assert.notEqual(draft.id, id);
  assert.equal(draft.listed, false);
  assert.equal(draft.approval.granted, false);
  assert.equal(draft.contestEntry, false);
  assert.equal(draft.publicationId, null);
  assert.equal(draft.playtestId, null);
  assert.equal((await request('/api/studio/drafts/' + draft.id, owner)).body.project.team.id, draft.id);
  const results = await Promise.all([manage(owner, id, 2, 'withdraw'), manage(owner, id, 2, 'playtest')]);
  assert.deepEqual(results.map(r => r.status).sort(), [200,409]);
  assert.equal((await save(owner, project, 2, true)).status, 409);
  assert.equal((await request('/api/studio/library')).body.total, results[0].status === 200 ? 0 : 1);
});

test('only the owner can rename a team and receives publication editing controls', async () => {
  const alpha = await account('Alpha'), bravo = await account('Bravo'), project = model.newProject('rename-own', 'Before');
  const published = await save(alpha, project, 0, true), id = published.body.publicationId;
  for (const reader of [null, bravo]) {
    const tile = (await request('/api/studio/library', reader)).body.teams[0];
    const detail = (await request('/api/studio/library/' + id, reader)).body;
    for (const value of [tile, detail]) for (const key of ['canRename', 'projectId', 'revision', 'ownerId']) assert.equal(value[key], undefined);
  }
  const tile = (await request('/api/studio/library', alpha)).body.teams[0];
  assert.equal(tile.canRename, true);assert.equal(tile.projectId, project.team.id);assert.equal(tile.revision, 1);
  assert.equal((await rename(null, project.team.id, 'Denied', 1)).status, 401);
  assert.equal((await rename(bravo, project.team.id, 'Denied', 1)).status, 404);
  assert.equal((await rename({ ...alpha, csrf: 'wrong' }, project.team.id, 'Denied', 1)).status, 403);
  assert.equal((await rename({ ...alpha, id: bravo.id }, project.team.id, 'Denied', 1)).status, 401);
  assert.equal((await rename(alpha, project.team.id, 'Denied', 1, { Origin: 'https://other.invalid' })).status, 403);
  for (const name of ['', '  ', null, 7, 'a'.repeat(201), 'New\nname', 'Bad\u0000name']) assert.equal((await rename(alpha, project.team.id, name, 1)).status, 400);
  for (const revision of [undefined, -1, 1.5, '1']) assert.equal((await rename(alpha, project.team.id, 'Valid', revision)).status, 400);
  assert.equal((await remove(alpha, project.team.id, 1)).status, 200);
  assert.equal((await rename(alpha, project.team.id, 'Deleted', 1)).status, 410);
});

test('library combines contest and approval filters before pagination and preserves contest status across saves', async () => {
  const author = await account('ContestAuthor');
  const first = model.newProject('contest-first', 'Contest Alpha');
  const next = model.newProject('contest-next', 'Contest Beta');
  const write = (revision, contestEntry, publish = true) => request(
    '/api/studio/drafts/' + first.team.id + (publish ? '/publish' : ''), author,
    { method: publish ? 'POST' : 'PUT', body: { project: first, revision, contestEntry } }
  );
  assert.equal((await write(0, 'yes')).status, 400);
  const entered = await write(0, true);
  assert.equal(entered.status, 200);
  const id = entered.body.publicationId;
  assert.equal(entered.body.contestEntry, true);
  assert.equal((await save(author, next, 0, true)).body.contestEntry, false);
  const admin = await account('ContestJudge');
  await require('../helpers/access').grantOwner(pool, admin);
  const seal = () => request('/api/studio/admin/library/' + id + '/approval', admin, {
    method: 'PATCH', body: { approved: true, revision: 0, publicationRevision: 1 }
  });
  const library = async (params, expected, total = expected.length) => {
    const result = await request('/api/studio/library?' + params);
    assert.equal(result.status, 200);
    assert.equal(result.body.total, total);
    assert.deepEqual(result.body.teams.map(team => team.name), expected);
  };
  await library('q=Contest', [next.team.name, first.team.name]);
  await library('contest=true', [first.team.name]);
  await library('approved=true', []);
  await library('contest=true&approved=true', []);
  assert.equal((await seal()).status, 200);
  await library('approved=true', [first.team.name]);
  await library('contest=true&approved=true', [first.team.name]);
  await library('contest=true&approved=true&q=Beta', []);
  await library('contest=true&offset=1', [], 1);
  assert.equal((await write(1, false, false)).status, 400);
  assert.equal((await save(author, first, 1)).body.contestEntry, true);
  assert.equal((await save(author, first, 2, true)).body.contestEntry, true);
  assert.equal((await request('/api/studio/drafts', author)).body.teams.find(team => team.id === first.team.id).contestEntry, true);
  assert.equal((await write(3, false)).body.contestEntry, false);
  assert.equal((await request('/api/studio/library/' + id)).body.contestEntry, false);
  await library('contest=true&approved=true', []);
  await library('approved=true', [first.team.name]);
});

test('the spawner is told about approved teams only, whatever changes them', async () => {
  const { approvedTeams } = require('../../src/studio/spawner-updates');
  const author = await account('SpawnerAuthor'), admin = await account('SpawnerJudge');
  await require('../helpers/access').grantOwner(pool, admin);
  const project = model.newProject('spawner-team', 'Spawner Team');
  let state = await approvedTeams(pool);
  const changed = async expected => {
    const next = await approvedTeams(pool);
    assert.equal(next !== state, expected);
    state = next;
  };
  const id = (await save(author, project, 0, true)).body.publicationId;
  await changed(false);
  const seal = (approved, revision) => request('/api/studio/admin/library/' + id + '/approval', admin, {
    method: 'PATCH', body: { approved, revision, publicationRevision: 1 }
  });
  assert.equal((await seal(true, 0)).status, 200);
  await changed(true);
  await changed(false);
  assert.equal((await save(author, project, 1)).status, 200);
  await changed(false); // a private draft
  assert.equal((await rename(author, project.team.id, 'Renamed Team', 2)).status, 200);
  await changed(true);
  assert.equal((await seal(false, 1)).status, 200);
  await changed(true);
  assert.equal((await seal(true, 2)).status, 200);
  await changed(true);
  project.team.name = 'Renamed Team';
  assert.equal((await save(author, project, 3, true)).status, 200);
  await changed(true);
});

test('renaming updates draft and publication titles without publishing private edits', async () => {
  const alpha = await account('Alpha'), project = model.newProject('rename-published', 'Before');
  project.strategicPloys[0].body = 'Public rule';
  const published = await save(alpha, project, 0, true), id = published.body.publicationId;
  const publicSnapshot = (await request('/api/studio/library/' + id)).body.project;
  project.strategicPloys[0].body = 'Private rule';project.team.subtitle = 'Private subtitle';
  await save(alpha, project, 1);
  const renamed = await rename(alpha, project.team.id, '  Новое название <&>  ', 2);
  assert.equal(renamed.status, 200);assert.equal(renamed.body.revision, 3);
  assert.equal(renamed.body.publicationId, id);assert.equal(renamed.body.publishedAt, published.body.publishedAt);
  const draft = (await request('/api/studio/drafts/' + project.team.id, alpha)).body.project;
  const live = (await request('/api/studio/library/' + id)).body.project;
  project.team.name = publicSnapshot.team.name = 'Новое название <&>';
  assert.deepEqual(draft, project);assert.deepEqual(live, publicSnapshot);
  assert.equal((await request('/api/studio/library?q=' + encodeURIComponent('Новое название'))).body.total, 1);
  assert.equal((await request('/api/studio/library?q=Before')).body.total, 0);
});

test('renaming a private draft does not publish it or rename another owner\'s same-id project', async () => {
  const alpha = await account('Alpha'), bravo = await account('Bravo'), project = model.newProject('rename-private', 'Before');
  await save(alpha, project);await save(bravo, project);
  const renamed = await rename(alpha, project.team.id, 'After', 1);
  assert.equal(renamed.status, 200);assert.equal(renamed.body.publicationId, null);
  assert.equal((await request('/api/studio/library')).body.total, 0);
  assert.equal((await request('/api/studio/drafts/' + project.team.id, alpha)).body.project.team.name, 'After');
  assert.equal((await request('/api/studio/drafts/' + project.team.id, bravo)).body.project.team.name, 'Before');
});

test('stale names and concurrent autosaves cannot silently overwrite a rename', async () => {
  const alpha = await account('Alpha'), project = model.newProject('rename-racing', 'Before');
  await save(alpha, project);
  assert.equal((await rename(alpha, project.team.id, 'Stale', 0)).status, 409);
  project.team.name = 'Edited';
  const [saved, renamed] = await Promise.all([save(alpha, project, 1), rename(alpha, project.team.id, 'Renamed', 1)]);
  assert.deepEqual([saved.status, renamed.status].sort(), [200, 409]);
  const latest = (await request('/api/studio/drafts/' + project.team.id, alpha)).body;
  assert.equal(latest.revision, 2);assert.equal(latest.name, saved.status === 200 ? 'Edited' : 'Renamed');
});

test('conflicting edits are preserved as an account-owned PostgreSQL draft without changing the original', async () => {
  const alpha = await account('Alpha'), bravo = await account('Bravo'), project = model.newProject('database-original', 'Original');
  await save(alpha, project);
  project.team.subtitle = 'New server content';await save(alpha, project, 1);
  const local = structuredClone(project);local.team.subtitle = 'Other tab content';
  const recovered = await request('/api/studio/drafts/' + project.team.id, alpha, {
    method: 'PUT', body: { project: local, revision: 1, recoveryId: 'database-recovery' }
  });
  assert.equal(recovered.status, 200);assert.equal(recovered.body.recoveredFrom, project.team.id);
  assert.equal(recovered.body.id, 'database-recovery');assert.equal(recovered.body.original.revision, 2);
  const original = (await request('/api/studio/drafts/' + project.team.id, alpha)).body;
  const copy = (await request('/api/studio/drafts/database-recovery', alpha)).body;
  assert.deepEqual(original.project, project);assert.equal(original.revision, 2);
  assert.equal(copy.project.team.id, 'database-recovery');assert.equal(copy.project.team.subtitle, 'Other tab content');
  assert.equal(copy.publicationId, null);assert.equal(copy.revision, 1);
  assert.equal((await request('/api/studio/drafts', alpha)).body.teams.length, 2);
  assert.equal((await request('/api/studio/drafts/database-recovery', bravo)).status, 404);
});

test('a conflicting publication saves a private recovery draft and retains the published snapshot', async () => {
  const alpha = await account('Alpha'), project = model.newProject('published-recovery', 'Original');
  const published = await save(alpha, project, 0, true);
  project.team.subtitle = 'Private server changes';await save(alpha, project, 1);
  project.team.subtitle = 'Stale publish content';
  const recovered = await request('/api/studio/drafts/published-recovery/publish', alpha, {
    method: 'POST', body: { project, revision: 1, recoveryId: 'private-recovery' }
  });
  assert.equal(recovered.status, 200);assert.equal(recovered.body.publicationId, null);
  assert.equal((await request('/api/studio/library')).body.total, 1);
  assert.equal((await request('/api/studio/library/' + published.body.publicationId)).body.project.team.subtitle, '');
  assert.equal((await request('/api/studio/drafts/private-recovery', alpha)).body.project.team.subtitle, 'Stale publish content');
});

test('recovery cannot overwrite an existing draft, bypass deletion or accept malformed ids', async () => {
  const alpha = await account('Alpha'), project = model.newProject('recovery-validation', 'Original');
  await save(alpha, project);await save(alpha, model.newProject('occupied', 'Keep me'));
  const send = recoveryId => request('/api/studio/drafts/' + project.team.id, alpha, {method:'PUT',body:{project,revision:0,recoveryId}});
  for (const id of [null, 7, {}, '', '../invalid', 'x'.repeat(101), project.team.id]) assert.equal((await send(id)).status, 400);
  assert.equal((await send('occupied')).status, 409);
  assert.equal((await request('/api/studio/drafts/occupied', alpha)).body.name, 'Keep me');
  await remove(alpha, project.team.id, 1);assert.equal((await send('deleted-recovery')).status, 410);
  assert.equal((await request('/api/studio/drafts/deleted-recovery', alpha)).status, 404);
});

test('deletion requires the owner session, CSRF, matching account, origin and revision', async () => {
  const alpha = await account('Alpha'), bravo = await account('Bravo');
  const project = model.newProject('delete-private', 'Private');
  await save(alpha, project);
  assert.equal((await remove(null, project.team.id, 1)).status, 401);
  assert.equal((await remove(bravo, project.team.id, 1)).status, 404);
  assert.equal((await remove({ ...alpha, csrf: 'wrong' }, project.team.id, 1)).status, 403);
  assert.equal((await remove({ ...alpha, id: bravo.id }, project.team.id, 1)).status, 401);
  assert.equal((await remove(alpha, project.team.id, 1, { Origin: 'https://other.invalid' })).status, 403);
  for (const revision of [undefined, -1, 1.5, '1']) assert.equal((await remove(alpha, project.team.id, revision)).status, 400);
  assert.equal((await remove(alpha, project.team.id, 0)).status, 409);
  assert.equal((await request('/api/studio/drafts/delete-private', alpha)).status, 200);
});

test('deletion removes the draft, publication and image payload without touching another owner', async () => {
  const alpha = await account('Alpha'), bravo = await account('Bravo');
  const project = model.newProject('same-id', 'Published');
  const published = await save(alpha, project, 0, true);
  await save(bravo, project);
  assert.equal((await remove(alpha, project.team.id, 1)).status, 200);
  assert.equal((await request('/api/studio/drafts/same-id', alpha)).status, 404);
  assert.equal((await request('/api/studio/library/' + published.body.publicationId)).status, 404);
  assert.equal((await request('/api/studio/library')).body.total, 0);
  const list = await request('/api/studio/drafts', alpha);
  assert.deepEqual(list.body.teams, []);
  assert.deepEqual(list.body.deletedIds, ['same-id']);
  assert.equal((await request('/api/studio/drafts/same-id', bravo)).status, 200);
  const { rows: [row] } = await pool.query('SELECT project,published,publication_id,deleted_at FROM studio_projects WHERE owner_id=$1', [alpha.id]);
  assert.deepEqual(row.project, {});
  assert.equal(row.published, null);
  assert.equal(row.publication_id, null);
  assert(row.deleted_at);
});

test('old saves, delayed first uploads and publication cannot resurrect a deleted team', async () => {
  const alpha = await account('Alpha'), project = model.newProject('deleted', 'Deleted');
  await save(alpha, project);
  assert.equal((await remove(alpha, project.team.id, 1)).status, 200);
  for (const revision of [0, 1, 2]) {
    assert.equal((await save(alpha, project, revision)).status, 410);
    assert.equal((await save(alpha, project, revision, true)).status, 410);
  }
  assert.equal((await remove(alpha, project.team.id, 1)).status, 200);
  const local = model.newProject('local-only', 'Local');
  assert.equal((await remove(alpha, local.team.id, 0)).status, 200);
  assert.equal((await save(alpha, local)).status, 410);
  const copy = model.newProject('new-copy', 'New');
  assert.equal((await save(alpha, copy)).status, 200);
});

test('concurrent save and deletion serialize and never silently delete a newer revision', async () => {
  const alpha = await account('Alpha'), project = model.newProject('racing', 'Before');
  await save(alpha, project);
  project.team.name = 'After';
  const [saved, removed] = await Promise.all([save(alpha, project, 1), remove(alpha, project.team.id, 1)]);
  if (removed.status === 200) {
    assert.equal(saved.status, 410);
    assert.equal((await request('/api/studio/drafts/racing', alpha)).status, 404);
  } else {
    assert.equal(removed.status, 409);
    assert.equal(saved.status, 200);
    assert.equal((await request('/api/studio/drafts/racing', alpha)).body.project.team.name, 'After');
  }
});
