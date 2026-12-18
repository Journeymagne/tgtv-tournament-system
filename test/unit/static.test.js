const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const zlib = require("node:zlib");

const { PUBLIC_DIR } = require("../../src/config");
const { resolveStaticPath, sendStatic } = require("../../src/http/static");

test("корень отдаёт главную Companion, турнирная система доступна отдельным разделом", () => {
  assert.equal(resolveStaticPath("/"), path.join(PUBLIC_DIR, "home.html"));
  assert.equal(resolveStaticPath("/tournament/"), path.join(PUBLIC_DIR, "index.html"));
  assert.equal(resolveStaticPath("/studio/"), path.join(PUBLIC_DIR, "studio", "index.html"));
  assert.equal(resolveStaticPath("/rygau"), path.join(PUBLIC_DIR, "rygayu.html"));
  assert.equal(resolveStaticPath("/rygau/"), path.join(PUBLIC_DIR, "rygayu.html"));
});

test("обычный файл разрешается внутри public", () => {
  assert.equal(resolveStaticPath("/app.js"), path.join(PUBLIC_DIR, "app.js"));
});

test("direct team profile URLs and reloads serve the application shell", () => {
  for (const url of ["/teams/amber-guard", "/teams/amber-guard/", "/teams/%D0%B3%D1%80%D0%BE%D0%BC"]) {
    assert.equal(resolveStaticPath(url), path.join(PUBLIC_DIR, "index.html"));
  }
  assert.equal(resolveStaticPath("/teams/%00"), null);
  assert.notEqual(resolveStaticPath("/teams/amber/extra"), path.join(PUBLIC_DIR, "index.html"));
});

test("подкаталог разрешается", () => {
  assert.equal(
    resolveStaticPath("/kill-team-logos/Kasrkin.webp"),
    path.join(PUBLIC_DIR, "kill-team-logos", "Kasrkin.webp")
  );
});

test("percent-encoded имя декодируется", () => {
  assert.equal(
    resolveStaticPath("/kill-team-logos/Death%20Korps.webp"),
    path.join(PUBLIC_DIR, "kill-team-logos", "Death Korps.webp")
  );
});

test("выход вверх по дереву отклоняется", () => {
  assert.equal(resolveStaticPath("/../server.js"), null);
});

test("соседний каталог с тем же префиксом отклоняется", () => {
  assert.equal(resolveStaticPath("/../public-secrets/keys.txt"), null);
});

test("NUL-байт в пути отклоняется, а не передаётся в fs", () => {
  // decodeURIComponent turns %00 into a real NUL character. fs.readFile
  // throws *synchronously* on a path containing a NUL byte (see the
  // sendStatic test below), so resolveStaticPath must reject it up front
  // rather than letting it survive the PUBLIC_PREFIX check.
  assert.equal(resolveStaticPath("/foo%00.png"), null);
  assert.equal(resolveStaticPath("/kill-team-logos/%00/x.png"), null);
});

// --- sendStatic ---------------------------------------------------------
//
// Response mock follows the pattern in test/unit/http-io.test.js, adapted
// with a `whenDone` promise because sendStatic's success/404 paths resolve
// through the real (async) fs.readFile rather than synchronously.

function fakeResponse() {
  let resolveDone;
  const whenDone = new Promise((resolve) => {
    resolveDone = resolve;
  });
  return {
    statusCode: null,
    headers: null,
    payload: null,
    headersSent: false,
    whenDone,
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
      this.headersSent = true;
    },
    end(chunk) {
      this.payload = chunk;
      resolveDone();
    }
  };
}

function fakeRequest(url) {
  return { url, headers: { host: "localhost" } };
}

async function runSendStatic(url) {
  const res = fakeResponse();
  sendStatic(fakeRequest(url), res);
  await res.whenDone;
  return res;
}

test("only the isolated portal help worker can contact a personal HTTPS provider", async () => {
  const worker = await runSendStatic("/portal-help-provider.js");
  assert.equal(worker.statusCode, 200);
  assert.match(worker.headers["Content-Security-Policy"], /default-src 'none'; connect-src https:/);
  for (const page of ["/portal-help.js", "/home.html"]) {
    const response = await runSendStatic(page);
    assert.equal(response.statusCode, 200);
    assert.doesNotMatch(response.headers["Content-Security-Policy"], /connect-src https:/);
  }
});

test("sendStatic отдаёт существующий файл: статус 200, Content-Type из таблицы MIME, security-заголовки", async () => {
  const res = await runSendStatic("/app.js");
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Type"], "application/javascript; charset=utf-8");
  assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(res.headers["X-Frame-Options"], "DENY");
  assert.equal(res.headers["Referrer-Policy"], "no-referrer");
  assert.ok(res.headers["Content-Security-Policy"].includes("script-src 'self'"));
});

test("sendStatic ставит no-store, max-age=0 для .html", async () => {
  const res = await runSendStatic("/");
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Cache-Control"], "no-store, max-age=0");
});

test("sendStatic ставит public, max-age=604800 для файлов не .html", async () => {
  const res = await runSendStatic("/styles.css");
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Cache-Control"], "public, max-age=604800");
});

test("sendStatic отвечает 404 для несуществующего файла и сохраняет security-заголовки", async () => {
  const res = await runSendStatic("/does-not-exist-xyz.png");
  assert.equal(res.statusCode, 404);
  assert.equal(res.payload, "Not found");
  assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(res.headers["X-Frame-Options"], "DENY");
});

