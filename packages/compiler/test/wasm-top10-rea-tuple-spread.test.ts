/* rea (tests/real-apps-top10) step 6: spreading a fixed tuple into an array
 * literal (`["-id", id, "-notype", ...X11_WINDOW_PROPERTY_NAMES]` over an
 * `as const` tuple). Tuples are records with positional fields on the
 * WasmGC lanes, so the spread refused ("only a same-element-type array
 * spreads", 36 sites in rea's past-gate census). A tuple whose elements
 * share one type now spreads as a fresh array of its field reads, in index
 * order, with the source read once; that array then spreads or lifts like
 * any `T[]` source.
 *
 * The GH1319 rows spread a tuple into a call's fixed parameters
 * (`clamp(...push(3, 0))`): each item is an argument of its own.
 *
 * Every row equals Node (spawned at test time), on the wasm lane and on the
 * wasm-native lane. No third-party code. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-rea-tuplespread-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface Row {
  id: string;
  src: string;
  /** The program's other files, by name. */
  files?: Record<string, string>;
}

const ROWS: Row[] = [
  {
    id: "REA-TSPREAD-01 an as-const string tuple spread into a string[] argument list",
    src:
      'const NAMES = ["_NET_WM_NAME", "WM_CLASS", "_NET_WM_PID"] as const;\n' +
      'const id = "0x1";\n' +
      'const args: string[] = ["-id", id, "-notype", ...NAMES];\n' +
      "console.log(args, args.length, args.join(\" \"));",
  },
  {
    id: "REA-TSPREAD-02 annotated tuples, two spreads, an empty-tail literal",
    src:
      'const PAIR: [string, string] = ["a", "b"];\n' +
      "const NUMS: readonly [number, number, number] = [3, 1, 2];\n" +
      'const more = ["x", ...PAIR, "y", ...PAIR];\n' +
      "const ns = [...NUMS, 4].sort((a, b) => a - b);\n" +
      "console.log(more, ns, [...PAIR].length, JSON.stringify([...NUMS]));",
  },
  {
    id: "REA-TSPREAD-03 the source is evaluated once, and the copy is fresh",
    src:
      "let calls = 0;\n" +
      'const make = (): [string, string] => { calls++; return ["p", "q"]; };\n' +
      'const xs = [...make(), "r"];\n' +
      'const t: [number, number] = [1, 2];\n' +
      "const copy = [...t];\n" +
      "copy[0] = 9;\n" +
      "console.log(xs, calls, t, copy);",
  },
  {
    id: "REA-TSPREAD-04 a string tuple spread into a wider (string | number)[] literal",
    src:
      'const PAIR: [string, string] = ["a", "b"];\n' +
      "const mixed: (string | number)[] = [1, ...PAIR, 2];\n" +
      'console.log(mixed, mixed.map((v) => typeof v).join(","));',
  },
  {
    id: "REA-TSPREAD-05 optional tuple elements (absent and present) spread their real length",
    src:
      'const absent: [string, string?] = ["a"];\n' +
      'const present: [string, string?] = ["a", "b"];\n' +
      'console.log([...absent, "z"], [...present, "z"], [...absent].length);',
  },
  {
    id: "REA-TSPREAD-06 a rest tuple spreads every element",
    src:
      'const rest: [string, ...string[]] = ["a", "b", "c"];\n' +
      'const one: [string, ...string[]] = ["solo"];\n' +
      'console.log([...rest, "z"], [...one], [...rest].length);',
  },
  {
    id: "REA-TSPREAD-07 a mutable tuple written just before the spread, beside a readonly one",
    src:
      'const t: [string, string] = ["a", "b"];\n' +
      'const r: readonly [string, string] = ["c", "d"];\n' +
      't[1] = "B";\n' +
      "const out = [...t, ...r];\n" +
      't[0] = "A";\n' +
      "console.log(out, t, [...t]);",
  },
  {
    id: "GH1319-01 a tuple spread into fixed, default and rest parameters, a constructor, super and a method",
    src:
      'const push = (a: number, b: number): [number, number] => { console.log("push", a, b); return [a, b]; };\n' +
      'const say = (n: number): number => { console.log("say", n); return n; };\n' +
      'const f = (a: number, b: number, c = 9, ...r: number[]): string => [a, b, c, ...r].join();\n' +
      'const t: [number, number] = [1, 2];\n' +
      'const change = (): number => { t[0] = 50; return 3; };\n' +
      'console.log(f(...push(3, 0)), f(say(1), ...push(2, 3), say(4)), f(...push(1, 2), ...push(3, 4), say(5)));\n' +
      'console.log(f(...t, change()), t[0]);\n' +
      'const u: [number, string, number | undefined] = [7, "s", undefined];\n' +
      'const g = (a: number, b?: string, c: number = 4): string => `${a} ${b} ${c}`;\n' +
      'console.log(g(...u), g(...([8] as const)));\n' +
      'class P { constructor(readonly x: number, readonly y: number) {} add(a: number, b: number): number { return this.x + this.y + a + b; } }\n' +
      'class Q extends P { constructor(t: [number, number]) { super(...t); } }\n' +
      'console.log(new P(...push(1, 2)).add(...t), new Q([5, 6]).y);',
  },
  {
    id: "GH1319-02 a missing tuple, and a missing function called with a tuple",
    src:
      'const said = (g: () => unknown): void => { try { console.log(g()); } catch (e) { console.log(String(e)); } };\n' +
      'const two = (a: number, b: number): string => `${a} ${b}`;\n' +
      'const three = (a: number, b: number, c: number): string => `${a} ${b} ${c}`;\n' +
      'const none: [number, number][] = [];\n' +
      'const t = none[0]!;\n' +
      'said(() => two(...t));\n' +
      'said(() => three(...t, 1));\n' +
      'const fs: ((a: number, b: number) => string)[] = [];\n' +
      'const pair = (): [number, number] => { console.log("pair"); return [1, 2]; };\n' +
      'const fn = fs[0]!;\n' +
      'said(() => fn(...pair()));',
  },
  {
    id: "GH1319-03 a refused spread in a JavaScript file stops where it runs, whenever the class that refuses it is met",
    files: {
      "k.ts": "export class K { v = 1; }\nexport const tup = (): [K, number] => [new K(), 8];",
      "m.js":
        'import { tup } from "./k.ts";\n' +
        "export function ok() { return 1; }\n" +
        "export class U { /** @param {any} a @param {number} n */ f(a, n) { return a.v + n; } }\n" +
        "export function bad() { const u = new U(); return u.f(...tup()); }",
    },
    src:
      'import { ok, bad } from "./m.js";\n' +
      'import { K } from "./k.ts";\n' +
      "class G<T> extends K { constructor(public cb: T) { super(); } }\n" +
      "const three = (): number => 3;\n" +
      "console.log(ok(), new G(three).cb());\n" +
      "if (process.argv.length > 99) console.log(bad());",
  },
];

