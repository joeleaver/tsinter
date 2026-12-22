/* A `() => void` function's result kept in every kind of place, against
 * every way of looking at what the place holds (SEMANTICS.md S083, #806;
 * types/void-slot.ts). The programs are generated from the tables and each
 * runs against Node by wasm-void-place-matrix.test.ts. */

export interface Place {
  name: string;
  /** Declares the place, holding `g()`. */
  make: string;
  /** Reads it. */
  read: string;
  /** Overwrites it with `V`, where it can be written. */
  write?: string;
  /** Prints the whole container. */
  whole?: string;
  /** Each read calls `g` again. */
  calls?: true;
  /** Its type is `void` and another: a cast makes it a `void`. */
  wider?: true;
}

export const PLACES: readonly Place[] = [
  { name: "record field", make: "const o = { r: g(), n: 1 };", read: "o.r", write: "o.r = V;", whole: "o" },
  { name: "record field by name", make: "const o = { r: g(), n: 1 };", read: 'o["r"]', write: 'o["r"] = V;' },
  { name: "record field by key", make: 'const o = { r: g(), s: undefined as void }; const k: "r" | "s" = Math.random() < 2 ? "r" : "s";', read: "o[k]", write: "o[k] = V;" },
  { name: "optional field", make: "const o: { r?: void } = { r: g() };", read: "o.r", write: "o.r = V;" },
  { name: "readonly field", make: "const o: Readonly<{ r: void }> = Object.freeze({ r: g() });", read: "o.r" },
  { name: "nested field", make: "const o = { p: { q: [g()] } };", read: "o.p.q[0]", write: "o.p.q[0] = V;", whole: "o" },
  { name: "index signature", make: "const o: Record<string, void> = {}; o.r = g();", read: "o.r", write: "o.r = V;" },
  { name: "getter", make: "const o = { get r() { return g(); } };", read: "o.r", calls: true },
  { name: "array element", make: "const o = [g()];", read: "o[0]", write: "o[0] = V;", whole: "o" },
  { name: "pushed element", make: "const o: void[] = []; o.push(g());", read: "o[o.length - 1]", write: "o[0] = V;", whole: "o" },
  { name: "tuple element", make: "const o: [number, void] = [1, g()];", read: "o[1]", write: "o[1] = V;", whole: "o" },
  { name: "spread array", make: "const p = [g()]; const o = [...p];", read: "o[0]", write: "o[0] = V;", whole: "o" },
  { name: "spread record", make: "const p = { r: g() }; const o = { ...p, n: 1 };", read: "o.r", write: "o.r = V;", whole: "o" },
  { name: "destructured field", make: "const { r } = { r: g() };", read: "r" },
  { name: "destructured element", make: "const [, r] = [1, g()] as const;", read: "r" },
  { name: "mapped element", make: "const o = [1].map(() => g());", read: "o[0]", write: "o[0] = V;", whole: "o" },
  { name: "Map value", make: 'const o = new Map<string, void>(); o.set("k", g());', read: 'o.get("k")', write: 'o.set("k", V);', whole: "o" },
  { name: "Set element", make: "const o = new Set<void>(); o.add(g());", read: "[...o][0]", whole: "o" },
  { name: "class field", make: "class C { r: void = g(); } const o = new C();", read: "o.r", write: "o.r = V;", whole: "o" },
  { name: "parameter property", make: "class C { constructor(public r: void) {} } const o = new C(g());", read: "o.r", write: "o.r = V;" },
  { name: "generic class", make: 'class Box<T> { constructor(public r: T) {} } const o = new Box<void>(g()); const other = new Box("s"); console.log(other.r);', read: "o.r", write: "o.r = V;" },
  { name: "generic record", make: 'interface Box<T> { r: T } const o: Box<void> = { r: g() }; const other: Box<string> = { r: "s" }; console.log(other.r);', read: "o.r", write: "o.r = V;" },
  { name: "generic function", make: 'function id<T>(x: T): T { return x; } console.log(id("s")); const o = id<void>(g());', read: "o" },
  { name: "union variable", make: "const f = (): void | number => g(); let o!: void | number; o = f();", read: "o", write: "o = V;", wider: true },
  { name: "union field", make: "const o: { r: void | string } = { r: g() };", read: "o.r", write: "o.r = V;", whole: "o", wider: true },
  { name: "cast record", make: "const o = { r: g() } as { r: undefined };", read: "o.r" },
  { name: "cast through unknown", make: "const o = { r: g() } as unknown as { r: undefined };", read: "o.r" },
  { name: "cast array", make: "const o = [g()] as undefined[];", read: "o[0]" },
  { name: "aliased record", make: "const p = { r: g() }; const o = p;", read: "o.r", write: "p.r = V;" },
];

const PAYLOADS = {
  number: "const g: () => void = () => 5;",
  text: 'const g: () => void = () => "";',
  null: "const g: () => void = () => null;",
  object: "const obj = { n: 1 }; const g: () => void = () => obj;",
  nothing: "const five = (): number => 5; five(); const g: () => void = () => {};",
} as const;
export type Payload = keyof typeof PAYLOADS;
export const PAYLOAD_NAMES = Object.keys(PAYLOADS) as Payload[];

