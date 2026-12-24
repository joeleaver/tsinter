/* process.env as one live record (wasm-env-live.test.ts), and names that
 * could get in its way: a class of the program's own called `env`, whose
 * methods are functions named `%env.<method>` beside the ones the compiler
 * makes for the record, and a variable's name that is undefined, which is
 * the text "undefined" as in Node. */
import { defineRows, type Row } from "./u3u4-rows.js";

const E = `type E = Record<string, string | undefined>;\nconst e: E = process.env;\n`;
const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, entry: "main.ts", src: `${src}\nexport {};`, ...more });
const env = (id: string, src: string, more: Partial<Row> = {}): Row => row(id, E + src, more);

/** What the compiler calls its own functions, and what it could. */
const METHODS = ["set", "unset", "put", "drop", "sync", "name", "atCall", "at", "raise", "fresh", "raw", "as", "given", "record", "made", "snapshot"];

const CLASS: Row[] = [
  env("C01 class env that reads and writes it", `class env { constructor(readonly vars: E) {} set(name: string, value: string): void { this.vars[name] = value; } get(name: string): string | undefined { return this.vars[name]; } has(name: string): boolean { return name in this.vars; } drop(name: string): void { delete this.vars[name]; } }
const v = new env(process.env); v.set("O", "c"); console.log(v.get("O"), v.has("O"), process.env.O, e.O); process.env.O = "d"; console.log(v.get("O")); v.drop("O"); console.log(v.get("O"), v.has("O"), process.env.O);`),
  env("C02 a method for each of the compiler's names", `class env { ${METHODS.map((m) => `${m}(k: string): string { return "${m} " + k + " " + e[k]; }`).join(" ")} }
const v = new env(); e.O = "c"; process.env.P = "p"; delete e.P; ${METHODS.map((m) => `console.log(v.${m}("O"), v.${m}("P"));`).join(" ")}`),
  env("C03 the same as static methods", `class env { ${METHODS.map((m) => `static ${m}(k: string): string { return "${m} " + k + " " + e[k]; }`).join(" ")} }
e.O = "c"; process.env.P = "p"; delete e.P; ${METHODS.map((m) => `console.log(env.${m}("O"), env.${m}("P"));`).join(" ")}`),
  env("C04 a subclass, with a parameter of another type, a freeze and a define", `class env { constructor(protected readonly o: E) {} set(k: string, v: string): string { this.o[k] = v; return "base"; } as(r: { readonly [n: string]: string | undefined }, k: string, n: number): string { return String(r[k]) + n; } raise(): void { try { Object.freeze(this.o); } catch (x) { console.log(String(x)); } } }
class sub extends env { override set(k: string, v: string): string { return "sub " + super.set(k, v + "!"); } put(k: string, value: string): void { Object.defineProperty(this.o, k, { value, writable: true, enumerable: true, configurable: true }); } }
const all: env[] = [new env(e), new sub(process.env), new env({ O: "own" })]; for (const x of all) { console.log(x.set("O", "c"), process.env.O, x.as(e, "O", 1)); x.raise(); }
new sub(e).put("O", "defined"); console.log(e.O, process.env.O, all[0]!.as(e, "O", 2));`),
  row("C05 class env in another module, and async methods", `import { env } from "./env.js"; const v = new env(process.env); v.set("O", "c"); console.log(process.env.O, v.name("O"));
const main = async (): Promise<void> => { console.log(await v.sync("O")); delete process.env.O; console.log(await v.sync("O")); }; void main();`, { files: { "env.ts": `export class env { constructor(readonly vars: Record<string, string | undefined>) {} set(k: string, v: string): void { this.vars[k] = v; } name(k: string): string { return "<" + this.vars[k] + ">"; } async sync(k: string): Promise<string | undefined> { await null; return this.vars[k]; } }` } }),
  row("C06 class env in a program that only reads", `class env { constructor(readonly vars: Record<string, string | undefined>) {} set(k: string): string { return "set " + k; } name(k: string): string { return String(this.vars[k]); } snapshot(): number { return 7; } }
const v = new env(process.env); console.log(v.set("O"), v.name("NONE"), v.snapshot());`),
  env("C07 class env gives a child its environment", `import { execSync } from "node:child_process";
class env { constructor(readonly vars: E) {} atCall(k: string, v: string): E { this.vars[k] = v; return this.vars; } given(k: string): string { return execSync("echo $" + k, { env: this.vars, timeout: (process.env[k] = "late", 5000) }).toString().trim(); } }
const v = new env(e); console.log(execSync("echo $O", { env: v.atCall("O", "c") }).toString().trim(), v.given("O"));`, { spawns: true }),
  env("C08 a namespace, an object and a function called env", `namespace env { export const set = (k: string): string => "ns " + e[k]; export class live { set(k: string): string { return "live " + e[k]; } } } e.O = "c"; console.log(env.set("O"), new env.live().set("O"));
const f = (): void => { const env = { set: (k: string, v: string): void => { e[k] = v; }, name: "n" }; env.set("O", "d"); console.log(process.env.O, env.name); }; f();`),
];

