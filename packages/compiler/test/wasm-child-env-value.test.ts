/* A child given process.env reads the environment in the call, however the
 * value got to its options: the record itself says what it stands for
 * (child-options/env-mark.ts). A copy the program made does not.
 *
 * The options change the environment after `env` is evaluated, so a record
 * that lost the mark gives the child an older value and fails its row. */
import { everywhere, row } from "./child-order-rows.js";
import { defineRows, type Row } from "./u3u4-rows.js";

const RESET = `const reset = (): void => { process.env.A = "1"; process.env.B = "1"; };
reset();
const cwd = (): string => { process.env.A = "2"; delete process.env.B; return "/"; };
type E = Record<string, string | undefined>;
const other: E = { A: "other", PATH: process.env.PATH };
const yes = (): boolean => up() > 0;
const no = (): boolean => up() < 0;\n`;
/** `make`, then every way to start a child with `env: <env>` ahead of a cwd
 * that changes the environment. */
const reaches = (id: string, make: string, env: string, after = ""): Row => row(id, `${RESET}${make}\n${everywhere(`env: ${env}, cwd: cwd(),`)}${after}`);

// (spawn takes no piped stdio beside a spread or in a variable, by name: it
// inherits there, and comes last so that nothing prints beside it.)
const WAYS: Row[] = [
  reaches("W01 a variable", `const e = process.env;`, "e"),
  reaches("W02 a function parameter", `const same = (e: E): E => e;`, "same(process.env)"),
  reaches("W03 an object field", `const o = { env: process.env, x: 1 };`, "o.env"),
  reaches("W04 a class field", `class Conf { env = process.env; }
const conf = new Conf();`, "conf.env"),
  reaches("W05 an array element", `const a = [other, process.env];`, "a[1]"),
  reaches("W06 a closure", `const make = (e: E) => () => e;
const held = make(process.env);`, "held()"),
  reaches("W07 a function that answers its own record or process.env", `const vars = (own: boolean): E => { if (own) return { A: "own", PATH: process.env.PATH }; return process.env; };`, "vars(no())"),
  reaches("W08 its own record", `const vars = (own: boolean): E => { if (own) return { A: "own", PATH: process.env.PATH }; return process.env; };`, "vars(yes())"),
  reaches("W09 any, cast", `const e: any = process.env;`, "e as E"),
  reaches("W10 unknown, cast", `const e: unknown = process.env;`, "e as E"),
  reaches("W11 a method", `class Conf { vars() { return process.env; } }
const conf = new Conf();`, "conf.vars()"),
  reaches("W12 a call inside ?:", `const vars = () => process.env;`, "yes() ? vars() : other"),
  reaches("W13 a call inside ??", `const vars = () => process.env;
const none: E | undefined = n > 5 ? other : undefined;`, "none ?? vars()"),
  reaches("W14 parentheses in the body", `const vars = () => (process.env);`, "vars()"),
  reaches("W15 a function that calls another", `const vars = () => process.env;
const all = () => vars();`, "all()"),
  reaches("W16 a cast to Record<string, string>", "", "process.env as Record<string, string>"),
  reaches("W17 a getter", `const o = { get env() { return process.env; } };`, "o.env"),
  reaches("W18 a Map", `const m = new Map<string, E>([["e", process.env]]);`, `m.get("e")!`),
  reaches("W19 destructuring", `const { env } = { env: process.env };`, "env"),
  reaches("W20 a field that may be missing", `const o: { env?: E } = {};
o.env = process.env;`, "o.env!"),
  reaches("W21 a default parameter", `const vars = (e: E = process.env): E => e;`, "vars()"),
  reaches("W22 a variable set later", `let e: E = other;
e = process.env;`, "e"),
  reaches("W24 a rest parameter and a spread array", `const last = (...es: E[]): E => es[es.length - 1]!;
const list: E[] = [other, process.env];`, "last(...list)"),
  { ...reaches("W25 a namespace import", `import * as lib from "./lib.ts";`, "lib.vars()"), files: { "lib.ts": "export const vars = () => process.env;" } },
  row("W26 a promise", `${RESET}const vars = async (): Promise<E> => process.env;
const main = async (): Promise<void> => {
  const S = "echo $A-$B";
  console.log(execSync(S, { env: await vars(), cwd: cwd(), encoding: "utf8" }));
  reset();
  const { stdout } = await run("sh", ["-c", S], { env: await vars(), cwd: cwd() });
  console.log(stdout);
};
void main();`),
  row("W27 options in a variable", `${RESET}const S = "echo $A-$B";
const o = { env: process.env, encoding: "utf8" as const };
cwd();
console.log(execSync(S, o));
console.log(execFileSync("sh", ["-c", S], o));
const main = async (): Promise<void> => {
  const { stdout } = await run("sh", ["-c", S], { env: o.env });
  console.log(stdout);
  const so = { env: process.env, stdio: "inherit" as const };
  process.env.A = "3";
  spawn("sh", ["-c", S], so);
};
void main();`),
  row("W28 an ordinary spread (#873)", `${RESET}const extra: { timeout?: number } = { timeout: 600000 };
const hide: { windowsHide?: boolean } = { windowsHide: true };
const S = "echo $A-$B; pwd";
const main = async (): Promise<void> => {
  reset(); console.log(execSync(S, { ...extra, env: process.env, cwd: cwd(), encoding: "utf8" }));
  reset(); console.log(execFileSync("sh", ["-c", S], { ...extra, env: process.env, cwd: cwd(), encoding: "utf8" }));
  reset(); const { stdout } = await run("sh", ["-c", S], { ...extra, env: process.env, cwd: cwd() }); console.log(stdout);
  reset(); spawn("sh", ["-c", S], { ...hide, env: process.env, cwd: cwd(), stdio: "inherit" });
};
void main();`),
  row("W29 a spread that has the env", `${RESET}const extra = { env: process.env };
const S = "echo $A-$B; pwd";
console.log(execSync(S, { ...extra, cwd: cwd(), encoding: "utf8" }));
reset();
console.log(execFileSync("sh", ["-c", S], { ...extra, cwd: cwd(), encoding: "utf8" }));`),
  row("W30 an ordinary spread, and a Record a later option changes", `const extra: { timeout?: number } = { timeout: 600000 };
const hide: { windowsHide?: boolean } = { windowsHide: true };
const env: Record<string, string | undefined> = { A: "1", PATH: process.env.PATH! };
const cwd = (): string => { env.A = "" + (10 + up()); return "/"; };
const S = "echo $A";
const main = async (): Promise<void> => {
  console.log(execSync(S, { ...extra, env, cwd: cwd(), encoding: "utf8" }));
  console.log(execFileSync("sh", ["-c", S], { ...extra, env, cwd: cwd(), encoding: "utf8" }));
  const { stdout } = await run("sh", ["-c", S], { ...extra, env, cwd: cwd() }); console.log(stdout);
  spawn("sh", ["-c", S], { ...hide, env, cwd: cwd(), stdio: "inherit" });
};
void main();`),
  row("W31 no process.env among the children's, one elsewhere", `const env: Record<string, string> = { A: "1", PATH: process.env.PATH! };
const e = process.env;
console.log(typeof e.PATH, execSync("echo $A", { env, encoding: "utf8" }));`),
  row("W32 a Record under a cast, which a later option changes", `const rec: Record<string, string | undefined> = { A: "1", PATH: process.env.PATH };
const cwd = (): string => { rec.A = "" + (10 + up()); return "/"; };
const reset = (): void => { rec.A = "1"; };
${everywhere("env: rec as Record<string, string>, cwd: cwd(),")}`),
];

