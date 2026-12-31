/* `const e: T = xs[i]` and `xs.length`, after `Array.isArray` on a readonly
 * list: read off the typed list, not off its dynamic view, where every use of
 * `e` is known to take it typed (frontend/lowering/isarray-static-read.ts,
 * isarray-uses.ts); else read as before.
 *
 * The form is on only in the last pair of rounds (lowering-rounds.ts), and
 * brings no program there. So each row starts with a use of another new form,
 * GH #1104's `in` beside a primitive, that the older rounds refuse; and each
 * asks that the round that built it had the form on. (The rows `alone` have no
 * such use, and ask that it was off.) */
import { describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import type { IrFunction, IrModule } from "../src/ir/nodes.js";
import { type Round, ROUNDS } from "../src/frontend/lowering/lowering-rounds.js";
import { check, type Row } from "./two-lane-rows.js";

/** The last module a lowering gave, and whether the form was on. */
const last = vi.hoisted(() => ({ module: null as unknown, on: false }));
vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const lowerInRounds: typeof real.lowerInRounds = (program, options, stand, lower) =>
    real.lowerInRounds(program, options, stand, (round) => {
      const result = lower(round);
      if (result.module !== null) Object.assign(last, { module: result.module, on: round.refusalLifts.lifted("read of a tested list") });
      return result;
    });
  return { ...real, lowerInRounds };
});

const PAIR = `{
  interface A { n: number } interface B { n: number; s: string }
  const has = (r: number | A | B): boolean => typeof r === "object" && "s" in r;
  console.log(has({ n: 1, s: "q" }), has({ n: 1 }), has(4));
}
`;
const NOT_ARRAY = `if (!Array.isArray(xs)) return`;

/** `read`: how the row's list is read. "typed": no function of the module turns
 * a list into a dynamic value, called or not. "dynamic": one does. `alone`: the
 * program without that other form, which the first round builds, so with this
 * one off. */
type FormRow = Row & { read?: "typed" | "dynamic"; alone?: true };

/** The functions that make a dynamic view of a list. */
const listViews = (mod: IrModule): string[] =>
  mod.functions.filter((f: IrFunction) => f.name.startsWith("%view.") && f.params[0]?.type.kind === "array").map((f) => f.name);

const rows = (title: string, all: FormRow[]): void => {
  describe(title, () => {
    for (const row of all) {
      for (const backend of ["wasm", "wasm-native"] as const) {
        test(`${row.id} (${backend})`, async () => {
          const printed = row.alone ? "" : "true false false\n";
          last.on = false;
          await check({ ...row, src: (row.alone ? "" : PAIR) + row.src, ...(row.fence && { fence: { ...row.fence, stdout: printed + row.fence.stdout } }) }, backend);
          if (row.refuses === undefined) expect(last.on).toBe(row.alone !== true);
          if (row.read === undefined) return;
          const views = listViews(last.module as IrModule);
          expect({ read: views.length === 0 ? "typed" : "dynamic", views }).toMatchObject({ read: row.read });
        }, 120_000);
      }
    }
  });
};

/** Reads `list`, from before its start to past its end, into a constant `e` of
 * type `slot`; `body` uses it. */
const loop = (id: string, elem: string, slot: string, list: string, body: string, more: Partial<FormRow> = {}): FormRow => ({
  id,
  src: `interface Crop { readonly title: string; readonly rows: number; ripe: boolean; note?: string }
type Entry = Crop | "weeds";
const beet: Crop = { title: "beet", rows: 2, ripe: true }, kale: Crop = { title: "kale", rows: 0, ripe: false, note: "n" };
const f = (xs: readonly (${elem})[]): void => {
  ${NOT_ARRAY};
  for (let i = -1; i < xs.length + 2; i++) { const e: ${slot} = xs[i]; ${body} }
};
f(${list}); f([]);`,
  ...more,
});
const PRINT = `console.log(i, e, typeof e);`;
const into = (id: string, elem: string, slot: string, list: string): FormRow => loop(id, elem, slot, list, PRINT, { read: "typed" });

