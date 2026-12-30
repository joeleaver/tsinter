/* Identity tests between dynamic values that are not spelled `===`
 * (SEMANTICS.md S125 (b), GH #672): the search methods of an `unknown[]` or
 * an `object[]`, and assert's strict pair, on both WasmGC lanes.
 *
 * `FOUND`: a tuple a `??` puts into an array slot is found, by every route
 * from the `??` to the test: the slot holds the tuple itself (S164).
 *
 * `REFUSED`: a further conversion of that array is a copy, which such a test
 * could meet. These programs are refused without the shared tuple as well.
 *
 * `KEPT`: programs with any other width copy keep their answer, whatever
 * they search. The compiler cannot know whether the searched list holds the
 * copy's original, so it does not count these tests against such a copy
 * (GH #672 is the program where it does). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** `t ?? d` is `keep` itself. */
const LEFT = `const keep: [number, number] = [2, 1];
const make = (b: boolean): [number, number] | undefined => b ? keep : undefined;
const d: number[] = [3];
const t = make(true);
`;
const COPY = `${LEFT}const r: number[] = t ?? d;\n`;
const LIST = `${LEFT}const l: unknown[] = [keep];\n`;
const ASSERT = `import assert from "node:assert";\n${COPY}const u: unknown = keep;\nconst v: unknown = r;\n`;
const refuses = {
  refuses: /SC1090/,
  refusesText: /'\?\?' where the default changes the result type/,
};
const WIDE = "readonly (number | string)[]";

const FOUND: Row[] = [
  // Each of these answers true, 0 or "same" in Node.
  { id: "includes-unknown-elements", src: `${COPY}const l: unknown[] = [keep];\nconsole.log(l.includes(r));` },
  { id: "indexof-object-elements", src: `${COPY}const l: object[] = [keep];\nconsole.log(l.indexOf(r));` },
  { id: "lastindexof", src: `${COPY}const l: unknown[] = [keep];\nconsole.log(l.lastIndexOf(r));` },
  { id: "from-index", src: `${COPY}const l: unknown[] = [keep];\nconsole.log(l.includes(r, 0));` },
  { id: "union-elements-with-object", src: `${COPY}const l: (object | string)[] = [keep, "s"];\nconsole.log(l.includes(r));` },
  { id: "tuple-receiver-as-unknown-list", src: `${COPY}const l: [[number, number], number] = [keep, 1];\nconsole.log((l as readonly unknown[]).includes(r));` },
  {
    id: "optional-receiver",
    src: `${COPY}const has = (l: unknown[] | undefined): boolean | undefined => l?.includes(r);\nconsole.log(has([keep]), has(undefined));`,
  },
  {
    id: "generic-search-at-unknown",
    src: `${COPY}function has<T>(l: readonly T[], x: T): boolean { return l.includes(x); }\nconst l: unknown[] = [keep];\nconsole.log(has<unknown>(l, r));`,
  },
  { id: "assert-strictequal", src: `${ASSERT}assert.strictEqual(u, v);\nconsole.log("same");` },
  {
    id: "assert-notstrictequal",
    src: `${ASSERT}let same = false;\ntry { assert.notStrictEqual(u, v); } catch { same = true; }\nconsole.log(same);`,
  },
  // The routes from the `??` to the search.
  { id: "through-a-generic", src: `${LIST}const id = <T>(x: T): T => x;\nconsole.log(l.includes(id(t ?? d)));` },
  { id: "through-a-generic-class", src: `${LIST}class Box<T> { constructor(readonly v: T) {} }\nconsole.log(l.indexOf(new Box(t ?? d).v));` },
  { id: "through-a-field-read-dynamically", src: `${LIST}const o: { a: number[] } = { a: t ?? d };\nconst u: unknown = o;\nconsole.log(l.includes((u as { a: unknown }).a));` },
  { id: "through-a-closure", src: `${LIST}const r = t ?? d;\nconst f = (): boolean => l.includes(r);\nconsole.log(f());` },
  { id: "through-a-function-result", src: `${LIST}const f = (): number[] => t ?? d;\nconsole.log(l.includes(f()));` },
  { id: "through-a-union-slot", src: `${LIST}const r: number[] | string = t ?? d;\nconsole.log(l.includes(r));` },
  { id: "through-an-optional-slot", src: `${LIST}const o: { f?: number[] } = { f: t ?? d };\nconsole.log(l.includes(o.f));` },
  { id: "through-a-throw", src: `${LIST}try { throw t ?? d; } catch (e) { console.log(l.includes(e)); }` },
];

