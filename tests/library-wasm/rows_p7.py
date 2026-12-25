# P7 rows: a library whose first lowering is not the last one tried
# (GH #1045). Whether another lowering is used is asked of the validator,
# which has to know the profile's host imports, and of the stops the refused
# lowering put in place of keyed writes (frontend/lowering/pass-valid.ts).
from rowlib import dts, profile, row

RUN = {"params": []}
SHARED = '''const own: number[] = [0, 0, 0, 1];
const turn = (r?: [number, number, number, number]): number => {
  const rotation = r ?? own;
  rotation[0] = rotation[0]! + 10;
  return rotation[0]!;
};
'''
FILL = '''interface Parts { a: number[]; b?: number[]; c?: number[] }
const fill = (p: Parts): Parts => {
  for (const [key, each] of [["b", 3], ["c", 2]] as const) p[key] = [each];
  return p;
};
'''

row("p7-shared-tuple-import", {"pw.d.ts": dts(["log","note_f64","report"]), "main.ts": '''// SEMANTICS.md S164: `r ?? own` is refused with a copy of the tuple and
// built with the tuple shared, also where the library calls its host.
import * as pw from "pw";

''' + SHARED + '''export function run(): void {
  const q: [number, number, number, number] = [1, 2, 3, 4];
  pw.note_f64(turn(q));
  pw.note_f64(turn());
  pw.log(q.join() + " " + own.join());
}
'''}, "call run\ncall run\n", profile(["log","note_f64","report"], {"run": RUN}))

row("p7-shared-tuple-noprofile", {"pw.d.ts": dts(["note_f64"]), "main.ts": '''// Without a profile the imports are the ones the library calls.
import * as pw from "pw";

''' + SHARED + '''export function run(): void {
  pw.note_f64(turn([1, 2, 3, 4]) + turn());
}
'''}, "call run\n")

row("p7-refuse-shared-tuple-undeclared", {"pw.d.ts": dts(["log","note_f64","report"]), "main.ts": '''// The same with a host function the profile does not declare.
import * as pw from "pw";

''' + SHARED + '''export function run(): void {
  pw.note_f64(turn([1, 2, 3, 4]) + turn());
}
'''}, "call run\n", profile(["log","report"], {"run": RUN}),
 refuse="SC4024 the profile's imports.pw does not declare 'note_f64'")

row("p7-shared-tuple-key-stop", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// `p[key] = [each]` stops for a key its type does not name, with the tuple
// copied and with it shared: `read` copies such a record in both. The tuple
// is shared then, and the keys the type names are written (SEMANTICS.md S125).
import * as pw from "pw";

''' + FILL + SHARED + '''const read = (text: string): Parts => JSON.parse(text) as Parts;
export function run(): void {
  pw.note_f64(turn([1, 2, 3, 4]) + turn());
  pw.note_f64(read('{"a":[1]}').a.length);
}
export function write(): void {
  const p = fill({ a: [1] });
  pw.note_f64(p.b![0]!);
  pw.note_f64(p.c![0]!);
}
'''}, "call run\ncall write\n", profile(["note_f64","report"], {"run": RUN, "write": RUN}))

NEW = '''const own: number[] = [0, 0, 0, 1];
const turn = (r: [number, number, number, number] | undefined, text: string): number => {
  const x = { rotation: r ?? own, parts: JSON.parse(text) as %s };
  return x.rotation.length + x.parts.%s.length;
};
'''
row("p7-refuse-new-key-stop", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// Only the lowering that shares the tuple gets as far as the copy of a
// `Parts` beside it, which gives `p[key] = [each]` its stop for other keys:
// the program stays refused.
import * as pw from "pw";

''' + FILL + NEW % ("Parts", "a") + '''export function run(): void {
  pw.note_f64(turn(undefined, '{"a":[1]}'));
}
export function write(): void {
  pw.note_f64(fill({ a: [1] }).a.length);
}
'''}, "call run\n", profile(["note_f64","report"], {"run": RUN, "write": RUN}),
 refuse="SC1090 '??' where the default changes the result type")

