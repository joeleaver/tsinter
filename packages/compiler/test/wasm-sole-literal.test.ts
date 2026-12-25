/* GH #992: a generic member that an interface declares and exactly one
 * object literal implements, with a plain function. A call of it was refused
 * ("calls of the generic method ..."). The record now has a CLOSED slot for
 * that one function (SEMANTICS.md S173, frontend/types/sole-literal.ts), in
 * a second lowering that only a program refused at such a member gets
 * (frontend/lowering/refused-again.ts, sole-literal-gate.ts).
 *
 * MATCH rows were refused before and equal Node. STOPS rows put another
 * function into the slot by a dynamic route, and end by name before anything
 * can call it. REFUSED rows put one there by typed code, or are outside the
 * rule. VOID rows would build, but for a value that a void type loses
 * (S172): the hint names the place, and is there only when the second
 * lowering made a whole program. The modules at the end are made by hand,
 * for the two rules of the IR validator. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { lowerToIr } from "../src/frontend/lowering/lower-entry.js";
import { checkPreflight, loadProgram } from "../src/frontend/program.js";
import { buildSoleLiteralIndex } from "../src/frontend/types/sole-literal.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import type { IrExpr, IrModule } from "../src/ir/nodes.js";
import { deserializeModule, serializeModule } from "../src/ir/serialize.js";
import { validateModule } from "../src/ir/validate/module.js";
import { check, type Row } from "./two-lane-rows.js";

const API = "interface Api { get<T>(name: string): string; v: number }\n";
/** The interface and its one literal. */
const A = `${API}const a: Api = { get: (name: string) => name + "!", v: 1 };\n`;
/** The same literal, in an array that dynamic code has too. */
const L = `${A}const l: Api[] = [a];\nconst d: any = l;\n`;
/** Another function of the same signature, in a literal of its own. */
const O = '{ get: (n: string) => n + "?", v: 7 }';
/** A listener that takes the interface. */
const EM = `import { EventEmitter } from "node:events";
interface Api { get<T>(name: string): string; f(): number }
const a: Api = { get: (name: string) => name + "!", f: () => 7 };
console.log(a.get("k"));
const e = new EventEmitter();
e.on("x", (x: Api) => { console.log(x.get("m")); });
`;
const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};`, ...more });

const EXAMPLE = `interface Field { readonly name: string; readonly width: number }
interface Api { choice<Names extends string>(name: string): Field & { readonly names?: Names }; readonly version: number }
const api: Api = { choice(name: string) { return { name, width: 5 }; }, version: 1 };
console.log(api.choice<"red" | "blue">("team").name, api.version);`;

const MATCH: Row[] = [
  row("example1", EXAMPLE),
  row("example1-types", EXAMPLE, { nodeTypes: true }),
  row("keys", `interface Api { pick<T extends string>(n: number): T | undefined; v: number }
const api: Api = { pick(n: number) { return undefined; }, v: 1 };
console.log(Object.keys(api).join(), api.pick<"a">(1), "pick" in api);`),
  // Two closures of the one function: each keeps its own captures.
  row("capture", `interface Counter { next<T extends string>(by: number): { n: number; tag?: T } }
function make(start: number): Counter { let n = start; return { next(by: number) { n += by; return { n }; } }; }
const a = make(1), b = make(10);
console.log(a.next(1).n, b.next(5).n, a.next<"x">(1).n, b.next(1).tag);`),
  row("samemember", `${API}const mk = (s: string): Api => ({ get: (name: string) => name + s, v: 1 });
const a = mk("!"), b = mk("?");
console.log(a.get("k"), b.get("k"), a === b, [a, b].map((x) => x.get("m")).join());`),
  row("frozen", `${API}const a: Readonly<Api> = Object.freeze<Api>({ get: (name: string) => name + "!", v: 2 });
