/* The void check (SEMANTICS.md S172) on types with many types in them, up to
 * types that never end (frontend/lowering/void-loss/type-walk.ts). First which
 * types one question counts as the same, then what the walks answer, then
 * programs, compared with Node. */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sourceLosses } from "../src/frontend/lowering/void-loss/source-losses.js";
import { MANY_ARGUMENTS } from "../src/frontend/lowering/void-loss/array-like.js";
import { GaveUp, MOST_DEEP, MOST_STEPS, MOST_TYPES, Seen } from "../src/frontend/lowering/void-loss/type-walk.js";
import { holdsAny, holdsOpen, holdsVoid, meets } from "../src/frontend/lowering/void-loss/void-types.js";
import { analyzeNarrowing } from "../src/frontend/narrowing/index.js";
import { OverlayChecker } from "../src/frontend/overlay/checker.js";
import { buildOverlay } from "../src/frontend/overlay/index.js";
import { loadProgram } from "../src/frontend/program.js";
import * as ts from "../src/frontend/ts7/adapter.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import { check, type Row } from "./two-lane-rows.js";
import { CAST, CONSTRAINED, FINITE } from "./void-finite-programs.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-budget-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/* A request to the checker blocks this process, vitest's timeout with it, and
 * one can take longer than anyone waits (array-like.ts). So another
 * process ends the checker, this one's child, when a test takes too long: the
 * request then throws and the test fails. */
let guard: ChildProcess;
beforeEach(() => {
  guard = spawn(process.execPath, ["-e", `setTimeout(() => require("node:child_process").spawnSync("pkill", ["-KILL", "-P", "${process.pid}", "tsc"]), 90_000)`], { stdio: "ignore" });
});
afterEach(() => { guard.kill(); });

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** Hands `use` the checker, the program's own files, and the types written in
 * `types`, by name. */
async function typed<T>(declared: string, types: Record<string, string>, use: (checker: ts.TypeChecker, of: (name: string) => ts.Type, files: ts.SourceFile[]) => T): Promise<T> {
  const entry = join(scratch, "types.ts");
  writeFileSync(entry, `${declared}\n${Object.entries(types).map(([k, t]) => `declare const ${k}: ${t};`).join("\n")}\nexport {};\n`);
  return withSourceWorld(async () => {
    const load = loadProgram(entry);
    try {
      const checker = load.program.getTypeChecker();
      const found = new Map<string, ts.Type>();
      for (const s of load.entry.statements) {
        if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) found.set((d.name as ts.Identifier).text, checker.getTypeAtLocation(d.name));
      }
      return use(checker, (name) => found.get(name)!, load.program.getSourceFiles().filter((f) => !f.isDeclarationFile));
    } finally {
      load.dispose();
    }
  });
}

/* Each member gives a type with a parameter of its own, new at every read: only
 * a member that names the interface's own parameter (`a: A`) is made anew. */
const MADE = `interface Two<A, B> {
  free<Y>(a: A): Two<Y, string>;
  turned<Y>(a: A): Two<string, Y>;
  other<Z>(a: A): Two<Z, string>;
  number<Y>(a: A): Two<Y, number>;
  both<Y, Z>(a: A): Two<Y, Z>;
  back<Y, Z>(a: A): Two<Z, Y>;
  twice<Y>(a: A): Two<Y, Y>;
  known<Y>(a: A): Two<Y, Map<Known, string[] | undefined>>;
  bound<Y extends { a: number }>(a: A): Two<Y, string>;
  within<Y>(a: A): Two<Y, Y[]>;
  literal<Y>(a: A): Two<Y, { y: Y }>;
  deep<Y>(a: A): Two<Y, string[][][][][][]>;
  again(): Two<A, B>;
}
interface Known { k: string }
interface One<A> { free<Y>(): One<Y> }`;

describe("types that count as one", () => {
  const reads = (names: readonly string[]): Promise<boolean[]> =>
    typed(MADE, { two: "Two<number, number>" }, (checker, of) => {
      const seen = new Seen(checker, []);
      let at = of("two");
      return names.map((name) => {
        at = checker.getReturnTypeOfSignature(checker.getCallSignatures(checker.getTypeOfSymbol(checker.getPropertyOfType(at, name)!))[0]!);
        return seen.isNew(at);
      });
    });
  test.each(["free", "turned", "both", "back", "twice", "known"])("%s, read twice", async (name) => {
    expect(await reads([name, name, name])).toEqual([true, false, false]);
  });
  // `within` and `literal`: `Pair<Y, Y[]>` is not `Pair<Z, Y[]>`.
  test.each(["bound", "within", "literal", "deep"])("not %s, read twice", async (name) => {
    expect(await reads([name, name, name])).toEqual([true, true, true]);
  });
  test("not two parameters, another place, argument or order", async () => {
    expect(await reads(["free", "turned", "other", "number", "both", "back", "twice"])).toEqual(Array(7).fill(true));
  });
  // All with the `Y` of one declaration: `same` is `P<Y, Y>`, `pair` is `P<Y, Y'>`.
  test("not two uses of one parameter that differ", async () => {
    const declared = `interface P<A, B> { x: A; y: B }
interface Q<A, B> { x: A; y: B }
type Obj<T> = { y: T };
interface K<X> { next<Y>(x: X): Made<X, Y> }
interface Made<X, Y> { same: P<Y, Y>; pair: P<X, Y>; one: P<Y, X>; other: Q<Y, X>; own: P<Y, Obj<Y>>; cross: P<Y, Obj<X>>; again: K<Y> }`;
    const answers = await typed(declared, { s: "K<string>", n: "K<number>" }, (checker, of) => {
      const member = (t: ts.Type, name: string): ts.Type => checker.getTypeOfSymbol(checker.getPropertyOfType(t, name)!);
      const next = (t: ts.Type): ts.Type => checker.getReturnTypeOfSignature(checker.getCallSignatures(member(t, "next"))[0]!);
      const [s, n] = [next(of("s")), next(of("n"))];
      const deeper = next(member(s, "again"));
      const seen = new Seen(checker, []);
      const types = [member(s, "same"), member(deeper, "pair"), member(s, "one"), member(n, "one"), member(s, "other"), member(s, "own"), member(deeper, "cross")];
      return [...types.map((t) => seen.isNew(t)), seen.isNew(member(n, "same"))];
    });
    expect(answers).toEqual([true, true, true, true, true, true, true, false]);
  });
});

