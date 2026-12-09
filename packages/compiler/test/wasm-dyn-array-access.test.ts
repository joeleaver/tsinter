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
import { join, posix } from "node:path";
import { describe, expect, test } from "vitest";

const dir = join(import.meta.dirname, "../src/backend/wasm");
const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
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
/** A buffer type REBUILT from the slot type (`mb.arrayType(..dynRef()..)`):
 * the module builder canonicalizes it to the same wasm type as the dyn
 * vector's buffer, so a read through it is a read of that type. */
const REBUILT = /\barrayType\([^;\n]*\bdynRef\(/;

/** Raw reads of a buffer type a rebuilt or handle-named type reaches that
 * are NOT dyn vector slots: each builder's own internal storage over
 * `(ref null $dyn)` (class I, docs/design/dynamic-array-holes-audit.md).
 * Exact counts: a new raw read there fails until it is classed here or
 * routed through an accessor, and a stale entry fails too. */
const ALLOWED: { file: string; op: string; n: number; why: string }[] = [
  { file: "dcb/channels.ts", op: "arrayGet(bufT)", n: 2, why: "unsubscribe/publish: a channel's subscriber list (functions, never null)" },
  { file: "dcb/stores.ts", op: "arrayCopy(bufT)", n: 1, why: "bindStore: copy-on-write of a transform list" },
  { file: "dcb/als.ts", op: "arrayCopy(bufT)", n: 1, why: "alsEnterWith: copy-on-write of a frame value list" },
  { file: "dcb/run-stores.ts", op: "arrayGet(this.dynBufT())", n: 1, why: "runStores: a frame's value list, read at an index found present" },
  { file: "dcb/als.ts", op: "arrayGet(this.dynBufT())", n: 1, why: "als getStore: a frame's value list, read at an index found present" },
  { file: "box-intern.ts", op: "arrayGet(t)", n: 1, why: "the number-box intern table: nullable by design, tested with ref.is_null" },
];

/** Strip line and block comments, so prose that names a handle is not a
 * read (string contents stay: no handle is ever a string). */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");

/** The first argument of the call whose `(` is at `open`: the text up to
 * the first top-level `,` or the closing `)`, across lines. */
function firstArg(text: string, open: number): string {
  let depth = 0;
  for (let i = open + 1; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) return text.slice(open + 1, i).trim();
      depth--;
    } else if (ch === "," && depth === 0) return text.slice(open + 1, i).trim();
  }
  return text.slice(open + 1).trim();
}

/** The methods in `text` that return a dyn vector handle or a rebuilt dyn
 * buffer type (a one-statement body). */
function handleMethods(text: string): Set<string> {
  const methods = new Set<string>();
  for (const m of code(text).matchAll(/\b(\w+)\(\)(?::[^{;]*)?\{([^{}]*)\}/g)) {
    if (/\breturn\b|\?\?=/.test(m[2]!) && (REBUILT.test(m[2]!) || HANDLES.some((h) => new RegExp(`\\b${h}\\(`).test(m[2]!)))) methods.add(m[1]!);
  }
  return methods;
}

/** The top-level directory of a backend file (`dcb/types.ts` → `dcb`), or
 * null for a file at the top. */
function dirOf(f: string): string | null {
  return f.includes("/") ? f.slice(0, f.indexOf("/")) : null;
}

/** Each `installPart(` call in a file, with the top-level directory of the
 * module its part is imported from (`installPart(DcBuilder, dcTypesPart)`
 * with `import { dcTypesPart } from "./dcb/types.js"` → `dcb`), or null
 * for a call this cannot read: not `installPart(Class, part)`, or a part
 * not imported from a module in a directory. */
function installPartCalls(file: string, text: string): { call: string; dir: string | null }[] {
  const t = code(text);
  const from = new Map<string, string>();
  for (const m of t.matchAll(/\bimport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"(\.[^"]+)"/g)) {
    for (const spec of m[1]!.split(",")) {
      const local = spec.trim().split(/\s+as\s+/).pop()!;
      if (local !== "") from.set(local, m[2]!);
    }
  }
  return [...t.matchAll(/\binstallPart\(([^()]*)\)?/g)].map((m) => {
    const part = m[0].endsWith(")") ? /^\s*\w+\s*,\s*(\w+)\s*$/.exec(m[1]!)?.[1] : undefined;
    const rel = part === undefined ? undefined : from.get(part);
    return { call: m[0], dir: rel === undefined ? null : dirOf(posix.join(posix.dirname(file), rel)) };
  });
}

/** The parts directories of a split class's root file: the top-level
 * directories of the modules its `installPart(Class, part)` calls take
 * their parts from. */
function partDirs(file: string, text: string): Set<string> {
  return new Set(installPartCalls(file, text).flatMap((c) => (c.dir === null ? [] : [c.dir])));
}

/** For each file, the handle-returning methods its class defines in OTHER
 * files. A split class's parts directory (dcb/, assembler/, ...) holds one
 * class's members, installed on one prototype, so a part calls a method
 * another part defines: every file under a top-level directory gets that
 * directory's methods. The class's root file (dc.ts, fs.ts, ...), which
 * installs the parts, shares them both ways: it gets the methods of every
 * parts directory it installs from, and they get its own. */
