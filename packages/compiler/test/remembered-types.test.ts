/* What a type maps to is remembered within one lowering pass
 * (frontend/types/remembered-types.ts): top-level questions only, and never
 * an answer that read anything but the type. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, expect, test as plainTest } from "vitest";
import type { IrType } from "../src/ir/nodes.js";
import { compile } from "../src/index.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { mapType, MapTypeBudgetError } from "../src/frontend/types/map-type.js";
import { forgetRememberedTypes } from "../src/frontend/types/remembered-types.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import * as ad from "../src/frontend/ts7/adapter.js";
import { options7 } from "./ts7/harness.js";

const CHECK = "TSINTER_CHECK_REMEMBERED_TYPES";
const GROUPS = "TSINTER_RECURSIVE_GROUPS";
const before = { [CHECK]: process.env[CHECK], [GROUPS]: process.env[GROUPS] };
const set = (name: string, value: string | undefined): void => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};
afterEach(() => {
  for (const [name, value] of Object.entries(before)) set(name, value);
});

const host = new ad.Ts7Host();
const programs: ad.Ts7Program[] = [];
const dirs: string[] = [];
afterAll(() => {
  for (const p of programs.reverse()) p.dispose();
  host.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const test = (name: string, body: () => void): void => plainTest(name, () => withSourceWorld(body));

interface Loaded { l: Lowerer; main: ad.SourceFile; alias(name: string): ad.Type }

/** A lowering of `text`, before it lowers anything; `check` turns the
 * checking mode on. */
function load(text: string, check = false): Loaded {
  set(CHECK, check ? "1" : undefined);
  const dir = mkdtempSync(join(tmpdir(), "remembered-types-"));
  dirs.push(dir);
  const path = join(dir, "main.ts");
  writeFileSync(path, text);
  const p = host.createProgram([path, ambientDtsPath(), fallbackDtsPath()], options7());
  programs.push(p);
  const main = p.getSourceFile(path)!;
  const l = new Lowerer(p, main, [main], false, { sharedDynamic: true });
  const alias = (name: string): ad.Type =>
    l.checker.getTypeAtLocation(main.statements.filter(ad.isTypeAliasDeclaration).find((a) => a.name.text === name)!.name);
  return { l, main, alias };
}

/** How many types `run` walks. */
function walked(l: Lowerer, run: () => void): number {
  const checker = l.checker as unknown as { getBaseTypeOfLiteralType(t: ad.Type): ad.Type };
  const real = checker.getBaseTypeOfLiteralType;
  let n = 0;
  checker.getBaseTypeOfLiteralType = function (t) {
    n++;
    return real.call(this, t);
  };
  try {
    run();
  } finally {
    checker.getBaseTypeOfLiteralType = real;
  }
  return n;
}

/** The types of the `this` expressions below `root`, in order. */
function thisTypes(l: Lowerer, root: ad.Node): ad.Type[] {
  const out: ad.Type[] = [];
  ad.walkPreorder(root, (n) => {
    if (n.kind === ad.SyntaxKind.ThisKeyword) out.push(l.checker.getTypeAtLocation(n));
    return undefined;
  });
  return out;
}

const F64: IrType = { kind: "f64" };
const STRING: IrType = { kind: "string" };

test("a type is walked once in a pass, and not again", () => {
  const { l, alias } = load("type T = { a: number; b: string[] }; export {};\n");
  const t = alias("T");
  let first: IrType | null = null;
  expect(walked(l, () => (first = l.mapTypeOf(t)))).toBeGreaterThan(0);
  expect(first).not.toBeNull();
  expect(walked(l, () => expect(l.mapTypeOf(t)).toEqual(first))).toBe(0);
});

test("a type mapped inside another is not remembered, nor answered from the table", () => {
  const { l, alias } = load("type In = { a: number }; type Out = { i: In; j: In[] }; type Out2 = { i: In; k: string }; export {};\n");
  l.mapTypeOf(alias("Out"));
  expect(walked(l, () => l.mapTypeOf(alias("In")))).toBeGreaterThan(0);
  expect(walked(l, () => l.mapTypeOf(alias("In")))).toBe(0);
  // Out2 itself, In, number and string: In is walked though it is known.
  expect(walked(l, () => l.mapTypeOf(alias("Out2")))).toBeGreaterThanOrEqual(4);
});