console.log(a.get<number>("k"), a.v);`),
  row("spread", `${A}const b: Api = { ...a, v: 2 };\nconsole.log(b.get("k"), b.v);`),
  row("extends", `${API}interface Big extends Api { w: number }
const a: Big = { get: (name: string) => name + "!", v: 1, w: 2 };
function use(x: Api): string { return x.get<number>("q") + x.v; }
console.log(use(a), a.get("k"), a.w);`),
  row("nullish", `${API}const m = new Map<string, Api>();
m.set("a", { get: (name: string) => name + "!", v: 1 });
console.log(m.get("a")?.get("k"), m.get("b")?.get("k"), m.get("a")!.get("z"));`),
  row("optparam", `interface Api { get<T>(name: string, more?: number): string; v: number }
const a: Api = { get: (name: string, more?: number) => name + String(more), v: 1 };
console.log(a.get("k", 2), a.get("k"));`),
  row("defparam", `interface Api { get<T>(name: string, more?: number): string; v: number }
const a: Api = { get(name: string, more: number = 4) { return name + String(more); }, v: 1 };
console.log(a.get("k", 2), a.get("k"));`),
  row("anyreturn", `interface Api { get<T>(name: string): T; v: number }
const a: Api = { get(name: string): any { return name === "n" ? 5 : [1, 2]; }, v: 1 };
console.log(a.get<number>("n") + 1, a.get<number[]>("l").length, a.get<undefined | number>("n"));`),
  row("argarr", `interface Api { fill<T>(bag: T[]): number; v: number }
const a: Api = { fill(bag: any[]) { bag.push(5); return bag.length; }, v: 1 };
const b: number[] = [1];
console.log(a.fill<number>(b), b.length);`),
  row("callback", `interface Api { run<T>(f: (x: number) => T): T; v: number }
const a: Api = { run(f: (x: number) => any): any { return f(3); }, v: 1 };
console.log(a.run((x) => x + 1), a.run((x) => "s" + x));`),
  row("genericuse", `${A}const id = <X extends Api>(x: X): string => x.get("k");\nconsole.log(id(a));`),
  row("twointerfaces", `${A}interface Other { get<T>(name: string): string; v: number }
const p: Other = { get: (n: string) => n + "?", v: 1 };
console.log(a.get("k"), p.get("k"));`),
  row("promise", `${A}const p: Promise<Api> = Promise.resolve(a);\nconsole.log((await p).get("k"));`),
  row("classfield", `${A}class H { constructor(readonly api: Api) {} }
const h = new H(a);
console.log(h.api.get<number>("k"), h.api === a);`),
  row("recursion", `interface Api { fact<T>(n: number): number; v: number }
const a: Api = { fact(n: number): number { return n < 2 ? 1 : n * a.fact<string>(n - 1); }, v: 1 };
console.log(a.fact(5));`),
  row("throws", `${API}const a: Api = { get(name: string): string { if (name === "") throw new RangeError("empty"); return name; }, v: 1 };
try { a.get(""); } catch (e) { console.log((e as Error).message); }
console.log(a.get("k"));`),
  row("voidmember", `interface Api { log<T>(name: string): void; v: number }
const a: Api = { log(name: string) { console.log(name); }, v: 1 };
a.log<number>("x");
a.log("y");`),
  // The literal's own function comes back from dynamic code.
  row("own-push", `${L}d.push(d[0]);\nconsole.log(l[1]!.get("k"), l.length, l[1] === a);`),
  row("own-method", `${A}class H { api: Api = a; put(x: Api): string { this.api = x; return x.get("m"); } }
const d: any = new H();
console.log(a.get("k"), d.put(d.api));`),
  row("own-result", `${A}function h(f: any): string { const g: () => Api = f; return g().get("m"); }
const w: any = [a];
console.log(h((): any => w[0]));`),
  row("own-guard", `${A}function isApi(x: unknown): x is Api { return typeof x === "object"; }