const NAMED: Row[] = [
  { ...row("R01 an env typed any", `const e: any = process.env;
console.log(execSync("echo $A", { env: e, encoding: "utf8" }));`), refused: /an env option of 'any' values/ },
  { ...row("R02 a cast kept in a variable, which S125 does not share", `const e = process.env as Record<string, string>;
const cwd = (): string => { process.env.A = "2"; e.B = "b"; return "/"; };
console.log(execSync("echo $A", { env: e, cwd: cwd(), encoding: "utf8" }));`), refused: /the slot would hold a COPY where JavaScript shares the object/ },
  { ...row("R03 an env that may be undefined, or is", `const none: Record<string, string> | undefined = n > 5 ? { A: "1" } : undefined;
console.log(execSync("echo $A", { env: none, encoding: "utf8" }));
console.log(execSync("echo $A", { env: undefined, encoding: "utf8" }));`), refused: /an env option of '.*undefined' values.*an env option of 'undefined' values/ },
  { ...row("R04 any out of a field, cast in place", `const o: { e: any } = { e: process.env };
console.log(execSync("echo $A", { env: o.e as Record<string, string | undefined>, encoding: "utf8" }));`), refused: /an env option of 'any' values/ },
  { ...reaches("R05 any out of a field, cast, where the program writes such records", `const o: { e: any } = { e: process.env };`, "o.e as E"), refused: /it would be a COPY where JavaScript shares the object/ },
];

