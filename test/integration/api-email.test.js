const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const { TEST_DATABASE_URL } = require("../helpers/db");
const { grantOwner } = require("../helpers/access");
Object.assign(process.env, {
  DATABASE_URL: TEST_DATABASE_URL, NODE_ENV: "test", HOST: "127.0.0.1",
  EMAIL_PROVIDER: "local", SITE_URL: "http://127.0.0.1",
  COMPANION_ORIGIN: "https://ktcompanion.ru", COMPANION_ALIASES: "https://killteamcompanion.com",
  EMAIL_OUTBOX_KEY: crypto.randomBytes(32).toString("hex"),
  RESEND_WEBHOOK_SECRET: "whsec_" + crypto.randomBytes(32).toString("base64")
});
const { getPool, closePool } = require("../../src/db/pool");
const { migrate } = require("../../src/db/migrate");
const { decrypt, hash } = require("../../src/email/security");
const { tick } = require("../../src/email/worker");
const { server } = require("../../server");
const httpFetch = global.fetch;
let pool, origin;
test.before(async () => {
  pool = getPool();
  assert.equal(new URL(TEST_DATABASE_URL).hostname, "127.0.0.1");
  assert.match(new URL(TEST_DATABASE_URL).pathname, /test/);
  await require("../helpers/schema").resetSchemas(pool);
  await migrate(pool);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
  process.env.SITE_URL = origin;
});
test.beforeEach(async () => {
  process.env.EMAIL_PROVIDER = "local";
  process.env.EMAIL_FROM = "KT Companion <account@auth.ktcompanion.ru>";
  process.env.EMAIL_FROM_BY_ORIGIN = JSON.stringify({ "https://killteamcompanion.com": "KT Companion <account@auth.killteamcompanion.com>" });
  global.fetch = httpFetch;
  await pool.query("TRUNCATE users RESTART IDENTITY CASCADE");
  await pool.query("TRUNCATE email_rate_limits, email_suppressions, email_webhook_events");
});
test.after(async () => {
  global.fetch = httpFetch;
  await new Promise(resolve => server.close(resolve));
  await closePool();
});
async function request(path, method = "GET", body, cookie) {
  const response = await httpFetch(origin + path, {
    method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, body: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0] };
}
async function signup(name = "EmailOwner", email = "owner@example.com") {
  const result = await request("/api/register", "POST", {
    name, email, password: "old-password-123", confirmPassword: "old-password-123",
    telegramContact: "@email_test", locale: "en"
  });
  assert.equal(result.status, 201);
  return result;
}
async function tokenFor(userId, kind = "verify") {
  const { rows: [job] } = await pool.query(
    "SELECT * FROM email_outbox WHERE user_id=$1 AND kind=$2 AND state='pending' ORDER BY created_at DESC LIMIT 1",
    [userId, kind]);
  assert.ok(job, "Expected a queued email");
  const payload = decrypt(job.payload);
  const token = payload.text.match(/#(?:verify|reset)=([a-f0-9]{64})/)[1];
  return { token, job, payload };
}
async function confirm(user) {
  const { token } = await tokenFor(user.body.user.id);
  assert.equal((await request("/api/auth/email/verify", "POST", { token })).status, 200);
  return token;
}
async function expireBudgets() {
  await pool.query("UPDATE email_rate_limits SET expires_at=NOW()-INTERVAL '1 second'");
}

function regionalRequest(path, body, host = "killteamcompanion.com", requestOrigin = "https://killteamcompanion.com", cookie, method = "POST") {
  return new Promise((resolve, reject) => {
    const bytes = JSON.stringify(body);
    const req = http.request(origin + path, { method, headers: {
      Host: host, Origin: requestOrigin, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(bytes), ...(cookie ? { Cookie: cookie } : {})
    } }, res => {
      let text = "";
      res.setEncoding("utf8"); res.on("data", chunk => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(text), cookie: res.headers["set-cookie"]?.[0]?.split(";")[0] }));
      res.on("error", reject);
    });
    req.on("error", reject); req.end(bytes);
  });
}

