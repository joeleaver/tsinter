/* GH #1107: the types of a `declare module "@x/math"` block whose tsconfig
 * path leads to a file of the program count as the program's only where the
 * code can't load that file under the name (frontend/types/own-modules.ts,
 * "one point is stricter here"). Imports with a plain name are in
 * wasm-gh1107-type-only-paths.test.ts; here are the ways to load a module by
 * a name the code doesn't show. Each program runs in Node with the project's
 * loader (SEMANTICS.md S130), which does load the file. */
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { nativeRun, scratchDir } from "./top10-paperclip-rows.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = scratchDir("gh1107-requests");
const LANES = ["wasm", "wasm-native"] as const;
const LOADER = "file://" + join(import.meta.dirname, "../../../tests/real-apps-top10/harness/node-src-loader.mjs");
const NODE_TYPES = join(import.meta.dirname, "../../../tests/fixtures/node-types/node_modules");

interface Program {
  id: string;
  entry: "main.ts" | "main.cts";
  files: Record<string, string>;
  nodeTypes: boolean;
  /** What Node prints. */
  node: string;
}

/** A program that uses the block's types and goes on with `body`. */
const program = (id: string, body: string, node: string, o: { cts?: true; declares?: string; nodeTypes?: true; files?: Record<string, string> } = {}): Program => ({
  id, node: "1\n" + node, entry: o.cts ? "main.cts" : "main.ts", nodeTypes: o.nodeTypes === true,
  files: {
    "package.json": `{"type":"module"}`,
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, allowJs: true, paths: { "@x/math": ["./math.ts"] } } }),
    "api.d.ts": `declare module "@x/math" {\n  export interface Pt { x: number; y: number }\n  export function len(p: Pt): number;\n}\n`,
    "math.ts": `export const len = (p: { x: number; y: number }): number => p.x + p.y;\n`,
    [o.cts ? "main.cts" : "main.ts"]: `/// <reference path="./api.d.ts" />\n${o.cts ? `import type M = require("@x/math");` : `import type * as M from "@x/math";`}\n${o.declares ?? ""}const p: M.Pt = { x: 1, y: 2 };\nconsole.log(p.x);\n${body}`,
    ...o.files,
  },
});
/** Loads the file by `load`; were the load a throw, it would print "none". */
const tried = (load: string): string => `let m: any = null;\ntry { m = ${load}; } catch { m = null; }\nconsole.log(m === null ? "none" : m.len(p));\n`;
const REQUIRE = "declare const require: any;\n", MODULE = "declare const module: any;\n";
const inCts = (id: string, body: string, declares = REQUIRE, node = "3\n"): Program => program(id, body, node, { cts: true, declares });
/** The same in a JavaScript file of the program. */
const inCjs = (id: string, load: string, before = ""): Program => program(id, `import k from "./k.cjs";\nconsole.log(k.n);\n`, "3\n", {
  files: { "k.cjs": `${before}let n = 0;\ntry { n = ${load}.len({ x: 1, y: 2 }); } catch { n = -1; }\nexports.n = n;\n` },
});
const CREATE = `import { createRequire } from "node:module";\n`;

