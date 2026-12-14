/* Census item 10, PR 1: typed arrays crossing the dynamic boundary BY
 * REFERENCE (backend/wasm/dyn-typed.ts). The corpus (3013, 3014, 3017) pins
 * everything that matches Node. What lives here is the out-of-tier side:
 *
 *   - a dynamic value of the wrong kind reaching a typed-array slot (a
 *     plain Array, or a typed array of another element type, at a boxed
 *     function's Float32Array parameter or an `any` value's typed binding)
 *     ends the program with the checked boundary's SC1100 fence, where Node
 *     runs on with the value (SEMANTICS.md S014's item-10 clause, the S009
 *     family, S122);
 *   - a dynamic-side write the `$dynTyped` value cannot hold (a non-index
 *     key, which Node makes an own property; a non-primitive value, whose
 *     valueOf Node would run) stops by name (S043's item-10 clause);
 *   - the IR gates admit the non-u8 kinds only on the one-world lanes.
 *
 * Census item 11 (Float64Array; corpus 3034-3038 pin what matches Node):
 * a Float64Array crosses like the other kinds, so the wrong kind at a
 * Float64Array slot, or a Float64Array at another kind's slot, meets the
 * same SC1100 fence, and Float64Array's statics off a constructor value
 * stop by name as Float32Array's do.
 *
 * PR 2 (the constructors as values; corpus 3015 and 3016 pin what matches
 * Node): `new Kind(x)` over a source Node walks or reads with user code
 * (an array-like object, an Array holding an object), a Buffer's
 * constructor called or constructed, and a static method or `prototype`
 * read off a constructor value all stop by name (S043's item-10 PR 2
 * clause); a DataView failing a typed-array check is named as one; an
 * ArrayBuffer never crosses (a build refusal).
 *
 * GH #382 (backend/wasm/dyn-typed-integrity.ts; corpus 3033 pins the
 * typed arrays): the integrity rows answer as Node does, without a fence,
 * for what the corpus row leaves out: the queries in a module that never
 * freezes (where `$bytes` has no level), a DataView (no elements, so
 * freeze and seal work) and a Buffer.
 *
 * Playweft's mesh.ts (corpus 3144 and 3145 pin what matches Node): a cast
 * `x as Float32Array` of a dynamic value, an `ArrayLike<number>` included,
 * meets the same fence for the wrong kind (TC-25, TC-26), and Array.from
 * over an `ArrayLike` value refuses at build time (TC-27).
 *
 * The runtime rows run on wasm (this package's host) and wasm-native. */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { BYTES_U8, bytesOf, canConvertToDyn, canDynCheckTo, type IrType } from "../src/ir/nodes.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-typed-crossing-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Lane = "wasm" | "wasm-native";

interface Row {
  id: string;
  src: string;
  /** The stdout before the fence. */
  stdout: string;
  /** The first stderr line: the fence's report. */
  fence: string;
  /** A JavaScript source (main.js), where the object model is live. */
  js?: true;
}

