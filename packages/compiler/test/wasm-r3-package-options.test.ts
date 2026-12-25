/* R3: per-package compiler options (SEMANTICS.md S136). Each file is
 * checked under its NEAREST tsconfig's adopted options, the way its own
 * package's tsc (and the dev-runner loader) reads it; the whole program
 * still lowers under one program. Rows on synthetic multi-package trees:
 * running rows match Node on both WasmGC lanes; refusing rows name their
 * reason on both lanes. */
import { describe, test } from "vitest";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("r3-pkgopts");
const cfg = (compilerOptions: Record<string, unknown>): string => JSON.stringify({ compilerOptions: { skipLibCheck: true, ...compilerOptions } });

/** The entry's package is stricter than the library's. */
const STRICT_APP = cfg({ strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, noUnusedLocals: true });
const LAX_LIB = cfg({ strict: true });

/* Declarations spread over two files (issue #1004). For overloads tsc tries
 * the later file's first, and ReturnType of the merged interface answers the
 * later file's too. */
const listing = (files: string[], options: Record<string, unknown> = {}): string =>
  JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true, ...options }, files });
const OTHER = { noUnusedLocals: true };
const GENERAL = "declare function ask<K extends string>(q: { kind: K }): { index: number };";
const SPECIAL = 'declare function ask(q: { kind: "one" }): { surface: number };';
const ASK_LIB = 'export const answer = (): number => ask({ kind: "one" }).surface;';
const ASK_MAIN = 'import { answer } from "./lib/lib.ts";\nconsole.log(typeof answer);';
const IGENERAL = "interface Ask { (q: string): { index: number } }";
const ISPECIAL = "interface Ask { (q: number): { surface: number } }";

/** A library checked again in its own order, beside another of its files. */
const besideCheckedAgain = (list: string, libOptions: Record<string, unknown> = {}): Row["files"] => ({
  "tsconfig.json": listing(["general.d.ts", "lib/special.d.ts", "main.ts"]),
  "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "lib.ts", "list.ts"], { ...OTHER, ...libOptions }),
  "general.d.ts": GENERAL,
  "lib/special.d.ts": SPECIAL,
  "lib/lib.ts": ASK_LIB,
  "lib/list.ts": list,
  "main.ts": `${ASK_MAIN}\nimport { list } from "./lib/list.ts";\nconsole.log(list(3));`,
});

