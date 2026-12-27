/* A key that holds undefined, of a record whose type gets its `?` only after
 * the code that makes, writes or lists the record was lowered (GH #1066,
 * SEMANTICS.md S091 (b)): `{ first: X | undefined }` and `{ first?: X }` are
 * one shape, and the `?` joins it when the second type is first read. Most of
 * these programs lose the key: late-optional-lost-rows.ts has what they print.
 * Only a program that needs a closed slot is lowered again with the field
 * optional from the start, to see whether that changes anything
 * (frontend/lowering/record-order/late-rounds.ts); those rows are in
 * wasm-closed-result.test.ts (`result-late-*`). The rows with a missing record
 * are in late-optional-missing-rows.ts. */
import { mkdtempSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { LateRounds, sameModule, type LatePass } from "../src/frontend/lowering/record-order/late-rounds.js";
import { unnotedShapes } from "../src/frontend/lowering/record-order/makers.js";
import { noteUndecided } from "../src/frontend/lowering/record-order/undecided.js";
import type { IrModule, IrRecordShape, IrStmt, IrType } from "../src/ir/nodes.js";
import { FLOW } from "./late-optional-flow-rows.js";
import { AS_DEVELOP, LOST, type Lost } from "./late-optional-lost-rows.js";
import { MISSING, MISSING_STAYS } from "./late-optional-missing-rows.js";
import { check, type Row } from "./two-lane-rows.js";

const DOOR = `interface Door { id: string; lock: string | undefined }
interface Saved { id: string; lock?: string }
`;
/** Reads a Door as the type with the `?`. */
const REPORT = "function report(d: Door): void { const s: Saved = d; console.log(s, Object.keys(s).join()); }\n";
/** Meets the type with the `?` last, in a loop. */
const LAST = `for (const id of ["z"]) { const s: Saved = { id }; console.log(s, Object.keys(s).join()); }`;
const door = (id: string, body: string, last = LAST): Row => ({ id, src: `${DOOR}${body}\n${last}\nexport {};` });
const row = (id: string, src: string): Row => ({ id, src: `${src}\nexport {};` });

/** Ten types, each with two fields of the one before: deep equality is a chain
 * of helpers that each call the next twice. */
const DEEP_TYPES: Row = { nodeTypes: true, id: "deep-types", src: `import { isDeepStrictEqual } from "node:util";
interface T0 { k: number; first: string | undefined }
${Array.from({ length: 10 }, (_, i) => `interface T${i + 1} { a: T${i}; b: T${i}; k${i + 1}: number }`).join("\n")}
function m0(k: number): T0 { return { k, first: undefined }; }
${Array.from({ length: 10 }, (_, i) => `function m${i + 1}(k: number): T${i + 1} { return { a: m${i}(1), b: m${i}(k), k${i + 1}: 1 }; }`).join("\n")}
console.log(isDeepStrictEqual(m10(1), m10(1)), isDeepStrictEqual(m10(1), m10(2)), Object.keys(m0(1)).join());
for (const k of [9]) { const o: { k: number; first?: string } = { k }; console.log(o); }
export {};` };

const LATE: Row[] = [
  // The forms of the issue.
  door("write", `function open(d: Door): void { d.lock = undefined; }\n${REPORT}const d: Door = { id: "a", lock: "x" }; open(d); report(d);`, ""),
  door("literal", `function make(): Door { return { id: "a", lock: undefined }; }\n${REPORT}report(make());`, ""),
  door("spread", `const base = { id: "a" };\nfunction make(): Door { return { ...base, lock: undefined }; }\n${REPORT}report(make());`, ""),
  door("rest", `function make() { const all = { n: 1, id: "a", lock: undefined as string | undefined }; const { n, ...d } = all; return d; }\n${REPORT}report(make());`, ""),
  door("loop", `function make(id: string): Door { return { id, lock: undefined }; }\nconsole.log(make("a"), Object.keys(make("b")).join());`),
  // Other ways to make a record.
  door("possible", `function make(id: string): Door { return { id, lock: ["x"].find((x) => x === id) }; }\nconsole.log(make("a"), make("x"));`),
  door("order", `function make(): Door { return { lock: undefined, id: "a" }; }\nfunction other(): Door { return { lock: "l", id: "b" }; }\nconsole.log(make(), other(), JSON.stringify(other()));`),
  door("callback", `const ds = ["a", "b"].map((id): Door => ({ id, lock: undefined }));\nds.forEach((d) => console.log(d, Object.keys(d).join()));`),
  door("array", `const ds: Door[] = [{ id: "a", lock: undefined }, { id: "b", lock: "x" }]; console.log(ds);`),
  door("map-value", `const m = new Map<string, Door>(); function put(id: string) { m.set(id, { id, lock: undefined }); }\nput("a"); console.log(m);`),
  door("static-field", `class C { static d: Door = { id: "a", lock: undefined }; }\nconsole.log(C.d, Object.keys(C.d).join());`),
  door("async", `async function make(): Promise<Door> { await null; return { id: "a", lock: undefined }; }\nmake().then((d) => console.log(d, Object.keys(d).join()));`),
  door("assign", `function f(d: Door) { const t = { id: "t", lock: "x" as string | undefined }; Object.assign(t, d); console.log(t, Object.keys(t).join()); }\nf({ id: "a", lock: undefined });`),
  door("spread-of", `function f(d: Door) { console.log({ ...d, z: 1 }, { z: 1, ...d }); }\nf({ id: "a", lock: undefined });`),
  // Other types.
  row("union-arm", `type A = { t: "a"; first: string | undefined }; type B = { t: "b"; n: number };
function mk(x: boolean): A | B { return x ? { t: "a", first: undefined } : { t: "b", n: 1 }; }
console.log(mk(true), mk(false));
for (const t of ["a"] as const) { const o: { t: "a"; first?: string } = { t }; console.log(o); }`),
  row("tuple-element", `function mk(): [number, { a: number; b: string | undefined }] { return [1, { a: 1, b: undefined }]; }
console.log(mk());
for (const a of [9]) { const o: { a: number; b?: string } = { a }; console.log(o); }`),
  row("nested", `interface In { a: number; b: string | undefined }
function mk(): { i: In; j: In | undefined } { return { i: { a: 1, b: undefined }, j: undefined }; }
console.log(mk());
for (const a of [9]) { const o: { i: { a: number; b?: string }; j?: { a: number; b?: string } } = { i: { a } }; console.log(o); }`),
  row("recursive", `interface N { v: number; next: N | undefined }
function mk(n: number): N { return { v: n, next: n > 0 ? mk(n - 1) : undefined }; }
console.log(mk(2), Object.keys(mk(0)).join());
for (const v of [9]) { const o: { v: number; next?: N } = { v }; console.log(o); }`),
  row("single-key", `function mk(): { first: string | undefined } { return { first: undefined }; }
console.log(mk(), Object.keys(mk()).length);
for (const _ of [9]) { const o: { first?: string } = {}; console.log(o); }`),
  row("only-undefined", `function mk() { return { k: 1, u: undefined }; }
console.log(mk(), Object.keys(mk()).join());
for (const k of [9]) { const o: { k: number; u?: undefined } = { k }; console.log(o); }`),
  // One shape that gets two `?`, from two types, and a second pass that
  // makes a record the first did not.
  row("two-types", `function a() { return { k: 1, u: undefined as string | undefined, v: "x" as string | undefined }; }
function b() { return { k: 2, u: "y" as string | undefined, v: undefined as string | undefined }; }
console.log(a(), b());
for (const k of [1]) { const o: { k: number; u?: string; v: string | undefined } = { k, v: undefined }; console.log(o); }
for (const k of [1]) { const o: { k: number; u: string | undefined; v?: string } = { k, u: undefined }; console.log(o); }`),
];

/** The last type with the `?` read first instead. */
const EARLY = door("early", `const first: Saved = { id: "e" };\nfunction make(): Door { return { id: "a", lock: undefined }; }\n${REPORT}report(make()); console.log(first);`, "");
const NEVER = door("never", `function make(): Door { return { id: "a", lock: undefined }; }\nconsole.log(make());`, "");
/** A slot that holds the `any` value itself (S128) was right before too. */
const HELD = door("held-any", `function conv(d: any): Door { return d; }\nconst d = conv({ id: "a", lock: undefined }); console.log(d.id, Object.keys(d).length);`, `for (const id of ["z"]) { const s: Saved = { id }; console.log(s.id); }`);

/** Records the runtime makes, and the rest of a class instance: they store no
 * keys, so with a `?` known early the key that holds undefined would be lost
 * (record-order/makers.ts). As it is, it shows. */
const settled = (id: string, use: string, top = ""): Row => row(id, `type Ok = { status: "fulfilled"; value: string | undefined };
async function f(x: boolean): Promise<string | undefined> { return x ? "a" : undefined; }
${top}async function main() {
  const rs = await Promise.allSettled([f(true), f(false)]);
  ${use}
  for (const n of ["fulfilled"] as const) { const q: { status: "fulfilled"; value?: string } = { status: n }; console.log(q.status); }
}
main();`);
const RUNTIME: Row[] = [
  settled("settled", `console.log(rs);`),
  settled("settled-write", `for (const r of rs) if (r.status === "fulfilled") { r.value = undefined; } console.log(rs);`),
  settled("settled-and-literal", `const l: Ok = { status: "fulfilled", value: undefined }; console.log(rs, l);`),
  settled("settled-array", `const all: Ok[] = [{ status: "fulfilled", value: undefined }]; for (const r of rs) if (r.status === "fulfilled") all.push(r); console.log(all);`),
  settled("settled-map", `const all = new Map<string, Ok>(); for (const r of rs) if (r.status === "fulfilled") all.set("r", r); console.log(all);`),
  settled("settled-nested", `const box: { n: { d: Ok } } = { n: { d: { status: "fulfilled", value: undefined } } }; for (const r of rs) if (r.status === "fulfilled") box.n.d = r; console.log(box.n);`),
  settled("settled-class", `const c = new Cl(); for (const r of rs) if (r.status === "fulfilled") c.last = r; console.log(c.last, new Cl().last);`, `class Cl { last: Ok = { status: "fulfilled", value: undefined }; }\n`),
  settled("settled-generic", `for (const r of rs) if (r.status === "fulfilled") console.log(id(r));`, `function id<T>(x: T): { x: T } { return { x }; }\n`),
  settled("settled-any", `for (const r of rs) { const a: any = r; console.log(a, Object.keys(a).join(), JSON.stringify(a)); }`),
  settled("settled-clone", `console.log(structuredClone(rs));`),
  row("class-rest", `class C { z = 1; id = "a"; lock: string | undefined = undefined; }
const { z, ...d } = new C(); console.log(z, d);
for (const id of ["b"]) { const q: { id: string; lock?: string } = { id }; console.log(q.id); }`),
];
/** What such a record holds, and a copy of it, are the program's own. */
const BESIDE: Row[] = [
  row("settled-inner", `type In = { k: number; first: string | undefined };
async function g(): Promise<In> { return { k: 1, first: undefined }; }
async function main() {
  const rs = await Promise.allSettled([g()]); console.log(rs);
  for (const k of [2]) { const q: { k: number; first?: string } = { k }; console.log(q); }
}
main();`),
  row("generator-literal", `function* g(): Generator<number, string | undefined, unknown> { yield 1; return undefined; }
type R = { done: true; value: string | undefined };
const it = g(); const l: R = { done: true, value: undefined }; it.next(); console.log(it.next(), l);
for (const done of [true] as const) { const q: { done: true; value?: string } = { done }; console.log(q.done); }`),
  row("yielded", `type In = { k: number; first: string | undefined };
function* g(): Generator<In> { yield { k: 1, first: undefined }; }
for (const v of g()) console.log(v, Object.keys(v).join());
for (const k of [2]) { const q: { k: number; first?: string } = { k }; console.log(q); }`),
];

/** What stays wrong beside the rows of late-optional-lost-rows.ts. */
const STAYS: Lost[] = [
  ...MISSING_STAYS,
  { ...door("class-field", `class C { d: Door = { id: "a", lock: undefined }; clear() { this.d.lock = undefined; } }\nconst c = new C(); console.log(c); c.d.lock = "v"; c.clear(); console.log(c.d);`), stdout: "C { d: { id: 'a', lock: undefined } }\n{ id: 'a', lock: undefined }\n{ id: 'z', lock: undefined } id\n" },
  { ...door("clone", `function f(d: Door) { console.log(d, Object.keys(d).join(), "lock" in d); }\nf(structuredClone({ id: "a", lock: undefined } as Door)); f({ id: "b", lock: undefined });`), stdout: "{ id: 'a', lock: undefined } id false\n{ id: 'b', lock: undefined } id false\n{ id: 'z', lock: undefined } id\n" },
  { ...door("through-any", `function f(d: Door) { const x: any = d; console.log(x, Object.keys(x).join(), "lock" in x); }\nf({ id: "a", lock: undefined });`), stdout: "{ id: 'a' } id false\n{ id: 'z' } id\n" },
  { ...door("readers", `function f(d: Door) { console.log("lock" in d, Object.hasOwn(d, "lock"), Object.entries(d), Object.values(d)); for (const k in d) console.log(k); }\nf({ id: "a", lock: undefined });`), stdout: "false false [ [ 'id', 'a' ] ] [ 'a' ]\nid\n{ id: 'z' } id\n" },
];

/** Passed an `any` that a slot holds as it is (S128): the arm rounds lower it
 * again after the first round has built. */
const ARMS = door("arms", `function make(): Door { return { id: "a", lock: undefined }; }
function given(): any { return { a: 1, b: 2 }; }
let n: { a: number } = given(); console.log(n, make()); n = { a: 3 }; console.log(n);`);

const id = (r: Row): string => `late-optional-${r.id}`;
const rows = [...MISSING, ...FLOW, ...LATE, ...RUNTIME, ...BESIDE, EARLY, NEVER, HELD, ARMS, DEEP_TYPES];
const gap = (r: Row, stdout: string): Row => ({ ...r, id: id(r), gap: { issue: "GH #1066", stdout } });

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  test.each(rows.filter((r) => !AS_DEVELOP.has(r.id)).map((r) => ({ ...r, id: id(r) })))("$id", (r) => check(r, backend));
  // Node keeps the key; whatever else such a program did (a stop, a crash,
  // another output) would be worse than develop.
  test.each([
    ...rows.filter((r) => AS_DEVELOP.has(r.id)).map((r) => gap(r, AS_DEVELOP.get(r.id)!)),
    ...[...LOST, ...STAYS].map((r) => gap(r, r.stdout)),
  ])("answers as on develop: $id", (r) => check(r, backend));
});