/** Aliases that contain themselves: a type argument of theirs leads back. */
const SELF = `type Nest = Nest[];
type Tree = [name: string, kids: Tree[]];
type Ping = [n: number, pongs: Pong[]];
type Pong = [s: string, pings: Ping[]];
type Rose<T> = [value: T, kids: Rose<T>[]];
type Fixed = readonly Fixed[];
type FixedTree = readonly [name: string, kids: readonly FixedTree[]];
type Chain = [n: number, next?: Chain];
type Rest = [n: number, ...rest: Rest[]];`;
const SELVES = ["Nest", "Tree", "Ping", "Pong", "Rose<number>", "Fixed", "FixedTree", "Chain", "Rest"];

const chain = (name: string, n: number, last: string): string =>
  `${range(n - 1).map((i) => `interface ${name}${i} { n: ${name}${i + 1} }`).join("\n")}\ninterface ${name}${n - 1} { ${last} }`;
const DECLARED = `
interface Grow<T> { v: T; next?: Grow<T[]> }
interface Boxed<T> { next?: Boxed<{ x: T }>; v: T }
interface Even<T> { b?: Odd<T[]>; v: T }
interface Odd<T> { a?: Even<[T, T]>; w: T }
type Forks<T> = { t: "a"; v: T; n?: Forks<T | { a: T }> } | { t: "b"; v: T; n?: Forks<T | { b: T }> } | { t: "c"; v: T; n?: Forks<T | [T]> };
type Alias<T> = { v: T; next?: Alias<T[]> };
interface First<T> { end: { r: void }; next?: First<T[]> }
interface Last<T> { next?: Last<T[]>; end: { r: void } }
interface Box<X> { readonly x: X; map<Y>(f: (x: X) => Y): Box<Y>; each(f: (x: X) => void): void }
interface Pair<X> { readonly x: X; pair(): Pair<[X, X]> }
interface Twice<T> { v: T; next?: Twice<[T, T]> }
interface Turns<T> { a?: Turned<T[]>; v: T }
interface Turned<T> { b?: Turns<[T, T]>; v: T }
interface Maps<T> { v: T; next: Maps<Map<T, T>> }
interface Listed<T> extends Array<T> { gone: void }
interface Lists<T> { list: Listed<T>; next?: Lists<[T, T]> }
interface Like<L, X> extends Omit<readonly number[], "length"> { length: L; gap: void; kid?: X }
interface Likes<T> { list: Like<number, T>; next?: Likes<[T, T]> }
interface Texts<T> extends Omit<readonly number[], "length"> { length: string; next?: Texts<[T, T]> }
interface Counted<T, N extends 0[]> { list: Like<number, T>; next: N["length"] extends 22 ? null : Counted<[T, T], [...N, 0]> }
type Named<T> = [T, T];
interface CountedNamed<T, N extends 0[]> { list: Like<number, T>; next: N["length"] extends 40 ? null : CountedNamed<Named<T>, [...N, 0]> }
type Same<T> = T;
type Unnamed<T> = T extends unknown ? [value: T, kids: Unnamed<Same<T>[]>[]] : never;
${range(27).map((i) => `interface Step${i}<T> { list?: Like<number, T>; next: Step${i + 1}<[T, T]> }`).join("\n")}
interface Step27<T> { list: Like<number, T> }
interface Wide8<T> { v: T }
${range(8).map((i) => `interface Wide${i}<T> { a: Wide${i + 1}<T[]>; b: Wide${i + 1}<[T]>; c: Wide${i + 1}<{ x: T }>; d: Wide${i + 1}<T | null> }`).join("\n")}
interface Result<T, E> { value: T; error: E; map<U>(f: (x: T) => U): Result<U, E>; mapError<F>(f: (x: E) => F): Result<T, F>; swap(): Result<E, T> }
class Fault {}
${SELF}
type Up<T> = [value: T, kids: Up<T[]>[]];
interface Knot<T> { v: Tree; next?: Knot<[T, T, Tree]> }
type Deep0 = [1];
${range(20_000).map((i) => `type Deep${i + 1} = [Deep${i}];`).join("\n")}
${chain("Fits", MOST_DEEP, "")}
${chain("Over", MOST_DEEP + 1, "")}
${chain("Ends", MOST_DEEP - 1, "r: void")}
${chain("Any", MOST_DEEP - 1, "r: any")}
${range(400).map((i) => `interface L${i} { l${i}: 1 }\ninterface R${i} { r${i}: 1 }`).join("\n")}
type Left = ${range(400).map((i) => `L${i}`).join(" | ")};
type Right = ${range(400).map((i) => `R${i}`).join(" | ")};
`;
type Answer = boolean | "too many arguments" | "too deep" | "too many types" | "too many steps";
/** [type, holds a void, holds an any, holds a type parameter] */
const HOLDS: readonly [string, Answer, Answer, Answer][] = [
  ["Grow<number>", "too deep", "too deep", "too deep"],
  ["Grow<void>", true, "too deep", "too deep"],
  ["Boxed<number>", "too deep", "too deep", "too deep"],
  ["Even<number>", "too deep", "too deep", "too deep"],
  ["Alias<number>", "too deep", "too deep", "too deep"],
  ["First<number>", true, "too deep", "too deep"],
  // One request to the checker about these could take for ever.
  ["Twice<number>", "too deep", "too deep", "too deep"],
  ["Turns<number>", "too deep", "too deep", "too deep"],
  ["Maps<number>", "too deep", "too deep", "too deep"],
  // An array's own members are not looked at, however large its type is.
  ["Listed<number>", false, false, false],
  // An array to the checker, or not one, at every step.
  ["Lists<number>", "too many arguments", "too many arguments", "too many arguments"],
  ["Likes<number>", "too many arguments", "too many arguments", "too many arguments"],
  ["Texts<number>", "too many arguments", "too many arguments", "too many arguments"],
  // These double too, but end: also where one request takes a second or more.
  ["Counted<number, []>", false, false, false],
  // The checker doesn't go into a type an alias declares: no request is large.
  ["CountedNamed<number, []>", false, false, false],
  ["Step0<number>", false, false, false],
  // An array only through its argument, so its `gap: void` is not looked at.
  ...["Nest", "Tree", "1"].map((t): [string, Answer, Answer, Answer] => [`Like<number, ${t}>`, false, false, false]),
  // Looked into, it is open: `Omit` leaves it a computed type, that of `Symbol.unscopables`.
  ["Like<string, Nest>", true, false, true],
  // Not deep.
  ["Wide0<number>", "too many types", "too many types", "too many types"],
  // Behind the types that never end.
  ["Last<number>", "too deep", "too deep", "too deep"],
  ["Box<number>", false, false, false],
  // Only the type argument shows it.
  ["Set<void>", true, false, false],
  ["Fits0", false, false, false],
  ["Over0", "too deep", "too deep", "too deep"],
  // Deeper than the stack goes.
  ["Ends0", true, false, false],
  ["Any0", false, true, false],
  ...[...SELVES, "Set<Nest>", "Map<string, Set<Tree>>"].map((t): [string, Answer, Answer, Answer] => [t, false, false, false]),
  ["Rose<void>", true, false, false],
  ["Rose<any>", false, true, false],
  ["Up<number>", "too deep", "too deep", "too deep"],
  ["Knot<number>", "too deep", "too deep", "too deep"],
];
/** [from, to, does an `any` of the first meet a void of the second] */
const MEET: readonly [string, string, Answer][] = [
  ["Box<any>", "Box<number>", false],
  ["Box<any>", "Box<void>", true],
  ["Result<any, Fault>", "Result<number, string>", false],
  ["Result<string, any>", "Result<string, void>", true],
  ["Grow<any>", "Grow<number>", "too deep"],
  ["Pair<any>", "Pair<number>", "too deep"],
  ["Twice<any>", "Twice<number>", "too deep"],
  ["Maps<any>", "Maps<number>", "too deep"],
  ["Any0", "Ends0", true],
  ["Ends0", "Any0", false],
  ["Fits0", "Fits0", false],
  ["Over0", "Over0", "too deep"],
  ["Left", "Right", false],
  // Few types, but too many steps.
  ["Forks<number>", "Forks<string>", "too many steps"],
  ...SELVES.map((t): [string, string, Answer] => [t, t, false]),
  ["Ping", "Pong", false],
  ["Rose<any>", "Rose<number>", false],
  ["Rose<any>", "Rose<void>", true],
  // The first has no type arguments, so nothing has gone through the second's.
  ["Fits0", "Tree", false],
  ["Fits0", "Up<number>", false],
  ["Fits0", "Deep20000", false],
  // The same, and nothing ends the count of the last two's arguments.
  ["Any0", "Like<number, Nest>", false],
  ["Any0", "Like<number, Up<number>>", false],
  ["Any0", "Like<number, Unnamed<number>>", false],
];
const isAny = (t: ts.Type): boolean => (t.flags & ts.TypeFlags.Any) !== 0;
const answer = (ask: () => boolean): Answer => {
  try {
    return ask();
  } catch (e) {
    if (e instanceof GaveUp) return e.message.includes(`after ${MOST_STEPS} steps;`) ? "too many steps" : e.message.includes(`after ${MOST_TYPES} types;`) ? "too many types" : e.message.includes(`after ${MANY_ARGUMENTS} type arguments`) ? "too many arguments" : "too deep";
    throw e;
  }
};