const RUNS: Row[] = [
  {
    id: "R3-01 a library valid under its own looser tsconfig compiles inside a stricter app",
    nodeTypes: false,
    files: {
      "tsconfig.json": STRICT_APP,
      "lib/tsconfig.json": LAX_LIB,
      "lib/first.ts": `const xs = [1, 2, 3];
const unused = 0;
export const first: number = xs[0];
export interface Opts { label?: string }
export const opts: Opts = { label: undefined };`,
      "main.ts": `import { first, opts } from "./lib/first.ts";
console.log(first, opts.label === undefined, "label" in opts);`,
    },
  },
  {
    id: "R3-02 a stricter library inside a looser app: its own knobs apply to its files only",
    nodeTypes: false,
    files: {
      "tsconfig.json": LAX_LIB,
      "lib/tsconfig.json": STRICT_APP,
      "lib/sum.ts": `export function sum(xs: readonly number[]): number {
  let t = 0;
  for (const x of xs) t += x;
  return t;
}`,
      "main.ts": `import { sum } from "./lib/sum.ts";
const xs = [4, 5];
const unusedHere = 1;
const second: number = xs[1];
console.log(sum(xs), second);`,
    },
  },
  {
    id: "R3-03 a type-shaping difference in a file only reached through a type import does not refuse",
    nodeTypes: false,
    files: {
      "tsconfig.json": cfg({ strict: true }),
      "lib/tsconfig.json": cfg({ strict: true, strictFunctionTypes: false }),
      "lib/handler.ts": `export type Handler = (x: string | number) => string;
export const handler: Handler = (x: string) => x.toUpperCase();`,
      "main.ts": `import type { Handler } from "./lib/handler.ts";
const h: Handler = (x) => String(x);
console.log(h(3), h("a"));`,
    },
  },
  {
    id: "R3-04 legacy-decorated code reached only through a type import (n8n's @n8n/config shape)",
    nodeTypes: false,
    files: {
      "tsconfig.json": cfg({ strict: true }),
      "config/tsconfig.json": cfg({ strict: true, experimentalDecorators: true, emitDecoratorMetadata: true, strictPropertyInitialization: false }),
      "config/index.ts": `export const Env = (name: string): PropertyDecorator => (_target: object, _key: string | symbol) => {
  void name;
};
export const Config: ClassDecorator = (_c: Function) => {};
@Config
export class LoggingConfig {
  @Env("N8N_LOG_LEVEL")
  level: string = "info";
}
export type LogScope = "concurrency" | "pubsub";`,
      "main.ts": `import type { LogScope } from "./config/index.ts";
const scopes: LogScope[] = ["pubsub", "concurrency"];
console.log(scopes.join(","));`,
    },
  },
  {
    id: "R3-05 a library's check world sees the entry's included declaration files",
    nodeTypes: false,
    files: {
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true }, include: ["global.d.ts", "main.ts"] }),
      "global.d.ts": "type Mode = \"fast\" | \"slow\";",
      "lib/tsconfig.json": cfg({ strict: true, noImplicitReturns: true }),
      "lib/w.ts": "export function mode(fast: boolean): Mode { return fast ? \"fast\" : \"slow\"; }",
      "main.ts": `import { mode } from "./lib/w.ts";
console.log(mode(true), mode(false));`,
    },
  },
  {
    id: "R3-06 scriptc's own tighter lib (JSON.parse: unknown) is not a package typing difference",
    nodeTypes: false,
    files: {
      "tsconfig.json": cfg({ strict: true }),
      "lib/tsconfig.json": cfg({ strict: true, strictFunctionTypes: false }),
      "lib/parse.ts": `export function parse(s: string): { a: number } {
  return JSON.parse(s);
}`,
      "main.ts": `import { parse } from "./lib/parse.ts";
console.log(parse('{"a":1}').a);`,
    },
  },
  {
    id: "R3-07 each package is checked under its own lib (n8n's @n8n/tournament: no DOM in its lib)",
    files: {
      "tsconfig.json": cfg({ strict: true, lib: ["es2022", "dom"] }),
      "lib/tsconfig.json": cfg({ strict: true, lib: ["es2019"] }),
      "lib/types.ts": `// @ts-expect-error no DOM in this package's lib
export type Host = HTMLElement | null;
export type Mode = "fast" | "slow";`,
      "main.ts": `import type { Mode } from "./lib/types.ts";
const m: Mode = "fast";
console.log(m);`,
    },
  },
  {
    id: "R3-21 overloads across declaration files resolve in the order the library's tsconfig lists them",
    nodeTypes: false,
    files: {
      "tsconfig.json": listing(["general.d.ts", "lib/special.d.ts", "main.ts"]),
      "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "lib.ts"], OTHER),
      "general.d.ts": GENERAL,
      "lib/special.d.ts": SPECIAL,
      "lib/lib.ts": ASK_LIB,
      "main.ts": ASK_MAIN,
    },
  },
  {
    id: "R3-22 a declaration file only the entry's tsconfig includes does not win over the library's own",
    nodeTypes: false,
    files: {
      "tsconfig.json": cfg({ strict: true }),
      "lib/tsconfig.json": cfg({ strict: true, ...OTHER }),
      "general.d.ts": GENERAL,
      "lib/special.d.ts": SPECIAL,
      "lib/lib.ts": ASK_LIB,
      "main.ts": ASK_MAIN,
    },
  },
  {
    id: "R3-23 an interface merged across declaration files, with a value of the type it gives",
    files: {
      "tsconfig.json": listing(["general.d.ts", "lib/special.d.ts", "main.ts"]),
      "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "lib.ts"], OTHER),
      "general.d.ts": IGENERAL,
      "lib/special.d.ts": ISPECIAL,
      "lib/lib.ts": "const r: ReturnType<Ask> = { surface: 7 };\nexport const answer = (): number => r.surface;",
      "main.ts": 'import { answer } from "./lib/lib.ts";\nconsole.log(answer());',
    },
  },
  {
    id: "R3-24 the entry's own files are checked in the order its tsconfig lists the declarations",
    nodeTypes: false,
    files: {
      "tsconfig.json": listing(["lib/special.d.ts", "general.d.ts", "main.ts"]),
      "lib/tsconfig.json": listing(["lib.ts"], OTHER),
      "general.d.ts": ISPECIAL,
      "lib/special.d.ts": IGENERAL,
      "lib/lib.ts": "export const one = 1;",
      "main.ts": 'import { one } from "./lib/lib.ts";\nconst r: ReturnType<Ask> = { surface: 5 };\nconsole.log(one, r.surface);',
    },
  },
  {
    id: "R3-25 modules checked in the order the library's tsconfig lists them still run in import order",
    nodeTypes: false,
    files: {
      "tsconfig.json": listing(["general.d.ts", "lib/special.d.ts", "main.ts"]),
      "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "a.ts", "lib.ts"], OTHER),
      "general.d.ts": IGENERAL,
      "lib/special.d.ts": ISPECIAL,
      "lib/a.ts": 'console.log("a");\nexport {};',
      "lib/b.ts": 'console.log("b");\nexport const b = 1;',
      "lib/lib.ts": `import { b } from "./b.ts";
import "./a.ts";
console.log("lib");
const r: ReturnType<Ask> = { surface: b };
export const answer = (): number => r.surface;`,
      "main.ts": 'import { answer } from "./lib/lib.ts";\nconsole.log("main", answer());',
    },
  },
  {
    id: "R3-26 a library's types package installed beside it is found in the listed order too",
    nodeTypes: false,
    files: {
      "tsconfig.json": listing(["general.d.ts", "lib/special.d.ts", "main.ts"]),
      "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "lib.ts"], { ...OTHER, types: ["pk"] }),
      "lib/node_modules/pk/package.json": '{"name":"pk","types":"index.d.ts"}',
      "lib/node_modules/pk/index.d.ts": "type FromPk = number;",
      "general.d.ts": GENERAL,
      "lib/special.d.ts": SPECIAL,
      "lib/lib.ts": ASK_LIB.replace("number", "FromPk"),
      "main.ts": ASK_MAIN,
    },
  },
  {
    id: "R3-27 a library its own tsc refuses, valid with its own declarations first, still compiles",
    nodeTypes: false,
    files: {
      "tsconfig.json": listing(["lib/special.d.ts", "general.d.ts", "main.ts"]),
      "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "lib.ts"], OTHER),
      "general.d.ts": IGENERAL,
      "lib/special.d.ts": ISPECIAL,
      "lib/lib.ts": "const r: ReturnType<Ask> = { index: 7 };\nexport const answer = (): number => r.index;",
      "main.ts": 'import { answer } from "./lib/lib.ts";\nconsole.log(answer());',
    },
  },
  {
    id: "R3-28 a var the library and the entry declare differently: the library's own still types its files",
    nodeTypes: false,
    files: {
      "tsconfig.json": listing(["general.d.ts", "lib/special.d.ts", "main.ts"]),
      "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "lib.ts"], OTHER),
      "general.d.ts": "declare var X: { a: number };",
      "lib/special.d.ts": "declare var X: { b: number };",
      "lib/lib.ts": "export const answer = (): number => X.b;",
      "main.ts": ASK_MAIN,
    },
  },
  {
    id: "R3-33 beside a library checked again, arrays without a type are typed by their pushes (issue #1044)",
    nodeTypes: false,
    files: besideCheckedAgain(`const size = (xs: readonly number[]): number => xs.length;
export const list = (n: number): string[] => {
  const indices = [];
  const names = [];
  for (let i = 0; i < n; i++) {
    indices.push(i);
    names.push("k" + i);
  }
  console.log(indices, indices[1]! + 1, size(indices), names[0]!.toUpperCase());
  return names;
};`),
  },
  {
    id: "R3-34 beside a library checked again, a variable that starts as null is typed by its writes (issue #1044)",
    nodeTypes: false,
    files: besideCheckedAgain(`export const list = (n: number): number => {
  let best = null;
  for (let i = 0; i < n; i++) if (best === null || i > best.at) best = { at: i };
  return best === null ? -1 : best.at;
};`),
  },
  {
    id: "R3-35 without a refusal the first lowering program stays: what only it compiles still does",
    nodeTypes: false,
    files: {
      "tsconfig.json": cfg({ strict: true }),
      "lib/tsconfig.json": cfg({ strict: true, ...OTHER }),
      "lib/l.ts": `interface Box { n: number; tags: string[] }
const show = (b: Box | null): number => (b === null ? 0 : b.n);
export const run = (xs: number[]): void => {
  const a = [];
  a.push(...xs);
  const o = { a, b: 2 };
  o.a.push(5);
  console.log(JSON.stringify(o), Math.max(...a));
  let p = null;
  const q: { p: Box | null } = { p };
  console.log(show(p), q);
};
export const none = () => { let u; return u; };`,
      "main.ts": 'import { none, run } from "./lib/l.ts";\nrun([1, 7]);\nconsole.log(none());',
    },
  },
];

