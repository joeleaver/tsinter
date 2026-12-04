// A default of `export default <name>` (a `declare const`, a `declare
// function`, a `let`) is its own binding in Node, captured when the
// export statement runs. Every import of it reads that binding, whatever
// name it travels under and through however many re-exports: never the
// global object's property spelled like the import (each set below to a
// decoy), and never the `let`'s later value.
import { x, g, lv, d } from "./mid.ts";
import { y, h, lw, e, x as x2, g as g2 } from "./outer.ts";

const G = globalThis as unknown as Record<string, unknown>;
for (const name of ["x", "g", "lv", "d", "y", "h", "lw", "e", "x2", "g2"]) {
  G[name] = name === "g" || name === "h" || name === "g2" ? (): string => `decoy ${name}` : `decoy ${name}`;
}
console.log("one hop", x, g(), lv, d);
console.log("two hops", y, h(), lw, e, x2, g2());
console.log("global k", G.k);
