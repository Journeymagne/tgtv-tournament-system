const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { buildSites } = require("../../src/domain/sites");
const { rootDocument, siteName, siteOrigin, pageDestination, handleSiteRequest } = require("../../src/http/sites");
const { sessionCookie, clearedSessionCookie, sessionToken } = require("../../src/http/io");
const sites = buildSites("https://ktcompanion.ru");
const request = (host, url = "/", method = "GET") => ({ headers: { host }, url, method });

test("regional origins preserve navigation and reject deceptive hostnames", () => {
  const regional = buildSites("https://ktcompanion.ru", "https://killteamcompanion.com");
  for (const host of ["ktcompanion.ru", "killteamcompanion.com"]) {
    assert.equal(siteOrigin(request(host), regional), "https://" + host);
    assert.equal(pageDestination(request(host, "/studio"), regional), null);
    assert.equal(pageDestination(request(host, "/tournaments/cup/?round=2"), regional), "/tournaments/cup?round=2");
    let source;
    handleSiteRequest(request(host, "/companion-sites.js"), { writeHead() {}, end(value) { source = value; } }, regional);
    const root = { window: {} }; vm.runInNewContext(source, root);
    assert.equal(root.window.KT_SITES.urls.tournament, "https://" + host + "/tournament");
  }
  for (const host of ["killteamcompanion.com.evil.test", "evil.test", "killteamcompanion.com:444", "ktcompanion.ru@evil.test"]) {
    assert.equal(siteOrigin(request(host), regional), null);
    assert.equal(pageDestination(request(host, "/studio"), regional), "https://ktcompanion.ru/studio");
  }
  assert.equal(siteOrigin(undefined, regional), null);
  assert.throws(() => buildSites("", "https://killteamcompanion.com"));
  assert.throws(() => buildSites("https://ktcompanion.ru", "https://killteamcompanion.com/path"));
  assert.throws(() => buildSites("https://ktcompanion.ru", "http://ktcompanion.ru"));
});

test("service paths share a single origin and support ordinary localhost or IP previews", () => {
  assert.equal(sites.urls.tournament, "https://ktcompanion.ru/tournament");
  assert.equal(sites.urls.studio, "https://ktcompanion.ru/studio");
  assert.equal(sites.urls.faq, "https://ktcompanion.ru/faq");
  for (const origin of ["http://localhost:3002", "http://127.0.0.1:3002"]) {
    const local = buildSites(origin);
    assert.equal(local.urls.initiative, origin + "/initiative");
    assert.equal(local.urls.tracker, origin + "/tracker");
  }
  for (const invalid of ["https://ktcompanion.ru/path", "https://user:pass@ktcompanion.ru", "javascript:alert(1)"]) assert.throws(() => buildSites(invalid));
});

test("each service path serves its own entry page without depending on a subdomain", () => {
  for (const host of ["ktcompanion.ru", "127.0.0.1:3002"]) {
    for (const [pathname, document] of [["/", "home.html"], ["/initiative", "killteam-initiative-calculator.html"], ["/tracker", "killteam-activation-tracker.html"], ["/tournament", "index.html"], ["/studio", "studio/index.html"], ["/dice", "dice/index.html"], ["/faq", "faq/index.html"], ["/faq/info", "faq/index.html"], ["/faq/conduct", "faq/index.html"]]) {
      assert.equal(rootDocument(request(host, pathname)), document);
      assert.equal(pageDestination(request(host, pathname), null), null);
    }
  }
  assert.equal(siteName(request("ktcompanion.ru", "/tournaments/cup")), "tournament");
});

test("old paths and service hosts redirect without losing queries or redirecting API writes", () => {
  assert.equal(pageDestination(request("ktcompanion.ru", "/studio/?resume=abc"), sites), "/studio?resume=abc");
  assert.equal(pageDestination(request("ktcompanion.ru", "/faq/index.html?entry=community-018"), sites), "/faq?entry=community-018");
  assert.equal(pageDestination(request("ktcompanion.ru", "/community-faq/conduct/?section=community-002"), sites), "/faq/conduct?section=community-002");
  assert.equal(pageDestination(request("ktcompanion.ru", "/community-faq/info"), sites), "/faq/info");
  assert.equal(pageDestination(request("ktcompanion.ru", "/killteam-activation-tracker.html?q=1"), null), "/tracker?q=1");
  assert.equal(pageDestination(request("rating.ktcompanion.ru"), sites), "https://ktcompanion.ru/tournament");
  assert.equal(pageDestination(request("studio.ktcompanion.ru", "/?resume=abc"), sites), "https://ktcompanion.ru/studio?resume=abc");
  assert.equal(pageDestination(request("rating.ktcompanion.ru", "/tournaments/team-cup?round=2"), sites), "https://ktcompanion.ru/tournaments/team-cup?round=2");
  assert.equal(pageDestination(request("ktcompanion.ru", "/tournaments/team-cup"), sites), null);
  assert.equal(pageDestination(request("ktcompanion.ru", "/studio/model.js"), sites), null);
  assert.equal(pageDestination(request("ktcompanion.ru", "/api/login", "POST"), sites), null);
});

test("uncached page configuration uses clean paths even without environment settings", () => {
  for (const configured of [sites, null]) {
    let status, headers, body;
    assert(handleSiteRequest(request("ktcompanion.ru", "/companion-sites.js?v=test"), {
      writeHead(code, value) { status = code; headers = value; }, end(value) { body = value; }
    }, configured));
    assert.equal(status, 200);
    assert.equal(headers["Cache-Control"], "no-store");
    const root = { window: {} }; vm.runInNewContext(body, root);
    assert.equal(root.window.KT_SITES.subdomains, false);
    assert.deepEqual([...root.window.KT_SITES.hidden], ["killzoneStudio"]);
    assert.equal(root.window.KT_SITES.urls.studio, configured ? "https://ktcompanion.ru/studio" : "/studio");
  }
});

