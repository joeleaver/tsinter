/* GH #300: a class instance seen through `unknown`/`any` (a class-instance
 * view, class-views.ts) answers for its RUN-TIME class, never its layout.
 * Wasm struct types canonicalize by structure, so D1 and D2 below (one
 * number field each) are one struct type, and so are S1 and S2 under B.
 * Both directions of the view read the same test:
 *
 *   instanceof   `u instanceof D1` is Node's answer (the corpus programs
 *                2967/2968 pin the full matrix; the rows here keep one of
 *                each shape beside the stops);
 *   unview       a dynamic value leaving into a class slot unwraps only an
 *                instance of that class (subclasses included); an instance
 *                of another class of the same layout stops by name
 *                (SEMANTICS.md S115) instead of being read as the slot's
 *                class.
 *
 * Every row equals Node (spawned at test time), or stops at the named
 * fence after printing Node's prefix, on both lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** The S115 stop of a dynamic value leaving into a `cls` slot. */
const unviewStop = (cls: string): RegExp =>
  new RegExp(`^tsinter: unsupported: Cannot store object into a '${cls}' slot \\(it holds only '${cls}' instances\\) \\(SEMANTICS\\.md S115\\)`);

const STANDALONE = `class D1 { a = 11; }
class D2 { b = 22; }`;

const HIERARCHY = `class B { }
class S1 extends B { x = 1; }
class S2 extends B { y = 2; }`;

const ROWS: Row[] = [
  {
    id: "instanceof-standalone-unknown",
    src: `${STANDALONE}\nconst mk = (): unknown => new D2();\nconst u = mk();\nconsole.log(u instanceof D1, u instanceof D2);`,
  },
  {
    id: "instanceof-standalone-any",
    src: `${STANDALONE}\nconst mk = (): any => new D2();\nconst u = mk();\nconsole.log(u instanceof D1, u instanceof D2);`,
  },
  {
    id: "instanceof-record-of-the-layout",
    src: `${STANDALONE}\nconst id = (x: unknown): unknown => x;\nconst r: { a: number } = { a: 5 };\nconsole.log(id(r) instanceof D1);`,
  },
  {
    id: "instanceof-subclasses-unknown",
    src: `${HIERARCHY}\nconst mk = (): unknown => new S2();\nconst u = mk();\nconsole.log(u instanceof S1, u instanceof S2, u instanceof B);`,
  },
  {
    id: "unview-standalone-own-class",
    src: `${STANDALONE}\nconst bag: any[] = [new D1(), new D2()];\nconst d: D1 = bag[0];\nconsole.log(d.a);`,
  },
  {
    id: "unview-standalone-other-class",
    src: `${STANDALONE}\nconst bag: any[] = [new D1(), new D2()];\nconst d: D1 = bag[1];\nconsole.log('read');\nconsole.log(d.a);`,
    fence: { text: unviewStop("D1"), stdout: "" },
  },
  {
    id: "unview-subclass-into-sibling",
    src: `${HIERARCHY}\nconst bag: any[] = [new S1(), new S2()];\nconst s: S1 = bag[1];\nconsole.log('read');\nconsole.log(s.x);`,
    fence: { text: unviewStop("S1"), stdout: "" },
  },
  {
    id: "unview-subclass-into-base",
    src: `${HIERARCHY}\nconst bag: any[] = [new S2()];\nconst b: B = bag[0];\nconsole.log(b instanceof S2, b instanceof S1);`,
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`GH #300 class-view identity (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