rows("an element into a constant that takes it", [
  into("number", "number", "number | undefined", "[1, NaN, -0, 3]"),
  into("string", "string", "string | null | undefined", `["", "b"]`),
  into("boolean", "boolean", "boolean | undefined", "[true, false]"),
  into("bigint", "bigint", "bigint | undefined", "[10n]"),
  into("literal", `"a" | "b"`, `"a" | "b" | undefined`, `["a", "b"]`),
  into("union-wider", "number | string", "number | string | boolean | undefined", `[1, "a"]`),
  into("null-and-undefined", "number | null | undefined", "number | null | undefined", "[1, null, undefined]"),
  { id: "index-kinds", read: "typed", src: `const f = (xs: readonly number[], i: number): void => { ${NOT_ARRAY}; const e: number | undefined = xs[i]; console.log(e); };
for (const i of [0, -0, 1, 2, -1, 0.5, NaN, Infinity, 4294967296, 4294967295]) f([5, 6], i);
const log: number[] = [], at = (n: number): number => { log.push(n); if (n > 5) throw new RangeError("i"); return n; };
const g = (xs: readonly number[]): void => { ${NOT_ARRAY}; let k = 0; const a: number | undefined = (xs[at(1)]), b: number | undefined = xs[k++], c: number | undefined = xs[k++]; console.log(a, b, c, k, log.join());
  try { const e: number | undefined = xs[at(6)]; console.log(e); } catch (x) { console.log((x as Error).name, log.join()); } };
g([1, 2]);` },
  { id: "written-between", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; const e: number | undefined = xs[0]; xs[0] = 9; xs.push(4); xs.reverse(); const g: number | undefined = xs[0], h: number | undefined = xs[2]; console.log(e, g, h, xs.length); xs.length = 1; const z: number | undefined = xs[1]; console.log(z, xs.length); };
f([1, 2]); f(new Array<number>(2));` },
  { id: "type-parameter", read: "typed", src: `const f = <T extends string | number>(xs: readonly T[], i: number): void => { ${NOT_ARRAY}; const e: T | undefined = xs[i]; console.log(e === undefined, e); };
f([1, 2], 1); f(["a"], 0); f(["a"], 3);` },
]);

const CROPS = "[beet, kale]", MIXED = `[beet, "weeds", kale]`;
const crop = (id: string, body: string, more: Partial<FormRow> = {}): FormRow => loop(id, "Crop", "Crop | undefined", CROPS, body, { read: "typed", ...more });
const entry = (id: string, body: string, more: Partial<FormRow> = {}): FormRow => loop(id, "Entry", "Entry | null | undefined", MIXED, body, { read: "typed", ...more });
const word = (id: string, body: string, more: Partial<FormRow> = {}): FormRow => loop(id, "string", "string | undefined", `["", "b", "weeds"]`, body, { read: "typed", ...more });

rows("each use that takes an element typed", [
  entry("typeof-against-a-word", `if (typeof e === "string") console.log("word"); else if ("object" !== typeof (e)) console.log("none"); else console.log("crop");`),
  entry("typeof-printed-and-joined", `console.log(typeof e, "a " + typeof e);`),
  entry("against-null-and-undefined", `console.log(e === null, undefined === e, (e) !== null, e !== undefined);`),
  entry("looked-for-in-a-set-of-anything", `const s = new Set<unknown>([kale, "weeds"]); if (typeof e !== "string" && e !== null && e !== undefined) console.log(s.has(e));`),
  crop("looked-for-in-a-set-of-its-type", `const s = new Set<Crop>([kale]); if (e !== undefined) console.log(s.has(e));`),
  crop("its-field-printed", `if (e !== undefined) console.log(e.title, (e).rows, e.ripe, e.note);`),
  crop("its-field-joined", `if (e !== undefined) console.log("a " + e.title + ", " + (e.title + "!"));`),
  crop("its-field-compared", `if (e !== undefined) { if (e.title === "beet") console.log("beet"); if ("beet" !== e.title) console.log("no beet"); }`),
  crop("its-field-assigned", `let t = "none", n = 9, b = true; if (e !== undefined) { t = e.title; n = e.rows; b = (e.ripe); } console.log(t, n, b);`),
  word("printed", `console.log(e, (e));`),
  word("joined", `if (e !== undefined) console.log("a " + e, e + "!");`),
  word("compared-with-a-word", `if (e !== undefined && e !== "weeds") console.log("other"); if (typeof e === "string" && "b" === e) console.log("b");`),
  word("assigned", `let t: string; if (e === undefined) t = "none"; else t = e; console.log(t);`),
  // No word is left for the type, but one a cast let in is still there.
  entry("joined-where-no-word-is-left", `if (typeof e === "string") { if (e !== "weeds") console.log("no " + e + "!"); else console.log("weeds"); }`, { src: loop("", "Entry", "Entry | null | undefined", `[beet, ...(JSON.parse('["weeds","hay"]') as Entry[])]`, `if (typeof e === "string") { if (e !== "weeds") console.log("no " + e + "!"); else console.log("weeds"); }`).src }),
  crop("none", ``),
  // Another `e`, and names that are no uses of it.
  crop("not-this-name", `const o = { e: 1 }; { const e = [1]; console.log(e.map((v) => v + 1), o.e); }`),
]);

const other = (r: FormRow): FormRow => ({ ...r, read: "dynamic" });
rows("any other use keeps the dynamic read", [
  ...[
    // Uses that no typed value of a list or a string has a lowering for.
    loop("length-of-a-list-or-a-word", "readonly number[] | string", "readonly number[] | string | undefined", `[[1, 2], "q", ""]`, `if (e !== undefined) console.log(e.length); console.log(e?.length);`),
    loop("index-of-a-list-or-a-word", "readonly number[] | string", "readonly number[] | string | undefined", `[[1, 2], "q", ""]`, `if (e !== undefined) console.log(e[0]); console.log(e?.[0]);`),
    loop("slice-of-a-list-or-a-word", "readonly number[] | string", "readonly number[] | string | undefined", `[[1, 2], "q", ""]`, `if (e !== undefined) console.log(e.slice(0, 1));`),
    loop("keys-of-a-list", "readonly number[]", "readonly number[] | undefined", `[[1, 2], []]`, `if (e !== undefined) console.log(Object.keys(e));`),
    entry("truth", `console.log(e ? 1 : 0, !e, e && 2, e || 3);`),
    entry("if-truth", `if (e) console.log("some");`),
    crop("keys", `if (e !== undefined) console.log(Object.keys(e));`),
    crop("in", `if (e !== undefined) console.log("note" in e);`),
    crop("print-a-record", `console.log(e);`),
    crop("optional-chain", `console.log(e?.title);`),
    crop("a-field-that-is-used-on", `if (e !== undefined) console.log(e.title.length);`),
    crop("a-field-by-a-key", `if (e !== undefined) console.log(e["title"]);`),
    crop("a-field-of-two-kinds-assigned", `let t: string | undefined = "x"; if (e !== undefined) t = e.note; console.log(t);`),
    crop("a-field-written", `if (e !== undefined) { e.ripe = !e.ripe; console.log(xs.length); }`),
    crop("a-field-added", `let n = 0; if (e !== undefined) n += e.rows; console.log(n);`),
    crop("not-null", `if (i === 0 && xs.length === 2) console.log(e!.title);`),
    crop("a-pattern", `if (e !== undefined) { const { title, rows } = e; console.log(title, rows); }`),
    crop("loose-equality", `console.log(e == null);`),
    word("looked-for-in-a-set-of-more-kinds", `const s = new Set<string | number>(["b", 1]); if (e !== undefined) console.log(s.has(e));`),
    crop("against-another-name", `console.log(e === beet);`),
    word("against-another-word", `const w: string = "b"; if (e !== undefined) console.log(e === w);`),
    entry("against-a-word-beside-a-record", `console.log(e === "weeds");`),
    word("another-name", `const o = e; console.log(o);`),
    word("another-name-by-assignment", `let o: string | undefined; o = e; console.log(o);`),
    word("assigned-to-a-variable-of-two-kinds", `let o: string | undefined; if (e !== undefined) o = e; console.log(o);`),
    word("assigned-in-an-expression", `let o = ""; if (e !== undefined) console.log((o = e), o);`),
    word("passed-on", `((x: string | undefined): void => { console.log(x); })(e);`),
    word("printed-otherwise", `console.log(JSON.stringify(e));`),
    word("made-a-word", `console.log(String(e));`),
    word("a-method", `if (e !== undefined) console.log(e.toUpperCase());`),
    word("a-template", "console.log(`${e}`);"),
    word("in-a-list", `const l = [e]; console.log(l);`),
    word("in-a-record", `const o = { e }; console.log(o);`),
    word("spread", `if (e !== undefined) console.log([...e]);`),
    word("a-default", `console.log(e ?? "none");`),
    word("a-switch", `switch (e) { case "b": console.log("b"); break; default: console.log("other"); }`),
    word("a-choice", `console.log(i > 0 ? e : "x");`),
    word("a-closure", `const h = (): void => { console.log(e); }; h();`),
    word("a-cast", `console.log(e as unknown);`),
    word("a-type", `const o: typeof e = "x"; console.log(o, e);`),
    loop("a-sum", "number", "number | undefined", "[1, 2]", `if (e !== undefined) console.log(e + 1);`),
    crop("looked-for-while-undefined", `const s = new Set<unknown>([kale]); console.log(s.has(e));`),
    crop("added-to-a-set", `const s = new Set<unknown>([kale]); if (e !== undefined) console.log(s.add(e).size);`),
    loop("a-map", "Crop", "Crop | undefined", CROPS, `const s = new Map<unknown, number>([[kale, 1]]); if (e !== undefined) console.log(s.has(e));`),
    // Code that never runs is compiled too.
    word("code-that-never-runs", `if (i > 99 && e !== undefined) console.log(e.slice(0)); console.log(e);`),
    word("one-use-of-many", `console.log(e); if (e !== undefined) console.log("a " + e); console.log(e?.length);`),
  ].map(other),
  // The form takes this program no further: the set holds more than the
  // element's type, so the read stays dynamic, and the program is refused with
  // the same message as with the form off, and as before there was one.
  loop("a-set-of-another-type", "{ readonly a: number }", "{ readonly a: number } | undefined", "[{ a: 1 }]", `const s = new Set<{ readonly a: number } | string>(["x"]); if (e !== undefined) console.log(s.has(e));`, { refuses: /SC1090/, refusesText: /it would be a COPY where JavaScript shares the object/ }),
  other({ id: "returned", src: `const f = (xs: readonly string[]): string | undefined => { if (!Array.isArray(xs)) return "no"; const e: string | undefined = xs[0]; return e; };
console.log(f(["a"]), f([]));` }),
]);

rows("another declaration, or another place, keeps the dynamic read", [
  ...[
    { id: "a-let", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; let e: number | undefined = xs[0]; console.log(e); };
f([1]);` },
    { id: "a-let-written-again", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; let e: number | undefined = xs[0]; console.log(e); e = 5; console.log(e); };
f([1]);` },
    { id: "a-var", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; console.log(e); var e: number | undefined = xs[0]; console.log(e); };
f([1]);` },
    { id: "no-written-type", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; const e = xs[0]; console.log(e); };
