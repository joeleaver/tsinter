/* buildOnce (backend/build-once.ts): one build per cache directory among
 * concurrent callers, in one process and across processes, and a lock left
 * by a crashed builder taken over. The build here is a stub that counts its
 * runs and publishes a marker by rename, as the OpenSSL recipe publishes its
 * archive; nothing is compiled. ensureOpensslArchive reaches it through
 * opensslCacheRoot (SCRIPTC_OSSL_CACHE_DIR), checked last. */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { buildOnce, isStaleRecord, processStart } from "../src/backend/build-once.js";
import { opensslCacheRoot } from "../src/backend/openssl-build.js";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "tsinter-build-once-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** a build that logs one line per run to `log`, takes `ms`, and publishes
 * `dir` (with a `done` marker) by renaming a private directory */
function stub(dir: string, log: string, ms = 300): { isDone: () => Promise<boolean>; build: () => Promise<void> } {
  return {
    isDone: async () => existsSync(join(dir, "done")),
    build: async () => {
      appendFileSync(log, `${process.pid}\n`);
      await sleep(ms);
      const tmp = `${dir}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
      await mkdir(tmp);
      await writeFile(join(tmp, "done"), "");
      await rename(tmp, dir);
    },
  };
}
const builds = (log: string): number => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0);

/** the pid of a process that has exited */
async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((r) => child.on("exit", r));
  return child.pid!;
}

describe("buildOnce", () => {
  test("BO-01: concurrent callers in one process share one build", async () => {
    const dir = join(root, "c");
    const log = join(root, "log");
    const results = await Promise.all(Array.from({ length: 4 }, () => buildOnce({ dir, ...stub(dir, log) })));
    expect(results).toHaveLength(4);
    expect(builds(log)).toBe(1);
    expect(existsSync(join(dir, "done"))).toBe(true);
    expect(existsSync(`${dir}.lock`)).toBe(false);
    // a later call finds it built
    await buildOnce({ dir, ...stub(dir, log) });
    expect(builds(log)).toBe(1);
  });

  test("BO-02: two processes building the same directory do one build", async () => {
    const dir = join(root, "c");
    const log = join(root, "log");
    const go = join(root, "go");
    // each child imports the TS source directly (Node strips the types;
    // build-once.ts imports only node: builtins), says it is ready, waits
    // for the go file so both call buildOnce together, and exits 0 once
    // the directory is built
    const child = join(root, "child.mjs");
    await writeFile(
      child,
      `import { appendFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const { buildOnce } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, "..", "src", "backend", "build-once.ts")).href)});