function classMethodSets(files: string[], src: Map<string, string>): Map<string, Set<string>> {
  const byDir = new Map<string, Set<string>>();
  const add = (d: string, ms: Iterable<string>): void => {
    const set = byDir.get(d) ?? new Set<string>();
    for (const m of ms) set.add(m);
    byDir.set(d, set);
  };
  for (const f of files) {
    const d = dirOf(f);
    if (d !== null) add(d, handleMethods(src.get(f)!));
  }
  const roots = new Map(files.map((f) => [f, partDirs(f, src.get(f)!)] as const).filter(([, ds]) => ds.size > 0));
  for (const [r, ds] of roots) for (const d of ds) add(d, handleMethods(src.get(r)!));
  const out = new Map<string, Set<string>>();
  for (const f of files) {
    const d = dirOf(f);
    const set = new Set(d === null ? [] : byDir.get(d));
    for (const rd of roots.get(f) ?? []) for (const m of byDir.get(rd)!) set.add(m);
    out.set(f, set);
  }
  return out;
}

/** Every raw slot read or run copy whose type operand is a dyn vector
 * handle or a rebuilt dyn buffer type — directly, through a method of the
 * file (or one of `classMethods`, those of the other parts of its class)
 * that returns one, or through a local bound to one earlier in the
 * file (`const v = ...`, `const { bufType } = ...`; a later binding of the
 * same name to something else ends it). Calls may span lines. Reading the
 * vector's buffer FIELD is not a slot read: the generic `emitElemRead`
 * after it is hooked (vec/read.ts). Each hit is `file:line: op(operand)`. */
function rawDynAccesses(file: string, text: string, classMethods: Iterable<string> = []): string[] {
  const t = code(text);
  const lineOf = (at: number): number => t.slice(0, at).split("\n").length;
  const names = [...HANDLES, ...handleMethods(text), ...classMethods];
  const mentionsHandle = (s: string): boolean => REBUILT.test(s) || names.some((h) => new RegExp(`\\b${h}\\(`).test(s));
  type Ev = { at: number; bind?: { names: string[]; handle: boolean }; op?: string; arg?: string };
  const evs: Ev[] = [];
  for (const m of t.matchAll(/\b(?:const|let)\s+(\{[^}]*\}|\w+)\s*=\s*([^;]*)/g)) {
    const lhs = m[1]!;
    const bound = lhs.startsWith("{")
      ? lhs.slice(1, -1).split(",").map((p) => p.split(":").pop()!.trim()).filter((p) => p !== "")
      : [lhs];
    evs.push({ at: m.index, bind: { names: bound, handle: mentionsHandle(m[2]!) } });
  }
  for (const m of t.matchAll(/\b(arrayGet|arrayGetU|arrayCopy|aget|acopy)\(/g)) {
    evs.push({ at: m.index, op: m[1]!, arg: firstArg(t, m.index + m[0].length - 1) });
  }
  evs.sort((a, b) => a.at - b.at);
  const bound = new Set<string>();
  const hits: string[] = [];
  for (const e of evs) {
    if (e.bind !== undefined) {
      for (const n of e.bind.names) {
        if (e.bind.handle) bound.add(n);
        else bound.delete(n);
      }
    } else if (mentionsHandle(e.arg!) || [...bound].some((b) => new RegExp(`^${b}\\b`).test(e.arg!))) {
      hits.push(`${file}:${lineOf(e.at)}: ${e.op}(${e.arg!.replace(/\s+/g, "")})`);
    }
  }
  return hits;
}

/** Every raw `op(firstOperand)` in a file, sorted: the complete list of
 * raw element reads and run copies, whatever names the type. */
