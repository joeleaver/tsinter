/* Every way a program looks a name up in process.env's one record asks for
 * the name Node asks for: the one given, up to its first NUL (GH #1002).
 * wasm-env-live.test.ts has the reads and hasOwn; here are `in`, a read
 * through a union, a declared field, and `in` on a dynamic value. Each
 * row has names without a NUL, and an object of the program's own, whose
 * names keep theirs, beside it.
 *
 * The last tests keep the list of lookups complete: a generated helper that
 * takes the record and a string must be known to cut the name, or known to
 * need it as it is. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { NAME_LOOKUP_HELPER } from "../src/frontend/lowering/builtins/env-live-lookups.js";
import { compile } from "../src/index.js";
import type { IrModule, IrType } from "../src/ir/nodes.js";
import { defineRows, type Row } from "./u3u4-rows.js";

/** `n` makes a name the compiler does not know. */
const E = String.raw`type E = Record<string, string | undefined>;
const e: E = process.env; const n = (s: string): string => s + ""; const j = (v: unknown): string => JSON.stringify(v) ?? "undefined";
const NAMES = ["O", "O\0D", "O\0", "\0O", "\0", "", "NONE", "NONE\0O", "O\0D\0E", "toString\0", "constructor\0x"];
` + "\n";
const row = (id: string, src: string): Row => ({ id, entry: "main.ts", src: `${src}\nexport {};` });
const env = (id: string, src: string): Row => row(id, E + src);

const IN: Row[] = [
  env("I01 in with a name known at run time", String.raw`e.O = "c"; const own: E = { "O\0D": "own" }; const has = (r: E, k: string): boolean => k in r;
for (const k of NAMES) console.log(j(k), k in e, k in process.env, has(e, k), has(own, k));
console.log(n("O\0D") in e, n("O") in process.env); delete e[n("O\0z")]; console.log(n("O\0D") in e, n("O") in process.env, n("O\0D") in own);`),
  row("I02 in deletes what it found", String.raw`const k = "O\0D" + ""; process.env[k] = "c"; console.log(k in process.env); if (k in process.env) delete process.env[k]; console.log(process.env.O, k in process.env);`),
  row("I03 in on a parameter of another type", String.raw`type T = { A?: string; [n: string]: string | undefined }; process.env.A = "1"; process.env["O\0D"] = "c";
function f(r: T, k: string): void { console.log(JSON.stringify(k), k in r, r[k]); } for (const k of ["A", "A\0x", "O", "O\0D", "NONE\0", "\0", ""]) f(process.env as T, k); f({ A: "2", "O\0D": "own" }, "O\0D"); f({ "O\0D": "own" }, "O");`),
];

const UNION: Row[] = [
  env("U01 a read through a union", String.raw`e.O = "c"; const own: E = { "O\0D": "own", O: "o" }; const f = (q: E | Record<string, number>, k: string): string => String(q[k]);
for (const k of NAMES.slice(0, 9)) console.log(j(k), f(e, k), f(process.env, k), f(own, k), f({ O: 1, "O\0D": 2 }, k));`),
  env("U02 the same by a constant name", String.raw`e.O = "c"; function f(q: E | Record<string, number>): void { console.log(q["O\0D"], q["O"], q.O, q["\0"], q["NONE\0"]); }
f(e); f({ "O\0D": "own", O: "o" } as E); f({ O: 1, "O\0D": 2 }); delete e.O; f(process.env); e["O\0"] = "d"; f(e); f(e);`),
  env("U03 a union that may hold nothing", String.raw`e.O = "c"; const k = n("O\0D"); const said = (g: () => unknown): void => { try { console.log(g()); } catch (x) { console.log(j(String(x))); } };
const f = (q: E | Record<string, number> | undefined | null): void => { console.log(q?.[k], q?.["O\0D"]); said(() => q![k]); said(() => q!["O\0D"]); }; f(e); f(null); f(undefined); f({ "O\0D": 1 });`),
  env("U04 the union, then the name, once each", String.raw`let s = ""; const r = (): E | Record<string, number> => { s += "r"; return e; }; const k = (): string => { s += "k"; e.O = "late"; return n("O\0D"); }; console.log(r()[k()], s);`),
];

