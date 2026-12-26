/* Variables whose type is what the code writes to them (GH #1047, SEMANTICS.md
 * S115 and S136), most in a project whose folders have different tsconfig
 * options. A build refused with such a variable as a dynamic value is built
 * again with the types written (src/driver/written-types-build.ts).
 * Running rows match Node on both WasmGC lanes. */
import { lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";
import { compileExecutable } from "../src/driver/compile.js";
import { buildProgram } from "../src/driver/kept-defaults-build.js";
import { buildWrittenTypes, type WrittenTypesBuild } from "../src/driver/written-types-build.js";
import type { CompileOptions, CompileResult } from "../src/driver/options.js";
import { analyze, compile } from "../src/index.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("r3-written");
const cfg = (compilerOptions: Record<string, unknown>): string => JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true, ...compilerOptions } });

const BOXES = `export interface Box { layers: string[]; far: number }
export const boxes: Box[] = [{ layers: ["a"], far: 1 }, { layers: ["b"], far: 3 }, { layers: ["c"], far: 0 }];
export const add = (to: string[], s: string): void => { to.push(s); };
`;
const mixed = (id: string, lib: string, app: Record<string, unknown> = {}): Row => ({
  id,
  nodeTypes: false,
  files: {
    "tsconfig.json": cfg(app),
    "lib/tsconfig.json": cfg({ noUnusedLocals: true }),
    "lib/l.ts": BOXES + lib,
    "main.ts": 'import { run } from "./lib/l.ts";\nrun();',
  },
});

const PICK = `export const run = (): void => {
  let nearest = null;
  for (const b of boxes) if (b.far < 2) nearest = b;
  if (nearest === null) return;
  const kept: string[] = nearest.layers;
  add(kept, "kept");
  console.log(kept, nearest, nearest === boxes[2], boxes);
};`;

const SEATS = `interface Collider { get layers(): readonly string[]; set layers(l: readonly string[]) }
const colliderOf = (own: { layers: readonly string[] }): Collider =>
  Object.freeze({
    get layers(): readonly string[] { return own.layers; },
    set layers(l: readonly string[]) { own.layers = [...l]; },
  });
class Thing {
  readonly far: number;
  #own: { layers: readonly string[] };
  constructor(far: number, layers: string[]) { this.far = far; this.#own = { layers }; }
  get collider(): Collider { return colliderOf(this.#own); }
}
const things: ReadonlySet<Thing> = new Set([new Thing(4, ["a"]), new Thing(2, ["b"]), new Thing(3, ["c"])]);
const seats = new Map<number, readonly string[]>();
export const run = (): void => {
  for (const reach of [1, 3, 9]) {
    let nearest = null;
    let best = Infinity;
    for (const t of things) {
      if (t.far <= reach && t.far < best) {
        nearest = t;
        best = t.far;
      }
    }
    if (nearest === null) { console.log("none"); continue; }
    seats.set(reach, nearest.collider.layers);
    nearest.collider.layers = [];
    console.log(seats, nearest.collider.layers, nearest instanceof Thing);
  }
};`;

const HITS = `interface Hit { m: Box; d: number }
export const run = (): void => {
  let last = null;
  for (const m of boxes) { const h: Hit = { d: m.far, m }; last = h; }
  if (last === null) return;
  add(last.m.layers, "z");
  const kept: string[] = last.m.layers;
  let least = null;
  for (const m of boxes) { const d = m.far; if (least === null || d < least.d) least = { m, d }; }
  let most = null;
  for (const m of boxes) most = !most || m.far > most.d ? { d: m.far, m } : most;
  let near;
  for (const m of boxes) { if (near == null || m.far < near.d) { near = { m, d: m.far }; } }
  if (least === null || most === null || near === undefined) return;
  add(least.m.layers, "least");
  add(most.m.layers, "most");
  console.log(kept, last, least, most, near, least.m === boxes[2], most.m === boxes[1]);
};`;

