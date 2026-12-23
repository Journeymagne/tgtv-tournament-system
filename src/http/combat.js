const fs = require("node:fs");
const path = require("node:path");
const { ROOT } = require("../config");
const { SECURITY_HEADERS, sendJson, sendText } = require("./io");
const { MIN_COMPRESS_BYTES, negotiateEncoding } = require("./compression");
const { COMPRESSIBLE, loadFile, encodedBody } = require("./static");

const SERVICE_ROOT = path.join(ROOT, "services", "combat-lab");
const BUILD_ROOT = path.join(SERVICE_ROOT, "build-companion");
const BUILD_PREFIX = BUILD_ROOT + path.sep;
// The build names everything under static/ by content hash, so a changed file
// always arrives under a new URL and the old one can be kept by the browser.
const HASHED_PREFIX = path.join(BUILD_ROOT, "static") + path.sep;
const CATALOG_FILE = path.join(SERVICE_ROOT, "public/catalog.json");
const { version: ASSET_VERSION } = require("./shared-assets.json");
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".pdf": "application/pdf", ".woff2": "font/woff2", ".map": "application/json"
};
let catalog;
function getCatalog() {
  if (!catalog) catalog = JSON.parse(fs.readFileSync(CATALOG_FILE, "utf8"));
  return catalog;
}
function buildReady() {
  try {
    return ["index.html", "asset-manifest.json"].every(file => fs.statSync(path.join(BUILD_ROOT, file)).isFile());
  } catch { return false; }
}
function combatSearchHead(source) {
  const title = "Kill Team 2024 Shooting Calculator — Ranged Odds | Companion Combat Lab";
  const description = "Calculate Kill Team 2024 shooting odds. Enter BS, attacks, and weapon rules to get the chance of hits, crits, damage, and kills against any defensive profile.";
  const url = "https://ktcompanion.ru/combat";
  // Keep the initial response useful to crawlers before the React SEO effect runs.
  return source.replace(/https:\/\/ktcalc\.com\//g, "https://ktcompanion.ru/combat/").replace(/"alternateName":\s*"ktcalc"/g, '"alternateName": "Companion Combat Lab"')
    .replace(/<title>[^<]*<\/title>/i, `<title>${title}</title>`)
    .replace(/<meta\b[^>]*(?:name=["'](?:description|twitter:title|twitter:description|twitter:image)["']|property=["']og:(?:title|description|url|site_name|image(?::(?:width|height|alt))?)["'])[^>]*>/gi, "")
    .replace(/<link\b(?=[^>]*rel=["']canonical["'])[^>]*>/gi, "")
    .replace("</head>", `<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta property="og:site_name" content="KT Companion">
<meta property="og:image" content="https://ktcompanion.ru/brand/kt-companion/social.png">
<meta name="twitter:image" content="https://ktcompanion.ru/brand/kt-companion/social.png">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}"></head>`);
}

function companionHtml(source, pathname = "/combat") {
  if (pathname === "/combat" || pathname === "/combat/") source = combatSearchHead(source);
  // Resolve shared chrome on the Companion server so header/account updates
  // apply even when an unchanged calculator build is reused across releases.
  const head = `<script src="/theme-boot.js?v=${ASSET_VERSION}" data-companion-only></script>
<link rel="stylesheet" href="/companion-shell.css?v=${ASSET_VERSION}">
<script src="/companion-sites.js?v=${ASSET_VERSION}" defer></script>
<script src="/companion-i18n.js?v=${ASSET_VERSION}" defer></script>
<script src="/combat/companion-ui.js" defer></script>
<script src="/companion-shell.js?v=${ASSET_VERSION}" defer></script>`;
  return source.replace("<head>", "<head>" + head)
    .replace("<body>", '<body data-companion-section="combat">')
    .replace('<div id="root">', '<div data-companion-nav></div><div id="root">');
}
function sendFile(req, res, filename, missingStatus = 404) {
  fs.stat(filename, (error, stat) => {
    if (error || !stat.isFile()) {
      sendText(res, missingStatus, missingStatus === 503 ? "Калькулятор временно недоступен. Попробуйте позже." : "Not found");
      return;
    }
    if (path.extname(filename) === ".html") {
      fs.readFile(filename, "utf8", (readError, source) => {
        if (readError) { sendText(res, 500, "Server error"); return; }
        const html = companionHtml(source, new URL(req.url, "http://localhost").pathname);
        res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": MIME[".html"], "Content-Length": Buffer.byteLength(html), "Cache-Control": "no-store" });
        res.end(req.method === "HEAD" ? undefined : html);
      });
      return;
    }
    const ext = path.extname(filename);
    const headers = {
      ...SECURITY_HEADERS,
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": filename.startsWith(HASHED_PREFIX) ? "public, max-age=604800, immutable" : "no-cache",
      ETag: `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`
    };
    if (COMPRESSIBLE.has(ext)) { sendCompressible(req, res, filename, headers); return; }
    if (req.headers["if-none-match"] === headers.ETag) { res.writeHead(304, headers); res.end(); return; }
    res.writeHead(200, { ...headers, "Content-Length": stat.size });
    if (req.method === "HEAD") { res.end(); return; }
    const stream = fs.createReadStream(filename);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  });
}
// Scripts, styles and the catalog are megabyte-scale text. They are read and
// compressed once per file version and answered with 304 on revalidation,
// instead of being streamed uncompressed on every visit.
function sendCompressible(req, res, filename, headers) {
  loadFile(filename, (error, entry) => {
    if (error) { sendText(res, 404, "Not found"); return; }
    if (res.headersSent) return;
    headers = { ...headers, ETag: entry.etag };
    if (req.headers["if-none-match"] === entry.etag) { res.writeHead(304, headers); res.end(); return; }
    const canCompress = entry.raw.length >= MIN_COMPRESS_BYTES;
    const encoding = canCompress ? negotiateEncoding(req.headers["accept-encoding"]) : null;
    if (canCompress) headers.Vary = "Accept-Encoding";
    const body = encodedBody(entry, encoding);
    if (encoding && body !== entry.raw) headers["Content-Encoding"] = encoding;
    headers["Content-Length"] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
  });
}
function handleCombatRequest(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (!/^\/combat(?:\/|$)/.test(url.pathname)) return false;
  if (!["GET", "HEAD"].includes(req.method)) {
    sendText(res, 405, "Method not allowed", { Allow: "GET, HEAD" });
    return true;
  }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname.slice("/combat".length) || "/"); }
  catch { sendText(res, 400, "Bad request"); return true; }
  if (pathname.includes("\0")) { sendText(res, 400, "Bad request"); return true; }
  // The upstream standalone crawler files describe a different host.
  if (pathname === "/robots.txt" || pathname === "/sitemap.xml") {
    sendText(res, 404, "Not found");
    return true;
  }
  if (pathname === "/api/health") {
    const ready = buildReady();
    sendJson(res, ready ? 200 : 503, { status: ready ? "ok" : "unavailable", buildReady: ready, service: "Companion Combat Lab", snapshot: "2026-09-25", ...getCatalog().counts });
    return true;
  }
  if (pathname === "/api/catalog") { sendFile(req, res, CATALOG_FILE); return true; }
  if (pathname.startsWith("/api/")) { sendText(res, 404, "Not found"); return true; }
  const pdf = /^\/library\/([a-z0-9-]+)\.pdf$/.exec(pathname);
  if (pdf) {
    const library = process.env.COMBAT_REFERENCE_DIR;
    if (!library || !getCatalog().teams.some(team => team.id === pdf[1])) sendText(res, 404, "Source PDF unavailable");
    else sendFile(req, res, path.join(library, "pdfs/team-rules", pdf[1] + ".pdf"));
    return true;
  }
  const filename = path.resolve(BUILD_ROOT, "." + pathname);
  if (filename !== BUILD_ROOT && !filename.startsWith(BUILD_PREFIX)) { sendText(res, 403, "Forbidden"); return true; }
  fs.stat(filename, (error, stat) => {
    if (!error && stat.isFile()) sendFile(req, res, filename);
    else if (!path.extname(pathname)) sendFile(req, res, path.join(BUILD_ROOT, "index.html"), 503);
    else sendText(res, 404, "Not found");
  });
  return true;
}
module.exports = { handleCombatRequest, companionHtml, sendFile };
