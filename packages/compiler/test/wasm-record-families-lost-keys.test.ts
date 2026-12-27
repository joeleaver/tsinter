/* A dynamic object made of a family's record, by Object.assign or on another
 * way, becomes a record of a type where it is converted: declared, passed,
 * returned or stored as one (SEMANTICS.md S179, GH #1163). No key is lost
 * there: the type gets a slot for it, or the program ends by name. `a` is an A
 * that is held as a B as well, and has the field `s` that only B declares. */
import { describe, expect, test } from "vitest";
import type { IrModule } from "../src/ir/nodes.js";
import { stampLostKeys } from "../src/frontend/lowering/record-families.js";
import type { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { check, type Row } from "./two-lane-rows.js";

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};\n`, ...more });
const family = (s: string, value: string): string => `interface A { w: number; k: number }
interface B { w: number; k: number; s?: ${s} }
interface Q { z: number; w: number; k: number; x?: number }
const a: A = { w: 1, k: 2 };
const list: B[] = [];
list.push(a);
list[0]!.s = ${value};
`;
const PAIR = family("string", `"S"`);
const UNDEFINED = family("string", "undefined");

const RIGHT: Row[] = [
  row("declared", `${PAIR}const q: Q = Object.assign({ z: 1 }, a);\nconsole.log(q, Object.keys(q));`),
  row("returned", `${PAIR}const mk = (x: A): Q => Object.assign({ z: 1 }, x);\nconsole.log(mk(a));`),
  row("argument-array-field", `${PAIR}const show = (q: Q): void => console.log(q);
show(Object.assign({ z: 1 }, a));
const qs: Q[] = [Object.assign({ z: 1 }, a)];
const h: { q: Q } = { q: Object.assign({ z: 1 }, a) };
console.log(qs, h);`),
  row("narrower", `${PAIR}const q: { z: number; k: number; w: number } = Object.assign({ z: 1 }, a);\nconsole.log(q);`),
  row("optional-in-the-target", `${PAIR}const q: { z: number; w?: number; k: number } = Object.assign({ z: 1 }, a);\nconsole.log(q);`),
  row("undefined-by-another-type", `${family("number", "3")}const q: Q = Object.assign({ z: 1 }, a);\nconsole.log(Object.keys(q).length);`),
  row("of-a-nullable", `${PAIR}const get = (n: number): A | undefined => (n > 0 ? a : undefined);
const c = Object.assign({ z: 1 }, get(1));
console.log(c, Object.keys(c), c.z);
const { z, ...r } = c;
console.log(r);`),
  row("of-an-array", `${PAIR}const as: A[] = [a];\nconst mk = (): Q => Object.assign({ z: 1, w: 0, k: 0 }, ...as);\nconsole.log(mk());`),
  row("into-maps-and-calls", `${PAIR}const m = new Map<string, Q>();
m.set("a", Object.assign({ z: 1 }, a));
const qs: Q[] = [];
qs.push(Object.assign({ z: 2 }, a));
const f = async (): Promise<Q> => Object.assign({ z: 3 }, a);
console.log(m, qs, await f());`),
  // The key is there, and holds undefined.
  row("holds-undefined", `${UNDEFINED}const q: Q = Object.assign({ z: 1 }, a);\nconst d: { z: number; w: number; k: number; s?: string } = Object.assign({ z: 1 }, a);
console.log(q, Object.keys(q), d, "s" in d);`),
  row("key-order", `${PAIR}const q: { k?: number; w?: number; z: number } = Object.assign({ z: 1 }, a);\nconsole.log(q, Object.keys(q), JSON.stringify(q));`),
];

/** No slot was asked for: the text does not say where it comes from. */
const FENCED: Row[] = [
  row("json-into-another-type", `${PAIR}const f = (): { w: number; k: number; x?: number } => JSON.parse(JSON.stringify(a));
console.log("before");
try { console.log(f()); } catch { console.log("caught"); }`, { fence: { text: /a value that has the key 's', as a record whose type does not declare it .*S179/, stdout: "before\n" } }),
];

describe.each(["wasm", "wasm-native"] as const)("dynamic copies of records of a family on %s", (backend) => {
  test.each(RIGHT)("$id matches Node", (r) => check(r, backend), 180_000);
  test.each(FENCED)("$id stops by name", (r) => check(r, backend), 180_000);
});

test("each record shape is told the family keys it has no slot for", () => {
  const f = (name: string, more: object = {}) => ({ name, type: { kind: "f64" }, ...more });
  const s = f("s", { optional: true });
  const stamped = (families: object | null): unknown[] => {
    const records = [
      { id: "F", fields: [f("k"), s] },
      { id: "none", fields: [f("k")] },
      { id: "added", fields: [f("k"), { ...s, added: true }] },
      { id: "index", fields: [f("k")], indexValue: { kind: "f64" } },
      { id: "tuple", fields: [f("0")], tuple: true },
    ];
    stampLostKeys({ shapes: { families, get: () => records[0] } } as unknown as Lowerer, { records } as unknown as IrModule);
    return records.map((r) => [r.id, (r as { lostKeys?: string[] }).lostKeys, (r as { literalKeys?: true }).literalKeys]);
  };
  expect(stamped({ shapes: ["F"] })).toEqual([["F", undefined, true], ["none", ["s"], undefined], ["added", ["s"], true], ["index", undefined, undefined], ["tuple", undefined, undefined]]);
  expect(stamped(null).every((r) => (r as unknown[])[1] === undefined && (r as unknown[])[2] === undefined)).toBe(true);
});
