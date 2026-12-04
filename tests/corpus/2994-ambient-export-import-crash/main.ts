// @exit: 1
// A named import of an ambient-only export (`export declare const ek` in
// a.ts) is Node's link-time SyntaxError ("The requested module './a.ts'
// does not provide an export named 'ek'"): the program never runs, so
// nothing prints, not even a.ts's own line. (The import is renamed: the
// requested name is the export's.)
import { ok, ek as renamed, readHere } from "./a.ts";
(globalThis as unknown as Record<string, unknown>).ek = 4;
console.log(ok, renamed, readHere());