for (const host of ["killteamcompanion.com", "ktcompanion.ru"]) {
  test(`all account email flows use the sender and links for ${host}`, async () => {
    const site = "https://" + host;
    const sender = `KT Companion <account@auth.${host}>`;
    const post = (path, body, cookie, method) => regionalRequest(path, body, host, site, cookie, method);
    const owner = await post("/api/register", { name: "RegionalOwner", email: "regional@example.com",
      password: "old-password-123", confirmPassword: "old-password-123", telegramContact: "@regional_test", locale: "en" });
    assert.equal(owner.status, 201);
    const id = owner.body.user.id;
    const assertPayload = payload => {
      assert.equal(payload.from, sender);
      assert.ok(payload.text.includes(site + "/account-email.html"));
      assert.ok(payload.html.includes(`href="${site}/account-email.html`));
    };
    let verification = await tokenFor(id);
    assertPayload(verification.payload);
    await expireBudgets();
    assert.equal((await post("/api/auth/email/resend", {}, owner.cookie)).status, 202);
    verification = await tokenFor(id);
    assertPayload(verification.payload);
    assert.equal((await post("/api/auth/email/verify", { token: verification.token })).status, 200);
    assert.equal((await post("/api/account", { currentPassword: "old-password-123", newPassword: "profile-password-456" }, owner.cookie, "PATCH")).status, 200);
    const notices = async kind => (await pool.query("SELECT payload FROM email_outbox WHERE user_id=$1 AND kind=$2 AND payload IS NOT NULL", [id, kind])).rows.map(row => decrypt(row.payload));
    assert.equal((await notices("password_changed")).length, 1);
    (await notices("password_changed")).forEach(assertPayload);
    assert.equal((await post("/api/auth/email", { email: "updated@example.com", currentPassword: "profile-password-456", locale: "en" }, owner.cookie)).status, 202);
    assert.equal((await notices("email_change_requested")).length, 1);
    (await notices("email_change_requested")).forEach(assertPayload);
    verification = await tokenFor(id);
    assertPayload(verification.payload);
    assert.equal((await post("/api/auth/email/verify", { token: verification.token })).status, 200);
    const changed = await notices("email_changed");
    assert.equal(changed.length, 2);
    assert.deepEqual(changed.flatMap(p => p.to).sort(), ["regional@example.com", "updated@example.com"]);
    changed.forEach(assertPayload);
    await expireBudgets();
    assert.equal((await post("/api/auth/password/forgot", { email: "updated@example.com" })).status, 202);
    const recovery = await tokenFor(id, "reset");
    assertPayload(recovery.payload);
    assert.equal((await post("/api/auth/password/reset", { token: recovery.token, password: "reset-password-789", confirmPassword: "reset-password-789" })).status, 200);
    assert.equal((await notices("password_changed")).length, 2);
    (await notices("password_changed")).forEach(assertPayload);
  });
}

test("untrusted host and forwarded headers cannot select a regional sender", async () => {
  const owner = await signup();
  const mail = require("../../src/email/service");
  await mail.queue(pool, { id: owner.body.user.id, name: "Owner" }, "owner@example.com", "password_changed", {
    req: { headers: { host: "evil.test", origin: "https://killteamcompanion.com", "x-forwarded-host": "killteamcompanion.com" } }
  });
  const { rows: [job] } = await pool.query("SELECT payload FROM email_outbox WHERE kind='password_changed'");
  const payload = decrypt(job.payload);
  assert.equal(payload.from, "KT Companion <account@auth.ktcompanion.ru>");
  assert.ok(payload.text.includes(origin + "/account-email.html"));
  assert.ok(!payload.text.includes("evil.test"));
});

async function feedbackJobs() {
  const { rows } = await pool.query("SELECT user_id,state,payload FROM email_outbox WHERE kind='feedback_received' ORDER BY created_at,id");
  return rows;
}