const REFUSED: Program[] = [
  inCts("TQ-01 a template", tried("require(`@x/math`)"), "declare function require(s: string): any;\n"),
  inCts("TQ-02 a computed name", tried(`require("@x/" + "math")`)),
  inCts("TQ-03 an alias", `const rq = require;\n${tried(`rq("@x/math")`)}`),
  inCts("TQ-04 parentheses", tried(`(require)("@x/math")`)),
  inCts("TQ-05 passed on", `const go = (r: any): any => r("@x/math");\n${tried("go(require)")}`),
  inCts("TQ-06 require.resolve", `let s = "";\ntry { s = require.resolve("@x/math"); } catch { s = "none"; }\nconsole.log(s.slice(-7));\n`, REQUIRE, "math.ts\n"),
  inCts("TQ-07 an optional call", tried(`require?.("@x/math")`)),
  inCts("TQ-08 require.call", tried(`require.call(null, "@x/math")`)),
  inCts("TQ-09 an assertion", tried(`(require as any)("@x/math")`)),
  inCts("TQ-10 a second argument", tried(`require("@x/math", 1)`)),
  inCts("TQ-11 a shorthand property", `const o = { require };\n${tried(`o.require("@x/math")`)}`),
  inCts("TQ-12 typeof", "console.log(typeof require);\n", REQUIRE, "function\n"),
  inCts("TQ-13 module.require", tried(`module.require("@x/math")`), MODULE),
  inCts("TQ-14 module under another name", `const mo = module;\n${tried(`mo.require("@x/math")`)}`, MODULE),
  inCts("TQ-18 a dotted name", `import rr = require.resolve;\nlet s = "";\ntry { s = rr("@x/math"); } catch { s = "none"; }\nconsole.log(s.slice(-7));\n`, "declare namespace require { const resolve: (s: string) => string; }\n", "math.ts\n"),
  // A `require` that the program declares is a throw here, whatever it loads.
  inCts("TQ-15 a declared require of another file", `let k: any = null;\ntry { k = require("./k.cjs"); } catch { k = null; }\nconsole.log(k === null ? "none" : "k");\n`, REQUIRE, "k\n"),
  inCts("TQ-16 a declared module.exports", `let s = "none";\ntry { module.exports = {}; s = "set"; } catch { s = "none"; }\nconsole.log(s);\n`, MODULE, "set\n"),
  inCjs("TQ-20 a template in a .cjs file", "require(`@x/math`)"),
  inCjs("TQ-21 an alias in a .cjs file", `rq("@x/math")`, "const rq = require;\n"),
  // (In CommonJS that `var` is the parameter Node gives the file.)
  inCjs("TQ-26 a var of that name at the top of a .cjs file", "require(`@x/math`)", "var require;\n"),
  inCjs("TQ-27 module of another member", `module["require"]("@x/math")`),
  inCjs("TQ-22 module.require in a .cjs file", `module.require("@x/math")`),
  inCjs("TQ-23 createRequire in a .cjs file", `createRequire(__filename)("@x/math")`, `const { createRequire } = require("node:module");\n`),
  program("TQ-24 createRequire", `${CREATE}const rq = createRequire(import.meta.url);\n${tried(`rq("@x/math")`)}`, "3\n", { nodeTypes: true }),
  program("TQ-25 createRequire called at once, of `module`", `import { createRequire } from "module";\n${tried("createRequire(import.meta.url)(`@x/math`)")}`, "3\n", { nodeTypes: true }),
];
for (const f of REFUSED) if (f.id.startsWith("TQ-15")) f.files["k.cjs"] = "exports.k = 1;\n";

/** What only looks like CommonJS's own, and its plain uses. */
const BUILT: Program[] = [
  program("TQ-30 a parameter named require", "const f = (require: (s: string) => number): number => require(`@x/math`);\nconsole.log(f((s) => s.length));\n", "7\n"),
  program("TQ-31 a const named require", "const require = (s: string): number => s.length;\nconst rq = require;\nconsole.log(require(`@x/math`), rq(\"abc\"));\n", "7 3\n"),
  program("TQ-32 a function named require, a const named module", "function require(s: string): number { return s.length; }\nconst module = { exports: 1, id: 2 };\nconsole.log([\"a\", \"bc\"].map(require).join(), module.id, { module }.module.exports);\n", "1,2 2 1\n"),
  program("TQ-33 members of that name", "interface T { require: number; module: string }\nconst t: T = { require: 1, module: \"m\" };\nt.require = 4;\nconst { require: r, module: q } = t;\nclass C { require(): number { return 7; } }\nconsole.log(t.require, r, q, new C().require());\n", "4 4 m 7\n"),
  program("TQ-29 a var in a function, exports of that name", `import { module as m2, require as r2 } from "./k.ts";\nfunction f(): number { var require = (s: string): number => s.length; return require(\`@x/math\`); }\nconsole.log(f(), m2, r2("ab"));\n`, "7 4 2\n", {
    files: { "k.ts": "const module = 4;\nfunction rq(s: string): number { return s.length; }\nfunction require(s: string): number { return rq(s); }\nexport { module, require };\n" },
  }),
  program("TQ-34 a type of that name", "interface module { a: number }\nconst t: module = { a: 5 };\nconsole.log(t.a);\n", "5\n"),
  inCts("TQ-35 only the type of it", "type Rq = typeof require;\nconst f = (r: Rq | null): boolean => r === null;\nconsole.log(f(null));\n", REQUIRE, "true\n"),
  program("TQ-36 plain requires and module.exports in .cjs files", `import k from "./k.cjs";\nconsole.log(k.n);\n`, "6\n", {
    files: { "k.cjs": `const { a } = require("./l.cjs");\nmodule.exports = { n: a };\n`, "l.cjs": "exports.a = 6;\n" },
  }),
  program("TQ-39 Node's types, a plain require that never runs", `function sep(): string { return require("node:path").sep; }\nconsole.log("end");\n`, "end\n", { nodeTypes: true }),
  program("TQ-37 a computed import() that never runs", "class C { async f(n: string): Promise<any> { return import(n); } }\nconsole.log(typeof C);\n", "function\n"),
];

