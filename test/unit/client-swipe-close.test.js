const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const shell = fs.readFileSync(require.resolve("../../public/companion-shell.js"), "utf8");
const code = shell.match(/ {2}function swipeToClose\([^]*?\r?\n {2}\}/)[0];

function panelWith(reduced = false) {
  const handlers = {}, waits = [];
  let closed = 0;
  const panel = { offsetWidth: 360, style: {}, setPointerCapture() {}, addEventListener: (type, handler) => { handlers[type] = handler; } };
  new Function("window", "setTimeout", `${code}; return swipeToClose;`)({ matchMedia: () => ({ matches: reduced }) },
    (done, delay) => { waits.push(delay); done(); })(panel, () => { closed++; });
  const send = (type, x, y, at, extra) => handlers[type]({ type, pointerId: 1, pointerType: "touch", isPrimary: true,
    clientX: x, clientY: y, timeStamp: at, ...extra });
  return { panel, send, waits, closed: () => closed };
}
function swipe(points, end = "pointerup", extra) {
  const it = panelWith();
  points.forEach(([x, y, at], index) => it.send(index ? "pointermove" : "pointerdown", x, y, at, extra));
  it.send(end, ...points.at(-1), extra);
  return it;
}

test("a sideways swipe closes the panel in either direction and leaves it in place for the next opening", () => {
  for (const x of [330, 70]) {
    const it = swipe([[200, 300, 0], [200 + (x - 200) / 2, 303, 200], [x, 305, 600]]);
    assert.equal(it.closed(), 1);
    assert.equal(it.panel.style.transform, "");
    assert.equal(it.panel.style.opacity, "");
  }
  assert.equal(swipe([[200, 300, 0], [260, 302, 60]]).closed(), 1, "a short quick flick");
});

test("scrolling the list, a tap, a slow short move, a cancelled touch and a mouse never close it", () => {
  assert.equal(swipe([[200, 300, 0], [205, 280, 30], [380, 100, 300]]).closed(), 0, "vertical first");
  assert.equal(swipe([[200, 300, 0], [220, 318, 30], [380, 330, 300]]).closed(), 0, "diagonal");
  assert.equal(swipe([[200, 300, 0], [204, 302, 50]]).closed(), 0, "tap");
  const slow = swipe([[200, 300, 0], [260, 302, 600]]);
  assert.equal(slow.closed(), 0);
  assert.equal(slow.panel.style.transform, "");
  assert.equal(swipe([[200, 300, 0], [380, 302, 300]], "pointercancel").closed(), 0);
  assert.equal(swipe([[200, 300, 0], [380, 302, 300]], "pointerup", { pointerType: "mouse" }).closed(), 0);
});

test("the panel follows the finger, and reduced motion closes it without an animation", () => {
  const it = panelWith(true);
  it.send("pointerdown", 200, 300, 0);
  it.send("pointermove", 290, 300, 100);
  assert.equal(it.panel.style.transform, "translateX(90px)");
  assert.equal(it.panel.style.transition, "");
  it.send("pointermove", 340, 300, 200);
  it.send("pointerup", 340, 300, 210);
  assert.deepEqual([it.closed(), it.waits], [1, [0]]);
});

test("both notification panels use the same swipe and leave vertical scrolling to the browser", () => {
  const read = file => fs.readFileSync(require.resolve("../../public/" + file), "utf8");
  assert.match(read("companion-notifications.js"), /KTCompanion\.swipeToClose\(popup,/);
  assert.match(read("app.js"), /KTCompanion\?\.swipeToClose\?\.\(panel, \(\) => closeNotifications\(/);
  assert.match(read("companion-notifications.css"), /\.shared-notification-popup \{[^}]*touch-action: pan-y/);
  assert.match(read("styles.css"), /\.notification-panel \{[^}]*touch-action: pan-y/);
});
