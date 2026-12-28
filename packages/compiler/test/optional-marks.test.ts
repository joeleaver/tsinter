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
];

describe("optional marks", () => {
  test.for(ROWS)("%s: %s", ([, expected, source]) => {
    expect(agree(source)).toBe(expected);
  });
});
