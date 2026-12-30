const test = require("node:test");
const assert = require("node:assert/strict");
const gameData = require("../../public/game-data.js");
const links = require("../../public/entity-links");
const { KILLZONES, CRIT_OPS, KILL_TEAMS } = require("../../src/domain/kill-teams");

test("profile links require a known, active account and escape the displayed nickname", () => {
  for (const person of [{ id: 99 }, { userId: null }, { userId: -1 }, { userId: true },
    { userId: 7, isProxy: true }, { userId: 7, hasProfile: false }, { userId: '1e2' }]) {
    assert.equal(links.player(person, "<guest>"), "&lt;guest&gt;");
  }
  assert.match(links.player({ userId: "7", name: "<user>" }), /players\/7"[^>]*>&lt;user&gt;<\/a>/);
});

test("team links preserve the publication and venue and leave unknown values alone", () => {
  const custom = "studio:12345678-1234-4321-8321-123456789abc:Warpcoven";
  assert.equal(links.teamPath("Warp Coven", "irl"), "/tournament#/stats/irl/team/Warpcoven");
  assert.equal(links.teamPath(custom, "tts"), "/tournament#/stats/tts/team/" + encodeURIComponent(custom));
  assert.match(links.team(custom), />Warpcoven<\/a>/);
  assert.equal(links.team("<unknown>"), "&lt;unknown&gt;");
  assert.equal(links.teamPath("TBD"), "");
});

test("game-data exposes every reference table", () => {
  assert.deepEqual(Object.keys(gameData).sort(), [
    "DEFAULT_APPROVED_OPS",
    "FACTION_RANKING_MIN_GAMES",
    "LEGACY_APPROVED_OPS",
    "approvedOpsPacks",
    "countsForTeamStatistics",
    "critOpOptions",
    "currentRatingSeason",
    "currentSeason",
    "gameInSeason",
    "gameSystemOptions",
    "isPreviousEdition",
    "isTechnicalDraw",
    "killzoneOptions",
    "opsForGame",
    "ratingSeasons",
    "seasons",
    "tacOpOptions",
    "venueModeOptions",
    "wilsonScore"
  ]);
});

test("Nobz Mob can choose all six Seek & Destroy and Security Tac Ops", () => {
  const archetypes = require("../../public/approved-ops-2026/archetypes")["Nobz Mob"];
  const cards = require("../../public/approved-ops-2026/manifest");
  const available = cards.filter(card => card.type === "tac" && archetypes.includes(card.archetype));
  assert.deepEqual(available.map(card => card.name).sort(),
    ["Blood Rites", "Ritual", "Secure Perimeter", "Seekers", "Targeted for Elimination", "Trophies"]);
});

test("AO 2026 operations match the documentation and pre-match cards", () => {
  const cards = require("../../public/approved-ops-2026/manifest");
  const pack = gameData.approvedOpsPacks["approved-ops-2026"];
  for (const type of ["crit", "tac"]) {
    assert.deepEqual(pack[type + "OpOptions"], cards.filter(card => card.type === type).map(card => card.name));
  }
  assert.equal(cards.filter(card => card.type === "kill").length, 1);
});

test("tac ops list is complete", () => {
  assert.deepEqual(gameData.tacOpOptions, [
    "Plant Devices",
    "Steal Intelligence",
    "Track Enemy",
    "Flank",
    "Retrieval",
    "Scout Enemy Movement",
    "Plant Banner",
    "Martyrs",
    "Envoy",
    "Rout",
    "Sweep & Clear",
    "Dominate"
  ]);
});

test("retired terrain is only shown as the saved value of an existing assignment", () => {
  const { savedSetOption } = require("../../public/map-catalog");
  const retired = ["Squad-Games Gallowdark+", "Volkus", "Bheta-Decima", "Octarius", "WTC ITD", "WTC Open", "Non-specific"];
  assert.deepEqual(KILLZONES.filter(set => !retired.includes(set)), gameData.killzoneOptions);
  for (const set of retired) {
    assert.ok(KILLZONES.includes(set));
    assert.equal(savedSetOption(set), '<option hidden selected value="' + set + '">' + set + '</option>');
  }
  assert.ok(gameData.killzoneOptions.includes("Octarius 2025"));
  assert.equal(savedSetOption("Octarius 2025"), "");
  assert.equal(savedSetOption(undefined), "");
});

test("crit ops match the domain module", () => {
  assert.deepEqual(gameData.critOpOptions, CRIT_OPS);
});

// Browser display order differs from the challenge progression order.
test("kill team dropdown options match the domain module", () => {
  const appOptions = links.killTeamOptions;
  assert.equal(new Set(appOptions).size, appOptions.length, "browser killTeamOptions has a duplicate");
  assert.deepEqual(
    [...appOptions].sort(),
    [...KILL_TEAMS].sort(),
    "browser killTeamOptions and KILL_TEAMS in src/domain/kill-teams.js must contain exactly the same names"
  );
});

test("game systems and seasons carry the protected product names", () => {
  assert.deepEqual(gameData.gameSystemOptions, ["Warhammer 40k Kill Team"]);
  assert.deepEqual(
    gameData.seasons.filter(s => !s.historical).map((season) => season.name),
    ["2026 Q2 Dataslate", "2026 Q3 Dataslate", "2026 Q4 Dataslate", "Dataslate Q4 AO 2026"]
  );
  assert.equal(gameData.seasons.find(s => s.id === "2026-q2-dataslate").endsAt, "2026-09-26T00:00:00+04:00");
  assert.equal(gameData.seasons.find(s => s.id === "2026-q3-dataslate").startsAt, "2026-09-26T00:00:00+04:00");
});

test("venue modes cover both keys and reference dictionary labels", () => {
  assert.deepEqual(gameData.venueModeOptions, [
    { key: "tts", labelKey: "venue.tts" },
    { key: "irl", labelKey: "venue.irl" }
  ]);
});