f([1]); f([]);` },
    { id: "a-for", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; for (const e: number | undefined = xs[0]; ;) { console.log(e); break; } };
f([1]);` },
    { id: "a-switch-clause", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; switch (xs.length) { case 1: const e: number | undefined = xs[0]; console.log(e); } };
f([1]); f([]);` },
    { id: "an-argument-a-field-a-return", src: `const show = (x: number | undefined, y: number = 5): string => x + "/" + y;
const f = (xs: readonly number[]): number | undefined => {
  if (!Array.isArray(xs)) return -1;
  let r: number | undefined;
  console.log(show(xs[0], xs[1]), show(xs[8], xs[9]), (r = xs[9]) ?? 7, r);
  const o: { v: number | undefined } = { v: xs[1] };
  o.v = xs[0];
  const both: (number | undefined)[] = [xs[0], xs[7]];
  console.log(o, both);
  return xs[1];
};
console.log(f([1, 2]));` },
    { id: "no-room-for-undefined", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; for (let i = 0; i < 2; i++) { const e: number = xs[i]; console.log(e); } };
f([1, -0]);` },
    { id: "a-list-as-element", src: `const f = (xs: readonly (readonly number[])[]): void => { ${NOT_ARRAY}; const e: readonly number[] | undefined = xs[0]; console.log(e === undefined, typeof e); };
f([[1]]); f([]);` },
    { id: "a-tuple-as-element", src: `const f = (xs: readonly (readonly [number, string])[]): void => { ${NOT_ARRAY}; const e: readonly [number, string] | undefined = xs[0]; console.log(e === undefined, typeof e); };
f([[1, "a"]]); f([]);` },
    { id: "an-instance-as-element", src: `class K { constructor(readonly a: number) {} }
const f = (xs: readonly K[]): void => { ${NOT_ARRAY}; const e: K | undefined = xs[0]; if (e !== undefined) console.log(e.a); };
f([new K(3)]); f([]);` },
    { id: "a-function-as-element", src: `const f = (xs: readonly (() => number)[]): void => { ${NOT_ARRAY}; const e: (() => number) | undefined = xs[0]; console.log(typeof e); };
f([() => 1]); f([]);` },
    { id: "a-record-with-fewer-fields", src: `const f = (xs: readonly { a: number; b: string }[]): void => { ${NOT_ARRAY}; for (let i = 0; i < 2; i++) { const e: { a: number } | undefined = xs[i]; if (e !== undefined) console.log(e.a); } };
f([{ a: 1, b: "x" }]);` },
  ].map(other),
  // Dynamic values already, so there is nothing to view.
  { id: "a-list-of-unknown", src: `const f = (xs: readonly unknown[] | undefined): void => { ${NOT_ARRAY}; for (let i = -1; i < 4; i++) { const e: unknown = xs[i]; const a: any = xs[i]; console.log(e, typeof e, a?.zz); } };
f([1, "a", null]); f([{ zz: 3 }, [1]]);` },
  { id: "one-kind-of-two", src: `const f = (xs: readonly (number | string)[]): void => { ${NOT_ARRAY}; const e: number | undefined = xs[0]; console.log(e); };
f([1]); f(["s"]);`, fence: { text: /expected .*number.*, got string/, stdout: "1\n" } },
]);