const ROWS: Row[] = [
  {
    id: "TC-01 a plain Array at a boxed function's Float32Array parameter",
    src: `const G = globalThis as any;
G.take = (x: Float32Array): number => x.length;
console.log(G.take(new Float32Array(3)));
console.log(G.take([1, 2]));`,
    stdout: "3\n",
    fence: "tsinter: unsupported: expected Float32Array at $[0], got array [SC1100]",
  },
  {
    id: "TC-02 Uint32Array data at a Float32Array parameter (Node runs on with it)",
    src: `const G = globalThis as any;
G.take = (x: Float32Array): number => x.length;
const h: any = { t: new Uint32Array([1, 2]) };
console.log(G.take(new Float32Array(1)));
console.log(G.take(h.t));`,
    stdout: "1\n",
    fence: "tsinter: unsupported: expected Float32Array at $[0], got Uint32Array [SC1100]",
  },
  {
    id: "TC-03 Float32Array data leaving an any value into a Uint32Array | null binding",
    src: `const h: any = { f: new Float32Array(2), u: new Uint32Array(1) };
const ok: Uint32Array | null = h.u;
console.log(ok !== null ? ok.length : -1);
const bad: Uint32Array | null = h.f;
console.log(bad === null);`,
    stdout: "1\n",
    fence: "tsinter: unsupported: expected Uint32Array | null at $, got Float32Array [SC1100]",
  },
  {
    id: "TC-04 a dynamic-side write of an object value (Node would run its valueOf)",
    src: `const t = new Uint32Array(2);
const h: any = t;
h[0] = 5;
console.log(t[0]);
h[1] = { valueOf() { return 3; } };
console.log(t[1]);`,
    stdout: "5\n",
    fence: "tsinter: unsupported: assigning a non-primitive value into a typed array held in a dynamic value is not supported yet [SC1090]",
  },
  {
    id: "TC-05 a dynamic-side write of a non-index member (Node makes an own property)",
    src: `const f = new Float32Array(1);
const h: any = f;
h[0] = 0.5;
console.log(f[0]);
h.extra = 1;
console.log(h.extra);`,
    stdout: "0.5\n",
    fence: "tsinter: unsupported: assigning a non-index member of a typed array held in a dynamic value is not supported yet [SC1090]",
  },
  // Census item 11: Float64Array at the same fences.
  {
    id: "TC-06 Float32Array data at a boxed function's Float64Array parameter (Node runs on with it)",
    src: `const G = globalThis as any;
G.sum = (x: Float64Array): number => x.length;
const h: any = { f: new Float32Array(2) };
console.log(G.sum(new Float64Array(3)));
console.log(G.sum(h.f));`,
    stdout: "3\n",
    fence: "tsinter: unsupported: expected Float64Array at $[0], got Float32Array [SC1100]",
  },
  {
    id: "TC-16 Float64Array data leaving an any value into a Float32Array | null binding",
    src: `const h: any = { d: new Float64Array(2), f: new Float32Array(1) };
const ok: Float32Array | null = h.f;
console.log(ok !== null ? ok.length : -1);
const bad: Float32Array | null = h.d;
console.log(bad === null);`,
    stdout: "1\n",
    fence: "tsinter: unsupported: expected Float32Array | null at $, got Float64Array [SC1100]",
  },
  {
    id: "TC-23 a static method called on Float64Array as a constructor value (Node's Float64Array.of)",
    src: `const K: any = Float64Array;
console.log(K.name, K.BYTES_PER_ELEMENT);
console.log(K.of(1, 2).length);`,
    stdout: "Float64Array 8\n",
    fence: "tsinter: unsupported: calling 'of' on a typed-array constructor read from a dynamic value is not supported yet [SC1090]",
  },
  // PR 2: the constructors as values, and `new` through them.
  {
    id: "TC-08 new Int32Array(x) over an array-like object (Node reads its length and indices)",
    src: `const src: any = JSON.parse('{"length":2,"0":5}');
console.log(new Int32Array(JSON.parse("[1]")).length);
console.log(new Int32Array(src).length);`,
    stdout: "1\n",
    fence: "tsinter: unsupported: new Int32Array(x) over a dynamic value of kind 'object' (an ArrayBuffer, an iterable or an array-like object in Node) is not supported yet [SC1090]",
  },
  {
    id: "TC-09 new Kind(array) through a constructor value over an Array holding an object (Node runs its valueOf)",
    src: `const make = (Kind: any, src: any): any => new Kind(src);
console.log(make(Float32Array, ["1.5"])[0]);
console.log(make(Float32Array, [{ valueOf() { return 2; } }])[0]);`,
    stdout: "1.5\n",
    fence: "tsinter: unsupported: new Float32Array(array) over an Array element that is not a number, string, boolean, null or undefined (Node converts it with its valueOf, or throws for a symbol) is not supported yet [SC1090]",
  },
  {
    id: "TC-10 new through a Buffer's constructor (Node's deprecated new Buffer(n))",
    src: `const b: any = Buffer.from("hi");
const C = b.constructor;
console.log(C.name);
console.log(new C(2).length);`,
    stdout: "Buffer\n",
    fence: "tsinter: unsupported: constructing a Buffer through a constructor read from a dynamic value (Node's deprecated new Buffer(...)) is not supported yet [SC1090]",
  },
  {
    id: "TC-11 calling a Buffer's constructor (Node's deprecated Buffer(n) factory)",
    src: `const b: any = Buffer.from("hi");
const C = b.constructor;
console.log(C.name);
console.log(C(2).length);`,
    stdout: "Buffer\n",
    fence: "tsinter: unsupported: calling the Buffer constructor read from a dynamic value (Node's deprecated Buffer(...) factory) is not supported yet [SC1090]",
  },
  {
    id: "TC-12 a DataView at a boxed function's Uint32Array | null parameter is named as one",
    src: `const G = globalThis as any;
G.take = (x: Uint32Array | null): number => (x === null ? -1 : x.length);
console.log(G.take(new Uint32Array(2)), G.take(null));
const dv = new DataView(new ArrayBuffer(4));
console.log(G.take(dv));`,
    stdout: "2 -1\n",
    fence: "tsinter: unsupported: expected Uint32Array | null at $[0], got DataView [SC1100]",
  },
  {
    id: "TC-13 a static method called on a constructor value (Node's Float32Array.from)",
    src: `const K: any = Float32Array;
console.log(K.name);
console.log(K.from([1]).length);`,
    stdout: "Float32Array\n",
    fence: "tsinter: unsupported: calling 'from' on a typed-array constructor read from a dynamic value is not supported yet [SC1090]",
  },
  {
    id: "TC-14 a constructor value's prototype, where the object model makes ordinary functions' (Node's TypedArray prototype)",
    js: true,
    src: `function F() { this.a = 1; }
const o = new F();
const pick = (K) => K;
const K = pick(Float32Array);
console.log(o.a);
console.log(typeof K.prototype);`,
    stdout: "1\n",
    fence: "tsinter: unsupported: reading 'prototype' of a typed-array constructor read from a dynamic value is not supported yet [SC1090]",
  },
  // The DataView and Buffer marks ride the value, so they survive a
  // record, an Array or a union on the way into dynamic code (Node:
  // `new Float32Array(dv)` is empty, a DataView is no Uint8Array, a
  // Buffer's constructor is Buffer).
  ...(["record", "array", "union"] as const).flatMap((how, i): Row[] => {
    const into = {
      record: { dv: "const rec = { d: dv };\nconst box: any = rec;\nconst it = box.d;", buf: "const rec = { b: Buffer.from([1]) };\nconst box: any = rec;\nconst it = box.b;" },
      array: { dv: "const arr = [dv];\nconst box: any = arr;\nconst it = box[0];", buf: "const arr = [Buffer.from([1])];\nconst box: any = arr;\nconst it = box[0];" },
      union: {
        dv: "const u: DataView | string = Math.random() > 2 ? \"s\" : dv;\nconst it: any = u;",
        buf: "const u: Buffer | string = Math.random() > 2 ? \"s\" : Buffer.from([1]);\nconst it: any = u;",
      },
    }[how];
    return [
      {
        id: `TC-${17 + 2 * i} a DataView inside a ${how} reaches dynamic code as a DataView`,
        src: `const G = globalThis as any;
G.take = (x: Uint32Array | null): number => (x === null ? -1 : x.length);
const dv = new DataView(new ArrayBuffer(8));
${into.dv}
const K: any = Float32Array;
console.log(new K(it).length, it instanceof Uint8Array);
console.log(G.take(it));`,
        stdout: "0 false\n",
        fence: "tsinter: unsupported: expected Uint32Array | null at $[0], got DataView [SC1100]",
      },
      {
        id: `TC-${18 + 2 * i} a Buffer inside a ${how} reaches dynamic code as a Buffer`,
        src: `${into.buf}
console.log(it.constructor.name, it instanceof Uint8Array);
const C = it.constructor;
console.log(new C(2).length);`,
        stdout: "Buffer true\n",
        fence: "tsinter: unsupported: constructing a Buffer through a constructor read from a dynamic value (Node's deprecated new Buffer(...)) is not supported yet [SC1090]",
      },
    ];
  }),
  // Playweft's mesh.ts: an explicit cast of a dynamic value to a typed
  // array is the same checked exit as a typed binding (S014's item-10
  // clause), so the wrong kind meets the same fence, never a
  // reinterpretation, and an `ArrayLike<number>` parameter holding the
  // wrong kind reaches it too.
  {
    id: "TC-25 an unknown value holding a Uint32Array cast to Float32Array (Node runs on with it)",
    src: `const u: unknown = new Uint32Array([1, 2]);
const f: unknown = new Float32Array(1);
console.log((f as Float32Array).length);
console.log((u as Float32Array).length);`,
    stdout: "1\n",
    fence: "tsinter: unsupported: expected Float32Array at $, got Uint32Array [SC1100]",
  },
  {
    id: "TC-26 an ArrayLike<number> parameter holding an Int32Array cast to Float64Array",
    src: `const first = (xs: ArrayLike<number>): number => (xs as Float64Array)[0]!;
console.log(first(new Float64Array([0.5])));
console.log(first(new Int32Array([3])));`,
    stdout: "0.5\n",
    fence: "tsinter: unsupported: expected Float64Array at $, got Int32Array [SC1100]",
  },
];

