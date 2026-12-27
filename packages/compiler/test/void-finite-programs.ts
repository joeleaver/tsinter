/* Programs with ordinary finite types, many of them or deep, beside a closed
 * slot: the void check (SEMANTICS.md S172) must walk them to their end and
 * find that nothing is lost. For wasm-void-budget.test.ts. */
import type { Row } from "./two-lane-rows.js";

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** N1 holds a list of N2, that a list of N3, ... */
const chain = (n: number, name = "N"): string => `${range(n - 1).map((i) => `interface ${name}${i + 1} { id: number; kids: ${name}${i + 2}[] }`).join("\n")}\ninterface ${name}${n} { id: number }\n`;

const APP = `interface App { id: number; workspaces: Workspace[] }
interface Workspace { name: string; projects: Project[] }
interface Project { name: string; boards: Board[] }
interface Board { name: string; columns: Column[] }
interface Column { name: string; cards: Card[] }
interface Card { title: string; checklists: Checklist[]; comments: Comment[] }
interface Checklist { title: string; items: Item[] }
interface Item { text: string; assignees: User[] }
interface User { name: string; teams: Team[] }
interface Team { name: string; roles: Role[] }
interface Role { name: string; grants: Grant[] }
interface Grant { action: string; scopes: string[] }
interface Comment { by: User; text: string }
function n(a: App): number { return a.workspaces.length; }
const a: App = { id: 1, workspaces: [{ name: "w", projects: [] }] };
console.log(n(a));`;

/** A union of `n` events, passed on after one of them is ruled out. */
const events = (n: number, union: (names: string[]) => string): string => {
  const names = range(n).map((i) => `e${i}`);
  return `interface Events { ${names.map((k) => `${k}: { ${k}x: number }`).join("; ")} }
type Ev<K extends keyof Events> = { type: K; data: Events[K] };
type AnyEv = ${union(names)};
function handle(e: AnyEv): string { return e.type; }
function top(e: AnyEv): string { if (e.type === "e0") return "zero"; return handle(e); }
console.log(top({ type: "e1", data: { e1x: 1 } }), top({ type: "e0", data: { e0x: 1 } }));`;
};
const mapped = (): string => "{ [K in keyof Events]: Ev<K> }[keyof Events]";

const ODD = `interface Odd<L, X> extends Omit<readonly number[], "length"> { length: L; gap: undefined; kid?: X }\n`;

/** An array to the checker, so its `gap` is not looked at. */
const called = (signature: string): string => `interface Fn<T> extends Omit<readonly number[], "length"> { ${signature}; gap: undefined }\n`;

export const FINITE: readonly Pick<Row, "id" | "src">[] = [
  { id: "app-pass", src: APP },
  { id: "arr11-pass", src: `${chain(12)}const d: N1 = { id: 1, kids: [] };\nfunction f(n: N1): number { return n.id; }\nconsole.log(f(d));` },
  { id: "state-dag", src: `${chain(12, "S")}class Store { state: S1 = { id: 1, kids: [] }; set(s: S1): void { this.state = s; } }\nconst s = new Store(); s.set({ id: 2, kids: [] });\nconsole.log(s.state.id);` },
  { id: "tuples12", src: `${range(12).map((i) => `interface T${i} { id: number; t?: [number, ${i < 11 ? `T${i + 1}` : "string"}] }`).join("\n")}\nfunction f(n: T0): number { return n.id; }\nconst d: T0 = { id: 1 };\nconsole.log(f(d));` },
  { id: "wide-arrays", src: `interface Wide { ${range(520).map((i) => `a${i}?: W${i}[]`).join("; ")}; id: number }\n${range(520).map((i) => `interface W${i} { q${i}: number }`).join("\n")}\nfunction f(w: Wide): number { return w.id; }\nconst w: Wide = { id: 4 };\nconsole.log(f(w));` },
  { id: "events-23", src: events(23, mapped) },
  { id: "events-30", src: events(30, mapped) },
  // Aliases that contain themselves, in functions the program does not run.
  { id: "self-array", src: `type Nest = Nest[];\nfunction depth(t: Nest): number { let d = 0; for (const k of t) d = Math.max(d, depth(k)); return d + 1; }\nconsole.log("ok");` },
  { id: "self-tuple", src: `type Tree = [name: string, kids: Tree[]];\nfunction depth(t: Tree): number { let d = 0; for (const k of t[1]) d = Math.max(d, depth(k)); return d + 1; }\nconsole.log("ok");` },
  { id: "self-cast", src: `type Tree = [name: string, kids: Tree[]];\nfunction size(t: unknown): number { return (t as Tree)[1].length; }\nconsole.log("ok");` },
  { id: "self-two", src: `type Ping = [n: number, pongs: Pong[]];\ntype Pong = [s: string, pings: Ping[]];\nfunction depth(t: Ping): number { let d = 0; for (const p of t[1]) for (const q of p[1]) d = Math.max(d, depth(q)); return d + 1; }\nconsole.log("ok");` },
  { id: "self-generic", src: `type Rose<T> = [value: T, kids: Rose<T>[]];\nfunction depth(t: Rose<number>): number { let d = 0; for (const k of t[1]) d = Math.max(d, depth(k)); return d + 1; }\nconsole.log("ok");` },
  { id: "self-readonly", src: `type Tree = readonly [name: string, kids: readonly Tree[]];\nfunction depth(t: Tree): number { let d = 0; for (const k of t[1]) d = Math.max(d, depth(k)); return d + 1; }\nconsole.log("ok");` },
  { id: "self-optional", src: `type Chain = [n: number, next?: Chain];\nfunction last(c: Chain): number { return c[1] === undefined ? c[0] : last(c[1]); }\nconsole.log("ok");` },
  { id: "self-rest", src: `type Rest = [n: number, ...rest: Rest[]];\nfunction first(r: Rest): number { return r[0]; }\nfunction pass(r: Rest): number { return first(r); }\nconsole.log("ok");` },
  // An array only through its first argument; what is in the others doesn't matter.
  { id: "odd-self", src: `type Nest = Nest[];\n${ODD}function f(j: any): Odd<number, Nest> { return j; }\nconsole.log("ok");` },
  { id: "odd-self-tuple", src: `type Tree = [name: string, kids: Tree[]];\n${ODD}function f(j: any): Odd<number, Tree> { return j; }\nconsole.log("ok");` },
  { id: "odd-doubled", src: `type D0 = [1];\n${range(18).map((i) => `type D${i + 1} = [D${i}, D${i}];`).join("\n")}\n${ODD}function f(j: any): Odd<number, D18> { return j; }\nconsole.log("ok");` },
  // It has a `length` only because a function has one.
  { id: "fn-length", src: `${called("(x: T): void")}function f(j: any): Fn<number> { return j; }\nconsole.log("ok");` },
  { id: "new-length", src: `${called("new (x: T): object")}function f(j: any): Fn<number> { return j; }\nconsole.log("ok");` },
  { id: "events-narrow", src: events(26, (names) => names.map((k) => `Ev<"${k}">`).join(" | ")) },
];

