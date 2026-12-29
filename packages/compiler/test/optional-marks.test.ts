/* OptionalMarks (frontend/lowering/optional-marks.ts): do two types agree on
 * which properties may be absent? Asked of types alone, with no program built:
 * two types of one recursive record are no case an export reaches today, and
 * the answers about them must end and be right all the same. */
import { afterAll, describe, expect, test } from "vitest";
import { OptionalMarks } from "../src/frontend/lowering/optional-marks.js";
import { ad, buildTwoWorlds, type TwoWorlds } from "./ts7/harness.js";

const host = new ad.Ts7Host();
const worlds: TwoWorlds[] = [];
afterAll(() => {
  for (const w of worlds) w.dispose();
  host.close();
});

/** Do the types `Made` and `Declared` of `source` agree? Asked in both
 * directions, and twice of one instance. */
function agree(source: string): boolean {
  const w = buildTwoWorlds({ "main.ts": `${source}\nexport {};\n` }, host);
  worlds.push(w);
  const checker = w.p7.getTypeChecker();
  const named = (name: string): ad.Type => {
    const d = w.p7.getSourceFile(w.files[0]!)!.statements.find((s) => (ad.isTypeAliasDeclaration(s) || ad.isInterfaceDeclaration(s)) && s.name.text === name);
    return checker.getTypeAtLocation(d!)!;
  };
  const [a, b] = [named("Made"), named("Declared")];
  // No lowering is there to map a type. Two members with one list of names
  // are asked about without it; `never` says that is enough for the rows.
  const never = (): boolean => false;
  const marks = new OptionalMarks(checker, never);
  const first = marks.agree(a, b);
  expect(marks.agree(a, b), "asked again").toBe(first);
  expect(new OptionalMarks(checker, never).agree(b, a), "the other way round").toBe(first);
  return first;
}

/** A union of `n` members that lead back to it, the last with `x?` or not. */
const many = (n: number, name: string, last: boolean): string =>
  `type ${name} = ${Array.from({ length: n }, (_, i) => `{ k: "k${i}"; kids: ${name}[]; ${i < n - 1 || last ? "x?: number" : "x: number | undefined"} }`).join(" | ")};\n`;

/** Two members in one order and in the other, with a tag of type `a` or `b`:
 * they agree only if no value has both tags. */
const tagged = (a: string, b: string): string => `declare const n: number;
enum E { A = 1, B = 2, T = "text" } enum D { A = 1, B = 2, T = "text" } enum C1 { N = n, M = 1 } enum C2 { N = n, M = 1 }
type M1 = { k: ${a}; x?: number }; type M2 = { k: ${b}; x: number | undefined };
type Made = M1 | M2; type Declared = M2 | { k: ${a}; x?: number };`;

