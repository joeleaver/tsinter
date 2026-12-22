/* GH #946: a finally whose body holds another finally keeps the completion
 * it was entered with (a return, a thrown error, a returned promise) while
 * the inner one runs. Each outer completion is crossed with each inner
 * shape, beside a chain that logs its turns. */
import { describe, test } from "vitest";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("nested-finally");

const PRELUDE = `export {};
const out: string[] = []; const log = (s: string): void => { out.push(s); };
const msg = (e: unknown): string => e instanceof Error ? e.message : String(e);
async function ticks(n: number): Promise<void> { for (let i = 0; i < n; i++) { log("t" + i); await null; } }
async function run(id: string, f: () => Promise<string>): Promise<void> {
  out.length = 0; const t = ticks(24);
  try { log("v:" + await f()); } catch (e) { log("r:" + msg(e)); }
  await t; console.log(id + " " + out.join(" "));
}
function drive(id: string, f: () => string): void {
  out.length = 0; try { log("v:" + f()); } catch (e) { log("r:" + msg(e)); } console.log(id + " " + out.join(" "));
}
process.on("unhandledRejection", () => { log("unhandled"); });
async function ok(n: number): Promise<number> { await null; return n; }
async function bad(): Promise<number> { await null; throw new Error("bad"); }
async function save(fails: boolean): Promise<void> { await null; log("saved"); if (fails) throw new Error("save"); }
const anys: any[] = [ok(4), 5]; let open = 0;
`;

/** What the outer try does: its function's result type, then the statement. */
const OUTER: Record<string, [returns: string, stmt: string]> = {
  value: ["number", "return 1;"],
  text: ["string", "return 's' + open;"],
  promise: ["number", "return ok(2);"],
  rejected: ["number", "return bad();"],
  any: ["number", "return anys[0];"],
  anyNumber: ["number", "return anys[1];"],
  saved: ["void", "return save(false);"],
  saveFails: ["void", "return save(true);"],
  bare: ["void", "return;"],
  thrown: ["number", "throw new Error('lost');"],
  normal: ["number", "log('n');"],
};

/** The body of the outer finally; `A;` suspends, or logs. */
const INNER: Record<string, string> = {
  fin: "try { A; } finally { open++; log('i'); }",
  finAwaits: "try { log('b'); } finally { A; log('i'); }",
  caught: "try { A; throw new Error('x'); } catch { log('ic'); } finally { A; log('i'); }",
  three: "try { A; } finally { try { A; } finally { try { A; } finally { log('d'); } log('m'); } log('i'); }",
  loops: "for (const j of [1, 2]) { try { A; } finally { log('j' + j); } if (j === 2) break; }",
  throwsCaught: "try { try { A; } finally { if (open >= 0) throw new Error('it'); } } catch (e) { log('g' + msg(e)); }",
  throwsOut: "try { A; } finally { if (open >= 0) throw new Error('over'); }",
};

const PLACES: Record<string, (outer: string, inner: string) => string> = {
  finally: (o, i) => `try { ${o} } finally { ${i} log('o'); }`,
  "catch": (o, i) => `try { if (open >= 0) throw new Error('z'); } catch { ${o} } finally { ${i} }`,
  twice: (o, i) => `try { try { ${o} } finally { ${i} } } finally { ${i} }`,
  loop: (o, i) => `for (let q = 0; q < 2; q++) { try { if (q === 1) { ${o} } } finally { ${i} } }`,
};

const last = (returns: string): string => (returns === "void" ? "" : returns === "string" ? " return 'z';" : " return 0;");

function asyncRow(place: string): Row {
  let decls = "";
  let main = "";
  let n = 0;
  for (const [o, [returns, stmt]] of Object.entries(OUTER)) {
    for (const [i, inner] of Object.entries(INNER)) {
      const f = `f${n++}`;
      const suspend = n % 4 === 0 ? "log('a')" : "await null";
      const body = PLACES[place]!(stmt, inner.replaceAll("A;", `${suspend};`)) + last(returns);
      decls += n % 3 === 0 ? `const ${f} = async (): Promise<${returns}> => { ${body} };\n` : `async function ${f}(): Promise<${returns}> { ${body} }\n`;
      main += `await run("${o}.${i}", async () => { ${returns === "void" ? `await ${f}(); return "void";` : `return JSON.stringify(await ${f}());`} });\n`;
    }
  }
  return { id: `async-${place}`, files: { "main.ts": `${PRELUDE}${decls}async function main(): Promise<void> {\n${main}}\nawait main();\n` } };
}

