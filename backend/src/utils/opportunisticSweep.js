// Opportunistic sweeping: cron-style jobs run as in-process setInterval, but
// on Render's free tier the service sleeps after ~15 minutes without traffic
// and the intervals simply stop existing. The abandoned-cart and review
// automations then only fire during continuously busy periods — quiet hours
// (exactly when carts get abandoned) never sweep. Any inbound request — a
// customer, the keep-warm ping, a health probe — is proof the process is
// awake, so use it: when a sweeper is overdue, fire it in the background off
// the back of the request. The interval timers stay as the primary mechanism;
// this is the floor that makes the automations real on a sleeping service.

const sweepers = [];
const runningKeys = new Set();

// Shared reentrancy guard — overlapping sweeps double-email customers (two
// concurrent runs pick the same due items before either marks them). Even the
// plain setInterval runners can overlap when a sweep outlives its interval,
// so the interval paths wrap themselves in this same guard.
async function runSweeperGuarded(name, fn) {
  if (runningKeys.has(name)) return false;
  runningKeys.add(name);
  try {
    await fn();
    return true;
  } finally {
    runningKeys.delete(name);
  }
}

function registerOpportunisticSweeper(name, fn, intervalMs) {
  sweepers.push({ name, fn, intervalMs, lastRunAt: 0, running: false });
}

function maybeRunOverdueSweepers(now = Date.now()) {
  for (const sweeper of sweepers) {
    if (sweeper.running) continue;
    if (now - sweeper.lastRunAt < sweeper.intervalMs) continue;
    sweeper.running = true;
    sweeper.lastRunAt = now;
    runSweeperGuarded(sweeper.name, sweeper.fn)
      .catch((error) => console.error(`Opportunistic sweep '${sweeper.name}' failed:`, error))
      .finally(() => { sweeper.running = false; });
  }
}

function opportunisticSweepMiddleware(req, res, next) {
  maybeRunOverdueSweepers();
  next();
}

// Test hook: reset all timers without touching module state shape.
function resetOpportunisticSweepers() {
  for (const sweeper of sweepers) {
    sweeper.lastRunAt = 0;
    sweeper.running = false;
  }
}

module.exports = {
  runSweeperGuarded,
  registerOpportunisticSweeper,
  opportunisticSweepMiddleware,
  maybeRunOverdueSweepers,
  resetOpportunisticSweepers,
};
