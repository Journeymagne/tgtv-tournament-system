const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// The client is two files now: admin.js is fetched on demand and shares app.js
// global scope, so anything extracted by name may live in either.
const appSource = ["app.js", "admin.js"]
  .map((file) => fs.readFileSync(path.join(__dirname, "../../public", file), "utf8"))
  .join("\n");

function functionSource(name, nextName) {
  return appSource.match(
    new RegExp(`function ${name}\\([^]*?\\r?\\n\\}(?=\\r?\\n\\r?\\nfunction ${nextName})`)
  )?.[0];
}

const panelSource = functionSource("adminUsersPanel", "adminUsersResultsMarkup");

test("User administration renders a nickname search field with a localized hint", () => {
  assert.ok(panelSource, "could not find adminUsersPanel in public/app.js");
  assert.match(panelSource, /type="search"/);
  assert.match(panelSource, /data-admin-users-search/);
  assert.match(panelSource, /leaderboard\.users\.searchPlaceholder/);
  assert.match(panelSource, /leaderboard\.users\.searchHint/);
});
