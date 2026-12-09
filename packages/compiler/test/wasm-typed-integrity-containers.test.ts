/* SEMANTICS.md S156's Maps, Sets and typed arrays amendment (typed-freeze
 * PR 4). The corpus (3032) pins the strict forms against Node; these rows
 * pin the rest: each stop by name, a sloppy script, unions and undefined
 * slots, that a level costs nothing where nothing can see it (the same
 * module bytes), and where the level lives. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";
import { readTypes } from "./wasm-type-section.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-typed-containers-"));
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

/** How many mutable i32 fields the module's struct types declare. */
const mutI32 = (bytes: Buffer): number => readTypes(bytes).filter((t) => t === "i32-mut").length;

const REFUSALS: { id: string; src: string; message: RegExp }[] = [
  {
    // An ArrayBufferView may be a DataView (no elements) or a typed array.
    id: "c01-array-buffer-view",
    src: "export {};\nconst v: ArrayBufferView = new Uint8Array(2);\nObject.freeze(v);\nconsole.log(v.byteLength);",
    message: /^SC2020 'Object\.freeze of a 'ArrayBufferView<ArrayBufferLike>' value \(it may be a DataView or a typed array\)'/,
  },
  {
    id: "c02-u8-or-dataview",
    src: "export {};\nlet v: Uint8Array | DataView = new Uint8Array(2);\nif (Math.random() > 2) v = new DataView(new Uint8Array(1).buffer);\nconsole.log(Object.isFrozen(v));",
    message: /^SC2020 'Object\.isFrozen of a '.*' value \(it may be a DataView or a typed array\)'/,
  },
  {
    id: "c03-array-buffer",
    src: "export {};\nconst b = new ArrayBuffer(2);\nObject.freeze(b);\nconsole.log(b.byteLength);",
    message: /^SC2020 'Object\.freeze of a 'ArrayBuffer' value'/,
  },
];

describe("S156 Maps, Sets and typed arrays: stops by name", () => {
  test.for(REFUSALS)("$id", async ({ id, src, message }) => {
    const r = await build(id, src);
    expect(r.ok, id).toBe(false);
    if (!r.ok) expect(r.diags[0]).toMatch(message);
  }, 600_000);
});

const ROWS: Row[] = [
  {
    // A sloppy script: the TypeErrors are an operation's, not a refused
    // write's, so they throw here too; a frozen Map still changes.
    id: "sloppy-script",
    src: `const m = new Map<string, number>();
Object.freeze(m);
m.set("a", 1);
console.log(m.size, Object.isFrozen(m), Object.isExtensible(m));
const u = new Uint8Array(2);
try { Object.freeze(u); } catch (e) { console.log((e as Error).name, (e as Error).message); }
try { Object.seal(new Float32Array(1)); } catch (e) { console.log((e as Error).message); }
console.log(Object.isExtensible(u), Object.isSealed(u), Object.isFrozen(u));
u[1] = 4;
console.log(u[1]);`,
  },
  {
    // Union arms (a Map arm has no home in a union but beside undefined),
    // and slots that may hold undefined (freeze answers it as it is).
    id: "unions-and-undefined",
    src: `export {};
const bytesOr = (n: number): Int32Array | string => (n > 0 ? new Int32Array(n) : "none");
const c = bytesOr(2);
const d = bytesOr(0);
try { Object.freeze(c); } catch (e) { console.log((e as Error).message); }
Object.freeze(d);
console.log(Object.isSealed(c), Object.isFrozen(c), Object.isFrozen(d));
let s: Set<number> | undefined;
console.log(Object.isFrozen(s), Object.isExtensible(s), Object.freeze(s) === undefined);
s = new Set<number>([1]);
Object.preventExtensions(s);
console.log(Object.isFrozen(s), s.has(1));
let u: Float64Array | undefined;
console.log(Object.isSealed(u), Object.seal(u) === undefined);
u = new Float64Array(0);
Object.seal(u);
console.log(Object.isFrozen(u));`,
  },
  {
    // A Map and a Set of one key representation share their struct, so
    // freezing one is seen through the other's queries.
    id: "shared-map-struct",
    src: `export {};
const m = new Map<number, number>([[1, 2]]);
const s = new Set<number>([1]);
Object.freeze(m);
console.log(Object.isFrozen(m), Object.isFrozen(s), Object.isExtensible(s));
Object.preventExtensions(s);
console.log(Object.isFrozen(s), m.get(1), s.size);`,
  },
  {
    // Naming the outer Map's struct maps a function type whose signature
    // names the inner Map, interning the inner struct first: it must
    // still learn that it is live (the slot is not a silent no-op).
    id: "map-named-inside-a-function-array",
    src: `export {};
const outer = new Map<string, ((m: Map<string, number>) => number)[]>();
Object.freeze(outer); console.log(Object.isFrozen(outer));
const inner = new Map<string, number>();
Object.freeze(inner); console.log(Object.isFrozen(inner), Object.isExtensible(inner));
outer.set("f", [(m) => m.size]);
console.log(outer.get("f")![0]!(inner));`,
  },
  {
    id: "map-named-inside-a-nested-map",
    src: `export {};
const outer = new Map<string, Map<string, (m: Map<string, number>) => number>>();
Object.freeze(outer); console.log(Object.isFrozen(outer));
const inner = new Map<string, number>([["a", 1]]);
Object.seal(inner); console.log(Object.isFrozen(inner), Object.isSealed(inner));
const mid = new Map<string, (m: Map<string, number>) => number>();
console.log(Object.isExtensible(mid));
mid.set("g", (m) => m.get("a")!);
outer.set("h", mid);
console.log(outer.get("h")!.get("g")!(inner));`,
  },
];