test("login and logout use one host-only cookie across all service paths", () => {
  const cookie = sessionCookie("secret-token", 10000, true);
  assert.match(cookie, /^sid=secret-token;/);
  for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert(cookie.includes(attribute));
  assert(!cookie.includes("Domain="));
  const cleared = clearedSessionCookie(true);
  assert.match(cleared, /^sid=;/);
  assert(cleared.includes("Max-Age=0"));
  assert(cleared.includes("Path=/"));
  assert(!cleared.includes("Domain="));
  assert.equal(sessionToken({ headers: { cookie: "sid=local; kt_sid=old-shared" } }), "local");
  assert.equal(sessionToken({ headers: { cookie: "kt_sid=old-shared" } }), undefined);
});

async function openCompanionShell(location) {
  const source = fs.readFileSync(path.join(__dirname, "../../public/companion-shell.js"), "utf8");
  const events = new EventTarget();
  const root = { URL, URLSearchParams, location, KT_SITES: { subdomains: false, urls: sites.urls, current: "tournament" },
    document: { body: { dataset: { companionSection: "tournament" } }, querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    fetch: async () => ({ ok: true, json: async () => ({ user: { id: 7, name: "User" } }) }),
    CustomEvent: class extends Event { constructor(type, options = {}) { super(type); this.detail = options.detail; } },
    addEventListener: events.addEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events) };
  root.window = root;
  vm.runInNewContext(source, root);
  await root.KTCompanion.ready;
  return root.KTCompanion;
}

test("account links keep one return destination, including for nested bookmarks", async () => {
  const atlas = "https://ktcompanion.ru/killzone-studio/atlas.html?zone=Volkus+2025&map=1#map";
  const shell = await openCompanionShell(new URL(atlas));
  const single = shell.loginUrl();
  assert.equal(new URL(single).searchParams.get("next"), atlas);
  assert.equal(shell.loginUrl(single), single);
  const old = new URL("https://ktcompanion.ru/account/index.html");
  old.searchParams.set("next", single);
  assert.equal(shell.loginUrl(old), single);
  assert.equal(shell.accountReturnUrl(old), atlas);
  assert.equal(shell.loginUrl("/account/"), "https://ktcompanion.ru/account");
  old.searchParams.set("next", "https://example.org/");
  assert.equal(shell.accountReturnUrl(old), null);
});

test("login returns to an exact service origin and rejects external or deceptive destinations", async () => {
  for (const [next, allowed] of [
    ["https://ktcompanion.ru/studio?resume=guest#editor", true],
    ["https://ktcompanion.ru/faq#entry=community-018", true],
    ["https://ktcompanion.ru/faq/conduct", true],
    ["https://ktcompanion.ru/faq/info", true],
    ["https://studio.ktcompanion.ru/", false],
    ["https://ktcompanion.ru/", true],
    ["https://evil.test/", false],
    ["https://studio.ktcompanion.ru.evil.test/", false],
    ["http://studio.ktcompanion.ru/", false],
    ["https://user@studio.ktcompanion.ru/", false],
    ["javascript:alert(1)", false]
  ]) {
    const redirects = [], location = new URL("https://ktcompanion.ru/tournament?next=" + encodeURIComponent(next));
    location.replace = value => redirects.push(value);
    const shell = await openCompanionShell(location);
    assert.equal(shell.returnAfterLogin(), allowed, next);
    assert.equal(redirects.length, allowed ? 1 : 0, next);
  }
});


test("canonical page redirects are permanent and preserve query strings", () => {
  for (const [source, target] of [
    ["/index.html?tab=standings", "/tournament?tab=standings"],
    ["/combat/", "/combat"],
    ["/training/index.html", "/knowthykt"],
    ["/tournaments/cup/?round=2", "/tournaments/cup?round=2"],
    ["/teams/roster/", "/teams/roster"],
    ["/tournaments/?page=2", "/tournaments?page=2"], ["/leagues/", "/leagues"],
    ["/leagues/spring/?track=org", "/leagues/spring?track=org"],
    ["/favicon.ico", "/brand/kt-companion/favicon.ico"]
  ]) {
    let status, headers;
    assert(handleSiteRequest(request("ktcompanion.ru", source), {
      writeHead(code, value) { status = code; headers = value; }, end() {}
    }, sites));
    assert.equal(status, 301);
    assert.equal(headers.Location, target);
    assert.equal(pageDestination(request("ktcompanion.ru", target), sites), null);
  }
});

test("the withdrawn Killzone Studio leads home without being remembered; its files and data stay", () => {
  const visit = (url, method) => {
    let response = null;
    const handled = handleSiteRequest(request("ktcompanion.ru", url, method), { writeHead(status, headers) { response = { status, ...headers }; }, end() {} }, sites);
    return handled && [response.status, response.Location, response["Cache-Control"]];
  };
  for (const url of ["/killzone-studio", "/killzone-studio/", "/killzone-studio/index.html", "/killzone-studio/atlas.html?zone=Volkus", "/killzone-studio/%61tlas.html"]) {
    assert.deepEqual(visit(url), [302, "/", "no-store"], url);
  }
  assert.equal(visit("/api/studio/killzone-maps"), false);
  assert.equal(visit("/studio"), false);
  const home = fs.readFileSync(path.join(__dirname, "../../public/home.html"), "utf8");
  assert.doesNotMatch(home, /killzone-studio|killzoneStudio/i);
});