describe("what the walks answer", () => {
  test.each(HOLDS)("%s", async (type, ...answers) => {
    expect(await typed(DECLARED, { t: type }, (checker, of) => [holdsVoid, holdsAny, holdsOpen].map((holds) => answer(() => holds(checker, of("t")))))).toEqual(answers);
  }, 120_000);
  test.each(MEET)("%s used as %s", async (from, to, expected) => {
    expect(await typed(DECLARED, { from, to }, (checker, of) => answer(() => meets(checker, of("from"), of("to"), (a, b) => isAny(a) && !isAny(b) && holdsVoid(checker, b))))).toBe(expected);
  }, 120_000);
});

/* The answer must be the checker's own, whatever makes a type an array or keeps
 * it from being one: these are the ones a rule could get wrong. */
const ARRAYS = `${DECLARED}
interface Sub<T> extends Listed<T[]> { more: T }
class Own<T> extends Array<T> { own = 1 }
class Hidden<T> { private concat = 1; length = 0; constructor(readonly t: T) {} }
interface Concat<C, X> extends Omit<readonly number[], "concat"> { concat: C; kid?: X }
/* The checker takes the generic for an array, but not every use of it is one. */
interface Bound<T extends string> extends Omit<readonly number[], "length"> { length: T extends "a" ? string : number }
interface Keyed<T> extends Omit<readonly number[], "length"> { length: keyof T extends "a" ? string : number }
interface Optional<T> extends Omit<readonly T[], "map"> { map?: (readonly T[])["map"] }
interface Unindexed<T> extends Pick<readonly T[], Exclude<keyof (readonly T[]), number>> { t: T }
interface Textual<T> { length: number; readonly [n: number]: string; concat(...s: string[]): string; indexOf(s: string): number; lastIndexOf(s: string): number; slice(a?: number, b?: number): string; t: T }
type Loose<T> = { [K in keyof (readonly T[])]: any };
interface Loosened<T> extends Loose<T> { t: T }
type Nulled<T> = { [K in keyof T]: T[K] | null };
/* What a type doesn't list itself, the checker looks for in the global Function
 * and Object. */
interface Bare<T> extends Omit<readonly number[], "length"> { t: T }
interface Fn<T> extends Omit<readonly number[], "length"> { (x: T): void; gap: void }
interface New<T> extends Omit<readonly number[], "length"> { new (x: T): object; gap: void }
interface FnText<T> extends Omit<readonly number[], "length"> { (x: T): void; length: string }
interface FnLess<T> extends Omit<readonly number[], "length" | "concat"> { (x: T): void }
declare global { interface Object { reduceRight: (readonly number[])["reduceRight"] } }
interface Rightless<T> extends Omit<readonly number[], "reduceRight"> { t: T }
/* A generic that directly extends an array is one in every use, unless … */
interface ArrRo<T> extends ReadonlyArray<T> { q: T }
interface ArrFn<T> extends Array<T> { (x: T): void }
interface ArrIdx<T> extends Array<T> { [n: number]: T }
interface ArrPop<T> extends Array<T> { pop(): never }
/* … it declares a member anew: here, in another declaration, by another name, in a class. */
// @ts-ignore
interface ArrCond<T> extends Array<T> { length: T extends "a" ? string : number }
// @ts-ignore
interface ArrIgnored<T> extends Array<T> { length: string }
interface ArrDeepIgnored<T> extends ArrIgnored<T> { q: T }
// @ts-ignore
interface ArrMerged<T> extends Array<T> { q: T }
interface ArrMerged<T> { length: T extends "a" ? string : number }
declare const LENGTH: "length";
// @ts-ignore
interface ArrLate<T> extends Array<T> { [LENGTH]: string }
// @ts-ignore
class OwnPriv<T> extends Array<T> { private concat = 1 }
// @ts-ignore
class OwnMerged<T> extends Array<T> {}
interface OwnMerged<T> { concat: T }
/* … another base has the same members, changed. */
// @ts-ignore
interface ArrBefore<T> extends Partial<Listed<T>>, Array<T> { q: T }
// @ts-ignore
interface ArrAfter<T> extends Array<T>, Partial<Listed<T>> { q: T }
/* … the array is another one. */
interface ArrPart<T> extends Partial<Listed<T>> { q: T }
namespace Mine {
  export interface Array<T> extends Omit<readonly T[], "length"> { length: string }
  export interface ReadonlyArray<T> { t: T }
  export interface Text<T> extends Array<T> { q: T }
  export interface True<T> extends Listed<T> { q: T }
}
type E1<T> = [[T, T], [T, T]];
type E3<T> = E1<E1<E1<T>>>;
`;
const LIKE: readonly [string, boolean][] = [
  ...SELVES.map((t): [string, boolean] => [t, true]),
  ["Up<number>", true], ["Deep20000", true], ["Set<Nest>", false], ["Map<string, Set<Tree>>", false], ["Set<number>", false],
  ["number[]", true], ["readonly Nest[]", true], ["[]", true], ["[number, string?]", true], ["readonly [a: 1, ...b: string[]]", true], ["[...string[], 1]", true],
  ["Listed<number>", true], ["Sub<Tree>", true], ["Own<Nest>", true], ["Hidden<number>", false], ["ReadonlySet<Nest>", false], ["ArrayLike<Nest>", false], ["ConcatArray<Nest>", false],
  ...["1", "Nest", "Tree", "Up<number>", "Unnamed<number>", "E3<E3<number>>"].flatMap((x): [string, boolean][] => [[`Like<number, ${x}>`, true], [`Like<string, ${x}>`, false]]),
  ["Like<any, 1>", true], ["Like<never, 1>", true], ["Like<5 | 6, 1>", true], ["Like<number & { b: 1 }, 1>", true], ["Like<number | string, 1>", false], ["Like<number | undefined, 1>", false], ["Like<unknown, 1>", false],
  ["Concat<any, Nest>", true], ["Concat<() => string, Nest>", false], ["Concat<(...x: any[]) => number[], Nest>", true],
  ['Bound<"a">', false], ['Bound<"b">', true], ["Keyed<{ a: 1 }>", false], ["Keyed<{ b: 1 }>", true],
  ["Optional<number>", false], ["Unindexed<number>", false], ["Textual<Nest>", false], ["Loosened<Nest>", true],
  ["Bare<number>", false], ["Fn<number>", true], ["Fn<Nest>", true], ["New<number>", true], ["New<Tree>", true], ["FnText<number>", false], ["FnLess<number>", false], ["Rightless<number>", true],
  ["ArrRo<Nest>", true], ["ArrFn<number>", true], ["ArrIdx<number>", true], ["ArrPop<number>", true],
  ['ArrCond<"a">', false], ['ArrCond<"b">', true], ["ArrIgnored<number>", false], ["ArrDeepIgnored<number>", false], ['ArrMerged<"a">', false], ['ArrMerged<"b">', true], ["ArrLate<number>", false],
  ["OwnPriv<number>", false], ["OwnMerged<number>", false], ["ArrBefore<number>", false], ["ArrAfter<number>", true], ["ArrPart<number>", false], ["Mine.Text<number>", false], ["Mine.True<number>", true],
  ["Fn<number> & { y: 1 }", true], ["Bare<number> & (() => void)", true], ["Bare<number> & (new () => object)", true], ["Fn<number> | New<number>", true], ["Fn<number> | Bare<number>", false],
  ["Omit<number[], 'length'>", false], ["Partial<number[]>", true], ["Partial<Listed<number>>", false], ["Nulled<[1, 2]>", true],
];
describe("is it like an array", () => {
  test("as the checker says", async () => {
    const types = Object.fromEntries(LIKE.map(([t], i) => [`t${i}`, t]));
    const answers = await typed(ARRAYS, types, (checker, of) => LIKE.map(([t], i) => [t, new Seen(checker, []).isArrayLike(of(`t${i}`)), checker.isArrayLikeType(of(`t${i}`))]));
    expect(answers).toEqual(LIKE.map(([t, like]) => [t, like, like]));
  }, 120_000);
});