test("portal help admits only admins and saves the confirmed draft with one owner notification", async () => {
  const chat = "/api/account/portal-help", submit = chat + "/feedback";
  const owner = await signup(), admin = await signup("HelpAdmin", "help-admin@example.com");
  await confirm(owner);
  await grantOwner(pool, { id: owner.body.user.id });
  const adminId = admin.body.user.id;
  const problem = "В карточке турнира не открывается вкладка участников.";
  const ask = (cookie, message, extra = {}) => request(chat, "POST", { locale: "ru", message, ...extra }, cookie);
  const draft = { screen: "Турниры", clientRequestId: crypto.randomUUID(), expectedAccountId: adminId };
  assert.equal((await ask(undefined, problem)).status, 401);
  assert.equal((await request(submit, "POST", { ...draft, description: problem })).status, 401);
  assert.equal((await ask(admin.cookie, problem)).status, 403);
  assert.equal((await request(submit, "POST", { ...draft, description: problem }, admin.cookie)).status, 403);

  await pool.query("UPDATE users SET is_admin=TRUE WHERE id=$1", [adminId]);
  assert.equal((await ask(admin.cookie, problem, { expectedAccountId: owner.body.user.id })).status, 409);
  const prompt = "Где найти календарь турниров?";
  const regionOrigin = "https://ktcompanion.ru";
  process.env.PORTAL_HELP_GRANT_SECRET = crypto.randomBytes(32).toString("hex");
  const answer = await regionalRequest(chat, { message: prompt, locale: "ru" }, "ktcompanion.ru", regionOrigin, admin.cookie);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.kind, "generate");
  assert.ok(answer.body.sources.length);
  const grant = require("../../src/portal-help/grant").verifyGrant(answer.body.grant, process.env.PORTAL_HELP_GRANT_SECRET, regionOrigin);
  assert.equal(grant.sub, String(adminId));
  assert.equal(grant.sourceCount, answer.body.sources.length);
  assert.deepEqual(grant.messages, answer.body.messages);
  delete process.env.PORTAL_HELP_GRANT_SECRET;
  const report = await ask(admin.cookie, problem);
  assert.equal(report.body.draftDescription, problem);
  const confirmation = await ask(admin.cookie, "Создайте обращение по этой проблеме.", { history: [problem], previousIssue: report.body.draftDescription });
  assert.equal(confirmation.body.kind, "support");
  assert.equal(confirmation.body.draftDescription, problem);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM feedback")).rows[0].count, 0);
  assert.deepEqual(await feedbackJobs(), []);

  const body = { ...draft, description: confirmation.body.draftDescription };
  const first = await request(submit, "POST", body, admin.cookie);
  const retry = await request(submit, "POST", body, admin.cookie);
  assert.equal(first.status, 201);
  assert.equal(retry.body.feedback.id, first.body.feedback.id);
  const list = await request("/api/admin/feedback", "GET", undefined, owner.cookie);
  assert.equal(list.status, 200);
  assert.equal(list.body.feedback.length, 1);
  assert.equal(list.body.feedback[0].description, problem);
  const jobs = await feedbackJobs();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].user_id, owner.body.user.id);
  assert.ok(decrypt(jobs[0].payload).text.includes(problem));
});

test("new feedback emails the verified platform owner in their language and quotes player input safely", async () => {
  const owner = await signup(), reporter = await signup("OtherAdmin", "admin@example.com");
  await confirm(owner);
  await confirm(reporter);
  await grantOwner(pool, { id: owner.body.user.id });
  await pool.query("UPDATE users SET is_admin=TRUE WHERE id=$1", [reporter.body.user.id]);
  await pool.query("UPDATE user_email_accounts SET pending_email='pending@example.com' WHERE user_id=$1", [owner.body.user.id]);

  const report = { screen: "FAQ & Studio", description: "Missing <b>entry</b>." };
  const response = await regionalRequest("/api/feedback", report, "killteamcompanion.com", "https://killteamcompanion.com", reporter.cookie);
  assert.equal(response.status, 201);
  const id = response.body.feedback.id;
  assert.equal((await request("/api/admin/feedback/" + id, "PATCH", { status: "resolved" }, owner.cookie)).status, 200);
  const jobs = await feedbackJobs();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].user_id, owner.body.user.id);
  assert.equal(jobs[0].state, "pending");
  const payload = decrypt(jobs[0].payload);
  assert.deepEqual(payload.to, ["owner@example.com"]);
  assert.equal(payload.from, "KT Companion <account@auth.killteamcompanion.com>");
  assert.equal(payload.subject, "KT Companion — New feedback #" + id);
  assert.ok(payload.text.includes("OtherAdmin"));
  assert.ok(payload.text.includes(report.description));
  assert.ok(payload.html.includes("FAQ &amp; Studio"));
  assert.ok(payload.html.includes("Missing &lt;b&gt;entry&lt;/b&gt;."));
  assert.ok(payload.html.includes('href="https://killteamcompanion.com/tournament#/administration/feedback"'));
});

