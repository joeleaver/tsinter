// @exit: 1
// a.ts exports its ambient `ek` by a local `export { ek }`. Type stripping
// erases `declare const ek`, so V8 refuses to parse a.ts ("SyntaxError:
// Export 'ek' is not defined in module", pointing at a.ts) before any
// module runs: nothing prints, and the import is never linked.
import { ok, ek } from "./a.ts";
console.log("main", ok, ek);
