// Integrity levels crossing into dynamic code (SEMANTICS.md S156): a
// typed record, tuple, class instance or array handed to `any` or
// `unknown` keeps its level there. Dynamic code sees it, its writes and
// deletes throw Node's messages, and a freeze, seal or preventExtensions
// it makes is seen by the typed code. (A copy carrying the level is
// wasm-typed-integrity-crossing.test.ts's: S125 judges a copy in a program
// that writes dynamic values, as this one does.)
export {};

interface Point { x: number; y?: number }
class Counter {
  n = 1;
  label = "c";
  bump(): number { return ++this.n; }
}

const attempt = (label: string, f: () => void): void => {
  try {
    f();
    console.log(label, "ok");
  } catch (e) {
    console.log(label, (e as Error).message);
  }
};
const levels = (label: string, v: unknown): void => {
  console.log(label, Object.isFrozen(v), Object.isSealed(v), Object.isExtensible(v));
};

// Frozen in typed code, asked and written in dynamic code.
const p: Point = { x: 1 };
const t: [number, string] = [2, "two"];
const c = new Counter();
const xs: number[] = [1, 2, 3];
Object.freeze(p);
Object.freeze(t);
Object.freeze(c);
Object.freeze(xs);
levels("record", p);
levels("tuple", t);
levels("instance", c);
levels("array", xs);

const dp: any = p;
const dt: any = t;
const dc: any = c;
const dx: any = xs;
attempt("record set", () => { dp.x = 5; });
attempt("record add", () => { dp.z = 5; });
attempt("record delete", () => { delete dp.x; });
attempt("tuple set", () => { dt[0] = 5; });
attempt("tuple delete", () => { delete dt[1]; });
attempt("instance set", () => { dc.n = 5; });
attempt("instance add", () => { dc.extra = 5; });
attempt("instance delete", () => { delete dc.label; });
attempt("array set", () => { dx[0] = 5; });
attempt("array delete", () => { delete dx[2]; });
attempt("array push", () => { dx.push(4); });
console.log(delete dp.missing, delete dx[7], delete dc.bump);
console.log(p.x, t[0], t[1], c.n, c.label, xs.join(","));

// body.ts's shape: a held list is one something froze.
function isHeld(names: unknown): boolean {
  return Object.isFrozen(names);
}
const held: readonly string[] = Object.freeze(["a", "b"]);
const loose: string[] = ["c"];
console.log(isHeld(held), isHeld(loose), isHeld(p), isHeld(new Counter()));

// Dynamic code raises a typed value's level; typed code sees it.
const q: Point = { x: 1, y: 2 };
const r: Point = { x: 3 };
const k = new Counter();
const ys: number[] = [4, 5];
const raise = (v: any, how: string): void => {
  if (how === "freeze") Object.freeze(v);
  else if (how === "seal") Object.seal(v);
  else Object.preventExtensions(v);
};
raise(q, "freeze");
raise(r, "seal");
raise(k, "preventExtensions");
raise(ys, "seal");
levels("raised record", q);
levels("raised sealed", r);
levels("raised instance", k);
levels("raised array", ys);
attempt("frozen write", () => { q.x = 9; });
r.x = 4;
attempt("sealed delete", () => { delete (r as Point).y; });
k.n = 7;
console.log(k.bump());
ys[0] = 40;
attempt("sealed push", () => { ys.push(6); });
attempt("sealed pop", () => { ys.pop(); });
console.log(q.x, r.x, k.n, ys.join(","));
// A level only goes up.
Object.preventExtensions(q as any);
levels("still frozen", q);

// Unfrozen values stay as they were.
const free: Point = { x: 0 };
const df: any = free;
df.x = 10;
console.log(free.x, Object.isExtensible(df), delete df.nope);

