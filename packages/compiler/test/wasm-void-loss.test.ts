/* The void check (SEMANTICS.md S172, frontend/lowering/void-loss): which
 * programs lose a value other than undefined to a void type. The check runs
 * here on programs the compiler builds without it. A row names every rule
 * that finds its loss, so where one rule stands alone the program would pass
 * with that rule switched off. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { emitWasmModule } from "../src/backend/wasm/emitter.js";
import { lowerToIr } from "../src/frontend/lowering/lower-entry.js";
import { voidLoss, voidLosses } from "../src/frontend/lowering/void-loss/void-loss.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import { checkPreflight, loadProgram } from "../src/frontend/program.js";
import { deserializeModule, serializeModule } from "../src/ir/serialize.js";
import { validateModule } from "../src/ir/validate/module.js";
import type { IrModule } from "../src/ir/nodes.js";
import { nodeRun } from "./child-run.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "tsinter-void-loss-"));
  await writeFile(join(scratch, "package.json"), '{"type":"module"}\n');
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const O = "const o = { x: 1 };\n";

/** Lowers `src` as the compiler does and hands it to `use`. */
async function lowered<T>(id: string, src: string, use: (files: Parameters<typeof voidLoss>[0], checker: Parameters<typeof voidLoss>[1], mod: IrModule, entry: string) => T | Promise<T>): Promise<T> {
  const entry = join(scratch, `${id}.ts`);
  await writeFile(entry, `${src}\nexport {};\n`);
  return withSourceWorld(async () => {
    const load = loadProgram(entry);
    try {
      const diags = checkPreflight(load);
      if (diags.length > 0) throw new Error(`${id}: ${diags.map((d) => d.message).join(" | ")}`);
      const { module, diagnostics } = lowerToIr(load.program, load.entry, load.moduleOrder, { dynamic: false });
      if (module === null) throw new Error(`${id} refused: ${diagnostics.map((d) => d.message).join(" | ")}`);
      return await use(load.program.getSourceFiles().filter((f) => !f.isDeclarationFile), load.program.getTypeChecker(), module, entry);
    } finally {
      load.dispose();
    }
  });
}

const rulesOf = (id: string, src: string): Promise<string[]> =>
  lowered(id, src, (files, checker, mod) => {
    const rules = [...new Set(voidLosses(files, checker, mod).map((l) => l.rule))].sort();
    const first = voidLoss(files, checker, mod);
    expect(first === null).toBe(rules.length === 0);
    if (first !== null) {
      expect(first.loc.file).toBe(files.at(-1)!.fileName);
      expect(mod.checksVoid).toBeUndefined();
    }
    return rules;
  });

const G = "const g: () => void = () => o;\n";
const E = "class E extends Error { m(): void { return o as any; } }\n";
const ONCE = 'import { EventEmitter } from "node:events";\nconst em = new EventEmitter();\n';

