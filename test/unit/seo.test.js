const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  handleSeoRequest,
  metaDescription,
  robotsTxt,
  sitemapXml,
  tournamentPublicUrl,
  tournamentSlugFromPath
} = require("../../src/http/seo");

test("direct public tournament pages load data and translations before the app", async () => {
  let html = "";
  let status;
  const handled = await handleSeoRequest(
    { method: "GET", url: "/tournaments/team-cup", headers: { host: "127.0.0.1:3000" } },
    { writeHead: (value) => { status = value; }, end: (value) => { html = value; } },
    { withClient: (fn) => fn({ query: async () => ({ rows: [{ id: 1, slug: "team-cup", status: "in_progress", name: "Team Cup" }] }) }) }
  );
  assert.equal(handled, true);
  assert.equal(status, 200);
  assert.doesNotMatch(html, /aria-label="Breadcrumb"/);
  // Keep breadcrumb metadata outside the app's replaceable DOM without
  // rendering a second, stale navigation row above the interactive interface.
  const head = html.slice(0, html.indexOf('</head>'));
  const schemas = [...head.matchAll(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/g)].map(match => JSON.parse(match[1]));
  const breadcrumb = schemas.find(schema => schema['@type'] === 'BreadcrumbList');
  assert.deepEqual(breadcrumb.itemListElement.map(item => item.position), [1, 2, 3]);
  assert.equal(breadcrumb.itemListElement[2].name, 'Team Cup');
  assert.ok(breadcrumb.itemListElement[2].item.endsWith('/tournaments/team-cup'));
  assert.match(html, /"@type":"SportsEvent"/);
  const scripts = [...html.matchAll(/<script src="\/([^?]+)\?[^\"]+" defer><\/script>/g)].map((match) => match[1]);
  assert.deepEqual(scripts, ["custom-kill-teams.js", "entity-links.js", "team-picker.js", "opponent-picker.js", "companion-sites.js", "companion-i18n.js", "companion-shell.js", "maps/catalog-data.js", "map-catalog.js", "map-catalog-ui.js", "approved-ops-2026/manifest.js", "approved-ops-2026/archetypes.js", "approved-ops-2026/match.js", "match-rules.js", "game-data.js", "team-totals.js", "i18n.js", "live-refresh.js", "pairing-warnings.js", "tournament-tables.js", "table-layout.js", "tournament-results.js", "training/journey-ui.js", "telegram-account.js", "steam-account.js", "resource-quotas.js", "pairing-instructions.js", "history/season-ui.js", "app.js"]);
  assert.match(html, /href="\/tournament-results\.css\?v=[^"]+"/);
  assert.ok(html.indexOf('tournament-results.js') < html.indexOf('/app.js'));
  assert.match(html, /<link rel="stylesheet" href="\/training\/journey-shared\.css\?v=[^"]+">/);

  // The dictionaries are no longer in this list: theme-boot.js runs first,
  // parser-blocking, and writes a tag for the one locale the visitor is in.
  // Losing it here would mean the app renders raw translation keys.
  assert.match(html, /<script src="\/theme-boot\.js\?[^"]+"><\/script>/);
  assert.ok(html.indexOf("theme-boot.js") < html.indexOf("app.js"));
  assert.ok(html.includes('/app-loading.css?v='));
  assert.match(html, /<div id="app" class="app-shell">\s*<script src="\/app-loading\.js\?[^"]+"><\/script>\s*<main class="public-tournament-layout">/);
  assert.doesNotMatch(html, /i18n\/(en|ru)\.js/);
  const home = fs.readFileSync(path.join(__dirname, "../../public/index.html"), "utf8");
  const gameData = html.match(/\/game-data\.js\?v=[^"]+/)[0];
  assert.ok(home.includes(gameData), "all tournament pages share the same season definitions");

  // Visitors enter through tournament and team links as often as through the
  // application document, so the bell and the profile scripts belong here too.
  const controls = source => source.match(/<div class="floating-controls">[\s\S]*?data-notification-panel hidden><\/section>\s*<\/div>\s*<\/div>/g);
  assert.deepEqual(controls(html), controls(home));
  const bodyScripts = source => [...source.slice(source.indexOf("<body")).matchAll(/<script src="\/([^?]+)\?[^"]+" defer>/g)].map(match => match[1]);
  assert.deepEqual(bodyScripts(html), bodyScripts(home).filter(file => file !== "exodite-runner.js"), "only the easter egg stays out");
});

test("first paint respects the tournament locale and labels the start time in UTC", async () => {
  const row = { id: 1, slug: "apex", name: "APEX", status: "registration_closed", format: "swiss",
    starts_at: "2026-11-28T08:00:00Z", registration_limit: 40, custom_allowed: true };
  for (const [cookie, locale, statusLabel] of [
    ["", "ru", "Регистрация закрыта"],
    ["sid=abc; tgtv-locale=en", "en", "Registration closed"]
  ]) {
    let html;
    await handleSeoRequest(
      { method: "GET", url: "/tournaments/apex", headers: { host: "localhost", cookie } },
      { writeHead() {}, end(value) { html = value; } },
      { withClient: fn => fn({ query: async () => ({ rows: [row] }) }) }
    );
    assert.ok(html.includes(`<html lang="${locale}">`));
    const body = html.slice(html.indexOf("<body"));
    assert.ok(body.includes(statusLabel));
    assert.ok(body.includes(locale === "en" ? "Custom Allowed" : "Разрешены кастомные команды"));
    assert.match(body, /08:00.*UTC/);
    assert.doesNotMatch(body, /T08:00|Kill Team rankings/);
    assert.match(html, /"startDate":"2026-11-28T08:00:00.000Z"/);
  }
});

test("the direct tournament page shows the calendar fee and local date before scripts load", async () => {
  const row = { id: 1, slug: "night", name: "Night", status: "registration_open", format: "swiss",
    venue_mode: "irl", faction_count: 2, classified_only: true, starts_at: "2026-12-31T21:30:00Z", calendar_info: { timeZone: "Europe/Moscow", entryFee: 900 } };
  let html;
  await handleSeoRequest(
    { method: "GET", url: "/tournaments/night", headers: { host: "localhost" } },
    { writeHead() {}, end(value) { html = value; } },
    { withClient: fn => fn({ query: async () => ({ rows: [row] }) }) }
  );
  assert.match(html, /1 янв.*2027.*00:30/);
  assert.match(html, /900\s*₽/);
  assert.equal(html.match(/data-classified-help/g)?.length, 1);
  assert.match(html, /<dt>Формат<\/dt>\s*<dd>Швейцарка<\/dd>/);
  assert.match(html, /<dt>Фракций на игрока<\/dt>\s*<dd>2\s*<button[^>]*data-classified-help/);
});

test("direct draft links show private tournament details only to its managers", async (t) => {
  const row = { id: 7, slug: "private-draft", status: "draft", name: "Unpublished cup" };
  const withClient = (fn) => fn({ query: async () => ({ rows: [row] }) });
  let viewer;
  const loadUser = t.mock.method(require("../../src/api/auth"), "loadUserFromRequest", async () => viewer);
  async function visit(cookie) {
    const result = {};
    await handleSeoRequest(
      { method: "GET", url: "/tournaments/private-draft", headers: { host: "localhost", cookie } },
      {
        writeHead(status, headers) { Object.assign(result, { status, headers }); },
        end(html) { result.html = html; }
      },
      { withClient }
    );
    return result;
  }
  const guest = await visit();
  assert.equal(guest.status, 404);
  assert.doesNotMatch(guest.html, /Unpublished cup/);
  assert.equal(loadUser.mock.callCount(), 0);
  viewer = { id: 3, managedTournamentIds: [8] };
  const otherManager = await visit("sid=example");
  assert.equal(otherManager.status, 404);
  assert.doesNotMatch(otherManager.html, /Unpublished cup/);
  viewer.managedTournamentIds = [7];
  const organizer = await visit("sid=example");
  assert.equal(organizer.status, 200);
  assert.equal(organizer.headers["Cache-Control"], "private, no-store");
  assert.match(organizer.html, /Unpublished cup/);
  assert.match(organizer.html, /content="noindex, nofollow"/);
  row.status = "registration_open";
  for (const cookie of ["", "sid=example"]) {
    const published = await visit(cookie);
    assert.equal(published.status, 200);
    assert.match(published.html, /content="index, follow"/);
    assert.doesNotMatch(published.html, /noindex/);
    assert.equal(published.headers["Cache-Control"], "no-store, max-age=0");
  }
});

test("tournamentSlugFromPath accepts clean public tournament URLs", () => {
  assert.equal(tournamentSlugFromPath("/tournaments/tgtv-open"), "tgtv-open");
  assert.equal(tournamentSlugFromPath("/tournaments/tgtv%20open"), "tgtv open");
});

test("tournamentSlugFromPath rejects non-public tournament URLs", () => {
  assert.equal(tournamentSlugFromPath("/tournaments"), "");
  assert.equal(tournamentSlugFromPath("/tournaments/admin"), "");
  assert.equal(tournamentSlugFromPath("/tournaments/admin/1"), "");
  assert.equal(tournamentSlugFromPath("/games"), "");
});

test("robotsTxt points crawlers at the sitemap", () => {
  assert.equal(
    robotsTxt("https://rating.ktcompanion.ru"),
    "User-agent: *\nAllow: /\n\nSitemap: https://rating.ktcompanion.ru/sitemap.xml\n"
  );
});

test("sitemapXml includes root and published tournament URLs", () => {
  const xml = sitemapXml("https://rating.ktcompanion.ru", [
    {
      slug: "rumble-open", status: "registration_open",
      completedAt: null,
      publishedAt: "2026-08-08T10:00:00.000Z",
      createdAt: "2026-08-07T10:00:00.000Z"
    }
  ]);
  assert.match(xml, /<loc>https:\/\/rating\.ktcompanion\.ru\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/rating\.ktcompanion\.ru\/tournaments\/rumble-open<\/loc>/);
  assert.match(xml, /<lastmod>2026-08-08T10:00:00.000Z<\/lastmod>/);
});

test("tournamentPublicUrl builds clean canonical URLs", () => {
  assert.equal(
    tournamentPublicUrl("https://rating.ktcompanion.ru", { slug: "rumble open" }),
    "https://rating.ktcompanion.ru/tournaments/rumble%20open"
  );
});

test("metaDescription strips markdown and truncates long text", () => {
  const text = metaDescription("# Header\n[Link](https://example.com) " + "x".repeat(200));
  assert.equal(text.startsWith("Header Link "), true);
  assert.equal(text.length, 155);
});

// seo.js builds its own HTML shell for crawlable routes, so it carries a second
// copy of the application asset version. Shared CSS/chrome use their generated
// content version instead. When application versions drift, a visitor who lands on a
// tournament page gets a different app.js than one who lands on "/" -- and a
// released fix silently fails to reach the first of them.
test("the server-rendered shell serves the same asset version as index.html", () => {
  const seoSource = fs.readFileSync(path.join(__dirname, "../../src/http/seo.js"), "utf8");
  const indexSource = fs.readFileSync(path.join(__dirname, "../../public/index.html"), "utf8");
  const seoVersion = seoSource.match(/ASSET_VERSION = "([^"]+)"/)?.[1];
  assert.ok(seoVersion, "seo.js no longer declares ASSET_VERSION");
  assert.ok(seoSource.includes('"pairing-instructions.js", "history/season-ui.js", "app.js"'), "pairing instructions and season controls must load before the app on crawlable routes");
  const indexVersions = [...indexSource.matchAll(/\/(?:app\.js|app-loading\.(?:css|js)|map-catalog-ui\.css)\?v=([^"]+)/g)]
    .map((match) => match[1]);
  assert.ok(indexVersions.length >= 2, "index.html no longer versions its own scripts and stylesheet");
  assert.deepEqual([...new Set(indexVersions)], [seoVersion]);
  for (const asset of ["history/season.css", "history/season-ui.js"]) {
    assert.ok(indexSource.includes("/" + asset + "?v=" + seoVersion));
    assert.ok(seoSource.includes('"' + asset + '"') || seoSource.includes("/" + asset + "?v=${ASSET_VERSION}"));
  }
  for (const ext of ["css", "js"]) {
    const file = "/app-loading." + ext + "?v=";
    assert.ok(indexSource.includes(file + seoVersion));
    assert.ok(seoSource.includes(file + '${ASSET_VERSION}'));
  }
  const { version } = require('../../src/http/shared-assets.json');
  for (const file of ['theme-boot.js', 'styles.css', 'companion-shell.css', 'companion-shell.js']) {
    assert.ok(indexSource.includes(`/${file}?v=${version}`), `${file} must use the shared asset version`);
    assert.ok(seoSource.includes(`/${file}?v=\${SHARED_ASSET_VERSION}`), `${file} must share its version with static pages`);
  }
});

// admin.js and documentation.css are deliberately absent from both shells: they
// are fetched at runtime, by administrators and by documentation readers
// respectively. Listing either one here would put them back on every visit.
test("the on-demand bundles are not linked from any first-paint shell", () => {
  const indexSource = fs.readFileSync(path.join(__dirname, "../../public/index.html"), "utf8");
  const seoSource = fs.readFileSync(path.join(__dirname, "../../src/http/seo.js"), "utf8");
  for (const asset of ["admin.js", "documentation.js", "documentation.css"]) {
    assert.ok(!indexSource.includes(asset), `index.html must not preload ${asset}`);
    assert.ok(!seoSource.includes(`/${asset}`), `the server-rendered shell must not preload ${asset}`);
  }
});


test("sitemap lists all Companion sections once using canonical paths", () => {
  const xml = sitemapXml("https://ktcompanion.ru", []);
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  assert.deepEqual(urls, ["/", "/tournament", "/initiative", "/tracker", "/studio", "/dice", "/faq", "/combat", "/knowthykt", "/tierlist",
    "/faq/info", "/faq/conduct", "/leagues", "/tournaments"].map(path => "https://ktcompanion.ru" + path));
  assert.equal(new Set(urls).size, urls.length);
});

test("only published statuses count towards sitemap pagination and lastmod tracks public changes", () => {
  const origin = "https://ktcompanion.ru";
  const events = Array.from({ length: 20 }, (_, i) => ({ slug: "cup-" + i, status: "completed" }));
  events.push({ slug: "private", status: "draft" }, { slug: "unknown" });
  const first = sitemapXml(origin, events);
  assert.doesNotMatch(first, /private|unknown|page=2|<lastmod>/);
  const publicCup = { slug: "live", status: "in_progress", publishedAt: "2026-12-01",
    startedAt: "2026-12-08", updatedAt: "2026-12-17" };
  const xml = sitemapXml(origin, [...events, publicCup], {
    teams: Array.from({ length: 201 }, (_, i) => ({ slug: "club-" + i })),
    leagues: [{ slug: "spring" }]
  });
  for (const path of ["/tournaments?page=2", "/teams/club-200", "/leagues/spring", "/tournaments/live"]) {
    assert.ok(xml.includes(`<loc>${origin}${path}</loc>`));
  }
  assert.match(xml, /<lastmod>2026-12-08T00:00:00.000Z<\/lastmod>/);
  assert.doesNotMatch(xml, /2026-12-17|scope=mine|\/account|\/miniapp/);
  const changed = sitemapXml(origin, [{ ...publicCup, status: "cancelled", cancelledAt: "2026-12-09", publicEditAt: "2026-12-11" }]);
  assert.match(changed, /<lastmod>2026-12-11T/);
});

test("tournament slugs avoid collisions with both HTML and API endpoints", async () => {
  const { tournamentSlug, uniqueSlug } = require("../../src/domain/tournaments/slug");
  for (const value of ["admin", "revision", "approved-kill-teams"]) {
    assert.equal(await tournamentSlug(value.toUpperCase(), async candidate => candidate === value + "-2"), value + "-3");
    assert.equal(await uniqueSlug(value, async () => false), value);
  }
});

async function visit(url, query, cookie = "") {
  const response = {};
  const handled = await handleSeoRequest({ method: "GET", url, headers: { host: "ktcompanion.ru", cookie } },
    { writeHead(code, headers) { Object.assign(response, {code, headers}); }, end(html) { response.html = html; } },
    { withClient: fn => fn({ query }) });
  assert.ok(handled);
  return response;
}

test("unknown records return 404, database errors propagate and never masquerade as missing pages", async () => {
  for (const url of ["/teams/missing", "/leagues/missing", "/tournaments/missing"]) {
    const { code, html } = await visit(url, async () => ({ rows: [] }));
    assert.equal(code, 404);
    assert.match(html, /content="noindex, follow"/);
    await assert.rejects(visit(url, async () => { throw Error("database offline"); }), /database offline/);
  }
  for (const url of ["/tournaments?page=0", "/tournaments?page=abc", "/teams/%00", "/leagues/%2F"]) {
    assert.equal((await visit(url, () => assert.fail("no query required"))).code, 404);
  }
});

test("the archive is served inside the tournament app and shared records carry their own title", async () => {
  const names = { "tg-cup": "Cup <1>" };
  const query = async (_sql, [key]) => ({ rows: names[key] ? [{ name: names[key] }] : [] });
  for (const [url, canonical, title] of [
    ["/history/", "/history/", "Архив турниров"],
    ["/history", "/history/", "Архив турниров"],
    ["/history/?event=tg-cup&focus=p-1", "/history/?event=tg-cup", "Cup &lt;1&gt;"],
    // The visitor may still see a pending record as an administrator, so the page loads the app.
    ["/history/?event=pending", "/history/", "Архив турниров"]
  ]) {
    const { code, html } = await visit(url, query);
    assert.equal(code, 200);
    assert.ok(html.includes(`<title>${title} | KT Companion</title>`), url);
    assert.ok(html.includes(`<link rel="canonical" href="http://ktcompanion.ru${canonical}">`) ||
      html.includes(`<link rel="canonical" href="https://ktcompanion.ru${canonical}">`), url);
    assert.match(html, /<div id="app" class="app-shell">/);
    assert.match(html, /<script src="\/app\.js\?/);
  }
});

test("public events use localized fallbacks, published venues and the actual provider", async () => {
  const event = { name: "December Cup", slug: "cup", status: "registration_open", venue_mode: "irl",
    starts_at: "2026-12-20T09:00:00Z", venue_address: "Club <Arena>", format: "swiss", provider_id: 7 };
  const query = async sql => ({ rows: [sql.includes("tournament_providers") ? { provider: { name: "Club 7" } } : { ...event }] });
  const {html} = await visit("/tournaments/cup", query);
  const schemas = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  assert.match(schemas[0].description, /December Cup.*декабря.*Регистрация открыта.*Club/);
  assert.equal(schemas[0].organizer.name, "Club 7");
  assert.equal(schemas[0].location.address.streetAddress, "Club <Arena>");
  assert.equal(schemas[1].itemListElement[1].item, "https://ktcompanion.ru/tournaments");
  assert.match(html, /<dd>Club &lt;Arena&gt;<\/dd>/);
  event.venue_mode = "tts";
  event.provider_id = null;
  const online = await visit("/tournaments/cup", query, "tgtv-locale=en");
  assert.match(online.html, /December Cup.*Registration open.*Tabletop Simulator/);
  assert.doesNotMatch(online.html, /"location"|"organizer"|Arena/);
});
