/* What a `() => void` function returned, for every kind of value it can
 * return, against every way of looking at the call's value that tells the
 * kinds apart (SEMANTICS.md S083; thenables/void-kept.ts). The programs are
 * generated from the two tables and each runs against Node by
 * wasm-void-payload-matrix.test.ts. */

export interface Payload {
  name: string;
  /** The expression `g` returns; the program may name `setup`'s bindings. */
  expr: string;
  setup?: string;
  /** The reads that stop by name instead of matching, with the start of
   * the text. */
  stops?: Partial<Record<Read, string>>;
  /** Where adopting it stops by name: the start of the text. */
  adoptStop?: string;
}

/** An object with no dynamic form, or whose dynamic form would be a copy
 * the program could tell from it (S125), is seen without being read. */
const unread = (type: string): Payload["stops"] => ({ print: `printing a '${type}' instance shared with dynamic code`, text: `reading a '() => void' function's result that has no dynamic form (a returned '${type}')` });

/** The reads of what `v` holds. */
export const READS = {
  print: "console.log(v); console.log(g(), 1);",
  fallback: 'console.log(typeof (v ?? "fallback"));',
  text: "try { console.log(`${v}`, String(v)); } catch (e) { console.log((e as Error).message); }",
} as const;
export type Read = keyof typeof READS;

/** One of each kind. */
export const PAYLOADS: readonly Payload[] = [
  // (Another function gives a value, or void mode stays off.)
  { name: "undefined", expr: "undefined", setup: "const five = (): number => 5;\nfive();" },
  { name: "null", expr: "null" },
  { name: "0", expr: "0" },
  { name: "5", expr: "5" },
  { name: "NaN", expr: "NaN" },
  { name: "empty string", expr: '""' },
  { name: "string", expr: '"s"' },
  { name: "false", expr: "false" },
  { name: "true", expr: "true" },
  { name: "bigint", expr: "7n" },
  { name: "symbol", expr: "sym", setup: 'const sym = Symbol("q");' },
  { name: "plain object", expr: "obj", setup: "const obj = { n: 1 };" },
  { name: "plain object the program writes to", expr: "obj", setup: "const obj = { n: 1 };\nobj.n = 2;", stops: unread("{ n: number }") },
  { name: "array", expr: "arr", setup: "const arr = [1, 2];", stops: { text: unread("number[]")!.text! } },
  { name: "array the program writes to", expr: "arr", setup: "const arr = [1, 2];\narr.push(3);", stops: unread("number[]") },
  { name: "function", expr: "fn", setup: "const fn = (a: number): number => a + 1;", stops: { text: "converting a compiled function to a string" } },
  // (Its parameter cannot cross into dynamic code.)
  { name: "function with no dynamic form", expr: "fn", setup: "const fn = (m: Map<string, number>): number => m.size;", stops: { print: "a function that cannot run in this build", text: "converting a compiled function to a string" } },
  { name: "class instance", expr: "new Box(3)", setup: "class Box { n: number; constructor(n: number) { this.n = n; } }", stops: { print: "printing a 'Box' instance shared with dynamic code" } },
  { name: "object whose then is absent", expr: "late", setup: "type Then = (done: (x: number) => void) => void;\nconst late: { n: number; then?: Then } = { n: 1 };", stops: unread("{ n: number; then: ((number) => void) => void | undefined }") },
  { name: "promise", expr: 'new Promise<number>((r) => setTimeout(() => { console.log("p"); r(1); }, 5))', stops: { print: "util.inspect of a promise value" } },
  { name: "thenable", expr: "thenable", setup: 'const thenable = { then(done: (x: number) => void) { console.log("then"); done(1); } };', stops: unread("{ then: ((number) => void) => void }"), adoptStop: "resolving a promise with a '{ then: ((number) => void) => void }' a callback returned, an object with a 'then' method not typed PromiseLike" },
  { name: "PromiseLike", expr: "like", setup: 'const like: PromiseLike<number> = Promise.resolve(1);', stops: { print: "util.inspect of a promise value" } },
  { name: "Map", expr: "new Map([[1, 2]])", stops: unread("Map<number, number>") },
  { name: "generator", expr: "gen()", setup: "function* gen() { yield 1; }", stops: unread("Generator<number, void, unknown>") },
];

/** Statements that look at `v`, a void value, without reading into it. */
const LOOKS = `  console.log(v === undefined, v !== undefined, undefined === v);
  console.log(v == null, v != null);
  console.log(Boolean(v), !(v as unknown), (v as unknown) ? "truthy" : "falsy");
  console.log(typeof v, typeof v === "undefined");
  console.log(Object.is(v, undefined), Object.is(undefined, v));
  switch (v) { case undefined: console.log("case undefined"); break; default: console.log("case other"); }
  const u: unknown = v;
  console.log(u === undefined, u === null, typeof u);
  try { throw v; } catch (e) { console.log(e === undefined, typeof e); }
`;

const prelude = (p: Payload): string => `${p.setup === undefined ? "" : `${p.setup}\n`}const g: () => void = () => ${p.expr};\n`;

/** Every look, at the call itself, a variable, a parameter, a capture and a
 * void function that returns the call. */
export const looksProgram = (p: Payload): string => `${prelude(p)}console.log(g() === undefined, typeof g(), Boolean(g()), Object.is(g(), undefined), g() == null);
function look(v: void): void {
${LOOKS}}
look(g());
{
  const v = g();
${LOOKS}  const f = () => v;
  console.log(typeof f(), f() === undefined);
}
let w: void = undefined;
w = g();
console.log(typeof w);
const through = (): void => g();
console.log(typeof through());
export {};
`;

/** Every way a promise adopts the value; the order of the lines is the
 * order Node adopts in. */
export const adoptsProgram = (p: Payload): string => `${prelude(p)}const v = g();
console.log(v === undefined);
await v;
console.log("a");
await g();
console.log("b");
const run = async (): Promise<void> => { const x = g(); return x; };
await run();
console.log("c");
await Promise.resolve().then(() => g());
console.log("d");
async function param(x: void): Promise<void> { await x; }
await param(g());
console.log("e");
export {};
`;

/** The program that makes `reads`, one after the other. */
export const readProgram = (p: Payload, reads: readonly Read[]): string => `${prelude(p)}const v = g();\n${reads.map((r) => READS[r]).join("\n")}\nexport {};\n`;
