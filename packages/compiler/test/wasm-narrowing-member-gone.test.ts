/* Joe's decision of 2026-12-17 (docs/design/narrowing-after-calls.md §8,
 * decision 1; SEMANTICS.md S122), with CompileOptions.narrowingOverlay on.
 * A value is narrowed to one arm or subclass, replaced, and then:
 *
 *   gone   a member only the narrowed type has is read: Node gives
 *          `undefined`, the build stops by name at that read, having
 *          printed exactly what Node prints before it;
 *   other  the replaced value is passed on, compared, re-tested, or read
 *          for a member it has: Node's answer;
 *   null, undefined   the new value is that: Node's own TypeError, which
 *          the program can catch;
 *   kept   the value is replaced by one of the narrowed type: Node's
 *          answer.
 *
 * Each over a record union, a subclass (but null and undefined) and a field
 * read through `this`, on both WasmGC lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const stop = (ref: string, assumed: string, line: number): RegExp =>
  new RegExp(
    `^tsinter: unsupported: '${ref}' was narrowed to '${assumed}', and a write the checker did not track \\(such as one inside a called function\\) replaced it with a value this use cannot read as '${assumed}' \\(SEMANTICS\\.md S122\\) \\[SC1100 at .*main\\.ts:${line}\\]$`,
  );

interface Shape {
  /** the narrowed reference, its narrowed type and the test that narrows it */
  ref: string;
  assumed: string;
  narrow: string;
  /** what the calls of `other`, `same` and `none` start with */
  on: string;
  /** the declared type: `| null` or `| undefined` is added for the rows that write it */
  type: string;
  /** six lines, for a declared type `T`: the types, `show` (passes the value on), the variable or field, and what
   * replaces it: another arm or subclass (`other`), the narrowed one (`same`), null or undefined (`none`) */
  decl: string;
  /** the function's head and the ends of the program */
  head: string;
  tail: string;
}

const ARMS = "type R1 = { k: 'a'; n: number; a: number }; type R2 = { k: 'b'; n: number; b: number };";

const SHAPES: Record<string, Shape> = {
  record: {
    ref: "x",
    assumed: "R1",
    narrow: "x.k === 'a'",
    on: "",
    type: "R1 | R2",
    decl: `${ARMS}
const show = (v: R1 | R2): string => v.k + v.n;
let x: T = { k: 'a', n: 1, a: 11 };
const other = (): void => { x = { k: 'b', n: 2, b: 22 }; };
const same = (): void => { x = { k: 'a', n: 3, a: 33 }; };
const none = (): void => { NONE };`,
    head: "function go(): void {",
    tail: "}\ngo();",
  },
  subclass: {
    ref: "x",
    assumed: "D",
    narrow: "x instanceof D",
    on: "",
    type: "B",
    decl: `class B { n = 1; } class D extends B { a = 11; } class E extends B { b = 22; }
const show = (v: B): string => "B" + v.n;
let x: T = new D();
const other = (): void => { x = new E(); x.n = 2; };
const same = (): void => { x = new D(); x.n = 3; };
const none = (): void => { NONE };`,
    head: "function go(): void {",
    tail: "}\ngo();",
  },
  field: {
    ref: "this.f",
    assumed: "R1",
    narrow: "this.f.k === 'a'",
    on: "this.",
    type: "R1 | R2",
    decl: `${ARMS}
const show = (v: R1 | R2): string => v.k + v.n;
class W { f: T = { k: 'a', n: 1, a: 11 };
other(): void { this.f = { k: 'b', n: 2, b: 22 }; }
same(): void { this.f = { k: 'a', n: 3, a: 33 }; }
none(): void { NONE }`,
    head: "go(): void {",
    tail: "} }\nnew W().go();",
  },
};

/** The program whose narrowed block is `body`, which starts on line 9. */
function program({ ref, narrow, type, decl, head, tail }: Shape, body: string, empty?: "null" | "undefined"): string {
  const types = `type T = ${type}${empty === undefined ? "" : ` | ${empty}`}; ${decl.replace("NONE", empty === undefined ? "" : `${ref} = ${empty};`)}`;
  return `${types}\n${head}\nif (${empty === undefined ? "" : `${ref} !== ${empty} && `}${narrow}) {\n${body}\n} else console.log("no");\n${tail}`;
}

function rowsOf(name: string, shape: Shape): Row[] {
  const { ref, assumed, narrow, on } = shape;
  return [
    // Line 12 reads the member that is gone.
    {
      id: `gone-${name}`,
      src: program(shape, `console.log("before", ${ref}.a);\n${on}other();\nconsole.log("between");\nconsole.log(${ref}.a);\nconsole.log("after");`),
      fence: { text: stop(ref, assumed, 12), stdout: "before 11\nbetween\n", node: "before 11\nbetween\nundefined\nafter\n" },
    },
    {
      id: `other-${name}`,
      src: program(shape, `const old = ${ref};\n${on}other();\nconsole.log(show(${ref}), ${ref} === old, ${ref}.n);\nconst y = ${ref};\nconsole.log(show(y), ${narrow});`),
    },
    // Not for the subclass: `B | null` narrowed to `D` does not build, replaced or not (GH #305).
    ...(name === "subclass" ? [] : (["null", "undefined"] as const)).map((empty) => ({
      id: `${empty}-${name}`,
      src: program(shape, `${on}none();\ntry { console.log(${ref}.a); } catch (e) { console.log(String(e)); }\nconsole.log("after");`, empty),
    })),
    { id: `kept-${name}`, src: program(shape, `${on}same();\nconsole.log(${ref}.a, ${ref}.n);`) },
  ];
}

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`narrowed, replaced, and the member is gone (${backend})`, () => {
    for (const [shape, s] of Object.entries(SHAPES)) {
      for (const row of rowsOf(shape, s)) test(row.id, () => check({ ...row, narrowingOverlay: true }, backend), 120_000);
    }
  });
}
