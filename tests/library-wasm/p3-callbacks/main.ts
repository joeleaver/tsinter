// GH #167: the host calls function values the program registered, through
// ids it handed out: closures, an arrow calling a method, replaced, removed,
// unknown, throwing inside, held in a Map instead of an array, registering and calling another while running, and a promise
// reaction that settles in the same call's drain.
import * as pw from "pw";

type Callback = (x: number) => number;
const slots: (Callback | null)[] = [];
function register(f: Callback): number {
  slots.push(f);
  return slots.length - 1;
}
class Counter {
  total = 0;
  bump(x: number): number { this.total += x; return this.total; }
}
const counter = new Counter();

export function setup(kind: number): number {
  switch (kind) {
    case 0: return register((x) => x * 2);
    case 1: {
      let calls = 0;
      return register((x) => { calls++; return calls * 100 + x; });
    }
    case 2: return register((x) => counter.bump(x));
    case 3: return register((x) => {
      try { throw new Error(`inner ${x}`); } catch (e) { pw.log((e as Error).message); }
      return -x;
    });
    case 4: return register((x) => call(0, call(1, x)));
    case 5: return register((x) => {
      void Promise.resolve(x).then((v) => pw.note_f64(v + 0.5));
      pw.note_f64(x);
      return x;
    });
    default: return register((x) => register((y) => x * 1000 + y));
  }
}
export function call(id: number, x: number): number {
  const f = slots[id];
  if (f === undefined || f === null) return -1;
  return f(x);
}
export function replace(id: number): void {
  const was = slots[id];
  slots[id] = (x) => (was ? was(x) : 0) + 1;
}
export function remove(id: number): void { slots[id] = null; }

const systems = new Map<number, () => void>();
let ticks = 0;
export function install(id: number): void {
  systems.set(id, () => { ticks += id; if (ticks > 20) systems.delete(id); pw.note_f64(ticks); });
}
export function runSystem(id: number): boolean {
  const f = systems.get(id);
  if (f) f();
  return f !== undefined;
}
export function runSystems(): number {
  for (const f of systems.values()) f();
  return systems.size;
}
export function sum(): number { return counter.total; }