const [dir, log, go] = process.argv.slice(2);
process.stdout.write("ready\\n");
while (!existsSync(go)) await new Promise((r) => setTimeout(r, 10));
await buildOnce({
  dir,
  pollMs: 50,
  isDone: async () => existsSync(join(dir, "done")),
  build: async () => {
    appendFileSync(log, process.pid + "\\n");
    await new Promise((r) => setTimeout(r, 1000));
    const tmp = dir + ".tmp-" + process.pid;
    mkdirSync(tmp);
    writeFileSync(join(tmp, "done"), "");
    renameSync(tmp, dir);
  },
});
if (!existsSync(join(dir, "done"))) process.exit(3);
`,
    );
    const procs = [0, 1].map(() => spawn(process.execPath, [child, dir, log, go], { stdio: ["ignore", "pipe", "inherit"] }));
    await Promise.all(procs.map((p) => new Promise<void>((r) => p.stdout!.once("data", () => r()))));
    await writeFile(go, "");
    const codes = await Promise.all(procs.map((p) => new Promise<number | null>((r) => p.on("exit", r))));
    expect(codes).toEqual([0, 0]);
    expect(builds(log)).toBe(1);
    expect(existsSync(`${dir}.lock`)).toBe(false);
  }, 30_000);

  test("BO-03: a lock left by a dead builder is taken over", async () => {
    const dir = join(root, "c");
    const log = join(root, "log");
    const pid = await deadPid();
    await writeFile(`${dir}.lock`, JSON.stringify({ token: "crashed", pid, start: null, host: hostname() }));
    const t0 = Date.now();
    await buildOnce({ dir, pollMs: 20, maxWaitMs: 60_000, ...stub(dir, log, 10) });
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(builds(log)).toBe(1);
    expect(existsSync(`${dir}.lock`)).toBe(false);
  });

  test("BO-04: a reused pid and an unreadable record are stale; a live holder is not", async () => {
    const self = processStart(process.pid);
    if (self !== null) {
      // the pid is alive but names another process than the one that locked
      expect(isStaleRecord({ token: "t", pid: process.pid, start: `${self}0`, host: hostname() })).toBe(true);
      expect(isStaleRecord({ token: "t", pid: process.pid, start: self, host: hostname() })).toBe(false);
    }
    expect(isStaleRecord({ token: "t", pid: process.pid, start: null, host: hostname() })).toBe(false);
    expect(isStaleRecord({ token: "t", pid: await deadPid(), start: null, host: hostname() })).toBe(true);
    // another host's pid means nothing here: waited out, never stolen
    expect(isStaleRecord({ token: "t", pid: await deadPid(), start: null, host: `${hostname()}-elsewhere` })).toBe(false);
    expect(isStaleRecord(null)).toBe(true);

    const dir = join(root, "c");
    const log = join(root, "log");
    await writeFile(`${dir}.lock`, "{not json");
    await buildOnce({ dir, pollMs: 20, ...stub(dir, log, 10) });
    expect(builds(log)).toBe(1);
    expect(existsSync(`${dir}.lock`)).toBe(false);
  });

  test("BO-05: a waiter on a live holder builds anyway after maxWaitMs, leaving the holder's lock", async () => {
    const dir = join(root, "c");
    const log = join(root, "log");
    const held = JSON.stringify({ token: "live", pid: process.pid, start: processStart(process.pid), host: hostname() });
    await writeFile(`${dir}.lock`, held);
    await buildOnce({ dir, pollMs: 20, maxWaitMs: 200, ...stub(dir, log, 10) });
    expect(builds(log)).toBe(1);
    expect(readFileSync(`${dir}.lock`, "utf8")).toBe(held);
  });

  test("BO-06: a waiter returns as soon as the holder has published", async () => {
    const dir = join(root, "c");
    const log = join(root, "log");
    await writeFile(`${dir}.lock`, JSON.stringify({ token: "live", pid: process.pid, start: processStart(process.pid), host: hostname() }));
    const other = stub(dir, join(root, "other-log"), 10);
    setTimeout(() => void other.build(), 200);
    await buildOnce({ dir, pollMs: 20, maxWaitMs: 60_000, ...stub(dir, log) });
    expect(builds(log)).toBe(0);
    expect(existsSync(join(dir, "done"))).toBe(true);
  });

  test("BO-07: a failed build rejects every waiter and the next call builds again", async () => {
    const dir = join(root, "c");
    const log = join(root, "log");
    let runs = 0;
    const failing = {
      isDone: async () => false,
      build: async () => {
        runs++;
        await sleep(50);
        throw new Error("compile failed");
      },
    };
    const all = await Promise.allSettled([buildOnce({ dir, ...failing }), buildOnce({ dir, ...failing })]);
    expect(all.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(runs).toBe(1);
    expect(existsSync(`${dir}.lock`)).toBe(false);
    await buildOnce({ dir, ...stub(dir, log, 10) });
    expect(builds(log)).toBe(1);
  });

  test("BO-08: SCRIPTC_OSSL_CACHE_DIR moves the OpenSSL cache root", async () => {
    const saved = process.env["SCRIPTC_OSSL_CACHE_DIR"];
    try {
      process.env["SCRIPTC_OSSL_CACHE_DIR"] = root;
      expect(opensslCacheRoot()).toBe(root);
      delete process.env["SCRIPTC_OSSL_CACHE_DIR"];
      expect(opensslCacheRoot()).toMatch(/[/\\]runtime[/\\]vendor[/\\]\.cache$/);
    } finally {
      if (saved === undefined) delete process.env["SCRIPTC_OSSL_CACHE_DIR"];
      else process.env["SCRIPTC_OSSL_CACHE_DIR"] = saved;
    }
  });
});
