/* GH #1136: a type with a `NoInfer` in it is the type inside
 * (frontend/ts7/no-infer.ts), in a program that is refused without that. Which
 * lowerings such a program takes: wasm-lowering-rounds.test.ts. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import type { Type } from "typescript/unstable/sync";
import { TypeFlags } from "../src/frontend/ts7/enums.js";
import { compile } from "../src/index.js";
import { isNoInfer, seeingThroughNoInfer } from "../src/frontend/ts7/no-infer.js";
import { check, type Row } from "./two-lane-rows.js";
import { ad, buildTwoWorlds } from "./ts7/harness.js";

const A = `interface A { readonly id: number; readonly kind: "a" }\nconst a: A = { id: 1, kind: "a" };\n`;

const ROWS: Row[] = [
  { id: "NI-1 a method's result", src: `const use = <V>(o: { get(): NoInfer<V> }, v: V): void => { console.log(o.get(), v); };\nuse({ get(): number { return 3; } }, 4);` },
  { id: "NI-2 a record of methods, with an interface as key", src: `${A}const update = <K, V>(o: { read(k: NoInfer<K>): NoInfer<V> | null; write(k: NoInfer<K>, v: NoInfer<V>): void }, k: K, v: V): void => {
  if (o.read(k) !== v) o.write(k, v);
};
let kept: number | null = null;
update({ read(k: A): number | null { return kept; }, write(k: A, v: number): void { console.log("write", k.id, v); kept = v; } }, a, 5);
console.log(kept);` },
  { id: "NI-3 a list and a Map", src: `const x: NoInfer<number[]> = [1];\nx.push(2);\nconst m: NoInfer<Map<string, number>> = new Map([["a", 1]]);\nconsole.log(x.join(), m.get("a"));` },
  { id: "NI-4 as a type argument", src: `interface H<F> { get(f: F): number; list: F[] }\nconst use = <F>(h: H<NoInfer<F>>, f: F): void => { console.log(h.get(f), h.list.length); };\nuse({ get(f: { n: number }): number { return f.n; }, list: [{ n: 1 }] }, { n: 7 });` },
  // Arms that are a NoInfer, hold one, and are one the union has already.
  { id: "NI-5 in unions, narrowed", src: `type U = { k: "a"; n: number } | { k: "b"; s: string };
const show = (u: NoInfer<U> | null): string => (u === null ? "-" : u.k === "a" ? String(u.n) : u.s);
const first = <T>(xs: readonly T[], or: NoInfer<T>): T => xs[0] ?? or;
const text = (x: string | NoInfer<{ a: string }>): string => (typeof x === "string" ? x : x.a);
console.log(show({ k: "a", n: 1 }), show({ k: "b", s: "z" }), show(null), first<U>([], { k: "b", s: "q" }).k, text("p"), text({ a: "q" }));` },
  { id: "NI-6 one list, with and without it, in two modules", files: { "lib.ts": `export interface P { n: number }\nexport const all: P[] = [];\nexport const put = (p: P): void => { all.push(p); };\n` },
    src: `import { all, type P, put } from "./lib.ts";
const inner: NoInfer<P>[] = all;
const whole: NoInfer<P[]> = all;
inner.push({ n: 1 }); whole.push({ n: 2 }); put({ n: 3 });
const hs: ((p: P) => number)[] = [(p: P) => p.n, (p: NoInfer<P>) => p.n * 10];
console.log(all.length, inner === all, whole === inner, hs.map((h) => h(whole[2]!)).join());` },
  { id: "NI-8 an alias given one", src: `const fill = <T extends Record<string, number>>(o: Partial<NoInfer<T>>, d: T): T => ({ ...d, ...o });\nconsole.log(fill({ a: 5 }, { a: 1, b: 2 }));` },
  // Built by the new form for a class instance passed as its structure (GH #1137).
  { id: "NI-7 a class instance", src: `${A}class Box { held = 0; read(k: A): number { return this.held + k.id; } }\nconst use = <K>(o: { read(k: NoInfer<K>): number }, k: K): void => { console.log(o.read(k)); };\nuse(new Box(), a);` },
  // The first line gives a module that no engine loads (GH #1084), so the lift
  // is of no use, and the refusal is the one without it.
  { id: "NI-10 beside a mistake of the emitter's", src: `const f9 = (): number => 5;\nnew Promise<void>(f9);\nconst x: NoInfer<number[]> = [1];\nx.push(2);\nconsole.log(x.length);`, refuses: /^SC2001 SC2004 SC2004$/ },
  // The search would do for `mk()` as well, as long as that is dynamic. Then the
  // last line of the .js file has a dynamic list too, and stops. The key has the
  // lifts come on together (lowering/lowering-walks.ts).
  { id: "NI-11 where the search would do too, beside a third lift", tsconfig: JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true, target: "es2022", module: "nodenext", allowJs: true, noEmit: true } }),
    src: `import { mk } from "./j.js";\nconst L: number[][] = [];\nconst S = { s: 1 };\nconst f = (k: string): boolean => k in S;\nconsole.log(L.includes(mk()), f("s"));`,
    files: { "package.json": `{"type":"module"}`, "j.js": `/** @returns {NoInfer<number[]>} */\nexport function mk() { return [3, 1]; }\n/** @type {NoInfer<number[]>} */\nconst M = [3, 1];\nconsole.log(M.reduce((a, b) => a + b, 0));\n` } },
];

for (const row of ROWS) {
  for (const backend of ["wasm", "wasm-native"] as const) test(`${row.id} (${backend})`, () => check(row, backend), 120_000);
}

// Nothing but the exports' own signatures has a NoInfer. Without one: GH901-50.
test("NI-9 a library's exports: a Buffer arrives as one, a Uint8Array as that", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-no-infer-"));
  try {
    const entry = join(dir, "main.ts");
    writeFileSync(entry, `const text = (u: unknown): string => String(u);
