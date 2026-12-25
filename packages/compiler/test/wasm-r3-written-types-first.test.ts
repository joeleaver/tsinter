/* What the rule for a `let` typed by its writes (GH #1047, SEMANTICS.md S115)
 * must not do: the first type mapped to a record shape decides the shape's key
 * order (S041), and it stays the program's own. A program that builds without
 * the rule never notices it, and in one built with it the types of the
 * variable decide nothing (src/frontend/types/shape-guesses.ts). */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import type * as WrittenLetsModule from "../src/frontend/lowering/stmts/written-lets.js";
import { compile } from "../src/index.js";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const rule = vi.hoisted(() => ({ absent: false }));
vi.mock("../src/frontend/lowering/stmts/written-lets.js", async (original) => {
  const own = await original<typeof WrittenLetsModule>();
  return {
    ...own,
    writtenLetType: ((L, decl) => (rule.absent ? null : own.writtenLetType(L, decl))) satisfies typeof own.writtenLetType,
    mayTypeLets: ((program) => !rule.absent && own.mayTypeLets(program)) satisfies typeof own.mayTypeLets,
  };
});

const scratch = scratchDir("r3-written-first");
const cfg = (more: Record<string, unknown>): string => JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true, ...more } });

const TYPES = `type P = { a: number; b: number };
type Q = { b: number; a: number };
type In = { p: P; n: number };
type On = { n: number; p: Q };
type Tree = { v: number; kids: Tree[] };
type Wood = { kids: Tree[]; v: number };
class Held<T> { one: T; two: P | null; constructor(one: T, two: P | null) { this.one = one; this.two = two; } }
class Keeps<T> { v: T; got: Q | null = null; constructor(v: T) { this.v = v; } }
interface Box { layers: string[] }
const boxes: Box[] = [{ layers: ["x"] }];
const show = (v: unknown): void => { console.log(v, JSON.stringify(v)); };
`;
/** Refused while `refused` is a dynamic value. */
const REFUSED = `const forced = (): void => {
  let refused = null;
  for (const b of boxes) refused = b;
  if (refused === null) return;
  const kept: string[] = refused.layers;
  kept.push("y");
  console.log(refused);
};
forced();
`;

/** The body of a function; LET is `let x;` or `let x = null;`. */
const BODIES: [string, string][] = [
  ["a value of the other order written later", `LET
  const p: P = { a: 1, b: 2 };
  console.log(p, JSON.stringify(p), Object.keys(p));
  const q: Q = { b: 1, a: 2 };
  x = q;
  console.log(x.a);`],
  ["a record in a record", `LET
  const i: In = { p: { a: 1, b: 2 }, n: 3 };
  console.log(i, Object.keys(i), Object.keys(i.p));
  const o: On = { n: 4, p: { b: 5, a: 6 } };
  x = o;
  console.log(x.n + x.p.a);`],
  ["a generic class with such a type", `LET
  const p: P = { a: 1, b: 2 };
  show(p);
  x = new Held<Q>({ b: 1, a: 2 }, null);
  console.log(x.one.a, x.two);`],
  ["a generic class with a field of such a type", `LET
  const p: P = { a: 1, b: 2 };
  show(p);
  x = new Keeps<number>(7);
  console.log(x.v, x.got);`],
  ["an optional key", `LET
  const p: { a: number; c?: number } = { a: 1 };
  console.log(p, "c" in p, Object.keys(p));
  x = { c: 5, a: 1 } as { c?: number; a: number };
  console.log(x.a);`],
];

/** Bodies where the variable's type gives a shape its order before a type
 * with the other one is mapped: a read of the variable asks for it, or it is
 * recursive and mapped inside the other. */
const DECIDES: [string, string][] = [
  ["read before the other type's first value", `LET
  console.log(x);
  const p: P = { a: 1, b: 2 };
  show(p);
  x = { b: 1, a: 2 } as Q;
  console.log(x.a + x.b);`],
  ["other questions about it before that", `LET
  console.log(typeof x, JSON.stringify(x), x === null, x ? 1 : 2);
  const id = (v: unknown): unknown => v;
  console.log(id(x));
  const p: P = { a: 1, b: 2 };
  show(p);
  x = { b: 1, a: 2 } as Q;
  console.log(x.a);`],
  ["a recursive type", `LET
  const w: Wood = { kids: [{ v: 2, kids: [] }], v: 1 };
  console.log(Object.keys(w).length, w.kids[0]);
  const t: Tree = { v: 1, kids: [] };
  x = t;
  console.log(x.v, x.kids.length);`],
  ["read in a loop before both", `LET
  for (let i = 0; i < 2; i++) {
    console.log(x);
    const p: P = { a: i, b: 2 };
    show(p);
    x = { b: 1, a: 2 } as Q;
  }`],
];

