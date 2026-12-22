/* GH #632's rows, run by wasm-undef-observers.test.ts (the Row shape is
 * shared from here): the optional arguments a `T | undefined` union
 * reaches, and Array.prototype.join's separator for every static kind —
 * its undefined, whether a union's arm or a slot's (S119), is ",", the
 * rest ToString'd or refused by name. */

export interface Row {
  id: string;
  src: string;
  /** absent: the row equals Node */
  fence?: { stdout: string; stderr: RegExp };
  /** the build refuses by name (a diagnostic of this code), never SC9001 */
  refuse?: { code: string; message: RegExp };
}

export const ROWS_632: Row[] = [
  {
    // GH #632: a `string | undefined` separator is the union of those
    // arms; its undefined arm is the absent separator (","), evaluated once.
    id: "632-join-optional-separator",
    src: `function pick(b: boolean): string | undefined { return b ? "-" : undefined; }
console.log([1, 2].join(pick(false)), [1, 2].join(pick(true)), ["a"].join(pick(false)), [].join(pick(true)));
const arr: string[] = []; const s: string | undefined = arr[3]; console.log([1, 2].join(s));
let calls = 0; function sep(): string | undefined { calls++; return calls > 1 ? "/" : undefined; }
console.log([3, 4].join(sep()), [3, 4].join(sep()), calls);`,
  },
  {
    // GH #632: the other optional arguments a `T | undefined` union reaches.
    id: "632-optional-union-args",
    src: `function u<T>(b: boolean, v: T): T | undefined { return b ? v : undefined; }
const e = u(false, 1), e2 = u(true, 2), f = u(false, "*"), f2 = u(true, "*");
console.log("abcd".slice(1, e), "abcd".slice(1, e2), "abcd".substring(1, e), "abcd".substr(1, e), "hello".startsWith("he", e));
console.log("ab".padStart(5, f) + "|" + "ab".padEnd(5, f2));
console.log([1, 2, 3].slice(1, e).join("-"), [1, 2, 3].slice(e, e2).join("-"), [1, 2, 3].slice(e2).join("-"));
console.log(JSON.stringify(new Error(u(false, "boom")).message), new Error(u(true, "x")).message);
console.log(new Map(u(false, [[1, "a"]] as [number, string][])).size, new Map(u(true, [[1, "a"]] as [number, string][])).size);
console.log(new Set(u(false, [1, 2])).size, new Set(u(true, [1, 2, 2])).size);`,
  },
  {
    // GH #632: a separator union wider than `string | undefined` (only a
    // suppressed error lets it through): undefined is ",", the other arms
    // ToString — null joins with "null" — the argument evaluated once.
    id: "632-join-wider-union",
    src: `function u<T>(k: number, v: T): T | null | undefined { return k === 0 ? undefined : k === 1 ? null : v; }
function w(b: boolean): string | number { return b ? "s" : 5; }
let n = 0; function once(): string | null | undefined { n++; return n === 1 ? null : undefined; }
const xs: number[] = [];
// @ts-expect-error null is no separator to TypeScript
console.log([1, 2].join(u(0, "-")), [1, 2].join(u(1, "-")), [1, 2].join(u(2, "-")), [3].join(u(1, "x")), [].join(u(1, "x")));
// @ts-expect-error a boolean is no separator to TypeScript
console.log([1, 2].join(once()), [1, 2].join(once()), n, ["a", "b"].join(u(2, true)));
// @ts-expect-error a number is no separator to TypeScript
console.log([1, 2].join(w(true)), [1, 2].join(w(false)), [1, 2].join(xs[3]));`,
  },
  {
    // GH #632 (S119): a separator whose static type has no undefined arm
    // still holds undefined when its slot does — a union's reserved tag
    // after an out-of-bounds read: "," there, ToString elsewhere.
    id: "632-join-oob-union-read",
    src: `const ys: (string | number)[] = ["a", 7];
const zs: (string | boolean)[] = ["b", false];
// @ts-expect-error a number is no separator to TypeScript
console.log([1, 2].join(ys[3]), [1, 2].join(ys[0]), [1, 2].join(ys[1]));
// @ts-expect-error a boolean is no separator to TypeScript
console.log([1, 2].join(zs[3]), [1, 2].join(zs[0]), [1, 2].join(zs[1]), [].join(zs[3]), ["x"].join(zs[3]));`,
  },
  {
    // GH #632: the unit separators — undefined (the literal, or a call
    // typed undefined or void) is ",", null is "null"; each call runs once.
    id: "632-join-unit-separators",
    src: `let n = 0;
function un(): undefined { n++; return undefined; }
function nu(): null { n++; return null; }
function vo(): void { n++; }
console.log([1, 2].join(undefined), [3].join(undefined), [].join(undefined));
// @ts-expect-error null is no separator to TypeScript
console.log([1, 2].join(null), [3].join(null));
// @ts-expect-error null and void are no separators to TypeScript
console.log([1, 2].join(un()), [1, 2].join(nu()), [1, 2].join(vo()), n);`,
  },
  {
    // GH #632: number and boolean separators convert by ToString, and their
    // slots' undefined (and a number | boolean union's) is ",".
    id: "632-join-number-boolean",
    src: `const ns: number[] = [5, -0.5]; const bs: boolean[] = [true];
const nb: (number | boolean)[] = [0, true];
// @ts-expect-error a number is no separator to TypeScript
console.log([1, 2].join(5), [1, 2].join(true), [1, 2].join(ns[0]), [1, 2].join(ns[1]), [1, 2].join(ns[9]));
// @ts-expect-error a boolean is no separator to TypeScript
console.log([1, 2].join(bs[0]), [1, 2].join(bs[9]), [1, 2].join(nb[0]), [1, 2].join(nb[1]), [1, 2].join(nb[9]));`,
  },
  {
    // GH #632: a Map.get miss held in a binding, parameter or cast typed
    // without undefined is still undefined: "," (and ToString on a hit).
    id: "632-join-map-get-miss",
    src: `const m = new Map<string, string | number>([["k", 7], ["s", "-"]]);
const mn = new Map<string, number>([["k", 7]]);
const v: string | number = m.get("x")!, hit: string | number = m.get("k")!;
function sep(x: string | number): string {
  // @ts-expect-error a number or boolean is no separator to TypeScript
  return [1, 2].join(x);
}
// @ts-expect-error a number is no separator to TypeScript
console.log([1, 2].join(v), [1, 2].join(hit), sep(m.get("x")!), sep(m.get("s")!), [1, 2].join(m.get("x") as string | number));
// @ts-expect-error a number is no separator to TypeScript
console.log([1, 2].join(m.get("x")!), [1, 2].join(m.get("x")), [1, 2].join(mn.get("x")!), [1, 2].join(mn.get("k")!), [1, 2].join(mn.get("x")));`,
  },
  {
    // GH #632: an absent optional field, read as-is, asserted present, or
    // held in a binding or parameter typed without undefined.
    id: "632-join-optional-field",
    src: `interface O { s?: string | number; b?: boolean; n?: number }
const o: O = {}; const p: O = { s: 4, b: false, n: 3 };
const os: string | number = o.s!, ob: boolean = o.b!;
function sep(x: string | boolean): string {
  // @ts-expect-error a number or boolean is no separator to TypeScript
  return [1, 2].join(x);
}
// @ts-expect-error a number is no separator to TypeScript
console.log([1, 2].join(os), [1, 2].join(ob), sep(o.b!), sep(p.b!), sep(ob));
// @ts-expect-error a number is no separator to TypeScript
console.log([1, 2].join(o.s!), [1, 2].join(o.b!), [1, 2].join(o.n!), [1, 2].join(o.s), [1, 2].join(o.b));
// @ts-expect-error a number is no separator to TypeScript
console.log([1, 2].join(p.s!), [1, 2].join(p.b!), [1, 2].join(p.n!), [1, 2].join(p.s), [1, 2].join(p.b));`,
  },
  {
    // GH #632: a separator with no ToString lowering refuses by name.
    id: "632-join-class-separator-refusal",
    src: `class C { x = 1; }
// @ts-expect-error a class instance is no separator to TypeScript
console.log([1, 2].join(new C()));`,
    refuse: { code: "SC2011", message: /no static representation/ },
  },
  {
    // GH #632: a wider union at another optional argument (a string
    // slice's end) has no lowering there: it refuses by name.
    id: "632-slice-end-wider-union-refusal",
    src: `function u<T>(k: number, v: T): T | null | undefined { return k === 0 ? undefined : k === 1 ? null : v; }
// @ts-expect-error null is no end to TypeScript
console.log("abcd".slice(1, u(0, 3)));`,
    refuse: { code: "SC2003", message: /expected 'number', got 'number \| null \| undefined'/ },
  },
  {
    // GH #632: the same for a pad fill.
    id: "632-pad-fill-wider-union-refusal",
    src: `function u<T>(k: number, v: T): T | null | undefined { return k === 0 ? undefined : k === 1 ? null : v; }
// @ts-expect-error null is no fill to TypeScript
console.log("ab".padStart(5, u(1, "*")));`,
    refuse: { code: "SC2003", message: /expected 'string', got 'null \| string \| undefined'/ },
  },
];
