// GH #1003: a game's task scheduler (the shape of corpus 3234), its ticks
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
    then<A = void, B = never>(
      done?: ((value: void) => A | PromiseLike<A>) | null,
      failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
    ): PromiseLike<A | B> {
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
