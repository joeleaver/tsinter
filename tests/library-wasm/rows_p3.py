# P3 rows: game-code blockers (design §9.1).
from rowlib import dts, profile, row

row("p3-class-unions", {"pw.d.ts": dts(["log","report"]), "main.ts": '''// GH #171: field handles of several classes behind one overloaded `get`,
// narrowed by a literal field and by instanceof, across calls.
import * as pw from "pw";

class Field { readonly kind = "f32"; constructor(readonly at: number) {} }
class Vec3Field { readonly kind = "vec3"; constructor(readonly at: number) {} }
class Shape { hp = 10; constructor(readonly id: number) {} area(): number { return 0; } }
class Ball extends Shape { r = 2; override area(): number { return 3 * this.r * this.r; } }
class Brick extends Shape { r = 5; override area(): number { return this.r * 2; } }
class Wall { readonly solid = true; constructor(readonly id: number) {} }
type Thing = Shape | Ball | Wall;

const store: number[] = [];
for (let i = 0; i < 16; i++) store.push(i * 1.5);
function get(f: Field): number;
function get(f: Vec3Field): number[];
function get(f: Field | Vec3Field): number | number[] {
  if (f.kind === "f32") return store[f.at]!;
  return [store[f.at]!, store[f.at + 1]!, store[f.at + 2]!];
}

const things: Thing[] = [];
export function add(kind: number): void {
  const id = things.length;
  const asShape: Shape = kind === 1 ? new Ball(id) : kind === 2 ? new Brick(id) : new Shape(id);
  things.push(kind === 3 ? new Wall(id) : asShape);
}
function describe(t: Thing): string {
  if (t instanceof Ball) return `ball ${t.id} r${t.r} a${t.area()} hp${t.hp}`;
  if (t instanceof Brick) return `brick ${t.id} r${t.r} a${t.area()} hp${t.hp}`;
  if (t instanceof Wall) return `wall ${t.id} ${t.solid}`;
  return `shape ${t.id} a${t.area()} hp${t.hp}`;
}
function isSame(a: Thing, b: Thing): boolean { return a === b; }
let last: Thing | null = null;
export function step(t: bigint): string {
  const i = Number(t) % things.length;
  const now = things[i]!;
  if (now instanceof Shape) now.hp -= 1;
  const was = last;
  last = now;
  return `${describe(now)}; same ${was !== null && isSame(was, now)}; was ${was === null ? "none" : describe(was)}`;
}
export function read(at: number): void {
  pw.log(`${get(new Field(at))} ${get(new Vec3Field(at)).join(",")}`);
}
'''}, "call add u32:0\ncall add u32:1\ncall add u32:2\ncall add u32:3\n"
     + "".join(f"call step u64:{i} -> string\n" for i in [0, 1, 1, 2, 3, 3, 0, 5])
     + "call read u32:2\ncall read u32:0\n",
 profile(["log","report"], {"add": {"params": [["kind","u32"]]}, "step": {"params": [["t","u64"]], "result": "string"}, "read": {"params": [["at","u32"]]}}))

row("p3-callbacks", {"pw.d.ts": dts(["log","note_f64","report"]), "main.ts": '''// GH #167: the host calls function values the program registered, through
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
'''}, "".join(f"call setup u32:{k} -> u32\n" for k in range(7))
     + "repeat 3 call u32:0 f64:4 -> f64\nrepeat 3 call u32:1 f64:4 -> f64\nrepeat 3 call u32:2 f64:1.5 -> f64\ncall sum -> f64\n"
     + "call call u32:3 f64:7 -> f64\ncall call u32:4 f64:1 -> f64\ncall call u32:5 f64:9 -> f64\n"
     + "call call u32:6 f64:3 -> f64\ncall call u32:7 f64:5 -> f64\n"
     + "call replace u32:0\ncall call u32:0 f64:4 -> f64\ncall replace u32:0\ncall call u32:0 f64:4 -> f64\n"
     + "call remove u32:1\ncall call u32:1 f64:4 -> f64\ncall call u32:4 f64:1 -> f64\ncall replace u32:1\ncall call u32:1 f64:4 -> f64\n"
     + "call call u32:99 f64:4 -> f64\n"
     + "call runSystem u32:1 -> bool\ncall install u32:1\ncall install u32:7\ncall runSystem u32:1 -> bool\ncall runSystem u32:7 -> bool\n"
     + "call runSystems -> u32\ncall runSystems -> u32\ncall runSystem u32:7 -> bool\ncall install u32:7\ncall runSystems -> u32\n",
 profile(["log","note_f64","report"], {"install": {"params": [["id","u32"]]}, "runSystem": {"params": [["id","u32"]], "result": "bool"}, "runSystems": {"params": [], "result": "u32"}, "setup": {"params": [["kind","u32"]], "result": "u32"}, "call": {"params": [["id","u32"],["x","f64"]], "result": "f64"}, "replace": {"params": [["id","u32"]]}, "remove": {"params": [["id","u32"]]}, "sum": {"params": [], "result": "f64"}}))
