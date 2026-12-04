// @exit: 1
// @transform-types
// A named import of `ek`, which a.ts declares only ambiently plus a
// type-only namespace: Node's link-time SyntaxError ("The requested module
// './a.ts' does not provide an export named 'ek'"). The program never runs,
// so nothing prints.
import { ok, ek } from "./a.ts";
console.log("top", ok);
console.log(ek);
