"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
const start = source.indexOf("async function loadLeaderboardSearch(");
const body = source.slice(start, source.indexOf("\n}", start) + 2);

async function requested(state) {
  const urls = [];
  const context = vm.createContext({
    state: { leaderboardQuery: "", leaderboardVenue: "combined", ...state },
    leaderboardSearchRequestId: 0,
    statisticsSortQuery: () => "sort=rank&direction=asc",
    api: async (url) => { urls.push(url); return { users: [], pagination: {} }; }
  });
  vm.runInContext(`${body}; globalThis.load = loadLeaderboardSearch;`, context);
  await context.load();
  return urls[0];
}

// A guest lands on the leaderboard while state.view still holds its default,
// and the table stays on its loading line until the rows carry season numbers.
test("a guest's first leaderboard request asks for season numbers", async () => {
  assert.match(await requested({ view: "play", me: null }), /&seasonStats=1$/);
  assert.match(await requested({ view: "top", me: { id: 1 } }), /&seasonStats=1$/);
  assert.doesNotMatch(await requested({ view: "play", me: { id: 1 } }), /seasonStats/);
});
