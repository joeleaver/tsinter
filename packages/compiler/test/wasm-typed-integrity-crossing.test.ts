/* SEMANTICS.md S156: a typed value's integrity level where it crosses into
 * dynamic code (typed-freeze PR 3). The corpus (3031) pins the views
 * against Node; these rows pin the rest: the forms 3031 cannot hold (a
 * copy, which S125 judges in a program that writes dynamic values; a
 * sloppy script), each stop by name, and that a crossing costs nothing
 * where no level can be seen or raised. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";
import { funcLocals } from "./wasm-func-locals.js";
import { readTypes } from "./wasm-type-section.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-typed-crossing-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Compiles `src` (as main.ts) for the wasm lane. */
async function build(id: string, src: string): Promise<{ ok: true; bytes: Buffer } | { ok: false; diags: string[] }> {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
  if (!res.ok) return { ok: false, diags: res.diagnostics.map((d) => `${d.code} ${d.message}`) };
  return { ok: true, bytes: readFileSync(res.binaryPath!) };
}

const REFUSALS: { id: string; src: string; message: RegExp }[] = [
  {
    // A copy keeps only its own level: a frozen part would lose its own.
    id: "x01-copy-frozen-part",
    src: "export {};\ninterface P { x: number }\ninterface H { p: P }\nconst p: P = { x: 1 };\nObject.freeze(p);\nconst h: H = { p };\nconst r: Record<string, unknown> = { h };\nconsole.log(Object.isFrozen((r.h as H).p));",
    message: /^SC1090 a value holding a frozen part crossing into dynamic code as a copy \('\{ p: \{ x: number \} \}': the copy's parts would not keep their integrity level — SEMANTICS\.md S156\) is not supported yet$/,
  },
  {
    // S125's observer: freezing a width copy would freeze another object.
    id: "x02-width-copy-observer",
    src: "export {};\ninterface P { x: number }\nclass C { x = 1; y = 2; }\nconst c = new C();\nconst ps: P[] = [c];\nObject.freeze(ps[0]);\nconsole.log(Object.isFrozen(c));",
    message: /^SC1090 a 'C' value where '\{ x: number \}' is expected: the slot would hold a COPY where JavaScript shares the object, and the program compares values of these types by identity/,
  },
];

describe("S156 crossing stops by name", () => {
  test.for(REFUSALS)("$id", async ({ id, src, message }) => {
    const r = await build(id, src);
    expect(r.ok, id).toBe(false);
    if (!r.ok) expect(r.diags[0]).toMatch(message);
  }, 600_000);
});

const ROWS: Row[] = [
  {
    // A frozen value handed to `unknown` (the build used to stop here).
    id: "unknown-view",
    src: `export {};
interface P { x: number }
interface H { p: P }
const p: P = { x: 1 };
Object.freeze(p);
const u: unknown = p;
const h: H = { p };
const w: unknown = h;
console.log(typeof u, Object.isFrozen(u), Object.isFrozen((w as H).p), Object.isFrozen(w));`,
  },
  {
    // structuredClone's copy is extensible in Node too.
    id: "structured-clone",
    src: `export {};
interface P { x: number }
const p: P = { x: 1 };
Object.freeze(p);
const q = structuredClone(p);
q.x = 2;
console.log(p.x, q.x, Object.isFrozen(q));`,
  },
  {
    // A record copy (stored under an index signature) takes the level.
    id: "copy-carries-level",
    src: `export {};
interface P { x: number }
const p: P = { x: 1 };
Object.preventExtensions(p);
const s: P = { x: 2 };
Object.seal(s);
const f: P = { x: 3 };
Object.freeze(f);
const n: P = { x: 4 };
const bag: Record<string, unknown> = { p, s, f, n };
for (const k of ["p", "s", "f", "n"]) console.log(k, Object.isFrozen(bag[k]), Object.isSealed(bag[k]), Object.isExtensible(bag[k]));`,
  },
  {
    // A leveled array or tuple has no dynamic copy that keeps its level.
    id: "copy-array-stop",
    src: `export {};
const t: [number, string] = [1, "a"];
Object.freeze(t);
const r: Record<string, unknown> = { t };
console.log(Object.isFrozen(r.t));`,
    fence: { text: /a non-extensible, sealed or frozen array crossing into dynamic code as a copy \(a dynamic array keeps no integrity level, GH #362 — SEMANTICS\.md S156\) is not supported yet/, stdout: "" },
  },
  {
    // A sloppy script: dynamic writes to a frozen typed value are ignored,
    // its deletes answer false, and a seal from dynamic code holds.
    id: "sloppy-dynamic-writes",
    src: `interface P { x: number; y?: number }
class C { a = 1; }
const p: P = { x: 1 };
const c = new C();
const arr: number[] = [1, 2];
Object.freeze(p); Object.freeze(c); Object.seal(arr);
const up: any = p, uc: any = c, ua: any = arr;
up.x = 2; up.z = 3; uc.a = 2; uc.b = 3; ua[0] = 5;
console.log(delete up.x, delete uc.a, delete ua[1], delete up.nope);
console.log(p.x, c.a, arr.join(), Object.isSealed(ua), Object.isFrozen(ua));
const q: P = { x: 1, y: 2 };
Object.seal(q as any);
console.log(delete (q as any).y, q.y, Object.isSealed(q));`,
  },
];

describe("S156 crossing rows against Node", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.for(ROWS)(`$id (${backend})`, async (row) => {
      await check(row, backend);
    }, 600_000);
  }
});

describe("S156 crossings cost nothing where no level can be seen", () => {
  test("a value crossing as a view, asked but never frozen, leaves a freeze nothing observes as it was", async () => {
    const view = "const q = { y: 2 };\nconst u: any = q;\nconsole.log(u.y, Object.isFrozen(u));\n";
    const frozen = await build("bytes-view-frozen", `export {};\n${view}const p = { x: 1 };\nObject.freeze(p);\nconsole.log(p.x);`);
    const plain = await build("bytes-view-plain", `export {};\n${view}const p = { x: 1 };\np;\nconsole.log(p.x);`);
    expect(frozen.ok && plain.ok).toBe(true);
    if (frozen.ok && plain.ok) expect(frozen.bytes.equals(plain.bytes)).toBe(true);
  }, 600_000);

  test("a module whose views carry no integrity accessor grows no view arm in delete or isIntegrity", async () => {
    const head = "export {};\nconst q = { y: 2 };\nconst u: any = q;\nconst d: any = JSON.parse('{\"k\":1}');\n";
    const ask = "console.log(u.y, delete d.k, Object.isFrozen(d));";
    // No freeze anywhere: no view has an accessor, so the arms (and
    // their `$dyn` scratch local) are absent.
    const plain = await build("arms-plain", head + ask);
    // A dynamic freeze gives the crossing record's view an accessor.
    const integ = await build("arms-integ", `${head}Object.freeze(d);\n${ask}`);
    expect(plain.ok && integ.ok).toBe(true);
    if (!plain.ok || !integ.ok) return;
    const arms = (bytes: Buffer): Map<string, number> => funcLocals(bytes, (n) => /\bom\.(delete|isIntegrity)$/.test(n));
    const without = arms(plain.bytes);
    const with_ = arms(integ.bytes);
    expect([...without.keys()].sort()).toEqual([...with_.keys()].sort());
    expect(without.size).toBe(2);
    for (const [fn, locals] of without) expect(with_.get(fn)).toBe(locals + 1);
  }, 600_000);

  test("a dynamic freeze makes the level of a class crossing as a view live, and not of one that does not cross", async () => {
    const classes = "class A { a = 1; }\nclass B { b = 2; }\nconst a = new A();\nconst b = new B();\n";
    const raise = "Object.freeze(JSON.parse(\"{}\"));";
    const crossing = await build("layout-crossing", `export {};\n${classes}const u: any = a;\nconsole.log(u.a, b.b);\n${raise}`);
    const none = await build("layout-no-crossing", `export {};\n${classes}const u: any = 1;\nconsole.log(u, a.a, b.b);\n${raise}`);
    expect(crossing.ok && none.ok).toBe(true);
    if (!crossing.ok || !none.ok) return;
    // A's level slot is one more mutable i32 field; B, which never
    // crosses, has none in either.
    const levelSlots = (bytes: Buffer): number => readTypes(bytes).filter((t) => t === "i32-mut").length;
    expect(levelSlots(crossing.bytes) - levelSlots(none.bytes)).toBe(1);
  }, 600_000);
});
