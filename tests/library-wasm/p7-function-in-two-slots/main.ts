// One generic function in an `any` slot and in a typed one is one function:
// the round that makes it so is kept in a library that calls its host.
import * as pw from "pw";

function id<T>(x: T): T { return x; }
const f: (x: number) => number = id;
const o: { a: any } = { a: id };
export function run(): void {
  pw.note_bool(o.a === f);
  pw.note_bool(o.a(4) === f(4));
}
