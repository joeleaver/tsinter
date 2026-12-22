/* GH #887: a call on a dynamic value whose argument contains `await` or
 * `yield` reads its callee once, before the arguments, as the same call
 * without one does: the member (own, inherited, a getter's), a computed
 * key, and the receiver bound to `this`. The member was looked up after the
 * resumption, so an argument that replaced it changed the call in flight;
 * the computed-key form crashed the compiler (smb/hoist.ts splitDynCallee).
 * A missing or non-function member still throws after the arguments, and a
 * null receiver before them.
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

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh887-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
  /** Build with --dynamic. */
  dynamic?: true;
}

/** Two methods to tell apart, a promise, a class whose method reads `this`,
 * and a print-or-catch helper. */
const TS = `const old = (x: any): any => "old " + x;
const next = (x: any): any => "new " + x;
const P = (x: any): Promise<any> => Promise.resolve(x);
class T { n: number = 7; foo(x: any): any { return this.n + x; } }
const t = async (id: string, f: () => Promise<any>): Promise<void> => {
  try { console.log(id, await f()); } catch (e) { console.log(id, (e as Error).name + ": " + (e as Error).message); }
};
`;

/** The rows' bodies run in one async function. */
const inMain = (body: string): string => `${TS}async function main(): Promise<void> {
${body}
}
main();`;