const LITERAL = `export const run = (): void => {
  let best = null;
  best = { d: 1, in: { m: boxes[0]!, f: (n: number): number => n + 1 }, l: [boxes[1]!] };
  const kept: string[] = best.in.m.layers;
  best.in.m.layers = ["n"];
  add(kept, "old");
  best.l.push(boxes[2]!);
  console.log(best.in.m, best.l, boxes, kept, best.in.f(2), best.in.m === boxes[0]);
};`;

const RUNS: Row[] = [
  mixed("R3W-30 the nearest one with its distance, in the usual spellings, each literal in its own order", HITS),
  mixed("R3W-31 a literal written to the variable has its own type, and holds the objects themselves", LITERAL),
  mixed("R3W-01 let x = null written in a loop has the type of its writes, and is the object itself", PICK),
  mixed("R3W-02 read before any write it is null", `export const run = (): void => {
  let n = null;
  console.log(n, n === null, typeof n);
  n = boxes[0]!;
  const kept: string[] = n.layers;
  add(kept, "z");
  console.log(n, boxes[0] === n);
};`),
  mixed("R3W-03 set back to null", `export const run = (): void => {
  let n = null;
  for (const b of boxes) {
    if (n !== null) {
      const kept: string[] = n.layers;
      add(kept, b.far + "!");
      n = null;
    } else n = b;
    console.log(n);
  }
  n = null;
  console.log(n, boxes);
};`),
  mixed("R3W-04 let x, let x = undefined and var x", `export const run = (): void => {
  let n;
  let u = undefined;
  var v;
  console.log(u, v);
  for (const b of boxes) {
    if (b.far > 0) n = b;
    if (b.far === 0) u = b;
    v = b;
  }
  if (n !== undefined) { const kept: string[] = n.layers; add(kept, "n"); }
  if (u !== undefined) { const kept: string[] = u.layers; add(kept, "u"); }
  if (v !== undefined) { const kept: string[] = v.layers; add(kept, "v"); }
  console.log(boxes);
};`),
  mixed("R3W-05 writes of several types: each read has the one before it", `export const run = (): void => {
  let n = null;
  n = 5;
  console.log(n + 1);
  n = "s";
  console.log(n.toUpperCase());
  n = boxes[1]!;
  const kept: string[] = n.layers;
  add(kept, "k");
  console.log(n);
};`),
  mixed("R3W-06 a class property typed by its constructor", `class Holder {
  layers;
  constructor(b: Box) { this.layers = b.layers; }
  take(): string[] { return this.layers; }
}
export const run = (): void => {
  const h = new Holder(boxes[0]!);
  add(h.take(), "t");
  console.log(h, boxes[0]);
};`),
  mixed("R3W-07 an array typed by its pushes", `export const run = (): void => {
  const out = [];
  for (const b of boxes) out.push(b.layers[0]!);
  const same: string[] = out;
  add(same, "q");
  console.log(out, same.length);
};`),
  { ...mixed("R3W-15 an object with accessors read from it, with one tsconfig (a real game's refusal)", SEATS), files: { "main.ts": `${SEATS}\nrun();` } },
  mixed("R3W-16 the same with two", SEATS),
  mixed("R3W-17 a let written in ways the rule does not take, beside one it takes", `export const run = (): void => {
  let a = null;
  let c = null;
  let d;
  let e = null;
  let f = null;
  [a = boxes[1]!] = [boxes[0]!];
  ({ c = null } = { c: boxes[2]! });
  for (d of boxes) if (d.far === 3) break;
  console.log((e = boxes[0]!).layers);
  { let e = null; e = "inner"; console.log(e); }
  f = boxes[1]!;
  const kept: string[] = f.layers;
  add(kept, "f");
  console.log(a, c, d, e, f, typeof f);
};`),
  mixed("R3W-18 set back to null, or written with a value that may be missing", `export const run = (): void => {
  let n = null;
  for (const b of boxes) {
    if (n !== null) { const k: string[] = n.layers; n.layers = [b.far + "!"]; console.log(k, n.far); n = null; }
    else n = b;
    console.log(n);
  }
  let m = null;
  for (const far of [3, 9, 1]) {
    m = boxes.find((b) => b.far === far);
    if (m === undefined) { console.log("missing", m === null, typeof m); continue; }
    m.layers = ["m"];
    console.log(m);
  }
  m = null;
  console.log(m, n, boxes);
};`),
  mixed("R3W-19 a let of a switch, written in another clause, and one of a for", `export const run = (): void => {
  for (const at of [0, 1]) {
    try {
      switch (at) {
        case 0: let g = null; g = boxes[1]!; g.layers = ["g"]; console.log(g); break;
        default: g = boxes[0]!; console.log(g.layers);
      }
    } catch (e) { console.log(String(e)); }
  }
  switch (boxes.length) {
    case 3: let h = null; h = boxes[1]!; console.log(h.layers);
    default: h = "text"; console.log(h.toUpperCase());
  }
  for (let i = null, n = 0; n < 2; n++) {
    console.log(i);
    i = boxes[n]!;
    i.layers = ["i"];
    console.log(i);
  }
};`),
  mixed("R3W-08 beside one written in a closure, which its reads do not see (tsc: null)", `export const run = (): void => {
  let n = null;
  let u;
  boxes.forEach((b) => { n = b; u = b.far; });
  console.log(n === null, n, n ? 1 : 2, u === undefined, u, typeof u);
  let m = null;
  for (const b of boxes) m = b;
  if (m === null) return;
  const kept: string[] = m.layers;
  add(kept, "m");
  console.log(m);
};`),
];

