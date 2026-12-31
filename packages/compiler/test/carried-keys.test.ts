/* Keys a record's type does not name, kept by a checked conversion (GH #1428,
 * SEMANTICS.md S115 (d)): which shapes keep them, the closed list of helpers
 * that make a record from a record, and the readers' answers on both lanes. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { RECORD_COPIES, RECORD_READERS } from "../src/frontend/lowering/carried-helpers.js";
import { carryingShapes } from "../src/frontend/lowering/carried-keys.js";
import type { CarryFacts } from "../src/frontend/lowering/carried-copies.js";
import type { IrExpr, IrFunction, IrRecordShape, IrType } from "../src/ir/nodes.js";
import { defineRows } from "./u3u4-rows.js";

describe("the helpers that make a record from a record", () => {
  /** Every other helper family: it neither makes a record from a record's
   * fields nor reads a record's keys. A new family goes here, or, if it does,
   * into carried-helpers.ts. */
  const OTHERS = `
arr arr.at arr.concat arr.dyn arr.empty arr.filterNarrow arr.flatMap arr.fromLen arr.fromMap arr.idxOr
arr.indexOf arr.sortBadCmp arr.sortCmpStr arr.width arrunion assert assert.iferr buffer.alloc
builtin bytes carried carried.copy cexit.err cexit.union cfbox citer cname console copy cp.stdioMode cpopts.encPresent
cpopts.execFile cpopts.execSync cpopts.spawn crypto.randomInt cview deferred.read dual dyn.filter dyn.flatinto
dyn.flatmap dyn.inrecv dyn.lcmp dynns emitter emitter.emitDispatch emitter.emitGen emitter.nameOf env.snapshot
errors.received errv event.node eventUnknown execErr execFileAsync execFileAsync.v fence.fn fenced fn.adapt
fn.width fnval.spawnres fs.modeChk fs.modeMsg fs.openSyncMode g g.dec g.json g.lv g.npm g.s g.sopt gen.drain
gensame headers.snapshot idx.inherited in.protofence in.protomiss in.undefrecv in.undefrecv.any init it iter
iter.drain iter.proto iter.values jsin.arr jsin.elems jsin.union json.load key.proto key.stop map map.forEach
map.groupBy map.seed map.seedDyn math mfn narrow.owed nullish.retag obj obj.forInLive obj.fromEntries
obj.fromEntries.dyn obj.hopShadow obj.tostr object.groupBy ordsnap privguard privin.guard
proc.exitCodeMsg process promise.try proto rec.haskey regex regex.groups server.endcb server.opts
server.recvret server.setHeaderU server.voidcb set set.forEach shallow sopt sp.forEach spec.d spec.e spec.ok
spec.t strdec swtdz tdz tdzv then thisas thrown.lift thrown.opaque thrown.union ti timer.argsthunk
timer.droparg timer.dropret tup.arr tuple.void typed.from undef undef.fence undef.iter undef.recv undef.set
union.cbfield union.narrow union.recv union.retag union.same union.strand unit.strand ustr.dead util.dynnum
util.dynstr util.fmtapply util.fmtarg util.fmtcall util.fmtspecs util.fmtv util.inspm util.styleText viewret
weakset.seed write.cbthunk xdg xkeys xvals`.trim().split(/\s+/);

  test("every helper family of the lowering is sorted", () => {
    const dir = join(import.meta.dirname, "../src/frontend");
    const found = new Set<string>();
    for (const f of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      if (!f.endsWith(".ts")) continue;
      for (const m of readFileSync(join(dir, f), "utf8").matchAll(/`%([a-zA-Z]+(?:\.[a-zA-Z]+)*)\.\$\{/g)) found.add(m[1]!);
    }
    // (their names are `%obj.${"keys" | "values" | "entries"}`: found as "obj")
    for (const f of ["obj.values", "obj.entries"]) found.add(f);
    expect([...found].sort()).toEqual([...OTHERS, ...Object.keys(RECORD_COPIES), ...RECORD_READERS].sort());
  });
});

describe("the shapes that keep them", () => {
  const rec = (shapeId: string): IrType => ({ kind: "record", shapeId });
  const loc = { file: "a.ts", start: 0, end: 0 } as unknown as IrFunction["loc"];
  const shapes = new Map(([
    { id: "none", fields: [] },
    { id: "one", fields: [{ name: "a", type: { kind: "f64" } }] },
    { id: "holds", fields: [{ name: "x", type: rec("none") }] },
    { id: "index", fields: [], indexValue: { kind: "f64" } },
    { id: "tuple", fields: [], tuple: true },
  ] as unknown as IrRecordShape[]).map((s) => [s.id, s]));
  const fn = (name: string, params: IrType[], body: unknown[]): IrFunction =>
    ({ name, params: params.map((type, i) => ({ localId: `p.${i}`, name: "p", type })), returnType: { kind: "void" }, locals: [], body, loc }) as unknown as IrFunction;
  const fill = (type: IrType): unknown => ({ kind: "exprStmt", expr: { kind: "dynCheck", value: { kind: "x" }, type } });
  const show = (type: IrType): unknown => ({ kind: "exprStmt", expr: { kind: "dynFrom", value: { kind: "x", type }, type: { kind: "dyn" } } });
  const facts = (more: Partial<CarryFacts>): CarryFacts =>
    ({ shapes, unions: new Map(), carryCopies: [], carryAnchors: new Map(), carryRests: new Set(), carryLost: false, carrySites: new WeakMap(), ...more }) as unknown as CarryFacts;
  const set = (...fns: IrFunction[]): string[] => [...carryingShapes(fns, facts({})).set].sort();

  test("one a conversion fills and a reader meets", () => {
    expect(set(fn("f", [], [fill(rec("none")), show(rec("none"))]))).toEqual(["none"]);
    expect(set(fn("f", [], [fill(rec("none"))]), fn("%obj.keys.3", [rec("none")], []))).toEqual(["none"]);
    expect(set(fn("f", [], [fill(rec("holds")), show({ kind: "array", elem: rec("none") })]))).toEqual(["none"]);
  });
  test("a function's arguments go the other way", () => {
    expect(set(fn("f", [], [show({ kind: "func", params: [rec("none")], ret: { kind: "void" } }), show(rec("none"))]))).toEqual(["none"]);
  });
  test("not one only filled, only read, or with a place for its keys", () => {
    expect(set(fn("f", [], [fill(rec("none"))]))).toEqual([]);
    expect(set(fn("f", [], [show(rec("none"))]), fn("%rec.width.3", [rec("none")], []))).toEqual([]);
    for (const id of ["one", "index", "tuple"]) expect(set(fn("f", [], [fill(rec(id)), show(rec(id))]))).toEqual([]);
  });
  test("none at all where a copy cannot keep them, or its note is gone", () => {
    const both = fn("f", [], [fill(rec("none")), show(rec("none"))]);
    expect(set(both, fn("%cls.width.3", [rec("none")], []))).toEqual([]);
    const recv = { kind: "varRef", localId: "h.0", type: rec("none"), loc } as unknown as IrExpr;
    const note = { sources: [{ recv, later: new Set<string>() }], simple: true, at: "a", to: rec("none") };
    const lit = { kind: "exprStmt", expr: { kind: "recordLit", fields: [], carry: 0, type: rec("none") } };
    expect([...carryingShapes([both, fn("g", [], [lit])], facts({ carryCopies: [note] })).set]).toEqual(["none"]);
    expect([...carryingShapes([both], facts({ carryCopies: [note] })).set]).toEqual([]);
    expect([...carryingShapes([both], facts({ carryLost: true })).set]).toEqual([]);
  });
});

describe("beside a later change of an object's keys", () => {
  const rec = (shapeId: string): IrType => ({ kind: "record", shapeId });
  const DYN: IrType = { kind: "dyn" };
  const shapes = new Map(([{ id: "none", fields: [] }, { id: "index", fields: [], indexValue: { kind: "f64" } }, { id: "one", fields: [{ name: "a", type: { kind: "f64" } }] }] as unknown as IrRecordShape[]).map((s) => [s.id, s]));
  const fn = (name: string, params: IrType[], returnType: IrType, ...exprs: unknown[]): IrFunction =>
    ({ name, params: params.map((type, i) => ({ localId: `p.${i}`, name: "p", type })), returnType, locals: [], body: exprs.map((expr) => ({ kind: "exprStmt", expr })), loc: { file: "a.ts", start: 0, end: 0 } }) as unknown as IrFunction;
  const facts = { shapes, unions: new Map(), carryCopies: [], carryAnchors: new Map(), carryRests: new Set(), carryLost: false, carrySites: new WeakMap(), classes: new Map() } as unknown as CarryFacts;
  const uses = [{ kind: "dynCheck", value: { kind: "libCall", fn: "json.parse", args: [] }, type: rec("none") }, { kind: "dynFrom", value: { kind: "x", type: rec("none") }, type: DYN }];
  const set = (helpers: IrFunction[], ...exprs: unknown[]): string[] => [...carryingShapes([fn("f", [], { kind: "void" }, ...uses, ...exprs), ...helpers], facts).set];
  const loc = { file: "a.ts", start: 7, end: 9 };
  const assign = (target: string, onto = "none", from = "none"): unknown => ({ kind: "call", callee: "%obj.assign.1", args: [{ kind: target, type: rec(onto), fields: [] }, { kind: "varRef", type: rec(from) }], loc });
  const remove = { kind: "libCall", fn: "om.delete", args: [], loc };
  const capture = fn("%rec.capture.2", [rec("none")], rec("index"));

  test("a copy Node does not make ends it, a new object does not", () => {
    for (const change of [assign("varRef"), remove]) {
      expect(set([capture], change)).toEqual([]);
      expect(set([], change)).toEqual(["none"]);
    }
    expect(set([capture], assign("recordLit"))).toEqual(["none"]);
    expect(set([capture])).toEqual(["none"]);
  });
  test("only a change that can meet the copied object does", () => {
    expect(set([capture], assign("varRef", "one", "one"))).toEqual(["none"]);
    expect(set([capture], assign("varRef", "index", "one"))).toEqual([]);
    // (keys of a value that keeps them, given to an object with another copy)
    const other = fn("%rec.width.3", [rec("one")], rec("index"));
    expect(set([other], assign("varRef", "one", "one"))).toEqual(["none"]);
    expect(set([other], assign("varRef", "one", "none"))).toEqual([]);
  });
  test("a copy of a literal written in its place is nobody else's", () => {
    const copy = (kind: string): unknown => ({ kind: "call", callee: "%rec.capture.2", args: [{ kind, type: rec("none"), fields: [] }], loc });
    expect(set([capture], copy("recordLit"), remove)).toEqual(["none"]);
    expect(set([capture], copy("recordLit"), copy("varRef"), remove)).toEqual([]);
  });
  test("the reason names the change", () => {
    expect(carryingShapes([fn("f", [], { kind: "void" }, ...uses, remove), capture], facts).why).toMatch(/change of the keys.*a\.ts:7$/);
  });
  test("a checked conversion of a value something else holds is such a copy", () => {
    const held = { kind: "dynCheck", value: { kind: "varRef", type: DYN }, type: rec("index") };
    expect(set([], held, remove)).toEqual([]);
    expect(set([], held)).toEqual(["none"]);
    expect(set([], { ...held, value: { kind: "libCall", fn: "json.parse", args: [] } }, remove)).toEqual(["none"]);
  });
});

const GET = `function get<T>(text: string, like: T): T { return text === "" ? like : (JSON.parse(text) as T); }
function cast<T>(v: unknown, like: T): T { return v === 0 ? like : (v as T); }
`;
defineRows("GH #1428 keys of a value cast to a type without fields", [
  {
    id: "GH1428-01 a stored value of type T = {} goes through a migration and back",
    entry: "main.ts",
    src: `const store = new Map<string, string>();
function load<T>(key: string, fallback: T): T { const t = store.get(key); return t === undefined ? fallback : (JSON.parse(t) as T); }
function save(key: string, v: unknown): void { store.set(key, JSON.stringify(v)); }
function up(old: unknown): unknown {
  const o = old as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(o)) out[k] = o[k];
  out["v"] = 2;
  return out;
}
store.set("s", '{"v":1,"best":[3,1],"who":{"n":"a"},"10":1,"2":2}');
save("s", up(load("s", {})));
console.log(store.get("s"));
const again = load("s", {});
save("s", again);
console.log(JSON.stringify(again), Object.keys(again).length, store.get("s"));`,
  },
  {
    id: "GH1428-02 every reader sees them, in Node's order",
    entry: "main.ts",
    src: `${GET}const h = get('{"z":1,"b":{"y":[1,{"q":null}]},"__proto__":3,"10":"t"}', {});
const k: string = "z";
console.log(Object.keys(h).join(), JSON.stringify([h]), JSON.stringify({ h }, null, 1));
for (const x in h) console.log(x);
console.log(h, [h], "z" in h, "no" in h, k in h, Object.hasOwn(h, k), "b" in h ? "b" : "none");
const e = get("{}", {});
console.log(e, JSON.stringify(e), Object.keys(e).length);`,
  },
  {
    id: "GH1428-03 one object, seen from both sides, and frozen",
    entry: "main.ts",
    src: `${GET}const box = { v: get('{"n":{"a":1},"l":[1]}', {}) };
const u: unknown = box.v; const v: unknown = box.v;
console.log(u === v);
(u as any).l.push(2); (u as any).late = 1; (v as any).n.a = 5;
console.log(JSON.stringify(box.v), JSON.stringify(v), Object.keys(box.v).join());
const h = get('{"a":1}', {});
const w: unknown = h;
console.log(Object.isFrozen(h), Object.isFrozen(w));
Object.freeze(w);
console.log(Object.isFrozen(h), Object.isExtensible(h));`,
  },
  {
    id: "GH1428-04 beside other things without fields",
    entry: "main.ts",
    src: `${GET}class Empty {}
const e = new Empty(); const plain = {};
const w = new WeakMap<object, string>();
const h = get('{"laps":3}', {});
w.set(h, "h"); w.set(plain, "p"); w.set(e, "e");
console.log(w.get(h), w.get(plain), w.get(e), JSON.stringify(h), JSON.stringify(plain), e, plain, h);`,
  },
  {
    id: "GH1428-05 a value of another kind under a key a later cast names stops by name",
    entry: "main.ts",
    src: `${GET}const box = { v: get('{"laps":"x"}', {}) };
const u: unknown = box.v;
const xs: { laps?: number }[] = [];
xs.push(u as { laps?: number });
console.log("not reached");`,
    fence: { text: /expected number \| undefined at \$\.laps, got string/, stdout: "" },
  },
  {
    id: "GH1428-06 spread, rest and Object.assign keep them in a new object",
    entry: "main.ts",
    src: `${GET}const h = get('{"z":1,"b":{"y":1},"__proto__":3,"10":"t"}', {});
const c = { ...h }; const { ...r } = h; const g = get('{"q":1,"b":2}', {}); const o = Object.assign({}, g); const p = Object.assign({}, g, get('{"r":1}', {}));
console.log(c, r, o, p, JSON.stringify([c, o]), JSON.stringify(r));
const box = { v: { ...h }, l: [{ ...h }] }; const any: unknown = { ...h };
console.log(box, any, "z" in c, "no" in c);`,
  },
  {
    id: "GH1428-07 into a Record",
    entry: "main.ts",
    src: `${GET}const h = get('{"laps":3,"name":"x","10":[1]}', {});
const rec: Record<string, unknown> = { first: 0, ...h, laps: 4 };
console.log(rec, JSON.stringify(rec));`,
  },
  {
    id: "GH1428-10 into a type with fields whose keys nothing reads",
    entry: "main.ts",
    src: `${GET}const h = get('{"laps":3,"name":"x","10":[1]}', {});
function start(o: { laps?: number; name?: string }): string { return (o.name ?? "none") + (o.laps ?? 0); }
console.log(start(h), start({ ...h }), JSON.stringify(h));`,
  },
  {
    id: "GH1428-08 load, migrate with a spread, write, load again",
    entry: "main.ts",
    src: `const disk = new Map<string, string>([["s", '{"laps":3,"name":"x","old":true}']]);
function load<T>(k: string, d: T): T { const t = disk.get(k); return t === undefined ? d : (JSON.parse(t) as T); }
const rec: Record<string, unknown> = { ...load("none", {}), ...load("s", {}), version: 2 };
delete rec["old"]; disk.set("s", JSON.stringify(rec));
const { ...copy } = load("s", {}); disk.set("t", JSON.stringify(copy));
console.log(disk.get("t") === disk.get("s"), copy, load("t", {}));`,
  },
  {
    id: "GH1428-09 a callable toJSON stops by name",
    entry: "main.ts",
    src: `${GET}const h = get('{"a":1}', {}); const u: any = h;
u.toJSON = () => 5;
console.log("before"); console.log(JSON.stringify(h));`,
    fence: { text: /toJSON/, stdout: "before\n" },
  },
  {
    id: "GH1428-11 a copy of an object whose keys change later agrees with it",
    entry: "main.ts",
    src: `${GET}const h = get('{"a":1,"b":2}', {});
const x = {}; const r: Record<string, number> = x;
Object.assign(x, h);
console.log(Object.keys(r).length === Object.keys(x).length);`,
  },
  {
    id: "GH1428-12 nor does a delete in dynamic code part them",
    entry: "main.ts",
    src: `${GET}const x = get('{"a":1,"c":3}', {}); const q: any = x; const r: Record<string, number> = x;
for (const k of Object.keys(q)) delete q[k];
console.log(Object.keys(r).length === Object.keys(x).length);`,
  },
  {
    id: "GH1428-13 Object.assign onto an object nothing copies",
    entry: "main.ts",
    src: `${GET}const x = {}; Object.assign(x, get('{"a":1}', {})); Object.assign(x, get('{"b":[2]}', {}));
const { ...y } = x; const z = Object.assign({}, x);
console.log(x, y, z, JSON.stringify(x), Object.keys(x).length);`,
  },
  {
    id: "GH1428-14 a change of an object of another type leaves the keys",
    entry: "main.ts",
    src: `const text = '{"won":{"x":1,"y":2},"n":3}';
const p = JSON.parse(text) as { won?: Record<string, number> }; const s = JSON.parse(text) as {};
const won: Record<string, number> = p.won ?? {};
const at = { x: 0, y: 0 }; Object.assign(at, { x: 3 });
const faces: any = { start: 1, end: 2 }; delete faces.start;
console.log(Object.keys(won), JSON.stringify(s), at, JSON.stringify(faces));`,
  },
  {
    id: "GH1428-15 a change under the type of a copy's copy does not",
    entry: "main.ts",
    src: `${GET}const h = get('{"a":1,"b":2}', {});
const x = {}; const r: Record<string, number> = x; const r2: Record<string, unknown> = r;
Object.assign(r2, h);
console.log(Object.keys(x).length === Object.keys(r2).length);`,
  },
]);