/** What still loads a module by a name the code doesn't show ends the program
 * by name, inside a `try` too. That is why the types may count there: if one
 * of these ever gets a compiled form, they no longer may. */
const STOPS: [Program, string][] = [
  [program("TQ-40 a computed import() in a .js file", `import { go } from "./k.js";\n${tried(`await go("@x/math")`)}`, "3\n", { files: { "k.js": "export const go = (n) => import(n);\n" } }), "'import()'"],
  [program("TQ-41 import.meta.resolve", `let s = "";\ntry { s = import.meta.resolve("@x/math"); } catch { s = "none"; }\nconsole.log(s.slice(-7));\n`, "math.ts\n", { nodeTypes: true }), "import.meta.resolve(specifier)"],
  [inCts("TQ-42 process.mainModule", tried(`(process as any).mainModule.require("@x/math")`), "declare const process: any;\n"), "reading a standard global through globalThis"],
  [inCts("TQ-80 process.getBuiltinModule", tried(`(process as any).getBuiltinModule("node:module").createRequire((process as any).argv[1])("@x/math")`), "declare const process: any;\n"), "reading a standard global through globalThis"],
];

async function build(p: Program, backend: (typeof LANES)[number]): Promise<Awaited<ReturnType<typeof compile>>> {
  const dir = join(scratch, `${p.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir);
  for (const [name, text] of Object.entries(p.files)) writeFileSync(join(dir, name), text);
  if (p.nodeTypes) symlinkSync(NODE_TYPES, join(dir, "node_modules"));
  const entry = join(dir, p.entry);
  const node = spawnSync(process.execPath, ["--import", LOADER, entry], { encoding: "utf8", cwd: dirname(entry) });
  expect({ stdout: node.stdout, status: node.status }, `${p.id}: ${node.stderr}`).toEqual({ stdout: p.node, status: 0 });
  return compile(entry, { outPath: join(dir, "program"), outDir: dir, backend });
}
const said = (res: Awaited<ReturnType<typeof compile>>): string => res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n");

for (const backend of LANES) {
  describe(`loading a module by a name the code doesn't show (${backend})`, () => {
    for (const p of REFUSED) {
      test(`refused: ${p.id}`, async () => {
        const res = await build(p, backend);
        expect(res.ok).toBe(false);
        expect(said(res)).toContain("SC2011 values of type 'Pt'");
      }, 120_000);
    }
    for (const p of BUILT) {
      test(`built: ${p.id}`, async () => {
        const res = await build(p, backend);
        if (!res.ok) throw new Error(said(res));
        const got = backend === "wasm" ? await runWasm(res.binaryPath) : await nativeRun(res.binaryPath, []);
        expect({ stdout: String(got.stdout), exitCode: got.exitCode }).toEqual({ stdout: p.node, exitCode: 0 });
      }, 120_000);
    }
    for (const [p, stop] of STOPS) {
      test(`stops: ${p.id}`, async () => {
        const res = await build(p, backend);
        if (!res.ok) throw new Error(said(res));
        const got = backend === "wasm" ? { ...(await runWasmToTrap(res.binaryPath)), exitCode: 1 } : await nativeRun(res.binaryPath, []);
        expect({ stdout: String(got.stdout), exitCode: got.exitCode }).toEqual({ stdout: "1\n", exitCode: 1 });
        expect(String(got.stderr)).toContain(`tsinter: unsupported: ${stop}`);
      }, 120_000);
    }
  });
}