/** Refused in the first program, and in the second for its last statement. */
const BOTH = mixed("R3W-11 refused both ways, it says what the first program says", `${PICK.replace("  if (nearest", "  let e: Box;\n  (e = boxes[0]!).far++;\n  console.log(e);\n  if (nearest")}`);

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`R3 written types (${backend} lane vs Node)`, () => {
    test.for(RUNS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
      await checkRow(scratch, row, backend);
    }, 600_000);

    // The variable holds the object as its type, so a write into the object
    // is a typed one. With one tsconfig these built before, with a dynamic
    // value, and so they still do: there the array stops by name.
    test("R3W-09 a new array written into its field", async () => {
      const row = mixed("R3W-09", `export const run = (): void => {
  let nearest = null;
  for (const b of boxes) if (b.far < 2) nearest = b;
  if (nearest === null) return;
  const kept: string[] = nearest.layers;
  nearest.layers = [];
  add(kept, "kept");
  console.log(kept, nearest, boxes);
};`);
      await checkRow(scratch, row, backend);
      const { "lib/tsconfig.json": _, ...one } = row.files;
      await checkFenced(scratch, { ...row, id: "R3W-09s", files: one }, backend, "", "Cannot store object into the 'layers' field");
    }, 600_000);

    test("R3W-10 where one folder has noImplicitAny off, it refuses as before", async () => {
      await checkRefuses(scratch, mixed("R3W-10", PICK, { noImplicitAny: false }), "reading 'layers' from a value of type 'never'", undefined, backend);
    }, 600_000);
  });
}

