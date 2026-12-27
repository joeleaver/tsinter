/* No record type with an integer key is of a family (SEMANTICS.md S179, GH
 * #1165). Node lists such a key ("0" to "4294967294") before all others and in
 * ascending order, whenever it was made; a family's shape, or the copy of a
 * record of one, listed a key it added last. A program that needs such a family
 * is refused as it is without families. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};\n`, ...more });

/** `a` is an A that is held as a B too, and has the key that only B declares. */
const optional = (key: string): string => `interface A { w: number; k: number }
interface B { w: number; k: number; "${key}"?: string }
const mk = (): B => ({ w: 1, "${key}": "S", k: 2 });
const list: B[] = [mk()];
const as: A[] = [];
for (const x of list) as.push(x);
const a = as[0]!;
a.w = 5;
console.log(list[0] === a);
`;
const REST = `const { w, ...r } = a;\nconsole.log(r, Object.keys(r));\n`;
const ASSIGN = `const q: { z: number; w: number; k: number } = Object.assign({ z: 1 }, a);\nconsole.log(q, JSON.stringify(q));\n`;
const PRINTED = `console.log(list[0], a, Object.keys(a));\n`;
/** Two integer keys that both types require, and one that only B has. */
const THREE = `interface A { "2": number; "1": number; b: number }
interface B { "2": number; "1": number; b: number; "0"?: string }
const a: A = { b: 1, "2": 2, "1": 3 };
const list: B[] = [];
list.push(a);
`;

const refused: Partial<Row> = { refuses: /SC1090/, refusesText: /would hold a COPY/ };
const REFUSED: Row[] = [
  row("rest", optional("7") + REST, refused),
  row("assign", optional("7") + ASSIGN, refused),
  row("printed", optional("7") + PRINTED, refused),
  row("written-later", `${THREE}list[0]!["0"] = "S";\nconsole.log(a, Object.keys(a));`, refused),
  row("beside-others", `${THREE}const f: B = { b: 9, "0": "L", "2": 2, "1": 3 };
list.push(f);
const as: A[] = [a];
as.push(f as A);
console.log(a, as[1]);
const g = as[1]!;
const c = { z: 1, ...g };
const { b, ...r } = g;
console.log(c, r, Object.keys(r));`, refused),
  row("required", `interface A { w: number; "7": number }
interface B { w: number; "7": number; s?: string }
const a: A = { w: 1, "7": 2 };
const list: B[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a, a);`, refused),
  row("the-greatest", optional("4294967294") + REST, refused),
];

/** Names that only look like integers: keys like any other. */
const RIGHT: Row[] = ["01", "-1", "4294967295"].map((key) => row(`near-miss-${key}`, optional(key) + REST + ASSIGN + PRINTED));

describe.each(["wasm", "wasm-native"] as const)("record types with an integer key on %s", (backend) => {
  test.each(REFUSED)("$id is refused", (r) => check(r, backend), 180_000);
  test.each(RIGHT)("$id matches Node", (r) => check(r, backend), 180_000);
});