/** A row that runs to completion, printing what Node prints (measured on
 * Node v24.18.1). */
interface AnswerRow {
  id: string;
  src: string;
  stdout: string;
}

const ANSWERS: AnswerRow[] = [
  {
    id: "TC-23 the integrity queries in a module that never freezes: every typed array, Buffer and DataView is extensible",
    src: `const G = globalThis as any;
G.q = (x: any) => [Object.isFrozen(x), Object.isSealed(x), Object.isExtensible(x)].join(" ");
console.log(G.q(new Uint8Array(2)), "|", G.q(new Uint8Array(0)), "|", G.q(new Float32Array(0)), "|", G.q(Buffer.alloc(0)), "|", G.q(new DataView(new ArrayBuffer(4))));`,
    stdout: `${Array(5).fill("false false true").join(" | ")}\n`,
  },
  {
    id: "TC-24 a DataView has no elements, so freeze and seal work; a Buffer's seal throws only while it has elements",
    src: `const q = (x: any): string => [Object.isFrozen(x), Object.isSealed(x), Object.isExtensible(x)].join(" ");
const dv: any = new DataView(new ArrayBuffer(8));
console.log(Object.freeze(dv) === dv, q(dv));
const dv2: any = new DataView(new ArrayBuffer(8));
Object.seal(dv2);
console.log(q(dv2));
const b0: any = Buffer.alloc(0);
Object.preventExtensions(b0);
console.log(q(b0));
const b1: any = Buffer.alloc(1);
try {
  Object.seal(b1);
} catch (e) {
  console.log((e as Error).message);
}
console.log(q(b1));`,
    stdout: "true true true false\ntrue true false\ntrue true false\nCannot seal array buffer views with elements\nfalse true false\n",
  },
];

