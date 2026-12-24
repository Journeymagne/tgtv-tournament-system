const { logError } = require('../http/logger');
const wakeups = require('../db/wakeups');

// Runs `tick` when the database reports new work on `channel`. A tick that
// returns true has more to do and runs again after `interval`, as does one that
// failed. The `idle` check covers a wake-up lost with a broken connection.
function startLoop(name, tick, { channel, interval = 1000, idle = 30000, onError = error => logError(name, error), listen = wakeups.subscribe }) {
  let stopped = false, running = null, again = false, timer = null;
  const run = () => {
    if (stopped) return;
    if (running) { again = true; return; }
    clearTimeout(timer); again = false;
    let more = true;
    running = Promise.resolve().then(tick).then(result => { more = result === true; }, error => { if (!stopped) onError(error); }).finally(() => {
      running = null;
      if (stopped) return;
      timer = setTimeout(run, again ? 0 : more ? interval : idle); timer.unref();
    });
  };
  const unsubscribe = listen(channel, run);
  run();
  return async () => { stopped = true; clearTimeout(timer); await Promise.all([running, unsubscribe()]); };
}
module.exports = { startLoop };