/** Names that TypeScript calls strings and that are undefined. */
const U = `${E}const a: string[] = ["O"]; const missing = a[3]!; const arg = process.argv[9]!;\n`;
const FULL = `{ value: "d", writable: true, enumerable: true, configurable: true }`;
const undef = (id: string, src: string): Row => row(id, U + src);
const UNDEFINED: Row[] = [
  undef("U01 a read through a union", `e.O = "c"; const f = (q: E | Record<string, number>, k: string): void => { console.log(q[k]); };
f(e, "O"); f(e, arg); f(e, missing); f({ a: 1 }, "a"); f({ a: 1 }, arg); process.env.P = "p"; f(process.env, "P"); f(process.env, arg); delete e.P; f(e, missing);`),
  row("U02 a read of a converted record", `type T = { B?: string; A?: string; [n: string]: string | undefined }; process.env.A = "1"; process.env.O = "c"; const a: ("A" | "B")[] = ["A"]; const s: string[] = ["O"];
function f(r: T, n: number): void { console.log(r[a[0]!], a[0]! in r, r[s[0]!], n); console.log(r[s[3]!], s[3]! in r, Object.hasOwn(r, s[3]!)); }
f(process.env as T, 0); f(process.env as T, (process.env.undefined = "u", 1)); f({ A: "own" }, 2); f({ undefined: "own" }, 3); f(process.env as T, (delete process.env.undefined, 4));`),
  undef("U03 other lookups", `const show = (): void => { console.log(e[missing], process.env[arg], arg in e, missing in process.env, Object.hasOwn(e, arg), e.hasOwnProperty(missing), e?.[arg], e[arg] ?? "none"); };
show(); process.env.undefined = "u"; show(); const c: E = { ...e, [missing]: "copy" }; console.log(c[arg], e[arg]); delete process.env[arg]; show();`),
  undef("U04 writes and deletes", `e[missing] = "1"; console.log(process.env.undefined, e.undefined); process.env[arg] = "2"; console.log(e.undefined, e[arg]); e[arg] += "3"; e[missing] ??= "no"; console.log(process.env.undefined);
delete e[arg]; console.log(process.env.undefined, "undefined" + Object.keys(e).includes("undefined")); Object.assign(e, { [missing]: "4" }); console.log(process.env.undefined); delete process.env[missing]; console.log(e[arg]); e[arg] ??= "5"; console.log(process.env[arg]);
e.A = missing; console.log(typeof process.env.A, e.A); process.env.B = arg; console.log(typeof e.B, e.B); Object.assign(e, { C: missing }); console.log(typeof e.C, process.env.C);`),
  undef("U05 through any", `const u: any = e; e.O = "c"; console.log(u[missing], arg in u, Object.hasOwn(u, arg), u.propertyIsEnumerable(missing), Object.getOwnPropertyDescriptor(u, arg)); u[arg] = "1"; console.log(process.env.undefined, u[missing], arg in u, u.hasOwnProperty(missing), e[arg]);`),
  undef("U06 Object.defineProperty, read back", `const shown = (): string[] => Object.keys(e).filter((n) => n === "undefined"); Object.defineProperty(e, missing, ${FULL}); console.log(e.undefined, process.env.undefined, e[missing], arg in e, shown());
Object.defineProperty(process.env, arg, { value: a[3], writable: true, enumerable: true, configurable: true }); console.log(typeof e.undefined, process.env[arg]); delete e[arg]; console.log(typeof e.undefined, shown());`),
  undef("U07 Object.defineProperty, not read back", `Object.defineProperty(e, arg, ${FULL}); Object.defineProperty(process.env, missing, ${FULL}); e.O = "c"; console.log(process.env.O, "done");`),
  undef("U08 Object.defineProperty without the attributes", `try { Object.defineProperty(e, arg, { value: "d" }); console.log("defined"); } catch (x) { const r = x as NodeJS.ErrnoException; console.log(r.name, r.code, r.message); } console.log(e.undefined, arg in e);`),
  undef("U09 Object.defineProperty on the program's own record", `const o: E = { O: "o" }; Object.defineProperty(o, arg, ${FULL}); console.log(o.undefined, o[missing], Object.keys(o).join(), e.undefined); Object.defineProperty(o, missing, { value: "h", enumerable: false, writable: false, configurable: false }); console.log(o[arg], Object.keys(o).join());
try { Object.defineProperty(o, arg, { value: "again" }); } catch (x) { console.log((x as Error).message); } const c: E = { ...e }; Object.defineProperty(c, arg, ${FULL}); console.log(c.undefined, e.undefined, process.env.undefined);`),
  row("U10 a program that only reads", `const a: string[] = ["NONE"]; const arg = process.argv[9]!; console.log(process.env[arg], process.env[a[3]!] ?? "none", process.env[a[0]!], arg in process.env, Object.hasOwn(process.env, a[3]!)); if (process.env[a[3]!] === undefined) console.log("unset");`),
  row("U11 a program that only writes", `const arg = process.argv[9]!; process.env[arg] = "1"; console.log(process.env[arg], process.env.undefined); delete process.env[arg]; console.log(process.env.undefined); process.env.A = arg; console.log(typeof process.env.A);`),
  row("U12 a name typed as one of the declared ones", `type T = { B?: string; A?: string; [n: string]: string | undefined }; process.env.A = "1"; process.env.undefined = "u"; const a: ("A" | "B")[] = ["A"];
function f(r: T): void { console.log(r[a[0]!], a[0]! in r); console.log(r[a[3]!]); } f(process.env as T);`),
];

defineRows("process.env beside a class called env", CLASS);
defineRows("process.env asked for an undefined name", UNDEFINED);
