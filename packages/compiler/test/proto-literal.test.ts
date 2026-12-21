/* Prototype-literal methods (frontend/types/proto-literal.ts,
 * frontend/lowering/proto-literal/, SEMANTICS.md S161): corpus programs
 * 3150-3151 run the surface against Node; these rows pin the edges — the
 * record crossing into dynamic code as a live view (its own keys, and the
 * literal's methods for `in` and for-in), setPrototypeOf on records that
 * are no longer extensible — and the S161 stops. The build-time refusals
 * are tests/diagnostics/proto-literal-fences.ts. */
import { describe, test } from "vitest";
import { checkFenced, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("proto-literal");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const THING = `interface Data { a: number; b?: string }
interface Thing { readonly a: number; readonly b?: string; get(): number; twice(): number }
const THING = Object.freeze({
  get(this: Thing): number {
    return this.a;
  },
  twice(this: Thing): number {
    return this.a * 2;
  },
});
`;

const RUNS: Row[] = [
  row(
    // GH #790: V8's spelling of a conditional receiver is printed now
    // ("(intermediate value)(intermediate value)(intermediate value).get"),
    // so the miss throws Node's own TypeError where it used to stop by name.
    "PL-S2b a call that finds no method through a conditional receiver throws Node's TypeError, V8's spelling and all",
    `${THING}const d: Data = { a: 1 };
Object.setPrototypeOf(d, THING);
const plain = { a: 2 } as Data as Thing;
const pick = (first: boolean): number => (first ? (d as Thing) : plain).get();
console.log(pick(true));
try {
  console.log(pick(false));
} catch (e) {
  console.log(String(e));
}
console.log("reached");
`,
  ),
  row(
    "PL-01 through a live view: own keys for printing, keys, JSON and hasOwn; the literal's methods for in and for-in once the prototype is set",
    `${THING}const d: Data = { a: 1 };
const before: any = d;
console.log("get" in before);
for (const k in before) console.log("before", k);
Object.setPrototypeOf(d, THING);
const x: unknown = d as Thing;
console.log(x, JSON.stringify(x), Object.keys(x as object));
console.log("get" in (x as object), "twice" in (x as object), "zzz" in (x as object), "a" in (x as object));
console.log(Object.hasOwn(x as object, "get"), "get" in before);
for (const k in x as object) console.log("key", k);
const y: any = d;
console.log(y.a, y.b, "twice" in y);
`,
  ),
  row(
    "PL-02 setPrototypeOf on a frozen, sealed or non-extensible record without the prototype throws; on one that has it already it does not",
    `${THING}function tryProto(label: string, d: Data): void {
  try {
    Object.setPrototypeOf(d, THING);
    console.log(label, "set", (d as Thing).twice());
  } catch (e) {
    console.log(label, String(e));
  }
}
tryProto("frozen", Object.freeze({ a: 1 }));
tryProto("sealed", Object.seal({ a: 2 }));
tryProto("non-extensible", Object.preventExtensions({ a: 3 }));
const late: Data = { a: 4 };
Object.setPrototypeOf(late, THING);
Object.freeze(late);
tryProto("frozen after", late);
console.log(Object.isFrozen(late), (late as Thing).get());
`,
  ),
  row(
    "PL-03 two prototype literals whose interfaces share a data shape: each record calls its own methods, through either interface, and in answers by its own prototype",
    `interface A { readonly n: number; twice(): number }
interface B { readonly n: number; thrice(): number; twice(): number }
const PA = Object.freeze({ twice(this: A): number { return this.n * 2; } });
const PB = Object.freeze({
  thrice(this: B): number { return this.n * 3; },
  twice(this: B): number { return this.n * 20; },
});
function mkA(d: { n: number }): A { Object.setPrototypeOf(d, PA); return d as A; }
function mkB(d: { n: number }): B { Object.setPrototypeOf(d, PB); return d as B; }
const a = mkA({ n: 2 });
const b = mkB({ n: 5 });
console.log(a.twice(), b.thrice(), b.twice());
console.log("twice" in a, "thrice" in a, "thrice" in b, "twice" in b);
const plain = { n: 1 };
console.log("twice" in (plain as A), "thrice" in (plain as B));
const k = "thrice";
console.log(k in b, k in a);
const viewA: unknown = a;
const viewB: unknown = b;
console.log("thrice" in (viewA as object), "thrice" in (viewB as object));
for (const key in viewB as object) console.log("key", key);
const asA: A = b;
const cast = b as unknown as A;
console.log(asA.twice(), cast.twice(), a.twice());
const mixed: A[] = [a, b, mkA({ n: 7 })];
console.log(mixed.map((r) => r.twice()).join(","));
const fromView: A[] = [viewB as A];
console.log(fromView[0]!.twice());
`,
  ),
];

/* SEMANTICS.md S161: what stops by name where Node runs on. */
const STOPS: { row: Row; out: string; fence: string }[] = [
  {
    row: row(
      "PL-S1 dynamic code reading a prototype-literal method through a live view stops by name",
      `${THING}const d: Data = { a: 1 };
Object.setPrototypeOf(d, THING);
const t = d as Thing;
console.log(t.get());
const x: any = t;
console.log(x.a, "get" in x);
console.log(x.get());
console.log("unreached");
`,
    ),
    out: "1\n1 true\n",
    fence: "Dynamic code reading the prototype-literal method 'Thing.get' through a value shared from typed code is not supported yet (SEMANTICS.md S161)",
  },
  {
    row: row(
      "PL-S2 a call that finds no method, where V8's spelling of the receiver is not rendered (a key with a string holding a lone surrogate), stops by name",
      `${THING}const d: Data = { a: 1 };
Object.setPrototypeOf(d, THING);
const things: Thing[] = [{ a: 2 } as Data as Thing, d as Thing];
const s: string = "ab";
console.log(things[s.length - "\\uD800".length]!.get());
try {
  console.log(things[s.length - "\\uD800".length - 1]!.get());
} catch (e) {
  console.log(String(e));
}
console.log("unreached");
`,
    ),
    out: "1\n",
    fence: "a call of the prototype-literal method 'Thing.get' on a value whose prototype is not that literal, where V8's spelling of the receiver is not rendered (SEMANTICS.md S161) is not supported yet",
  },
  {
    row: row(
      "PL-S3 dynamic code asking for the prototype of a record shared through a live view stops by name",
      `${THING}const d: Data = { a: 1 };
const before: any = d;
console.log(Object.getPrototypeOf(before) === Object.prototype);
Object.setPrototypeOf(d, THING);
const x: any = d;
console.log("get" in x);
console.log(Object.getPrototypeOf(x) === Object.prototype);
console.log("unreached");
`,
    ),
    out: "true\ntrue\n",
    fence: "Dynamic code reading the prototype of a value shared from typed code, whose prototype is a prototype literal, is not supported yet (SEMANTICS.md S161)",
  },
  {
    row: row(
      "PL-S4 a dynamic value that has one of a prototype literal's method names, checked into a record of its shape, stops by name",
      `${THING}function show(t: Thing): void {
  console.log(t.a, t.get());
}
const d: Data = { a: 1 };
Object.setPrototypeOf(d, THING);
show(d as Thing);
const own: any = { a: 2 };
const plain: Thing[] = [own];
try {
  show(plain[0]!);
} catch (e) {
  console.log(String(e));
}
const withMethod: any = { a: 3, get(): number { return 30; } };
const typed: Thing[] = [withMethod];
show(typed[0]!);
console.log("unreached");
`,
    ),
    out: "1 1\nTypeError: t.get is not a function\n",
    fence: "Dynamic code handing typed code a value that has the method 'get' of a prototype literal, as a record of its shape (the typed copy would lose it), is not supported yet (SEMANTICS.md S161)",
  },
  {
    row: row(
      "PL-S5 a call through one interface on a record whose prototype is another literal of its layout, whose method of that name has another signature, stops by name; calls that do not mix them run",
      `interface A { readonly n: number; label(): number }
interface B { readonly n: number; label(): string }
const PA = Object.freeze({ label(this: A): number { return this.n * 2; } });
const PB = Object.freeze({ label(this: B): string { return "b" + this.n; } });
function mkA(d: { n: number }): A { Object.setPrototypeOf(d, PA); return d as A; }
function mkB(d: { n: number }): B { Object.setPrototypeOf(d, PB); return d as B; }
const a = mkA({ n: 1 });
const b = mkB({ n: 10 });
console.log(a.label(), b.label());
const crossed = b as unknown as A;
console.log(crossed.label());
console.log("unreached");
`,
    ),
    out: "2 b10\n",
    fence: "a call of 'A.label' on a record whose prototype is the literal of 'B', whose 'label' has another signature (SEMANTICS.md S161) is not supported yet",
  },
];

describe("prototype-literal methods (S161)", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  for (const { row: r, out, fence } of STOPS) {
    test(r.id, async () => {
      await checkFenced(scratch, r, "wasm-native", out, fence);
    });
  }
});