/** [what a program adds to the library's arrays, a type, is it like an array];
 * the checker is asked about each. */
const ADDED: readonly [string, string, boolean][] = [
  ["interface ReadonlyArray<T> { more: T }", "Listed<number>", false],
  ["interface ReadonlyArray<T> { more: T }", "ArrRo<number>", true],
  ['interface Array<T> { more: T extends "a" ? string : number } interface ReadonlyArray<T> { more: number }', 'Listed<"a">', false],
  ['interface Array<T> { more: T extends "a" ? string : number } interface ReadonlyArray<T> { more: number }', 'Listed<"b">', true],
  ["interface ReadonlyArray<T> { indexOf(text: string, exact: boolean): string }", "Listed<number>", false],
  ["interface ReadonlyArray<T> { [name: `a${string}`]: number }", "Listed<number>", false],
  ["interface ReadonlyArray<T> { (): T }", "Listed<number>", false],
  ["interface ReadonlyArray<T> { new (): T }", "Listed<number>", false],
  ["interface More<T> { more: T } interface ReadonlyArray<T> extends More<T> {}", "Listed<number>", false],
  ["interface Array<T> { indexOf(text: string, exact: boolean): string }", "Listed<number>", true],
  // To a type that the arrays' members name, or that one of those extends.
  ["interface ArrayIterator<T> { other?: (x: T) => void }", "Listed<never>", false],
  ["interface ArrayIterator<T> { other?: (x: T) => void }", "Listed<number>", true],
  ["interface ConcatArray<T> { other?: (x: T) => void }", "Listed<never>", false],
  ["interface ConcatArray<T> { other?: (x: T) => void }", "ArrRo<never>", false],
  ["interface IteratorObject<T, TReturn, TNext> { other?: (x: T) => void }", "Listed<never>", false],
  ["interface IteratorYieldResult<TYield> { other?: (x: TYield) => void }", "Listed<never>", false],
  ["interface ArrayIterator<T> { other?: { [K in keyof T]-?: T[K] } }", "Listed<number>", false],
  ["interface ArrayIterator<T> { other?: { [K in keyof T]-?: T[K] } }", "Listed<never>", true],
  ["interface ArrayIterator<T> extends Set<(x: T) => void> {}", "Listed<never>", false],
  ["interface More<T> { more?: (x: T) => void } interface ConcatArray<T> extends More<T> {}", "Listed<never>", false],
  ["interface More { [name: string]: any } interface ConcatArray<T> extends More {}", "Listed<number>", true],
  ["interface More { (): 1 } interface ConcatArray<T> extends More {}", "Listed<number>", true],
  ["interface More { new (): 1 } interface ConcatArray<T> extends More {}", "Listed<number>", true],
  ["namespace ConcatArray { const more: 1 }", "Listed<number>", true],
  // A second base: the checker is asked, also where the array's members win.
  ["", "ArrBefore<number>", false],
  ["", "ArrAfter<number>", true],
];
const LISTED_TOO = `interface Listed<T> extends Array<T> { gone: void }
interface ArrRo<T> extends ReadonlyArray<T> { gone: void }
interface ArrBefore<T> extends Partial<Listed<T>>, Array<T> { gone: void }
interface ArrAfter<T> extends Array<T>, Partial<Listed<T>> { gone: void }`;
describe("is it like an array, and is the checker asked, where something is unusual", () => {
  test.each(ADDED)("%s %s", async (added, type, like) => {
    const [answer, asked, checkers] = await typed(`declare global { ${added} }\n${LISTED_TOO}`, { t: type }, (checker, of) => {
      const request = vi.spyOn(checker, "isArrayLikeType");
      const answer = new Seen(checker, []).isArrayLike(of("t"));
      return [answer, request.mock.calls.length, checker.isArrayLikeType(of("t"))];
    });
    expect([answer, asked, checkers]).toEqual([like, 1, like]);
  }, 120_000);
});

