/* GH #1199: every form that reads a collection or hands it on, over a
 * module-level collection whose elements were stored from a wider record (GH
 * #109). The test for a missing collection stands between the variable and the
 * form there, and the width-copy analysis must see through it: a form it does
 * not see refuses a program that runs right.
 *
 * Two kinds of row store records of the collection's own type instead: Set and
 * WeakSet, where a wider record is refused (the copy would be another element),
 * and the forms in `own`, refused over wider ones. What is refused has rows of
 * its own (REFUSED): refused before the test existed too. */
import type { Row } from "./two-lane-rows.js";

const WIDER = `const ab = { x: 1, y: 2 }; const cd = { x: 3, y: 4 };`, OWN = `const ab: A = { x: 1 }; const cd: A = { x: 3 };`;

/** A collection's declaration, a statement that fills it, and the forms. */
const KINDS: Record<string, { decl: string; fill: string; forms: Record<string, string>; own?: string[] }> = {
  map: {
    decl: `const m = new Map<string, A>();`,
    fill: `m.set("k", ab); m.set("j", cd);`,
    forms: {
      "for-of": `for (const [k, v] of m) console.log(k, v.x);`,
      keys: `for (const k of m.keys()) console.log(k);`,
      values: `for (const v of m.values()) console.log(v.x);`,
      entries: `for (const [k, v] of m.entries()) console.log(k, v.x);`,
      forEach: `m.forEach((v, k) => { console.log(k, v.x); });`,
      chained: `console.log(m.set("i", ab).set("h", cd).size);`,
      "chained-read": `console.log(m.set("i", ab).get("i")!.x);`,
      "in-place": `console.log(m.get("k")!.x, m.has("k"), m.size, m.delete("j"));`,
      "spread-values": `console.log([...m.values()].map((v) => v.x).join());`,
      argument: `const f = (n: Map<string, A>): number => n.get("k")!.x; console.log(f(m));`,
      from: `console.log(Array.from(m.values()).length);`,
    },
    own: ["forEach"],
  },
  set: {
    decl: `const m = new Set<A>();`,
    fill: `m.add(ab); m.add(cd);`,
    forms: {
      "for-of": `for (const v of m) console.log(v.x);`,
      values: `for (const v of m.values()) console.log(v.x);`,
      entries: `for (const [v] of m.entries()) console.log(v.x);`,
      forEach: `m.forEach((v) => { console.log(v.x); });`,
      chained: `console.log(m.add(ab).add(cd).size);`,
      "in-place": `console.log(m.has(ab), m.size, m.delete(cd));`,
      spread: `console.log([...m].map((v) => v.x).join());`,
      argument: `const f = (n: Set<A>): number => { let t = 0; for (const v of n) t += v.x; return t; }; console.log(f(m));`,
      copied: `console.log(new Set(m).size);`,
      union: `for (const v of m.union(new Set<A>())) console.log(v.x);`,
    },
  },
  "weak-map": {
    decl: `const m = new WeakMap<object, A>();`,
    fill: `m.set(key, ab);`,
    forms: {
      chained: `console.log(m.set(key, cd).set(key, ab).has(key));`,
      "chained-read": `console.log(m.set(key, cd).get(key)!.x);`,
      "in-place": `console.log(m.get(key)!.x, m.has(key), m.delete(key));`,
      argument: `const f = (n: WeakMap<object, A>): number => n.get(key)!.x; console.log(f(m));`,
    },
  },
  "weak-set": {
    decl: `const m = new WeakSet<A>();`,
    fill: `m.add(ab);`,
    forms: {
      chained: `console.log(m.add(ab).add(cd).has(cd));`,
      "in-place": `console.log(m.has(ab), m.delete(ab), m.has(ab));`,
      argument: `const f = (n: WeakSet<A>): boolean => n.has(ab); console.log(f(m));`,
    },
  },
};

export const ROWS: Row[] = Object.entries(KINDS).flatMap(([kind, { decl, fill, forms, own }]) =>
  Object.entries(forms).map(([form, read]) => ({ id: `${kind}-${form}`, src: `export {}; interface A { x: number } ${own?.includes(form) ?? !kind.endsWith("map") ? OWN : WIDER} const key = {};\n${decl}\nfunction g(): void { ${fill} ${read} }\ng();` })));

const COPY = /would hold a COPY where JavaScript shares the object/, NO_ITERATOR = /must have a '\[Symbol\.iterator\]\(\)' method/;
const NOT_AN_ARRAY = /array destructuring of non-array values/;
const refused = (id: string, records: string, kind: string, read: string, refuses: RegExp, refusesText: RegExp): Row => {
  const { decl, fill } = KINDS[kind]!;
  return { id: `refused-${kind}-${id}`, refuses, refusesText, src: `export {}; interface A { x: number } ${records} const key = {};\n${decl}\nfunction g(): void { ${fill} ${read} }\ng();` };
};
/** The forms develop refuses: one that comes to build is a row above. */
export const REFUSED: Row[] = [
  refused("destructuring", WIDER, "map", `const [[k]] = m; console.log(k);`, /SC1031/, NOT_AN_ARRAY),
  refused("destructured-values", WIDER, "map", `const [v] = m.values(); console.log(v!.x);`, /SC2020/, /outside an immediate array spread/),
  refused("copy", WIDER, "map", `console.log(new Map(m).size);`, /SC2020/, /new Map\(entries\)/),
  refused("spread", WIDER, "map", `console.log([...m].length);`, /SC1090/, /only a same-element-type array spreads/),
  refused("forEach", WIDER, "map", KINDS["map"]!.forms["forEach"]!, /SC1090/, COPY),
  refused("destructuring", OWN, "set", `const [v] = m; console.log(v!.x);`, /SC1031/, NOT_AN_ARRAY),
  ...["for-of", "chained", "spread", "argument"].map((form) => refused(form, WIDER, "set", KINDS["set"]!.forms[form]!, /SC1090/, COPY)),
  refused("chained", WIDER, "weak-set", KINDS["weak-set"]!.forms["chained"]!, /SC1090/, COPY),
  refused("for-of", OWN, "weak-map", `for (const v of m) console.log(v);`, /SC0001/, NO_ITERATOR),
  refused("spread", OWN, "weak-set", `console.log([...m].length);`, /SC0001/, NO_ITERATOR),
];
