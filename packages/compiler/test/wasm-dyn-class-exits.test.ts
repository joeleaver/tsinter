/* Dynamic values meeting program classes, and unions converting to text
 * arm by arm (Playweft's game-scripting stdlib, the boundSet paths):
 *   - `String(h)` on a union with an object arm converts arm by arm, the
 *     arms the checker narrowed away skipped (exprs/union-to-string.ts);
 *   - `#x in v` on a dynamic value is the declaring class's run-time
 *     instance test, and a read tsc narrowed to a class (`#x in v`,
 *     `v instanceof C`) unwraps the instance its view holds
 *     (exprs/private-in.ts, exprs/narrowing.ts dynClassNarrow) — only
 *     where that test proved the narrowing (dyn-class-guard.ts): a type
 *     predicate or an assertion function leaves the read dynamic;
 *   - an explicit cast `v as C` and the store of a class instance under an
 *     `unknown`-valued index signature take S115's class amendment's
 *     exit and entrance (dyn-class-exit.ts) — a failing cast stops at the
 *     cast, by name.
 *
 * An exact row equals Node (spawned at test time). A `fence` row compiles,
 * prints Node's stdout up to the stop, and ends at the named stop. Rows
 * run on the wasm lane; the wasm-native describe repeats them. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-dcx-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
  fence?: { text: RegExp; stdout: string };
}

const ROWS: Row[] = [
  {
    id: "DCX-STR-01 String(h) in the falsy arm of a record-or-unit union (Playweft handles.ts)",
    src: `interface H { readonly w: number; readonly n: string }
const sp = (h: H | null | undefined): string => {
  if (!h) return String(h);
  if (h.w === 1) return "one";
  return String(h);
};
const a: H = { w: 1, n: "x" };
const b: H = { w: 2, n: "y" };
console.log(sp(null), sp(undefined), sp(a), sp(b));`,
  },
  {
    id: "DCX-STR-02 live record, array and Error arms convert as Node does (String, template, +)",
    src: `interface R { k: number }
const f = (u: R | number[] | null): string => String(u) + "|" + \`\${u}\` + "|" + ("" + u);
console.log(f({ k: 1 }));
console.log(f([1, 2, 3]));
console.log(f(null));
const g = (e: Error | string | undefined): string => \`<\${e}>\`;
console.log(g(new TypeError("bad")), g("plain"), g(undefined));
let calls = 0;
const mk = (): R | undefined => { calls++; return calls > 1 ? { k: calls } : undefined; };
console.log(String(mk()), String(mk()), calls);`,
  },
  {
    id: "DCX-STR-03 a value replaced after the narrowing holds an arm narrowed away: it stops by name (S122)",
    src: `interface H { w: number }
let h: H | null | undefined = undefined;
const put = (): void => { h = { w: 1 }; };
const f = (): string => { if (!h) { put(); return String(h); } return "set"; };
console.log("before");
console.log(f());`,
    fence: { text: /a value narrowed to one member of a union holds another member/, stdout: "before\n" },
  },
  {
    id: "DCX-PIN-01 #x in a dynamic value narrowed to object, then a private call (Playweft object.ts)",
    src: `class G {
  #idx = 3;
  #live(v: string): boolean { return v.length > this.#idx; }
  static liveness(o: unknown, v: string): boolean | undefined {
    return o !== null && typeof o === "object" && #idx in o ? o.#live(v) : undefined;
  }
}
console.log(G.liveness(new G(), "abcd"), G.liveness({}, "x"), G.liveness(null, "x"), G.liveness(5, "x"));`,
  },
  {
    id: "DCX-PIN-02 a subclass instance holds the brand; another class's same-named private does not",
    src: `class G {
  #idx = 3;
  name(): string { return "G"; }
  static branded(o: unknown): string {
    return typeof o === "object" && o !== null && #idx in o ? "yes " + o.name() + " " + o.#idx : "no";
  }
}
class H extends G { override name(): string { return "H"; } }
class K { #idx = 9; name(): string { return "K"; } }
console.log(G.branded(new G()), G.branded(new H()), G.branded(new K()));
console.log(G.branded({ idx: 3 }), G.branded([1]), G.branded("s"), G.branded(null));`,
  },
  {
    id: "DCX-PIN-03 #x in an Error subclass's own brand on a dynamic value",
    src: `class AppError extends Error {
  #code = 7;
  static codeOf(o: unknown): number {
    return typeof o === "object" && o !== null && #code in o ? 1 : 0;
  }
}
console.log(AppError.codeOf(new AppError("m")), AppError.codeOf(new Error("x")), AppError.codeOf({}));`,
  },
  {
    id: "DCX-PIN-04 #x in an 'any' primitive throws Node's TypeError",
    src: `class G {
  #idx = 3;
  static has(o: any): boolean { return #idx in o; }
}
const probe = (v: any): void => {
  try { console.log(G.has(v)); } catch (e) { console.log((e as Error).name, (e as Error).message); }
};
probe(new G()); probe({}); probe(5); probe(null); probe(undefined); probe("s"); probe(true);`,
  },
  {
    id: "DCX-IOF-01 instanceof narrows an unknown value to the class (method, field, write-through)",
    src: `class G {
  constructor(public n: number) {}
  twice(): number { return this.n * 2; }
}
class H extends G {}
const keep = new G(4);
const f = (o: unknown): number => (o instanceof G ? o.twice() + o.n : -1);
console.log(f(keep), f(new H(5)), f({ n: 1 }), f(null), f("x"));
const bump = (o: unknown): void => { if (o instanceof G) o.n += 10; };
bump(keep);
console.log(keep.n);`,
  },
  {
    id: "DCX-IOF-02 an early exit on a failed instanceof proves the rest of the block (private call after it)",
    src: `class G {
  #k = 2;
  #scale(v: number): number { return v * this.#k; }
  static run(o: unknown, v: number): number {
    if (!(o instanceof G)) return -1;
    return o.#scale(v);
  }
}
class H extends G {}
console.log(G.run(new G(), 5), G.run(new H(), 6), G.run({ k: 2 }, 7), G.run(undefined, 8));`,
  },
  {
    id: "DCX-PRED-01 a user type predicate narrows to a class but tests nothing: the read stays dynamic",
    src: `class G { n = 1; }
function isG(v: unknown): v is G { return typeof v === "object" && v !== null && "n" in v; }
const show = (x: unknown): string => (isG(x) ? String(x.n) : "no");
console.log(show(JSON.parse('{"n":7}')), show(new G()), show(5));
const y: unknown = { n: 3 };
if (isG(y)) console.log(y.n + 1);`,
  },
  {
    id: "DCX-PRED-02 an assertion function narrows to a class but tests nothing: the read stays dynamic",
    src: `class G { n = 1; }
function assertG(v: unknown): asserts v is G {
  if (typeof v !== "object" || v === null) throw new Error("not an object");
}
const read = (x: unknown): number => { assertG(x); return x.n; };
console.log(read(JSON.parse('{"n":8}')), read(new G()));
try { read(4); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    id: "DCX-CAST-01 (bag.k as G).index after storing a G under an unknown-valued index signature (Playweft physics.ts)",
    src: `class G { index = 7; }
const bag: { readonly [k: string]: unknown } = { exclude: new G() };
const pick = (o: { readonly [k: string]: unknown }): number => (o.exclude as G).index;
console.log(pick(bag));`,
  },
  {
    id: "DCX-CAST-02 identity and writes survive the bag; a subclass casts to its base; a G | undefined cast",
    src: `class G { index = 7; label(): string { return "g" + this.index; } }
class Sub extends G { override label(): string { return "sub" + this.index; } }
const g = new G();
const bag: { [k: string]: unknown } = {};
bag.a = g;
bag["b"] = new Sub();
const back = bag.a as G;
console.log(back === g, back.label());
back.index = 9;
console.log(g.index, (bag.b as G).label(), (bag.b as G) instanceof Sub);
const maybe = (k: string): G | undefined => bag[k] as G | undefined;
console.log(maybe("a")?.index, maybe("zz") === undefined);`,
  },
  {
    id: "DCX-CAST-03 a cast of a plain object to a class stops at the cast, by name (SEMANTICS.md S115)",
    src: `class G { index = 7; }
const bag: { [k: string]: unknown } = { exclude: { index: 1 } };
console.log("before");
const x = bag.exclude as G;
console.log("after", x.index);`,
    fence: { text: /Cannot store object into a 'G' slot \(it holds only 'G' instances\)/, stdout: "before\n" },
  },
  {
    id: "DCX-ALL-01 the three mechanisms together: store, brand test, narrowed private call, cast, union text",
    src: `let nextId = 0;
class Obj {
  #id: number;
  constructor(public name: string) { this.#id = nextId++; }
  #tag(): string { return this.name + "#" + this.#id; }
  static describe(o: unknown): string | undefined {
    return typeof o === "object" && o !== null && #id in o ? o.#tag() : undefined;
  }
}
const opts: { readonly [k: string]: unknown } = { exclude: new Obj("a"), other: { name: "fake" } };
const out: string[] = [];
for (const k of ["exclude", "other", "missing"]) {
  const d = Obj.describe(opts[k]);
  out.push(String(d));
  if (d !== undefined) out.push((opts[k] as Obj).name);
}
console.log(out.join(","));`,
  },
];

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function write(row: Row, backend: string): string {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
  return entry;
}

function nodeRun(file: string): Out {
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function nativeRun(path: string): Promise<Out> {
  try {
    const p = run(path, [], { encoding: "utf8" });
    p.child.stdin?.end();
    const r = await p;
    return { stdout: r.stdout, stderr: r.stderr, exitCode: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: err.stderr, exitCode: err.code };
  }
}

async function check(row: Row, backend: "wasm" | "wasm-native", narrowingAssert = false): Promise<void> {
  const entry = write(row, backend + (narrowingAssert ? "-na" : ""));
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend, ...(narrowingAssert ? { narrowingAssert: true } : {}) });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = nodeRun(entry);
  if (row.fence !== undefined) {
    const got: Out = backend === "wasm"
      ? await runWasmToTrap(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 }))
      : await nativeRun(res.binaryPath!);
    expect(got.exitCode).toBe(1);
    expect(got.stdout).toBe(row.fence.stdout);
    expect(node.stdout.startsWith(got.stdout)).toBe(true);
    expect(got.stderr.split("\n")[0]).toMatch(/^tsinter: unsupported: /);
    expect(got.stderr.split("\n")[0]).toMatch(row.fence.text);
    return;
  }
  expect(node.exitCode).toBe(0);
  const got: Out = backend === "wasm"
    ? await runWasm(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }))
    : await nativeRun(res.binaryPath!);
  expect(got).toEqual(node);
}

/** Arms with no honest text keep the union's fence: a tuple arm, a record
 * whose own `toString` or `valueOf` field Node would call. */