test("feedback is saved when the platform owner is missing, unverified, or email is disabled", async () => {
  const owner = await signup();
  const send = () => request("/api/feedback", "POST", { screen: "Home", description: "Menu feedback" }, owner.cookie);
  assert.equal((await send()).status, 201);
  await grantOwner(pool, { id: owner.body.user.id });
  assert.equal((await send()).status, 201);
  await confirm(owner);
  process.env.EMAIL_PROVIDER = "disabled";
  assert.equal((await send()).status, 201);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM feedback")).rows[0].count, 3);
  assert.deepEqual(await feedbackJobs(), []);
});

test("concurrent feedback retries reuse one receipt, quota charge and owner email", async () => {
  const owner = await signup(), reporter = await signup("Reporter", "reporter@example.com");
  await confirm(owner);
  await grantOwner(pool, { id: owner.body.user.id });
  const reporterId = reporter.body.user.id;
  await pool.query("INSERT INTO accounts.resource_quotas(user_id,limits,reason) VALUES($1,$2,$3)",
    [reporterId, { feedbackDay: 1, feedbackOpen: 1 }, "One support request"]);
  const body = { clientRequestId: crypto.randomUUID(), screen: "Home", description: "Menu feedback" };
  const send = changes => request("/api/feedback", "POST", { ...body, expectedAccountId: reporterId, ...changes }, reporter.cookie);
  const wrongAccount = await send({ expectedAccountId: owner.body.user.id });
  assert.equal(wrongAccount.status, 409);
  assert.equal(wrongAccount.body.code, "account_changed");
  assert.equal((await send({ clientRequestId: "invalid" })).status, 400);
  const [first, retry] = await Promise.all([send(), send()]);
  assert.equal(first.status, 201);
  assert.equal(retry.status, 201);
  assert.deepEqual(retry.body, first.body);
  const ticketId = first.body.feedback.id;
  const normalized = await send({ screen: "   Home   ", description: "Menu   feedback" });
  assert.equal(normalized.status, 201);
  assert.equal(normalized.body.feedback.id, ticketId);
  const conflict = await send({ description: "Different message" });
  assert.equal(conflict.status, 409);
  assert.match(conflict.body.error, /different feedback/);
  const overLimit = await send({ clientRequestId: crypto.randomUUID() });
  assert.equal(overLimit.body.quota.key, "feedbackOpen");
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM feedback")).rows[0].count, 1);
  assert.equal((await pool.query("SELECT hits::int AS hits FROM accounts.resource_budgets WHERE key=$1",
    ["user:" + reporterId + ":feedbackDay:"])).rows[0].hits, 1);
  assert.equal((await feedbackJobs()).length, 1);

  assert.equal((await request("/api/admin/feedback/" + ticketId, "DELETE", undefined, owner.cookie)).status, 200);
  const late = await send();
  assert.equal(late.status, 201);
  assert.deepEqual(late.body, first.body);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM feedback")).rows[0].count, 0);
  assert.equal((await feedbackJobs()).length, 1);
  const anotherAccount = await request("/api/feedback", "POST", body, owner.cookie);
  assert.equal(anotherAccount.status, 201);
  assert.notEqual(anotherAccount.body.feedback.id, ticketId);
  assert.equal((await feedbackJobs()).length, 2);
});

test("the worker cancels feedback addressed to a former mailbox or former platform owner", async () => {
  const owner = await signup(), player = await signup("Player", "player@example.com");
  await confirm(owner);
  await confirm(player);
  await grantOwner(pool, { id: owner.body.user.id });
  const send = () => request("/api/feedback", "POST", { screen: "Studio", description: "Private feedback" }, player.cookie);
  assert.equal((await send()).status, 201);
  await pool.query("UPDATE user_email_accounts SET email='changed@example.com' WHERE user_id=$1", [owner.body.user.id]);
  await tick();
  assert.equal((await send()).status, 201);
  await pool.query("UPDATE platform_ownership SET owner_user_id=$1", [player.body.user.id]);
  await tick();
  const cancelled = { user_id: owner.body.user.id, state: "cancelled", payload: null };
  assert.deepEqual(await feedbackJobs(), [cancelled, cancelled]);
});

