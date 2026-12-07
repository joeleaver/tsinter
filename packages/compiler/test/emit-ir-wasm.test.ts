/* `emitIr` on the wasm lane: the IR is written whenever the frontend
 * finishes, so a program the backend refuses leaves its IR too and the
 * refusal names it (driver/compile.ts). scripts/split-equiv.mjs relies on
 * this to compare the frontend's output for every corpus program, the
 * refused ones included.
 *
 * driver/compile.ts writes that IR BEFORE emitWasmModule runs (it used to
 * write it after a successful emit). The last tests pin that the move
 * changed no IR file: emitting, whether it succeeds or refuses part way,
 * leaves the module's serialization exactly as it was. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { emitWasmModule, WasmUnsupportedError } from "../src/backend/wasm/emitter.js";
import { frontendOrGate } from "../src/driver/frontend.js";
import { deserializeModule, serializeModule } from "../src/ir/serialize.js";

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "tsinter-emit-ir-wasm-"));
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function build(name: string, src: string, emitIr: boolean) {
  const dir = join(scratch, `${name}-${emitIr ? "ir" : "noir"}`);
  const entry = join(dir, "main.ts");
  await (await import("node:fs/promises")).mkdir(dir, { recursive: true });
  await writeFile(entry, src);
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr });
  return { dir, res };
}

// A policy refusal (regex modifiers), the durable one wasm-emitter.test.ts
// also uses: it outlives implementation-gap refusals.
const REFUSED = 'const re = /(?i:a)/; console.log(re.test("A"));\n';

test("a backend refusal under emitIr names the IR it wrote, and the IR is the program's", async () => {
  const { dir, res } = await build("refused", REFUSED, true);
  expect(res.ok).toBe(false);
  if (res.ok) return;
  expect(res.diagnostics.map((d) => d.code)).toEqual(["SC3001"]);
  expect(res.wasmSurvey).toContain("expr:regexLit:modifiers");
  expect(res.irPath).toBe(join(dir, "main.ir.json"));
  const ir = deserializeModule(await readFile(res.irPath!, "utf8"));
  expect(ir.sourceFile.endsWith("main.ts")).toBe(true);
  expect(ir.functions.length).toBeGreaterThan(0);
  expect(existsSync(join(dir, "p.wasm"))).toBe(false);
});

test("without emitIr a backend refusal writes no IR", async () => {
  const { dir, res } = await build("refused", REFUSED, false);
  expect(res.ok).toBe(false);
  if (res.ok) return;
  expect(res.irPath).toBeUndefined();
  expect(existsSync(join(dir, "main.ir.json"))).toBe(false);
});

test("a successful build under emitIr still names its IR beside the module", async () => {
  const { dir, res } = await build("ok", 'console.log("hi");\n', true);
  if (!res.ok) throw new Error(`refused: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join("; ")}`);
  expect(res.irPath).toBe(join(dir, "main.ir.json"));
  expect(existsSync(res.binaryPath)).toBe(true);
  deserializeModule(await readFile(res.irPath!, "utf8"));
});

/* A program that reaches far into the emitter: classes and inheritance,
 * closures, generics, a Map, async/await, destructuring, template
 * literals, exceptions, and a regex. */
const RICH = `class Shape {
  constructor(readonly name: string) {}
  area(): number { return 0; }
  describe(): string { return \`\${this.name}: \${this.area().toFixed(2)}\`; }
}
class Circle extends Shape {
  constructor(private r: number) { super("circle"); }
  override area(): number { return Math.PI * this.r * this.r; }
}
function pairUp<T>(xs: T[]): [T, T][] {
  const out: [T, T][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i]!, xs[i + 1]!]);
  return out;
}
const counts = new Map<string, number>();
for (const w of "a b a c b a".split(" ")) counts.set(w, (counts.get(w) ?? 0) + 1);
function adder(n: number): (x: number) => number { return (x) => x + n; }
async function later(v: number): Promise<number> { await null; return v * 2; }
async function main(): Promise<void> {
  const shapes: Shape[] = [new Circle(1), new Shape("blob")];
  for (const s of shapes) console.log(s.describe());
  for (const [a, b] of pairUp([1, 2, 3, 4])) console.log(a, b);
  console.log([...counts.entries()].map(([k, v]) => k + "=" + v).join(","));
  const add2 = adder(2);
  console.log(adder(1)(10), add2(10), [1, 2].map((x) => add2(x)).join(" "));
  console.log(await later(21));
  try { throw new RangeError("out"); } catch (e) { console.log(e instanceof RangeError, (e as Error).message); }
  console.log(/b+/.test("abbbc"), "x-y-z".replace(/-/g, "+"));
}
void main();
`;

/** Lowers `src` as compile() does for the wasm lane, emits the module and
 * returns its serialization before and after the emit, with what the emit
 * did. compile()'s own IR file for the same program must equal the
 * "before" serialization: that ties this lowering to compile()'s options,
 * so the test cannot drift into checking some other module. */
async function emitAround(name: string, src: string) {
  const { dir, res } = await build(`around-${name}`, src, true);
  const entry = join(dir, "main.ts");
  const fe = frontendOrGate(entry, undefined, true);
  if (!("preflight" in fe)) throw new Error(`frontend gate: ${fe.message}`);
  try {
    expect(fe.preflight).toEqual([]);
    const lowered = fe.lower({ dynamic: false, targetPlatform: "host", hostFetch: true, undefSlots: true, sharedDynamic: true });
    if (lowered.module === null) throw new Error(`lowering failed: ${lowered.diagnostics.map((d) => d.message).join("; ")}`);
    const before = serializeModule(lowered.module);
    expect(res.irPath).toBeDefined();
    expect(await readFile(res.irPath!, "utf8")).toBe(before);
    let emitted: "emitted" | "refused";
    try {
      emitWasmModule(lowered.module, fe.sourceTexts());
      emitted = "emitted";
    } catch (err) {
      if (!(err instanceof WasmUnsupportedError)) throw err;
      emitted = "refused";
    }
    return { before, after: serializeModule(lowered.module), emitted };
  } finally {
    fe.dispose();
  }
}

test("emitWasmModule leaves the module's IR unchanged on a successful emit (compile writes the IR before emitting)", async () => {
  for (const [name, src] of [["hello", 'console.log("hi");\n'], ["rich", RICH]] as const) {
    const { before, after, emitted } = await emitAround(name, src);
    expect(emitted, name).toBe("emitted");
    expect(after, name).toBe(before);
  }
});

test("emitWasmModule leaves the module's IR unchanged when it refuses part way", async () => {
  const { before, after, emitted } = await emitAround("refused", REFUSED);
  expect(emitted).toBe("refused");
  expect(after).toBe(before);
});
