const { Client } = require("pg");
const { DATABASE_URL, PGSSL } = require("../config");
const { logError } = require("../http/logger");

// Lets a queue worker sleep until the database says that there is work. One
// connection per process listens for all its workers: LISTEN belongs to a
// session, so it cannot share the request pool.
const RECONNECT_MS = 5000;
const wakes = new Map();
let client = null, reconnect = null;

function wake(channel) {
  for (const run of wakes.get(channel) || []) run();
}

function drop(connection) {
  if (client !== connection) return;
  client = null;
  connection.end().catch(() => {});
  if (!wakes.size || reconnect) return;
  reconnect = setTimeout(() => { reconnect = null; void connect(); }, RECONNECT_MS);
  reconnect.unref();
}

async function connect() {
  if (client || !wakes.size) return;
  const connection = client = new Client({
    connectionString: DATABASE_URL,
    ssl: PGSSL ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: 5000,
    keepAlive: true,
    application_name: "kt-" + (process.env.SERVICE_NAME || "monolith") + "-wakeups"
  });
  connection.on("error", () => drop(connection));
  connection.on("end", () => drop(connection));
  connection.on("notification", message => wake(message.channel));
  try {
    await connection.connect();
    for (const channel of wakes.keys()) await connection.query(`LISTEN ${connection.escapeIdentifier(channel)}`);
    // Anything queued while nobody listened is picked up now.
    for (const channel of wakes.keys()) wake(channel);
  } catch (error) {
    if (client === connection) logError("queue wake-ups are unavailable; workers keep checking on their own", error);
    drop(connection);
  }
}

function subscribe(channel, run) {
  const known = wakes.has(channel);
  if (!known) wakes.set(channel, new Set());
  wakes.get(channel).add(run);
  if (!client && !reconnect) void connect();
  else if (!known && client) client.query(`LISTEN ${client.escapeIdentifier(channel)}`).then(() => wake(channel), () => {});
  return async () => {
    wakes.get(channel)?.delete(run);
    if (!wakes.get(channel)?.size) wakes.delete(channel);
    if (wakes.size) return;
    clearTimeout(reconnect); reconnect = null;
    const connection = client; client = null;
    if (connection) await connection.end().catch(() => {});
  };
}

module.exports = { subscribe };