async function runAnswer(row: AnswerRow, lane: Lane): Promise<string> {
  const file = write(row.id, row.src, lane);
  const dir = join(file, "..");
  const res = await compile(file, { outPath: join(dir, lane === "wasm" ? "p.wasm" : "program"), outDir: dir, backend: lane });
  if (!res.ok) throw new Error(`${row.id} refused on ${lane}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  if (lane === "wasm") {
    const r = await runWasm(res.binaryPath);
    expect(r.exitCode, `${row.id}: ${String(r.stderr)}`).toBe(0);
    return String(r.stdout);
  }
  const p = run(res.binaryPath, [], { encoding: "utf8" });
  p.child.stdin?.end();
  return (await p).stdout;
}

function write(id: string, src: string, lane: Lane, js = false): string {
  const dir = join(scratch, `${id.split(" ")[0]}-${lane}`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, js ? "main.js" : "main.ts");
  writeFileSync(file, src + "\n");
  return file;
}

async function runFenced(row: Row, lane: Lane): Promise<{ stdout: string; fence: string }> {
  const file = write(row.id, row.src, lane, row.js === true);
  const dir = join(file, "..");
  const res = await compile(file, { outPath: join(dir, lane === "wasm" ? "p.wasm" : "program"), outDir: dir, backend: lane });
  if (!res.ok) throw new Error(`${row.id} refused on ${lane}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  if (lane === "wasm") {
    // A fence traps the module: the host surfaces it as a rejection.
    await expect(runWasm(res.binaryPath)).rejects.toThrow();
    const r = await runWasmToTrap(res.binaryPath);
    return { stdout: String(r.stdout), fence: String(r.stderr).split("\n")[0]! };
  }
  try {
    const p = run(res.binaryPath, [], { encoding: "utf8" });
    p.child.stdin?.end();
    await p;
    throw new Error(`${row.id} exited 0 on wasm-native`);
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; code?: number };
    expect(err.code, row.id).toBe(1);
    return { stdout: err.stdout ?? "", fence: (err.stderr ?? "").split("\n")[0]! };
  }
}

