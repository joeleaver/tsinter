// @transform-types
// What type stripping leaves standing runs as in Node: a type-only import
// beside a value import (and the value re-exported), an interface reached
// through a namespace import in an `implements` clause, a `declare const`
// global merged with a namespace of types (the namespace emits nothing, so
// `pw` reads the global object), and an ambient const whose literal
// initializer is erased with it (the global object's value wins).
import { type Shape, area } from "./a.ts";
import * as shapes from "./a.ts";

declare const pw: { n: number };
namespace pw {
  export type Count = number;
}
declare const k = 5;

class Box implements shapes.Shape {
  w = 2;
  h = 5;
}
const b = new Box();
const s: Shape = { w: 3, h: 4 };
console.log(b.w * b.h, area(s), shapes.area({ w: 1, h: 1 }));

(globalThis as unknown as Record<string, unknown>).pw = { n: 4 };
const c: pw.Count = pw.n;
console.log("pw", c);

console.log(typeof k);
(globalThis as unknown as Record<string, unknown>).k = 7;
console.log("k", k);
export { area };