const rows = (tag: string, before: string, bodies = BODIES): Row[] =>
  bodies.flatMap(([what, body]) =>
    ["let x;", "let x = null;"].flatMap((decl) => {
      const code = `${TYPES}${before}export const run = (): void => {\n  ${body.replace("LET", decl)}\n};`;
      const id = `${tag} ${what}, ${decl}`;
      return [
        { id: `${id} one tsconfig`, nodeTypes: false, files: { "tsconfig.json": cfg({}), "main.ts": `${code}\nrun();` } },
        {
          id: `${id} two`,
          nodeTypes: false,
          files: { "tsconfig.json": cfg({}), "lib/tsconfig.json": cfg({ noImplicitOverride: true }), "lib/l.ts": code, "main.ts": 'import { run } from "./lib/l.ts";\nrun();' },
        },
      ];
    }),
  );
const ALONE = rows("R3W-20", "");
const REBUILT = rows("R3W-21", REFUSED);

// The rows share a folder by the first word of their ids.
const numbered = (all: Row[]): Row[] => all.map((r, i) => ({ ...r, id: r.id.replace(/^(\S+)/, `$1.${i}`) }));

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`the variable's types decide no key order (${backend} lane vs Node)`, () => {
    // (the same frontend: the native lane takes the first two programs)
    const native = (r: Row): boolean => BODIES.slice(0, 2).some(([what]) => r.id.includes(` ${what},`));
    test.for(numbered([...ALONE, ...REBUILT]).filter((r) => backend === "wasm" || native(r)).map((r) => [r.id, r] as const))("%s", async ([, row]) => {
      await checkRow(scratch, row, backend);
    }, 600_000);
  });
}

/** One build on the wasm lane: the module, or the diagnostics. */
async function outcome(row: Row, absent: boolean): Promise<Uint8Array | string[]> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-bytes`);
  mkdirSync(join(dir, "lib"), { recursive: true });
  for (const [name, text] of Object.entries(row.files)) writeFileSync(join(dir, name), text);
  rule.absent = absent;
  try {
    const res = await compile(join(dir, "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    return res.ok ? new Uint8Array(readFileSync(res.binaryPath)) : res.diagnostics.map((d) => `${d.code} ${d.message} ${d.loc.start}-${d.loc.end}`);
  } finally {
    rule.absent = false;
  }
}

describe("R3W-22 a program that builds without the rule is the same module with it", () => {
  test.for(numbered(ALONE.filter((r) => !("lib/l.ts" in r.files) || r.id.includes("let x;"))).map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    const absent = await outcome(row, true);
    expect(absent).toBeInstanceOf(Uint8Array);
    expect(Buffer.compare(absent as Uint8Array, (await outcome(row, false)) as Uint8Array)).toBe(0);
  }, 600_000);
});

describe("R3W-24 refused as by the first build, not built with the variable's order", () => {
  const again = numbered(rows("R3W-24", REFUSED, DECIDES).filter((r) => "lib/l.ts" in r.files));
  test.for(again.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    const got = await outcome(row, false);
    // Here the value of the first type is mapped before any read asks.
    if (row.id.includes("other questions") && row.id.includes("= null")) await checkRow(scratch, row, "wasm");
    else expect((got as string[]).join()).toContain("reading 'layers' from a value of type 'never'");
  }, 600_000);
});

/** Refused both ways, by a text that names a union's arms in the order the
 * program's types were mapped. */
const BOTH: Row[] = ["let x;", "let x = null;"].map((decl, i) => ({
  id: `R3W-23.${i} ${decl}`,
  nodeTypes: false,
  files: {
    "tsconfig.json": cfg({}),
    "main.ts": `const run = (): void => {
  ${decl}
  const less = (v: { a: number; b: number; c: number } | null): { a: number } | { b: number } | null => v;
  console.log(less(null));
  x = { b: 1 };
  console.log(x.b);
};
run();`,
  },
}));

describe("refused both ways it says what it says without the rule", () => {
  test.for(BOTH.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    const absent = await outcome(row, true);
    expect((absent as string[]).join()).toContain("union types must match exactly");
    expect(await outcome(row, false)).toEqual(absent);
  }, 600_000);
});
