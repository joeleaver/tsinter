/* Unit N3 of docs/design/narrowing-after-calls.md: the narrowing overlay
 * (CompileOptions.narrowingOverlay), end to end. A type TypeScript derived
 * from a stale narrowed read is the declared type's in the build, so the
 * program reads the value that is there, as Node does:
 *
 *   alias      `const y = x` after the call is the declared type;
 *   tag        so is a tag copied out (`const t = x.k`);
 *   generic    and a generic instantiated from the read (`id(x)`);
 *   callback   and a callback's parameter (`[x].forEach((v) => …)`);
 *   closure    and a closure over an alias;
 *   put back   a read whose use needs the narrowed type keeps it, and is
 *              checked: a replacement stops by name, SC1100 (S122);
 *   none       a program with no stale narrowed read builds byte for byte
 *              as with the switch off, `as` assertions included.
 *
 * Every row equals Node (spawned at test time), or stops at the named
 * fence after printing Node's prefix, on both WasmGC lanes. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** The stop of a checked read of `ref`, assumed `assumed`, at `line`. */
const stop = (ref: string, assumed: string, line: number): RegExp =>
  new RegExp(
    `^tsinter: unsupported: '${ref}' was narrowed to '${assumed}', and a write the checker did not track \\(such as one inside a called function\\) replaced it with a value this use cannot read as '${assumed}' \\(SEMANTICS\\.md S122\\) \\[SC1100 at .*main\\.ts:${line}\\]$`,
  );

const CLASSES = `class B { n = 1; }
class D1 extends B { a = 11; }
class D2 extends B { b = 22; constructor() { super(); this.n = 2; } }
let x: B = new D1();
const put = (): void => { x = new D2(); };`;

const RECORDS = `type R1 = { k: 'a'; n: number; a: number };
type R2 = { k: 'b'; n: number; b: number };
let x: R1 | R2 = { k: 'a', n: 1, a: 3 };
const put = (): void => { x = { k: 'b', n: 2, b: 4 }; };`;

const ROWS: Row[] = [
  {
    id: "alias-record",
    src: `${RECORDS}\nfunction go(): void { if (x.k === 'a') { put(); const y = x; console.log(y.k, y.n, 'b' in y); } }\ngo();`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "alias-class",
    src: `${CLASSES}\nif (x instanceof D1) { put(); const y = x; console.log(y instanceof D1, y.n); }`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "tag",
    src: `${RECORDS}\nfunction go(): void { if (x.k === 'a') { put(); const t = x.k; console.log(t, t === 'a'); } }\ngo();`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "generic",
    src: `${CLASSES}\nfunction id<T>(v: T): T { return v; }\nif (x instanceof D1) { put(); const y = id(x); console.log(y instanceof D1, y.n); }`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "callback",
    src: `${CLASSES}\nif (x instanceof D1) { put(); [x].forEach((v) => console.log(v instanceof D1, v.n)); }`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "closure",
    src: `${CLASSES}\nif (x instanceof D1) { put(); const y = x; const g = (): boolean => y instanceof D1; console.log(g(), y.n); }`,
    overlay: { widened: 1, putBack: 0 },
  },
  {
    id: "put-back",
    src: `${CLASSES}\nfunction need(d: D1): number { return d.a; }\nif (x instanceof D1) { put(); console.log(need(x)); }`,
    overlay: { widened: 0, putBack: 1 },
    fence: { text: stop("x", "D1", 7), stdout: "" },
  },
  {
    id: "put-back-member",
    src: `${CLASSES}\nif (x instanceof D1) { put(); console.log(x.n); console.log(x.a); }`,
    fence: { text: stop("x", "D1", 6), stdout: "2\n" },
  },
  {
    id: "none",
    src: `${CLASSES}\nif (x instanceof D1) { const y = x; console.log(y.a, y.n); }`,
    overlay: { widened: 0, putBack: 0 },
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`N3 narrowing overlay (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check({ ...row, narrowingOverlay: true }, backend), 120_000);
  });
}

/** Programs with no stale narrowed read: one whose narrowings are fresh,
 * and one whose only bridges are `as` assertions, which are no narrowing
 * of a reference (an IteratorResult's `value`): neither is checked. */
const NO_STALE: Record<string, string> = {
  fresh: `${CLASSES}\nif (x instanceof D1) { const y = x; console.log(y.a, y.n); }\nput();\nconsole.log(x.n);\n`,
  assertions: `function* g(): Generator<number, number, unknown> { yield 1; return 42; }
const it = g();
const a = it.next();
console.log(a.done === true, a.value as number);
const b = it.next();
console.log(b.done === true, b.value as number);
`,
};

describe("N3 narrowing overlay: no stale narrowed read", () => {
  test.each(Object.keys(NO_STALE))("the build is the same, byte for byte: %s", async (name) => {
    const dir = mkdtempSync(join(tmpdir(), "overlay-bytes-"));
    const entry = join(dir, "main.ts");
    writeFileSync(entry, NO_STALE[name]!);
    const build = async (narrowingOverlay: boolean): Promise<Buffer> => {
      const out = join(dir, `p-${narrowingOverlay}.wasm`);
      const r = await compile(entry, { outPath: out, outDir: dir, backend: "wasm", narrowingOverlay });
      if (!r.ok) throw new Error(r.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
      if (narrowingOverlay) expect(r.narrowingOverlay).toMatchObject({ stale: 0, rounds: 0 });
      // Assert mode's counts are assert mode's only.
      expect(r.narrowingAssert).toBeUndefined();
      return readFileSync(r.binaryPath);
    };
    expect((await build(true)).equals(await build(false))).toBe(true);
  }, 120_000);

  test("the overlay is the WasmGC lanes' only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "overlay-lane-"));
    const entry = join(dir, "main.ts");
    writeFileSync(entry, "console.log(1);\n");
    const r = await compile(entry, { outPath: join(dir, "p"), outDir: dir, backend: "c", narrowingOverlay: true });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.diagnostics.map((d) => `${d.code} ${d.message}`).join(" ")).toMatch(/^SC3001 .*\(narrowing-overlay:lane\)$/);
  });
});
