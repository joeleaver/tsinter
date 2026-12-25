/* A key that holds undefined, of a record whose type gets its `?` only after
 * the code that makes, writes or lists the record was lowered (GH #1066,
 * SEMANTICS.md S091 (b)): `{ first: X | undefined }` and `{ first?: X }` are
 * one shape, and the `?` joins it when the second type is first read. The
 * program is lowered again with that field optional from the start
 * (frontend/lowering/record-order/late-rounds.ts), so the key is kept as in
 * Node. The programs with a generic member in a closed slot are in
 * wasm-closed-result.test.ts (`result-late-*`). */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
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

const LATE: Row[] = [
  // The forms of the issue.
  door("write", `function open(d: Door): void { d.lock = undefined; }\n${REPORT}const d: Door = { id: "a", lock: "x" }; open(d); report(d);`, ""),
  door("literal", `function make(): Door { return { id: "a", lock: undefined }; }\n${REPORT}report(make());`, ""),
  door("spread", `const base = { id: "a" };\nfunction make(): Door { return { ...base, lock: undefined }; }\n${REPORT}report(make());`, ""),
  door("rest", `function make() { const all = { n: 1, id: "a", lock: undefined as string | undefined }; const { n, ...d } = all; return d; }\n${REPORT}report(make());`, ""),
  door("loop", `function make(id: string): Door { return { id, lock: undefined }; }\nconsole.log(make("a"), Object.keys(make("b")).join());`),
  door("top-level", `const d: Door = { id: "a", lock: undefined }; console.log(d, "lock" in d);`),
  // Other ways to make a record.
  door("possible", `function make(id: string): Door { return { id, lock: ["x"].find((x) => x === id) }; }\nconsole.log(make("a"), make("x"));`),
  door("order", `function make(): Door { return { lock: undefined, id: "a" }; }\nfunction other(): Door { return { lock: "l", id: "b" }; }\nconsole.log(make(), other(), JSON.stringify(other()));`),
  door("callback", `const ds = ["a", "b"].map((id): Door => ({ id, lock: undefined }));\nds.forEach((d) => console.log(d, Object.keys(d).join()));`),
  door("array", `const ds: Door[] = [{ id: "a", lock: undefined }, { id: "b", lock: "x" }]; console.log(ds);`),
  door("map-value", `const m = new Map<string, Door>(); function put(id: string) { m.set(id, { id, lock: undefined }); }\nput("a"); console.log(m);`),
  door("class-field", `class C { d: Door = { id: "a", lock: undefined }; clear() { this.d.lock = undefined; } }\nconst c = new C(); console.log(c); c.d.lock = "v"; c.clear(); console.log(c.d);`),
  door("static-field", `class C { static d: Door = { id: "a", lock: undefined }; }\nconsole.log(C.d, Object.keys(C.d).join());`),
  door("async", `async function make(): Promise<Door> { await null; return { id: "a", lock: undefined }; }\nmake().then((d) => console.log(d, Object.keys(d).join()));`),
  door("assign", `function f(d: Door) { const t = { id: "t", lock: "x" as string | undefined }; Object.assign(t, d); console.log(t, Object.keys(t).join()); }\nf({ id: "a", lock: undefined });`),
  door("spread-of", `function f(d: Door) { console.log({ ...d, z: 1 }, { z: 1, ...d }); }\nf({ id: "a", lock: undefined });`),
  door("clone", `function f(d: Door) { console.log(d, Object.keys(d).join(), "lock" in d); }\nf(structuredClone({ id: "a", lock: undefined } as Door)); f({ id: "b", lock: undefined });`),
  door("through-any", `function f(d: Door) { const x: any = d; console.log(x, Object.keys(x).join(), "lock" in x); }\nf({ id: "a", lock: undefined });`),
  door("readers", `function f(d: Door) { console.log("lock" in d, Object.hasOwn(d, "lock"), Object.entries(d), Object.values(d)); for (const k in d) console.log(k); }\nf({ id: "a", lock: undefined });`),
  door("frozen", `function f(d: Door) { Object.freeze(d); console.log(Object.isFrozen(d), d); try { d.lock = "x"; } catch (e) { console.log((e as Error).message); } }\nf({ id: "a", lock: undefined });`),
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

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  test.each([...LATE, EARLY, NEVER, HELD].map((r) => ({ ...r, id: `late-optional-${r.id}` })))("$id", (r) => check(r, backend));
});

interface Built {
  /** One entry for each time the program was lowered: how many fields were
   * known as optional. */
  passes: number[];
  bytes: Buffer;
}

/** `change` alters what a lowering with known fields gives. */
async function build(src: string, change = (r: LowerResult): LowerResult => r): Promise<Built> {
  const real = Lowerer.prototype.run;
  const run = vi.spyOn(Lowerer.prototype, "run").mockImplementation(function (this: Lowerer) {
    const r = real.call(this);
    return this.optionalLive.size > 0 ? change(r) : r;
  });
  const dir = await mkdtemp(join(tmpdir(), "tsinter-late-optional-"));
  try {
    const entry = join(dir, "main.ts");
    await writeFile(entry, src);
    const c = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    expect(c.ok).toBe(true);
    return { passes: run.mock.contexts.map((l) => (l as Lowerer).optionalLive.size), bytes: await readFile(join(dir, "p.wasm")) };
  } finally {
    run.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
}

describe("the lowerings", () => {
  test("a program without a late field takes no further one", async () => {
    expect((await build(NEVER.src)).passes).toEqual([0]);
    expect((await build(EARLY.src)).passes).toEqual([0]);
  });
  test("a late field takes one more", async () => {
    expect((await build(LATE[1]!.src)).passes).toEqual([0, 1]);
  });
  test("two late fields are found together", async () => {
    expect((await build(LATE.at(-1)!.src)).passes).toEqual([0, 2]);
  });
  // Whatever the lowering with the known field cannot build, the program that
  // built without it still builds, and to the same module.
  test("a further lowering that is refused, or stops at a new place, is dropped", async () => {
    const src = LATE[1]!.src;
    const refused = await build(src, (r) => ({ ...r, module: null }));
    const stops = await build(src, (r) => ({ ...r, runtimeFences: [{ code: "SC1090", severity: "error", message: "a stop", loc: { file: "main.ts", start: 1, end: 2 } }] }));
    expect(refused.passes).toEqual([0, 1]);
    expect(stops.passes).toEqual([0, 1]);
    expect(stops.bytes.equals(refused.bytes)).toBe(true);
    expect((await build(src)).bytes.equals(refused.bytes)).toBe(false);
  });
});
