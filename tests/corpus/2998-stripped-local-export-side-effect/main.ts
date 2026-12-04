// @exit: 1
// A side-effect import of a module whose local `export { ek }` names an
// erased binding: V8 still parses a.ts when the graph loads, so the
// program fails with "SyntaxError: Export 'ek' is not defined in module"
// before main.ts's first line runs.
import "./a.ts";
console.log("main runs");