const LEGACY = cfg({ strict: true, experimentalDecorators: true, emitDecoratorMetadata: true });
const legacyRow = (id: string, cls: string, where: "entry" | "lib"): Row =>
  where === "entry"
    ? { id, nodeTypes: false, files: { "tsconfig.json": LEGACY, "main.ts": `${cls}\nconsole.log(typeof C);` } }
    : {
        id,
        nodeTypes: false,
        files: {
          "tsconfig.json": cfg({ strict: true }),
          "lib/tsconfig.json": LEGACY,
          "lib/c.ts": `${cls}\nexport { C };`,
          "main.ts": `import { C } from "./lib/c.ts";\nconsole.log(typeof C);`,
        },
      };

const REFUSES: { row: Row; expected: string; absent?: string }[] = [
  {
    row: {
      id: "R3-10 the app's own errors still gate under its own knobs",
      nodeTypes: false,
      files: {
        "tsconfig.json": STRICT_APP,
        "lib/tsconfig.json": LAX_LIB,
        "lib/one.ts": "export const one = 1;",
        "main.ts": `import { one } from "./lib/one.ts";
const xs = [one];
const n: number = xs[0];
console.log(n);`,
      },
    },
    expected: "Type 'number | undefined' is not assignable to type 'number'.",
  },
  {
    row: {
      id: "R3-11 a library's own stricter knob gates its files",
      nodeTypes: false,
      files: {
        "tsconfig.json": LAX_LIB,
        "lib/tsconfig.json": cfg({ strict: true, noImplicitReturns: true }),
        "lib/pick.ts": `export function pick(b: boolean): number | undefined {
  if (b) return 1;
}`,
        "main.ts": `import { pick } from "./lib/pick.ts";
console.log(pick(true));`,
      },
    },
    expected: "Not all code paths return a value.",
  },
  {
    row: {
      id: "R3-12 a type-shaping difference in a file Node evaluates refuses by name (SC0006)",
      nodeTypes: false,
      files: {
        "tsconfig.json": cfg({ strict: true }),
        "lib/tsconfig.json": cfg({ strict: true, strictFunctionTypes: false }),
        "lib/handler.ts": `export type Handler = (x: string | number) => string;
export const handler: Handler = (x: string) => x.toUpperCase();`,
        "main.ts": `import { handler } from "./lib/handler.ts";
console.log(handler("a"));`,
      },
    },
    expected: "SC0006 this code type-checks under its own package's tsconfig",
  },
  {
    row: legacyRow("R3-13 a legacy class decorator refuses (the effect-only shape TC39 lowering would mis-order)", `function register(_c: Function): void {}
@register
class C {
  static n = 1;
}`, "entry"),
    expected: "legacy decorators (this file's tsconfig enables experimentalDecorators",
  },
  {
    row: legacyRow("R3-14 a legacy method decorator refuses", `function log(_t: object, _k: string | symbol, d: PropertyDescriptor): PropertyDescriptor { return d; }
class C {
  @log
  run(): number { return 1; }
}`, "lib"),
    expected: "legacy decorators (this file's tsconfig enables experimentalDecorators",
  },
  {
    row: legacyRow("R3-15 a legacy accessor decorator refuses", `function ro(_t: object, _k: string | symbol, d: PropertyDescriptor): void { d.configurable = false; }
class C {
  #v = 1;
  @ro
  get v(): number { return this.#v; }
}`, "lib"),
    expected: "legacy decorators (this file's tsconfig enables experimentalDecorators",
  },
  {
    row: legacyRow("R3-16 a legacy property decorator refuses", `const Env = (_name: string): PropertyDecorator => () => {};
class C {
  @Env("PORT")
  port: number = 0;
}`, "entry"),
    expected: "legacy decorators (this file's tsconfig enables experimentalDecorators",
  },
  {
    row: legacyRow("R3-17 a legacy parameter decorator refuses", `function inject(_t: object, _k: string | symbol | undefined, _i: number): void {}
class C {
  constructor(@inject readonly port: number) {}
}`, "lib"),
    expected: "legacy decorators (this file's tsconfig enables experimentalDecorators",
  },
  {
    row: legacyRow("R3-18 a class whose only decorators are parameter decorators refuses even when nothing references it", `function inject(_t: object, _k: string | symbol | undefined, _i: number): void {}
class Unused {
  constructor(@inject readonly port: number) {}
}
class C {}`, "entry"),
    expected: "legacy decorators (this file's tsconfig enables experimentalDecorators",
  },
  {
    row: {
      id: "R3-19 legacy decorators are found under a package tsconfig when the entry has none",
      nodeTypes: false,
      noTsconfig: true,
      files: {
        "lib/tsconfig.json": LEGACY,
        "lib/c.ts": `function reg(_c: Function): void {}
@reg
export class C {
  static x = 1;
}`,
        "main.ts": `import { C } from "./lib/c.ts";
console.log(C.x);`,
      },
    },
    expected: "legacy decorators (this file's tsconfig enables experimentalDecorators",
  },
  {
    row: {
      id: "R3-20 an explicit allowUnreachableCode: false in a library is that library's own error",
      nodeTypes: false,
      files: {
        "tsconfig.json": cfg({ strict: true }),
        "lib/tsconfig.json": cfg({ strict: true, allowUnreachableCode: false }),
        "lib/f.ts": `export function f(): number {
  return 1;
  console.log("never");
}`,
        "main.ts": `import { f } from "./lib/f.ts";
console.log(f());`,
      },
    },
    expected: "Unreachable code detected.",
  },
  {
    row: {
      id: "R3-29 a site that holds only in the library's declaration order, not the entry's, refuses by name (SC0006)",
      nodeTypes: false,
      files: {
        "tsconfig.json": listing(["lib/special.d.ts", "general.d.ts", "main.ts"]),
        "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "lib.ts"], OTHER),
        "general.d.ts": GENERAL,
        "lib/special.d.ts": SPECIAL,
        "lib/lib.ts": ASK_LIB,
        "main.ts": ASK_MAIN,
      },
    },
    expected: "SC0006 this code type-checks under its own package's tsconfig",
  },
  {
    row: {
      id: "R3-31 the entry's order gives a value another type at another place than the first check's error (SC0006)",
      nodeTypes: false,
      files: {
        "tsconfig.json": listing(["r1.d.ts", "r2.d.ts", "lib/c.d.ts", "main.ts"]),
        "lib/tsconfig.json": listing(["c.d.ts", "../r2.d.ts", "../r1.d.ts", "lib.ts"], OTHER),
        "r1.d.ts": "interface Ask { (q: string): { surface?: number } }",
        "r2.d.ts": "interface Ask { (q: string): unknown }",
        "lib/c.d.ts": "interface Ask { (q: string): { surface: number } }",
        "lib/lib.ts": `const g = (): { surface?: number } => ({});
const u = (x: { surface?: number }): string => (x.surface === undefined ? "U" : "N");
export const go = (): void => {
  const r: ReturnType<Ask> = g();
  u(r); console.log(JSON.stringify(Object.keys(r)), "surface" in r);
};`,
        "main.ts": `import { go } from "./lib/lib.ts"; go();`,
      },
    },
    expected: "SC0006 this code type-checks under its own package's tsconfig",
  },
  {
    row: {
      id: "R3-32 beside a library checked again, a file that only its first order accepts is not lowered in the entry's (SC0006)",
      nodeTypes: false,
      files: {
        "tsconfig.json": listing(["general.d.ts", "lib/special.d.ts", "other/special.d.ts", "main.ts"]),
        "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "lib.ts"], OTHER),
        "other/tsconfig.json": listing(["special.d.ts", "../general.d.ts", "other.ts"], OTHER),
        "general.d.ts": `${GENERAL}
interface Tell { (q: string): { index?: number } }`,
        "lib/special.d.ts": SPECIAL,
        "lib/lib.ts": ASK_LIB,
        "other/special.d.ts": "interface Tell { (q: string): { index: number } }",
        "other/other.ts": `const g = (): { index?: number } => ({});
export const tell = (): void => { const r: ReturnType<Tell> = g(); console.log("index" in r); };`,
        "main.ts": `${ASK_MAIN}
import { tell } from "./other/other.ts"; tell();`,
      },
    },
    expected: "SC0006 this code type-checks under its own package's tsconfig",
  },
  {
    row: {
      id: "R3-30 a library's true error is reported without the ones only the load order made",
      nodeTypes: false,
      files: {
        "tsconfig.json": listing(["general.d.ts", "lib/special.d.ts", "main.ts"]),
        "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "lib.ts"], OTHER),
        "general.d.ts": GENERAL,
        "lib/special.d.ts": SPECIAL,
        "lib/lib.ts": `${ASK_LIB}\nexport const bad = (): string => ask({ kind: "one" }).surface;`,
        "main.ts": ASK_MAIN,
      },
    },
    expected: "Type 'number' is not assignable to type 'string'.",
    absent: "Property 'surface' does not exist",
  },
  {
    row: {
      id: "R3-36 an error the order makes still refuses beside an array without a type (SC0006)",
      nodeTypes: false,
      files: {
        ...besideCheckedAgain(`export const list = (n: number): number[] => {
  const out = [];
  for (let i = 0; i < n; i++) out.push(i);
  return out;
};`),
        "tsconfig.json": listing(["lib/special.d.ts", "general.d.ts", "main.ts"]),
      },
    },
    expected: "where it does not: Property 'surface' does not exist",
    absent: "'never'",
  },
  {
    row: {
      id: "R3-37 an error the order makes is found where the array's never[] hid it (SC0006)",
      nodeTypes: false,
      files: {
        ...besideCheckedAgain(`const make = (): ReturnType<Tell> => ({ index: 1 });
export const list = (_n: number): number => {
  const out = [];
  out.push(make());
  const first: { index: number } = out[0]!;
  return first.index;
};`),
        "tsconfig.json": listing(["lib/tell.d.ts", "general.d.ts", "lib/special.d.ts", "main.ts"]),
        "lib/tsconfig.json": listing(["../general.d.ts", "special.d.ts", "tell.d.ts", "lib.ts", "list.ts"], OTHER),
        "general.d.ts": `${GENERAL}\ninterface Tell { (q: string): { index?: number } }`,
        "lib/tell.d.ts": "interface Tell { (q: string): { index: number } }",
      },
    },
    expected: "SC0006 this code type-checks under its own package's tsconfig",
    absent: "'never'",
  },
  {
    row: {
      id: "R3-38 where one package has noImplicitAny off, the array's never[] still refuses (SC0006)",
      nodeTypes: false,
      files: {
        ...besideCheckedAgain(`export const list = (n: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(i);
  return out;
};`, { noImplicitAny: false }),
        "main.ts": `${ASK_MAIN}
import { list } from "./lib/list.ts";
const all = (): string[] => { const out = []; out.push("a"); return out; };
console.log(list(3), all());`,
      },
    },
    expected: "SC0006 this code type-checks under its own package's tsconfig",
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`R3 per-package options (${backend} lane vs Node)`, () => {
    test.for(RUNS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
      await checkRow(scratch, row, backend);
    }, 600_000);
    test.for(REFUSES.map((r) => [r.row.id, r] as const))("%s", async ([, r]) => {
      await checkRefuses(scratch, r.row, r.expected, r.absent, backend);
    }, 600_000);
  });
}
