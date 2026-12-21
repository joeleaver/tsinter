// `"k" in u` over a union of a class and a record: the class answers from
// its declaration (fields, accessors, methods, subclasses), and the
// branches narrow.
class P { x = 1; get y(): number { return 2; } m(): void {} declare z: number; }
class Q extends P { w = 3; }
interface R { a: number }
interface X { x: string }
const ps: (P | R)[] = [new P(), new Q(), { a: 1 }]; const px: (P | X)[] = [new P(), { x: "s" }];
console.log(ps.map((v) => "x" in v), ps.map((v) => "y" in v), ps.map((v) => "m" in v), ps.map((v) => "a" in v), ps.map((v) => "q" in v), px.map((v) => "x" in v));
for (const v of ps) console.log("a" in v ? "R" + v.a : "P" + v.x);
// What `instanceof` leaves behind, asked by name.
const left = (v: P | R): string => v instanceof Q ? "Q" + v.w : !(v instanceof P) && "a" in v ? "R" + v.a : "y" in v ? "P" + v.y : "?";
console.log(ps.map(left).join());
let reads = 0;
const at = (i: number): P | R => { reads++; return ps[i]!; };
console.log("a" in at(2), "a" in at(0), "m" in at(1), "q" in at(0), reads);