test("another pass and a copy of the context map for themselves", () => {
  const { l, alias } = load("type T = { a: any }; export {};\n");
  const t = alias("T");
  l.mapTypeOf(t);
  const next = new Lowerer(l.program, l.entry, l.moduleOrder, false, { sharedDynamic: true });
  expect(walked(next, () => next.mapTypeOf(t))).toBeGreaterThan(0);
  const copy = { ...l.typeCtx };
  for (let i = 0; i < 2; i++) expect(walked(l, () => mapType(t, copy))).toBeGreaterThan(0);
});

test("a context that remembers cannot be changed", () => {
  const { l } = load("export {};\n");
  expect(() => ((l.typeCtx as { dynamic: boolean }).dynamic = false)).toThrow(TypeError);
});

test("a type nothing maps is asked about again", () => {
  const { l, main, alias } = load("class Point { x = 1; }\ntype T = Point; console.log(new Point().x); export {};\n");
  const tag = l.fileTag.get(main)!;
  l.fileTag.delete(main);
  expect(l.mapTypeOf(alias("T"))).toBeNull();
  l.fileTag.set(main, tag);
  expect(l.mapTypeOf(alias("T"))).toEqual({ kind: "object", className: "Point" });
});

test("a recursive type is remembered once its shape is known, as the same shape", () => {
  const { l, alias } = load("interface Tree { v: number; kids: Tree[] } type T = { t: Tree }; export {};\n");
  const t = alias("T");
  const first = l.mapTypeOf(t);
  expect(walked(l, () => expect(l.mapTypeOf(t)).toEqual(first))).toBeGreaterThan(0);
  expect(walked(l, () => expect(l.mapTypeOf(t)).toEqual(first))).toBe(0);
});

const COUNTER = `class Counter<T> {
  items: T[] = [];
  constructor(seed: T) { this.items.push(seed); }
  get first(): T { return this.items[0]!; }
  add(v: T): number { return this.items.push(v); }
}
const a = new Counter(1);
const b = new Counter("x");
a.add(2);
b.add("y");
console.log(a.first, b.first);
export {};
`;

test("`this` and T in a generic class follow the instantiation being lowered", () => {
  const { l, main } = load(COUNTER);
  l.lowerProgram();
  const cls = main.statements.find(ad.isClassDeclaration)!;
  const tp = l.genericClassByDecl.get(cls)!.typeParams[0]!;
  const T = l.checker.getTypeAtLocation(cls.typeParameters![0]!.name);
  const items = l.checker.getTypeAtLocation(cls.members[0]!.name!);
  const inside = thisTypes(l, cls);
  expect(inside.length).toBe(3);
  const under = (bound: IrType): (IrType | null)[] => {
    const prev = l.typeParamBindings;
    l.typeParamBindings = new Map([[tp, bound]]);
    try {
      return [...inside, T, items].map((t) => l.mapTypeOf(t));
    } finally {
      l.typeParamBindings = prev;
    }
  };
  const ofNumber = under(F64);
  const ofString = under(STRING);
  expect(ofNumber.slice(3)).toEqual([F64, { kind: "array", elem: F64 }]);
  expect(ofString.slice(3)).toEqual([STRING, { kind: "array", elem: STRING }]);
  for (let i = 0; i < 3; i++) {
    expect(ofNumber[i]).toMatchObject({ kind: "object", className: expect.stringMatching(/%\d+$/) });
    expect(ofString[i]).toMatchObject({ kind: "object", className: expect.stringMatching(/%\d+$/) });
    expect(ofString[i]).not.toEqual(ofNumber[i]);
  }
  expect(under(F64)).toEqual(ofNumber);
});

test("a mixin's class follows the instantiation being lowered, first asked about outside one", () => {
  const { l, main } = load(`type Ctor = new (...args: any[]) => {};
function Tagged<B extends Ctor>(Base: B) { return class Tag extends Base { tag = 1; me() { return this; } }; }
export { Tagged };
`);
  let node: ad.ClassLikeDeclaration | undefined;
  ad.walkPreorder(main, (n) => {
    if (ad.isClassExpression(n)) node = n;
    return undefined;
  });
  const t = l.checker.getDeclaredTypeOfSymbol(l.checker.getSymbolAtLocation(node!.name!)!);
  expect(l.mapTypeOf(t)).toBeNull();
  const inside = (className: string): IrType | null => {
    l.mixinTypeContext = { classNode: node!, className };
    try {
      return l.mapTypeOf(t);
    } finally {
      l.mixinTypeContext = null;
    }
  };
  expect(inside("One")).toEqual({ kind: "object", className: "One" });
  expect(inside("Two")).toEqual({ kind: "object", className: "Two" });
  expect(l.mapTypeOf(t)).toBeNull();
});