function write(row: Row, tag: string): { dir: string; entry: string } {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${tag}`);
  mkdirSync(join(dir, "lib"), { recursive: true });
  for (const [name, text] of Object.entries(row.files)) writeFileSync(join(dir, name), text);
  return { dir, entry: join(dir, "main.ts") };
}

test(BOTH.id, async () => {
  await checkRefuses(scratch, BOTH, "reading 'layers' from a value of type 'never'");
  const { "lib/tsconfig.json": _, ...one } = BOTH.files;
  await checkRefuses(scratch, { ...BOTH, id: "R3W-11s", files: one }, "compound assignment to fields of computed receivers");
}, 600_000);

test("R3W-12 a library build takes the written types too", async () => {
  const row = mixed("R3W-12", `export const count = (): number => {
  let n = null;
  for (const b of boxes) n = b;
  if (n === null) return 0;
  const kept: string[] = n.layers;
  add(kept, "l");
  return boxes[2]!.layers.length;
};`);
  const { dir, entry } = write({ ...row, files: { ...row.files, "main.ts": 'import { count } from "./lib/l.ts";\nexport function count2(): number { return count(); }' } }, "lib");
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", library: {} });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
  const { instance } = await WebAssembly.instantiate(readFileSync(res.binaryPath), {});
  expect((instance.exports["count2"] as () => number)()).toBe(2);
}, 600_000);

test("R3W-13 the coverage report is of the program the build lowers", () => {
  expect(analyze(write(RUNS[0]!, "cov").entry).coverage.diagnostics).toEqual([]);
  const refused = analyze(write(BOTH, "cov").entry).coverage.diagnostics.map((d) => d.message).join("\n");
  expect(refused).toContain("reading 'layers' from a value of type 'never'");
}, 600_000);

test("R3W-25 the coverage report too where the backend refused the first program", async () => {
  // A dynamic value cannot hold the promise: only the backend finds out.
  const { dir, entry } = write({ id: "R3W-25", files: { "tsconfig.json": cfg({}), "main.ts": `interface Box { layers: string[] }
const box: Box = { layers: ["a"] };
async function f(): Promise<Uint8Array> { return new Uint8Array([1]); }
const run = (): void => {
  let x = null;
  x = f();
  void x;
  let y = null;
  y = box;
  y.layers = [];
  console.log(y, box);
};
run();` } }, "cov");
  const build = async (on: boolean): Promise<CompileResult> => {
    const opts: CompileOptions = { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" };
    return on ? compile(entry, opts) : buildProgram((added) => compileExecutable(entry, opts, added, { on: false, possible: false }));
  };
  const first = await build(false);
  expect(first.ok ? "built" : first.diagnostics[0]!.message).toContain("dynFrom:promise:adapt");
  expect((await build(true)).ok).toBe(true);
  // Statements with a dynamic value are counted: the first program has 3.
  expect(analyze(entry).coverage).toMatchObject({ diagnostics: [], stats: { statementsIsland: 0 } });
}, 600_000);

describe("R3W-14 which build is the answer", () => {
  const no = (message: string, irPath?: string): CompileResult => ({
    ok: false, diagnostics: [{ code: "SC1090", message, loc: { file: "f", start: 0, end: 0 } }], sourceTexts: new Map(), ...(irPath !== undefined ? { irPath } : {}),
  });
  const yes: CompileResult = { ok: true, binaryPath: "b", cPath: "c", backend: "wasm" };
  /** Builds with these answers, the first saying whether the other is
   * possible. Each is given the options it builds with. */
  const run = async (possible: boolean, first: (o: CompileOptions) => CompileResult, second: (o: CompileOptions) => CompileResult, opts: CompileOptions = { outPath: join(scratch, "b"), outDir: scratch }): Promise<{ asked: boolean[]; result: CompileResult }> => {
    const asked: boolean[] = [];
    const result = await buildWrittenTypes(join(scratch, "main.ts"), opts, async (types: WrittenTypesBuild, to: CompileOptions) => {
      asked.push(types.on);
      if (types.on) return second(to);
      types.possible = possible;
      return first(to);
    });
    return { asked, result };
  };
  /** Every file under `dir`, with its text. */
  const under = (dir: string): Record<string, string> =>
    Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => [relative(dir, join(e.parentPath, e.name)), readFileSync(join(e.parentPath, e.name), "utf8")]));
  const says = (r: CompileResult): string => (r.ok ? "built" : r.diagnostics.map((d) => d.message).join());

  test("one that succeeds is the only one", async () => {
    expect(await run(true, () => yes, () => no("second"))).toEqual({ asked: [false], result: yes });
  });
  test("a refused one is built once where no variable has such a type", async () => {
    expect((await run(false, () => no("first"), () => yes)).asked).toEqual([false]);
  });

  /** A build that writes `text` to every file a build can write. */
  const writes = (o: CompileOptions, text: string): { binaryPath: string; cPath: string; irPath: string } => {
    const at = { binaryPath: o.outPath, cPath: join(o.outDir, "p.c"), irPath: join(o.outDir, "p.ir.json") };
    for (const f of [...Object.values(at), join(o.outDir, "p.wasm"), `${o.outPath}.lib.json`]) writeFileSync(f, text);
    return at;
  };
  const place = (name: string): CompileOptions => {
    const dir = join(scratch, name);
    mkdirSync(join(dir, "o"), { recursive: true });
    return { outDir: join(dir, "o"), outPath: join(dir, "bin", "prog") };
  };
  test("a refused one is built again, and taken with all its files if it succeeds", async () => {
    const opts = place("taken");
    const { asked, result } = await run(true, () => no("first"), (o) => ({ ok: true, backend: "wasm-native", ...writes(o, "second") }), opts);
    expect(asked).toEqual([false, true]);
    expect(result).toEqual({ ok: true, backend: "wasm-native", binaryPath: opts.outPath, cPath: join(opts.outDir, "p.c"), irPath: join(opts.outDir, "p.ir.json") });
    expect(under(join(opts.outDir, ".."))).toEqual({ "o/p.c": "second", "o/p.ir.json": "second", "o/p.wasm": "second", "bin/prog": "second", "bin/prog.lib.json": "second" });
  });
  test("refused or thrown the second time, the first is the answer and its files the only ones", async () => {
    for (const [name, end] of [["refused", (): CompileResult => no("second")], ["thrown", (): CompileResult => { throw new Error("second"); }]] as const) {
      const opts = place(name);
      const ir = join(opts.outDir, "p.ir.json");
      const { asked, result } = await run(true, () => { writeFileSync(ir, "first"); return no("first", ir); }, (o) => { writes(o, "second"); return end(); }, opts);
      expect(asked).toEqual([false, true]);
      expect(says(result)).toBe("first");
      expect(result).toMatchObject({ irPath: ir });
      expect(under(join(opts.outDir, ".."))).toEqual({ "o/p.ir.json": "first" });
    }
  });
  test("with no folder to build in, or no way to place the files, the first is the answer", async () => {
    const tmp = process.env["TMPDIR"];
    process.env["TMPDIR"] = join(scratch, "no-such-folder");
    try {
      expect(says((await run(true, () => no("first"), () => yes)).result)).toBe("first");
    } finally {
      if (tmp === undefined) delete process.env["TMPDIR"];
      else process.env["TMPDIR"] = tmp;
    }
    // A folder has the name of the last file: what was placed before is taken back.
    const opts = place("in-the-way");
    writeFileSync(join(opts.outDir, "p.c"), "before");
    mkdirSync(opts.outPath, { recursive: true });
    const { asked, result } = await run(true, () => no("first"), (o) => ({ ok: true, backend: "wasm-native", ...writes(o, "second") }), opts);
    expect(asked).toEqual([false, true]);
    expect(says(result)).toMatch(/^first,the program builds with its variables typed .* but nothing was written: .*prog is no regular file \(written-types:place\)$/);
    expect(under(join(opts.outDir, ".."))).toEqual({ "o/p.c": "before" });
  });
  test("an output path that is a link keeps being one, and what it links to is written", async () => {
    const opts = place("linked");
    mkdirSync(join(opts.outPath, ".."), { recursive: true });
    mkdirSync(join(opts.outDir, "..", "real"));
    symlinkSync(join("..", "real", "prog"), opts.outPath);
    for (const text of ["second", "third"]) {
      const { result } = await run(true, () => no("first"), (o) => ({ ok: true, backend: "wasm-native", ...writes(o, text) }), opts);
      expect(says(result)).toBe("built");
      expect(lstatSync(opts.outPath).isSymbolicLink()).toBe(true);
      expect(readFileSync(join(opts.outDir, "..", "real", "prog"), "utf8")).toBe(text);
    }
  });
});
