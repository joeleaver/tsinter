/* GH #46: `return p` of a promise inside a try leaves the try with the
 * promise: the finally blocks run at once, no catch sees its rejection, and
 * the function's promise adopts it afterwards. Every case runs beside a
 * chain that logs its turns (`t0 t1 ...`), so a finally or a settlement a
 * turn early or late changes the output. */
import { describe, expect, test } from "vitest";
import { checkRow, type Row, runCrash, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("return-promise-in-try");

const PRELUDE = `export {};
const out: string[] = []; const log = (s: string): void => { out.push(s); };
async function ticks(n: number): Promise<void> { for (let i = 0; i < n; i++) { log("t" + i); await null; } }
const wait = (): Promise<void> => new Promise((r) => { setTimeout(r, 8); });
async function run(name: string, f: () => Promise<string>): Promise<void> {
  out.length = 0; const t = ticks(12);
  try { log("v:" + await f()); } catch (e) { log("r:" + msg(e)); }
  log("end"); await t; await wait(); console.log(name + " " + out.join(" "));
}
const msg = (e: unknown): string => e instanceof Error ? e.message : String(e);
async function bad(): Promise<number> { throw new Error("boom"); }
async function slow(n: number): Promise<number> { await null; await null; log("settled"); return n; }
async function slowBad(): Promise<number> { await null; await null; log("failed"); throw new Error("late"); }
const timed = (n: number): Promise<number> => new Promise((r) => { setTimeout(() => { log("fired"); r(n); }, 2); });
const timedBad = (): Promise<number> => new Promise((_, j) => { setTimeout(() => { log("fired"); j(new Error("tb")); }, 2); });
/** Fulfilled, rejected, and settling later either way. */
const mk = (k: number): Promise<number> => k === 0 ? Promise.resolve(7) : k === 1 ? bad() : k === 2 ? slow(8) : k === 3 ? slowBad() : k === 4 ? timed(9) : timedBad();
async function given<T>(k: number, v: T): Promise<T> { await null; if (k === 1) throw new Error("given"); return v; }
`;

type Case = [name: string, returns: string, body: string, show?: string];

/** One program: an async function of `k` for each body, run for each `k`. */
const row = (id: string, ks: number[], cases: Case[], decls = ""): Row => ({
  id,
  files: {
    "main.ts": `${PRELUDE}${decls}${cases.map(([name, returns, body]) => `async function ${name}(k: number): Promise<${returns}> { ${body} }\n`).join("")}
for (const k of [${ks.join(", ")}]) {
${cases.map(([name, , , show]) => `  await run("${name}" + k, async () => { const v = await ${name}(k); return ${show ?? "String(v)"}; });\n`).join("")}}
`,
  },
});

const EVERY = [0, 1, 2, 3, 4, 5];

const PLACES: Case[] = [
  ["tc", "number", "try { return mk(k); } catch (e) { log('c:' + msg(e)); return -1; }"],
  ["tf", "number", "try { return mk(k); } finally { log('f'); }"],
  ["tcf", "number", "try { return mk(k); } catch (e) { log('c:' + msg(e)); return -1; } finally { log('f'); }"],
  ["finAwaits", "number", "try { return mk(k); } catch { log('c'); return -1; } finally { log('f1'); await null; await null; log('f2'); }"],
  ["finThrows", "number", "try { return Promise.resolve(1); } finally { mk(k).catch(() => {}); if (k < 9) throw new Error('fin'); }"],
  ["awaited", "number", "try { return await mk(k); } catch (e) { log('c:' + msg(e)); return -1; } finally { log('f'); }"],
  ["afterAwait", "number", "try { await null; return mk(k); } catch { log('c'); return -1; } finally { log('f'); }"],
  ["inCatch", "number", "try { throw new Error('x'); } catch { return mk(k); }"],
  ["inCatchFin", "number", "try { throw new Error('x'); } catch { return mk(k); } finally { log('f'); await null; }"],
  ["held", "number", "try { const p = mk(k); return p; } catch { return -1; } finally { log('f'); }"],
];

const NESTED: Case[] = [
  ["both", "number", "try { try { return mk(k); } catch { log('ic'); return -1; } finally { log('if'); } } catch { log('oc'); return -2; } finally { log('of'); }"],
  ["finsAwait", "number", "try { try { return mk(k); } finally { await null; log('if'); } } catch { log('oc'); return -2; } finally { await null; log('of'); }"],
  ["overridden", "number", "try { try { return Promise.resolve(3); } finally { if (k < 9) throw new Error('q'); } } catch { return mk(k); } finally { log('of'); }"],
  ["innerCatch", "number", "try { try { throw new Error('a'); } catch { return mk(k); } } catch { log('oc'); return -2; }"],
];

const JUMPS: Case[] = [
  ["loopFin", "number", "for (let i = 0; i < 3; i++) { try { if (i === 1) return mk(k); log('i' + i); } catch { log('c'); } finally { log('f' + i); } } return -4;"],
  ["loopContinue", "number", "for (let i = 0; i < 3; i++) { try { if (i === 2) return mk(k); if (i === 0) continue; await null; } catch { log('c'); break; } } return -4;"],
  ["whileFin", "number", "let i = 0; while (true) { try { i++; if (i > 2) return mk(k); } catch { log('c'); } finally { await null; log('f' + i); } }"],
  ["forOf", "number", "try { for (const x of [1, 2, 3]) { if (x === 2) return mk(k); } } catch { log('c'); } finally { log('f'); } return -4;"],
  ["switched", "number", "try { switch (k < 9 ? 1 : 0) { case 0: return 5; case 1: return mk(k); default: return 6; } } catch { log('c'); return -1; } finally { log('f'); }"],
  ["labels", "number", "a: for (const x of [1, 2]) { for (const y of [1, 2]) { try { if (y === 1) continue a; } catch { break a; } } } b: { try { if (k > 8) break b; return mk(k); } catch { log('c'); } } return -6;"],
];

/** `ret` in a try with a catch alone, and with a finally that awaits. */
const inBoth = (name: string, returns: string, ret: string, other: string, show?: string): Case[] => [
  [`${name}C`, returns, `try { ${ret} } catch { log('c'); return ${other}; }`, show],
  [`${name}F`, returns, `try { ${ret} } finally { log('f1'); await null; log('f2'); }`, show],
];

const VALUES = row(
  "values",
  [0, 1, 2],
  [
    ...inBoth("plain", "number", "return k;", "-1"),
    ...inBoth("missing", "number", "return gaps[k]!;", "-1"),
    ...inBoth("fromAny", "number", "return anys[k];", "-1"),
    ...inBoth("asAny", "number", "return mk(k) as any;", "-1"),
    ...inBoth("intoAny", "any", "return mk(k);", "-1"),
    ...inBoth("anyBoth", "any", "return anys[k];", "-1"),
    ...inBoth("orUndefined", "string | undefined", "return given(k, 'a');", "undefined"),
    ...inBoth("orString", "string | number", "return given(k, 4);", "'z'"),
    ...inBoth("upcast", "Animal", "return given<Hound>(k, new Hound(3));", "new Animal(0)", "String(v.n)"),
    ...inBoth("widened", "(string | number)[]", "return given<number[]>(k, [1, 2]);", "[]", "JSON.stringify(v)"),
    ...inBoth("same", "{ a: number }", "return given(k, rec);", "{ a: 0 }", "String(v === rec)"),
    ...inBoth("argument", "number", "return slow(await mk(k));", "-1"),
    ...inBoth("either", "number", "return k ? mk(k) : slow(2);", "-1"),
    ...inBoth("fresh", "number", "return new Promise<number>((r, j) => { if (k) j(new Error('np')); else r(3); });", "-1"),
    ...inBoth("nothing", "void", "return none(k);", "", "typeof v"),
    ...inBoth("called", "void", "return log('call');", "", "typeof v"),
  ].map(([name, returns, body, show]): Case => [name, returns, body.replace("return ;", "return;"), show]),
  `class Animal { n: number; constructor(n: number) { this.n = n; } }
class Hound extends Animal { bark(): string { return "w"; } }
const gaps: Promise<number>[] = []; const anys: any[] = [mk(2), 5, mk(0)]; const rec = { a: 1 };
async function none(k: number): Promise<void> { await null; if (k === 1) throw new Error("none"); log("done"); }
`,
);

const FORMS: Row = {
  id: "forms",
  files: {
    "main.ts": `${PRELUDE}
const arrow = async (k: number): Promise<number> => { try { return mk(k); } catch { return -1; } finally { log("f"); } };
class M {
  base = 1;
  async m(k: number): Promise<number> { try { return this.plus(k); } catch { return -1; } finally { this.base++; log("f" + this.base); } }
  async plus(k: number): Promise<number> { return this.base + await mk(k); }
  static async s(k: number): Promise<number> { try { return mk(k); } catch { return -1; } }
}
async function captured(k: number): Promise<number> { let n = 0; const up = (): void => { n++; }; try { up(); return slow(n); } finally { up(); log("n" + n); } }
async function twice(k: number): Promise<number> { try { if (k === 0) return mk(2); return mk(k); } catch { return -1; } finally { log("f"); } }
const m = new M();
for (const k of [0, 1, 2, 3]) {
  await run("arrow" + k, async () => String(await arrow(k)));
  await run("method" + k, async () => String(await m.m(k)));
  await run("static" + k, async () => String(await M.s(k)));
  await run("captured" + k, async () => String(await captured(k)));
  await run("twice" + k, async () => String(await twice(k)));
}
`,
  },
};

/** A thenable has its `then` called once the finally blocks ran. */
const THENABLES = row("thenables", [0, 1], [
  ["alone", "number", "try { return like(k); } catch { log('c'); return -1; }"],
  ["finAwaitsThen", "number", "try { return like(k); } catch { log('c'); return -1; } finally { log('f1'); await null; log('f2'); }"],
  ["nestedThen", "number", "try { try { return like(k); } finally { log('if'); } } catch { log('c'); return mk(0); } finally { log('of'); }"],
  ["orPromise", "number", "try { if (k === 1) return like(k); return mk(2); } finally { log('f'); }"],
], `const like = (k: number): PromiseLike<number> => { const t: PromiseLike<number> = { then(done, failed) { log("then" + k); const p: Promise<number> = k === 1 ? Promise.reject(new Error("th")) : Promise.resolve(k); return p.then(done, failed); } }; return t; };
`);

const ROWS: Row[] = [row("places", EVERY, PLACES), row("nested", EVERY, NESTED), row("jumps", EVERY, JUMPS), VALUES, FORMS, THENABLES];

describe("a promise returned inside a try is adopted outside it (GH #46)", () => {
  for (const r of ROWS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});

/** Programs an unhandled rejection ends: `f`'s body, then what calls it. */
const CRASHES: [id: string, body: string, call: string][] = [
  ["returned", "try { return bad(); } catch { console.log('c'); return 1; } finally { console.log('f'); }", "void f();"],
  ["dropped by a throw", "try { return bad(); } finally { if (n === 0) throw new Error('fin'); }", "f().catch((e) => { console.log('r'); });"],
  ["before a slow finally ends", "try { return bad(); } finally { await wait(); console.log('f'); }", "f().catch((e) => { console.log('r'); });"],
  ["at the top level", "try { return bad(); } catch { return 1; }", "console.log(await f());"],
];

describe("its rejection is unhandled where Node's is (GH #46)", () => {
  for (const [id, body, call] of CRASHES) {
    test(id, async () => {
      const main = `${PRELUDE}async function f(n: number = 0): Promise<number> { ${body} }\nsetTimeout(() => { console.log("timer"); }, 1);\n${call}\n`;
      for (const backend of ["wasm", "wasm-native"] as const) {
        const { node, got } = await runCrash(scratch, { id: `crash-${id.replaceAll(" ", "-")}`, files: { "main.ts": main } }, backend);
        expect(node.exitCode).toBe(1);
        expect({ stdout: got.stdout, exitCode: got.exitCode }).toEqual({ stdout: node.stdout, exitCode: 1 });
        expect(got.stderr).toContain("Unhandled promise rejection: Error: boom");
      }
    });
  }
});