test("two mixed interfaces with one record: the last one asked about is named", () => {
  const members = "{ x: number; f(): number }";
  const { l, alias } = load(`interface A ${members}
interface B ${members}
class C1 implements A { x = 1; f(): number { return 1; } }
class C2 implements A { x = 2; f(): number { return 2; } }
class D1 implements B { x = 1; f(): number { return 1; } }
class D2 implements B { x = 2; f(): number { return 2; } }
const as: A[] = [new C1(), new C2()];
const bs: B[] = [new D1(), new D2()];
console.log(as.length, bs.length);
type TA = A; type TB = B;
export {};
`);
  const named = (t: ad.Type): string => {
    const mapped = l.mapTypeOf(t);
    if (mapped?.kind !== "record") throw new Error(`not a record: ${JSON.stringify(mapped)}`);
    return l.typeCtx.soleClass!.mixedShapes.get(mapped.shapeId)!.name;
  };
  const [a, b] = [alias("TA"), alias("TB")];
  expect([named(a), named(a), named(b), named(a), named(b), named(b)]).toEqual(["A", "A", "B", "A", "B", "B"]);
});

test("forgotten answers are walked again", () => {
  const { l, alias } = load("type T = { a: number }; export {};\n");
  l.mapTypeOf(alias("T"));
  forgetRememberedTypes();
  expect(walked(l, () => l.mapTypeOf(alias("T")))).toBeGreaterThan(0);
  expect(walked(l, () => l.mapTypeOf(alias("T")))).toBe(0);
});

/** 30 interfaces reaching each other by many paths (as in
 * wasm-top10-rea-map-budget.test.ts). */
const AST = Array.from({ length: 30 }, (_, i) => {
  const at = (k: number): string => `N${(i + k) % 30}`;
  return `interface N${i} { kind: "n${i}"; left: ${at(1)} | ${at(2)} | null; right: Array<${at(3)} | ${at(5)}>; meta: { start: number; inner: ${at(7)} | ${at(11)} | null } }`;
}).join("\n");

test("a type past the step budget empties the table: what reaches its records refuses from then on", () => {
  const { l, alias } = load(`${AST}\ntype Big = N0; type Small = { a: number }; export {};\n`);
  l.mapTypeOf(alias("Small"));
  expect(walked(l, () => l.mapTypeOf(alias("Small")))).toBe(0);
  set(GROUPS, "off");
  for (let i = 0; i < 2; i++) expect(() => mapType(alias("Big"), l.typeCtx)).toThrow(MapTypeBudgetError);
  expect(walked(l, () => l.mapTypeOf(alias("Small")))).toBeGreaterThan(0);
});

test("the checking mode names a type whose remembered answer is no longer the mapper's", () => {
  const { l, main, alias } = load("class Point { x = 1; }\ntype T = { at: Point }; console.log(new Point().x); export {};\n", true);
  const t = alias("T");
  const mapped = l.mapTypeOf(t);
  expect(mapped).not.toBeNull();
  // Remembered and right: mapped again, and quiet.
  expect(walked(l, () => expect(l.mapTypeOf(t)).toEqual(mapped))).toBeGreaterThan(0);
  // One object answers everyone: writing to it is caught too.
  const shared = l.mapTypeOf(t) as { kind: string };
  const kind = shared.kind;
  shared.kind = "f64";
  expect(() => l.mapTypeOf(t)).toThrow(/the remembered type of 'T' was \{.*and was written to: \{/);
  shared.kind = kind;
  // What the mapper's table of inputs calls fixed changes after all.
  l.fileTag.delete(main);
  expect(() => l.mapTypeOf(t)).toThrow(/the remembered type of 'T' is \{.*mapped again it is/);
});

plainTest("generic instantiations build in the checking mode, and to the same bytes", async () => {
  const build = async (check: boolean): Promise<Buffer> => {
    set(CHECK, check ? "1" : undefined);
    const dir = mkdtempSync(join(tmpdir(), "remembered-build-"));
    dirs.push(dir);
    const entry = join(import.meta.dirname, "../../../tests/corpus/1952-generic-class-statics-values.ts");
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
    expect(dirname(res.binaryPath!)).toBe(dir);
    return readFileSync(res.binaryPath!);
  };
  const plain = await build(false);
  expect((await build(true)).equals(plain)).toBe(true);
}, 120_000);
