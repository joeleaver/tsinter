/* GH #655: an instance of a class with `[Symbol.iterator]()` held in a
 * dynamic value. What iterates as in Node is in tests/corpus/3264 and 3265
 * (both lanes) and CID-01 here (JavaScript, with spread into a rest
 * parameter); the other rows pin the run-time stops: a form of the
 * iterator a dynamic walk cannot drive, and an answer it cannot pass on.
 * Each ends the program by name, never "not iterable". */
import { describe, test } from "vitest";
import { checkFenced, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("wasm-class-iterator-dynamic");

const JS: Row = {
  id: "CID-01 untyped JavaScript: every walk, the inherited and the missing iterator",
  files: {
    "main.js": `class It { constructor() { this.i = 0; } next() { return { value: this.i++, done: this.i > 2 }; } }
class A { [Symbol.iterator]() { return new It(); } }
class B { constructor() { this.n = 3; } *[Symbol.iterator]() { try { for (let i = 0; i < this.n; i++) yield i; } finally { console.log("closed"); } } }
class C extends B {}
class N {}
function count(...r) { return r.length; }
function walk(l, c) {
  try { const o = []; for (const v of c) o.push(String(v)); console.log(l, o.join()); } catch (e) { console.log(l, e.message); }
  try { for (const v of c) break; } catch (e) { console.log(l, e.message); }
  try { const [a, ...r] = c; console.log(l, String(a), r.length); } catch (e) { console.log(l, e.message); }
  try { console.log(l, [...c, 0].length); } catch (e) { console.log(l, e.message); }
  try { console.log(l, count(...c)); } catch (e) { console.log(l, e.message); }
  try { let a, b; [a, b = 4] = c; console.log(l, String(a), String(b)); } catch (e) { console.log(l, e.message); }
}
walk("A", new A());
walk("B", new B());
walk("C", new C());
walk("N", new N());
function* y(x) { yield* x; }
for (const v of y(new A())) { console.log("y", v); break; }
`,
  },
};

const walkOf = (decl: string): string => `${decl}
const c: any = new K();
console.log("held");
for (const v of c) { console.log(String(v)); break; }
`;
const delegate = (decl: string, then: string): string => `${decl}
function* g(x: any): Generator<any, void, any> { yield* x; }
const it = g(new K());
console.log(String(it.next().value));
${then}
`;
const iterator = (members: string): string => `class K { [Symbol.iterator]() { return { next(): { value: number; done: boolean } { return { value: 1, done: false }; }, ${members} }; } }`;

const FENCED: { id: string; main: string; before: string; fence: string }[] = [
  {
    id: "CID-R1 an iterator method with a parameter",
    main: walkOf("class K { *[Symbol.iterator](n = 2): Generator<number> { yield n; } }"),
    before: "held\n",
    fence: "iterating a 'K' instance held in a dynamic value through this form of '[Symbol.iterator]' is not supported yet",
  },
  {
    id: "CID-R2 a generator that reads typed sent values",
    main: walkOf("class K { *[Symbol.iterator](): Generator<number, void, string> { const a = yield 1; console.log(a); } }"),
    before: "held\n",
    fence: "iterating a 'K' instance held in a dynamic value through this form of '[Symbol.iterator]' is not supported yet",
  },
  {
    id: "CID-R3 a return() answering no object",
    main: walkOf(iterator("return(): any { return 5; }")),
    before: "held\n1\n",
    fence: "the iterator of a 'K' instance held in a dynamic value has a return() result that is no object, which is not supported yet",
  },
  {
    id: "CID-R4 a next() answering no object",
    main: walkOf("class K { [Symbol.iterator]() { return { next(): any { return 5; } }; } }"),
    before: "held\n",
    fence: "the iterator of a 'K' instance held in a dynamic value has a next() result that is no object, which is not supported yet",
  },
  {
    id: "CID-R5 yield*: .return() answered with a value",
    main: delegate(iterator("return(): { value: number; done: boolean } { return { value: 7, done: true }; }"), "console.log(String(it.return().value));"),
    before: "1\n",
    fence: "'yield*' over a 'K' instance held in a dynamic value whose iterator answers '.return()' with a value, or keeps going, is not supported yet",
  },
  {
    id: "CID-R6 yield*: .throw() into a generator",
    main: delegate("class K { *[Symbol.iterator](): Generator<number> { try { yield 1; } catch { yield 2; } } }", 'console.log(String(it.throw(new Error("in")).value));'),
    before: "1\n",
    fence: "a '.throw()' into a generator suspended in a 'yield*' over a 'K' instance held in a dynamic value is not supported yet",
  },
  {
    id: "CID-R7 an array pattern with a nested pattern inside an object pattern with defaults",
    main: `class K { *[Symbol.iterator](): Generator<any> { yield [1]; yield 2; } }
const list: any = { c: [[1], 2] };
{ const { c: [[a], b], x = 1 } = list; console.log(String(a), String(b), String(x)); }
const o: any = { c: new K() };
{ const { c: [a, ...b], x = 1 } = o; console.log(String(a), String(b), String(x)); }
{ const { c: [[a], b], x = 1 } = o; console.log(String(a), String(b), String(x)); }
`,
    before: "1 2 1\n1 2 1\n",
    fence: "destructuring an instance of an iterable class held in a dynamic value inside an object pattern, with nested patterns or defaults that call functions, is not supported yet",
  },
];

describe("an iterable class instance in a dynamic value (GH #655)", () => {
  test(JS.id, async () => {
    await checkRow(scratch, JS, "wasm");
    await checkRow(scratch, JS, "wasm-native");
  });
  for (const f of FENCED) {
    test(`${f.id} stops by name`, async () => {
      await checkFenced(scratch, { id: f.id, files: { "main.ts": f.main } }, "wasm-native", f.before, f.fence);
    });
  }
});
