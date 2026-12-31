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
import { ClosedSlots } from "../src/frontend/lowering/closed-slot-choice.js";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";
import { mapType, MapTypeBudgetError } from "../src/frontend/types/map-type.js";
import { contextReadCount, forgetRememberedTypes } from "../src/frontend/types/remembered-types.js";
import type { SlotLevel } from "../src/frontend/types/sole-literal.js";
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

interface Loaded { l: Lowerer; main: ad.SourceFile; slots: ClosedSlots; alias(name: string): ad.Type }

/** A lowering of `text`, before it lowers anything; `check` turns the
 * checking mode on, `closed` the closed slots of a level (SEMANTICS.md S173). */
function load(text: string, check = false, closed: SlotLevel = "none"): Loaded {
  set(CHECK, check ? "1" : undefined);
  const dir = mkdtempSync(join(tmpdir(), "remembered-types-"));
  dirs.push(dir);
  const path = join(dir, "main.ts");
  writeFileSync(path, text);
  const p = host.createProgram([path, ambientDtsPath(), fallbackDtsPath()], options7());
  programs.push(p);
  const main = p.getSourceFile(path)!;
  const slots = new ClosedSlots(closed);
  const l = new Lowerer(p, main, [main], false, { sharedDynamic: true, closedSlots: slots });
  const alias = (name: string): ad.Type =>
    l.checker.getTypeAtLocation(main.statements.filter(ad.isTypeAliasDeclaration).find((a) => a.name.text === name)!.name);
  return { l, main, slots, alias };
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

test("a list of Sets is refused and noted without its lift, and mapped with it", () => {
  const { l, alias } = load("type T = Set<number>[]; type R = { a: Map<string, T>[] }; export {};\n");
  const LIFT = "list of Sets or Maps";
  const lists: IrType = { kind: "array", elem: { kind: "set", elem: F64 } };
  const lifted = new Lowerer(l.program, l.entry, l.moduleOrder, false, { sharedDynamic: true, refusalLifts: new RefusalLifts([LIFT]) });
  for (let i = 0; i < 2; i++) {
    for (const t of [alias("T"), alias("R")]) expect(l.mapTypeOf(t)).toBeNull();
    expect(lifted.mapTypeOf(alias("T"))).toEqual(lists);
    expect(lifted.mapTypeOf(alias("R"))?.kind).toBe("record");
  }
  expect([...l.refusalLifts.asked]).toEqual([LIFT]);
  expect([...lifted.refusalLifts.asked]).toEqual([]);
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

test("what the generic and mixin hooks answer is reported as read from the context", () => {
  const { l, main, alias } = load(`${COUNTER}type Num = Counter<number>; type Both = Num & { extra: number };\n`);
  l.lowerProgram();
  const cls = main.statements.find(ad.isClassDeclaration)!;
  const T = l.checker.getTypeAtLocation(cls.typeParameters![0]!.name);
  const reported = (ask: () => unknown): boolean => {
    const reads = contextReadCount();
    ask();
    return contextReadCount() > reads;
  };
  const { resolveTypeParam, resolveTypeParamTs, genericClassInstance, mixinIntersectionInstance } = l.typeCtx;
  expect(reported(() => resolveTypeParam!(T))).toBe(true);
  expect(reported(() => resolveTypeParamTs!(T))).toBe(true);
  expect(reported(() => genericClassInstance!(cls, alias("Num")))).toBe(true);
  expect(reported(() => mixinIntersectionInstance!(alias("Both")))).toBe(true);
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
  // The last question is the one a table that kept both would answer wrong:
  // by then each has been walked since the first B emptied it.
  const order = [a, a, b, a, b, b, a];
  expect(order.map(named)).toEqual(["A", "A", "B", "A", "B", "B", "A"]);
});

/** Interfaces A and B with one record, each with two classes. */
const TWO_MIXED = `interface A { x: number; f(): number }
interface B { x: number; f(): number }
class C1 implements A { x = 1; f(): number { return 1; } }
class C2 implements A { x = 2; f(): number { return 2; } }
class D1 implements B { x = 1; f(): number { return 1; } }
class D2 implements B { x = 2; f(): number { return 2; } }
`;

/** Which class meets which interface in the refusals of TWO_MIXED and
 * `rest`. */
async function refusals(rest: string): Promise<string[]> {
  set(CHECK, undefined);
  const dir = mkdtempSync(join(tmpdir(), "remembered-refusal-"));
  dirs.push(dir);
  const entry = join(dir, "main.ts");
  writeFileSync(entry, TWO_MIXED + rest);
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
  if (res.ok) throw new Error("the program builds");
  return res.diagnostics.flatMap((d) => /^class \w+ where interface '\w+' is expected/.exec(d.message)?.[0] ?? []);
}

plainTest("two mixed interfaces asked about in turn: assignments are refused by the last one's name", async () => {
  const said = await refusals(`let a: A = { x: 0, f() { return 0; } }; let b: B = { x: 0, f() { return 0; } };
const a1: A = a; const b1: B = b; const a2: A = a; const b2: B = b;
function takeA(q: A): number { return q.x; }
console.log(takeA(a2), b2.x, a1.x, b1.x);
a = new C1();
b = new D1();
console.log(takeA(new C2()));
b = new D2();
export {};
`);
  expect(said).toEqual([
    "class C1 where interface 'B' is expected",
    "class D1 where interface 'B' is expected",
    "class D2 where interface 'A' is expected",
  ]);
});

plainTest("two mixed interfaces asked about in turn: array elements are refused by the last one's name", async () => {
  const said = await refusals(`const as: A[] = [new C1(), new C2()];
const bs: B[] = [new D1(), new D2()];
function pa(a: A): void { console.log(a); }
function pb(b: B): void { console.log(b); }
pa(as[0]!); pb(bs[0]!); pa(as[1]!);
const a1: A = as[0]!; console.log(a1 instanceof C1); const b1: B = bs[0]!; console.log(b1 instanceof D1, a1 instanceof C2);
export {};
`);
  expect(said).toEqual([
    "class C1 where interface 'A' is expected",
    "class D1 where interface 'B' is expected",
  ]);
});

/** The fields of the record a type maps to, by name. */
function fieldsOf(l: Lowerer, t: ad.Type): Record<string, IrType> {
  const mapped = l.mapTypeOf(t);
  if (mapped?.kind !== "record") throw new Error(`not a record: ${JSON.stringify(mapped)}`);
  return Object.fromEntries(l.shapes.get(mapped.shapeId)!.fields.map((f) => [f.name, f.type]));
}

// What a closed slot's type reads (types/sole-literal.ts closedSlotType) is
// the interface, the one literal and the function's text: the member's own
// type parameters are bound by their declaration.
const SLOT = `interface Field { readonly name: string; readonly width: number }
interface Api { choice<N extends string>(name: string): Field & { readonly names?: N }; readonly version: number }
const api: Api = { choice(name: string) { return { name, width: 5 }; }, version: 1 };
function same<T>(x: T): T { return x; }
type TA = Api; type Holds = { api: Api; all: Api[] };
console.log(same(api).version); export {};
`;

test("an interface with a closed slot is walked once in a pass, whatever is being lowered", () => {
  for (const check of [false, true]) {
    const { l, main, alias } = load(SLOT, check, "generic");
    const before = fieldsOf(l, alias("TA"));
    expect(before["choice"]).toMatchObject({ kind: "func", sole: expect.any(String) });
    const holds = l.mapTypeOf(alias("Holds"));
    const T = l.checker.getTypeAtLocation(main.statements.find(ad.isFunctionDeclaration)!.typeParameters![0]!.name);
    const again = (): void => {
      expect(fieldsOf(l, alias("TA"))).toEqual(before);
      expect(l.mapTypeOf(alias("Holds"))).toEqual(holds);
    };
    // (The checking mode walks each again, and compares.)
    const walks = walked(l, () => {
      for (const bound of [F64, STRING]) {
        const prev = l.typeParamBindings;
        l.typeParamBindings = new Map([[T.getSymbol()!, bound]]) as unknown as typeof prev;
        try {
          for (let i = 0; i < 20; i++) again();
        } finally {
          l.typeParamBindings = prev;
        }
      }
    });
    if (check) expect(walks).toBeGreaterThan(0);
    else expect(walks).toBe(0);
  }
});

test("a pass without closed slots has its own answer", () => {
  const { l, main, alias } = load(SLOT, false, "generic");
  expect(Object.keys(fieldsOf(l, alias("TA")))).toEqual(["choice", "version"]);
  const plain = new Lowerer(l.program, main, [main], false, { sharedDynamic: true });
  expect(Object.keys(fieldsOf(plain, alias("TA")))).toEqual(["version"]);
  expect(Object.keys(fieldsOf(l, alias("TA")))).toEqual(["choice", "version"]);
});

// No program is known in which a class is registered after such a question.
// The record has a type without the slot, so the rule that no "unmappable" is
// remembered does not see it.
for (const [name, result, returned, early] of [
  ["its function's own type", "Point", "new Point()", undefined],
  ["the interface's result", "{ n: number; at?: Point }", "{ n: 1 }", ["n"]],
  ["a type parameter's constraint", "{ n: number; at?: T }", "{ n: 1 }", ["n"]],
] as const) {
  test(`a closed slot that nothing maps yet is asked about again: ${name}`, () => {
    const { l, main, alias } = load(`class Point { x = 1; }
interface Api { get<T extends Point>(k: string): ${result}; v: number }
const api: Api = { get(k: string) { return ${returned}; }, v: 1 };
type TA = Api; console.log(new Point().x, api.v); export {};
`, false, "generic");
    const given = (): string[] | string | undefined => {
      const slot = fieldsOf(l, alias("TA"))["get"];
      if (slot?.kind !== "func") return undefined;
      return slot.ret.kind === "record" ? l.shapes.get(slot.ret.shapeId)!.fields.map((f) => f.name) : slot.ret.kind;
    };
    const tag = l.fileTag.get(main)!;
    l.fileTag.delete(main);
    expect(given()).toEqual(early);
    l.fileTag.set(main, tag);
    expect(given()).toEqual(early === undefined ? "object" : ["at", "n"]);
    expect(walked(l, () => given())).toBe(0);
  });
}

// The overloaded, given and kept members (types/sole-member.ts). `given` has a
// slot because a pair does not enter the function's list.
const MEMBERS = `interface Api { over(a: string): string; over(a: number): string; given(p: readonly [string, string], at: { api: Api | null }): number; kept<T>(x: T): T; v: number }
function over(a: string): string; function over(a: number): string;
function over(a: string | number): string { return String(a); }
const api: Api = { over, given(p: readonly string[], at: { api: Api | null }) { return p.length; }, kept(x) { return x; }, v: 1 };
type TA = Api; type Holds = { api: Api }; console.log(api.v); export {};
`;

test("an interface with the other closed slots is remembered once its slots are decided, and maps the same again", () => {
  for (const check of [false, true]) {
    const { l, alias } = load(MEMBERS, check, "kept");
    const before = fieldsOf(l, alias("TA"));
    for (const name of ["over", "given", "kept"]) expect(before[name], name).toMatchObject({ kind: "func", sole: expect.any(String) });
    const holds = l.mapTypeOf(alias("Holds"));
    const again = (): void => {
      expect(fieldsOf(l, alias("TA"))).toEqual(before);
      expect(l.mapTypeOf(alias("Holds"))).toEqual(holds);
    };
    // The first answer came while the slot of `given`, whose parameter holds
    // the interface, was being decided: it is not remembered, the next one is.
    again();
    const walks = walked(l, again);
    if (check) expect(walks).toBeGreaterThan(0);
    else expect(walks).toBe(0);
  }
});

// While it decides whether `given` has a slot, the interface inside the
// parameters maps without one. No program is known that asks for the slot
// before the interface has been mapped.
test("what maps while a given member's slot is being decided is asked about again", () => {
  const { l, alias } = load(MEMBERS, false, "kept");
  const member = l.checker.getPropertyOfType(alias("TA"), "given")!;
  const slot = l.typeCtx.soleLiterals!.own.slotOf(member);
  expect(slot).toMatchObject({ kind: "func", sole: expect.any(String) });
  expect(walked(l, () => l.mapTypeOf(l.checker.getTypeOfSymbol(member)))).toBeGreaterThan(0);
});

// A void parameter that the mapping drops goes on a list (SEMANTICS.md S172,
// V1), which a remembered answer does not write: the first question has, and
// every pass asks its own.
test("a dropped void parameter is on the list of every pass, though its type is walked once", () => {
  for (const pass of [1, 2]) {
    const { l, main, slots, alias } = load("type F = (v: void) => void; type Holder = { g: (w: void) => number }; console.log(1); export {};\n", false, "generic");
    const told = (): string[] => {
      const reasons: string[] = [];
      slots.voidParameters.losses([main], (_at, reason) => reasons.push(reason));
      return reasons;
    };
    expect(told(), `pass ${pass}`).toEqual([]);
    for (const [name, lost] of [["F", "'v' is void"], ["Holder", "'w' is void"]] as const) {
      const first = mapType(alias(name), l.typeCtx);
      expect(told().at(-1)).toContain(lost);
      const before = told();
      expect(walked(l, () => expect(mapType(alias(name), l.typeCtx)).toEqual(first))).toBe(0);
      expect(told()).toEqual(before);
    }
    expect(told()).toHaveLength(2);
  }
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
