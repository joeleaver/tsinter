// A game's task scheduler (Playweft's stdlib/tasks.ts): `await wait(n)`
// sleeps on a heap from inside `then`, so a `wait` nobody awaits does
// nothing, and a task's rejection reaches `body.then(undefined, stopped)`.
interface Task { stopped: boolean; unawaited: number | null }
interface Sleeper { at: number; order: number; task: Task; resolve: () => void }
const tasks: { running: Task | null } = { running: null };
let sleepers = 0; let tick = 0; const heap: Sleeper[] = [];
const thenable = (x: unknown): x is PromiseLike<unknown> => !!x && typeof (x as { then?: unknown }).then === "function";
const start = (fn: (self: number) => Promise<void>): Task => {
  const task: Task = { stopped: false, unawaited: null };
  const stopped = (e: unknown): void => { task.stopped = true; console.log("A task stopped " + String(e)); };
  const outer = tasks.running; tasks.running = task;
  try { const body: unknown = fn(7); if (thenable(body)) body.then(undefined, stopped); if (task.unawaited !== null) console.log("unawaited " + task.unawaited); } catch (e) { stopped(e); }
  tasks.running = outer; return task;
};
(globalThis as any).wait = (seconds: number, options?: { unscaled?: boolean }): PromiseLike<void> => {
  if (tasks.running === null) throw new Error("wait(" + seconds + ") only works inside a task.");
  if (options !== undefined && (options === null || typeof options !== "object" || Object.keys(options).some((k) => k !== "unscaled"))) throw new TypeError("wait's options");
  const task = tasks.running; const real = options !== undefined && options.unscaled === true;
  const at = tick + (real ? 1 : seconds);
  task.unawaited = seconds;
  return {
    then<A = void, B = never>(done?: ((value: void) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
      task.unawaited = null;
      return new Promise<void>((resolve) => { heap.push({ at, order: sleepers++, task, resolve }); }).then(done, failed);
    },
  };
};
declare function wait(seconds: number, options?: { unscaled?: boolean }): PromiseLike<void>;
const log = (s: string) => { console.log(tick + " " + s); };
const go = (): void => {
  start(async (self) => { log("a" + self); await wait(2); log("a2"); await wait(3, { unscaled: true }); log("a3"); throw new Error("boom"); });
  start(async () => { for (let i = 0; i < 4; i++) { await wait(1); log("b" + i); } });
  start(async () => { wait(5); log("c"); });
  start(async () => wait(2));
  start(async () => { try { await wait(1, { unscaled: true }); throw new Error("in"); } catch (e) { log(String(e)); } finally { await wait(1); log("fin"); } });
};
const step = (): void => {
  tick++;
  const due = heap.filter((s) => s.at <= tick); due.sort((x, y) => x.order - y.order);
  for (const s of due) { heap.splice(heap.indexOf(s), 1); tasks.running = s.task; s.resolve(); }
  setTimeout(() => { tasks.running = null; if (tick < 8) { step(); } else log("left " + heap.length); }, 1);
};
go(); try { wait(1); } catch (e) { log(String(e)); }
setTimeout(step, 1);