/** The same over a sync generator, run to its end and left early by
 * `.return(v)`, once and twice, and by `.throw`. */
function generatorRow(): Row {
  let decls = "";
  let main = "";
  let n = 0;
  for (const [o, [returns, stmt]] of Object.entries(OUTER)) {
    if (returns === "void" || /ok|bad|anys/.test(stmt)) continue;
    for (const [i, inner] of Object.entries(INNER)) {
      const g = `g${n++}`;
      const body = PLACES[["finally", "catch", "twice", "loop"][n % 4]!]!(stmt, inner.replaceAll("A;", "yield 0;"));
      decls += `function* ${g}(): Generator<number, ${returns}, unknown> { try { yield 1; } finally { ${inner.replaceAll("A;", "yield 0;")} } ${body}${last(returns)} }\n`;
      const again = { end: "it.next()", ret: `c < 3 ? it.return(${returns === "string" ? "'R' + c" : "70 + c"}) : it.next()`, thr: "c === 1 ? it.throw(new Error('inj')) : it.next()" };
      for (const [how, step] of Object.entries(again)) {
        main += `drive("${o}.${i}.${how}", () => { const it = ${g}(); let r = it.next(); let c = 0; while (!r.done) { c++; log("y"); r = ${step}; } return JSON.stringify(r.value); });\n`;
      }
    }
  }
  return { id: "generators", files: { "main.ts": PRELUDE + decls + main } };
}

const PROGRAMS: Row[] = [
  {
    id: "issue-946",
    files: {
      "main.ts": `export {};
async function f(): Promise<number> { try { return 1; } finally { try { await null; } finally { console.log("inner"); } } }
console.log(await f());
async function g(): Promise<number> { try { throw new Error("lost"); } finally { try { await null; } finally { console.log("inner"); } } }
try { console.log("value", await g()); } catch (e) { console.log("caught", (e as Error).message); }
`,
    },
  },
  {
    id: "returned-promise",
    files: {
      "main.ts": `export {};
let open = 1; const wait = (): Promise<void> => new Promise((r) => { setTimeout(r, 1); });
async function save(fails: boolean): Promise<void> { await wait(); console.log("saved"); if (fails) throw new Error("full"); }
async function job(fails: boolean): Promise<void> { try { return save(fails); } finally { try { await null; } finally { open += 0; } } }
await job(false); console.log("done");
try { await job(true); } catch (e) { console.log("caught", (e as Error).message); }
`,
    },
  },
  {
    id: "recursion-and-injected-returns",
    files: {
      "main.ts": `export {};
async function rec(k: number): Promise<number> { try { if (k === 2) throw new Error("deep"); return k; } finally { try { if (k < 1) await rec(k + 1).then((v) => { console.log("r" + v); }); else await null; } finally { console.log("u" + k); } } }
console.log(await rec(0)); try { await rec(2); } catch (e) { console.log("caught", (e as Error).message); }
const yes = [true];
function* g(): Generator<number, number, unknown> { try { yield 1; } finally { try { try { yield 2; } finally { if (yes[0]) throw new Error("i"); } } catch { console.log("c"); } finally { console.log("f"); } } return 0; }
const a = g(); a.next(); a.return(5); console.log(JSON.stringify(a.return(6)));
const b = g(); b.next(); b.return(5); console.log(JSON.stringify(b.next()));
`,
    },
  },
];

describe("a finally keeps its completion across a finally in its body (GH #946)", () => {
  for (const r of [...PROGRAMS, ...Object.keys(PLACES).map(asyncRow), generatorRow()]) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});