for (const lane of ["wasm", "wasm-native"] as const) {
  describe(`typed arrays crossing the dynamic boundary: out-of-tier fences (${lane})`, () => {
    test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
      const got = await runFenced(row, lane);
      expect(got.stdout, row.id).toBe(row.stdout);
      expect(got.fence, row.id).toBe(row.fence);
    }, 600_000);
  });
}

for (const lane of ["wasm", "wasm-native"] as const) {
  describe(`typed arrays held in dynamic values: integrity levels (${lane})`, () => {
    test.for(ANSWERS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
      expect(await runAnswer(row, lane), row.id).toBe(row.stdout);
    }, 600_000);
  });
}

describe("typed arrays crossing the dynamic boundary: build-time refusals", () => {
  test("TC-15 new Float32Array over an ArrayBuffer never reaches a constructor value: the buffer cannot cross", async () => {
    const file = write("TC-15", `const make = (Kind: any, src: any): any => new Kind(src);
console.log(make(Float32Array, new ArrayBuffer(8)).length);`, "wasm");
    const res = await compile(file, { outPath: join(file, "..", "p.wasm"), outDir: join(file, ".."), backend: "wasm" });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.some((d) => d.code === "SC1090" && d.message.includes("'ArrayBuffer' into dynamically-executed")), JSON.stringify(res.diagnostics.map((d) => d.message))).toBe(true);
  });

  test("TC-27 Array.from over an ArrayLike value refuses by name (Node iterates a typed array or string, indexes an array-like object)", async () => {
    const file = write("TC-27", `const take = (xs: ArrayLike<number>): number[] => Array.from(xs);
console.log(take(new Float32Array([1, 2])).length);`, "wasm");
    const res = await compile(file, { outPath: join(file, "..", "p.wasm"), outDir: join(file, ".."), backend: "wasm" });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.some((d) => d.code === "SC1090" && d.message.startsWith("Array.from over an 'ArrayLike' value")), JSON.stringify(res.diagnostics.map((d) => d.message))).toBe(true);
  });

  test("TC-07 the IR gates admit Uint32Array/Int32Array/Float32Array/Float64Array only on the one-world lanes", () => {
    const none = (): undefined => undefined;
    for (const elem of ["u32", "i32", "f32", "f64"] as const) {
      const t: IrType = bytesOf(elem);
      expect(canConvertToDyn(t, none, none), elem).toBe(false);
      expect(canDynCheckTo(t, none, none), elem).toBe(false);
      expect(canConvertToDyn(t, none, none, true), elem).toBe(true);
      expect(canDynCheckTo(t, none, none, true), elem).toBe(true);
    }
    expect(canConvertToDyn(BYTES_U8, none, none)).toBe(true);
    expect(canDynCheckTo(BYTES_U8, none, none)).toBe(true);
  });
});