describe("S156 Maps, Sets and typed arrays: rows against Node", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.for(ROWS)(`$id (${backend})`, async (row) => {
      await check(row, backend);
    }, 600_000);
  }
});

describe("S156 Maps, Sets and typed arrays cost nothing where nothing can see it", () => {
  test("a Map or Set freeze nothing asks about leaves the module as it was", async () => {
    const body = "const m = new Map<string, number>();\nconst s = new Set<number>();\nm.set(\"a\", 1);\ns.add(1);\n";
    const frozen = await build("map-frozen", `export {};\n${body}Object.freeze(m);\nObject.seal(s);\nconsole.log(m.size, s.size);`);
    const plain = await build("map-plain", `export {};\n${body}m;\ns;\nconsole.log(m.size, s.size);`);
    expect(frozen.ok && plain.ok).toBe(true);
    if (frozen.ok && plain.ok) expect(frozen.bytes.equals(plain.bytes)).toBe(true);
  }, 600_000);

  test("a typed array's preventExtensions nothing asks about leaves the module as it was", async () => {
    const body = "const u = new Uint8Array(2);\nu[0] = 1;\n";
    const frozen = await build("bytes-pe", `export {};\n${body}Object.preventExtensions(u);\nconsole.log(u[0]);`);
    const plain = await build("bytes-plain", `export {};\n${body}u;\nconsole.log(u[0]);`);
    expect(frozen.ok && plain.ok).toBe(true);
    if (frozen.ok && plain.ok) expect(frozen.bytes.equals(plain.bytes)).toBe(true);
  }, 600_000);

  test("queries of Maps, Sets and typed arrays nothing freezes carry no level", async () => {
    const asks = "export {};\nconst m = new Map<string, number>();\nconst u = new Uint8Array(1);\nconsole.log(Object.isFrozen(m), Object.isSealed(u));\n";
    const none = await build("asks-only", asks);
    const plain = await build("asks-none", "export {};\nconst m = new Map<string, number>();\nconst u = new Uint8Array(1);\nconsole.log(m.size === 0, u.length === 0);\n");
    expect(none.ok && plain.ok).toBe(true);
    if (none.ok && plain.ok) expect(mutI32(none.bytes)).toBe(mutI32(plain.bytes));
  }, 600_000);
});

describe("S156 where a Map's, Set's or typed array's level lives", () => {
  test("a frozen and queried Map type's struct gains one level field; another key's map struct does not", async () => {
    const maps = "const a = new Map<string, number>();\nconst b = new Map<number, string>();\na.set(\"x\", 1);\nb.set(1, \"x\");\n";
    const live = await build("map-live", `export {};\n${maps}Object.freeze(a);\nconsole.log(Object.isFrozen(a), Object.isFrozen(b));`);
    const none = await build("map-none", `export {};\n${maps}console.log(a.size, b.size);`);
    expect(live.ok && none.ok).toBe(true);
    if (live.ok && none.ok) expect(mutI32(live.bytes) - mutI32(none.bytes)).toBe(1);
  }, 600_000);

  test("a frozen and queried typed array gives $bytes its one level field, shared by every element kind", async () => {
    const arrays = "const u = new Uint8Array(0);\nconst f = new Float64Array(0);\nconsole.log(u.length, f.length);\n";
    const live = await build("bytes-live", `export {};\n${arrays}Object.freeze(u);\nconsole.log(Object.isFrozen(u), Object.isFrozen(f));`);
    const none = await build("bytes-none", `export {};\n${arrays}console.log(u.length === f.length);`);
    expect(live.ok && none.ok).toBe(true);
    if (live.ok && none.ok) expect(mutI32(live.bytes) - mutI32(none.bytes)).toBe(1);
  }, 600_000);

  test("a typed freeze asked about only by dynamic code still gives $bytes its level", async () => {
    const src = "export {};\nconst u = new Uint8Array(1);\nObject.preventExtensions(u);\nconst d: unknown = u;\nconsole.log(Object.isExtensible(d));";
    const r = await build("bytes-dyn-asks", src);
    const plain = await build("bytes-dyn-plain", "export {};\nconst u = new Uint8Array(1);\nconst d: unknown = u;\nconsole.log(Object.isExtensible(d));");
    expect(r.ok && plain.ok).toBe(true);
    if (r.ok && plain.ok) expect(mutI32(r.bytes) - mutI32(plain.bytes)).toBe(1);
  }, 600_000);
});
