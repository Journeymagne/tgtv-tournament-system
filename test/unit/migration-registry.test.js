const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { MIGRATIONS } = require("../../src/db/migrate");

test("every migration file is registered and numbered once", () => {
  const directory = path.join(__dirname, "../../src/db/migrations");
  const files = fs.readdirSync(directory).filter(file => file.endsWith(".js"));
  const missing = files.filter(file => !MIGRATIONS.includes(require(path.join(directory, file))));
  assert.deepEqual(missing, []);
  assert.equal(new Set(MIGRATIONS.map(migration => migration.version)).size, MIGRATIONS.length);
});