/* An array of `never` at one use and not at another: the generic is remembered,
 * and must not answer for both. */
const PICKED = "interface Picked<T> extends Array<T extends string ? T : never> { gone: void; more?: T }";
test.each([
  ["", [[true, 0], [true, 0]]],
  ["interface ArrayIterator<T> { other?: (x: T) => void }", [[true, 1], [false, 1]]],
  ["interface ConcatArray<T> { other?: (x: T) => void }", [[true, 1], [false, 1]]],
  // Nothing that is compared: an empty one and a base like those of @types/node, and other types.
  ["interface ArrayIterator<T> {}", [[true, 0], [true, 0]]],
  ["interface At<T> { at(i: number): T | undefined } interface Array<T> extends At<T> {} interface ReadonlyArray<T> extends At<T> {}", [[true, 0], [true, 0]]],
  ["interface Set<T> { other?: (x: T) => void } interface String { other?: (x: this) => void }", [[true, 0], [true, 0]]],
])("an array of never at one use only: %s", async (added, expected) => {
  const found = await typed(`declare global { ${added} }\n${PICKED}`, { some: 'Picked<"a">', none: "Picked<number>" }, (checker, of) => ["some", "none"].map((name) => {
    const like = checker.isArrayLikeType(of(name));
    const request = vi.spyOn(checker, "isArrayLikeType");
    const answer = new Seen(checker, []).isArrayLike(of(name)), asked = request.mock.calls.length;
    request.mockRestore();
    expect(answer).toBe(like);
    return [answer, asked];
  }));
  expect(found).toEqual(expected);
}, 120_000);

