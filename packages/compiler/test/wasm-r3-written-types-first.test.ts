/* What the rule for a `let` typed by its writes (GH #1047, SEMANTICS.md S115)
 * must not do: the first type mapped to a record shape decides the shape's key
 * order (S041), and it stays the program's own. A program that builds without
 * the rule never notices it. In one built with it no type decides an order by
 * coming first: each record keeps the order it was built in, and what cannot
 * is refused (src/frontend/lowering/record-order/any-order.ts). */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import type * as WrittenLetsModule from "../src/frontend/lowering/stmts/written-lets.js";
import { compileExecutable } from "../src/driver/compile.js";
import { buildProgram } from "../src/driver/kept-defaults-build.js";
import { compile } from "../src/index.js";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";
import { runWasm } from "./wasm-host.js";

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

/** Bodies where the variable's type is mapped before a type with the other
 * order: a read of the variable asks for it, or it is recursive and mapped
 * inside the other. */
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

/** What the bodies below use that cannot be declared in a function. A program
 * has only what its body names: the others would map types first. */
const DECLARED: [name: string, code: string][] = [
  ["Three", "class Three { a = 1; b = 2; c = 3; }"],
  ["Fields", "class Fields { p: P = { a: 1, b: 2 }; q = { b: 3, a: 4 }; }"],
  ["Turned", "class Turned { b = 1; a = 2; }"],
  ["Base", "class Base { n = 1; s = \"bs\"; }"],
  ["Derived", "class Derived extends Base { d = 2; }"],
  ["gen(", "const gen = (b: Base) => { const { n, ...r } = b; return r; };"],
  ["pair(", "const pair = <A, B>(a: A, b: B): { a: A; b: B } => ({ a, b });"],
  ["OUT", "export const OUT: { get a(): number; b: number; c: string } = { c: \"c\", b: 2, get a(): number { return 1; } };"],
  ["copy(", "function copy<T extends P>(v: T): P { return { ...v, a: 9 }; }"],
];

/** Every way to build a record, after a read that maps the variable's type.
 * Both orders are built, and each record prints its own. */
const BUILDS: [string, string][] = ([
  ["literals", `const p: P = { a: 1, b: 2 }; see(p); const q: P = { b: 1, a: 2 }; see(q); show(q);`],
  ["literals in literals", `const n: { p: P; l: P[] } = { p: { b: 1, a: 2 }, l: [{ a: 3, b: 4 }] }; show(n); see(n.p); see(n.l[0]!);`],
  ["spreads", `const s = { a: 5 }; const p: P = { ...s, b: 2 }; see(p); see({ ...p }); show({ ...p, a: 9 }); see({ b: 1, ...s });`],
  ["object rests", `const w = { a: 1, z: 0, b: 2 }; const { z, ...r } = w; see(r); let r2: P; let z2; ({ z: z2, ...r2 } = w); see(r2); console.log(z, z2);`],
  ["Object.assign and fromEntries", `see(Object.assign({ a: 1 }, { b: 2 })); see(Object.fromEntries([["a", 1], ["b", 2]]) as P);`],
  ["JSON.parse and structuredClone", `see(JSON.parse('{"a":1,"b":2}') as P); see(JSON.parse('{"b":1,"a":2}') as P); see(structuredClone({ a: 1, b: 2 }));`],
  ["a checked dynamic value", `const v: any = { a: 1, b: 2 }; const p: P = v; see(p); const u: unknown = { b: 1, a: 2 }; see(u as P);`],
  ["collections", `const l = [1, 2].map((n) => ({ a: n, b: n * 2 })); show(l); l.push({ b: 1, a: 2 }); for (const e of l) see(e); console.log(new Map([["k", { a: 1, b: 2 }]]), new Set<P>([{ b: 1, a: 2 }]));`],
  ["returns, defaults and conditions", `const mk = (p: P = { a: 7, b: 8 }): P => p; see(mk()); see(mk({ b: 1, a: 2 })); see(boxes.length > 0 ? { a: 1, b: 2 } : { b: 1, a: 2 });`],
  ["generics", `see(pair(1, 2)); see(copy({ b: 1, a: 2 })); see(copy({ a: 1, b: 2 }));`],
  ["class fields", `const f = new Fields(); console.log(f); see(f.p); see(f.q);`],
  ["mapped types and assertions", `const r: Record<"a" | "b", number> = { b: 1, a: 2 }; show(r); const k: Pick<P, "a" | "b"> = { a: 1, b: 2 }; see(k); show({ a: 1, b: 2 } satisfies P); show(Object.freeze({ a: 1, b: 2 }));`],
  ["generators", `function* g(): Generator<P> { yield { a: 1, b: 2 }; yield { b: 1, a: 2 }; } for (const p of g()) see(p);`],
  ["an array typed by its pushes", `const xs = []; xs.push({ b: 1, a: 2 } as Q); console.log(xs); const p: P = { a: 1, b: 2 }; see(p);`],
] satisfies [string, string][]).map(([what, body]) => [what, `LET
  const see = (v: P): void => { console.log(v, JSON.stringify(v), Object.keys(v)); };
  console.log(x);
  ${body}
  x = { b: 1, a: 2 } as Q;
  console.log(x.a, x);`]);

