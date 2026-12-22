/* GH #943: JSON.stringify wrote an object member's comma and key, then
 * found its toJSON answered undefined or a function: `{"a":,"b":1}`. A
 * symbol stopped the program.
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

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh943-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
}

const ROWS: Row[] = [
  {
    id: "GH943-01 a dyn walk: every position, nesting, indent, key, order, throw",
    src: `function f(label: string, o: any, sp?: number) {
  try { console.log(label, sp === 2 ? JSON.stringify(o, null, 2) : sp === 4 ? JSON.stringify(o, null, "--") : sp === 1 ? JSON.stringify(o, null, 1) : JSON.stringify(o)); } catch (e) { console.log(label, "threw", (e as Error).message); }
}
const u = (): any => ({ toJSON(): any { return undefined; } });
const fn = (): any => ({ toJSON() { return () => 1; } });
const sy = (): any => ({ toJSON() { return Symbol("s"); } });
function grid(n: string, m: () => any) {
  f(n + " first", { a: m(), b: 1 });
  f(n + " mid", { a: 1, b: m(), c: 2 });
  f(n + " last", { b: 1, a: m() });
  f(n + " only", { a: m() });
  f(n + " two", { a: m(), b: m() });
  f(n + " deep", { x: { y: { a: m(), b: 1 }, z: m() }, w: m() });
  f(n + " arr", [m(), 1, m(), [m()], { a: m() }]);
  f(n + " ind", { a: m(), b: { c: m() }, d: [m()], e: m() }, 2);
  f(n + " inds", { a: m(), b: [{ c: m() }] }, 4);
  f(n + " top", m());
}
grid("u", u); grid("fn", fn); grid("sy", sy);
const o1: any = { n: { toJSON() { return null; } }, s: { toJSON() { return "x"; } }, k: { toJSON() { return 3; } }, o: { toJSON() { return { toJSON() { return 9; } }; } }, p: { toJSON() { return { q: u(), r: 1 }; } } };
f("values", o1);
f("values2", o1, 1);
let calls: string[] = [];
const rec = (ret: any) => ({ toJSON(k: string) { calls.push("[" + k + "]"); return ret; } });
f("order", { a: rec(undefined), b: rec(1), c: [rec(undefined), rec(2)], d: { e: rec(undefined) } });
console.log(calls.join());
f("throws", { a: u(), b: { toJSON() { throw new Error("boom"); } }, c: 1 });
f("after", { a: u(), b: 2 });
f("reentrant", { a: { toJSON() { return JSON.stringify(({ i: u(), j: 1 }) as any); } }, b: u(), c: { toJSON() { JSON.stringify([u()] as any); return undefined; } }, d: 4 });
f("throwafter", { a: { toJSON() { try { JSON.stringify({ z: { toJSON(): any { throw new Error("in"); } } } as any); } catch {} return undefined; } }, d: 4 });
class C { x = 1; toJSON(): undefined { return undefined; } }
class D extends C {}
class E extends C { toJSON(): undefined { return undefined; } }
f("class", { c: new C(), d: new D(), e: new E(), arr: [new C(), new D(), new E()] });
const p: any = JSON.parse('{"a":{"b":1},"c":2}');
p.a.toJSON = () => undefined;
f("parsed", p);
const r: any = { one: u(), two: 2, three: fn() };
f("record", r);
const un: unknown = u();
f("unknown", { un, z: 1 });
const opt: { a?: any; b?: any; c: number } = { b: u(), c: 1 };
f("optional", opt);
const mixed: any = { x: u(), y: undefined, z: () => 1, w: Symbol("q"), v: 1 };
f("mixed", mixed);
const cyc: any = { a: u() }; cyc.self = { a: u(), back: cyc };
try { JSON.stringify(cyc); } catch (e) { console.log("cyc", (e as Error).message); }`,
  },
  {
    id: "GH943-02 an index signature's members, and a dyn array",
    src: `const u: any = JSON.parse("{}");
u.toJSON = () => undefined;
const r: Record<string, unknown> = {};
r.a = u; r.b = 1; r.c = u;
console.log(JSON.stringify(r));
const s: Record<string, any> = { k: 1 };
s.z = u;
console.log(JSON.stringify(s));
const arr: any[] = [u, 1];
console.log(JSON.stringify(arr));
const o: any = { v: u, w: 2 };
console.log(JSON.stringify(o));`,
  },
  {
    id: "GH943-03 toJSON answering an any helper's undefined (GH #71)",
    src: `function id(v: any): any { return v; }
const helper: any = id((v: any) => JSON.stringify(v));
const o: any = id(JSON.parse('{"a":1}'));
o.b = { toJSON() { return helper(undefined); } };
console.log(JSON.stringify(o));
console.log(typeof helper(undefined));`,
  },
  {
    id: "GH943-04 a class's own and inherited toJSON",
    src: `class C { x = 1; toJSON(): undefined { return undefined; } }
class D extends C {}
const o: any = { c: new C(), b: 1, d: new D(), arr: [new C(), new D()] };
console.log(JSON.stringify(o));`,
  },
  {
    id: "GH943-05 a toJSON whose name is made at run time, and a symbol",
    src: `const j: any = ["to", "JSON"].join("");
const name: any = "to" + "JSON";
const u = (): any => { const o: any = {}; o[name] = (): any => undefined; return o; };
const show = (label: string, v: any): void => { console.log(label, JSON.stringify(v)); };
show("concat", { a: u(), b: 1 });
const joined: any = { x: 1 };
joined[j] = (): any => undefined;
show("join", [u(), joined]);
const assigned: any = Object.assign({}, u());
show("assign", { a: assigned, b: 1 });
const spread: any = { ...u() };
show("spread", { b: 1, a: spread });
const entries: any = Object.fromEntries([[name, (): any => undefined]]);
show("fromEntries", { a: entries, b: 1 });
const defined: any = {};
Object.defineProperty(defined, name, { value: (): any => undefined });
show("defineProperty", { a: defined, b: 1 });
const parsed: any = {};
parsed[Object.keys(JSON.parse('{"toJSON":0}'))[0]!] = (): any => undefined;
show("parsedKey", { a: parsed, b: 1 });
const sym: any = {};
sym[name] = (): any => Symbol("s");
show("symbolResult", { a: sym, b: [sym], c: 1 });
show("symbolMember", { a: Symbol("m"), b: [Symbol("n")], c: 1 });
const rec: Record<string, unknown> = {};
rec.a = u(); rec.s = sym; rec.b = 1;
show("record", rec);
console.log("typed record", JSON.stringify(rec));`,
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

async function build(row: Row, backend: "wasm" | "wasm-native"): Promise<{ entry: string; run: () => Promise<Out> }> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return {
    entry,
    run: async () => {
      if (backend === "wasm-native") return spawned(res.binaryPath!, []);
      const r = await runWasm(res.binaryPath!);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
    },
  };
}

describe.for(["wasm", "wasm-native"] as const)("GH #943: a toJSON result with no JSON form drops its member (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const { entry, run } = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(await run()).toEqual(node);
  }, 600_000);
});