const u: unknown = a;
if (isApi(u)) console.log(u.get("m"), u === a);`),
  row("own-emit", `${EM}e.emit("x", a);`),
  // Uses of a name whose declaration the refused call stopped are refused
  // for that alone (SC2004), outside the call.
  row("inherited", `interface Api { get<T>(name: string): { n: number }; v: number }\nconst a: Api = { get: (name: string) => ({ n: name.length }), v: 1 };\nfunction main(): void {\n  const { n } = a.get("key");\n  console.log(n, n + 1);\n}\nmain();`),
  // A value typed Api that stays dynamic: its own function is called.
  row("other-result", `${A}function h(f: any): string { const g: () => Api = f; return g().get("m"); }\nconsole.log(a.get("k"), h((): any => (${O})));`),
  row("other-guard", `${A}function isApi(x: unknown): x is Api { return typeof x === "object"; }
const u: unknown = ${O};
if (isApi(u)) console.log(a.get("k"), u.get("m"));`),
  row("other-destructured", `${A}const w: any = [${O}];\nconst [x]: Api[] = w;\nconsole.log(a.get("k"), x!.get("m"));`),
  // The void check lets these through.
  row("void-kept", `${A}const out: number[] = [];
[1, 2].forEach((n) => out.push(n));
const g: () => void = () => { out.push(3); };
const v: any = g();
console.log(v, out.join(), a.get("k"));`),
];

const SHOWN = `console.log(a.get("k"));\n`;
const stop = (id: string, src: string, text: RegExp): Row => row(id, src, { fence: { text, stdout: "k!\n" } });
const ELEMENT = /Cannot store object into a '.*' element/;
const FIELD = /Cannot store into the 'get' field of a /;

const STOPS: Row[] = [
  // Where dynamic code stores into typed storage (S115).
  stop("push", `${L}${SHOWN}d.push(${O});\nconsole.log(l[1]!.get("k"));`, ELEMENT),
  stop("index", `${L}${SHOWN}d[0] = ${O};\nconsole.log(l[0]!.get("k"));`, ELEMENT),
  stop("fill", `${L}${SHOWN}d.fill(${O});\nconsole.log(l[0]!.get("k"));`, ELEMENT),
  stop("splice", `${L}${SHOWN}d.splice(0, 1, ${O});\nconsole.log(l[0]!.get("k"));`, ELEMENT),
  stop("unshift", `${L}${SHOWN}d.unshift(${O});\nconsole.log(l[0]!.get("k"));`, ELEMENT),
  stop("field", `${L}${SHOWN}d[0].get = (n: string) => n + "?";\nconsole.log(a.get("k"));`, FIELD),
  stop("outerfield", `${A}${SHOWN}const h: { api: Api } = { api: a };\nconst d: any = [h];\nd[0].api = ${O};\nconsole.log(h.api.get("k"));`, /Cannot store object into the 'api' field/),
  stop("instance", `${A}${SHOWN}class H { constructor(public api: Api) {} }\nconst h = new H(a);\nconst d: any = h;\nd.api = ${O};\nconsole.log(h.api.get("k"));`, /storing into the 'api' field .* of a 'H' instance from dynamic code/),
  stop("method", `${A}${SHOWN}class H { api: Api = a; put(x: Api): string { return x.get("m"); } }\nconst d: any = new H();\nconsole.log(d.put(${O}));`, /Cannot store object into the parameter 1 of the method 'put'/),
  stop("defineproperty", `${L}${SHOWN}Object.defineProperty(d[0], "get", { value: (n: string) => n + "?" });\nconsole.log(a.get("k"));`, /Object\.defineProperty on a typed value/),
  // A listener that takes the interface has no dynamic form. (`f` keeps
  // develop's type from being data, which it refuses to copy here.)
  stop("listener", `${EM}const fs: any = e.listeners("x");\nfs[0]({ get: (n: string) => n + "?", f: () => 7 });`, /function crossing into dynamic code has no dynamic form yet/),
  // Two closures of the one function, and the very same function: Node goes
  // on. The store stops for every function field, generic or not.
  stop("swap", `${API}const mk = (s: string): Api => ({ get: (name: string) => name + s, v: 1 });