const REFUSED: Row[] = [
  // A copy of the array the tuple is.
  { id: "converted-again", src: `${LIST}const r: number[] = t ?? d;\nconst w: ${WIDE} = r;\nconsole.log(l.includes(w));`, ...refuses },
  {
    id: "converted-a-third-time",
    src: `${LIST}const r = t ?? d;\nconst w: ${WIDE} = r;\nconst z: readonly (number | string | boolean)[] = w;\nconsole.log(l.includes(z));`,
    ...refuses,
  },
  { id: "converted-again-out-of-a-field", src: `${LIST}const o = { f: t ?? d };\nconst w: ${WIDE} = o.f;\nconsole.log(l.includes(w));`, ...refuses },
  { id: "converted-again-out-of-a-list", src: `${LIST}const xs: number[][] = [t ?? d];\nconst ws: readonly (${WIDE})[] = xs;\nconsole.log(l.includes(ws[0]));`, ...refuses },
  { id: "converted-again-in-a-closure", src: `${LIST}const r = t ?? d;\nconst g = (): ${WIDE} => r;\nconsole.log(l.includes(g()));`, ...refuses },
  {
    // Refused though no run could tell: `held[0]` is never the `??`'s
    // value, but has its type.
    id: "copy-of-the-same-type-beside-a-nullish",
    src: `${LIST}const r = t ?? d;\nconst held: number[][] = [[4, 5]];\nconst w: ${WIDE} = held[0]!;\nconsole.log(r.length, held.length, l.includes(w));`,
    ...refuses,
  },
];

/** An ordinary width copy (`t` into `xs`) whose original stays held. */
const OLD = `const size = (xs: unknown): string => typeof xs;
const all: [number, number][] = [];
const mk = (n: number): [number, number] => { const v: [number, number] = [n, n + 1]; all.push(v); return v; };
const t = mk(1);
const xs: number[] = t;
`;
const USED = `size(xs), all.length, t[0]`;

