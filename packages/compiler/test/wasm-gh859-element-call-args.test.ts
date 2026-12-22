/* GH #859: a method call named `split`, `toUpperCase` or `toLowerCase` on a
 * dynamic receiver (`o["split"](x)`; also `pw.split(x)` on an ambient
 * global, and `o.split(x)` under --dynamic) hands its arguments to the object's own or inherited member.
 * They were dropped, so the member saw `undefined`. A string receiver still
 * takes the built-in method, and a receiver with no such member still throws
 * Node's catchable TypeError.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh859-args-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  entry: "main.js" | "main.ts";
  src: string;
  /** A TypeScript module the entry imports as ./lib.ts. */
  lib?: string;
  /** Build with --dynamic. */
  dynamic?: true;
}

/** The catch-and-print helper, and an argument that records its run. */
const JS = `const t = (f) => { try { console.log(f()); } catch (e) { console.log((e instanceof TypeError ? "TypeError" : "other") + ": " + e.message); } };
const log = [];
const a = (x) => { log.push(x); return x; };
`;
const TS = `const t = (f: () => any): void => { try { console.log(f()); } catch (e: any) { console.log((e instanceof TypeError ? "TypeError" : "other") + ": " + e.message); } };
const log: any[] = [];
const a = (x: any): any => { log.push(x); return x; };
`;