function rawOps(text: string): string[] {
  const t = code(text);
  return [...t.matchAll(/\.(arrayGet|arrayGetU|arrayCopy)\(/g)]
    .map((m) => `${m[1]}(${firstArg(t, m.index + m[0].length - 1).replace(/\s+/g, "")})`)
    .sort();
}

describe("dyn-array access (GH #214)", () => {
  test("the scan sees the backend", () => {
    expect(src.has(HOME)).toBe(true);
    expect(src.has("dyn.ts")).toBe(true);
    expect(src.has("emitter.ts")).toBe(true);
  });

  test("no raw read or copy of the dyn vector's buffer outside dyn-array.ts", () => {
    const classMethods = classMethodSets(files, src);
    const hits = files.filter((f) => f !== HOME).flatMap((f) => rawDynAccesses(f, src.get(f)!, classMethods.get(f)));
    const left = hits.filter((h) => !ALLOWED.some((a) => h.startsWith(`${a.file}:`) && h.endsWith(`: ${a.op}`)));
    expect(left).toEqual([]);
    for (const a of ALLOWED) {
      const n = hits.filter((h) => h.startsWith(`${a.file}:`) && h.endsWith(`: ${a.op}`)).length;
      expect(n, `${a.file} ${a.op} (${a.why})`).toBe(a.n);
    }
  });

  // partDirs pairs a split class's root file with its parts directories
  // by reading its installPart calls: a call in a form it cannot read
  // would unpair them silently, and the scan above would miss reads.
  test("every installPart call in the backend names a part from a parts directory", () => {
    const calls = files
      .filter((f) => f !== "assembler/install-part.ts")
      .flatMap((f) => installPartCalls(f, src.get(f)!).map((c) => ({ f, ...c })));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((c) => c.dir === null).map((c) => `${c.f}: ${c.call}`)).toEqual([]);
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
      "const { bufType } = this.deps.arrVec();",
      "c.arrayGet(",
      "  bufType,",
      ");",
      "private ownT(): number {",
      "  return this.mb.arrayType(this.dyn.dynRef(), true);",
      "}",
      "c.arrayCopy(this.ownT(), this.ownT());",
      "const t = this.mb.arrayType(this.d.dynRef(), true);",
      "c.arrayGetU(t);",
      "const t = this.strVecInfo().bufType;",
      "c.arrayGet(t);",
    ].join("\n");
    expect(rawDynAccesses("probe.ts", probe).map((h) => h.split(":")[1])).toEqual(["3", "4", "6", "10", "16", "18"]);
    // A part's call of a method another part of its class defines.
    const other = "private ownT(): number {\n  return this.mb.arrayType(this.dyn.dynRef(), true);\n}";
    const part = "const t = this.ownT();\nc.arrayGet(t);\nc.arrayCopy(this.ownT(), this.ownT());";
    expect(rawDynAccesses("p/a.ts", part)).toEqual([]);
    expect(rawDynAccesses("p/a.ts", part, handleMethods(other)).map((h) => h.split(":")[1])).toEqual(["2", "3"]);
    // The class's root file, which installs the parts, calls a method a
    // part defines, and a part calls one the root defines.
    const root = [
      'import { pPart } from "./p/b.js";',
      "installPart(PBuilder, pPart);",
      "const t = this.ownT();",
      "c.arrayGet(t);",
      "c.arrayCopy(this.ownT(), this.ownT());",
    ].join("\n");
    const rootT = "private rootT(): number {\n  return this.mb.arrayType(this.dyn.dynRef(), true);\n}";
    const tree = new Map([
      ["p/a.ts", "c.arrayGet(this.rootT());"],
      ["p/b.ts", other],
      ["r.ts", `${root}\n${rootT}`],
      ["s.ts", part],
    ]);
    const sets = classMethodSets([...tree.keys()], tree);
    const at = (f: string): string[] => rawDynAccesses(f, tree.get(f)!, sets.get(f)).map((h) => h.split(":")[1]!);
    expect(at("r.ts")).toEqual(["4", "5"]);
    expect(at("p/a.ts")).toEqual(["1"]);
    // A top-level file that installs nothing from p/ does not get its methods.
    expect(at("s.ts")).toEqual([]);
  });

  test("the old raw accessor and the buffer field index are gone", () => {
    for (const [f, text] of src) {
      expect(code(text), f).not.toMatch(/\.arrAt\(/);
      if (f !== HOME) expect(code(text), f).not.toMatch(/\bVEC_BUF\b/);
    }
  });

  test("arrays.ts and its parts (vec/) read a dyn-slot vector's elements through its hooks", () => {
    // VecBuilder's code: arrays.ts and the parts it installs (vec/).
    const vecSrc = [...src].filter(([f]) => f === "arrays.ts" || f.startsWith("vec/")).map(([, t]) => t).join("\n");
    const text = code(vecSrc);
    const count = (re: RegExp): number => (text.match(re) ?? []).length;
    // EVERY raw element read and run copy in those files, whatever names the
    // type: flatBuf's read and fromFlatBuf's copy are over string[] only;
    // partsType and strType are string buffers; the other six v.bufType
    // copies keep holes (class C: growth, growGap, pushSpread's growth,
    // slice, splice twice). Value-making copies and the element reads a
    // hole changes go through emitVecCopy / emitVecRead.
    expect(rawOps(vecSrc)).toEqual([
      "arrayCopy(strType)",
      "arrayCopy(strType)",
      ...Array<string>(7).fill("arrayCopy(v.bufType)"),
      "arrayGet(partsType)",
      "arrayGet(v.bufType)",
    ].sort());
    expect(count(/\bemitVecCopy\(c, v, this\.deps\.dynElems, "fill"\)/g)).toBe(5);
    expect(count(/\bemitVecRead\(c, v, this\.deps\.dynElems,/g)).toBe(4);
  });

  test("sort.ts only moves elements between buffers (class C)", () => {
    // TimSort's work-buffer copies keep holes; the dyn instance classifies
    // a hole itself (dyn-arr-sort.ts sortClass). The one read is of the
    // i32 index array, not an element.
    expect(rawOps(src.get("sort.ts")!)).toEqual([...Array<string>(4).fill("arrayCopy(v.bufType)"), "arrayGet(cc.ia)"]);
  });
});
