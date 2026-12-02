/* The test runner must survive a test that holds its worker's event loop for
 * over a minute (GH #281). Such spans are ordinary here: the frontend drives
 * tsgo through TypeScript 7's synchronous API, and many rows run Node or
 * clang through spawnSync, so on a loaded gate machine one test can block
 * its worker for 70s while passing.
 *
 * Vitest 3.2 armed a fixed 60s timer on each worker-to-main RPC. The runner
 * sends a task update as a test starts; when the test then blocked for 60s or
 * more, the timer fired as the span ended, ahead of the reply already queued,
 * and the run exited 1 with "Timeout calling onTaskUpdate" though every test
 * passed. Vitest 4.0 removed the timer (upstream PR 8297, issue 8164).
 *
 * This file makes that span deterministic: one test blocks synchronously for
 * 65s. If a runner with the timer comes back (a downgrade, or upstream
 * reintroducing it), every run that includes this file fails with that error.
 * It sleeps in Atomics.wait rather than spinning, so it holds one worker slot
 * without loading the machine. */
import { expect, test } from "vitest";

const BLOCK_MS = 65_000;

test("a test that blocks its worker synchronously for 65s passes without an RPC timeout", () => {
  const start = performance.now();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, BLOCK_MS);
  expect(performance.now() - start).toBeGreaterThanOrEqual(BLOCK_MS);
});
