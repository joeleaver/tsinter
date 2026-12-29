/* Records compared across two unions (frontend/lowering/across-records.ts):
 * the comparison builds only when every source of such records in the program
 * is on the list that hands over the reference, and refuses by name
 * otherwise. Each row runs on both WasmGC lanes with the narrowing overlay off
 * and on, against Node.
 *
 * KEPT rows: each entry of the list between the record's literal and the
 * comparison. REFUSED rows: the sources known to build a record anew, and the
 * ones nobody has shown not to. The last test pins the list itself, so that a
 * node, method or statement joins it only with a row here. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { RecordSources } from "../src/frontend/lowering/across-records.js";
import type { Lowerer } from "../src/frontend/lowering/lowerer.js";
import type { IrFunction } from "../src/ir/nodes.js";
import { check, type Row } from "./two-lane-rows.js";

/** `same(x, y)`: the two unions' comparison, true for one object. */
const Q = `type Q = { x: number };
const lhs = (q: Q | null): Q | null => q; const rhs = (q: Q | undefined): Q | undefined => q;
const same = (a: Q | null, b: Q | undefined): string => (lhs(a) === rhs(b)) + " " + (lhs(a) !== rhs(b));
const q: Q = { x: 1 }; const p: Q = { x: 1 };`;

const KEPT: Row[] = [
  {
    id: "values",
    src: `${Q}
console.log(same(q, q), same(q, p), same(null, undefined), same(q, undefined), same({ x: 1 }, { x: 1 }));
const on = Date.now() > 0; let v: Q = p; let n: Q | null = null; let u: Q | undefined;
console.log(same(on ? q : p, q), same((v = q), v), same(n ?? q, q), same(n || q, q), same(on && q ? q : p, q), same(q, u), same((n = p), p), same(n && q, q)); const ln = (i: number): Q | null => (i === 0 ? q : null); console.log(same(ln(1) || p, p), same(ln(0) || p, q), same(ln(0) && p, p));
const h: { f: Q; g?: Q } = { f: q }; h.g ??= p; console.log(same(p, h.g)); console.log( same((h.f = p), p));
const arr: Q[] = [q]; console.log(same((arr[0] = p), p)); let w: Q, z: Q; [w, z] = [p, q]; [w, z] = [z, w]; console.log(same(w, q), same(z, p)); ({ f: w } = h); console.log(same(w, p));
class S { own: Q = q; get a(): Q { return this.own; } set a(x: Q) { this.own = x; } } const acc = new S(); console.log(same((acc.a = p), p), same((acc.own = q), acc.a));
const spread: Q = { ...q }; console.log(same(q, spread), same(spread, spread));
switch (on) { case true: v = p; break; default: v = q; } console.log(same(v, p));
let i = 0; do { v = i === 0 ? q : p; i++; } while (i < 2); while (i-- > 0) if (i === 0) v = q; console.log(same(v, q));
for (let j = 0; j < 2; j++) { if (j === 0) continue; { v = p; } break; } console.log(same(v, p));
try { if (on) throw new Error("e"); } catch (e) { v = q; console.log((e as Error).message); } finally { console.log(same(v, q)); }
type T = { k: "a"; q: Q } | { k: "b"; q: Q; z: number }; const t = (i: number): T => (i === 0 ? { k: "a", q } : { k: "b", q: p, z: 1 }); console.log(same(t(0).q, q), same(t(1).q, p), t(0).k);`,
  },
  {
    id: "records-and-fields",
    src: `${Q}
const o: { f: Q; g?: Q } = { f: q }; console.log(same(o.f, q)); o.f = p; o.g = q; console.log(same(o.f, p), same(o.g, q)); delete o.g; console.log(same(q, o.g));
const ix: Record<string, Q> = { a: q }; ix["b"] = p; const key = (s: string): string => s; console.log(same(ix[key("a")]!, q), same(ix[key("b")]!, p), same(q, ix[key("c")])); delete ix[key("a")]; console.log(same(q, ix[key("a")]));
const { f } = o; console.log(same(f, p)); const deep = { a: { b: [q] } }; console.log(same(deep.a.b[0]!, q));
type O = { f: Q }; const o2: O = { f: p }; const maybe = (i: number): O | undefined => (i === 0 ? o2 : undefined); console.log(same(q, maybe(0)?.f), same(p, maybe(0)?.f), same(q, maybe(1)?.f));`,
  },
  {
    id: "classes",
    src: `${Q}
class B { constructor(public q: Q, readonly r: Q | null = null) {} get(): Q { return this.q; } set(x: Q): this { this.q = x; return this; } get a(): Q { return this.q; } set a(x: Q) { this.q = x; } }
class D extends B { static s: Q = p; static of(x: Q): D { return new D(x); } get(): Q { return super.get(); } only(): Q { return this.q; } }
abstract class A { abstract m(x: Q): Q; } class C extends A { m(x: Q): Q { return x; } } const a: A = new C();
const b: B = new D(q); console.log(same(b.q, q), same(b.get(), q), same(b.set(p).get(), p), same(b.a, p), same(b.r, undefined), same(D.s, p), same(D.of(q).get(), q), same(a.m(q), q)); b.a = q;
console.log(same(b.a, q), b instanceof D ? same(b.only(), q) : "no"); const K = D; console.log(same(K.s, p));
class N { n = 0; constructor(readonly q: Q) {} up(): number { this.n++; return ++this.n; } } const nn = new N(q); console.log(nn.up(), nn.n--, nn.n, same(nn.q, q));`,
  },
  {
    id: "functions",
    src: `${Q}
const id = (x: Q): Q => x; const fns = [id, (x: Q): Q => (x === q ? p : q)]; console.log(same(fns[0]!(q), q), same(fns[1]!(q), p));
const bound = (x: Q): (() => Q) => () => x; console.log(same(bound(p)(), p)); function opt(x: Q = q): Q { return x; } console.log(same(opt(), q), same(opt(p), p));
const two: Q[] = [p, q]; const rest = (...xs: Q[]): Q => xs[xs.length - 1]!; console.log(same(rest(q, p), p), same(rest(...two), q));
const fact = function self(n: number, x: Q): Q { return n === 0 ? x : self(n - 1, x); }; console.log(same(fact(3, q), q));
function pick<T>(x: T, y: T, first: boolean): T { return first ? x : y; } console.log(same(pick(q, p, true), q), same(pick(q, p, false), p));`,
  },
  {
    id: "arrays",
    src: `${Q}
const xs: Q[] = [q]; xs.push(p); console.log(xs.length, same(xs[0]!, q), same(xs[1]!, p), xs.indexOf(p), xs.includes(q)); xs[0] = p; console.log(same(xs[0], p), same(q, xs[5]));
const ys = [...xs, q]; console.log(same(ys[2]!, q), same(ys.slice(2)[0]!, q), same(ys.splice(2, 1)[0]!, q), ys.length); const more: Q[] = [q, p]; ys.push(...more);
console.log(same(ys.pop()!, p), same(ys.shift()!, p)); for (const y of ys) console.log(same(y, q), same(y, p)); const [first, second] = ys; console.log(same(first!, p), same(q, second));`,
  },
  {
    id: "maps-and-sets",
    src: `${Q}
const m = new Map<string, Q>([["a", q]]); m.set("b", p); console.log(m.size, m.has("a"), same(m.get("a")!, q), same(p, m.get("b")), same(q, m.get("c")));
for (const [k, v] of m) console.log(k, same(v, q)); for (const v of m.values()) console.log(same(v, p)); m.delete("a"); console.log(same(q, m.get("a"))); m.clear();
const byQ = new Map<Q, number>([[q, 1]]); byQ.set(p, 2); console.log(byQ.get(q), byQ.get(p), byQ.get({ x: 1 })); for (const k of byQ.keys()) console.log(same(k, q));
const s = new Set<Q>([q]); s.add(p); console.log(s.size, s.has(q), s.has({ x: 1 })); for (const v of s) console.log(same(v, q)); console.log(same([...s][1]!, p)); s.delete(q); console.log(s.size); s.clear();`,
  },
  // The check for a missing Map or Set (S119) hands on the one it was given.
  {
    id: "a-loop-over-a-map-or-set-that-may-be-missing",
    src: `${Q}
let m: Map<string, Q>; let s: Set<Q>; const fill = (): void => { m = new Map([["a", q]]); s = new Set([p]); }; fill();
function go(): void { m.forEach((v, k) => { console.log(k, same(v, q)); }); s.forEach((v) => { console.log(same(v, p)); }); for (const [, v] of m) console.log(same(v, q)); for (const v of s) console.log(same(v, p)); } go();`,
  },
  {
    id: "async-functions",
    src: `${Q}
const later = async (x: Q): Promise<Q> => { await null; return x; };
async function main(): Promise<void> { console.log(same(await later(q), q), same(await later(p), q)); const h = later(p); console.log(same(await h, p), same(await h, p)); }
void main();`,
  },
  {
    id: "looked-at",
    src: `${Q}
console.log(same(q, q), q, JSON.stringify(q), q === p, q !== p, !q, [q].length); console.error(q); q.x++; q.x += 2; console.log(p.x, q.x, \`\${q.x}\`);
const e = (i: number): Q | string => (i === 0 ? q : "s"); console.log(e(0) === q, e(1) === "s", e(1) === q);`,
  },
  {
    id: "object-assign",
    src: `${Q} const o = Object.assign(q, { x: 3 }); console.log(same(o, q), q.x);`,
  },
  // One row for each entry of the list no other row is shown to reach.
  { id: "field-get", src: `${Q} class N { constructor(readonly q: Q) {} } const nn = new N(q); console.log(same(nn.q, q), same(nn.q, p));` },
  { id: "field-inc-dec", src: `${Q} class C { n = 0; constructor(public q: Q) {} } const c = new C(q); c.n++; console.log(c.n, c.n--, c.n, same(c.q, q));` },
  {
    id: "instance-of",
    src: `${Q} class W { constructor(readonly q: Q) {} } class V extends W {} const ws: W[] = [new W(q), new V(p)]; for (const w of ws) console.log(w instanceof V, same(w.q, q));`,
  },
  {
    id: "is-undefined",
    src: `${Q} function at(x?: Q): string { return x === undefined ? "none" : same(x, q); } let u: Q | undefined; console.log(at(), at(q), at(p), u === undefined, typeof u === "undefined", same(q, u)); u = q; console.log(u === undefined, same(u, q));`,
  },
  {
    // Other record types may come from anywhere.
    id: "unrelated-sources",
    src: `${Q}
const j = JSON.parse('{"y":2}') as { y: number }; const m = /(?<w>a)/.exec("a"); console.log(j.y, m?.groups?.["w"], process.env["NO_SUCH_VARIABLE"], same(q, q), same(p, q)); const bytes = new Uint8Array(2); bytes[1] = 7; console.log(bytes.join());
const { y, ...others } = { y: 1, z: 2 }; console.log(y, others.z, Object.entries({ a: 1 }).length, [3, 1].map((n) => n + 1).join());`,
  },
]
  // These programs build in the one dynamic world (IrModule.sharedDynamic), where the record
  // is a dynamic object and the comparison isn't one across unions.
  .concat([
    { id: "json-parse", src: `${Q} const j = JSON.parse('{"x":1}') as Q; console.log(same(j, j));` },
    { id: "unknown-array", src: `${Q} const a: unknown = [q]; const xs = a as Q[]; console.log(same(xs[0]!, q));` },
    { id: "json-parse-holder", src: `${Q} const j = JSON.parse('{"h":{"x":1}}') as { h: Q }; console.log(same(j.h, j.h));` },
    { id: "timer-argument", src: `${Q} setTimeout((x: Q) => console.log(same(x, q)), 1, q);` },
  ]);

