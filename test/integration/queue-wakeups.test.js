const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { TEST_DATABASE_URL } = require("../helpers/db");
process.env.DATABASE_URL = TEST_DATABASE_URL;
const { migrate } = require("../../src/db/migrate");
const { subscribe } = require("../../src/db/wakeups");
const users = require("../../src/db/repositories/users");

let pool;
test.before(async () => {
  pool = new Pool(require("../helpers/schema").poolOptions);
  await require("../helpers/schema").resetSchemas(pool); await migrate(pool);
});
test.after(() => pool.end());

function listener(channel) {
  let count = 0, waiting = [];
  const stop = subscribe(channel, () => { count += 1; for (const check of waiting) check(); });
  const reaches = expected => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(`${channel}: ${count} of ${expected} wake-ups`)), 4000);
    const check = () => { if (count >= expected) { clearTimeout(timer); resolve(); } };
    waiting.push(check); check();
  });
  return { stop, reaches, count: () => count };
}

test("a committed notification wakes delivery, a rolled back one does not, and a lost connection is replaced", async () => {
  const user = await users.insert(pool, { name: "Reader", passwordHash: "test-only", registerNickname: "", telegramContact: "", rating: 1000, isAdmin: false });
  const inbox = listener("kt_notifications"), telegram = listener("kt_telegram_outbox");
  try {
    await inbox.reaches(1); await telegram.reaches(1);
    const publish = client => require("../../src/notifications/publish").publish(client, "faq", user.id, { id: "faq:" + Math.random(), title: "T" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN"); await publish(client); await client.query("ROLLBACK");
      await client.query("BEGIN"); await publish(client); await publish(client); await client.query("COMMIT");
    } finally { client.release(); }
    await inbox.reaches(2);
    await pool.query("INSERT INTO tournaments.telegram_outbox(chat_id,payload,dedup_key) VALUES(1,'{}','wake')");
    await telegram.reaches(2);
    assert.equal(inbox.count(), 2, "one transaction is one wake-up");

    const { rowCount } = await pool.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name LIKE 'kt-%-wakeups' AND datname=current_database()");
    assert.equal(rowCount, 1, "all queues share one connection");
    await new Promise(resolve => setTimeout(resolve, 5500));
    await inbox.reaches(3);
  } finally { await inbox.stop(); await telegram.stop(); }
});