test("regional registration and recovery retain their domain without allowing cross-origin requests", async () => {
  const owner = await regionalRequest("/api/register", {
    name: "RegionalOwner", email: "regional@example.com", password: "old-password-123", confirmPassword: "old-password-123",
    telegramContact: "@regional_test", locale: "en"
  });
  assert.equal(owner.status, 201);
  const verification = await tokenFor(owner.body.user.id);
  assert.match(verification.payload.text, /https:\/\/killteamcompanion\.com\/account-email\.html#verify=/);
  assert.equal((await regionalRequest("/api/auth/email/verify", { token: verification.token })).status, 200);
  await expireBudgets();
  assert.equal((await regionalRequest("/api/auth/password/forgot", { email: "regional@example.com" })).status, 202);
  const recovery = await tokenFor(owner.body.user.id, "reset");
  assert.match(recovery.payload.text, /https:\/\/killteamcompanion\.com\/account-email\.html#reset=/);
  for (const badOrigin of ["https://evil.test", "https://ktcompanion.ru", "http://killteamcompanion.com"]) {
    assert.equal((await regionalRequest("/api/auth/password/forgot", { email: "regional@example.com" }, "killteamcompanion.com", badOrigin)).status, 403);
  }
  assert.equal((await regionalRequest("/api/auth/password/forgot", { email: "regional@example.com" }, "evil.test", "https://evil.test")).status, 403);
});
test("registration stores only a token hash; email stays out of shared session and public profiles", async () => {
  const owner = await signup();
  const { token, job } = await tokenFor(owner.body.user.id);
  assert.ok(!job.payload.includes(token));
  assert.equal(job.token_hash, hash(token));
  const row = (await pool.query("SELECT token_hash FROM email_tokens")).rows[0];
  assert.equal(row.token_hash, hash(token));
  assert.equal(owner.body.user.emailAccount.pendingEmail, "owner@example.com");
  const session = await request("/api/session", "GET", undefined, owner.cookie);
  assert.ok(!JSON.stringify(session.body).includes("owner@example.com"));
  const viewer = await signup("Viewer", "viewer@example.com");
  const profile = await request("/api/users/" + owner.body.user.id, "GET", undefined, viewer.cookie);
  assert.equal(profile.status, 200);
  assert.ok(!JSON.stringify(profile.body).includes("owner@example.com"));
});
test("confirmation is single use and rejects expired tokens", async () => {
  const owner = await signup();
  const token = await confirm(owner);
  assert.equal((await request("/api/auth/email/verify", "POST", { token })).status, 400);
  const status = await request("/api/auth/email", "GET", undefined, owner.cookie);
  assert.equal(status.body.email, "owner@example.com");
  const second = await signup("Expired", "expired@example.com");
  const expired = await tokenFor(second.body.user.id);
  await pool.query("UPDATE email_tokens SET expires_at=NOW()-INTERVAL '1 second' WHERE token_hash=$1", [hash(expired.token)]);
  assert.equal((await request("/api/auth/email/verify", "POST", { token: expired.token })).status, 400);
});
test("password recovery gives a generic response, revokes sessions, and rejects old passwords and replay", async () => {
  const owner = await signup();
  await confirm(owner);
  await expireBudgets();
  const found = await request("/api/auth/password/forgot", "POST", { email: "owner@example.com" });
  const absent = await request("/api/auth/password/forgot", "POST", { email: "absent@example.com" });
  assert.equal(found.status, 202);
  assert.equal(absent.status, 202);
  assert.deepEqual(found.body, absent.body);
  const { token } = await tokenFor(owner.body.user.id, "reset");
  const body = { token, password: "new-password-456", confirmPassword: "new-password-456" };
  assert.equal((await request("/api/auth/password/reset", "POST", body)).status, 200);
  assert.equal((await request("/api/me", "GET", undefined, owner.cookie)).body.user, null);
  assert.equal((await request("/api/login", "POST", { name: "EmailOwner", password: "old-password-123" })).status, 401);
  assert.equal((await request("/api/login", "POST", { name: "EmailOwner", password: body.password })).status, 200);
  assert.equal((await request("/api/auth/password/reset", "POST", body)).status, 400);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM email_outbox WHERE kind='password_changed'")).rows[0].count, 1);
});
test("pending email change preserves the verified address until confirmation and then ends sessions", async () => {
  const owner = await signup();
  await confirm(owner);
  const changed = await request("/api/auth/email", "POST",
    { email: "new@example.com", currentPassword: "old-password-123" }, owner.cookie);
  assert.equal(changed.status, 202);
  const before = await request("/api/auth/email", "GET", undefined, owner.cookie);
  assert.equal(before.body.email, "owner@example.com");
  assert.equal(before.body.pendingEmail, "new@example.com");
  await confirm(owner);
  assert.equal((await request("/api/me", "GET", undefined, owner.cookie)).body.user, null);
  const row = (await pool.query("SELECT email, pending_email FROM user_email_accounts")).rows[0];
  assert.equal(row.email, "new@example.com");
  assert.equal(row.pending_email, null);
});
test("recipient throttling preserves the current link; a later resend invalidates it", async () => {
  const owner = await signup();
  const first = await tokenFor(owner.body.user.id);
  assert.equal((await request("/api/auth/email/resend", "POST", {}, owner.cookie)).status, 202);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM email_tokens")).rows[0].count, 1);
  await expireBudgets();
  await request("/api/auth/email/resend", "POST", {}, owner.cookie);
  const next = await tokenFor(owner.body.user.id);
  assert.notEqual(first.token, next.token);
  assert.equal((await request("/api/auth/email/verify", "POST", { token: first.token })).status, 400);
  assert.equal((await request("/api/auth/email/verify", "POST", { token: next.token })).status, 200);
});
test("failed password checks still spend the request limit; foreign origins are rejected", async () => {
  const owner = await signup();
  assert.equal((await request("/api/auth/email", "POST",
    { email: "wrong@example.com", currentPassword: "wrong" }, owner.cookie)).status, 401);
  const budgets = await pool.query("SELECT hits FROM email_rate_limits WHERE key=$1", [hash("ip:127.0.0.1")]);
  assert.ok(budgets.rows[0].hits >= 2);
  const foreign = await httpFetch(origin + "/api/auth/password/forgot", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://foreign.example" },
    body: JSON.stringify({ email: "owner@example.com" })
  });
  assert.equal(foreign.status, 403);
});
test("signed webhooks deduplicate events and suppress queued delivery after a bounce", async () => {
  const owner = await signup();
  const { job } = await tokenFor(owner.body.user.id);
  const raw = JSON.stringify({ type: "email.bounced", created_at: new Date().toISOString(),
    data: { email_id: "provider-" + job.id, to: ["owner@example.com"] } });
  const timestamp = String(Math.floor(Date.now() / 1000)), id = "evt-test-bounce";
  const signature = crypto.createHmac("sha256", Buffer.from(process.env.RESEND_WEBHOOK_SECRET.slice(6), "base64"))
    .update(id + "." + timestamp + ".").update(raw).digest("base64");
  assert.equal((await request("/api/email/webhook", "POST", JSON.parse(raw))).status, 401);
  for (let i = 0; i < 2; i++) {
    const response = await httpFetch(origin + "/api/email/webhook", { method: "POST", body: raw,
      headers: { "Content-Type": "application/json", "svix-id": id, "svix-timestamp": timestamp, "svix-signature": "v1," + signature } });
    assert.equal(response.status, 200);
  }
  assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM email_webhook_events")).rows[0].count, 1);
  await tick();
  const state = (await pool.query("SELECT state,payload FROM email_outbox WHERE id=$1", [job.id])).rows[0];
  assert.deepEqual(state, { state: "cancelled", payload: null });
});
test("provider retries preserve idempotency and clear encrypted payload after acceptance", async () => {
  const owner = await signup();
  const { job } = await tokenFor(owner.body.user.id);
  process.env.EMAIL_PROVIDER = "resend";
  process.env.RESEND_API_KEY = "test-key-no-network";
  const calls = [];
  global.fetch = async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    calls.push(options);
    return calls.length === 1 ? { ok: false, status: 503 } : { ok: true, json: async () => ({ id: "test-provider-id" }) };
  };
  process.env.EMAIL_FROM = "KT Companion <account@auth.example.test>";
  try {
    await tick();
    assert.equal((await pool.query("SELECT state FROM email_outbox WHERE id=$1", [job.id])).rows[0].state, "pending");
    await pool.query("UPDATE email_outbox SET next_attempt_at=NOW() WHERE id=$1", [job.id]);
    await tick();
    assert.equal(calls.length, 2);
    assert.equal(calls[0].headers["Idempotency-Key"], calls[1].headers["Idempotency-Key"]);
    assert.equal(calls[0].body, calls[1].body);
    assert.equal(JSON.parse(calls[0].body).from, "KT Companion <account@auth.ktcompanion.ru>");
    assert.deepEqual((await pool.query("SELECT state,payload,attempts FROM email_outbox WHERE id=$1", [job.id])).rows[0],
      { state: "sent", payload: null, attempts: 2 });
  } finally { global.fetch = httpFetch; process.env.EMAIL_PROVIDER = "local"; }
});
