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
      "PL-S2 a call that finds no method, where V8's spelling of the receiver is not rendered, stops by name",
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
console.log("unreached");
`,
    ),
    out: "1\n",
    fence: "a call of the prototype-literal method 'Thing.get' on a value whose prototype is not that literal, where V8's spelling of the receiver is not rendered (SEMANTICS.md S161) is not supported yet",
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