const FENCED_UNIONS: { id: string; src: string }[] = [
  { id: "a tuple arm", src: `const t = (u: [number, number] | null): string => String(u);\nconsole.log(t([1, 2]));` },
  { id: "a record arm with its own valueOf", src: `interface V { valueOf: () => number }\nconst t = (u: V | null): string => "" + u;\nconsole.log(t({ valueOf: () => 4 }));` },
  { id: "a record arm with its own toString", src: `interface S { toString: () => string }\nconst t = (u: S | undefined): string => \`\${u}\`;\nconsole.log(t({ toString: () => "s" }));` },
];

describe("dynamic class exits and union text (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  }, 120_000);

  // Narrowing assert mode checks the arms the checker narrowed away (a
  // stop, SC9003) instead of trusting them: the rows still match Node.
  test.for(ROWS.filter((r) => (r.id.startsWith("DCX-STR") && r.fence === undefined) || r.id.startsWith("DCX-PIN-01") || r.id.startsWith("DCX-IOF")).map((r) => [r.id, r] as const))("narrowing assert: %s", async ([, row]) => {
    await check(row, "wasm", true);
  }, 120_000);

  test.for(FENCED_UNIONS.map((r) => [r.id, r] as const))("union ToString keeps its fence for %s", async ([, row]) => {
    const entry = write({ id: `DCX-FENCE-${row.id.replace(/\W+/g, "-")}`, src: row.src }, "wasm");
    const res = await compile(entry, { outPath: join(entry, "..", "p.wasm"), outDir: join(entry, ".."), backend: "wasm" });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n")).toMatch(/SC1090 string conversions of unions with object arms/);
  }, 120_000);
});

describe("dynamic class exits and union text (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
