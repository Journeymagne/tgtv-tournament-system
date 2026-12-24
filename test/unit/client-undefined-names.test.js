"use strict";

// The tournament pages are plain scripts that share one global scope, so a
// function that moved to another file or was removed fails only when somebody
// opens the screen that calls it. Every bare call must have a definition.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../../public");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const shared = [...read("index.html").matchAll(/<script[^>]+src="\/([^"?]+\.js)/g)].map(([, name]) => name)
  .filter((name) => fs.existsSync(path.join(root, name)));
const files = [...new Set([...shared, "app.js", "admin.js", "resource-quotas.js"])];
const code = (source) => source
  .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""')
  .replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/[^\n]*/g, "$1");
const sources = new Map(files.map((name) => [name, code(read(name))]));
const all = [...sources.values()].join("\n");

test("the tournament pages call only functions that exist", () => {
  const missing = [];
  for (const name of ["app.js", "admin.js", "resource-quotas.js"]) {
    const source = sources.get(name);
    const calls = new Set([...source.matchAll(/(?<![.\w$#&-])([a-z][a-zA-Z0-9]{5,})\(/g)].map(([, call]) => call));
    for (const call of calls) {
      if (["function", "return", "switch", "typeof", "import"].includes(call) || call in globalThis) continue;
      const defined = new RegExp(`(?:function\\*?|const|let|var)\\s+${call}\\b|\\b${call}\\s*(?:=(?!=)|:)|[,{(]\\s*${call}\\s*[,})]`).test(all);
      if (!defined) missing.push(`${name}: ${call}`);
    }
  }
  const browser = ["requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle", "matchMedia", "translate", "minmax", "repeat"];
  assert.deepEqual(missing.filter((entry) => !browser.includes(entry.split(": ")[1])), []);
});