const a = mk("!");\nconst l: Api[] = [a, mk("?")];\nconst d: any = l;\n${SHOWN}d[0].get = d[1].get;\nconsole.log(l[0]!.get("k"));`, FIELD),
  stop("same", `${L}${SHOWN}d[0].get = d[0].get;\nconsole.log(a.get("k"));`, FIELD),
  stop("same-plain", `${L.replace("get<T>", "get")}${SHOWN}d[0].get = d[0].get;\nconsole.log(a.get("k"));`, FIELD),
];

const refused = (id: string, src: string): Row => row(id, src, { refuses: /SC1090|SC2002/ });
const REFUSED: Row[] = [
  refused("lookalike", `${A}const o = ${O};\nconst b: Api = o;\nconsole.log(a.get("k"), b.get("k"));`),
  refused("cast", `${A}const o = ${O};\nconst b = o as Api;\nconsole.log(a.get("k"), b.get("k"));`),
  refused("conditional", `${A}const o = ${O};\nconst b: Api = a.v > 0 ? o : a;\nconsole.log(b.get("k"));`),
  refused("arrayliteral", `${A}const o = ${O};\nconst l: Api[] = [a, o];\nconsole.log(l.map((x) => x.get("k")).join());`),
  refused("returned", `${A}const mk = (): Api => { const o = ${O}; return o; };\nconsole.log(a.get("k"), mk().get("k"));`),
  refused("argument", `${A}const use = (x: Api): string => x.get("k");\nconsole.log(use(a), use(${O}));`),
  refused("satisfies", `${A}const o = ${O} satisfies Api;\nconst b: Api = o;\nconsole.log(a.get("k"), b.get("k"));`),
  refused("instance", `${A}class C { v = 2; get(name: string): string { return name + "?"; } }\nconst b: Api = new C();\nconsole.log(a.get("k"), b.get("k"));`),
  refused("implements", `${A}class C implements Api { v = 2; get(name: string): string { return name + "?"; } }\nconst b: Api = new C();\nconsole.log(a.get("k"), b.get("k"));`),
  refused("twoliterals", `${A}const b: Api = ${O};\nconsole.log(a.get("k"), b.get("k"));`),
  refused("subinterface", `${A}interface Big extends Api { get(name: string): string }\nconst p: Big = ${O};\nconst b: Api = p;\nconsole.log(a.get("k"), b.get("k"));`),
  refused("twointerfaces", `${A}interface Other { get<T>(name: string): string; v: number }\nconst p: Other = ${O};\nconst b: Api = p;\nconsole.log(a.get("k"), b.get("k"));`),
  refused("intersection", `${A}const p: Api & { x: number } = { get: (n: string) => n + "?", v: 1, x: 2 };\nconst b: Api = p;\nconsole.log(a.get("k"), b.get("k"));`),
  refused("spreadover", `${A}const o = ${O};\nconst b: Api = { ...a, ...o };\nconsole.log(b.get("k"));`),
  refused("assign", `${A}Object.assign(a, ${O});\nconsole.log(a.get("k"));`),
  refused("write", `${A}a.get = (n: string) => n + "?";\nconsole.log(a.get("k"));`),
  refused("anyfunction", `${A}const f: any = (n: string) => n + "?";\nconst b: Api = { get: f, v: 2 };\nconsole.log(a.get("k"), b.get("k"));`),
  // Called for nothing (S172): the 'any' it gives goes into no void type.
  refused("voidcall", `interface Api { get<T>(name: string): T; v: number }\nconst a: Api = { get(name: string): any { return 5; }, v: 1 };\nconst v = a.get<void>("n");\nconsole.log(v);`),
  // The index does not see the cast's literal; the slot refuses it.
  refused("generic-cast", `${A}function mk<X extends Api>(): X { return ${O} as X; }\nconsole.log(a.get("k"), mk<Api>().get("k"));`),
  // The function's compiled form follows the interface, not its annotation.
  refused("widerresult", `interface Api { get<T>(name: string): string | number; v: number }\nconst a: Api = { get: (name: string): string => name, v: 1 };\nconsole.log(a.get("k"));`),
  // An index signature: the record holds its other members dynamically.
  refused("indexsignature", `interface Api { get<T>(name: string): string; [k: string]: unknown }\nconst a: Api = { get: (name: string) => name + "!", v: 1 };\nconsole.log(a.get("k"), Object.keys(a).join());`),
  // A refusal elsewhere too: not lowered again, though it would build.
  refused("elsewhere", `import { EventEmitter } from "node:events";\n${A}const e = new EventEmitter();\ne.on("x", (x: Api) => { console.log(x.get("m")); });\nconst fs: any = e.listeners("x");\nfs[0](a);`),
  // Another generic member stays out of its record, and is missed.
  refused("missing", `${A}interface Other { id<T>(x: T): T; v: number }\nconst o: Other = { id: <T>(x: T) => x, v: 1 };\nconsole.log(a.get("k"), "id" in o);`),
  // A program with a JavaScript file is not lowered again.
  { ...refused("javascript", `import "./m.js";\n${A}console.log(a.get("k"));`), files: { "m.js": "export const x = 1;\n" } },
  // Follow-ups of GH #992: outside the rule for now.
  refused("bothgeneric", `interface Api { id<T>(x: T): T; v: number }\nconst a: Api = { id: <T>(x: T) => x, v: 1 };\nconst b = [a];\nconsole.log(b[0]!.id(1));`),
];

const lost = (id: string, why: RegExp, src: string): Row => row(id, src, { refuses: /SC1090/, refusesHint: new RegExp(`the generic member could compile, but at main\\.ts:\\d+ .*${why.source}`) });
const RESULT = /this function's result would be lost/;
const TYPED = /a function that returns something is used where '=> void' is expected/;
const INSTANCE = /an 'any' goes into a type parameter that is void in some use/;
const NEVER = /a value cast to 'never' would be lost/;
const USE = `${A}${SHOWN}`;

const VOID: Row[] = [
  // The member's own result and callbacks, called with T = void.
  lost("box", INSTANCE, `interface Box<T> { value: T }\ninterface Api { get<T>(name: string): Box<T>; v: number }\nconst a: Api = { get(name: string): Box<any> { return { value: 5 }; }, v: 1 };\nconsole.log(a.get<void>("n").value);`),
  lost("union", INSTANCE, `interface Api { get<T>(name: string): T | string; v: number }\nconst a: Api = { get(name: string): any { return 5; }, v: 1 };\nconst v = a.get<void>("n");\nconsole.log(typeof v);`),
  lost("callbackarray", INSTANCE, `interface Api { each<T>(f: (x: T[]) => number): number; v: number }\nconst a: Api = { each(f: (x: any[]) => number): number { return f([5]); }, v: 1 };\nconsole.log(a.each((x: void[]) => { console.log(x[0]); return 1; }));`),
  lost("plainslot", /an 'any' this function gives would be lost/, `interface Api { get<T>(name: string): string; each(f: (x: undefined[]) => number): number }\nconst a: Api = { get: (name: string) => name, each(f: (x: any[]) => number): number { return f([5]); } };\nconsole.log(a.get("k"), a.each((x) => { console.log(x[0]); return 1; }));`),
  // Of `on`'s types only the callback's parameter is `T`.
  lost("callbackparam", INSTANCE, `interface Api { on<T>(f: (x: T) => void): void; v: number }\nconst a: Api = { on(f: (x: any) => void) { f(5); }, v: 1 };\nfunction h(x: undefined): void { const y: unknown = x; console.log(y); }\na.on(h);`),
  // Anywhere else in the program.
  lost("template", RESULT, `${USE}const g: () => void = () => 5;\nconsole.log(\`\${g()}\`);`),
  lost("array", RESULT, `${USE}const fs: (() => void)[] = [() => 5];\nfor (const f of fs) { const v: any = f(); console.log(v); }`),
  lost("map", RESULT, `${USE}const m = new Map<string, () => void>([["a", () => 5]]);\nconst v: any = m.get("a")!();\nconsole.log(v);`),
  lost("null", RESULT, `${USE}const g: () => void = () => null;\nconst v: any = g();\nconsole.log(v);`),
  lost("retyped", TYPED, `${USE}const n: { readonly f: () => number } = { f: () => 5 };\nconst w: { readonly f: () => void } = n;\nconst v: any = w.f();\nconsole.log(v);`),
  lost("anyfield", /an 'any' would be lost in a place of type '\{ r: void; \}'/, `${USE}const x: any = { r: 5 };\nconst y: { r: void } = x;\nconst v: any = y.r;\nconsole.log(v);`),
  lost("undefinedresult", RESULT, `${USE}const f = (x: any): undefined => x;\nconst v: any = f(5);\nconsole.log(v);`),
  lost("undefinedasync", RESULT, `${USE}async function f(x: any): Promise<undefined> { return x; }\nconst v: any = await f(5);\nconsole.log(v);`),
  lost("undefinedgeneric", INSTANCE, `${USE}function run<T>(f: () => any): T { return f(); }\nconst v: any = run<undefined>(() => 5);\nconsole.log(v);`),
  lost("never", NEVER, `${USE}function f(): void { return 5 as never; }\nconst v: any = f();\nconsole.log(v);`),
  lost("nonnull", NEVER, `${USE}function f(): void { return null!; }\nconst v: any = f();\nconsole.log(v);`),
  lost("predicate", /a type predicate may call any value void/, `${USE}function isVoid(x: unknown): x is void { return true; }\nfunction f(x: unknown): void { if (isVoid(x)) return x; }\nconst v: any = f(5);\nconsole.log(v);`),
  lost("constructor", /what a constructor returns is lost/, `${USE}class K { n = 1; constructor() { return { n: 5 }; } }\nconsole.log(new K().n);`),
  lost("resolve", /an argument would be lost/, `import { EventEmitter } from "node:events";\n${USE}const em = new EventEmitter();\nconst p = new Promise<void>((r) => { em.once("x", r); });\nem.emit("x", 5);\nconst v: any = await p;\nconsole.log(v);`),
];