/* Each request about a `Listed<…>` in Lists costs twice the one before, 25 s
 * for the last (GH #1169): none may be made. */
test("a generic that extends an array is asked about once, not at each size", async () => {
  const [answers, asked] = await typed(DECLARED, { t: "Lists<number>" }, (checker, of) => {
    const request = vi.spyOn(checker, "isArrayLikeType");
    return [answer(() => holdsVoid(checker, of("t"))), request.mock.calls.filter(([t]) => checker.getTypeArguments(t as ts.TypeReference).length > 0).length];
  });
  expect([answers, asked]).toEqual(["too many arguments", 0]);
}, 120_000);

/* The narrowing overlay's checker answers for a program of its own, with the
 * nodes of the first. */
test("the same under the overlay's checker", async () => {
  const src = `type A = { k: "a"; a: number } | { k: "b"; b: number };
let x: A = { k: "a", a: 1 };
const put = (): void => { x = { k: "b", b: 4 }; };
if (x.k === "a") { put(); const y = x; console.log(y); }
interface Listed<T> extends Array<T> { gone: void }
// @ts-ignore
interface ArrIgnored<T> extends Array<T> { length: string; gone: void }
declare const listed: Listed<number>;
declare const ignored: ArrIgnored<number>;
`;
  const entry = join(scratch, "overlay.ts");
  writeFileSync(entry, `${src}export {};\n`);
  const found = await withSourceWorld(async () => {
    const load = loadProgram(entry);
    const { overlay } = buildOverlay(load.program, analyzeNarrowing(load.program.getTypeChecker(), load.program.getSourceFiles()));
    try {
      const checker = overlay!.program.getTypeChecker();
      expect(checker).toBeInstanceOf(OverlayChecker);
      const request = vi.spyOn(checker, "isArrayLikeType");
      const last = load.entry.statements.filter(ts.isVariableStatement).slice(-2).map((s) => checker.getTypeAtLocation(s.declarationList.declarations[0]!.name));
      return last.map((t) => [new Seen(checker, []).isArrayLike(t), holdsVoid(checker, t), request.mock.calls.filter(([asked]) => asked === t).length]);
    } finally {
      overlay?.dispose();
      load.dispose();
    }
  });
  expect(found).toEqual([[true, false, 0], [false, true, 2]]);
}, 120_000);

const API = `interface Api { g<T extends string>(k: T): { n: number }; v: number }
const api: Api = { g(k: string) { return { n: k.length }; }, v: 1 };
`;
const END = `console.log(api.g("abc").n);`;
const row = (id: string, src: string): Row => ({ id, src: `${API}${src}\nexport {};\n` });
const refused = (id: string, src: string, hint: RegExp): Row => ({ ...row(id, src), refuses: /SC/, refusesHint: hint });
/** The message names the type and the line. */
const gaveUp = (type: string, line: number): RegExp =>
  new RegExp(`main\\.ts:${line} the check for values lost to void gave up on '${type.replace(/[[\]{}|<>()]/g, "\\$&")}'.*: it was not done after ${MOST_DEEP} types, each inside the one before; use a type`);

const GROW = "interface Grow<T> { v: T; next?: Grow<T[]> }\n";
const BOX = `class Box<X> {
  constructor(readonly x: X) {}
  map<Y>(f: (x: X) => Y): Box<Y> { return new Box(f(this.x)); }
  each(f: (x: X) => void): void { f(this.x); }
}
`;

test("the check ends at the first type it gives up on", async () => {
  const src = `${GROW}function a(x: Grow<number>): Grow<number> { return x; }\nfunction b(x: Grow<string>): Grow<string> { return x; }\n`;
  const rules = await typed(src, {}, (checker, _, files) => sourceLosses(files, checker).losses.map((l) => l.rule));
  expect(rules).toEqual(["U1"]);
}, 120_000);

/* What is behind a mapped type's name is asked only of a program that uses a
 * generic with void. */
