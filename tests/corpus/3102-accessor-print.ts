// Printing values with accessor members: Node shows an accessor by what
// it holds, never calling it ([Getter], [Setter], [Getter/Setter]), and
// a dual member holding no accessor prints its value. Same width and
// line-break rule as data entries; nested values too.
interface Knob { scale: number; label: string }
interface Box { readonly w: number; readonly h: number; nested: Knob }
let backing = 1;
let calls = 0;
const k: Knob = { get scale() { calls++; return backing; }, set scale(v: number) { backing = v; }, label: "a" };
const g: Knob = { get scale() { calls++; return 2; }, label: "g" };
const s: Knob = { set scale(v: number) { backing = v; }, label: "s" };
const p: Knob = { scale: 1, label: "p" };
console.log(k);
console.log(g, s);
console.log(p);
const b: Box = { get w() { calls++; return 3; }, h: 4, nested: k };
console.log(b);
console.log([k, p]);
console.log({ inner: g });
const own = { get area() { calls++; return 12; }, side: 3 };
console.log(own);
const both = { get v() { return 1; }, set v(x: number) { backing = x; } };
console.log(both);
const long: Knob = { get scale() { return 1; }, label: "a fairly long label string that pushes the width over the line limit" };
console.log(long);
console.log(Object.freeze(k));
console.log("getter calls:", calls);
