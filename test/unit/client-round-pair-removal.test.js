const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
function functionSource(name) {
  return source.match(new RegExp(`function ${name}\\([^]*?\\r?\\n\\}`))[0];
}

test("Swiss preparation and active pairings offer removal separately from clearing", () => {
  let html;
  const tournament = { format: "swiss", venueMode: "irl" };
  const render = new Function("state", "document", "closeRoundSetupModal", "wireRoundSetupModal", "t", "escapeHtml",
    "venueModeLabel", "roundMissionFields", "roundSetupPlayerSelect", "roundSetupTableSelect",
    functionSource("roundSetupMatchRow") + "\n" + functionSource("renderRoundSetupModal") + "; return renderRoundSetupModal;"
  )({ adminTournamentDetail: { tournament } }, { body: { insertAdjacentHTML: (_position, value) => { html = value; } } },
    () => {}, () => {}, key => key, String, String, () => "", () => "", () => "");
  const preview = { prepared: true, round: { matches: [{}] } };
  render(preview);
  assert.match(html, /data-round-setup-clear/);
  assert.match(html, /data-round-setup-remove/);
  render({ ...preview, activePairings: true, lockedMatches: [] });
  assert.match(html, /data-round-setup-remove/);
  render({ ...preview, round: { matches: [{ isProxyMatch: true, participantAId: 7, participantA: { displayName: "Player" } }] } });
  assert.match(html, /data-round-proxy="true"/);
  assert.match(html, /name="participantAId" disabled><option value="7">Player/);
  assert.match(html, /name="participantBId" disabled><option value="">tournaments.match.proxy/);
  assert.doesNotMatch(html, /data-round-setup-remove|data-round-setup-clear/);
  tournament.format = "single_elimination";
  render(preview);
  assert.doesNotMatch(html, /data-round-setup-remove/);
});

test("removing a preparation row releases its selections and omits it from the saved payload", () => {
  const makeRow = (a, b, table) => ({ dataset: {}, querySelector: selector => ({
    '[name="participantAId"]': { value: a }, '[name="participantBId"]': { value: b },
    '[name="tableId"]': { value: table }
  })[selector] });
  const removedRow = makeRow("1", "2", "8"), keptRow = makeRow("3", "4", "9");
  const rows = [removedRow, keptRow];
  removedRow.remove = () => rows.splice(rows.indexOf(removedRow), 1);
  let onClick, refreshes = 0, warnings = 0;
  const list = { addEventListener: (type, handler) => { if (type === "click") onClick = handler; } };
  const form = { elements: {}, querySelector: () => null, addEventListener() {},
    querySelectorAll: selector => selector === ".round-setup-match-row" ? rows : [] };
  const document = { querySelector: selector => ({ "[data-round-setup-list]": list, "[data-round-setup-form]": form })[selector],
    querySelectorAll: () => [] };
  const wire = new Function("document", "wireTeamTableImages", "closeRoundSetupModal", "updateRoundSetupPlayerSelects",
    "updateRoundSetupWarnings", "updateRoundSetupTableDeployment", functionSource("wireRoundSetupModal") + "; return wireRoundSetupModal;"
  )(document, () => {}, () => {}, () => { refreshes++; }, () => { warnings++; }, () => {});
  wire({ format: "swiss", venueMode: "irl" }, [], { prepared: true });
  const previousRefreshes = refreshes, previousWarnings = warnings;
  const button = { closest: selector => selector === ".round-setup-match-row" ? removedRow : null };
  onClick({ target: { closest: selector => selector === "[data-round-setup-remove]" ? button : null } });
  assert.deepEqual(rows, [keptRow]);
  assert.equal(refreshes, previousRefreshes + 1);
  assert.equal(warnings, previousWarnings + 1);
  const payload = new Function(functionSource("roundDeadlinePayload") + "\n" + functionSource("roundSetupPayload") + "; return roundSetupPayload;")()(form, { venueMode: "irl" });
  assert.deepEqual(payload.matchups, [{ participantAId: "3", participantBId: "4", tableId: "9" }]);
});

test("the proxy recipient stays fixed when a later Swiss draw is saved", () => {
  const row = { dataset: { roundProxy: "true" }, querySelector: selector => ({
    '[name="participantAId"]': { value: "13" }, '[name="participantBId"]': { value: "" },
    '[name="tableId"]': { value: "4" }
  })[selector] };
  const form = { elements: {}, querySelectorAll: selector => selector === ".round-setup-match-row" ? [row] : [] };
  const save = new Function(functionSource("roundDeadlinePayload") + "\n" + functionSource("roundSetupPayload") + "; return roundSetupPayload;")();
  const payload = save(form, { venueMode: "irl" }, { round: { matches: [{ isProxyMatch: true, participantAId: 13 }] } });
  assert.equal(payload.byeParticipantId, 13);
  assert.deepEqual(payload.matchups, [{ participantAId: "13", participantBId: "", tableId: "4" }]);
});