const MAY_COPY = /^comparisons of union-typed values \(narrow first.*the program has records of a compared type that may be copies/m;
const refused = (id: string, src: string): Row => ({ id, src, refuses: /^SC1090( SC1090)*$/, refusesText: MAY_COPY });
const E = `type E = { [k: string]: string | undefined }; const f = (e: E | null): E | null => e; const g = (e: E | undefined): E | undefined => e;`;

const REFUSED: Row[] = [
  // Sources that build anew today (GH #706).
  refused("process-env", `${E} console.log(f(process.env) === g(process.env));`),
  refused("match-groups", `type G = { [k: string]: string }; const m = /(?<a>x)/.exec("x")!; const f = (g: G | null): G | null => g; const g = (g: G | undefined): G | undefined => g; console.log(f(m.groups!) === g(m.groups));`),
  refused("emit-argument", `import { EventEmitter } from "node:events"; ${Q}
const e = new EventEmitter(); e.on("a", (x: Q) => console.log(same(x, q))); e.emit("a", q);`),
  refused("emit-kept-by-a-class", `import { EventEmitter } from "node:events"; ${Q}
class K extends EventEmitter { got: Q | null = null; take(x: Q): void { this.got = x; } } const k = new K(); k.on("a", (x: Q) => k.take(x)); k.emit("a", q); console.log(same(k.got, q));`),
  refused("emit-in-array", `import { EventEmitter } from "node:events"; ${Q}
const e = new EventEmitter(); e.on("a", (x: Q[]) => console.log(same(x[0]!, q))); e.emit("a", [q]);`),
  refused("once-argument", `import { EventEmitter } from "node:events"; ${Q}
const e = new EventEmitter(); e.once("a", (n: number, x: Q) => console.log(n, same(x, q))); e.emit("a", 1, q);`),
  // Records the compiler makes.
  refused("class-statics", `class C { static x = 1; n = 1; } ${Q} const w: Q = C; console.log(same(w, w));`),
  refused("class-statics-in-array", `class C { static x = 1; n = 1; } ${Q} const w: Q[] = [C]; console.log(same(w[0]!, w[0]));`),
  refused("width-copy", `${Q} const wide = { x: 1, y: 2 }; const n: Q = wide; console.log(same(n, n));`),
  refused("rest-of-a-record", `${Q} const { y, ...r } = { x: 1, y: 2 }; console.log(y, same(r, r));`),
  // Dynamic values checked into the type, or into one that holds it.
  refused("unknown-cast", `${Q} const a: unknown = q; console.log(same(a as Q, a as Q));`),
  refused("boxed-holder", `${Q} const a: unknown = { h: q }; console.log(typeof a, same(q, q));`),
  refused("structured-clone", `${Q} const c = structuredClone(q); console.log(same(c, q));`),
  // Through the runtime's own code.
  refused("promise-then", `${Q} void Promise.resolve(q).then((x) => console.log(same(x, q)));`),
  refused("promise-all", `${Q} void (async (): Promise<void> => { const [a] = await Promise.all([Promise.resolve(q)]); console.log(same(a, q)); })();`),
  refused("new-promise", `${Q} void (async (): Promise<void> => { console.log(same(await new Promise<Q>((done) => done(q)), q)); })();`),
  refused("generator", `${Q} function* gen(): Generator<Q> { yield q; } for (const x of gen()) console.log(same(x, q));`),
  refused("sort-callback", `${Q} const xs = [q, p].sort((a, b) => a.x - b.x); console.log(same(xs[0]!, q));`),
  refused("object-values", `${Q} const o: Record<string, Q> = { a: q }; console.log(same(Object.values(o)[0]!, q));`),
  refused("thrown-holder", `${Q} try { throw [q]; } catch (e) { console.log(Array.isArray(e), same(q, q)); }`),
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    const at = (r: Row): Row => (overlay ? { ...r, id: `${r.id}-overlay`, narrowingOverlay: true } : r);
    describe(`records across unions (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const row of KEPT) test(`kept: ${row.id}`, () => check(at(row), backend), 120_000);
      for (const row of REFUSED) test(`refused: ${row.id}`, () => check(at(row), backend), 120_000);
    });
  }
}

/* The list itself, asked one node at a time about a record type "q". */
describe("the list of sources", () => {
  const q = { kind: "record", shapeId: "q" };
  const num = { kind: "f64" };
  const loc = { file: "a.ts", start: 0, end: 0, line: 1, column: 1 };
  const written = new WeakSet<object>();
  const fn = (name: string, body: unknown[], params: unknown[] = []): IrFunction =>
    ({ name, params, locals: [{ id: "l", name: "l", type: q }, { id: "n", name: "n", type: num }], body, returnType: num }) as unknown as IrFunction;
  const cls = { def: { name: "C" }, base: null, subclasses: [], fields: new Map([["f", q]]), methods: new Map(), ctorParams: [], staticFields: [] };
  const L = { globalsList: [], writtenRecords: written, classes: new Map([["C", cls]]), shapes: new Map([["r", { fields: [{ name: "q", type: q }] }], ["s", { fields: [{ name: "n", type: num }] }]]), unions: new Map([["u", { arms: [q, num] }]]) } as unknown as Lowerer;
  const kept = (stmts: unknown[], ...more: IrFunction[]): boolean =>
    new RecordSources(L, [fn("main", stmts), fn("g", []), fn("%C.constructor", []), fn("%C.m", []), ...more]).keepReferences("q");
  const use = (e: object): unknown => ({ kind: "exprStmt", expr: { loc, ...e }, loc });
  const source = (file: string): string => readFileSync(new URL(`../src/ir/nodes/${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const kindsIn = (text: string): string[] => [...new Set([...text.matchAll(/\bkind: "(\w+)"/g)].map((m) => m[1]!))].sort();
  const exprKinds = kindsIn(readdirSync(new URL("../src/ir/nodes/expr", import.meta.url)).map((f) => source(`expr/${f}`)).join("\n"));
  const methods = (name: string): string[] =>
    [...new RegExp(`export type ${name} =([^;]*);`).exec(source("intrinsics.ts"))![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
  const parts = { callee: "g", className: "C", method: "m", field: "f" };

  test("the expressions that answer the record", () => {
    expect(exprKinds.length).toBeGreaterThan(80);
    expect(exprKinds.filter((kind) => kept([use({ kind, ...parts, type: q })])).join(" ")).toBe(
      "arrayGet arrayLit assignExpr awaitExpr call callValue chainRecv classRef closure downcast fieldGet logical mapNew new nullish optChain " +
        "orDefault present recordGet recordKeyGet selfRef seqExpr setNew slotUndef ternary unionDisc unionNarrow unionWrap upcast varRef virtualCall",
    );
  });

  test("the expressions that only look at it", () => {
    const operand = { kind: "varRef", localId: "l", type: q, loc };
    const looks = (kind: string): boolean => kept([use({ kind, ...parts, operand, type: num })]);
    expect(exprKinds.filter((k) => looks(k) && !kept([use({ kind: k, ...parts, type: q })])).join(" ")).toBe(
      "arrHasUndef bin fieldIncDec instanceOf isUndef jsonStringify recordOrder toBool unionEq unionIsTag",
    );
  });

  test("the methods of arrays, Maps and Sets", () => {
    const of = (kind: string, name: string): string => methods(name).filter((method) => kept([use({ kind, method, args: [], type: q })])).join(" ");
    expect(of("arrIntrinsic", "IrArrIntrinsicMethod").split(" ").sort().join(" ")).toBe("includes indexOf length pop push pushSpread shift slice splice");
    expect(of("mapIntrinsic", "IrMapIntrinsicMethod").split(" ").sort().join(" ")).toBe("clear delete get has iterCount iterEnter iterExit iterKey iterLive iterValue set size");
    expect(of("setIntrinsic", "IrSetIntrinsicMethod").split(" ").sort().join(" ")).toBe("add clear delete has iterCount iterEnter iterExit iterKey iterLive size toArray");
  });

  test("the statements", () => {
    const value = { kind: "varRef", localId: "n", type: num, loc };
    const iterable = { kind: "varRef", localId: "a", type: { kind: "array", elem: num }, loc };
    const all = kindsIn(source("stmts.ts"));
    expect(all.filter((kind) => kept([{ kind, loc, value, obj: value, iterable, localId: "n", catchLocalId: null }])).join(" ")).toBe(
      "arraySet assign block break bytesSet continue doWhile exprStmt fieldSet for forOf if recordKeyDelete recordKeySet recordOrderSet " +
        "recordSet rethrow return runtimeFence switch throw tryCatch varDecl while",
    );
  });

  test("anything new refuses", () => {
    expect(kept([use({ kind: "brandNew", type: q })])).toBe(false);
    for (const type of [{ kind: "array", elem: q }, { kind: "promise", inner: q }, { kind: "union", unionId: "u" }, { kind: "object", className: "C" }, { kind: "map", key: num, value: q }, { kind: "func", params: [q], ret: num }, { kind: "brandNewType" }]) {
      expect(kept([use({ kind: "brandNew", type })]), type.kind).toBe(false);
      expect(kept([use({ kind: "brandNew", args: [{ kind: "varRef", localId: "x", type, loc }], type: num })]), type.kind).toBe(false);
    }
    expect(kept([use({ kind: "brandNew", type: num })])).toBe(true);
    expect(kept([{ kind: "brandNewStatement", loc }])).toBe(false);
    expect(kept([use({ kind: "arrIntrinsic", method: "brandNew", args: [], type: q })])).toBe(false);
    expect(kept([use({ kind: "call", callee: "elsewhere", args: [], type: q })])).toBe(false);
    expect(kept([use({ kind: "fieldGet", className: "%Runtime", field: "f", type: q })])).toBe(false);
  });

  test("the types that can hold the record", () => {
    // Every kind of IrType, each built to hold "q" where it can hold anything.
    const kinds = kindsIn(/export type IrType =([\s\S]*?);\n/.exec(source("types.ts"))![1]!);
    const holds: Record<string, [object, boolean]> = {
      record: [q, true], union: [{ kind: "union", unionId: "u" }, true], object: [{ kind: "object", className: "C" }, true],
      classval: [{ kind: "classval", className: "C" }, true], func: [{ kind: "func", params: [num], ret: q }, true],
      array: [{ kind: "array", elem: q }, true], set: [{ kind: "set", elem: q }, true], map: [{ kind: "map", key: num, value: q }, true],
      promise: [{ kind: "promise", inner: q }, true], generator: [{ kind: "generator", yieldT: num, retT: num, nextT: q }, true],
    };
    for (const kind of kinds) holds[kind] ??= [{ kind, elem: "u8" }, false];
    const answers = (type: object): boolean => !kept([use({ kind: "brandNew", type })]);
    expect(Object.fromEntries(kinds.map((kind) => [kind, answers(holds[kind]![0])]))).toEqual(Object.fromEntries(kinds.map((kind) => [kind, holds[kind]![1]])));
    expect(kinds.filter((kind) => holds[kind]![1]).sort().join(" ")).toBe("array classval func generator map object promise record set union");
    expect(kinds.length).toBe(43);
    // A record holds the record through its fields, and only then.
    expect(answers({ kind: "record", shapeId: "r" })).toBe(true);
    expect(answers({ kind: "record", shapeId: "s" })).toBe(false);
  });

  test("a literal the lowering made refuses", () => {
    const lit = { kind: "recordLit", fields: [], type: q, loc };
    const main = [{ kind: "exprStmt", expr: lit, loc }];
    expect(kept(main)).toBe(false);
    written.add(lit);
    expect(kept(main)).toBe(true);
  });

  test("a function only the runtime can call refuses", () => {
    const listener = fn("listener", [], [{ localId: "p", name: "p", type: q }]);
    expect(kept([], listener)).toBe(false);
    expect(kept([use({ kind: "closure", fnName: "listener", captures: [], type: num })], listener)).toBe(true);
    expect(kept([use({ kind: "brandNew", fnName: "listener", type: num })], listener)).toBe(false);
  });
});