rows("the length", [
  // The list cannot be shown to dynamic code: refused without the form.
  { id: "length-alone", read: "typed", src: `const f = (xs: readonly { a: Map<string, number> }[] | undefined): void => { ${NOT_ARRAY}; if (xs.length === 0) console.log("empty"); console.log(xs.length, xs.length - 1, "n " + xs.length, 0 < (xs.length)); };
f([]); f([{ a: new Map() }]); f(undefined);` },
  ...[
    { id: "length-used-otherwise", src: `const f = (xs: readonly number[]): number => { if (!Array.isArray(xs)) return -1; const n: number = xs.length; console.log(xs.length.toFixed(1), [xs.length], n); return xs.length; };
console.log(f([1, 2]), f([]));` },
    { id: "length-times-two", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; console.log(xs.length * 2); };
f([1, 2]);` },
    { id: "length-at-the-end-of-a-chain", src: `const f = (o: { readonly xs: readonly number[] } | undefined): void => { if (!Array.isArray(o?.xs)) return; console.log(o?.xs.length); };
f({ xs: [1, 2] }); f(undefined);` },
    { id: "length-in-a-chain", src: `const f = (xs: readonly number[]): void => { ${NOT_ARRAY}; console.log(xs?.length); };
f([1, 2]);` },
  ].map(other),
]);

/** Records with a field only their type has (`bed`), in a list beside a plain
 * word, as a library of definitions writes them: all of one type, or each of
 * its own. */
const crops = (types: "one" | "several"): string => `type Cell = string | number | boolean | undefined;
interface Seed<V extends Cell = Cell> { readonly sort: string; readonly sample?: V }
type Bed = Readonly<Record<string, Seed>>;
interface Crop<N extends string = string, B extends Bed = Bed> { readonly title: N; readonly bed?: B }
type Entry = Crop | "weeds";
const count: Seed${types === "one" ? "" : "<number>"} = { sort: "c" }, label: Seed${types === "one" ? "" : "<string>"} = { sort: "l" };
const isSeed = (s: Seed): boolean => s === count || s === label;
const sown = new Set<unknown>();
const sow = ${types === "one" ? "(title: string, bed: Bed): Crop" : "<N extends string, B extends Bed>(title: N, bed: B): Crop<N, B>"} => { for (const k of Object.keys(bed)) if (k === "soil") throw new TypeError(k); const c: Crop${types === "one" ? "" : "<N, B>"} = Object.freeze({ title: title }); sown.add(c); return c; };
const titles = (entries: readonly Entry[] | undefined): string[] => {
  if (entries === undefined) return [];
  if (!Array.isArray(entries)) { throw new TypeError("no list"); }
  const found: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry: Entry | null | undefined = entries[i];
    let title: string;
    if (typeof entry === "string") { if (entry !== "weeds") throw new TypeError("no " + entry); title = entry; }
    else if (entry !== null && entry !== undefined && sown.has(entry)) title = entry.title;
    else throw new TypeError(entry === undefined ? "nothing" : "not sown");
    if (!found.includes(title)) found.push(title);
  }
  return found;
};
const a = sow("a", { x: count }), b = sow("b", { y: label }), c = sow("c", {});
console.log(titles([a, b, "weeds", c, a]).join(), titles(undefined).length, isSeed(count));${types === "one" ? `
const odd = (list: readonly Entry[]): void => { try { titles(list); } catch (x) { console.log((x as Error).message); } };
odd(JSON.parse('["hay"]') as Entry[]); odd([{ title: "a" }]); odd(new Array<Entry>(1)); odd([a, "weeds"]);` : ""}`;
rows("no function that makes a view of the list is left in the module", [
  { id: "definitions-of-one-type", read: "typed", src: crops("one") },
  // Refused without the form: the set's type would take a copy of the element.
  { id: "definitions-in-a-set-of-their-type", read: "typed", src: `const TIMES = "times";
interface Talk { readonly event: string; readonly loud?: boolean }
type Hearable = Talk | typeof TIMES;
const a: Talk = { event: "a" }, b: Talk = { event: "b", loud: true }, c: Talk = { event: "c" };
const defined = new Set<Talk>([a, b]);
const heard = (system: string, events: readonly Hearable[] | undefined): string[] => {
  if (events === undefined) return [];
  const refuse = (why: string): TypeError => new TypeError(system + why);
  if (!Array.isArray(events)) { throw refuse("a list"); }
  const names: string[] = [];
  for (let i = 0; i < events.length; i++) {
    const listed: Hearable | null | undefined = events[i];
    let name: string;
    if (typeof listed === "string") { if (listed !== TIMES) { throw refuse("not its name"); } name = listed; }
    else if (listed !== null && listed !== undefined && defined.has(listed)) { name = listed.event; }
    else { throw refuse(listed === undefined ? "undefined" : "something"); }
    names.push(name);
  }
  return names;
};
console.log(heard("s", [a, TIMES, b]), heard("s", undefined));
try { heard("s: ", [c]); } catch (x) { console.log((x as Error).message); }` },
]);
/** Records of a type no dynamic value can be read back into: the values of an
 * optional field may be an instance of a class. The dynamic read of such an
 * element leaves the constant `e` dynamic, whatever its written type, or is
 * refused (SC1090) where the list cannot be shown to dynamic code at all, as
 * with a `Map` in the record. `body` uses `e`; `calls` calls `hear`. */
const TONES = `class Tone { constructor(readonly pitch: number) {} high(): boolean { return this.pitch > 4; } }
type Tones = Readonly<Record<string, string | number | Tone>>;
interface Talk<T extends Tones = Tones> { readonly event: string; readonly tones?: T }
const known = new Set<unknown>();
const talk = (event: string, tones?: Tones): Talk => { const t: Talk = tones === undefined ? { event } : { event, tones }; known.add(t); return t; };
const a = talk("a"), b = talk("b", { x: new Tone(7), y: "low" });
const tried = (f: () => string): void => { try { console.log(f()); } catch (x) { console.log((x as Error).name, (x as Error).message); } };`;
const HEAR = `if (typeof e === "string") names.push("word " + e); else if (e !== null && e !== undefined && known.has(e)) names.push("talk " + e.event); else names.push(e === null ? "null" : e === undefined ? "undefined" : "stranger " + e.event);`;
const hear = (id: string, body: string, calls: string, more: Partial<FormRow> = {}): FormRow => ({ id, src: `${TONES}
const hear = (list: readonly (string | Talk | null | undefined)[] | number): string => {
  if (!Array.isArray(list)) throw new TypeError("no list");
  const names: string[] = [];
  for (let i = 0; i < list.length; i++) { const e: string | Talk | null | undefined = list[i]; ${body} }
  return names.join();
};
${calls}`, ...more });
rows("records that cannot come out of a dynamic value", [
  hear("each-kind-of-element", HEAR, `tried(() => hear([a, "w", b, "", a])); tried(() => hear([null, a, undefined, b])); tried(() => hear(new Array<Talk>(2)));
tried(() => hear([{ event: "a" }, { event: "b", tones: { x: new Tone(7), y: "low" } }, a])); tried(() => hear([])); tried(() => hear(5));`, { read: "typed" }),
  { id: "an-instance-in-the-field", read: "typed", src: `${TONES}
const last = (list: readonly (string | Talk)[]): string => {
  if (!Array.isArray(list)) throw new TypeError("no list");
  let name = "none";
  for (let i = 0; i < list.length; i++) { const e: string | Talk | undefined = list[i]; if (typeof e !== "string" && e !== undefined && known.has(e)) name = e.event; }
  return name;
};
const pitch = (t: Talk): string => { const x = t.tones?.["x"]; return x instanceof Tone ? x.pitch + " " + x.high() : "none"; };
const all: (string | Talk)[] = [a, "w", b];
tried(() => last(all)); console.log(pitch(a), pitch(b));` },
  { id: "the-index-counts-on-once", read: "typed", src: `${TONES}
const pairs = (list: readonly (string | Talk)[]): string => {
  if (!Array.isArray(list)) throw new TypeError("no list");
  let i = 0, out = "";
  const at = (): number => { if (i > 3) throw new RangeError("at " + i); return i++; };
  while (i < list.length + 9) { const e: string | Talk | undefined = list[at()]; const g: string | Talk | undefined = list[i++]; if (typeof e === "string") out = "e " + e; if (typeof g === "string") out = "g " + g; console.log(i, typeof e, typeof g, out); }
  return out;
};
tried(() => pairs([a, "w", "v", b]));` },
  { id: "a-list-no-dynamic-code-can-see", read: "typed", src: `interface Row { readonly name: string; readonly seats: Map<string, number> }
const row = (name: string): Row => ({ name, seats: new Map([[name, 1]]) });
const f = (rows: readonly (Row | string)[]): void => {
  if (!Array.isArray(rows)) throw new TypeError("no list");
  for (let i = 0; i < rows.length + 1; i++) { const e: Row | string | null | undefined = rows[i]; if (typeof e === "string") console.log("word", e); else if (e !== null && e !== undefined) console.log("row", e.name); else console.log(e === undefined); }
};
f([row("a"), "w", row("b")]); f([]); f(new Array<Row>(1));` },
  // No dynamic value can be checked into this record either. For the uses the
  // form does not know, the constant holds the dynamic value itself; the form is
  // asked before that (lowererb/statements.ts lowerVarDecl).
  { id: "a-record-that-holds-a-function", read: "typed", src: `interface Talk { readonly event: string; readonly go?: (n: number) => void }
const a: Talk = { event: "a" };
const f = (xs: readonly Talk[]): void => { ${NOT_ARRAY}; for (let i = 0; i < xs.length + 1; i++) { const e: Talk | undefined = xs[i]; if (e !== undefined) console.log(e.event); else console.log("none"); } };
f([a]);` },
  // Uses that are not on the list keep the dynamic read, with its answer or its refusal.
  { id: "a-list-no-dynamic-code-can-see-passed-on", refuses: /SC1090/, src: `interface Row { readonly name: string; readonly seats: Map<string, number> }
const f = (rows: readonly Row[]): void => { if (!Array.isArray(rows)) return; const e: Row | undefined = rows[0]; if (e !== undefined) console.log(((r: Row): string => r.name)(e)); };
f([{ name: "a", seats: new Map() }]);` },
  hear("its-field-used", `if (typeof e !== "string" && e !== null && e !== undefined) names.push(e.tones === undefined ? "none" : "some");`, `tried(() => hear([a, b]));`, { read: "dynamic" }),
  hear("passed-on", `if (typeof e !== "string" && e !== null && e !== undefined) names.push(((t: Talk): string => t.event)(e));`, `tried(() => hear([a, b]));`, { refuses: /SC1090/ }),
]);
/* With a type of its own for each definition this form is not enough: the list
 * joins types that differ in a field nothing writes, which takes the form for
 * those too (GH #1166). Beside another reason to refuse, it stays refused. */
rows("definitions of several types", [
  { id: "definitions-of-several-types", read: "typed", src: crops("several") },
  { id: "definitions-beside-a-record-family", refuses: /SC1090/, refusesText: /the slot would hold a COPY where JavaScript shares the object/, src: `interface Small { w: number }
interface Large { w: number; s?: string }
const small: Small = { w: 1 };
const larger: Large[] = [];
larger.push(small);
small.w = 5;
console.log(larger[0] === small, larger[0]);
${crops("several")}` },
]);
const LIES = `const isList = (x: unknown): x is any[] => x !== undefined;
const f = (v: readonly number[] | string | undefined, w: readonly number[] | string | undefined): string => {`;
const RUNS = `};
console.log(f([1, 2], undefined), f([], [3]), f("qr", [4]), f(undefined, "s"));`;
const READ = `const g: number | string | undefined = v[0]; console.log(g); return "" + v.length;`;
const union = (id: string, body: string, more: Partial<FormRow> = {}): FormRow => ({ id, src: `${LIES}\n${body}\n${RUNS}`, ...more });

rows("a union whose list a test proves", [
  union("if", `if (Array.isArray(v)) { ${READ} } return "no";`, { read: "typed" }),
  union("else", `if (!Array.isArray(v)) { return "no"; } else { ${READ} }`, { read: "typed" }),
  union("or", `if (typeof v === "string" || !Array.isArray(v)) return "no"; ${READ}`, { read: "typed" }),
  union("and", `if (typeof v !== "string" && Array.isArray(v) && v.length > 0) { ${READ} } return "no";`, { read: "typed" }),
  union("ternary", `return Array.isArray(v) ? "n" + v.length : "no";`, { read: "typed" }),
  union("closure", `if (!Array.isArray(v)) { throw0(); return "no"; } const g = (): string => { ${READ} }; return g() + g();`, { read: "typed", src: `const throw0 = (): void => { console.log("none"); };\n${LIES}\nif (!Array.isArray(v)) { throw0(); return "no"; } const g = (): string => { ${READ} }; return g() + g();\n${RUNS}` }),
  { id: "continue", read: "typed", src: `const f = (vs: readonly (readonly number[] | string)[]): void => { for (const v of vs) { if (!Array.isArray(v)) { console.log(v); continue; } const e: number | undefined = v[0]; console.log(e, v.length); } };
f([[1], "s", []]);` },
]);

rows("a union whose list nothing proves is read as before", [
  union("a-predicate-that-lies", `if (!isList(v)) return "no"; ${READ}`),
  union("a-test-of-another-name", `if (!Array.isArray(w)) return "no"; if (!isList(v)) return "undef"; ${READ}`),
  union("one-of-two-tests", `if (!(Array.isArray(v) || isList(v))) return "no"; ${READ}`),
  { id: "written-by-a-closure", src: `const f = (v: readonly number[] | string, w: string): string => { if (!Array.isArray(v)) return "no"; const cut = (): void => { v = w; }; cut(); ${READ} };
console.log(f([1, 2], "qrs"));` },
  { id: "declared-again", src: `const f = function (v: readonly number[] | string, w: readonly number[] | string): string { if (!Array.isArray(v)) return "no"; const g = (): string => { ${READ.replace("const g:", "const e:").replace("log(g)", "log(e)")} }; const one = g(); var v: readonly number[] | string = w; return one + g(); };
console.log(f([1], "qrs"), f([1], [4, 5]));` },
  union("the-test-does-not-leave", `if (!Array.isArray(v)) { console.log("no list"); } if (!isList(v)) return "undef"; ${READ}`),
  union("where-the-test-failed", `if (!Array.isArray(v)) { if (isList(v)) { ${READ} } return "undef"; } return "list";`),
  { id: "hoisted", src: `const isList = (x: unknown): x is any[] => x !== undefined;
const run = (v: readonly number[] | string): string => { const early = inner(); if (!Array.isArray(v)) return early; return early + inner(); function inner(): string { if (!isList(v)) return "x"; ${READ} } };
console.log(run([1]), run("qr"));` },
  { id: "a-local-Array", src: `const g = (Array: { isArray(x: unknown): x is any[] }, v: readonly number[] | string): string => { if (!Array.isArray(v)) return "no"; const e: number | string | undefined = v[0]; console.log(e); return "" + v.length; };
console.log(g({ isArray: (x: unknown): x is any[] => true }, "qr"), g({ isArray: (x: unknown): x is any[] => true }, [1]));` },
  { id: "two-lists", src: `const f = (v: readonly string[] | readonly number[]): string => { if (!Array.isArray(v)) return "x"; const e: string | number | undefined = v[0]; console.log(e); return typeof e + v.length; };
console.log(f(["b"]), f([1]), f([]));` },
]);

/* The proof is of the name's value at the test; the read comes later. So it
 * holds for a name whose value stays, whatever runs in between
 * (array-tested.ts). */
const LIST = `readonly number[] | string`;
const TWO = `const src: (${LIST})[] = [[1, 2], "qr"];`;
const LATER = `const e: number | string | undefined = xs[0]; console.log("got", e, "n" + xs.length);`;
/** The loop `head` makes in each pass a closure that tests `xs`, lets the next
 * passes run, and then reads it. `first`: what stands before the closure. */
const passes = (id: string, head: string, first: string, more: Partial<FormRow> = {}): FormRow => ({ id, src: `${TWO}
const outer = async (): Promise<void> => {
  let n = 0;
  ${head} { ${first}
    const run = async (): Promise<void> => { if (Array.isArray(xs)) { await null; await null; await null; ${LATER} } else console.log("no"); };
    if (n++ < 2) void run(); await null;
  }
};
outer().then(() => console.log("done"));`, ...more });
/** `declared` makes `xs` and `cut`, which may write it, between test and read. */
const cutBetween = (id: string, declared: string, more: Partial<FormRow> = {}): FormRow => ({ id, src: `${TWO}
${declared}
const f = (): void => { if (Array.isArray(xs)) { cut(); ${LATER} } else console.log("no"); };
f(); f();`, ...more });
/** A generator whose loop yields closures; the first of them runs the next pass
 * between its test and its read. */
const resumed = (id: string, body: string): FormRow => ({ id, read: "dynamic", src: `${TWO}
function* outer(): Generator<(step: () => void) => void> { ${body} }
const it = outer(); const p = it.next().value as (step: () => void) => void; p(() => { it.next(); });` });
const PROBE = `const probe = (step: () => void): void => { if (Array.isArray(xs)) { step(); ${LATER} } else console.log("no"); };`;

const kept: Partial<FormRow> = { read: "typed" }, left: Partial<FormRow> = { read: "dynamic" };
rows("a name that keeps the value that was tested", [
  passes("const-in-a-loop", "for (let i = 0; i < 2; i++)", `const xs: ${LIST} = src[i]!;`, kept),
  passes("const-of-a-for-of", "for (const xs of src)", "", kept),
  passes("const-of-a-for", `for (const xs: ${LIST} = src[0]!; n < 2;)`, "", kept),
  passes("let-in-a-loop", "for (let i = 0; i < 2; i++)", `let xs: ${LIST} = src[i]!;`, kept),
  passes("let-of-a-for-of", "for (let xs of src)", "", kept),
  passes("let-of-a-for", `for (let xs: ${LIST} = src[0]!; n < 2;)`, "", kept),
  { id: "parameter-across-an-await", ...kept, src: `${TWO}
const run = async (xs: ${LIST}): Promise<void> => { if (!Array.isArray(xs)) { console.log("no"); return; } await null; await null; ${LATER} };
for (let i = 0; i < 2; i++) void run(src[i]!);` },
  { id: "parameter-across-a-yield", ...kept, src: `${TWO}
function* g(xs: ${LIST}): Generator<number> { if (!Array.isArray(xs)) return; yield 1; ${LATER} yield 2; }
const a = g(src[0]!), b = g(src[1]!); a.next(); b.next(); a.next(); b.next();` },
  { id: "parameter-with-a-default", ...kept, src: `${TWO}
const run = (xs: ${LIST} = src[0]!): void => { if (!Array.isArray(xs)) { console.log("no"); return; } ${LATER} };
run(); run("a"); run([5]);` },
  cutBetween("exported", `export let xs: ${LIST} = src[0]!; const cut = (): void => {};`, kept),
  { id: "const-of-a-namespace", ...kept, src: `${TWO}
namespace N { export const xs: ${LIST} = src[0]!; export const f = (cut: () => void): void => { if (Array.isArray(xs)) { cut(); ${LATER} } else console.log("no"); }; }
N.f(() => {});` },
]);

rows("a name that may be written between the test and the read", [
  // One `var`, one declaration, but each pass of the loop writes it.
  resumed("var-in-a-generator", `for (let i = 0; i < 2; i++) { var xs: ${LIST} = src[i]!; ${PROBE} yield probe; }`),
  resumed("var-in-a-generator-its-length", `for (let i = 0; i < 2; i++) { var xs: ${LIST} = src[i]!; const probe = (step: () => void): void => { if (!Array.isArray(xs)) return; step(); console.log("n" + xs.length); }; yield probe; }`),
  resumed("var-of-a-for-of-in-a-generator", `for (var xs of src) { ${PROBE} yield probe; }`),
  resumed("var-below-the-closure", `${PROBE} for (let i = 0; i < 2; i++) { var xs: ${LIST} | undefined = src[i]; yield probe; }`),
  passes("var-in-an-async-function", "for (let i = 0; i < 2; i++)", `var xs: ${LIST} = src[i]!;`, left),
  passes("var-of-a-for-of-in-an-async-function", "for (var xs of src)", "", left),
  { id: "var-of-the-module", ...left, src: `${TWO}
let go: (() => Promise<void>) | undefined;
for (let i = 0; i < 2; i++) { var xs: ${LIST} = src[i]!; if (go === undefined) { go = async (): Promise<void> => { if (Array.isArray(xs)) { await null; ${LATER} } else console.log("no"); }; void go(); } }` },
  // A `let` that something else writes.
  cutBetween("let-assigned-in-one-place", `let xs: ${LIST}; let i = 0; const cut = (): void => { xs = src[i++]!; }; cut();`, left),
  cutBetween("let-as-the-target-of-a-for-of", `let xs: ${LIST} = [9]; const cut = (): void => { for (xs of src) { } };`, left),
  cutBetween("let-in-a-pattern", `let xs: ${LIST} = [9]; const o: { xs: ${LIST} } = { xs: "qr" }; const cut = (): void => { ({ xs } = o); };`, left),
  passes("let-of-a-for-that-writes-it", `for (let xs: ${LIST} = src[0]!; n < 2; xs = src[1]!)`, "", left),
  { id: "let-of-a-namespace", ...left, src: `namespace N { export let xs: ${LIST} = [1, 2]; export const f = (cut: () => void): void => { if (Array.isArray(xs)) { cut(); ${LATER} } else console.log("no"); }; }
N.f(() => {}); N.f(() => { N.xs = "qr"; });` },
  { id: "imported-and-written", ...left, src: `import { xs, cut } from "./other.ts";
const f = (): void => { if (Array.isArray(xs)) { cut(); ${LATER} } else console.log("no"); }; f(); f();`, files: { "other.ts": `export let xs: ${LIST} = [1, 2]; export const cut = (): void => { xs = "qr"; };\n` } },
  { id: "exported-and-written", ...left, src: `import { f, cut } from "./other.ts"; f(() => {}); f(cut);`, files: { "other.ts": `export let xs: ${LIST} = [1, 2]; export const cut = (): void => { xs = "qr"; };
export const f = (c: () => void): void => { if (Array.isArray(xs)) { c(); ${LATER} } else console.log("no"); };\n` } },
  // Writes through `!` and a cast are refused. arrayTested relies on it: the
  // check that nothing writes the name (bindingNeverReassigned) does not see
  // them. When one of these builds, that check must learn it first.
  cutBetween("let-written-through-a-not-null", `let xs: ${LIST} = [1, 2]; const cut = (): void => { xs! = "qr"; };`, { refuses: /SC1090/, refusesText: /assignment to non-variables/ }),
  cutBetween("let-written-through-a-cast", `let xs: ${LIST} = [1, 2]; const cut = (): void => { (xs as ${LIST}) = "qr"; };`, { refuses: /SC1090/, refusesText: /assignment to non-variables/ }),
  // These keep their value, and are left out all the same.
  { id: "imported-const", ...left, src: `import { xs } from "./other.ts"; if (Array.isArray(xs)) { ${LATER} }`, files: { "other.ts": `export const xs: ${LIST} = JSON.parse("[1,2]") as ${LIST};\n` } },
  { id: "destructured-const", ...left, src: `const f = (o: { xs: ${LIST} }): void => { const { xs } = o; if (Array.isArray(xs)) { o.xs = "qr"; ${LATER} } else console.log("no"); };
f({ xs: [1, 2] }); f({ xs: "a" });` },
  { id: "destructured-parameter", ...left, src: `const f = ({ xs = "none" }: { xs?: ${LIST} }): void => { if (Array.isArray(xs)) { ${LATER} } else console.log("no", xs); };
f({ xs: [1, 2] }); f({});` },
  // Any value may be caught, so there is no typed list to read off.
  { id: "caught", src: `try { throw [1, 2]; } catch (xs) { if (Array.isArray(xs)) { const e: number | undefined = xs[0]; console.log(e, xs.length); } }` },
]);

/* The name keeps its list, but what is in the list may change. Both reads look
 * at the one list there is, when they run. */
const changed = (id: string, before: string, between: string, more: Partial<FormRow> = {}): FormRow => ({ id, src: `${before}
const f = (xs: ${LIST}): void => { if (!Array.isArray(xs)) return; ${between} ${LATER} const last: number | string | undefined = xs[2]; console.log(last); };
f(l);`, ...more });
const NUMBERS = `const l = [3, 1, 2];`;
const LOST = `const lists: (readonly number[])[] = [[1, 2]]; const o: { xs: readonly number[] } = { xs: lists[0]! }; const cut = (i: number): void => { o.xs = lists[i]!; };
const at = (n: number): number => { console.log("at", n); return n; };`;
const lost = (id: string, use: string): FormRow => ({ id, read: "typed", src: `${LOST}
const f = (i: number): void => { if (!Array.isArray(o.xs)) return; cut(i); ${use} };
f(0); try { f(9); } catch (x) { console.log((x as Error).name, (x as Error).message); }` });
rows("a list that changes between the test and the read", [
  changed("emptied", NUMBERS, `l.length = 0;`, kept),
  changed("grown", NUMBERS, `l.unshift(7); l.length = 9;`, kept),
  changed("sorted-and-cut", NUMBERS, `l.sort(); l.splice(0, 1);`, kept),
  changed("another-kind-through-a-wider-name", `const l: any = [1, 2, 3];`, `l[0] = "s";`),
  // The store itself stops, as it does without the form (SEMANTICS.md S115).
  changed("another-kind-into-a-typed-list", NUMBERS, `const a: any = l; a[0] = "s";`, { fence: { text: /Cannot store a value that is not a number into a 'number\[\]' element/, stdout: "" } }),
  { id: "changed-across-an-await", ...kept, src: `const l = [1, 2];
const f = async (xs: ${LIST}): Promise<void> => { if (!Array.isArray(xs)) return; await null; ${LATER} await null; const g: number | string | undefined = xs[1]; console.log(g); };
void f(l); l.length = 1; l[0] = 7; void Promise.resolve().then(() => { l.push(4); });` },
  // The field held a list when it was tested, and holds undefined when read.
  lost("no-list-any-more-index", `const e: number | undefined = o.xs[1]; console.log(e);`),
  lost("no-list-any-more-index-first", `const e: number | undefined = o.xs[at(1)]; console.log(e);`),
  lost("no-list-any-more-length", `console.log("n" + o.xs.length);`),
  lost("no-list-any-more-length-in-a-loop", `for (let k = 0; k < o.xs.length; k++) console.log(k);`),
]);

/* A cast lets an element in whose `kind` its type does not have. A typed read
 * would take it for the member the checker left: the stop of SEMANTICS.md S122
 * (GH #126), or, where two members are laid out alike, a wrong field. So a list
 * with two record types in its elements is read as before, and answers as Node
 * does, whatever the uses. */
const KINDS = `type U = { kind: "a"; n: number } | { kind: "b"; v: readonly number[] };`;
const LYING = `f([{ kind: "a", n: 1 }]); f([{ kind: "b", v: [7, 8] }]); f([]); f(JSON.parse('[{"kind":"c","n":1}]') as U[]);`;
const STOP = /a value narrowed to one member of a union holds another member/;
/** `use` reads the list `e.v` of the element `e`. */
const wrong = (id: string, use: string, more: Partial<FormRow> = {}): FormRow[] => {
  const src = `${KINDS}
const take = (b: { kind: "b"; v: readonly number[] }): void => { console.log("in", b.v); };
const f = (xs: readonly U[] | undefined): void => { ${NOT_ARRAY}; const e: U | undefined = xs[0]; console.log("read"); if (e === undefined) console.log("none"); else if (e.kind === "a") console.log(e.n); else { ${use} } };
${LYING}`;
  return [{ id, read: "dynamic", src, ...more }, { id: `${id}-alone`, alone: true, src, ...more }];
};
rows("an element that a cast let in", [
  ...wrong("its-list", `const part: readonly number[] = e.v; console.log(part);`),
  ...wrong("its-length", `console.log(e.v.length);`, { exit: 1, says: /Cannot read properties of undefined \(reading 'length'\)/ }),
  ...wrong("an-index-of-it", `console.log(e.v[0]);`, { exit: 1, says: /Cannot read properties of undefined \(reading '0'\)/ }),
  ...wrong("a-loop-over-it", `for (const n of e.v) console.log(n);`, { exit: 1, says: /is not iterable/ }),
  ...wrong("passed-to-a-function", `take(e);`),
  { id: "its-kind-and-all-of-it", read: "dynamic", src: `${KINDS}
const f = (xs: readonly U[]): void => { ${NOT_ARRAY}; const e: U | undefined = xs[0]; console.log(xs.length, e?.kind, e); };
${LYING}` },
  // Two members laid out alike, and only uses that take one record typed.
  { id: "members-laid-out-alike", read: "dynamic", src: `type U = { kind: "a"; n: number } | { kind: "b"; m: number };
const f = (xs: readonly U[]): void => { ${NOT_ARRAY}; const e: U | undefined = xs[0]; if (e === undefined) console.log("none"); else if (e.kind === "a") console.log("a", e.n); else console.log("b", e.m); };
f([{ kind: "a", n: 1 }]); f([{ kind: "b", m: 2 }]); f([]); f(JSON.parse('[{"kind":"c","n":3}]') as U[]);` },
  // The same fields in both are one record type, and `e.n` is its field.
  { id: "members-of-the-same-fields", read: "typed", src: `type U = { kind: "a"; n: number } | { kind: "b"; n: number };
const f = (xs: readonly U[]): void => { ${NOT_ARRAY}; const e: U | undefined = xs[0]; if (e === undefined) console.log("none"); else if (e.kind === "a") console.log("a", e.n); else console.log("b", e.n, e.kind); };
f([{ kind: "a", n: 1 }]); f([{ kind: "b", n: 2 }]); f([]); f(JSON.parse('[{"kind":"c","n":3}]') as U[]);` },
  // Another word than the type has, taken for a record where a comparison with
  // the word says it is one.
  { id: "a-word-for-a-record", read: "dynamic", src: `type U = { title: string } | "weeds";
const f = (xs: readonly U[]): void => { ${NOT_ARRAY}; const e: U | undefined = xs[0]; if (e === undefined || e === "weeds") console.log("none"); else console.log(e.title); };
f([{ title: "a" }]); f(["weeds"]); f([]); f(JSON.parse('["hay"]') as U[]);` },
  // The same for a word that is not the one word left, or no word at all.
  { id: "a-word-for-nothing", read: "dynamic", src: `const f = (xs: readonly "weeds"[]): void => { ${NOT_ARRAY}; const e: "weeds" | undefined = xs[0]; if (e !== "weeds") console.log("left", e); };
f(["weeds"]); f([]); f(JSON.parse('["hay"]') as "weeds"[]);` },
  // Reads of the list itself, which stop as they do without the form.
  { id: "the-list-in-a-loop", src: `${KINDS}
const f = (xs: readonly U[]): void => { ${NOT_ARRAY}; console.log(xs.length); for (const e of xs) { const u: U = e; if (u.kind === "a") console.log(u.n); else console.log(u.v); } };
${LYING}`, fence: { text: STOP, stdout: "1\n1\n1\n[ 7, 8 ]\n0\n1\n" } },
  { id: "the-list-passed-on", src: `${KINDS}
const g = (us: readonly U[]): void => { for (const u of us) { if (u.kind === "a") console.log(u.n); else console.log(u.v); } };
const f = (xs: readonly U[]): void => { ${NOT_ARRAY}; const e: U | undefined = xs[0]; console.log(e?.kind, xs.length); g(xs); };
${LYING}`, fence: { text: STOP, stdout: "a 1\n1\nb 1\n[ 7, 8 ]\nundefined 0\nc 1\n" } },
]);
