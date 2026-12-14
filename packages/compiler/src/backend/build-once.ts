/* One build per cache directory, however many callers ask for it at once.
 *
 * A cached build (the vendored OpenSSL archive: about 1100 TUs) is costly
 * enough that two concurrent builds of the same thing are a failure in their
 * own right: on a 4-vCPU CI runner two test workers each building OpenSSL
 * took 294 s, past the test's timeout. buildOnce gives every caller of the
 * same cache directory one build:
 *
 * - in one process, concurrent callers share the in-flight build's promise
 *   (dropped once it settles, so a failed build is retried and a deleted
 *   cache is rebuilt);
 * - across processes, the builder holds a lock file beside the cache
 *   directory, and the others wait for it to go, then find the result.
 *
 * The lock is an optimisation, never what keeps the cache sound: the builds
 * themselves publish by an atomic rename of a private directory and accept
 * only a whole result (openssl-build.ts, #323). So every way out of the lock
 * fails open to a duplicate build, never to a wrong one: a waiter that has
 * waited `maxWaitMs` builds anyway, and a lock that cannot be created (a
 * read-only cache root, say) builds without one.
 *
 * The lock file: `<dir>.lock`, holding a JSON record (a random token, the
 * pid, the pid's start time where the OS reports it, the host name). It is
 * written whole to a private temp file and then hard-linked into place:
 * link(2) fails if the lock exists (the same exclusivity as O_EXCL), and the
 * lock is never seen half-written, so an unreadable record really is junk.
 *
 * A stale lock (its holder crashed) is taken over: a record on this host
 * whose pid is gone, or whose pid now names a different process (its start
 * time differs: the pid was reused), or a record that cannot be read. A
 * lock from another host (a shared cache over NFS) is never judged stale:
 * its pid means nothing here, so a waiter waits it out to `maxWaitMs`.
 * The takeover is rename-then-verify, so two waiters taking over the same
 * stale lock cannot remove each other's fresh one: a waiter renames the
 * lock to a private name and reads what it moved; when that is the stale
 * record it read before, it deletes it, and otherwise (another waiter took
 * over first and its fresh lock is what moved) it links that lock back. */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { link, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { hostname } from "node:os";

export interface BuildOnceOptions {
  /** the cache directory the build publishes; the in-process memo's key,
   * and the lock is `${dir}.lock` */
  dir: string;
  /** true when `dir` holds a whole, usable result */
  isDone: () => Promise<boolean>;
  /** builds and publishes `dir` (atomically: see the header) */
  build: () => Promise<void>;
  /** how long a waiter waits for a live holder before building anyway
   * (default 60 minutes: a cold OpenSSL build on 2 cores is ~10) */
  maxWaitMs?: number;
  /** how often a waiter looks at the lock (default 1 s) */
  pollMs?: number;
}

const inFlight = new Map<string, Promise<void>>();

/** Resolves once `dir` holds a whole result, building it at most once
 * among all concurrent callers (in this process and others). Rejects with
 * the build's own error when this caller's build failed. */
export function buildOnce(opts: BuildOnceOptions): Promise<void> {
  const running = inFlight.get(opts.dir);
  if (running !== undefined) return running;
  const p = buildLocked(opts).finally(() => inFlight.delete(opts.dir));
  inFlight.set(opts.dir, p);
  return p;
}

async function buildLocked(opts: BuildOnceOptions): Promise<void> {
  if (await opts.isDone()) return;
  const lock = await acquireLock(`${opts.dir}.lock`, opts.maxWaitMs ?? 60 * 60_000, opts.pollMs ?? 1000, opts.isDone);
  try {
    // another process may have built it while this one waited
    if (lock !== "done" && !(await opts.isDone())) await opts.build();
  } finally {
    if (lock !== "done") await lock.release();
  }
}

interface LockRecord {
  token: string;
  pid: number;
  start: string | null;
  host: string;
}

interface HeldLock {
  release: () => Promise<void>;
}

/** The pid's start time as the kernel records it (Linux: /proc/<pid>/stat
 * field 22, clock ticks since boot); null where there is no /proc. With the
 * pid it names one process for good: a reused pid has a later start. */
export function processStart(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // the command name (field 2) is parenthesised and may hold spaces
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
  } catch {
    return null;
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the pid exists, owned by another user
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** true when the record's holder is certainly gone (see the header) */
export function isStaleRecord(rec: LockRecord | null): boolean {
  if (rec === null) return true;
  if (rec.host !== hostname()) return false;
  if (!pidAlive(rec.pid)) return true;
  if (rec.start === null) return false;
  const now = processStart(rec.pid);
  return now !== null && now !== rec.start;
}

async function readRecord(path: string): Promise<LockRecord | null | "gone"> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? "gone" : null;
  }
  try {
    const r = JSON.parse(text) as Partial<LockRecord>;
    return typeof r.token === "string" && typeof r.pid === "number" && typeof r.host === "string"
      ? { token: r.token, pid: r.pid, start: typeof r.start === "string" ? r.start : null, host: r.host }
      : null;
  } catch {
    return null;
  }
}

const errCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException).code;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const unlinkQuiet = (p: string): Promise<void> => unlink(p).catch(() => undefined);

/** "won" when this call created the lock; "taken" when a lock is there;
 * "error" when the lock cannot be created at all. */
async function tryCreate(path: string, rec: LockRecord): Promise<"won" | "taken" | "error"> {
  const tmp = `${path}.${rec.token}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(rec));
    await link(tmp, path);
    return "won";
  } catch (err) {
    return errCode(err) === "EEXIST" ? "taken" : "error";
  } finally {
    await unlinkQuiet(tmp);
  }
}

/** Removes the lock at `path` only if it still holds `stale` (see the
 * header's rename-then-verify). */
async function takeOver(path: string, stale: LockRecord | null): Promise<void> {
  const moved = `${path}.${randomBytes(8).toString("hex")}.takeover`;
  try {
    await rename(path, moved);
  } catch {
    return; // another waiter moved it first
  }
  const got = await readRecord(moved);
  const same = got === "gone" || (got === null ? stale === null : stale !== null && got.token === stale.token);
  if (!same) {
    // a fresh lock taken between the read and the rename: put it back
    // (link fails if yet another one is there now; then both proceed and
    // the build is duplicated, never corrupted)
    await link(moved, path).catch(() => undefined);
  }
  await unlinkQuiet(moved);
}

async function acquireLock(path: string, maxWaitMs: number, pollMs: number, isDone: () => Promise<boolean>): Promise<HeldLock | "done"> {
  const rec: LockRecord = { token: randomBytes(16).toString("hex"), pid: process.pid, start: processStart(process.pid), host: hostname() };
  const held: HeldLock = {
    release: async () => {
      const now = await readRecord(path);
      if (now !== "gone" && now !== null && now.token === rec.token) await unlinkQuiet(path);
    },
  };
  const noLock: HeldLock = { release: async () => undefined };
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    const r = await tryCreate(path, rec);
    if (r === "won") return held;
    if (r === "error") return noLock;
    const holder = await readRecord(path);
    if (holder === "gone") continue;
    if (isStaleRecord(holder)) {
      await takeOver(path, holder);
      continue;
    }
    if (await isDone()) return "done";
    if (Date.now() >= deadline) return noLock;
    await sleep(pollMs);
  }
}