const COPIES: Row[] = [
  reaches("C01 a spread", `const e = { ...process.env };`, "e"),
  reaches("C02 Object.assign", `const e: E = Object.assign({}, process.env);`, "e"),
  reaches("C03 structuredClone", `const e: E = structuredClone(process.env);`, "e"),
  reaches("C04 a spread in place", ``, "{ ...process.env }"),
  reaches("C05 a spread of an alias, taken before the change", `const e = process.env;
const c = { ...e };`, "c"),
  reaches("C06 Object.fromEntries", `const e: E = Object.fromEntries(Object.entries(process.env));`, "e"),
  reaches("C07 JSON", `const e: E = JSON.parse(JSON.stringify(process.env));`, "e"),
  reaches("C08 a loop", `const e: E = {};
for (const k of Object.keys(process.env)) e[k] = process.env[k];`, "e"),
  reaches("C10 a copy a function makes", `const copy = (e: E): E => ({ ...e });
const e = copy(process.env);`, "e"),
];

const S = `const S = "echo $A-$B-$C";
const sh = (env: E): string => execSync(S, { env, encoding: "utf8" }).trim();\n`;
const BETWEEN: Row[] = [
  row("B01 writes and deletes through it reach the environment", `${RESET}${S}const e = process.env;
e.A = "through";
delete e.B;
const k = "C";
e[k] = "c" + n;
console.log(sh(e), sh(process.env), process.env.A, process.env.B, process.env.C);
console.log(e.A, e.B, e.C, Object.keys(e).includes("C"), Object.keys(e).includes("B"));`),
  row("B02 a write through a parameter and a field", `${RESET}${S}const put = (e: E, k: string, v: string): void => { e[k] = v; };
put(process.env, "C", "p");
const o = { env: process.env };
o.env.A = "field";
console.log(sh(o.env), process.env.C, process.env.A);
const own: E = { PATH: process.env.PATH };
put(own, "C", "own");
console.log(sh(own), process.env.C);`),
  row("B03 a write through any", `${RESET}${S}const e: any = process.env;
e.A = "any";
e["C"] = "c";
console.log(sh(e), process.env.A, process.env.C);`),
  row("B04 process.env written after it was taken", `${RESET}${S}const e = process.env;
process.env.A = "later";
console.log(sh(e));
process.env.C = "c";
console.log(sh(e));`),
  row("B05 keys and iteration", `${RESET}${S}const e = process.env;
let has = 0;
for (const k in e) if (k === "A" || k === "B") has++;
for (const [k, v] of Object.entries(e)) if (k === "A") console.log(v);
console.log(has, Object.keys(e).includes("PATH"), sh(e));`),
  row("B06 equality of the same variable", `const e = process.env;
const f = e;
console.log(e === f, execSync("echo ok", { env: f, encoding: "utf8" }));`),
  row("B07 Object.assign onto it", `${RESET}${S}const e = process.env;
Object.assign(e, { A: "assigned", C: "c" });
console.log(sh(e), process.env.A, process.env.C);`),
  row("B08 two calls share one value", `${RESET}${S}const e = process.env;
console.log(sh(e));
process.env.A = "2";
console.log(sh(e), sh(e));
show(spawn("sh", ["-c", S], { env: e, stdio: ["ignore", "pipe", "pipe"], windowsHide: say("hide", true) }));`),
  row("B09 a value that is undefined, written through it", `${RESET}${S}const e = process.env;
const none: string | undefined = n > 5 ? "x" : undefined;
e.A = none;
console.log(sh(e), process.env.A);`),
  row("B10 a copy written stays out of the environment", `${RESET}${S}const e = { ...process.env };
e.A = "mine";
delete e.B;
console.log(sh(e), process.env.A, process.env.B);`),
  row("B11 the order of a write's operands", `${RESET}${S}const e = process.env;
const key = (): string => { console.log("key"); return "C"; };
const val = (): string => { console.log("val"); return "v"; };
const obj = (): E => { console.log("obj"); return e; };
obj()[key()] = val();
console.log(sh(e));`),
  row("B12 a write in a loop's step and in an expression", `${RESET}${S}const e = process.env;
for (let i = 0; i < 3; e.C = "s" + i, i++) n++;
const got = (e.A = "x");
console.log(sh(e), got, process.env.C);`),
  row("B13 ??= through it", `${RESET}${S}const e = process.env;
e.C ??= "first";
e.C ??= "second";
console.log(sh(e), process.env.C, process.env.A);`),
];

