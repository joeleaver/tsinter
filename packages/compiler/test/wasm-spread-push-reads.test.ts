/* GH #1456 (SEMANTICS.md S125): `b.push(...a)` reads the elements of `a` and
 * hands them on, so it is no write that a copy of one could miss. Afterwards
 * both lists hold the same objects: a write through either one counts for a
 * copy made from the other, and the program is refused. */
import { defineRows } from "./u3u4-rows.js";

const LISTS = `type Base = { n: number };
type Item = { n: number; name: string };
const read = (p: Base): number => p.n;
let kept: Base = { n: 0 };
const keep = (p: Base): void => { kept = p; };
let all: Base[] = [];
const keepAll = (l: Base[]): void => { all = l; };
const a: Item[] = [{ n: 1, name: "x" }, { n: 2, name: "y" }];
const b: Item[] = [];
`;
const WRITTEN = /SC1090 a '.*' value where '.*' is expected.* the slot would hold a COPY where JavaScript shares the object, and the program writes to /;

defineRows("a spread push only reads its source (GH #1456)", [
  { id: "read", entry: "main.ts", src: `${LISTS}b.push(...a);\nconsole.log(read(a[1]!), b.length);` },
  { id: "concat", entry: "main.ts", src: `${LISTS}const c = b.concat(a);\nconsole.log(read(a[1]!), c.length);` },
  { id: "written-through-target", entry: "main.ts", src: `${LISTS}b.push(...a);\nkeep(a[0]!);\nb[0]!.n = 9;\nconsole.log(kept.n);`, refused: WRITTEN },
  { id: "written-through-concat", entry: "main.ts", src: `${LISTS}const c = b.concat(a);\nkeep(a[0]!);\nc[0]!.n = 9;\nconsole.log(kept.n);`, refused: WRITTEN },
  // The list itself was copied, and grows by the push.
  { id: "kept-list-grows", entry: "main.ts", src: `${LISTS}keepAll(b);\nb.push(...a);\nconsole.log(all.length);`, refused: WRITTEN },
  { id: "converted", entry: "main.ts", src: `${LISTS}all.push(...(a as Base[]));\nconsole.log(all[0]!.n);`, refused: WRITTEN },
]);