const ROWS: Row[] = [
  {
    id: "GH887-01 the issue's program",
    src: `const old = (x: number): string => "old " + x; const next = (x: number): string => "new " + x;
async function main(): Promise<void> {
  const m: any = { foo: old };
  const r = m["foo"]((m.foo = next, await Promise.resolve(1)));
  console.log(r);
}
main();`,
  },
  {
    id: "GH887-02 an own, a deleted, an inherited and a getter's member, read once before the arguments",
    src: inMain(`  await t("own", async () => { const m: any = { foo: old }; return m["foo"]((m.foo = next, await P(1))); });
  await t("deleted", async () => { const m: any = { foo: old }; return m["foo"]((delete m.foo, await P(1))); });
  await t("inherited", async () => { const p: any = { foo: old }; const m: any = Object.create(p); return m["foo"]((m.foo = next, await P(1))); });
  await t("prototype", async () => { const p: any = { foo: old }; const m: any = Object.create(p); return m["foo"]((p.foo = next, await P(1))); });
  await t("getter", async () => { let n = 0; const m: any = { get foo(): any { n++; console.log("get"); return n === 1 ? old : next; } }; return m["foo"]((console.log("arg"), await P(1))); });
  await t("function", async () => { const f: any = (x: any): any => x; f.foo = old; return f["foo"]((f.foo = next, await P(1))); });
  await t("receiver", async () => { let m: any = { foo: old }; return m["foo"]((m = { foo: next }, await P(1))); });
  let made = 0;
  const mk = (): any => { made++; return { foo: old }; };
  await t("once", async () => mk()["foo"](await P(1)));
  await t("awaited", async () => { const m: any = { foo: old }; return (await P(m))["foo"]((m.foo = next, await P(1))); });
  console.log(made);`),
  },
  {
    id: "GH887-03 a missing or non-function member throws after the arguments, a null receiver before them",
    src: inMain(`  const arg = (): any => { console.log("arg"); return 0; };
  await t("missing", async () => { const m: any = {}; return m["foo"]((arg(), await P(1))); });
  await t("added", async () => { const m: any = {}; return m["foo"]((m.foo = next, arg(), await P(1))); });
  await t("number", async () => { const m: any = { foo: 5 }; return m["foo"]((m.foo = next, arg(), await P(1))); });
  await t("null", async () => { const m: any = null; return m["foo"]((arg(), await P(1))); });
  await t("throws", async () => { const m: any = { get foo(): any { throw new TypeError("getter"); } }; return m["foo"]((arg(), await P(1))); });
  const k: any = "foo";
  await t("missing key", async () => { const m: any = {}; return m[k]((arg(), await P(1))); });
  await t("number key", async () => { const m: any = { foo: 5 }; return m[k]((m.foo = next, arg(), await P(1))); });
  await t("null key", async () => { const m: any = null; return m[k]((arg(), await P(1))); });`),
  },
  {
    id: "GH887-04 a computed key: the key, the member and `this` are the ones read before the arguments",
    src: inMain(`  await t("key", async () => { const m: any = { foo: old, bar: next }; let k: any = "foo"; return m[k]((k = "bar", await P(1))); });
  await t("member", async () => { const m: any = { foo: old }; const k: any = "foo"; return m[k]((m.foo = next, await P(1))); });
  await t("receiver", async () => { let m: any = { foo: old }; const k: any = "foo"; return m[k]((m = { foo: next }, await P(1))); });
  await t("getter", async () => { let n = 0; const m: any = { get foo(): any { n++; console.log("get"); return n === 1 ? old : next; } }; const k: any = "foo"; return m[k]((console.log("arg"), await P(1))); });
  await t("this", async () => { const m: any = new T(); const k: any = "foo"; console.log(m["foo"](await P(2))); return m[k](await P(1)); });
  await t("index", async () => { const m: any = [old, next]; let i = 0; return m[i]((i = 1, m[0] = next, await P(1))); });
  await t("awaited", async () => { const m: any = { foo: old }; return m[await P("foo")]((m.foo = next, await P(1))); });`),
  },
  {
    id: "GH887-05 several awaits, nested calls, loops, try/catch/finally and concurrent calls",
    src: inMain(`  const six = (a: any, b: any, c: any, d: any, e: any, f: any): any => ["old", a, b, c, d, e, f].join();
  await t("two", async () => { const m: any = { foo: (a: any, b: any): any => ["old", a, b].join() }; return m["foo"](await P(1), (m.foo = next, await P(2))); });
  await t("six", async () => { const m: any = { foo: six }; return m["foo"](1, await P(2), 3, 4, (m.foo = next, await P(5)), 6); });
  await t("nested", async () => { const m: any = { foo: old, bar: old }; return m["foo"](m["bar"]((m.foo = next, m.bar = next, await P(1)))); });
  const m: any = { foo: old };
  for (let i = 0; i < 4; i++) console.log(m["foo"]((m.foo = i % 2 === 0 ? next : old, await P(i))));
  m.foo = old;
  try {
    console.log(m["foo"]((m.foo = next, await Promise.reject(new Error("no")))));
  } catch (e) {
    console.log(m["foo"]((m.foo = old, await P((e as Error).message))));
  } finally {
    console.log(m["foo"]((m.foo = next, await P("fin"))));
  }
  m.foo = old;
  const run = async (n: number): Promise<any> => m["foo"]((m.foo = next, await P(n)));
  const a = run(1);
  const b = run(2);
  console.log(await a, await b);`),
  },
  {
    id: "GH887-06 names with their own paths, the spread form and a tagged template",
    src: inMain(`  await t("toUpperCase", async () => { const m: any = { toUpperCase: old }; return m["toUpperCase"]((m.toUpperCase = next, await P(1))); });
  await t("split", async () => { const m: any = { split: old }; return m["split"]((m.split = next, await P(1))); });
  await t("then", async () => { const m: any = { then: old }; const r = [m["then"]((m.then = next, await P(1)))]; return r[0]; });
  await t("toString", async () => { const m: any = { toString: old }; return m["toString"]((m.toString = next, await P(1))); });
  await t("inherited toString", async () => { const m: any = { a: 1 }; return m["toString"](await P(1)); });
  await t("string", async () => { const s: any = "a,b"; return s["split"](await P(","))[1]; });
  await t("array", async () => { const a: any = [1]; a["push"](await P(2), await P(3)); return a.length; });
  await t("spread", async () => { const m: any = { foo: (...xs: any[]): any => "old " + xs.join() }; const xs: any[] = [7, 8]; return m["foo"]((m.foo = next, await P(1)), ...xs); });
  await t("tag", async () => { const m: any = { tag: (_s: any, x: any): any => "old " + x }; return m.tag\`a\${(m.tag = next, await P(1))}b\`; });`),
  },
  {
    id: "GH887-07 a yield in the arguments of a generator's call",
    src: `${TS}function* g(): Generator<any, any, any> {
  const k: any = "foo";
  const m: any = { foo: old };
  console.log(m["foo"]((m.foo = next, yield 1)));
  m.foo = old;
  console.log(m[k]((m.foo = next, yield 2)));
  const none: any = {};
  try { none["foo"](yield 3); } catch (e) { console.log((e as Error).message); }
  return 9;
}
const it = g();
let v: any = it.next();
while (!v.done) { console.log("yielded", v.value); v = it.next(v.value * 10); }
console.log(v.value);`,
  },
  {
    id: "GH887-08 the dotted calls of a --dynamic build that take the same path",
    dynamic: true,
    src: inMain(`  await t("dotted", async () => { const m: any = { foo: old }; return m.foo((m.foo = next, await P(1))); });
  await t("element", async () => { const m: any = { foo: old }; const k: any = "foo"; return m[k]((m.foo = next, await P(1))); });`),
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
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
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

describe.for(["wasm", "wasm-native"] as const)("GH #887: a suspended argument reads the callee first (%s lane vs Node)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, backend);
  }, 600_000);
});