const VOID_USE = `const run = <U>(g: () => U): U => g();\nrun<void>(() => {});\n`;
const lossesOf = (src: string): Promise<string[]> => typed(src, {}, (checker, _, files) => sourceLosses(files, checker).losses.map((l) => l.rule));
const LISTED = `interface List<T> { readonly size: number; chunk(n: number): List<T[]> }\nfunction load(x: any): Readonly<Record<string, List<number>>> { return x; }\n`;
const FORGETS = `const from: { f: () => any; n: any } = { f: () => 5, n: 1 };\nconst to = from as Partial<{ f: () => void; n: number }>;\n`;
const into = (type: string): string => `function load<T extends string, O extends object>(x: any): ${type} { return x; }\n`;
test.each([
  ["a type that never ends", LISTED, [], ["U1"]],
  // Built before the names were looked into, so it must go on building.
  ["a cast to a function that gives nothing", FORGETS, [], ["L3"]],
  ["no type parameter", into("Readonly<Record<string, number>>"), [], []],
  ["what a constructor gives", into("Readonly<{ make: new () => T }>"), [], ["L4"]],
  ["another name in a function", into("Readonly<{ f: () => Partial<O> }>"), [], ["L4"]],
  ["texts of any string", into("Readonly<{ a: `a${string}`; b: Uppercase<string>; c: keyof { x: 1 } }>"), [], []],
])("behind a name: %s", async (_, src, without, withVoid) => {
  expect(await lossesOf(src)).toEqual(without);
  expect(await lossesOf(`${VOID_USE}${src}`)).toEqual(withVoid);
}, 120_000);

test("behind a name: giving up names the place", async () => {
  // (Two places wait for the end, and the second is no last node either.)
  const src = `${VOID_USE}function first(p: any): Readonly<Record<string, number>> { return p; }\n${LISTED}`;
  const places = await typed(src, {}, (checker, _, files) => sourceLosses(files, checker).losses.map((l) => [l.rule, src.slice(0, l.loc.start).split("\n").length, src.slice(l.loc.start, l.loc.end)]));
  expect(places).toEqual([["U1", 5, "x"]]);
}, 120_000);

test("types behind names are looked at once for each question", async () => {
  const [types, places] = [40, 5];
  const linked = (places: number): string => range(types).map((i) => `interface I${i} { a?: Readonly<Record<string, I${(i + 1) % types}>>; b?: Partial<I${(i * 7 + 3) % types}>; n${i}?: number }\n`).join("") + range(places).map((i) => `function l${i}(x: any): I${i} { return x; }\n`).join("");
  const count = (src: string): Promise<number> => typed(src, {}, (checker, _, files) => {
    const asked = vi.spyOn(checker, "getPropertiesOfType");
    expect(sourceLosses(files, checker).losses).toEqual([]);
    return asked.mock.calls.length;
  });
  /** How many the places add to what the check asks of the type arguments the interfaces write. */
  const looks = async (before: string): Promise<number> => await count(before + linked(places)) - await count(before + linked(0));
  // An interface, its `Record` and its `Partial`: one question looks at each.
  const once = 3 * types * places;
  const [without, withVoid] = [await looks(""), await looks(VOID_USE)];
  expect(without).toBeGreaterThanOrEqual(once);
  expect(without).toBeLessThan(1.5 * once);
  // holdsVoid, and the two walks of holdsOpen.
  expect(withVoid).toBeLessThan(3.5 * once);
}, 120_000);

