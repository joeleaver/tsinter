// `export * as ns` of a module with erased exports, imported by name,
// through a namespace import of the re-exporter, and re-exported again:
// the live members read as in Node, and the erased type still names a
// type. (A read of the erased value, `ns.ek`, is Node's undefined and
// refuses by name: wasm-ambient-globals.test.ts.)
import { ns } from "./mid.ts";
import * as m from "./mid.ts";
import { ns as again } from "./outer.ts";

const s: ns.Shape = { w: 4 };
console.log(ns.ok, m.ns.ok, again.ok, ns.area(s), again.area({ w: 1 }));