/** A record converted for a type that declares the name with its NUL. */
const T = String.raw`type T = { "O\0D"?: string; A?: string; [n: string]: string | undefined };
process.env["O\0D"] = "c"; process.env.A = "1";` + "\n";
const FIELD: Row[] = [
  row("F01 a declared field", String.raw`${T}function f(r: T): void { console.log(r["O\0D"], r["O"], r.A, "O\0D" in r, "A" in r, Object.hasOwn(r, "O\0D")); }
f(process.env as T); f({ "O\0D": "own" }); f({ O: "own", A: "2" }); delete process.env.O; f(process.env as T); process.env["O\0"] = ""; f(process.env as T);`),
  row("F06 a declared field, destructured", String.raw`${T}function f(r: T): void { const { "O\0D": x, A: y } = r; console.log(x, y); }
f(process.env as T); f({ "O\0D": "own" }); f({ O: "own", A: "2" });`),
  row("F02 a later argument writes it", String.raw`${T}function f(r: T, n: number): void { console.log(r["O\0D"], "O\0D" in r, n); }
f(process.env as T, (process.env["O\0x"] = "d", 1)); f(process.env as T, (delete process.env.O, 2)); f(process.env as T, 3);`),
  row("F03 what lists the record has the name once", String.raw`${T}function f(r: T): void { console.log(Object.keys(r).filter((k) => k[0] === "O" && (k.length === 1 || k[1] === "\0")).length, Object.entries(r).filter(([k]) => k === "O" || k === "O\0D").map(([k, v]) => k.length + "" + v).join()); }
f(process.env as T); f({ O: "1", "O\0D": "2" });`),
  row("F04 methods named like the compiler's helpers", String.raw`type E = Record<string, string | undefined>; type T = { "O\0D"?: string; [n: string]: string | undefined };
class rec { constructor(readonly by: string) {} haskey(o: E, k: string): string { return this.by + k.length + (k in o); } merge(o: T): string | undefined { return o["O\0D"]; } }
class obj { static keys(o: T): string | undefined { return o["O\0D"]; } hasOwn(o: E, k: string): string { return k.length + "" + o[k]; } }
process.env["O\0D"] = "c"; const k = "O\0D" + ""; console.log(new rec("b").haskey(process.env, k), new rec("b").merge(process.env as T), obj.keys(process.env as T), new obj().hasOwn(process.env, k));`),
  row("F05 a key typed as the name, which it may not be", String.raw`${T}const one = (s: string): "O\0D" => (s + "") as "O\0D";
function f(r: T): void { console.log(r[one("O\0D")], r[one("O")], r[one("A\0")], one("O\0D") in r, one("A\0") in r); } f(process.env as T);`),
];

const DYNAMIC: Row[] = [
  env("D01 in on a dynamic value, by a constant name", String.raw`e.O = "c"; const u: any = e; const own: any = { "O\0D": 1 }; const f = (): any => u;
console.log("O\0D" in u, "O" in u, "O\0" in u, "\0O" in u, "\0" in u, "" in u, "NONE\0" in u, "toString\0" in u, "O\0D" in f(), "O\0D" in own, "O" in own, "O\0" in own);
delete e.O; console.log("O\0D" in u, "O" in u, "O\0D" in own); for (const x of [1, null, undefined, "s"] as any[]) try { console.log("O\0D" in x); } catch (y) { console.log(j(String(y))); }`),
  env("D02 the same on other values", String.raw`e.O = "c"; class K { x = 1; get y(): number { return 1; } } const g = (u: any): boolean => "O\0D" in u;
console.log(g(e), g(process.env), g([1]), g(() => 1), g(new K()), g({ env: 1 }), g({ "O\0D": 1 }), g(new Uint8Array(2)), g(new DataView(new ArrayBuffer(2))));`),
  env("D03 unknown, narrowed", String.raw`e.O = "c"; const u: unknown = e; if (typeof u === "object" && u !== null) console.log("O\0D" in u, "O" in u, "NONE\0" in u);`),
];

defineRows("a run-time name in process.env", IN);
defineRows("process.env in a union", UNION);
defineRows("process.env as a type that declares a name with a NUL", FIELD);
defineRows("a constant name in a dynamic process.env", DYNAMIC);
defineRows("a computed member beside a copy of process.env", [
  env("C01 the copy keeps the name it is given", String.raw`e.O = "c"; const k = n("O\0D"); const c: E = { ...e, [k]: "v" }; console.log(c.O, c[k], k in c, n("O\0") in c, e[k]);`),
]);

/** Generated helpers that take a record and a string and must be given the
 * string as it is, each with the reason. */