test("sendStatic отвечает 403 для пути, выходящего за пределы PUBLIC_DIR, и сохраняет security-заголовки", async () => {
  // A literal "/../server.js" would already be collapsed by `new URL()`
  // before resolveStaticPath ever sees it, so it can't exercise the 403
  // branch through sendStatic's real entry point. An encoded slash inside
  // the first segment survives URL's dot-segment normalization (which only
  // acts on literal "/../"), then decodeURIComponent turns it into a real
  // ".." — this is the realistic way the escape check gets hit in practice.
  const res = await runSendStatic("/..%2fserver.js");
  assert.equal(res.statusCode, 403);
  assert.equal(res.payload, "Forbidden");
  assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(res.headers["X-Frame-Options"], "DENY");
});

test("sendStatic отвечает чистым 403 на NUL-байт в пути вместо падения процесса", async () => {
  const res = await runSendStatic("/foo%00.png");
  assert.equal(res.statusCode, 403);
  assert.equal(res.payload, "Forbidden");
  assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
});

// --- conditional requests and content negotiation ----------------------
//
// The client bundle is ~430 KB of uncompressed JavaScript fetched on every
// cold load, so these two paths carry most of the app's transfer cost.

async function runSendStaticWith(url, headers) {
  const res = fakeResponse();
  sendStatic({ url, headers: { host: "localhost", ...headers } }, res);
  await res.whenDone;
  return res;
}

test("sendStatic отдаёт ETag и отвечает 304 на совпадающий If-None-Match", async () => {
  const first = await runSendStatic("/styles.css");
  assert.equal(first.statusCode, 200);
  assert.match(first.headers.ETag, /^"[0-9a-f]+-[0-9a-f]+"$/);

  const second = await runSendStaticWith("/styles.css", { "if-none-match": first.headers.ETag });
  assert.equal(second.statusCode, 304);
  assert.equal(second.payload, undefined);
  assert.equal(second.headers.ETag, first.headers.ETag);
});

test("sendStatic не отвечает 304 на устаревший If-None-Match", async () => {
  const res = await runSendStaticWith("/styles.css", { "if-none-match": '"deadbeef-1"' });
  assert.equal(res.statusCode, 200);
  assert.ok(res.payload.length > 0);
});

test("sendStatic сжимает текстовые файлы gzip, когда клиент это заявил", async () => {
  const plain = await runSendStatic("/styles.css");
  const gzipped = await runSendStaticWith("/styles.css", { "accept-encoding": "gzip" });
  assert.equal(gzipped.headers["Content-Encoding"], "gzip");
  assert.equal(gzipped.headers.Vary, "Accept-Encoding");
  assert.equal(gzipped.headers["Content-Length"], gzipped.payload.length);
  assert.ok(gzipped.payload.length < plain.payload.length);
  assert.deepEqual(zlib.gunzipSync(gzipped.payload), plain.payload);
});

test("sendStatic предпочитает brotli, когда клиент принимает оба", async () => {
  const plain = await runSendStatic("/styles.css");
  const res = await runSendStaticWith("/styles.css", { "accept-encoding": "gzip, deflate, br" });
  assert.equal(res.headers["Content-Encoding"], "br");
  assert.deepEqual(zlib.brotliDecompressSync(res.payload), plain.payload);
});

test("sendStatic не сжимает, когда клиент не прислал Accept-Encoding", async () => {
  const res = await runSendStatic("/styles.css");
  assert.equal(res.headers["Content-Encoding"], undefined);
});

test("sendStatic не сжимает уже сжатые форматы вроде .png", async () => {
  const res = await runSendStaticWith("/logo.png", { "accept-encoding": "gzip, br" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Encoding"], undefined);
  // Without negotiation there is nothing for a cache to vary on.
  assert.equal(res.headers.Vary, undefined);
});

test("sendStatic помечает immutable только версионированные запросы", async () => {
  const versioned = await runSendStatic("/styles.css?v=20260905-pairing-rules");
  assert.equal(versioned.headers["Cache-Control"], "public, max-age=604800, immutable");

  const bare = await runSendStatic("/styles.css");
  assert.equal(bare.headers["Cache-Control"], "public, max-age=604800");
});

test("sendStatic никогда не кэширует index.html, даже с ?v=", async () => {
  const res = await runSendStatic("/?v=20260905-pairing-rules");
  assert.equal(res.headers["Cache-Control"], "no-store, max-age=0");
});

test("FAQ variants keep separate titles, canonical metadata, ETags and compressed bodies", async () => {
  const tags = new Set();
  for (const path of ["/faq", "/faq/conduct", "/faq/info", "/faq"]) {
    const res = fakeResponse();
    sendStatic({url: path, headers: {host: "ktcompanion.ru", "accept-encoding": "gzip"}}, res);
    await res.whenDone;
    const text = (res.headers["Content-Encoding"] ? zlib.gunzipSync(res.payload) : res.payload).toString();
    const page = Object.values(require("../../public/faq/metadata")).find(p => p.path === path);
    assert.ok(text.includes(`<title>${page.title}</title>`));
    assert.ok(text.includes(`name="description" content="${page.description}"`));
    assert.ok(text.includes(`rel="canonical" href="https://ktcompanion.ru${path}"`));
    assert.ok(text.includes(`property="og:url" content="https://ktcompanion.ru${path}"`));
    tags.add(res.headers.ETag);
  }
  assert.equal(tags.size, 3);
});

test("only personal map libraries opt out of indexing", async () => {
  const library = "/killzone-studio/library.html";
  const mine = await runSendStatic(library + "?scope=mine");
  assert.match(mine.headers["X-Robots-Tag"], /noindex/);
  const open = await runSendStatic(library);
  assert.equal(open.headers["X-Robots-Tag"], undefined);
  assert.ok(open.payload.toString().includes('rel="canonical" href="https://ktcompanion.ru/killzone-studio/library.html"'));
});
