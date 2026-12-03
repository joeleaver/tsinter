/* Builds and runs programs in a pool of processes. A process that dies, hangs or answers nonsense is a verdict for the
 * program it had, and a new one takes its place: one bad program cannot lose, delay or pass another. */
import { fork, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { CLASSES, type Verdict } from "./classify.js";
import type { Program } from "./cross.js";

export type Task = Program;

export interface PoolOptions {
  /** the module whose `compile` builds the programs: the compiler's built dist, or a test's fake */
  compiler: string;
  /** default: SCRIPTC_NARROWING_WORKERS, or one per core */
  workers?: number;
  /** how long one program may take, build and runs together */
  limitMs?: number;
  /** how long each run may take */
  runLimitMs?: number;
  onVerdict?(program: Program, verdict: Verdict): void;
  /** build in narrowing assert mode (unit N1): each verdict carries what it checked */
  assert?: boolean;
  /** build with the narrowing overlay (unit N3, CompileOptions.narrowingOverlay) */
  overlay?: boolean;
}

/** A process is replaced after this many programs: the compiler keeps memory across builds. */
const TASKS_PER_PROCESS = 200;
/** Classes a busy machine can cause: the program gets one more try. */
const RETRIED: ReadonlySet<string> = new Set(["timeout", "oracle-timeout"]);

const dist = join(import.meta.dirname, "../../packages/compiler/dist/index.js");
export const BUILT_COMPILER = dist;

export async function judgeAll(programs: readonly Program[], options: PoolOptions): Promise<Map<string, Verdict>> {
  const { compiler, limitMs = 180_000, runLimitMs = 30_000 } = options;
  const env = Number(process.env["SCRIPTC_NARROWING_WORKERS"]);
  const workers = Math.min(options.workers ?? (env > 0 ? env : availableParallelism()), programs.length);
  const root = mkdtempSync(join(tmpdir(), "narrowing-"));
  const verdicts = new Map<string, Verdict>();
  let next = 0;

  /** One program on this process: its verdict, and whether the process can take another. */
  const judge = (child: ChildProcess, program: Program): Promise<{ verdict: Verdict; alive: boolean }> =>
    new Promise((resolve) => {
      const settle = (verdict: Verdict, alive: boolean): void => {
        clearTimeout(timer);
        child.removeAllListeners("message");
        child.removeAllListeners("exit");
        child.removeAllListeners("error");
        resolve({ verdict, alive });
      };
      const timer = setTimeout(() => settle({ class: "timeout", detail: `no answer in ${limitMs} ms` }, false), limitMs);
      child.on("exit", (code, signal) => settle({ class: "crash", detail: `the compiler's process ended (${code ?? signal})` }, false));
      child.on("error", (e) => settle({ class: "crash", detail: String(e) }, false));
      child.on("message", (m: { name?: unknown; verdict?: Verdict }) => {
        const ok = m.name === program.name && m.verdict !== undefined && CLASSES.includes(m.verdict.class);
        settle(ok ? m.verdict! : { class: "crash", detail: "the pool's process answered nonsense" }, ok);
      });
      child.send(program, (e) => {
        if (e !== null) settle({ class: "crash", detail: String(e) }, false);
      });
    });

  const start = (dir: string): Promise<ChildProcess> =>
    new Promise((resolve, reject) => {
      // Its own process group, so stopping it also stops what it runs (clang, the program, Node).
      const child = fork(join(import.meta.dirname, "worker.mts"), [compiler, dir, String(runLimitMs), options.assert === true ? "assert" : options.overlay === true ? "overlay" : "plain"], {
        execArgv: ["--import", "tsx"],
        stdio: ["ignore", "ignore", "inherit", "ipc"],
        detached: true,
      });
      const failed = (why: string): void => reject(new Error(`the pool's process did not start: ${why}`));
      child.once("exit", (code, signal) => failed(`ended (${code ?? signal})`));
      child.once("message", () => {
        child.removeAllListeners("exit");
        resolve(child);
      });
    });

  const stop = (child: ChildProcess): void => {
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
    }
  };

  const lane = async (id: number): Promise<void> => {
    let child: ChildProcess | null = null;
    let used = 0;
    const attempt = async (program: Program): Promise<Verdict> => {
      if (child !== null && used >= TASKS_PER_PROCESS) {
        stop(child);
        child = null;
      }
      if (child === null) {
        child = await start(join(root, String(id)));
        used = 0;
      }
      used++;
      const { verdict, alive } = await judge(child, program);
      if (!alive) {
        stop(child);
        child = null;
      }
      return verdict;
    };
    try {
      while (next < programs.length) {
        const program = programs[next++]!;
        let verdict = await attempt(program);
        if (RETRIED.has(verdict.class)) verdict = await attempt(program);
        verdicts.set(program.name, verdict);
        options.onVerdict?.(program, verdict);
      }
    } finally {
      if (child !== null) stop(child);
    }
  };
  try {
    const ends = await Promise.allSettled(Array.from({ length: workers }, (_, i) => lane(i)));
    const failed = ends.find((e) => e.status === "rejected");
    if (failed !== undefined) throw failed.reason;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  return verdicts;
}