export function both(a: NoInfer<Uint8Array>, b: NoInfer<Buffer>): number { return text(a) === "72,105" && text(b) === "Hi" ? 1 : 0; }
export function back(b: Buffer): NoInfer<Buffer> { return b.subarray(1); }
`);
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", library: {} });
    if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
    const { instance } = await WebAssembly.instantiate(readFileSync(res.binaryPath!), {});
    const call = (name: string, ...args: number[]): number => (instance.exports[name] as (...a: number[]) => number)(...args);
    const memory = instance.exports["memory"] as WebAssembly.Memory;
    const at = memory.grow(1) * 65536;
    new Uint8Array(memory.buffer).set([72, 105], at);
    expect(call("both", at, 2, at, 2)).toBe(1);
    call("back", at, 2);
    expect([...new Uint8Array(memory.buffer, call("back_result_ptr"), call("back_result_len"))]).toEqual([105]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

describe("the checker's answers", () => {
  const host = new ad.Ts7Host();
  const w = buildTwoWorlds({ "m.ts": `interface P { n: number }
declare const whole: NoInfer<P>;
declare const plain: P;
declare const twice: NoInfer<P> | P;
declare const arms: NoInfer<P | string> | null;
declare const later: Promise<NoInfer<P>>;
type Pick2<T> = T extends object ? { v: T } : never;
` }, host);
  afterAll(() => {
    w.dispose();
    host.close();
  });
  const sf = w.p7.getSourceFile(w.files[0]!)!;
  const checker = w.p7.getTypeChecker();
  const typeOf = (name: string): Type => {
    const decl = sf.statements.filter(ad.isVariableStatement).flatMap((s) => [...s.declarationList.declarations]).find((d) => ad.isIdentifier(d.name) && d.name.text === name)!;
    return checker.getTypeAtLocation(decl.name);
  };
  const answers = (): unknown[] => {
    const arms = typeOf("arms") as Type & { getTypes(): readonly Type[] };
    return [isNoInfer(typeOf("whole")), typeOf("whole") === typeOf("plain"), typeOf("twice") === typeOf("plain"), arms.getTypes().filter(isNoInfer).length, arms.getTypes().length, checker.getAwaitedType(typeOf("later")) === typeOf("plain")];
  };
  const OWN = [true, false, false, 1, 2, false];
  const THROUGH = [false, true, true, 0, 3, true];

  test("are looked through in such a lowering only, whichever asks first", () => {
    expect(answers()).toEqual(OWN);
    expect(seeingThroughNoInfer(true, answers)).toEqual(THROUGH);
    expect(answers()).toEqual(OWN);
    expect(() => seeingThroughNoInfer(true, () => { throw new Error("a test's"); })).toThrow("a test's");
    expect(answers()).toEqual(OWN);
    expect(seeingThroughNoInfer(true, () => [seeingThroughNoInfer(false, answers), answers()])).toEqual([OWN, THROUGH]);
  });

  test("a conditional type's own substitution is no NoInfer", () => {
    const alias = sf.statements.find(ad.isTypeAliasDeclaration)!;
    const cond = alias.type as unknown as { trueType: { members: readonly { type: never }[] } };
    const inner = (): Type => checker.getTypeFromTypeNode(cond.trueType.members[0]!.type);
    expect(inner().flags & TypeFlags.Substitution).not.toBe(0);
    expect(isNoInfer(inner())).toBe(false);
    expect(seeingThroughNoInfer(true, inner)).toBe(inner());
  });
});
