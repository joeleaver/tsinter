// An import cycle reads a module's stored default before its `export
// default <name>` statement ran, where the name is a `declare const` type
// stripping leaves unbound (the default captures the global object's value
// at the statement). Node's early read throws a catchable ReferenceError,
// and the program carries on: directly (a.ts <-> b.ts) and through
// re-export hops in mid.ts (c.ts -> d.ts -> mid.ts -> c.ts). Once the
// exporting module finished, the same imports read the captured value.
// (Node's message names the importer's local, tsinter's 'default': issue
// #358, so only the message's shape is printed.)
import "./a.ts";
import "./c.ts";
import { showY } from "./b.ts";
import { showZ } from "./d.ts";

console.log("main", showY(), showZ());
