const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
const extract = name => source.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))[0];

function harness(admin = false, { known = true } = {}) {
  const { liveHarness } = require("../helpers/live-refresh");
  const state = { me: admin ? { id: 1, isAdmin: true } : null, publicTournamentDetail: known ? { tournament: { id: 4, slug: "cup" } } : null };
  const feed = { key: "", revision: null }, calls = [];
  let revision = "one", deferred, now = 1_000_000;
  const api = async url => { calls.push(url); return url.includes("/revision") ? { revision, isAdmin: admin } : deferred || { tournament: { id: 4 } }; };
  const fn = new Function("state", "tournamentFeed", "api", "Date", `
    let tournamentRefreshEpoch = 0;
    const loadAdminUi = async () => true;
    ${extract("fetchLiveRefresh")}
    return { fetch: fetchLiveRefresh, write: () => { tournamentRefreshEpoch++; } };
  `)(state, feed, api, { now: () => now });
  const h = liveHarness({ fetch: fn.fetch });
  h.current = { ...h.current, key: "cup:matches", kind: admin ? "adminTournament" : "tournament", id: admin ? (known ? 4 : null) : "cup",
    url: admin ? "/api/admin/tournaments/4" : "/api/tournaments/cup" };
  return { ...h, poll: () => h.controller.run(), write: () => { fn.write(); h.controller.startWrite(); h.controller.endWrite(); },
    changeTarget: () => { h.current = { ...h.current, key: "other:matches" }; },
    block: value => { h.blocked = value; }, doc: h.document, feed, calls, wait: ms => { now += ms; },
    revision: value => { revision = value; }, response: value => { deferred = value; } };
}

test("live tournament views download full data only after a revision changes", async () => {
  for (const admin of [false, true]) {
    const h = harness(admin);
    await h.poll(); await h.poll();
    // The page asks for the revision of its own tournament, not of the whole platform.
    const feed = "/api/tournaments/revision?tournament=4";
    assert.deepEqual(h.calls, [feed, admin ? "/api/admin/tournaments/4" : "/api/tournaments/cup", feed]);
    assert.equal(h.renders.length, 1);
    h.revision("two"); h.response({ tournament: { id: 4, updated: true } }); await h.poll();
    assert.equal(h.renders.length, 2);
  }
});

test("a page that does not know its tournament id yet asks for the platform revision", async () => {
  for (const admin of [false, true]) {
    const h = harness(admin, { known: false });
    await h.poll(); await h.poll();
    assert.deepEqual(h.calls, ["/api/tournaments/revision", admin ? "/api/admin/tournaments/4" : "/api/tournaments/cup", "/api/tournaments/revision"]);
  }
});

test("an unchanged tournament revision is trusted for a minute, then the page is downloaded again", async () => {
  const h = harness();
  const downloads = () => h.calls.filter(url => !url.includes("/revision")).length;
  await h.poll(); h.wait(59_000); await h.poll();
  assert.equal(downloads(), 1);
  // What belongs to the viewer and not to the tournament does not move its revision.
  h.wait(1_001); await h.poll();
  assert.equal(downloads(), 2);
  assert.equal(h.renders.length, 1, "the same data is not rendered again");
  h.wait(30_000); await h.poll();
  assert.equal(downloads(), 2);
});

test("canonical tournament refresh retains manager controls and switches to public data after access is revoked", async () => {
  const state = { me: { id: 2 }, publicTournamentDetail: { tournament: { id: 6, slug: "cup" }, management: true } };
  let permissions = { revision: "one", isAdmin: false, managedTournamentIds: [6], capabilities: { canOpenAdministration: true } };
  const calls = [];
  const fetch = new Function("state", "api", "tournamentFeed", "loadAdminUi",
    `let tournamentRefreshEpoch = 0; ${extract("fetchLiveRefresh")}; return fetchLiveRefresh;`
  )(state, async url => { calls.push(url); return url.includes("/revision") ? permissions : { tournament: { id: 6, slug: "cup" } }; }, {}, async () => true);
  const target = { kind: "tournament", id: "cup", key: "cup:matches", url: "/api/admin/tournaments/6" };
  assert.equal((await fetch(target)).management, true);
  permissions = { revision: "two", isAdmin: false, managedTournamentIds: [], capabilities: {} };
  assert.equal((await fetch(target)).management, false);
  assert.deepEqual(calls, ["/api/tournaments/revision?tournament=6", "/api/admin/tournaments/6", "/api/tournaments/revision?tournament=6", "/api/tournaments/cup"]);
});

test("deferred revision data survives repeated checks and applies once after interaction ends", async () => {
  const h = harness();
  h.block(true); await h.poll(); await h.poll();
  assert.equal(h.renders.length, 0);
  assert.equal(h.calls.filter(url => !url.includes("/revision")).length, 1);
  h.block(false); h.controller.flush();
  assert.equal(h.renders.length, 1);
  h.doc.visibilityState = "hidden";
  const previous = h.calls.length; await h.poll();
  assert.equal(h.calls.length, previous);
});

test("in-flight revision responses cannot overwrite a later edit or target change", async () => {
  for (const change of [h => h.write(), h => h.changeTarget()]) {
    const h = harness();
    let resolve;
    h.response(new Promise(done => { resolve = done; }));
    const pending = h.poll();
    await Promise.resolve(); await Promise.resolve();
    change(h); resolve({ tournament: { id: 4 } }); await pending;
    assert.equal(h.renders.length, 0);
  }
});

test("navigation preserves native new-tab gestures but routes ordinary left clicks inside the app", () => {
  const routes = [];
  let renders = 0;
  const click = new Function("pushAppLocation", "handleHashNavigation", `${extract("handleAppLinkClick")}; return handleAppLinkClick;`)(
    url => routes.push(url), () => { renders += 1; }
  );
  const destination = { href: "/tournament#/administration/people", hasAttribute: name => name === "data-app-route" };
  for (const gesture of [{ button: 1 }, { button: 0, ctrlKey: true }, { button: 0, metaKey: true }, { button: 0, shiftKey: true }]) {
    let prevented = false, stopped = false;
    click({ ...gesture, target: { closest: () => destination }, preventDefault: () => { prevented = true; }, stopImmediatePropagation: () => { stopped = true; } });
    assert.equal(prevented, false); assert.equal(stopped, true);
    assert.equal(routes.length, 0);
    assert.equal(renders, 0);
  }
  let prevented = false;
  click({ button: 0, target: { closest: () => ({ hasAttribute: () => false }) }, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(routes.length, 0, "existing action links keep their own handlers");
  prevented = false;
  click({ button: 0, target: { closest: () => destination }, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(routes, [destination.href]);
  assert.equal(renders, 1);
});

test("new tournament logos preserve proportions within 640 pixels without upscaling", async () => {
  for (const [width, height, expected] of [[1600, 800, [640, 320]], [200, 300, [200, 300]]]) {
    const canvas = { getContext: () => ({ drawImage() {} }) };
    const resize = new Function("t", "loadImage", "document", "canvasToBlob", "blobToDataUrl", `${extract("resizeTournamentLogo")}; return resizeTournamentLogo;`)(
      key => key, async () => ({ naturalWidth: width, naturalHeight: height }), { createElement: () => canvas },
      async (_canvas, type) => { assert.equal(type, "image/webp"); return "blob"; }, async () => "data:image/webp;base64,YQ=="
    );
    assert.equal(await resize({ type: "image/png", size: 100 }), "data:image/webp;base64,YQ==");
    assert.deepEqual([canvas.width, canvas.height], expected);
  }
});