const ROWS: Row[] = [
  // A JavaScript source meets this call under --dynamic, on an `any` value of
  // a TypeScript module; its default build dispatches on another path.
  {
    id: "GH859-ARGS-JS-01 an own and an inherited member get every argument and their receiver",
    entry: "main.js",
    dynamic: true,
    lib: `export const base: any = { tag: "base" };
export const o: any = Object.create(base);
export const v: any = { split: (...xs: any[]) => [xs.length, ...xs] };`,
    src: `import { base, o, v } from "./lib.ts";
${JS}base.split = function (x, y) { return [this.tag, x, y]; };
base.toUpperCase = function (x) { return [this.tag, x]; };
o.tag = "own";
o.toLowerCase = function (x) { return [this.tag, x]; };
t(() => o["split"](a(1), a(2)));
t(() => o["toUpperCase"](a(3)));
t(() => o["toLowerCase"](a(4)));
t(() => v["split"]());
t(() => v["split"](1, 2, 3, 4, 5, 6));
t(() => v["split"](v["split"]("x"), o["toUpperCase"](7)));
console.log(log.join());`,
  },
  {
    id: "GH859-ARGS-JS-02 the member is read before the arguments; none is a TypeError; a string is a string",
    entry: "main.js",
    dynamic: true,
    lib: `export const m: any = { split: (x: any) => "old" + x, toLowerCase: 5 };
export const swap = (x: any): any => { m.split = (y: any) => "new" + y; m.toUpperCase = () => "late"; return x; };
export const s: any = JSON.parse('"a,B"');`,
    src: `import { m, s, swap } from "./lib.ts";
${JS}t(() => m["toUpperCase"](a(swap("0"))));
t(() => m["split"]("1"));
t(() => m["toLowerCase"](a("ran")));
t(() => [s["split"](a(","))[1], s["toUpperCase"](a("u")), s["toLowerCase"]()]);
console.log(log.join());`,
  },
  {
    id: "GH859-ARGS-TS-01 an own, a class's and an inherited class's member",
    entry: "main.ts",
    src: `${TS}const v: any = { split: (...xs: any[]) => [xs.length, ...xs], toUpperCase: (x: any) => [x], toLowerCase: (x: any, y: any) => [x, y] };
t(() => v["split"](","));
t(() => v["split"]());
t(() => v["split"](1, 2, 3, 4, 5, 6));
t(() => [v["toUpperCase"](a("u")), v["toLowerCase"](a("l"), a("m"))]);
class B { k = 9; split(x: any): any { return ["B", x, this.k]; } toUpperCase(x: any): any { return ["B", x, this.k]; } }
class C extends B { toLowerCase(x: any): any { return ["C", x, this.k]; } }
const c: any = new C();
t(() => [c["split"]("q"), c["toUpperCase"]("r"), c["toLowerCase"]("s")]);
const f: any = () => 1;
f.split = (x: any) => ["f", x];
t(() => f["split"](7));
console.log(log.join());`,
  },
  {
    id: "GH859-ARGS-TS-02 the member is read once, before the arguments",
    entry: "main.ts",
    src: `${TS}const m: any = { split: (x: any) => "old" + x, toUpperCase: (x: any) => "old" + x };
t(() => m["split"]((m.split = (x: any) => "new" + x, "1")));
t(() => m["split"]("2"));
t(() => m["toUpperCase"]((m.toUpperCase = (x: any) => "new" + x, "3")));
const g: any = { get split() { log.push("get"); return (x: any) => ["g", x]; } };
t(() => g["split"](a("arg")));
const late: any = {};
t(() => late["split"]((late.split = () => "late", a("late"))));
console.log(log.join());`,
  },
  {
    id: "GH859-ARGS-TS-03 no such member: Node's TypeError, after the arguments (before them on null)",
    entry: "main.ts",
    src: `${TS}for (const w of [5, true, {}, [1], () => 1, null, undefined, { split: 3, toUpperCase: 4, toLowerCase: null }] as any[]) {
  t(() => w["split"](a("s")));
  t(() => w["toUpperCase"](a("u")));
  t(() => w["toLowerCase"](a("l")));
  console.log(log.join());
}`,
  },
  {
    id: "GH859-ARGS-TS-04 a string keeps the built-in method, and every argument runs",
    entry: "main.ts",
    src: `${TS}const s: any = JSON.parse('"a1b,C,d"');
t(() => s["split"](","));
t(() => s["split"](""));
t(() => s["split"](1));
t(() => s["split"](undefined));
t(() => s["split"]());
t(() => s["split"](",", undefined));
t(() => s["split"](/,/));
t(() => s["split"](/(,)/, 2));
t(() => s["split"](a(","), a(undefined), a("extra")));
t(() => [s["toUpperCase"](), s["toLowerCase"](), s["toUpperCase"](a("arg"))]);
console.log(log.length);`,
  },
  {
    id: "GH881-TS-01 an undefined separator, literal or run-time, leaves the string whole; null is text",
    entry: "main.ts",
    src: `${TS}const s: any = JSON.parse('"xundefinedynullz"');
const none: any = JSON.parse("{}").nope;
const nil: any = JSON.parse("null");
const empty: any = JSON.parse('""');
t(() => s["split"](undefined));
t(() => s["split"](none));
t(() => empty["split"](undefined));
t(() => empty["split"](none));
t(() => s["split"](null));
t(() => s["split"](nil));
t(() => s["split"]("undefined"));
t(() => s["split"](a(none)));
console.log(log.length);`,
  },
  {
    id: "GH881-TS-02 an undefined separator with a limit: ToUint32 of it, then nothing or the whole",
    entry: "main.ts",
    src: `${TS}const s: any = JSON.parse('"xundefinedy"');
const none: any = JSON.parse("{}").nope;
for (const lim of [0, 1, 2, undefined, none, null, -1, 0.5, 4294967296, 4294967297, NaN, Infinity, "0", "3", "q", true, false, [], {}] as any[]) {
  t(() => [s["split"](undefined, lim), s["split"](none, lim)]);
}
t(() => s["split"](undefined, 0));
t(() => s["split"](a(none), a({ valueOf: () => a(0) }), a("extra")));
t(() => s["split"](none, { valueOf: (): number => { throw new TypeError("limit"); } }));
console.log(log.length);`,
  },
  {
    id: "GH881-TS-03 an undefined separator in a module that also splits by RegExp",
    entry: "main.ts",
    src: `${TS}const s: any = JSON.parse('"xundefinedy"');
const none: any = JSON.parse("{}").nope;
const re: any = /n/;
t(() => [s["split"](re), s["split"](re, 1)]);
t(() => [s["split"](none), s["split"](undefined), s["split"](none, 0), s["split"](undefined, 1)]);`,
  },
  {
    id: "GH859-ARGS-TS-05 the dotted calls on an ambient global that take the same path",
    entry: "main.ts",
    src: `interface H { split(i: number): number[]; toUpperCase(i: number): number[] }
declare const pw: H;
const h = { split: (i: number): number[] => [i, 2], toUpperCase: (i: number): number[] => [i, 3] };
(globalThis as any).pw = h;
const s: number[] = pw.split(1);
s.push(9);
const u: number[] = pw.toUpperCase(1);
u.push(9);
console.log(s, u);`,
  },
  {
    id: "GH859-ARGS-TS-06 the dotted calls of a --dynamic build that take the same path",
    entry: "main.ts",
    dynamic: true,
    src: `${TS}const v: any = { split: (x: any) => [x], toUpperCase: (x: any) => [x], toLowerCase: (x: any) => [x] };
t(() => [v.split(","), v.toUpperCase(1), v.toLowerCase(2)]);
t(() => [v["split"](","), v["toUpperCase"](1), v["toLowerCase"](2)]);
const s: any = JSON.parse('"a,B"');
t(() => [s.split(","), s.toUpperCase(), s.toLowerCase()]);`,
  },
];

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function spawned(cmd: string, args: string[]): Out {
  const r = spawnSync(cmd, args, { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function check(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, row.entry);
  writeFileSync(entry, row.src + "\n");
  if (row.lib !== undefined) writeFileSync(join(dir, "lib.ts"), row.lib + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend, ...(row.dynamic ? { dynamic: true } : {}) });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
  expect(node.exitCode, node.stderr).toBe(0);
  let got: Out;
  if (backend === "wasm") {
    const r = await runWasm(res.binaryPath!);
    got = { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
  } else got = spawned(res.binaryPath!, []);
  expect(got, row.id).toEqual(node);
}

describe.for(["wasm", "wasm-native"] as const)("GH #859: arguments of element calls on dynamic values (%s lane vs Node)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, backend);
  }, 600_000);
});
