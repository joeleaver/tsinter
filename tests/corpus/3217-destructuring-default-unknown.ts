// GH #644: a destructuring default on an `unknown` slot. The slot has no
// undefined ARM to test, but it can hold undefined: the default applies
// then, and only then (null keeps null), in every binding form.
export {};

interface Opts { a?: unknown; b?: unknown }

// Parameters: function, arrow, constructor, method, accessor.
function fn({ a = 5 as unknown, b = 2 }: { a?: unknown; b?: number } = {}): void { console.log("fn", a, b); }
fn(); fn({}); fn({ a: 1 }); fn({ a: undefined }); fn({ a: null });
const arrow = ({ a = 6 }: Opts): unknown => a;
console.log("arrow", arrow({}), arrow({ a: null }), arrow({ a: "s" }), arrow({ a: 0 }));
class Box {
  x: unknown;
  constructor({ a = 1 }: Opts = {}) { this.x = a; }
  m({ b = 2 }: Opts): void { console.log("method", this.x, b); }
  static s({ b = 3 }: { b: unknown }): void { console.log("static", b); }
  set opts({ a = "set" }: Opts) { this.x = a; }
}
const box = new Box();
box.m({}); new Box({ a: null }).m({ b: false }); Box.s({ b: undefined });
box.opts = {}; console.log(box.x); box.opts = { a: 0 }; console.log(box.x);

// const, let, var; module scope and function scope; a required property.
const { a: c1 = 7 }: Opts = {};
let { a: l1 = 8 }: Opts = { a: undefined };
var { a: v1 = 9 }: Opts = { a: null };
const { r = [1, "x", { k: 2 }] }: { r: unknown } = { r: undefined };
console.log("decl", c1, l1, v1, r);
function locals(o: Opts): void {
  const { a = "c" } = o; let { b = "l" } = o; var { b: w = { v: 1 } } = o;
  console.log("locals", a, b, w);
}
locals({}); locals({ a: null, b: 0 });

// Array and tuple positions.
const [p0 = 1, p1 = 2, p2 = 3]: unknown[] = [undefined, null];
const [t0 = 1]: [unknown] = [undefined];
const [t1 = 1]: [unknown?] = [];
console.log("array", p0, p1, p2, t0, t1);
const [, g = 4, ...tail]: unknown[] = [1, undefined, 5, undefined];
console.log(g, tail);

// Nested patterns, a default at each level.
interface Nest { o?: Opts; l?: unknown[] }
function nest({ o: { a = 1, b = 2 } = { b: 9 }, l: [x = 3, y = 4] = [null] }: Nest = {}): void { console.log("nest", a, b, x, y); }
nest(); nest({ o: {} }); nest({ o: { a: null, b: undefined }, l: [] });

// Renamed, quoted, numeric and computed keys; an index signature; a rest.
const K = "a" as const;
const keyed: { a?: unknown; "b-c"?: unknown; 3?: unknown } = { a: null, "b-c": undefined };
const { a: k1 = 1, "b-c": k2 = 2, 3: k3 = 3, [K]: k4 = 4 } = keyed;
console.log("keys", k1, k2, k3, k4);
const table: Record<string, unknown> = { p: undefined, n: null };
const { p = 1, n = 2, z = 3 } = table;
console.log("index", p, n, z);
const { a: r1 = 1, ...others }: { a?: unknown; b?: unknown; c: number } = { b: undefined, c: 3 };
console.log("rest", r1, others);

// Assignment patterns: variables, a property, tuple positions, a rest.
let s: unknown; let t: unknown = 0; let o: Opts = {};
({ a: s = 5, b: t = 6 } = o); console.log("assign", s, t);
o = { a: null, b: undefined };
({ a: s = 5, b: t = 6 } = o); console.log(s, t);
const held: { x: unknown } = { x: 0 };
({ b: held.x = 7 } = o); console.log(held);
const tuple: [unknown, unknown] = [undefined, null];
[s = 1, t = 2] = tuple; console.log(s, t);
// A typed slot that holds undefined takes its default here too.
const none: number[] = []; const holds = { n: none[4]! }; let num = 0;
({ n: num = 8 } = holds); console.log(num);

// for-of heads.
for (const { a = 1, b = 5 } of [{}, { a: null }, { a: undefined, b: 2 }] as Opts[]) console.log("of", a, b);
for (const [k, v = 9] of [["k", undefined], ["l", null]] as [string, unknown][]) console.log(k, v);
for ({ a: s = 3 } of [{}, { a: 4 }] as Opts[]) console.log(s);

// Class instances: fields and a getter, which runs once.
class Src {
  f: unknown = undefined; h: unknown = null; i?: unknown;
  get got(): unknown { console.log("get"); return undefined; }
}
const { f = 1, h = 2, i = 3, got = 4 } = new Src(); console.log("class", f, h, i, got);
({ f: s = 1, got: t = 5 } = new Src()); console.log(s, t);

// Defaults run lazily, in order, and see the earlier names.
let count = 0;
function dflt(name: string): unknown { console.log("default", name, ++count); return name; }
function lazy({ a = dflt("a"), b = dflt("b"), c = a }: { a?: unknown; b?: unknown; c?: unknown }): void { console.log("lazy", a, b, c); }
lazy({ a: 0 }); lazy({ b: null }); lazy({ a: undefined, b: undefined, c: false });
const [q0 = dflt("q0"), q1 = dflt("q1"), q2 = dflt("q2")]: unknown[] = [undefined, null]; console.log(q0, q1, q2);
({ a: s = dflt("s"), b: t = dflt("t") } = { a: 1 } as Opts); console.log(s, t);
