// GH #148's program as a library that calls its host: the round that keeps
// the spread one object is used there too.
import * as pw from "pw";

type Wide = { a: number; b: number };
type Narrow = { a: number };
const w = JSON.parse('{"b":2,"a":1}') as Wide;
const n: Narrow = { ...w };
const k = { ...w };
const j: Narrow = k;
export function run(): void {
  pw.log(JSON.stringify(n) + JSON.stringify(j) + JSON.stringify(k) + (j === k));
}
