/* Unit N4c of docs/design/narrowing-after-calls.md (§5.2): an asserted read
 * is given a type only when the run-time check decides exactly that type.
 * Every program here narrows `s` to its member `A`, replaces it by a string
 * (or a record of a third layout) that a copy reads (so the copy is widened and the later read of `s` is
 * lost), replaces it again, and hands `s` to code that indexes by the
 * literal `A` promises. Where that second value is
 *
 *   an A    the program is right;
 *   no A    but a tag, a layout, a name or a member's type says it is: the
 *           read stops by name. Never `b 1`, where Node has `b undefined`.
 *
 * `decided` members are told apart (by the tag or by a literal field), so
 * the read is asserted and the copy runs; `undecided` ones are not, so
 * nothing is asserted and the copy itself stops, as it does without the
 * overlay. Both WasmGC lanes, with the overlay and without it. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

interface Members {
  /** The declarations: types `A` and `D` at least. */
  types: string;
  /** Values: an A, and one that is another member of D. */
  a: string;
  b: string;
  /** What narrows `s` to A, past the string; `s.k === 'a'` by default. */
  is?: string;
  /** Hands `s` on; `take(s)` by default. */
  use?: string;
  /** Prepares the rest (before `go`). */
  more?: string;
  files?: Row["files"];
  /** The value between the two is a third record, `C`: members with layouts
   * of their own beside a string have no readable `k`. */
  viaC?: true;
  /** The type the stop names. */
  assumed?: string;
}

const C = "type C = { k: 'c'; z: boolean };";
/** What the copy prints. */
const copied = (c: Members): string => (c.viaC ? "c\n" : "string\n");
const program = (c: Members, to: "toA" | "toB"): string => `${c.types}
const m = { a: 1 };
let s: D = ${c.a} as D;
const toA = (): void => { s = ${c.a}; };
const toB = (): void => { s = ${c.b}; };
const toOther = (): void => { s = ${c.viaC ? "{ k: 'c', z: true }" : "'str'"}; };
const take = (o: A): void => { const t = o.k; console.log(t, m[t]); };
${c.more ?? ""}
function go(): void {
  if (${c.viaC ? "" : "typeof s !== 'string' && "}${c.is ?? "s.k === 'a'"}) { toOther(); const c = s; console.log(${c.viaC ? "c.k" : "typeof c"}); ${to}(); ${c.use ?? "take(s)"}; }
}
go();
export { s };`;

const PAIR = "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number }; type D = A | B | string;";
const A1 = "{ k: 'a', n: 1 }";
const B2 = "{ k: 'b', n: 2 }";