test("every answer in late-optional-lost-rows.ts has its row", () => {
  expect([...AS_DEVELOP.keys()].filter((k) => !rows.some((r) => r.id === k))).toEqual([]);
});

interface Built {
  /** One entry for each time the program was lowered: how many fields were
   * known as optional. */
  passes: number[];
  /** The hints of the errors; null: the program was built. */
  refused: string | null;
}

/** One place for all: a module names its source file. */
const dir = mkdtempSync(join(tmpdir(), "tsinter-late-optional-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Needs a closed slot, and its `?` comes late: `z` already gives the records a
 * key order, so knowing `first` early changes none of the code. */
const CLOSED = `interface Base { id: string }
interface Item extends Base { label?: string }
const it: Item = { id: "x", label: "L" };
interface Store { m<T extends Base>(t: string): { k: number; z?: number; first?: T }; n: number }
const s = { m(t: string): { k: number; z?: number; first: Item | undefined } { const f: Item | undefined = [it].find((i) => i.id === t); return { first: f, k: 1 }; }, n: 1 } as Store;
for (const k of ["x", "z"]) { const r = s.m<Item>(k); console.log(Object.keys(r).join()); }
export {};`;

/** `change` alters what a lowering with known fields gives; `see` is shown each
 * lowering without them. */
async function build(src: string, change = (r: LowerResult, _l: Lowerer): LowerResult => r, see = (_l: Lowerer, _r: LowerResult): void => {}): Promise<Built> {
  const real = Lowerer.prototype.run;
  const run = vi.spyOn(Lowerer.prototype, "run").mockImplementation(function (this: Lowerer) {
    const r = real.call(this);
    if (this.optionalLive.size > 0) return change(r, this);
    see(this, r);
    return r;
  });
  try {
    const entry = join(dir, "main.ts");
    await writeFile(entry, src);
    const c = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    return { passes: run.mock.contexts.map((l) => (l as Lowerer).optionalLive.size), refused: c.ok ? null : c.diagnostics.map((d) => d.hint ?? "").join("\n") };
  } finally {
    run.mockRestore();
  }
}

describe("the lowerings", () => {
  // Such a program is what it is on develop: nothing is known early in it.
  test.each([...rows, ...LOST, ...STAYS].filter((r) => r.nodeTypes !== true))("a program without a closed slot takes no further one: $id", async ({ src }) => {
    const { passes, refused } = await build(src);
    expect(refused).toBeNull();
    expect(passes.filter((n) => n > 0)).toEqual([]);
  });
  test("with a closed slot, a late field takes one more, which is used if it is the same program", async () => {
    // (the first is the plain lowering, which refuses it)
    expect(await build(CLOSED)).toEqual({ passes: [0, 0, 1], refused: null });
  });
  const LATE_HINT = /the key 'first' of a record could be lost or out of place/;
  test.each<[string, (r: LowerResult) => LowerResult]>([
    ["is refused", (r) => ({ ...r, module: null })],
    ["has one more statement", (r) => {
      const [f, ...rest] = r.module!.functions;
      return { ...r, module: { ...r.module!, functions: [{ ...f!, body: [...f!.body, { kind: "block", body: [], loc: f!.loc } as unknown as IrStmt] }, ...rest] } };
    }],
    // (a copy without the marks of who noted a record's keys: a valid module)
    ["may hold a record whose maker noted no keys", (r) => ({ ...r, module: structuredClone(r.module) })],
  ])("a program is refused where the further lowering %s", async (_, change) => {
    const { passes, refused } = await build(CLOSED, change);
    expect(passes.slice(0, 3)).toEqual([0, 0, 1]);
    expect(refused).toMatch(LATE_HINT);
  });
  test("two modules are the same only if every node, name and table is", () => {
    const shape = { id: "r0", fields: [{ name: "k", type: { kind: "f64" } }] };
    const mod = (over: object = {}): IrModule => ({ entry: "main", functions: [{ name: "main", body: [{ kind: "notKnown", a: [1, { b: undefined }] }] }], records: [shape], ...over }) as unknown as IrModule;
    const body = (...list: unknown[]): IrModule => mod({ functions: [{ name: "main", body: list }] });
    expect(sameModule(mod(), mod())).toBe(true);
    expect(sameModule(mod(), mod({ records: [{ ...shape, literalKeys: true }] }))).toBe(true);
    const others = [
      null, mod({ entry: "x" }), mod({ records: [] }), mod({ records: [{ ...shape, id: "r1" }] }), mod({ notKnown: true }), body(),
      body({ kind: "notKnown", a: [1, {}] }), body({ kind: "notKnown", a: [1, { c: undefined }] }), body({ kind: "notKnown", a: [2, { b: undefined }] }),
      body({ kind: "notKnown", a: [{ b: undefined }, 1] }), body({ kind: "notKnown", a: { 0: 1, 1: { b: undefined } } }),
      body({ kind: "notKnown", a: [1, { b: undefined }], literalKeys: true }), body({ kind: "other", a: [1, { b: undefined }] }),
    ];
    for (const o of others) {
      expect(sameModule(mod(), o), JSON.stringify(o)).toBe(false);
      expect(sameModule(o, mod()), JSON.stringify(o)).toBe(false);
    }
    // What cannot be compared is not the same.
    expect(sameModule(body(new Map([[1, 2]])), body(new Map([[1, 3]])))).toBe(false);
    let [a, b]: unknown[] = [[], []];
    for (let i = 0; i < 200_000; i++) [a, b] = [[a], [b]];
    expect(sameModule(body(a), body(b))).toBe(true);
    expect(sameModule(body(a), body([b]))).toBe(false);
  });
  // The rule for a maker of records that nobody has listed: any IR node that
  // makers.ts does not know, wherever the shape is in its type.
  test("a shape that an unknown node may make is not made known early", async () => {
    const src = LATE[1]!.src;
    const loc = { file: "main.ts", start: 0, end: 0 };
    const wrap: [string, (t: IrType) => IrType][] = [
      ["itself", (t) => t],
      ["array", (elem) => ({ kind: "array", elem })],
      ["map of promises", (inner) => ({ kind: "map", key: { kind: "string" }, value: { kind: "promise", inner } })],
      ["result of a function", (ret) => ({ kind: "func", params: [], ret })],
    ];
    const shapes = async (node: (t: IrType) => unknown): Promise<number> => {
      let found = -1;
      await build(src, (r) => r, (l, r) => {
        const shape = l.shapes.shapes.find((s) => s.fields.map((f) => f.name).join() === "id,lock")!;
        const body = [...r.module!.functions[0]!.body, { kind: "exprStmt", expr: node({ kind: "record", shapeId: shape.id }), loc } as IrStmt];
        const mod = { ...r.module!, functions: [{ ...r.module!.functions[0]!, body }, ...r.module!.functions.slice(1)] };
        found = unnotedShapes(l, mod, new Map([[shape.id, new Set(["lock"])]])).size;
      });
      return found;
    };
    for (const [name, of] of wrap) {
      expect(await shapes((t) => ({ kind: "varRef", localId: "x", type: of(t), loc })), name).toBe(0);
      expect(await shapes((t) => ({ kind: "notKnown", type: of(t), loc })), name).toBe(1);
      expect(await shapes((t) => ({ kind: "libCall", fn: "not.known", args: [{ kind: "varRef", localId: "x", type: of(t), loc }], type: { kind: "void" }, loc })), name).toBe(1);
      expect(await shapes((t) => ({ kind: "arrIntrinsic", method: "notKnown", receiver: { kind: "varRef", localId: "x", type: of(t), loc }, args: [], type: { kind: "void" }, loc })), name).toBe(1);
    }
    // A literal the lowering made without noting its keys.
    const undef = { kind: "unitLit", unit: "undefined", type: { kind: "undefinedT" }, loc };
    expect(await shapes((type) => ({ kind: "recordLit", fields: [{ name: "lock", value: { kind: "strLit", value: "x", type: { kind: "string" }, loc } }], type, loc }))).toBe(0);
    expect(await shapes((type) => ({ kind: "recordLit", fields: [], type, loc }))).toBe(1);
    expect(await shapes((type) => ({ kind: "recordLit", fields: [{ name: "lock", value: undef }], type, loc }))).toBe(1);
  });
  // Each round finds a field no round before it had; the last allowed pass is
  // the one that is kept.
  test("the rounds end", () => {
    const pass = (i: number, live: ReadonlySet<string>): LatePass => {
      const shape: IrRecordShape = { id: "r0", fields: [{ name: `f${i}`, type: { kind: "dyn" } }, { name: "k", type: { kind: "f64" } }] };
      const table = { get: () => shape, settled: () => shape };
      const emit = { shapes: table, unions: { get: () => undefined, settled: () => undefined }, optionalLive: live } as unknown as Lowerer;
      noteUndecided(emit, "r0", `f${i}`, { file: "main.ts", start: 0, end: 0 });
      shape.fields[0]!.optional = true;
      return { emit, result: { module: { functions: [], entry: "main" }, diagnostics: [], runtimeFences: [] } as unknown as LowerResult };
    };
    const rounds = new LateRounds(true);
    let before: LatePass | null = null;
    let made = 0;
    for (;;) {
      const now = pass(made++, rounds.live);
      const then = rounds.next(now, before);
      if (then !== "again") {
        expect(then).toBe(now);
        break;
      }
      expect(rounds.live.size).toBe(made);
      before = now;
      if (made > 20) break;
    }
    expect(made).toBe(9);
  });
});