/* A void in the type a cast starts from excuses the cast. `Fn` is an array to
 * the checker, so its `gap` is none, and the cast loses a value. */
export const CAST: readonly Pick<Row, "id" | "src">[] = [["fn-cast", "(x: T): void"], ["new-cast", "new (x: T): object"]].map(([id, signature]) => ({
  id: id!, src: `${called(signature!)}interface Tag<P> { readonly id: number }\nfunction hide(x: Tag<Fn<number>> | undefined): string { return String(x as undefined); }\nconsole.log(hide({ id: 5 }));`,
}));

/* Two parameters that must extend different types: `R<Z>` has a void where
 * `R<Y>` has none. In either order (`swap`) a loss. */
const LOOK = (a: string, b: string, s: string): string => `interface Look { a: ${a}; b: ${b} }\ntype S<X> = { [K in keyof X]: ${s} };\ntype R<X> = { [K in keyof X]: Look[K & keyof Look] };\nconst j: any = 7;\n`;
const two = (swap: boolean, y: string, z: string, sep: string): string => (swap ? [z, y] : [y, z]).join(sep);

const given = (swap: boolean, any: string, look: string, end: string): string => `${look}function h<Y extends { b: number }, Z extends { a: number }>(f: () => { ${two(swap, "p: S<Y>", "q: S<Z>", "; ")} }): () => { ${two(swap, "p: R<Y>", "q: R<Z>", "; ")} } { return f; }
const f = (): { ${two(swap, `p: { b: ${any} }`, `q: { a: ${any} }`, "; ")} } => ({ p: { b: ${any === "any" ? "j" : "Promise.resolve(j)"} }, q: { a: ${any === "any" ? "j" : "Promise.resolve(j)"} } });
${end}`;
const taken = (swap: boolean): string => `${LOOK("() => void", "() => number", "() => any")}function h<Y extends { b: number }, Z extends { a: number }>(${two(swap, "p: S<Y>", "q: S<Z>", ", ")}, use: (${two(swap, "p: R<Y>", "q: R<Z>", ", ")}) => unknown): unknown { const u: (${two(swap, "p: S<Y>", "q: S<Z>", ", ")}) => unknown = use; return u(${two(swap, "p", "q", ", ")}); }
console.log(h<{ b: number }, { a: number }>(${two(swap, "{ b: () => 1 }", "{ a: () => 2 }", ", ")}, (${two(swap, "p", "q", ", ")}) => { const v: unknown = q.a(); return v; }));`;

/** Refused, whichever of the two comes first. */
export const CONSTRAINED: readonly Pick<Row, "id" | "src">[] = [false, true].flatMap((swap) => [
  { id: `s-any${swap ? "-swapped" : ""}`, src: given(swap, "any", LOOK("void", "any", "any"), "const v: unknown = h<{ b: number }, { a: number }>(f)().q.a;\nconsole.log(v);") },
  { id: `s-prom${swap ? "-swapped" : ""}`, src: given(swap, "Promise<any>", LOOK("Promise<void>", "Promise<any>", "Promise<any>"), "async function main(): Promise<void> { const v: unknown = await h<{ b: number }, { a: number }>(f)().q.a; console.log(v); }\nmain();") },
  { id: `pair-params${swap ? "-swapped" : ""}`, src: taken(swap) },
]);