const DECIDED: Record<string, Members> = {
  // One tag for both members, or for a value of either.
  shared: { types: PAIR, a: A1, b: B2 },
  wider: {
    viaC: true,
    types: `${C} type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number }; type D = A | B | C;\nconst wide = { k: 'b' as const, n: 2, q: 3 };`,
    a: "{ k: 'a', n: 1, q: 1 }",
    b: "wide",
  },
  optional: {
    viaC: true,
    types: `${C} type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; m?: string }; type D = A | B | C;\nconst bare: { k: 'b'; n: number } = { k: 'b', n: 2 };`,
    a: A1,
    b: "bare",
  },
  json: { types: PAIR, a: `JSON.parse('{"k":"a","n":1}') as D`, b: `JSON.parse('{"k":"b","n":2}') as D` },
  "json-excess": {
    viaC: true,
    types: `${C} type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; q: number }; type D = A | B | C;`,
    a: A1,
    b: `JSON.parse('{"k":"b","n":2,"q":3}') as D`,
  },
  // A discriminant that holds no value of any member.
  "json-unexpected": { types: PAIR, a: A1, b: `JSON.parse('{"k":"z","n":2}') as D` },
  // Literals of other kinds, and two fields for two members.
  boolean: {
    types: "type A = { ok: true; k: 'a'; n: number }; type B = { ok: false; k: 'a'; n: number }; type D = A | B | string;",
    a: "{ ok: true, k: 'a', n: 1 }",
    b: "{ ok: false, k: 'a', n: 2 }",
    is: "s.ok",
    more: "const on = { true: 'yes' }; const tell = (o: A): void => { const t = `${o.ok}` as const; console.log(t, on[t]); };",
    use: "tell(s)",
  },
  enum: {
    types: "enum E { X = 1, Y = 2 }\ntype A = { e: E.X; k: 'a' }; type B = { e: E.Y; k: 'a' }; type D = A | B | string;",
    a: "{ e: E.X, k: 'a' }",
    b: "{ e: E.Y, k: 'a' }",
    is: "s.e === E.X",
    more: "const by = { [E.X]: 'one' }; const tell = (o: A): void => { const t = o.e; console.log(t, by[t]); };",
    use: "tell(s)",
  },
  // Where the name is a property, too, and where the read has another parent.
  shorthand: { types: PAIR, a: A1, b: B2, more: "const inner = (o: { s: A }): void => take(o.s);", use: "inner({ s })" },
  "in-a-default": { types: PAIR, a: A1, b: B2, more: "const none: { q?: A } = {};", use: "const { q = s } = none; take(q)" },
  // Types spelled another way.
  alias: { types: `${PAIR} type X = A;`, a: A1, b: B2, more: "const takeX = (o: X): void => take(o);", use: "takeX(s)" },
  generic: {
    types: "interface G<T> { k: 'a'; v: T } type A = G<number>; type B = { k: 'b'; v: number }; type D = A | B | string;",
    a: "{ k: 'a', v: 1 }",
    b: "{ k: 'b', v: 2 }",
    assumed: "(A|G<number>)",
  },
  intersection: { types: "type A = { k: 'a' } & { n: number }; type B = { k: 'b' } & { n: number }; type D = A | B | string;", a: A1, b: B2 },
  // Two types of one name.
  "shadowed-name": {
    types: "interface R { k: 'b'; n: number } type B = R;\nnamespace N { export interface R { k: 'a'; n: number } }\ntype A = N.R; type D = A | B | string;",
    a: A1,
    b: B2,
    assumed: "(A|R|N\\.R)",
  },
  "imported-name": {
    types: "import { other, type U } from './other.ts';\ninterface R { k: 'a'; n: number }\ntype A = R; type D = U | R;",
    a: A1,
    b: "other()",
    files: { "other.ts": "interface R { k: 'b'; n: number }\nexport type U = R | string;\nexport const other = (): U => ({ k: 'b', n: 2 });\n" },
    assumed: "(A|R)",
  },
};

const UNDECIDED: Record<string, Members> = {
  // Nothing but a field's type, or a field some members lack, differs.
  "no-literal": {
    viaC: true,
    types: `${C} type A = { k: 'a'; n: number; q: number }; type B = { k: 'a'; n: number }; type D = A | B | C;\nconst wide = { k: 'a' as const, n: 2, q: 3 };`,
    a: "{ k: 'a', n: 1, q: 1 }",
    b: "wide",
    is: "'q' in s",
  },
  "only-optional": {
    viaC: true,
    types: `${C} type A = { k: 'a'; n: number }; type B = { k: 'a' | 'b'; n: number; q?: number }; type D = A | B | C;\nconst isA = (v: D): v is A => v.k === 'a';\nconst bare: { k: 'a' | 'b'; n: number } = { k: 'b', n: 2 };`,
    a: A1,
    b: "bare",
    is: "isA(s)",
  },
  "wide-literal": {
    types: "type A = { k: 'a'; n: number }; type B = { k: string; n: number }; type D = A | B | string;\nconst isA = (v: A | B): v is A => v.k === 'a';",
    a: A1,
    b: B2,
    is: "isA(s)",
  },
};

/** A literal and a boolean have no check, and a shorthand does not hide it. */
const literal = (decl: string, other: string, third: string, use: string): string =>
  `const m = { a: 1 }; ${decl}\nconst toB = (): void => { y = ${other}; }; const toC = (): void => { y = ${third}; };\n${use}\ngo();`;
const LITERALS: Record<string, string> = {
  literal: literal("let y: 'a' | 'b' | number = 'a' as 'a' | 'b' | number;", "'b'", "5",
    "const f = (o: { y: 'a' }): void => { const t = o.y; console.log(m[t]); };\nfunction go(): void { if (y === 'a') { toC(); const c = y; console.log(c); toB(); f({ y }); } }"),
  boolean: literal("let y: boolean | string = true as boolean | string;", "false", "'n'",
    "const f = (o: { y: true }): void => { const t = o.y; console.log(t ? 1 : 2, m); };\nfunction go(): void { if (y === true) { toC(); const c = y; console.log(c); toB(); f({ y }); } }"),
};

/** The same through a member: of `this`, and of an object that is itself a
 * narrowed read (the assertion's declared type is the object's to give). */
