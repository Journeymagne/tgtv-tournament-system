// Workers used to ask every queue for new rows once a second or more. The
// database now tells them on commit. NOTIFY collapses repeats inside one
// transaction, and a listener that is away finds the rows on its next check.
const QUEUES = [
  ["kt_notifications", ["tournaments", "studio", "faq", "knowthykt"].map(schema => `${schema}.notification_outbox`), "INSERT"],
  ["kt_notification_recipients", ["tournaments.notification_recipients"], "INSERT OR UPDATE"],
  ["kt_telegram_events", ["tournaments.telegram_events"], "INSERT"],
  ["kt_telegram_outbox", ["tournaments.telegram_outbox"], "INSERT"]
];

module.exports = {
  version: 214,
  name: "queue_wakeups",
  async up(client) {
    await client.query(`CREATE OR REPLACE FUNCTION public.kt_wake_queue() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_catalog.pg_notify(TG_ARGV[0], ''); RETURN NULL; END $$`);
    for (const [channel, tables, events] of QUEUES) for (const table of tables) {
      await client.query(`DROP TRIGGER IF EXISTS wake_queue ON ${table}`);
      await client.query(`CREATE TRIGGER wake_queue AFTER ${events} ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION public.kt_wake_queue('${channel}')`);
    }
  }
};