/** Each look at the place `R`. */
const looks = (r: string, wider = false): string => `console.log(${r} === undefined, undefined !== ${r}, ${r} == null);
console.log(typeof ${r}, Boolean(${r}), Object.is(${r}, undefined));
console.log(${r});
console.log(\`\${${r}}\`);
if (${r} !== undefined) console.log("kept"); else console.log("nothing");
switch (typeof ${r}) { case "undefined": console.log("case undefined"); break; default: console.log("case other"); }
{ const c = ${r} as undefined; console.log(c === undefined, typeof c); }
{ const u: unknown = ${r}; console.log(u === undefined, typeof u); }
{ const pass = (x: void): void => console.log(typeof x); pass(${r}${wider ? " as void" : ""}); }
{ const again = { r: ${r} }; console.log(typeof again.r); }
`;

/** Every look at `place`, then its overwriting. */
export const looksProgram = (p: Place, payload: Payload): string => `${PAYLOADS[payload]}
${p.make}
${looks(p.read, p.wider)}${p.whole === undefined ? "" : `console.log(${p.whole});\n`}${p.write === undefined ? "" : `${p.write.replace("V", "undefined")}
console.log(${p.read} === undefined, typeof ${p.read});
${p.write.replace("V", "g()")}
console.log(${p.read} === undefined, typeof ${p.read});
`}export {};
`;

/** The place holds a promise: awaited, returned from an async function and
 * adopted by a then callback; then one that rejects. */
export const adoptsProgram = (p: Place): string => `let fail = false;
const work = async (): Promise<number> => { await null; if (fail) throw new Error("bad"); console.log("p"); return 1; };
const g: () => void = () => work();
async function main(): Promise<void> {
  ${p.make}
  ${p.calls ? "" : `console.log(${p.read} === undefined, typeof ${p.read});`}
  await ${p.read};
  console.log("a");
}
async function returned(): Promise<void> {
  ${p.make}
  return ${p.read} as void;
}
await main();
await returned();
console.log("b");
fail = true;
try { await main(); } catch (e) { console.log((e as Error).message); }
export {};
`;

/** Optional calls: `f?.()` calls nothing or gives what `f` returned. */
const OPTIONAL_PRE = `const log = (...s: unknown[]) => console.log(s.map(String).join(" "));
const work = async (): Promise<number> => { await null; log("p"); return 7; };
const g: () => void = () => work(); const n: () => void = () => {}; const seven: () => void = () => 7; const str: () => void = () => "s"; const nul: () => void = () => null;
const bad: () => void = async () => { await null; throw new Error("bad"); };
const v0 = n(); if (v0 === undefined) log("on"); const yes = Math.random() < 2;
const pick = (on: boolean, f: () => void): (() => void) | undefined => (on ? f : undefined);
interface O { m?: () => void; f?: (x: number) => void; o?: O } const mk = (on: boolean, f: () => void): O => (on ? { m: f } : {}); const fs: (() => void)[] = [g, seven, nul, str];
let turn = 0; const ticks = (k: number) => { (async () => { for (let i = 0; i < k; i++) { log("t" + i); await null; } })(); };
`;
export const OPTIONAL_ROWS: readonly (readonly [string, string])[] = [
  ["returned from an async function", `${OPTIONAL_PRE}async function t(f?: () => void): Promise<void> { seven(); return f?.(); } async function main(){ await t(g); log("a"); await t(); log("b"); await t(bad).catch((e) => log(e.message)); await t(seven); log("c"); } main();
export {};
`],
  ["returned through a finally", `${OPTIONAL_PRE}async function t(f?: () => void): Promise<void> { try { return f?.(); } finally { log("f"); seven(); } } async function main(){ let i = 0; (async () => { for (; i < 9; i++) { log("t" + i); await null; } })(); await t(); log("A"); await t(g); log("B"); await t(n); log("C"); } main();
export {};
`],
  ["awaited", `${OPTIONAL_PRE}async function main() { ticks(12); await fs[9]?.(); log("A"); await fs[1]?.(); log("B"); await fs[0]?.(); log("C"); await pick(yes, nul)?.(); log("D"); try { await pick(yes, bad)?.(); } catch (x) { log((x as Error).message); } } main();
export {};
`],
  ["returned by a void method", `${OPTIONAL_PRE}class A { h?: () => void; m(): void { return this.h?.(); } } const a = new A(); a.h = seven; log(typeof a.m()); a.h = undefined; log(typeof a.m()); (async () => { a.h = g; await a.m(); log("w"); a.h = undefined; await a.m(); log("z"); })();
export {};
`],
];

/** The one function adapter is a literal read again through its const
 * (IrExpr closure's `heldIn`; assembler/init.ts `fnAdaptersLive`): it is the
 * function the const holds, with its properties. */
export const HELD_ONLY = `const five = (): number => 5; const g: () => void = () => five(); console.log(typeof g());
const f = (x: string): string => x;
const a: any = f; a.tag = 1; const b: any = f;
console.log(a === b, b.tag, b("x"));
export {};
`;