row("p7-refuse-new-key-stop-instance", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// One write in a generic function: a stop for `A` in both lowerings, for
// `B` only in the one that shares the tuple. A new stop at an old place.
import * as pw from "pw";

interface A { a: number[]; b?: number[]; c?: number[] }
interface B { d: number[]; b?: number[]; c?: number[] }
const fill = <T extends { b?: number[]; c?: number[] }>(p: T): T => {
  for (const [key, each] of [["b", 3], ["c", 2]] as const) p[key] = [each];
  return p;
};
const readA = (text: string): number => (JSON.parse(text) as A).a.length;
''' + NEW % ("B", "d") + '''export function run(): void {
  pw.note_f64(turn(undefined, '{"d":[1]}') + readA('{"a":[1]}'));
}
export function write(): void {
  pw.note_f64(fill<A>({ a: [1] }).a.length + fill<B>({ d: [1] }).d.length);
}
'''}, "call run\n", profile(["note_f64","report"], {"run": RUN, "write": RUN}),
 refuse="SC1090 '??' where the default changes the result type")

PUT = '''const as = <K extends string>(v: string): K => v as K;
const put = <T extends { b?: number[]; c?: number[] }>(p: T, k: string): T => { p[as<"b">(k)] = [7]; return p; };
'''
row("p7-refuse-new-key-stop-generic-class", {"pw.d.ts": dts(["log","note_f64","report"]), "main.ts": '''// `A` and `B` differ only in the type argument of a generic class. `A` is
// copied in both lowerings, `B` only in the one that shares the tuple: the
// stop for `B` is new.
import * as pw from "pw";

interface A { d: Box<number>; b?: number[]; c?: number[] }
interface B { d: Box<string>; b?: number[]; c?: number[] }
class Box<T> { constructor(public v: T) {} }
''' + PUT + '''const cutA = (w: A): { d: Box<number> } => w;
const own: number[] = [0, 1];
const turn = (r: [number, number] | undefined, w: B): number => {
  const x: { r: number[]; p: { d: Box<string> } } = { r: r ?? own, p: w };
  return x.r.length + x.p.d.v.length;
};
export function run(): void {
  pw.note_f64(turn(undefined, { d: new Box<string>("x") }));
  pw.note_f64(cutA({ d: new Box<number>(1) }).d.v);
  pw.log(String(put<A>({ d: new Box<number>(1) }, "b").b));
  pw.log(String(put<B>({ d: new Box<string>("x") }, "c").c));
}
'''}, "call run\n", profile(["log","note_f64","report"], {"run": RUN}),
 refuse="SC1090 '??' where the default changes the result type")

row("p7-refuse-new-key-stop-recursive", {"pw.d.ts": dts(["log","note_f64","report"]), "main.ts": '''// `A` and `B` are recursive types of one structure. `A` is copied in both
// lowerings, `B` only in the one that shares the tuple: the stop for `B` is new.
import * as pw from "pw";

interface A { d: number; next?: A; b?: number[]; c?: number[] }
interface B { d: number; next?: B; b?: number[]; c?: number[] }
''' + PUT + '''const cutA = (w: A): { d: number } => w;
const own: number[] = [0, 1];
const turn = (r: [number, number] | undefined, w: B): number => {
  const x: { r: number[]; p: { d: number } } = { r: r ?? own, p: w };
  return x.r.length;
};
export function run(): void {
  pw.note_f64(turn(undefined, { d: 2 }));
  pw.note_f64(cutA({ d: 1 }).d);
  pw.log(String(put<A>({ d: 1 }, "b").b));
  pw.log(String(put<B>({ d: 2 }, "c").c));
}
'''}, "call run\n", profile(["log","note_f64","report"], {"run": RUN}),
 refuse="SC1090 '??' where the default changes the result type")

row("p7-refuse-generic-key-stop", {"pw.d.ts": dts(["log","note_f64","report"]), "main.ts": '''// The write in `put` stops in both lowerings. In a generic function that is
// not enough: which instance's stop it is cannot be told, so it counts as new.
import * as pw from "pw";

interface A { a: number[]; b?: number[]; c?: number[] }
''' + PUT + '''const cut = (w: A): { a: number[] } => w;
''' + SHARED + '''export function run(): void {
  pw.note_f64(turn([1, 2, 3, 4]) + turn());
  pw.note_f64(cut({ a: [1] }).a.length);
  pw.log(String(put<A>({ a: [1] }, "b").b));
}
'''}, "call run\n", profile(["log","note_f64","report"], {"run": RUN}),
 refuse="SC1090 '??' where the default changes the result type")

row("p7-function-in-two-slots", {"pw.d.ts": dts(["note_bool","report"]), "main.ts": '''// One generic function in an `any` slot and in a typed one is one function:
// the round that makes it so is kept in a library that calls its host.
import * as pw from "pw";

function id<T>(x: T): T { return x; }
const f: (x: number) => number = id;
const o: { a: any } = { a: id };
export function run(): void {
  pw.note_bool(o.a === f);
  pw.note_bool(o.a(4) === f(4));
}
'''}, "call run\n", profile(["note_bool","report"], {"run": RUN}))

row("p7-spread-of-parsed", {"pw.d.ts": dts(["log","report"]), "main.ts": '''// GH #148's program as a library that calls its host: the round that keeps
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
'''}, "call run\n", profile(["log","report"], {"run": RUN}))
