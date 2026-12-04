// @exit: 1
// A default import of `export default missing`, a `declare const` nothing
// put on the global object: the import links (the record has `default`),
// a.ts runs up to its export statement, and the read there is Node's
// uncaught "ReferenceError: missing is not defined".
import missing from "./a.ts";
console.log("main", missing);
