# P6 rows: jobs the compiler queues itself (GH #1003). Awaiting an object
# with its own `then`, `p.then(a, b)` and an awaited `() => void` result put
# a step on the promise queue, which every export drains; none of them is
# the program's own `queueMicrotask`, which stays refused.
from rowlib import dts, profile, row

RUN = {"params": []}
THEN = '''then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B>'''
TICKS = '''const ticks = (n: number): void => {
  let p = Promise.resolve();
  for (let i = 1; i <= n; i++) p = p.then(() => pw.log("o" + i));
};
'''

row("p6-thenable-await", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// GH #1003: a task awaits an object with its own `then`; the object's
// promise is resolved by a later call of the export.
import * as pw from "pw";

let wake: (() => void) | null = null;
let steps = 0;
const wait = (): PromiseLike<void> => ({
  ''' + THEN + ''' {
    pw.note_f64(100);
    return new Promise<void>((resolve) => { wake = resolve; }).then(done, failed);
  },
});
const task = async (): Promise<void> => {
  pw.note_f64(101);
  await wait();
  steps++;
  pw.note_f64(102);
};
export function step(): void {
  pw.note_f64(steps);
  if (wake === null) void task();
  else wake();
  pw.note_f64(103);
}
'''}, "call step\ncall step\ncall step\n", profile(["note_f64","report"], {"step": RUN}))

row("p6-thenable-order", {"pw.d.ts": dts(["log","report"]), "main.ts": '''// GH #1003: when an awaited `then` is called and when the await continues,
// beside counted ticks of the promise queue, for each way `then` can settle.
import * as pw from "pw";

''' + TICKS + '''type Settle = (done: () => void, failed: (why: unknown) => void) => void;
const made = (settle: Settle): PromiseLike<void> => ({
  ''' + THEN + ''' {
    pw.log("then");
    settle(() => { if (done) done(); }, (why) => { if (failed) failed(why); });
    return new Promise<void>(() => {}).then(done, failed);
  },
});
const chained = (): PromiseLike<void> => ({
  ''' + THEN + ''' {
    pw.log("then");
    return Promise.resolve().then(done, failed);
  },
});
const waits = async (name: string, u: PromiseLike<void>): Promise<void> => {
  pw.log(name);
  try {
    await u;
    pw.log("after");
  } catch (e) {
    pw.log("caught " + String(e));
  }
};
const beside = (name: string, u: PromiseLike<void>): void => {
  ticks(6);
  void waits(name, u);
  pw.log("body done");
};

export function sync(): void { beside("sync", made((done) => done())); }
export function late(): void { beside("late", made((done) => { void Promise.resolve().then(() => done()); })); }
export function throwsBefore(): void { beside("throws before", made(() => { throw new Error("T"); })); }
export function throwsAfter(): void { beside("throws after", made((done) => { done(); throw new Error("T"); })); }
export function twice(): void { beside("twice", made((done) => { done(); done(); })); }
export function doneThenFailed(): void { beside("done, failed", made((done, failed) => { done(); failed(new Error("F")); })); }
export function failedThenDone(): void { beside("failed, done", made((done, failed) => { failed(new Error("F")); done(); })); }
export function chain(): void { beside("chain", chained()); }
export function returned(): void {
  ticks(6);
  const give = async (): Promise<void> => { return made((done) => done()); };
  void give().then(() => pw.log("given"));
}
'''}, "".join(f"call {n}\n" for n in ["sync", "late", "throwsBefore", "throwsAfter", "twice", "doneThenFailed", "failedThenDone", "chain", "returned", "sync"]),
 profile(["log","report"], {n: RUN for n in ["sync", "late", "throwsBefore", "throwsAfter", "twice", "doneThenFailed", "failedThenDone", "chain", "returned"]}))

row("p6-thenable-tasks", {"pw.d.ts": dts(["log","report"]), "main.ts": '''// GH #1003: a game's task scheduler (the shape of corpus 3234), its ticks
// from the host: `await wait(n)` sleeps from inside `then`, so a `wait`
// nobody awaits does nothing.
import * as pw from "pw";

interface Task { stopped: boolean }
interface Sleeper { at: number; order: number; resolve: () => void }
let tick = 0;
let order = 0;
const heap: Sleeper[] = [];
const log = (s: string): void => pw.log(tick + " " + s);
const wait = (n: number): PromiseLike<void> => {
  const at = tick + n;
  return {
    ''' + THEN.replace("\n", "\n  ") + ''' {
      return new Promise<void>((resolve) => { heap.push({ at, order: order++, resolve }); }).then(done, failed);
    },
  };
};
const start = (name: string, fn: () => Promise<void>): Task => {
  const task: Task = { stopped: false };
  fn().then(() => log(name + " ended"), (e: unknown) => { task.stopped = true; log(name + " stopped: " + String(e)); });
  return task;
};
const tasks: Task[] = [];

export function boot(): void {
  tasks.push(start("a", async () => { log("a1"); await wait(2); log("a2"); await wait(3); log("a3"); throw new Error("boom"); }));
  tasks.push(start("b", async () => { for (let i = 0; i < 4; i++) { await wait(1); log("b" + i); } }));
  tasks.push(start("c", async () => { wait(5); log("c"); }));
  tasks.push(start("d", async () => wait(2)));
  tasks.push(start("e", async () => { try { await wait(1); throw new Error("in"); } catch (e) { log(String(e)); } finally { await wait(1); log("fin"); } }));
}
export function step(): void {
  tick++;
  const due = heap.filter((s) => s.at <= tick);
  due.sort((x, y) => x.order - y.order);
  for (const s of due) {
    heap.splice(heap.indexOf(s), 1);
    s.resolve();
  }
  log("due " + due.length + " left " + heap.length + " stopped " + tasks.filter((t) => t.stopped).length);
}
'''}, "call boot\nrepeat 7 step\n", profile(["log","report"], {"boot": RUN, "step": RUN}))

row("p6-thenable-unhandled", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// GH #1003: a `then` that throws rejects the await; with nobody listening
// that is fatal at the export's drain, and the next call is refused.
import * as pw from "pw";

const bad = (): PromiseLike<void> => ({
  ''' + THEN + ''' {
    pw.note_f64(2);
    throw new Error("from then");
  },
});
const task = async (): Promise<void> => {
  await bad();
  pw.note_f64(-1);
};
export function heard(): void {
  task().catch(() => pw.note_f64(7));
}
export function unheard(): void {
  void task();
  pw.note_f64(1);
}
'''}, "call heard\ncall unheard\ncall heard\n", profile(["note_f64","report"], {"heard": RUN, "unheard": RUN}))