const ROWS: [string, boolean, string][] = [
  ["the same marks", true, `type Made = { a: number; x?: number }; type Declared = { a: number; x?: number };`],
  ["one mark", false, `type Made = { x: number | undefined }; type Declared = { x?: number };`],
  ["types that lead back to themselves", true, `interface Made { up?: Made; kids: Made[] } interface Declared { up?: Declared; kids: Declared[] }`],
  ["the same, with one mark behind the way back", false, `interface Made { kids: Made[]; x: number | undefined } interface Declared { kids: Declared[]; x?: number }`],
  // X and Y are compared once from each side.
  ["a union asks again for a pair that failed", false, `type X = { x: number | undefined }; type Y = { x?: number };
type Made = X; type Declared = X | Y;`],
  // A1 and B1 are compared inside of each other: B goes with B1 only while A
  // is open with A1, and A turns out not to go with it.
  ["a yes that rested on a pair that failed", false, `interface A { b: B; x: number | undefined } interface B { a: A | null }
interface A3 { b: B3; x?: number } interface B3 { a: A3 | null }
interface A1 { b: B1; x?: number } interface B1 { a: A1 | null }
interface A2 { b: B2; x: number | undefined } interface B2 { a: A2 | null }
type Made = { u: (A | A3)[]; w: B }; type Declared = { u: (A1 | A2)[]; w: B1 };`],
  ["members in another order", true, `type Made = { k: "b"; x: number | undefined } | { k: "a"; x?: number }; type Declared = { k: "a"; x?: number } | { k: "b"; x: number | undefined };`],
  ["each member agrees with one of another tag only", false, `type Made = { k: "a"; x: number | undefined } | { k: "b"; x?: number }; type Declared = { k: "a"; x?: number } | { k: "b"; x: number | undefined };`],
  ["a tag of several texts", false, `type Made = { k: "a" | "b"; x: number | undefined } | { k: "c"; x?: number }; type Declared = { k: "b" | "d"; x?: number } | { k: "e"; x: number | undefined };`],
  ["tags in a tuple", false, `type Made = { t: [1, "a"]; x: number | undefined } | { t: [1, "b"]; x?: number }; type Declared = { t: [1, "a"]; x?: number } | { t: [1, "b"]; x: number | undefined };`],
  ["a member whose tag the other side lacks", true, `type Made = { k: "a"; x?: number }; type Declared = { k: "a"; x?: number } | { k: "b"; x: number | undefined };`],
  ["tags that may be absent tell nothing", false, `type Made = { k?: "a"; x: number | undefined }; type Declared = { k?: "b"; x?: number } | { k: "c"; x: number | undefined };`],
  // One value can be the first member of Made and the second of Declared.
  ["a member that agrees with one of two it can be", false, `type Made = { k: string; x: number | undefined }; type Declared = { k: "a"; x: number | undefined } | { k: string; x?: number };`],
  ["tags that are a text and any text, on both sides", false, `type Made = { k: "a"; x?: number } | { k: string; x: number | undefined }; type Declared = { k: "a"; x?: number } | { k: string; x: number | undefined };`],
  ["tags of two kinds", true, `type Made = { k: string; x?: number } | { k: number; x: number | undefined }; type Declared = { k: number; x: number | undefined } | { k: string; x?: number };`],
  ["no tag, written alike on both sides", false, `type Made = { x?: number } | { x: number | undefined }; type Declared = { x: number | undefined } | { x?: number };`],
  ["members that lead back to themselves can be one value", false, `interface P { up: P; x: number | undefined } interface Q { up: Q; x?: number } type Made = P | null; type Declared = Q | null;`],
  ["types that go on for ever", false, `interface Made { n?: G<Made> } interface G<T> { v: T; n: G<T[]> } interface Declared { n?: H<Declared> } interface H<T> { v: T; n: H<T[]> }`],
  ["a tag that goes on for ever tells nothing", false, `interface G<T> { n: G<T[]> } interface H<T> { n: H<T[]> } type Made = { t: G<1>; x: number | undefined } | null; type Declared = { t: H<1>; x?: number } | null;`],
  ["150 members, by their tags", true, many(150, "Made", true) + many(150, "Declared", true)],
  ["150 members, and other marks in the last", false, many(150, "Made", true) + many(150, "Declared", false)],
  ["an array and one that cannot be written to", true, `type Made = { x?: number }[]; type Declared = readonly { x?: number }[];`],
  ["the same, with other marks in it", false, `type Made = { x: number | undefined }[]; type Declared = readonly { x?: number }[];`],
  // Text patterns and literals of several types: "ab" is of both.
  ...([
    ["patterns that overlap", "`a${string}`", "`${string}b`"],
    ["a pattern within a pattern", "`a${string}`", "`ab${string}`"],
    // The checker gives half of a pair as U+FFFD.
    ["a pattern of half a character and one of the whole", "`\\uD83D${string}`", "`\\uD83D\\uDE00${string}`"],
    ["a pattern and letters of one case", "`a${string}`", "Lowercase<string>"],
    ["a pattern and a branded text", "`a${string}`", "string & { brand: 1 }"],
    ["two brands of one text", "string & { brand: 1 }", "string & { brand: 2 }"],
    ["a brand and a literal", "string & { brand: 1 }", `"a"`],
    ["`string & {}` and a literal", "string & {}", `"a"`],
    ["enums with one number", "E.A", "D.A"],
    ["an enum and its number", "E.A", "1"],
    ["enums with one text", "E.T", "D.T"],
    ["a computed member and a number", "C1.N", "4"],
    ["two computed members", "C1.N", "C2.N"],
    ["a union with an overlap further in", `{ v: 1 | E.A }`, `{ v: 2 | D.A }`],
    ["a text and what has a length", "string", "{ length: 5 }"],
    ["a text and any object", `"a"`, "{}"],
    ["what is not known", "unknown", `"a"`],
    ["a boolean and one of its values", "boolean", "true"],
    ["bigints", "bigint", "1n"],
  ] as const).map(([name, a, b]): [string, boolean, string] => [`a tag tells nothing, ${name}`, false, tagged(a, b)]),
  ...([
    ["patterns with other heads", "`a${string}`", "`b${string}`"],
    ["patterns with other tails", "`${string}a`", "`${string}b`"],
    ["a pattern and a text it does not hold", "`a${string}`", `"b"`],
    ["a pattern and a text shorter than its ends", "`ab${string}bc`", `"abc"`],
    ["a pattern and an enum's text", "`a${string}`", "E.T"],
    ["members of one enum", "E.A", "E.B"],
    ["enums with other numbers", "E.A", "D.B"],
    ["null and undefined", "null", "undefined"],
    ["true and false", "true", "false"],
    ["two bigints", "1n", "2n"],
    ["a text and a bigint", `"1"`, "1n"],
    ["a number and an object", "number", "{ a: 1 }"],
    ["a text and an array", "string", "string[]"],
    ["a text and a function", "string", "() => void"],
    ["a branded text and a number", "string & { brand: 1 }", "number"],
    ["null and any object", "null", "{}"],
  ] as const).map(([name, a, b]): [string, boolean, string] => [`a tag tells members apart, ${name}`, true, tagged(a, b)]),
];

describe("optional marks", () => {
  test.for(ROWS)("%s: %s", ([, expected, source]) => {
    expect(agree(source)).toBe(expected);
  });
});
