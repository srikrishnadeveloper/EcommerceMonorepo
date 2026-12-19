/**
 * Opportunistic sweeping — the sleeping-service floor. On Render's free tier
 * the process suspends and setInterval-driven automations silently die; any
 * waking request must then drive overdue work. These tests pin:
 *  1. An overdue sweeper fires exactly once per waking event window.
 *  2. A sweeper inside its interval does NOT fire (no double-processing).
 *  3. Overlapping runs of the same sweeper are impossible — a slow first run
 *     blocks the second trigger entirely (concurrent runs double-email
 *     customers).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  registerOpportunisticSweeper,
  maybeRunOverdueSweepers,
  runSweeperGuarded,
} = require('../src/utils/opportunisticSweep');

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('overdue sweeper fires on wake, then respects its interval', async () => {
  const name = `test-${Date.now()}-a`;
  let runs = 0;
  registerOpportunisticSweeper(name, async () => { runs += 1; }, 1000);

  maybeRunOverdueSweepers();
  await flush(); await flush();
  assert.equal(runs, 1, 'overdue sweeper must fire once on first wake');

  maybeRunOverdueSweepers();
  await flush(); await flush();
  assert.equal(runs, 1, 'sweeper inside its interval must not re-fire');
});

test('overlapping runs of the same sweeper are impossible', async () => {
  let running = 0;
  let maxConcurrent = 0;
  let completions = 0;
  const slow = async () => {
    running += 1;
    maxConcurrent = Math.max(maxConcurrent, running);
    await new Promise((resolve) => setTimeout(resolve, 50));
    running -= 1;
    completions += 1;
  };

  const first = runSweeperGuarded('test-overlap', slow);
  const second = await runSweeperGuarded('test-overlap', slow); // must be refused
  await first;

  assert.equal(second, false, 'concurrent run must be refused');
  assert.equal(maxConcurrent, 1, 'never two concurrent executions');
  assert.equal(completions, 1, 'exactly one execution completed');
});

test('distinct sweepers do not block each other', async () => {
  let a = 0; let b = 0;
  await Promise.all([
    runSweeperGuarded('test-distinct-a', async () => { a += 1; }),
    runSweeperGuarded('test-distinct-b', async () => { b += 1; }),
  ]);
  assert.equal(a, 1);
  assert.equal(b, 1);
});

test('a throwing sweeper releases the guard for future runs', async () => {
  let calls = 0;
  await assert.rejects(runSweeperGuarded('test-thrower', async () => {
    calls += 1;
    throw new Error('boom');
  }));
  const retried = await runSweeperGuarded('test-thrower', async () => { calls += 1; });
  assert.equal(retried, true, 'guard must release after failure — one bad sweep must not permanently jam the job');
  assert.equal(calls, 2);
});