const EDGES: Row[] = [
  row("G01 an env that is empty, undefined or left out", `${RESET}const none: E | undefined = n > 5 ? process.env : undefined;
console.log(execSync("echo [$A]", { env: {}, cwd: cwd(), encoding: "utf8" }));
reset();
const o: { env?: E } = {};
if (none !== undefined) o.env = none;
console.log(execSync("echo [$A]", { ...o, cwd: cwd(), encoding: "utf8" }));
reset();
console.log(execSync("echo [$A]", { cwd: cwd(), encoding: "utf8" }));`),
  row("G02 an option that throws", `${RESET}const bad = (): string => { process.env.A = "thrown"; throw new Error("bad"); };
try { console.log(execSync("echo $A", { env: process.env, cwd: bad(), encoding: "utf8" })); } catch (e) { console.log((e as Error).message); }
console.log(execSync("echo $A", { env: process.env, encoding: "utf8" }));`),
  row("G03 an option that awaits", `${RESET}const wait = async (): Promise<string> => { await null; return cwd(); };
const vars = () => process.env;
const main = async (): Promise<void> => {
  console.log(execSync("echo $A-$B", { env: vars(), cwd: await wait(), encoding: "utf8" }));
  reset();
  const { stdout } = await run("sh", ["-c", "echo $A-$B"], { env: vars(), cwd: await wait() });
  console.log(stdout);
};
void main();`),
  row("G04 a change after the async call has begun does not show", `${RESET}const e = process.env;
const go = async (): Promise<void> => {
  const { stdout } = await run("sh", ["-c", "echo $A"], { env: e });
  console.log(stdout);
};
void go();
process.env.A = "late";`),
  row("G05 repeated calls in a loop", `${RESET}const vars = () => process.env;
for (let i = 0; i < 3; i++) console.log(execSync("echo $A", { env: vars(), timeout: (process.env.A = "i" + i, 600000), encoding: "utf8" }).trim());`),
  row("G06 spawnSync", `${RESET}console.log(spawnSync("sh", ["-c", 'test "$A" = 2'], { stdio: "ignore", timeout: (cwd(), 600000) }).status);`),
];

defineRows("process.env reaches a child's env", WAYS);
defineRows("an env that is refused by name", NAMED);
defineRows("a copy of process.env stays a copy", COPIES);
defineRows("process.env used before a child gets it", BETWEEN);
defineRows("a child's env, at the edges", EDGES);