const PROGRAMS: Row[] = [
  row("box-map", `${BOX}const b = new Box(1).map((x) => "s" + x);\nconst j: any = JSON.parse("[1]");\nconst c: Box<any> = new Box(j);\nb.each((s) => { console.log(s); });\nconsole.log(b.map((s) => [s]).map((l) => l.length).x, c.x[0]);\n${END}`),
  row("result", `class Fault { constructor(readonly text: string) {} }\nclass Result<T, E> {\n  constructor(readonly value: T, readonly error: E) {}\n  map<U>(f: (x: T) => U): Result<U, E> { return new Result(f(this.value), this.error); }\n  mapError<F>(f: (x: E) => F): Result<T, F> { return new Result(this.value, f(this.error)); }\n}\nconst r = new Result(1, new Fault("f")).map((x) => "v" + x).mapError((e) => e.text.length);\nconsole.log(r.value, r.error);\n${END}`),
  // A value in every place a question is asked of.
  refused("grow-value", `${GROW}function f(x: Grow<number>): Grow<number> { return x; }\n${END}`, gaveUp("Grow<number>", 4)),
  refused("grow-cast", `${GROW}function f(x: unknown): void { x as Grow<number>; }\n${END}`, gaveUp("Grow<number>", 4)),
  refused("grow-predicate", `${GROW}function f(x: unknown): x is Grow<number> { return x === null; }\n${END}`, gaveUp("Grow<number>", 4)),
  refused("grow-argument", `${GROW}function f(x: Set<Grow<number>>): void {}\n${END}`, gaveUp("Grow<number>", 4)),
  refused("grow-in-type", `${GROW}function f(x: {\n  a: Set<Grow<number>>;\n}): void {}\n${END}`, gaveUp("Grow<number>", 5)),
  refused("grow-target", `${GROW}function f(x: Grow<number>[], j: any): void { [x[0]] = j; }\n${END}`, gaveUp("Grow<number>", 4)),
  // Not larger, but new at every use: the message names this case too.
  refused("constrained-map", `class Box<T> { constructor(public v: T) {} map<U extends object>(f: (v: T) => U): Box<U> { return new Box(f(this.v)); } }\nconst a = new Box(1);\nconst b: Box<number> = a;\nconsole.log(b.map((n) => ({ n })).v.n);\n${END}`, /gave up on 'Box<.*a type parameter that has a constraint \('map<U extends object>/),
  // A value lost, in a program with such a type.
  refused("lost-first", `${GROW}const g: () => void = () => 5;\nfunction f(x: Grow<number>): Grow<number> { return x; }\n${END}`, /this function's result would be lost/),
  refused("lost-inside", `interface Grow<T> { next?: Grow<T[]>; end: { r: void } }\nfunction f(j: any): Grow<number> { return j; }\n${END}`, /gave up on|would be lost/),
  // The members of an array are not looked at, and this one is none (array-like.ts).
  ...["ArrayIterator", "ConcatArray"].map((added) => refused(`lost-beside-${added}`, `declare global { interface ${added}<T> { other?: (x: T) => void } }\ninterface W<T> extends Array<never> { r: void; q?: T }\nfunction is(x: unknown): x is W<number> { return true; }\nconst o: unknown = Object.assign([], { r: 5 });\nfunction f(x: unknown): void { if (is(x)) return x.r; }\nconst v: any = f(o);\nconsole.log(v);\n${END}`, /at main\.ts:5 a type predicate may call any value void/)),
  refused("lost-box", `${BOX}const g: () => void = () => new Box(1).map((x) => x + 1).x;\nconst w: any = g();\nconsole.log(w);\n${END}`, /this function's result would be lost/),
];

/* A generic class with a method that gives the class with another type
 * argument, beside an interface member with a closed slot. */
const ECHO = `interface Echo { of<T>(v: T): T }\nlet calls = 0;\nconst echo: Echo = { of(v) { calls++; return v; } };\n`;
const BOXED = `class Box<T> { constructor(public v: T) {} map<U>(f: (v: T) => U): Box<U> { return new Box(f(this.v)); } }\nconst a = new Box(1);\n`;
const beside = (id: string, src: string): Row => ({ id, src: `${src}\nexport {};\n` });
PROGRAMS.push(
  beside("box-beside-echo", `${ECHO}${BOXED}console.log(echo.of(1), a.map((n) => n + 1).v);`),
  beside("box-into-echo", `${ECHO}${BOXED}console.log(echo.of(a) === a, echo.of(a).v);`),
  beside("box-echo-map", `${ECHO}${BOXED}console.log(echo.of(a).map((n) => n + 1).v);`),
  beside("box-two-arguments", `interface E { of<T>(a: T, b: T): T }\nconst e: E = { of(a, b) { return b; } };\n${BOXED}console.log(e.of(new Box(1), new Box(2)).v, e.of(1, 2));`),
  beside("box-two-uses", `${ECHO}${BOXED}const b = new Box("x");\nconsole.log(echo.of(a) === a, echo.of(b).v, echo.of(a).map((n) => n + 1).v, echo.of(b) instanceof Box);`),
  beside("box-beside-generic", `interface L { all<T>(l: T): number }\nconst l: L = { all(q: unknown) { return q === undefined ? 0 : 1; } };\n${BOXED}console.log(l.all(a), a.map((n) => n + 1).v);`),
  beside("box-beside-overloads", `interface One { blueprint: string }\ninterface Row { comp: string; row: string }\ninterface Over { get(name: string): One; get(comp: string, row: string): Row }\nfunction f(name: string): One;\nfunction f(comp: string, row: string): Row;\nfunction f(name: string, row?: string): One | Row { return row !== undefined ? { comp: name, row } : { blueprint: name }; }\nconst over: Over = { get get() { return f; } };\nconsole.log(over.get("a").blueprint);\n${BOXED}console.log(a.map((n) => n + 1).v);`),
  // `zip` gives a `List<[T, U]>`, whose `zip` a `List<[[T, U], V]>`, and so on.
  { ...beside("list-zip", `${ECHO}class List<T> { items: T[] = []; add(v: T): this { this.items.push(v); return this; } zip<U>(o: List<U>): List<[T, U]> { const r = new List<[T, U]>(); this.items.forEach((x, i) => r.add([x, o.items[i]!])); return r; } }\nconst l = new List<number>().add(1);\nconsole.log(echo.of(l).items, echo.of(l) === l);`), refuses: /SC/, refusesHint: /gave up on 'List<.*: it was not done after \d+ types, each inside the one before/ },
);

/* A closed slot, as in the programs these were found with. */
const CHOICE = `interface Field { readonly name: string; readonly names?: string }
interface Slot { choice<N extends string>(name: string): Field & { readonly names?: N } }
const slot: Slot = { choice(name: string) { return { name }; } };
console.log(slot.choice<"a" | "b">("team").name);
`;
for (const r of FINITE) PROGRAMS.push({ id: r.id, src: `${CHOICE}${r.src}\nexport {};\n` });
for (const r of CAST) PROGRAMS.push({ id: r.id, src: `${CHOICE}${r.src}\nexport {};\n`, refuses: /SC/, refusesHint: /a value cast to 'undefined' would be lost/ });
for (const r of CONSTRAINED) PROGRAMS.push({ id: r.id, src: `${CHOICE}${r.src}\nexport {};\n`, refuses: /SC/, refusesHint: /an 'any' this function gives would be lost in a place of type/ });

describe.each(["wasm", "wasm-native"] as const)("on %s", (backend) => {
  test.each(PROGRAMS.map((r) => [r.id, r] as const))("%s", async (_, r) => {
    await check(r, backend);
  }, 120_000);
});