/** Bodies of records that cannot keep an order of their own. */
const REFUSES: [string, string][] = [
  ["accessors in two orders", `LET
  type GP = { get a(): number; b: number };
  type GQ = { b: number; get a(): number };
  const mk = (): GQ => ({ b: 2, get a(): number { return 1; } });
  const p: GP = { get a(): number { return 1; }, b: 2 };
  console.log(p);
  x = mk();
  console.log(x.a);`],
  ["a frozen literal with an accessor in another order than its type", `LET
  const g: { get a(): number; b: number } = Object.freeze({ b: 2, get a(): number { return 1; } });
  console.log(g);
  x = g;
  console.log(x.a);`],
  ["records the library builds", `LET
  type S = { value: number; status: "fulfilled" };
  console.log(x);
  const all = async (): Promise<void> => { console.log(await Promise.allSettled([Promise.resolve(1)])); };
  void all();
  x = { value: 3, status: "fulfilled" } as S;
  console.log(x.value);`],
  ["an exported literal with an accessor in another order than its type", `LET
  console.log(OUT);
  x = OUT;
  console.log(x.a);`],
  ["an empty list that fits two arms", `LET
  type A = { t: "a"; l: string[]; by?: string };
  type B = { t: "b"; l: number[]; speed?: number };
  console.log(x);
  console.log(JSON.parse('{"t":"a","l":[],"by":"joe"}') as A | B);
  x = { t: "b", l: [1] } as B;
  console.log(x.l);`],
  ["a list that fits a tuple's arm and an array's", `LET
  type A = { p: [number, number]; a?: string };
  type B = { p: number[]; b?: string };
  console.log(x);
  console.log(JSON.parse('[{"p":[1,2],"a":"q"},{"p":[1,2],"b":"z"}]') as (A | B)[]);
  x = { p: [1] } as B;
  console.log(x.p);`],
  ["a value with the members of both arms", `LET
  type A = { k: string; a: number };
  type B = { k: string; b: number };
  console.log(x);
  console.log(JSON.parse('{"k":"z","a":1,"b":2}') as A | B);
  x = { k: "z", b: 3 } as B;
  console.log(x.b);`],
  ["an empty object that fits two arms of optional members", `LET
  type A = { a?: number };
  type B = { b?: string };
  const l: { a: A | B } = { a: JSON.parse('{"b":"s"}') as A | B };
  console.log(l);
  x = { b: "t" } as B;
  console.log(x.b);`],
  ["a dynamic value that fits two arms", `LET
  type A = { k: string; a?: number };
  type B = { k: string; b?: number };
  console.log(x);
  console.log(JSON.parse('[{"k":"a","a":1},{"k":"b","b":2}]') as (A | B)[]);
  x = { k: "z", b: 3 } as B;
  console.log(x.b);`],
  ["an instance copied in another order", `const sum = (v: P): number => v.a + v.b;
  LET
  const p: P = new Turned();
  console.log(p.a, sum({ a: 1, b: 2 }));
  x = { b: 1, a: 2 } as Q;
  console.log(x.a);`],
];

/** The rest of an instance has the instance's order, and nothing else. */
const INSTANCE_REST: [string, string][] = [["the rest of an instance in another order than its type's", `LET
  console.log(x);
  const { c, ...r } = new Three();
  show(r);
  console.log(c);
  x = { b: 1, a: 2 } as Q;
  console.log(x.a);`]];

/** A class rest lowered again in a further round, and arms that contain one
 * another, checked from a dynamic value. */
