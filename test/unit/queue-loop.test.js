const test = require("node:test");
const assert = require("node:assert/strict");
const { startLoop } = require("../../src/notifications/loop");

const settle = () => new Promise(resolve => setImmediate(resolve));
function loop(t, tick, options = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let wake, unsubscribed = false;
  const errors = [];
  const stop = startLoop("test", tick, { channel: "queue", interval: 1000, idle: 30000, onError: error => errors.push(error.message),
    listen: (channel, run) => { assert.equal(channel, "queue"); wake = run; return async () => { unsubscribed = true; }; }, ...options });
  return { stop, errors, wake: () => wake(), unsubscribed: () => unsubscribed, pass: async ms => { t.mock.timers.tick(ms); await settle(); } };
}

test("an empty queue is left alone until the database wakes the worker or the idle check comes", async t => {
  let ticks = 0;
  const worker = loop(t, async () => { ticks += 1; });
  await settle(); assert.equal(ticks, 1);
  await worker.pass(29000); assert.equal(ticks, 1);
  worker.wake(); await settle(); assert.equal(ticks, 2);
  await worker.pass(29999); assert.equal(ticks, 2);
  await worker.pass(1); assert.equal(ticks, 3);
  await worker.stop(); assert.ok(worker.unsubscribed());
  worker.wake(); await worker.pass(60000); assert.equal(ticks, 3);
});

test("unfinished work and failures continue at the working pace", async t => {
  const results = [true, new Error("down"), false];
  let ticks = 0;
  const worker = loop(t, async () => { const result = results[ticks++]; if (result instanceof Error) throw result; return result; });
  await settle(); await worker.pass(1000); assert.equal(ticks, 2);
  assert.deepEqual(worker.errors, ["down"]);
  await worker.pass(1000); assert.equal(ticks, 3);
  await worker.pass(1000); assert.equal(ticks, 3);
  await worker.stop();
});

test("a wake-up during a run is not lost and never starts a second run beside it", async t => {
  let ticks = 0, running = 0, finish;
  const worker = loop(t, async () => { ticks += 1; assert.equal(++running, 1); await new Promise(resolve => { finish = resolve; }); running -= 1; });
  await settle(); worker.wake(); worker.wake(); await settle(); assert.equal(ticks, 1);
  finish(); await settle(); await worker.pass(0); assert.equal(ticks, 2);
  finish(); await settle(); await worker.pass(1000); assert.equal(ticks, 2);
  await worker.stop();
});