/* A value is lost: [name, the rules that see it, program]. */
const LOST: [string, string[], string][] = [
  ["tmpl", ["L1", "G8"], `${O}${G}console.log(\`v=\${g()}\`);`],
  ["tmplawait", ["L1", "G8"], `${O}${G}async function h(): Promise<void> { return g(); }\nconsole.log(\`v=\${await h()}\`);`],
  ["tmplmeth", ["L1", "L3"], `${O}class K { n = 1; m(): void { return o as any; } }\nconsole.log(\`v=\${new K().m()}\`);`],
  ["dynparam", ["L1", "G8"], `${O}${G}const r: (cb: () => void) => any = ((cb: any) => cb()) as any;\nconsole.log(r(g));`],
  ["errany", ["L1", "L3"], `${O}${E}const d: any = new E("a");\nconsole.log(d.m());`],
  ["throwerr", ["L1", "L3"], `${O}${E}try { throw new E("a"); } catch (e: any) { console.log(e.m()); }`],
  ["rejecterr", ["L1", "L3"], `${O}${E}Promise.reject(new E("a")).catch((e: any) => { console.log(e.m()); });`],
  ["array", ["L1", "G8"], "const fs: (() => void)[] = [() => 5];\nfor (const f of fs) { const v: any = f(); console.log(v); }"],
  ["map", ["L1", "G8"], 'const m = new Map<string, () => void>([["a", () => 5]]);\nconst v: any = m.get("a")!();\nconsole.log(v);'],
  ["array-retyped", ["L2"], "const ns: (() => number)[] = [() => 5];\nconst fs: readonly (() => void)[] = ns;\nconst v: any = fs[0]!();\nconsole.log(v);"],
  ["field-retyped", ["L2"], "const n: { readonly f: () => number } = { f: () => 5 };\nconst w: { readonly f: () => void } = n;\nconst v: any = w.f();\nconsole.log(v);"],
  ["spread", ["L2"], "const a = { f: () => 5 };\nconst w: { f: () => void } = { ...a };\nconst v: any = w.f();\nconsole.log(v);"],
  ["then", ["L1", "G8"], `${O}${G}const v: any = await Promise.resolve().then(g);\nconsole.log(v);`],
  ["generic", ["L1", "G8"], `${O}${G}function run<T>(cb: () => T): T { return cb(); }\nconst v: any = run(g);\nconsole.log(v);`],
  ["union", ["L1", "G8"], `${O}${G}const v: void | number = g();\nconsole.log(v === undefined);`],
  ["null", ["L1"], "const n: () => void = () => null;\nconst v: any = n();\nconsole.log(v);"],
  ["nullternary", ["G8", "L1"], "const n: (b: boolean) => void = (b) => b ? null : undefined;\nconst v: any = n(true);\nconsole.log(v);"],
  ["anyvar", ["L3"], `${O}const v: void = o as any;\nconst w: any = v;\nconsole.log(w);`],
  ["anyfield", ["L3"], `${O}const h: { r: void } = { r: o as any };\nconst w: any = h.r;\nconsole.log(w);`],
  ["anycast", ["L3"], `${O}const w: any = ((o as any) as void);\nconsole.log(w);`],
  ["async-any", ["L1", "L3"], `${O}async function h(): Promise<void> { return o as any; }\nconst v: any = await h();\nconsole.log(v);`],
  ["generic-any", ["L4"], `${O}function as<T>(x: any): T { return x; }\nconst v: any = as<void>(o);\nconsole.log(v);`],
  ["generic-field", ["L4"], `${O}function box<T>(x: any): { v: T } { return { v: x }; }\nconst v: any = box<void>(o).v;\nconsole.log(v);`],
  ["named-self", ["L1", "L3"], "const out: string[] = [];\n[1].forEach(function f(n) { if (n > 0) { const v: any = f(0); out.push(String(v)); } return 5 as any; });\nconsole.log(out.join());"],
  ["method-shorthand", ["G8", "L1"], "interface T { tick(): void }\nconst api: T = { tick() { return 5; } };\nconst v: unknown = api.tick();\nconsole.log(v);"],
  ["c-handler", ["L1", "G8"], "const hs: ((n: number) => void)[] = [];\nconst out: number[] = [];\nhs.push((n) => out.push(n));\nfor (const h of hs) h(4);\nconsole.log(out.join());"],
  ["resolve-once", ["G4"], `${ONCE}const p = new Promise<void>((r) => { em.once("x", r); });\nem.emit("x", 5);\nconst v: any = await p;\nconsole.log(v);`],
  ["resolve-once-later", ["G4"], `${ONCE}let done: () => void = () => {};\nconst p = new Promise<void>((r) => { done = r; });\nem.once("x", done);\nem.emit("x", 5);\nconst v: any = await p;\nconsole.log(v);`],
  ["undef-return", ["L1", "L3"], "const f = (x: any): undefined => x;\nconst v: any = f(5);\nconsole.log(v);"],
  ["undef-async", ["L1", "L3"], "async function f(x: any): Promise<undefined> { return x; }\nconst v: any = await f(5);\nconsole.log(v);"],
  ["generic-mapped", ["L4"], "function as<T extends object>(x: any, p: Partial<T>): Partial<T>[] { return x; }\nconst p: { r: undefined; s: number } = { r: undefined, s: 1 };\nconst q: any = [{ r: 5, s: 1 }];\nconst v: any = as(q, p)[0]!.r;\nconsole.log(v);"],
  ["generic-conditional", ["L4"], "function as<T extends string | number>(x: any, k: T): T extends string ? undefined : number { return x; }\nconst v: any = as(5, 'r');\nconsole.log(v);"],
  ["undef-generic", ["L4"], "function run<T>(f: () => any): T { return f(); }\nconst v: any = run<undefined>(() => 5);\nconsole.log(v);"],
  ["never-nonnull", ["G2"], "function f(): void { return null!; }\nconst v: any = f();\nconsole.log(v);"],
  ["never-cast", ["G2", "G8"], "function f(): void { return 5 as never; }\nconst v: any = f();\nconsole.log(v);"],
  ["never-arrow", ["G2", "G8"], "const g: () => void = () => 5 as never;\nconst v: any = g();\nconsole.log(v);"],
  ["never-next", ["G2"], "function* g(): Generator<number, void, undefined> { const v: any = yield 1; console.log(v); }\nconst it = g();\nit.next();\nit.next(null!);"],
  ["predicate", ["G3"], "function isVoid(x: unknown): x is void { return true; }\nfunction f(x: unknown): void { if (isVoid(x)) return x; }\nconst v: any = f(5);\nconsole.log(v);"],
  ["asserts", ["G3"], "function isUndef(x: unknown): asserts x is undefined {}\nfunction f(x: unknown): undefined { isUndef(x); return x; }\nconst v: any = f(5);\nconsole.log(v);"],
  ["ctor-return", ["G7", "G8"], "class K { n = 1; constructor() { return { n: 5 }; } }\nconsole.log(new K().n);"],
  ["lib-lies", ["G8", "L1"], 'import { channel } from "node:diagnostics_channel";\nconst c = channel("t");\nconst h = (): void => {};\nc.subscribe(h);\nconst g: () => void = () => c.unsubscribe(h);\nconst v: any = g();\nconsole.log(v);'],
  ["ctor-any", ["G7"], "const o: any = { x: 1 };\nclass K { n = 1; constructor() { return o; } }\nconsole.log(new K().n);"],
  ["overload", ["G8"], "function f(): void;\nfunction f(): number { return 5; }\nconst g = (): void => f();\nconst v: any = g();\nconsole.log(v);"],
  ["overload-promise", ["L7"], "function f(): Promise<void>;\nasync function f(): Promise<any> { return 5; }\nconst g = async (): Promise<void> => f();\nconst v: any = await g();\nconsole.log(v);"],
];