const FURTHER: [string, string][] = [
  ["a class rest over a subclass", `LET
  console.log(x);
  const p: P = { a: 1, b: 2 };
  show(p);
  x = { b: 1, a: 2 } as Q;
  console.log(x.a, gen(new Base()), gen(new Derived()));`],
  ["an instance copied in the order the variable gave", `LET
  const p: P = new Turned();
  console.log(p.a);
  const q: P = { a: 1, b: 2 };
  show(q);
  x = { b: 1, a: 2 } as Q;
  console.log(x.a);`],
  ["an arm that contains another", `LET
  type A = { k: string; a: number };
  type B = { k: string; a: number; b: number };
  console.log(x);
  const l = JSON.parse('[{"k":"a","a":1},{"k":"b","a":1,"b":2}]') as (A | B)[];
  for (const u of l) console.log("b" in u, u);
  x = { k: "z", a: 1, b: 3 } as B;
  console.log(x.b);`],
];

/** Accessors in the one order the program's types spell. */
const ACCESSORS: [string, string][] = [
  ["a literal with an accessor in its type's order", `LET
  type GP = { get a(): number; b: number };
  let n = 1;
  const mk = (): GP => ({ get a(): number { return n; }, b: 2 });
  const p: GP = Object.freeze(mk());
  n = 5;
  console.log(p, p.a, Object.keys(p), JSON.stringify(p));
  x = p;
  console.log(x.a);`],
];
/** A literal with an accessor prints in its type's order, not its own, when
 * nothing else spells another. So it does in a build without the rule: this
 * wrong answer is an old one (SEMANTICS.md S041). */
const OLD_ACCESSORS: [string, string][] = [
  ["a returned literal", `LET
  type GP = { get a(): number; b: number };
  const mk = (): GP => ({ b: 2, get a(): number { return 1; } });
  console.log(mk());
  x = 1;
  console.log(x);`],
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

/** Rows of the second build: refused by the first, for its options. */
const second = (tag: string, bodies: [string, string][]): (readonly [string, Row])[] =>
  numbered(bodies.flatMap((b) => rows(tag, DECLARED.filter(([name]) => b[1].includes(name)).map(([, code]) => `${code}\n`).join("") + REFUSED, [b])).filter((r) => "lib/l.ts" in r.files)).map((r) => [r.id, r] as const);

describe("in the second build each record keeps its own order, whichever type came first", () => {
  test.for([...second("R3W-24", DECIDES), ...second("R3W-26", BUILDS), ...second("R3W-27", FURTHER), ...second("R3W-32", ACCESSORS)])("%s", async ([, row]) => {
    await checkRow(scratch, row, "wasm");
  }, 600_000);
  test.for([...second("R3W-28", [DECIDES[3]!, BUILDS[0]!, BUILDS[5]!, FURTHER[2]!])])("%s, wasm-native", async ([, row]) => {
    await checkRow(scratch, row, "wasm-native");
  }, 600_000);
});

describe("records that cannot keep their own order are refused as by the first build", () => {
  test.for(second("R3W-29", [...REFUSES, ...INSTANCE_REST]))("%s", async ([, row]) => {
    expect(((await outcome(row, false)) as string[]).join()).toContain("reading 'layers' from a value of type 'never'");
    // The second build's own reason, which is not shown.
    const dir = join(scratch, `${row.id.split(" ")[0]}-bytes`);
    const typed = await buildProgram((added) => compileExecutable(join(dir, "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" }, added, { on: true, possible: false }));
    expect(typed.ok ? "built" : typed.diagnostics.map((d) => d.message).join()).toMatch(/^a variable typed by its writes, whose type decides the key order|armsByChance|packed key order cannot match/);
  }, 600_000);
});

describe("R3W-33 a literal with an accessor answers as in a build without the rule", () => {
  test("a returned literal", async () => {
    const [[, forced]] = second("R3W-33", OLD_ACCESSORS) as [readonly [string, Row]];
    const main = forced.files["lib/l.ts"]!.replace(REFUSED, "");
    const alone: Row = { id: "R3W-33a", nodeTypes: false, files: { "tsconfig.json": cfg({}), "main.ts": `${main}\nrun();` } };
    const ran = async (row: Row, absent: boolean): Promise<string> => {
      const bytes = await outcome(row, absent);
      if (!(bytes instanceof Uint8Array)) throw new Error(bytes.join(" | "));
      return (await runWasm(join(scratch, `${row.id.split(" ")[0]}-bytes`, "p.wasm"))).stdout;
    };
    const old = await ran(alone, true);
    expect(old).toBe("{ a: [Getter], b: 2 }\n1\n"); // (Node: { b: 2, a: [Getter] })
    expect(await ran(forced, false)).toBe(`{ layers: [ 'x', 'y' ] }\n${old}`);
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