const KEPT: Row[] = [
  // GH #1330: a test against the constant `null` is no identity test.
  { id: "null-test-beside-a-copy", src: `type Full = { rows: { a: number }; season: number };\nconst v: unknown = JSON.parse("{}");\nconst show = (x: Readonly<Record<string, unknown>>): void => console.log(v !== null, null === v, v !== undefined, JSON.stringify(x));\nconst keep = (p: Partial<Full>): void => show({ ...p });\nconst full: Full = { rows: { a: 1 }, season: 2 };\nkeep(full);\nconsole.log(full.rows.a);` },
  { id: "string-guard-over-a-const-list", src: `${OLD}const KINDS = ["a", "b"] as const;\nconst isKind = (x: unknown): boolean => (KINDS as readonly unknown[]).includes(x);\nconsole.log(isKind("a"), isKind(t), ${USED});` },
  { id: "string-guard-over-a-string-list", src: `${OLD}const KINDS: string[] = ["a", "b"];\nconst isKind = (x: unknown): boolean => (KINDS as unknown[]).includes(x);\nconsole.log(isKind("a"), isKind("c"), ${USED});` },
  { id: "number-guard-over-codes", src: `${OLD}const CODES = [1, 2, 3];\nconst ok = (x: unknown): boolean => (CODES as unknown[]).indexOf(x) >= 0;\nconsole.log(ok(2), ok("2"), ${USED});` },
  { id: "scalar-union-list", src: `${OLD}const L: (string | number)[] = ["a", 1];\nconst has = (x: unknown): boolean => (L as unknown[]).includes(x);\nconsole.log(has("a"), has(1), has(null), ${USED});` },
  { id: "typeof-guarded-needle", src: `${OLD}const l: unknown[] = ["a"];\nconst ok = (x: unknown): boolean => typeof x === "string" && l.includes(x);\nconsole.log(ok("a"), ok(t), ${USED});` },
  { id: "typeof-early-return", src: `${OLD}const l: unknown[] = ["a"];\nfunction ok(x: unknown): boolean { if (typeof x !== "string") return false; return l.includes(x); }\nconsole.log(ok("a"), ok(3), ${USED});` },
  { id: "typeof-checked-text", src: `${OLD}const s: unknown = JSON.parse('"hello"');\nconst q: unknown = "ell";\nif (typeof s === "string" && typeof q === "string") console.log(s.includes(q), ${USED});` },
  {
    // A real search for an object, which never meets the copy.
    id: "found-then-searched-for",
    src: `${OLD}interface Job { id: number }
const jobs: unknown[] = [{ id: 1 }, { id: 2 }];
const got = jobs.find((x) => (x as Job).id === 2);
console.log(jobs.indexOf(got), jobs.includes(got), ${USED});`,
  },
  {
    // Realistic: a visited list and a tag check, beside an unrelated copy.
    id: "visited-list-beside-a-copy",
    src: `const origin: [number, number] = [0, 0];
const length = (v: readonly number[]): number => { let s = 0; for (const x of v) s += x * x; return Math.sqrt(s); };
const TAGS = ["wall", "door"] as const;
const isTag = (x: unknown): boolean => (TAGS as readonly unknown[]).includes(x);
interface Node2 { tag: string; next: Node2 | null }
const walk = (n: Node2): string[] => {
  const seen: object[] = [], out: string[] = [];
  for (let at: Node2 | null = n; at !== null && !seen.includes(at); at = at.next) { seen.push(at); out.push(at.tag); }
  return out;
};
const a: Node2 = { tag: "wall", next: null };
a.next = { tag: "door", next: a };
console.log(length(origin), isTag("door"), isTag("roof"), walk(a), origin);`,
  },
  {
    id: "needles-that-are-no-object",
    src: `${OLD}const f = (): number => 1;
const name: string | undefined = t.length > 1 ? "s" : undefined;
const l: unknown[] = ["s", 3, null, f];
console.log(l.includes("s"), l.indexOf(3), l.lastIndexOf(null), l.includes(undefined), l.includes(name), l.includes(f), ${USED});`,
  },
  {
    id: "the-same-object",
    src: `const x = { v: 1 };
const seen: object[] = [];
const visit = (o: object): boolean => { if (seen.includes(o)) return false; seen.push(o); return true; };
const mk = (): [number, number] => [1, 2];
const w: number[] = mk();
console.log(visit(x), visit(x), visit({ v: 1 }), visit(w), visit(w), seen.lastIndexOf(w));`,
  },
  { id: "assert-deep-compares-structure", src: `${ASSERT}assert.deepStrictEqual(u, v);\nconsole.log("equal");` },
  // A converted `??` beside searches that no copy can answer.
  { id: "nullish-beside-a-string-guard", src: `${COPY}const KINDS = ["a", "b"] as const;\nconst isKind = (x: unknown): boolean => (KINDS as readonly unknown[]).includes(x);\nconsole.log(isKind("a"), isKind(r), r, typeof (r as unknown));` },
  { id: "nullish-beside-an-object-search", src: `${COPY}const l: unknown[] = [{ v: 1 }];\nconst got = l[0];\nlet sum = 0;\nfor (const n of r) sum += n;\nconsole.log(l.includes(got), sum);` },
  {
    // The copy beside the `??` has its type, and no search can meet it.
    id: "same-type-copy-beside-a-nullish",
    src: `${COPY}const other: number[] = [4, 5];\nconst w: ${WIDE} = other;\nconst l: unknown[] = [{ v: 1 }];\nconst got = l[0];\nconsole.log(r.length, w.length, l.includes(got));`,
  },
  {
    id: "fresh-left-enters-the-list",
    src: `const mk = (b: boolean): [number, number] | undefined => b ? [1, 2] : undefined;
const d: number[] = [3];
const l: unknown[] = [];
const r = mk(true) ?? d;
l.push(r);
console.log(l.includes(r), l.includes(d), l.indexOf(mk(false) ?? d));`,
  },
];

describe.each(["wasm", "wasm-native"] as const)("S125: identity tests between dynamic values (%s)", (backend) => {
  for (const row of [...FOUND, ...REFUSED, ...KEPT]) {
    test(row.id, { timeout: 120_000 }, () => check(row, backend));
  }
});