test.each(LOST)("%s loses a value", async (id, rules, src) => {
  expect(await rulesOf(id, src)).toEqual([...rules].sort());
});

/* Nothing is lost: each builds with the check on, and prints Node's. */
const KEPT: [string, string][] = [
  ["nothing", "const g: () => void = () => {};\nconst v: any = g();\nconsole.log(v, `${g()}`);"],
  ["pass", 'const say = (s: string): void => { console.log(s); };\nconst g: () => void = () => say("x");\nconst v: any = g();\nconsole.log(v);'],
  ["foreach", "const out: number[] = [];\n[1, 2].forEach((n) => out.push(n));\nnew Map([[1, 2]]).forEach((v) => out.push(v));\nconsole.log(out.join());"],
  ["foreach-dyn", "const d: any = { f: (n: number) => n };\n[1, 2].forEach((n) => d.f(n));\nconsole.log(1);"],
  ["timer", "const out: number[] = [];\nsetTimeout(() => out.push(1), 0);\nawait new Promise<void>((r) => setTimeout(r, 5));\nconsole.log(out.join());"],
  ["dynundef", "const a: any = () => {};\nconst f: () => void = a;\nconst v: any = f();\nconsole.log(v);"],
  ["handler-braces", "const hs: ((n: number) => void)[] = [];\nconst out: number[] = [];\nhs.push((n) => { out.push(n); });\nfor (const h of hs) h(4);\nconsole.log(out.join());"],
  ["promises", "const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));\nconst w = async (): Promise<void> => wait(1);\nawait w().then(() => { console.log('d'); });\nasync function main(): Promise<void> { await null; console.log('m'); }\nmain().catch(() => { process.exit(1); });"],
  ["listeners", `${ONCE}const c = () => { console.log(1); };\nem.on('x', c);\nem.on('x', () => { console.log(2); });\nem.emit('x', 5);\nawait new Promise<void>((resolve) => { resolve(); });`],
  ["ordinary", "const fail = (m: string): never => { throw new Error(m); };\ntry { fail('x'); } catch (e) { console.log((e as Error).message); }\nconst j = JSON.parse('{\"a\":1}') as { a: number; b?: string };\nconsole.log(j.a, j.b);\nclass Q<T> { items: T[] = []; push(t: T): void { this.items.push(t); } }\nnew Q<number>().push(1);\nlet cur: (() => void) | undefined;\ncur = () => { console.log('c'); };\ncur?.();"],
];

const STOP = "a dynamic function called where nothing is expected back ('=> void') returned a value, which tsinter would lose [SC1090]";

async function flagged(id: string, src: string): Promise<{ wasm: string; entry: string }> {
  return lowered(id, src, async (files, checker, mod, entry) => {
    const before = Buffer.from(emitWasmModule(deserializeModule(serializeModule(mod))));
    expect(voidLoss(files, checker, mod)).toBeNull();
    expect(mod.checksVoid).toBe(true);
    const kept = deserializeModule(serializeModule(mod));
    expect(kept).toEqual(mod);
    expect(validateModule(kept)).toEqual([]);
    const wasm = join(scratch, `${id}.wasm`);
    await writeFile(wasm, emitWasmModule(kept));
    // Without the flag the module has nothing of the check in it.
    expect(before.includes("which tsinter would lose")).toBe(false);
    return { wasm, entry };
  });
}

describe("with the run-time check on", () => {
  test.each(KEPT)("%s prints Node's", async (id, src) => {
    const { wasm, entry } = await flagged(`k-${id}`, src);
    expect((await runWasm(wasm)).stdout).toBe(nodeRun(entry).stdout);
  });

  test.each([
    ["dynfunc", "const a: any = () => 5;\nconst f: () => void = a;\nconst v: any = f();\nconsole.log(v);"],
    ["dynnull", "const a: any = () => null;\nconst f: () => void = a;\nconst v: any = f();\nconsole.log(v);"],
    ["dynparam", "const call = (f: () => void): unknown => f();\nconst a: any = call;\nconsole.log(a(() => 5));"],
    // L6: the overload says void, and what `f` returns is dynamic.
    ["overload-any", "function f(): void;\nfunction f(): any { return 5; }\nconst g = (): void => f();\nconst v: any = g();\nconsole.log(v);"],
  ])("%s stops by name (L5, L6)", async (id, src) => {
    const { wasm } = await flagged(`d-${id}`, src);
    const run = await runWasmToTrap(wasm);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain(STOP);
  });
});
