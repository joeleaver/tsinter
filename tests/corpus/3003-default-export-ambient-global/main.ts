// Default imports of `export default <name>` where type stripping erases
// the name's declaration: the module record still has `default` (so each
// import links), and its value is the global object's at the export
// statement — a function, a snapshot of a const later overwritten, an
// expression over a global, a type alias's name the global object happens
// to define, and the same default re-exported.
import f from "./af.ts";
import k from "./ak.ts";
import { default as kk } from "./mid.ts";
import doubled from "./aexpr.ts";
import Size from "./atype.ts";

const s: Size = { w: 3 };
console.log(f(), k, kk, doubled, s.w);
console.log("global k", (globalThis as unknown as Record<string, unknown>).k);
