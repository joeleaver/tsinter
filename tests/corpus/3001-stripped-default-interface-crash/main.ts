// @exit: 1
// A default import of `export default interface`: the declaration is
// erased, so a.ts has no default export and linking fails with "The
// requested module './a.ts' does not provide an export named 'default'".
import Point, { origin } from "./a.ts";
const p: Point = origin;
console.log(p.x);