const VOID_STOPS: Row[] = [
  stop("result", `${USE}const f: any = () => 5;\nconst g: () => void = f;\nconst v: any = g();\nconsole.log(v);`, /a dynamic function called where nothing is expected back/),
  stop("parameter", `${USE}const call = (f: () => void): unknown => f();\nconst c: any = call;\nconsole.log(c(() => 5));`, /a dynamic function called where nothing is expected back/),
];

const SUITES: [string, Row[]][] = [["match", MATCH], ["stop", STOPS], ["refused", REFUSED], ["void", VOID], ["voidstop", VOID_STOPS]];
describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  for (const [kind, rows] of SUITES) test.each(rows.map((r) => ({ ...r, id: `${kind}-${r.id}` })))("$id", (r) => check(r, backend));
});

/** Loads a program and hands it to `use`. */
async function withProgram<T>(files: Record<string, string>, use: (load: ReturnType<typeof loadProgram>) => T): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "tsinter-sole-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), text);
    }
    return await withSourceWorld(async () => {
      const load = loadProgram(join(dir, "main.ts"));
      try {
        expect(checkPreflight(load)).toEqual([]);
        return use(load);
      } finally {
        load.dispose();
      }
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/* Which members the index proposes. What it wrongly proposed would still be
 * refused at the slot's type in most programs, so the rows above cannot tell
 * each of its conditions; these do. */
describe("the index of sole literals", () => {
  const FN = '(name: string) => name + "!"';
  const one = (member: string, prop: string, more = ""): string => `interface Api { ${member}; v: number }\nconst a: Api = { ${prop}, v: 1 };\n${more}`;
  const GET = "get<T>(name: string): string";
  const PLAIN = one(GET, `get: ${FN}`);
  const covered = (src: string, files: Record<string, string> = {}): Promise<string[]> =>
    withProgram({ ...files, "main.ts": `${src}\nexport {};\n` }, (load) => {
      const lib = (sf: Parameters<typeof load.program.isSourceFileDefaultLibrary>[0]): boolean => load.program.isSourceFileDefaultLibrary(sf);
      const index = buildSoleLiteralIndex(load.program.getTypeChecker(), lib, load.program.getSourceFiles());
      return [...index.members.values()].map((fn) => fn.getSourceFile().text.slice(fn.pos, fn.end).trim());
    });

  test.each<[string, string, string]>([
    ["an arrow", PLAIN, FN],
    ["a method", one(GET, 'get(name: string) { return name; }'), "get(name: string) { return name; }"],
    ["a function expression, in parentheses", one(GET, "get: (function (name: string) { return name; })"), "function (name: string) { return name; }"],
    ["a member written as a property", one("get: <T>(name: string) => string", `get: ${FN}`), FN],
    ["a mapped type over the interface", `interface Api { ${GET}; v: number }\nconst a: Readonly<Api> = { get: ${FN}, v: 1 };`, FN],
    ["a union with the interface", `interface Api { ${GET}; v: number }\nconst a: Api | null = { get: ${FN}, v: 1 };`, FN],
  ])("%s is covered", async (_, src, fn) => {
    expect(await covered(src)).toEqual([fn]);
  });

  test.each<[string, string, Record<string, string>?]>([
    ["a second literal", `${PLAIN}const b: Api = { get: ${FN}, v: 1 };`],
    ["a class that implements it", `${PLAIN}class C implements Api { v = 1; get(name: string): string { return name; } }`],
    ["a computed name", `${PLAIN}const k = "get" as const;\nconst b: Api = { [k]: ${FN}, v: 1 };`],
    ["an optional member", one("get?<T>(name: string): string", `get: ${FN}`)],
    ["a member of Partial<>", `interface Api { ${GET}; v: number }\nconst a: Partial<Api> = { get: ${FN}, v: 1 };`],
    ["an accessor", one("get get(): <T>(name: string) => string", `get: ${FN}`)],
    ["a method two declarations write", `${PLAIN}interface Api { get<T>(name: string): string }`],
    ["a property two declarations write", `${one("get: <T>(name: string) => string", `get: ${FN}`)}interface Api { get: <T>(name: string) => string }`],
    ["overloads", one(`${GET}; get<T, U>(name: string): string`, `get: ${FN}`)],
    ["a property with two signatures", one("get: { <T>(name: string): string; <T, U>(name: string): string }", `get: ${FN}`)],
    ["a type alias", `type Api = { ${GET}; v: number };\nconst a: Api = { get: ${FN}, v: 1 };`],
    ["a generic interface", `interface Api<X> { ${GET}; v: X }\nconst a: Api<number> = { get: ${FN}, v: 1 };`],
    ["a generic function", one("id<T>(x: T): T", "id: <T>(x: T) => x")],
    ["a function whose type parameters are the interface's", one("id<T>(x: T): T", "id: (x) => x")],
    ["a function value from elsewhere", `const f = ${FN};\n${one(GET, "get: f")}`],
    ["an async function", one("get<T>(name: string): Promise<string>", "get: async (name: string) => name")],
    ["a generator", one("get<T>(name: string): Generator<string>", "*get(name: string): Generator<string> { yield name; }")],
    ["a literal in a generic function", `interface Api { ${GET}; v: number }\nfunction mk<X>(x: X): Api { return { get: ${FN}, v: 1 }; }\nmk(1);`],
    ["a literal in a class expression", `interface Api { ${GET}; v: number }\nconst C = class { a: Api = { get: ${FN}, v: 1 }; };\nnew C();`],
    ["an interface of a package's declarations", `import type { Api } from "p";\nconst a: Api = { get: ${FN}, v: 1 };`, {
      "node_modules/p/package.json": '{"name":"p","version":"1.0.0","types":"index.d.ts","main":"index.js"}',
      "node_modules/p/index.js": "export {};\n",
      "node_modules/p/index.d.ts": `export interface Api { ${GET}; v: number }\n`,
    }],
  ])("%s is not", async (_, src, files) => {
    expect(await covered(src, files)).toEqual([]);
  });
});

/* The validator holds what the lowering promises, whoever made the module. */
describe("the IR validator", () => {
  type Node = { kind?: string; type?: IrExpr["type"] } & Record<string, unknown>;
  /** Every expression and function of `mod`, in order. */
  function nodes(mod: unknown): Node[] {
    const out: Node[] = [];
    const walk = (x: unknown): void => {
      if (typeof x !== "object" || x === null) return;
      if (!Array.isArray(x)) out.push(x as Node);
      for (const y of Object.values(x)) walk(y);
    };
    walk(mod);
    return out;
  }

  /** The module of a program with a closed slot, another function of the
   * same signature and a dynamic value, put through `change`. */
  async function errorsAfter(change: (mod: IrModule) => void): Promise<string[]> {
    const src = `${A}const other: ((n: string) => string)[] = [(n: string) => n + "?"];\nconst dyn: any = JSON.parse("1");\nconsole.log(a.get("k"), other[0]!("k"), dyn);\nexport {};\n`;
    return withProgram({ "main.ts": src }, (load) => {
      const { module, diagnostics } = lowerToIr(load.program, load.entry, load.moduleOrder, { dynamic: false });
      if (module === null) throw new Error(diagnostics.map((d) => d.message).join(" | "));
      const mod = deserializeModule(serializeModule(module));
      change(mod);
      return validateModule(mod).map((e) => e.message);
    });
  }

  const soleOf = (n: Node): string | undefined => (n.type?.kind === "func" ? n.type.sole : undefined);
  const closures = (mod: IrModule): Node[] => nodes(mod).filter((n) => n.kind === "closure");

  test("takes the module as it is", async () => {
    expect(await errorsAfter((mod) => {
      expect(closures(mod).filter((n) => soleOf(n) !== undefined)).toHaveLength(1);
    })).toEqual([]);
  });

  test("another function's closure in the slot", async () => {
    let name = "";
    expect(await errorsAfter((mod) => {
      const own = closures(mod).find((n) => soleOf(n) !== undefined)!;
      name = closures(mod).find((n) => soleOf(n) === undefined)!["fnName"] as string;
      own["fnName"] = name;
    })).toEqual([`in %init.0: closure ${name}: a closed slot takes only its own function`]);
  });

  test("the slot's function where its type is not named", async () => {
    let name = "";
    expect(await errorsAfter((mod) => {
      name = closures(mod).find((n) => soleOf(n) !== undefined)!["fnName"] as string;
      closures(mod).find((n) => soleOf(n) === undefined)!["fnName"] = name;
    })).toEqual([`in %init.0: closure ${name}: a closed slot takes only its own function`]);
  });

  test("a dynamic value checked into the slot's type", async () => {
    expect(await errorsAfter((mod) => {
      const read = nodes(mod).find((n) => n.kind === "recordGet" && soleOf(n) !== undefined)!;
      const value = structuredClone(nodes(mod).find((n) => n.kind === "varRef" && n.type?.kind === "dyn")!);
      const { type, loc } = read;
      for (const k of Object.keys(read)) delete read[k];
      Object.assign(read, { kind: "dynCheck", value, type, loc });
    })).toContain("in %init.0: dynCheck gives a closed slot's function type");
  });
});
