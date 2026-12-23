/* The `input` of execSync and execFileSync where TypeScript says undefined,
 * or a value that may be: the child gets what a variable holds when the call
 * is reached (GH #720), child-options/input.ts. Any other operand whose type
 * is undefined is not evaluated (SEMANTICS.md S168). */
import { row } from "./child-order-rows.js";
import { defineRows, type Row } from "./u3u4-rows.js";

/** `make`, then both calls with `input: <input>`. */
const fed = (id: string, make: string, input: string): Row => row(id, `${make}
console.log(execSync("cat; echo .", { input: ${input}, encoding: "utf8" }), n);
console.log(execFileSync("sh", ["-c", "cat; echo ."], { input: ${input}, encoding: "utf8" }), n);`);
const B = `let b: string | undefined = undefined;
const put = (v: string | undefined): void => { b = v; };
put("fed");`;

const KINDS = ["URL", "RegExp", "bigint", "(() => void)", "Map<string, number>", "number[]"];
const INPUT: Row[] = [
  fed("J05 satisfies undefined", B, "b satisfies undefined"),
  fed("J06 as undefined", B, "b as undefined"),
  fed("J07 an empty input", `${B}\nput("");`, "b"),
  fed("J13 a call that may give undefined", `const get = (): string | undefined => (up() % 2 === 0 ? "even" : undefined);`, "get()"),
  fed("J14 a getter that may give undefined", `const o = { get i(): string | undefined { return up() % 2 === 0 ? "even" : undefined; } };`, "o.i"),
  fed("J15 ?? of calls", `const get = (): string | undefined => { up(); return undefined; };`, `get() ?? "or " + up()`),
  fed("J16 the literal undefined", "", "undefined"),
  fed("J24 a variable that could hold bytes, and holds text", `let b: Buffer | string | undefined = undefined;
const put = (): void => { b = "text"; };
put();`, "b"),
  fed("J25 a variable that could hold bytes, and holds none", `let b: Buffer | string | undefined = undefined;
const put = (): void => { b = Buffer.alloc(0); };
put();`, "b"),
  ...KINDS.map((type, i) => row(`K${i + 1} text or undefined where the type also allows a ${type}`, `type V = string | undefined | ${type};
const get = (): V => (up() % 2 === 0 ? undefined : "text" + n);
for (const v of [get(), get()]) {
  // @ts-ignore no such input
  console.log(execSync("cat; echo .", { input: v, encoding: "utf8" }));
}
let b: V = undefined;
const put = (): void => { b = get(); };
put();
console.log(execFileSync("sh", ["-c", "cat; echo ."], { input: b, encoding: "utf8" }));`)),
  row("K7 an input that may be null", `const get = (v: string | null | undefined): string | null | undefined => (n > 5 ? "x" : v);
for (const v of ["text", "", null, undefined]) {
  const i = get(v);
  // @ts-ignore no such input
  console.log(execSync("cat; echo .", { input: i, encoding: "utf8" }));
}`),
  { ...row("K9 an operand that is undefined by its type is not evaluated", `const none = (): undefined => { eval("1"); return undefined; };
console.log(execSync("cat; echo .", { input: none(), cwd: root(up() > 0), encoding: "utf8" }));
console.log(execFileSync("sh", ["-c", "cat; echo ."], { input: none(), encoding: "utf8" }));`), skips: ["none()"] },
  row("J20 with a spread and later options", `${B}
const extra: { timeout?: number } = { timeout: 600000 };
console.log(execSync("cat; echo .", { ...extra, input: b, encoding: "utf8" }));
console.log(execFileSync("sh", ["-c", "cat; echo ."], { ...extra, input: b, encoding: "utf8" }));
const cwd = (): string => { b = "late"; return "/"; };
console.log(execSync("cat; echo .", { input: b, cwd: cwd(), encoding: "utf8" }));`),
];

defineRows("an input that may be undefined", INPUT);