row("p6-thenable-throws-text", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// GH #1003: a `then` that throws a string nobody listens to: the report
// carries the string (S140).
import * as pw from "pw";

const bad = (): PromiseLike<void> => ({
  ''' + THEN + ''' {
    pw.note_f64(2);
    throw "plain";
  },
});
export function unheard(): void {
  void (async () => { await bad(); })();
  pw.note_f64(1);
}
'''}, "call unheard\n", profile(["note_f64","report"], {"unheard": RUN}))

row("p6-then-two-callbacks", {"pw.d.ts": dts(["log","report"]), "main.ts": '''// GH #1003: `p.then(a, b)` on a real promise and an awaited `() => void`
// result queue the same job.
import * as pw from "pw";

''' + TICKS + '''const slow = async (): Promise<void> => { await null; await null; pw.log("slow"); };
const f: () => void = slow;
const nothing: () => void = () => {};

export function fulfilled(): void {
  ticks(5);
  const p: Promise<number> = Promise.resolve(5);
  void p.then((v) => pw.log("a " + v), () => pw.log("b")).then(() => pw.log("next"));
}
export function rejected(): void {
  ticks(5);
  const p: Promise<number> = Promise.reject(new Error("R"));
  void p.then((v) => pw.log("a " + v), (e: unknown) => pw.log("b " + String(e))).then(() => pw.log("next"));
}
export function voidResult(): void {
  ticks(8);
  const run = async (): Promise<void> => {
    await f();
    pw.log("waited");
    await nothing();
    pw.log("not waited");
  };
  void run();
}
export function voidCallbacks(): void {
  ticks(8);
  void Promise.resolve().then(f, f).then(() => pw.log("next"));
}
'''}, "call fulfilled\ncall rejected\ncall voidResult\ncall voidCallbacks\n",
 profile(["log","report"], {n: RUN for n in ["fulfilled", "rejected", "voidResult", "voidCallbacks"]}))

row("p6-refuse-both", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// GH #1003: the program's own queueMicrotask is refused, also beside a
// thenable's await (where: wasm-reach-names.test.ts).
import * as pw from "pw";

const now = (): PromiseLike<void> => ({
  ''' + THEN + ''' {
    return Promise.resolve().then(done, failed);
  },
});
const task = async (): Promise<void> => {
  await now();
  pw.note_f64(1);
};
export function run(): void {
  void task();
  queueMicrotask(() => pw.note_f64(2));
}
'''}, "call run\n", profile(["note_f64","report"], {"run": RUN}), refuse="SC4026 queueMicrotask")
