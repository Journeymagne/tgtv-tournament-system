const test = require("node:test");
const assert = require("node:assert/strict");

const { createRateLimiter } = require("../../src/http/rate-limit");
const { HttpError } = require("../../src/http/io");

test("пропускает попытки в пределах лимита", () => {
  const limiter = createRateLimiter({ windowMs: 1000, max: 3 });
  limiter.check("1.2.3.4");
  limiter.recordFailure("1.2.3.4");
  limiter.check("1.2.3.4");
  limiter.recordFailure("1.2.3.4");
  assert.doesNotThrow(() => limiter.check("1.2.3.4"));
});

test("на превышении бросает 429", () => {
  const limiter = createRateLimiter({ windowMs: 1000, max: 2 });
  limiter.check("1.2.3.4");
  limiter.recordFailure("1.2.3.4");
  limiter.check("1.2.3.4");
  limiter.recordFailure("1.2.3.4");

  assert.throws(
    () => limiter.check("1.2.3.4"),
    (err) => err instanceof HttpError && err.status === 429
  );
});

test("считает каждый ключ отдельно", () => {
  const limiter = createRateLimiter({ windowMs: 1000, max: 1 });
  limiter.check("1.1.1.1");
  limiter.recordFailure("1.1.1.1");
  assert.doesNotThrow(() => limiter.check("2.2.2.2"));
});

test("окно истекает и счётчик сбрасывается", () => {
  let now = 0;
  const limiter = createRateLimiter({ windowMs: 1000, max: 1, clock: () => now });
  limiter.check("1.2.3.4");
  limiter.recordFailure("1.2.3.4");
  assert.throws(() => limiter.check("1.2.3.4"));

  now = 1001;
  assert.doesNotThrow(() => limiter.check("1.2.3.4"));
});

test("пустой ключ не блокирует всех разом", () => {
  const limiter = createRateLimiter({ windowMs: 1000, max: 1 });
  assert.doesNotThrow(() => limiter.check(null));
  limiter.recordFailure(null);
  assert.doesNotThrow(() => limiter.check(null));
});

test("Blocker 1: check() сам по себе не расходует бюджет — только recordFailure", () => {
  const limiter = createRateLimiter({ windowMs: 1000, max: 1 });
  // Calling check() alone, repeatedly, must never trip the limit: only a
  // reported failure may spend budget (a successful attempt costs nothing).
  limiter.check("1.2.3.4");
  limiter.check("1.2.3.4");
  limiter.check("1.2.3.4");
  assert.doesNotThrow(() => limiter.check("1.2.3.4"));

  limiter.recordFailure("1.2.3.4");
  assert.throws(
    () => limiter.check("1.2.3.4"),
    (err) => err instanceof HttpError && err.status === 429
  );
});

test("an exhausted budget says when its oldest counted attempt leaves the window", () => {
  let now = 0;
  const limiter = createRateLimiter({ windowMs: 60000, max: 2, clock: () => now });
  limiter.recordFailure("1.2.3.4");
  now = 20000;
  limiter.recordFailure("1.2.3.4");
  now = 25000;
  assert.throws(() => limiter.check("1.2.3.4"), (err) => err.status === 429 && err.headers["Retry-After"] === "35");
  // A third failure recorded past the limit pushes the wait to the next attempt's exit.
  limiter.recordFailure("1.2.3.4");
  assert.throws(() => limiter.check("1.2.3.4"), (err) => err.headers["Retry-After"] === "55");
  now = 80000;
  assert.doesNotThrow(() => limiter.check("1.2.3.4"));
});

test("every refusal for asking too often carries a whole, positive Retry-After", () => {
  const { rateLimited } = require("../../src/http/io");
  assert.deepEqual(rateLimited("wait", 0.2).headers, { "Retry-After": "1" });
  assert.deepEqual(rateLimited("wait", 9.01, { "Cache-Control": "no-store" }).headers, { "Retry-After": "10", "Cache-Control": "no-store" });
  assert.equal(rateLimited("wait", 3600).status, 429);
  // No source file builds a 429 without it.
  const fs = require("node:fs"), path = require("node:path");
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : entry.name.endsWith(".js") ? [path.join(dir, entry.name)] : []);
  const bare = walk(path.join(__dirname, "../../src")).filter(file => /HttpError\(\s*429/.test(fs.readFileSync(file, "utf8")))
    .map(file => path.basename(file));
  assert.deepEqual(bare, ["io.js"]);
});