/** Refused by name: the function in a subclass's field would lose its name.
 * The subclass is a class expression below the call. */
const REFUSED: Row = {
  id: "GH1319-04 an instance whose subclass holds a function, into an 'any' parameter",
  src:
    "class K { v = 1; }\n" +
    "const name = (a: any, n: number): string => String(a.cb?.name) + n;\n" +
    "const go = (k: K): string => { const t: [K, number] = [k, 8]; return name(...t); };\n" +
    "const M = class extends K { cb = (): number => 3; };\n" +
    "console.log(go(new M()));",
};

function write(row: Row, backend: string): string {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
  for (const [name, text] of Object.entries(row.files ?? {})) writeFileSync(join(dir, name), text + "\n");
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

async function check(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const entry = write(row, backend);
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  const node = nodeRun(entry);
  expect(node.exitCode).toBe(0);
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const got: Out = backend === "wasm"
    ? await runWasm(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }))
    : await nativeRun(res.binaryPath!);
  expect(got, row.id).toEqual(node);
}

describe("tuple spreads into array literals and calls (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
  test(REFUSED.id, async () => {
    const res = await compile(write(REFUSED, "refused"), { outPath: join(scratch, "refused.wasm"), outDir: scratch, backend: "wasm" });
    expect(res.ok ? [] : res.diagnostics.map((d) => d.message)).toEqual([expect.stringContaining("spreading a function in a tuple into an 'any' parameter")]);
  });
});

describe("tuple spreads into array literals and calls (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  });
});
