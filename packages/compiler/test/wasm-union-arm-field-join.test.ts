/* `u.f` on a record union whose arms type `f` differently, one of them as
 * a smaller union (a member typed `null` alone is stored as the
 * null/undefined union): exprs/field-read.ts unionArmReads. The programs
 * Node and tsinter agree on are corpus 3226 and 3227; here are values that
 * lie about their type, a slot holding undefined, and the shapes that stay
 * refused, on both WasmGC lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const READ = `type R = { readonly rows: number[]; readonly on: boolean } | { readonly rows: null; readonly on: boolean };
const read = (s: string): R => JSON.parse(s) as R;`;

const ROWS: Row[] = [
  {
    // Node prints the 5; the checked cast has no arm for it (S122).
    id: "parsed-fits-neither-arm",
    src: `${READ}\nconsole.log("start");\nconst r = read('{"rows":5,"on":true}');\nconsole.log(r.rows === null);`,
    fence: { text: /expected object \| object at \$.*SC1100/, stdout: "start\n" },
  },
  {
    // The member is absent, so the value is not null and the narrowing
    // takes the array arm, which it does not hold (S122, GH #126).
    id: "absent-member-narrowed",
    src: `${READ}\nconst r = read('{"on":true}');\nconsole.log(r.rows, r.rows === null);
try { if (r.rows !== null) console.log(r.rows.length); } catch { console.log("caught"); }`,
    fence: { text: /a value narrowed to one member of a union holds another member.*SC1100/, stdout: "undefined false\n" },
  },
  {
    // An array slot holding undefined (S119) is neither null nor an array.
    id: "undefined-in-the-array-slot",
    src: `type R = { rows: number[]; on: boolean } | { rows: null; on: boolean };
const bad = undefined as unknown as number[];
const f = (b: boolean): R => b ? { rows: bad, on: true } : { rows: null, on: false };
for (const b of [true, false]) {
  const r = f(b);
  console.log(r.rows === null, r.rows === undefined, r.rows == null, r.rows);
  try { if (r.rows !== null) console.log(r.rows.length); } catch (e) { console.log((e as Error).message); }
}`,
  },
  {
    id: "two-class-arms",
    src: `class C { rows: number[] = [1]; m = 1; }
class D { rows: null = null; z = "s"; }
const f = (b: boolean): C | D => b ? new C() : new D();
for (const b of [true, false]) { const u = f(b); console.log(u.rows); if (u.rows === null) console.log(u.z); else console.log(u.m, u.rows.length); }`,
  },
  {
    id: "class-arm-beside-record-refuses",
    src: `class C { rows: number[] = [1]; }
const f = (b: boolean): C | { rows: null } => b ? new C() : { rows: null };
console.log(f(true).rows === null);`,
    refuses: /^SC1090$/,
  },
  {
    id: "accessor-arm-refuses",
    src: `type R = { get rows(): number[]; on: boolean } | { rows: null; on: boolean };
const f = (b: boolean): R => b ? { get rows() { return [1]; }, on: true } : { rows: null, on: false };
console.log(f(true).rows === null);`,
    refuses: /^SC1090$/,
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a member a union's arms type differently (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
