// @exit: 1
// `export default Point` of an interface (the expression form, unlike
// 3001's `export default interface`): the statement survives type
// stripping, so the default import links, and evaluating it reads `Point`
// off the global object: Node's uncaught "ReferenceError: Point is not
// defined", after a.ts's first line.
import Point, { origin } from "./a.ts";
const p: Point = origin;
console.log(p.x);
