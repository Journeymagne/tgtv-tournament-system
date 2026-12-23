const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { sendFile } = require("../../src/http/combat");

function request(filename, headers = {}, method = "GET") {
  return new Promise((resolve) => {
    const response = {
      headersSent: false,
      writeHead(status, sent) { this.status = status; this.headers = sent; this.headersSent = true; },
      end(body) { resolve({ status: this.status, headers: this.headers, body }); }
    };
    sendFile({ method, url: "/combat/static/js/main.js", headers }, response, filename);
  });
}

test("Combat Lab text assets are compressed once, validated by ETag and answered with 304", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "combat-assets-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "main.js");
  const source = "const answer = 42;\n".repeat(400);
  fs.writeFileSync(filename, source);

  const plain = await request(filename);
  assert.equal(plain.status, 200);
  assert.equal(plain.body.toString(), source);
  assert.equal(plain.headers["Content-Encoding"], undefined);
  assert.equal(plain.headers.Vary, "Accept-Encoding");
  assert.equal(plain.headers["Cache-Control"], "no-cache");
  assert.match(plain.headers.ETag, /^"[0-9a-f]+-[0-9a-f]+"$/);

  const brotli = await request(filename, { "accept-encoding": "gzip, br" });
  assert.equal(brotli.headers["Content-Encoding"], "br");
  assert.equal(brotli.headers["Content-Length"], brotli.body.length);
  assert.ok(brotli.body.length < source.length / 4);
  assert.equal(zlib.brotliDecompressSync(brotli.body).toString(), source);
  assert.equal((await request(filename, { "accept-encoding": "br" })).body, brotli.body, "compressed bytes are reused");

  const gzip = await request(filename, { "accept-encoding": "gzip" });
  assert.equal(zlib.gunzipSync(gzip.body).toString(), source);

  const unchanged = await request(filename, { "if-none-match": plain.headers.ETag, "accept-encoding": "br" });
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.body, undefined);

  const head = await request(filename, { "accept-encoding": "br" }, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.body, undefined);
  assert.equal(head.headers["Content-Length"], brotli.body.length);
});

test("Combat Lab binary assets keep streaming but gain an ETag", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "combat-assets-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "logo.png");
  fs.writeFileSync(filename, Buffer.alloc(2048, 7));

  const head = await request(filename, { "accept-encoding": "br" }, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.headers["Content-Length"], 2048);
  assert.equal(head.headers["Content-Encoding"], undefined);
  const unchanged = await request(filename, { "if-none-match": head.headers.ETag });
  assert.equal(unchanged.status, 304);
});

test("a missing Combat Lab file still answers 404", async () => {
  const missing = await new Promise((resolve) => {
    const response = { headersSent: false, writeHead(status) { this.status = status; }, end() { resolve(this.status); } };
    sendFile({ method: "GET", url: "/combat/x.js", headers: {} }, response, path.join(os.tmpdir(), "combat-missing-file.js"));
  });
  assert.equal(missing, 404);
});
