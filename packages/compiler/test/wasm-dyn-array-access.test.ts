/* GH #214 (docs/design/dynamic-array-holes.md §2 rule 2): a dynamic array's
 * slots are read only through dyn-array.ts's four named accessors (arrGet,
 * arrHas, arrMove, arrOwn), so that when a null slot becomes a HOLE (unit
 * H1) every reader has already said what a hole means to it. This is a
 * source scan of the WasmGC backend: it fails on a new raw read or copy of
 * the dyn vector's buffer outside dyn-array.ts, and on a new raw read in
 * the generic vector helpers (arrays.ts, sort.ts) that a dyn-slot vector
 * reaches without naming its class. A failure here means: route the read
 * through the accessor its audit class names
 * (docs/design/dynamic-array-holes-audit.md), not: raise a count. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const dir = join(import.meta.dirname, "../src/backend/wasm");
const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
const src = new Map(files.map((f) => [f, readFileSync(join(dir, f), "utf8")]));
/** The one file allowed to read the dyn vector's buffer raw. */
const HOME = "dyn-array.ts";

/** Expressions that name the dyn vector's types (struct or buffer): the
 * builder's own handle, the emitter's VecInfo for it, and the deps that
 * hand them to other builders. Construction (array.new, struct.new) with
 * them is fine; reading a slot or copying a run is not. */
const HANDLES = [
  "arrVec",
  "dynVecInfo",
  "dynArgsBufType",
  "dynArrStructType",
  "dynArrBufType",
  "thisStackBufType",
  "dynBufType",
  // the dep tls.ts and dgram.ts read raw before GH #214 H0
  "dynArrVec",
];
const mentionsHandle = (text: string): boolean => HANDLES.some((h) => new RegExp(`\\b${h}\\(`).test(text));

/** Strip line and block comments, so prose that names a handle is not a
 * read (string contents stay: no handle is ever a string). */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");

/** Every raw slot read or run copy whose type operand is a dyn vector
 * handle, directly or through a local bound to one earlier in the file (a
 * later binding of the same name to something else ends it). Reading the
 * vector's buffer FIELD is not a slot read: the generic `emitElemRead`
 * after it is hooked (arrays.ts). */
function rawDynAccesses(file: string, text: string): string[] {
  const bound = new Set<string>();
  const named = (operand: string): boolean =>
    mentionsHandle(operand) || [...bound].some((b) => new RegExp(`^\\s*${b}\\b`).test(operand));
  const hits: string[] = [];
  code(text)
    .split("\n")
    .forEach((l, i) => {
      const m = /\b(?:const|let)\s+(\w+)\s*=\s*(.*)$/.exec(l);
      if (m !== null) {
        if (mentionsHandle(m[2]!)) bound.add(m[1]!);
        else bound.delete(m[1]!);
      }
      const ops = [...l.matchAll(/\b(?:arrayGet|arrayGetU|arrayCopy|aget|acopy)\(([^,]*)/g)].map((x) => x[1]!);
      if (ops.some(named)) hits.push(`${file}:${i + 1}: ${l.trim()}`);
    });
  return hits;
}

describe("dyn-array access (GH #214)", () => {
  test("the scan sees the backend", () => {
    expect(src.has(HOME)).toBe(true);
    expect(src.has("dyn.ts")).toBe(true);
    expect(src.has("emitter.ts")).toBe(true);
  });

  test("no raw read or copy of the dyn vector's buffer outside dyn-array.ts", () => {
    const hits = files.filter((f) => f !== HOME).flatMap((f) => rawDynAccesses(f, src.get(f)!));
    expect(hits).toEqual([]);
  });

  test("the scan catches a raw read when there is one", () => {
    // The probe the test above relies on: a raw read written each way the
    // backend has written one before must be found.
    const probe = [
      "const v = this.deps.arrVec();",
      "c.structGet(v.struct, 1);",
      "c.arrayGet(v.bufType);",
      "c.arrayCopy(this.dynVecInfo().bufType, this.dynVecInfo().bufType);",
      "const vec = this.deps.dynArrVec();",
      "$.put(E, $.aget(vec.bufType, $.get(vec.struct, 1, $.l(V)), $.l(I)));",
      "const w = this.strVecInfo();",
      "c.arrayGet(w.bufType);",
    ].join("\n");
    expect(rawDynAccesses("probe.ts", probe).map((h) => h.split(":")[1])).toEqual(["3", "4", "6"]);
  });

  test("the old raw accessor and the buffer field index are gone", () => {
    for (const [f, text] of src) {
      expect(code(text), f).not.toMatch(/\.arrAt\(/);
      if (f !== HOME) expect(code(text), f).not.toMatch(/\bVEC_BUF\b/);
    }
  });

  test("arrays.ts reads a dyn-slot vector's elements through its hooks", () => {
    const text = code(src.get("arrays.ts")!);
    const count = (re: RegExp): number => (text.match(re) ?? []).length;
    // The one raw element read left is flatBuf's, over string[] only.
    expect(count(/\bc\.arrayGet\(v\.bufType\)/g)).toBe(1);
    // Raw run copies keep holes (class C: growth, pushSpread's growth,
    // slice, splice); every value-making copy goes through emitVecCopy.
    expect(count(/\bc\.arrayCopy\(v\.bufType, v\.bufType\)/g)).toBe(6);
    expect(count(/\bemitVecCopy\(c, v, this\.deps\.dynElems, "fill"\)/g)).toBe(5);
    expect(count(/\bemitVecRead\(c, v, this\.deps\.dynElems,/g)).toBe(4);
  });

  test("sort.ts only moves elements between buffers (class C)", () => {
    const text = code(src.get("sort.ts")!);
    // TimSort's work-buffer copies keep holes; the dyn instance classifies
    // a hole itself (dyn-arr-sort.ts sortClass). No element is read raw.
    expect((text.match(/\bc\.arrayGet\(v\.bufType\)/g) ?? []).length).toBe(0);
    expect((text.match(/\bc\.arrayCopy\(v\.bufType, v\.bufType\)/g) ?? []).length).toBe(4);
  });
});