const KEEPS_ITS_STRING: [RegExp, string][] = [
  [/^%rec\.merge\.\d+$/, "writes the key a program gives a copy ({ ...env, [k]: v })"],
  [/^%obj\.forInLive\.\d+$/, "asks for a name for-in took from the record"],
  [/^%obj\.hopShadow\.\d+$/, "the string is an error's text"],
  [/^%util\.(insp|fmtcall)\.\d+$/, "print the record: the string is text around it"],
  [/^%(ord|ti)\.\d+$/, "keeps the order, or the integrity, of a record that is written: %env.put and %env.drop write the live one"],
  [/^%ra\.\w+\.\d+$/, "the attributes Object.defineProperty gave: the live record has none"],
];

/** The generated helpers of `module` that take a live record (alone or in a
 * union) and a string. (`%fn7` is a function of the program's own.) */
function takersOf(module: Pick<IrModule, "functions" | "globals" | "unions">): string[] {
  const live = new Set((module.globals ?? []).filter((g) => g.id.startsWith("%g.%env.record.")).map((g) => (g.type as IrType & { kind: "record" }).shapeId));
  const holds = (t: IrType, is: (t: IrType) => boolean): boolean =>
    is(t) || (t.kind === "union" && (module.unions ?? []).some((u) => u.id === t.unionId && u.arms.some((arm) => holds(arm, is))));
  return module.functions
    .filter((f) => f.name.startsWith("%") && !/^%(env\.|fn\d+$)/.test(f.name))
    .filter((f) => f.params.some((p) => holds(p.type, (t) => t.kind === "record" && live.has(t.shapeId))) && f.params.some((p) => holds(p.type, (t) => t.kind === "string")))
    .map((f) => f.name);
}
const unlisted = (names: string[]): string[] => names.filter((name) => !NAME_LOOKUP_HELPER.test(name) && !KEEPS_ITS_STRING.some(([is]) => is.test(name)));

describe("a generated helper that takes process.env's record and a string", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-env-lookups-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const moduleOf = async (name: string, src: string): Promise<IrModule> => {
    const entry = join(dir, `${name}.ts`);
    writeFileSync(entry, `${src}\nexport {};\n`);
    const res = await compile(entry, { outPath: join(dir, `${name}.wasm`), outDir: dir, backend: "wasm", emitIr: true });
    if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
    return JSON.parse(readFileSync(res.irPath!, "utf8")) as IrModule;
  };
  /** Each operation that takes a record and a name, on process.env. */
  const OPERATIONS = E + String.raw`e.O = "c"; const k = n("O"); const q: E | Record<string, number> = Math.random() < 2 ? e : { O: 1 }; const c: E = { ...e, [k]: "v" };
console.log(e[k], k in e, Object.hasOwn(e, k), e.hasOwnProperty(k), q[k], c[k], e); for (const i in e) if (i === "O") console.log(i, e[i]);
Object.defineProperty(e, k, { value: "d", writable: true, enumerable: true, configurable: true }); Object.assign(e, { [k]: "a" }); e[k] += "b"; e[k] ??= "x"; delete e[k];
const { O: d = "none" } = e; console.log(d, e?.[k], Object.entries(e).length, JSON.stringify(e).length > 0);`;
  const CONVERTED = String.raw`${T}const one = (s: string): "O\0D" => (s + "") as "O\0D"; function f(r: T, k: string): void { console.log(r[one(k)], one(k) in r, k in r, r[k], Object.hasOwn(r, k), Object.keys(r).length, r); } f(process.env as T, "O" + "");`;

  test("cuts the name, or is known to need it as it is", async () => {
    const names = [...takersOf(await moduleOf("operations", OPERATIONS)), ...takersOf(await moduleOf("converted", CONVERTED))];
    expect(unlisted(names)).toEqual([]);
    // The programs do reach each lookup of the list, and one that keeps its key.
    for (const family of ["%rec.haskey.", "%obj.hasOwn.", "%rec.other.", "%rec.merge."]) expect(names.some((name) => name.startsWith(family)), family).toBe(true);
  });

  test("a helper on neither list is found", async () => {
    const module = await moduleOf("unlisted", OPERATIONS);
    const known = module.functions.find((f) => f.name.startsWith("%rec.haskey."))!;
    module.functions.push({ ...known, name: "%rec.lookup.9" }, { ...known, name: "%rec.haskey" });
    expect(unlisted(takersOf(module))).toEqual(["%rec.lookup.9", "%rec.haskey"]);
  });
});