const MEMBERS: Record<string, { src: (to: string) => string; ref: string; assumed: string }> = {
  "this.f": {
    src: (to) => `${PAIR}
const m = { a: 1 }; const take = (o: A): void => { const t = o.k; console.log(t, m[t]); };
class W {
  f: D = ${A1} as D;
  toA(): void { this.f = ${A1}; } toB(): void { this.f = ${B2}; } toOther(): void { this.f = 'str'; }
  go(): void { if (typeof this.f !== 'string' && this.f.k === 'a') { this.toOther(); const c = this.f; console.log(typeof c); this.${to}(); take(this.f); } }
}
new W().go();`,
    ref: "this\\.f",
    assumed: "A",
  },
  "x.s": {
    src: (to) => `type Q1 = { t: 'q'; v: number }; type Q2 = { t: 'r'; v: number };
type R1 = { k: 'a'; s: Q1 | string; a: number }; type R2 = { k: 'b'; s: Q2 | string; b: string };
const m = { q: 1 }; const take = (o: Q1): void => { const t = o.t; console.log(t, m[t]); };
let x: R1 | R2 = { k: 'a', s: { t: 'q', v: 1 }, a: 1 } as R1 | R2;
const toA = (): void => { x = { k: 'a', s: { t: 'q', v: 1 }, a: 1 }; };
const toB = (): void => { x = { k: 'b', s: { t: 'r', v: 2 }, b: '' }; };
const toOther = (): void => { x.s = 'str'; };
if (x.k === 'a') { toA(); if (typeof x.s !== 'string') { toOther(); const c = x.s; console.log(typeof c); ${to}(); take(x.s); } }`,
    ref: "x",
    assumed: "R1",
  },
};

const stopOf = (assumed: string, ref = "s"): RegExp =>
  new RegExp(`^tsinter: unsupported: '${ref}' was narrowed to '${assumed}', and a write the checker did not track .*\\[SC1100 at .*main\\.ts:\\d+\\]$`);
const OFF = /^tsinter: unsupported: a value narrowed to one member of a union holds another member/;

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`an asserted read's check is exact (${backend})`, () => {
    for (const [id, c] of Object.entries(DECIDED)) {
      const row = { files: c.files, narrowingOverlay: true, overlay: { asserted: 1 } } as const;
      test(`${id}: an A`, () => check({ id: `${id}-a`, src: program(c, "toA"), ...row }, backend), 120_000);
      test(`${id}: no A`, () => check({ id: `${id}-b`, src: program(c, "toB"), ...row, fence: { text: stopOf(c.assumed ?? "A"), stdout: copied(c) } }, backend), 120_000);
      test(`${id}: no overlay`, () => check({ id: `${id}-off`, src: program(c, "toB"), files: c.files, fence: { text: OFF, stdout: "" } }, backend), 120_000);
    }
    for (const [id, c] of Object.entries(UNDECIDED)) {
      for (const to of ["toA", "toB"] as const) {
        test(`${id}: not asserted (${to})`, () => check({ id: `${id}-${to}`, src: program(c, to), narrowingOverlay: true, overlay: { asserted: 0 }, fence: { text: stopOf(c.assumed ?? "A"), stdout: "" } }, backend), 120_000);
      }
      test(`${id}: no overlay`, () => check({ id: `${id}-off`, src: program(c, "toB"), fence: { text: OFF, stdout: "" } }, backend), 120_000);
    }
    for (const [id, c] of Object.entries(MEMBERS)) {
      const row = { narrowingOverlay: true, overlay: { asserted: id === "x.s" ? 2 : 1 } } as const;
      test(`${id}: true again`, () => check({ id: `${id}-a`, src: c.src("toA"), ...row }, backend), 120_000);
      test(`${id}: another member`, () => check({ id: `${id}-b`, src: c.src("toB"), ...row, fence: { text: stopOf(c.assumed, c.ref), stdout: "string\n" } }, backend), 120_000);
    }
    for (const [id, src] of Object.entries(LITERALS)) {
      test(`${id} shorthand: not asserted`, () => check({ id: `lit-${id}`, src, narrowingOverlay: true, overlay: { asserted: 0 }, fence: { text: /'y' was narrowed to/, stdout: "" } }, backend), 120_000);
      test(`${id} shorthand: no overlay`, () => check({ id: `lit-${id}-off`, src, fence: { text: OFF, stdout: "" } }, backend), 120_000);
    }
  });
}
