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
  const marks = new OptionalMarks(checker);
  const first = marks.agree(a, b);
  expect(marks.agree(a, b), "asked again").toBe(first);
  expect(new OptionalMarks(checker).agree(b, a), "the other way round").toBe(first);
  return first;
}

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
  ["an array and one that cannot be written to", true, `type Made = { x?: number }[]; type Declared = readonly { x?: number }[];`],
  ["the same, with other marks in it", false, `type Made = { x: number | undefined }[]; type Declared = readonly { x?: number }[];`],
];

describe("optional marks", () => {
  test.for(ROWS)("%s: %s", ([, expected, source]) => {
    expect(agree(source)).toBe(expected);
  });
});
