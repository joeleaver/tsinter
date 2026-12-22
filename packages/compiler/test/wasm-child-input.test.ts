/* The `input` of execSync and execFileSync where TypeScript says undefined,
 * or a value that may be: the child gets what the operand gives when it is
 * evaluated (GH #720), child-options/input.ts. */
import { row } from "./child-order-rows.js";
import { defineRows, type Row } from "./u3u4-rows.js";

/** `make`, then both calls with `input: <input>`. */
const fed = (id: string, make: string, input: string): Row => row(id, `${make}
console.log(execSync("cat; echo .", { input: ${input}, encoding: "utf8" }), n);
console.log(execFileSync("sh", ["-c", "cat; echo ."], { input: ${input}, encoding: "utf8" }), n);`);
const B = `let b: string | undefined = undefined;
const put = (v: string | undefined): void => { b = v; };
put("fed");`;

const INPUT: Row[] = [
  fed("J01 ?:", B, "process.argv.length > 0 ? b : undefined"),
  fed("J02 ??", B, "b ?? undefined"),
  fed("J03 an array element", `const a: (string | undefined)[] = ["x"];
a[0] = undefined;
const put = (): void => { a[0] = "fed"; };
put();`, "a[0]"),
  fed("J04 an element by name", `const o: { [k: string]: string | undefined } = {};
o["k"] = undefined;
const put = (): void => { o["k"] = "fed"; };
put();`, `o["k"]`),
  fed("J05 satisfies undefined", B, "b satisfies undefined"),
  fed("J06 as undefined", B, "b as undefined"),
  fed("J07 an empty input", `${B}\nput("");`, "b"),
  fed("J08 an empty input through ??", `${B}\nput("");`, `b ?? "other"`),
  fed("J09 an empty input through ||", `${B}\nput("");`, `b || "other"`),
  fed("J10 &&", B, `b && undefined`),
  fed("J11 a sequence", B, "(up(), b)"),
  fed("J12 ?: with effects in both arms", `const none = (): undefined => { up(); return undefined; };`, "n > 0 ? none() : (up(), undefined)"),
  fed("J13 a call that may give undefined", `const get = (): string | undefined => (up() % 2 === 0 ? "even" : undefined);`, "get()"),
  fed("J14 a getter that may give undefined", `const o = { get i(): string | undefined { return up() % 2 === 0 ? "even" : undefined; } };`, "o.i"),
  fed("J15 ?? of calls", `const get = (): string | undefined => { up(); return undefined; };`, `get() ?? "or " + up()`),
  fed("J16 the literal undefined, and void", "", "undefined"),
  fed("J17 void with an effect", "", "void up()"),
  fed("J18 a class field", `class C { i: string | undefined = undefined; fill(): void { this.i = "fed"; } }
const c = new C();
c.i = undefined;
c.fill();`, "c.i"),
  fed("J19 nested choices", B, "n > 5 ? undefined : (n > 5 ? undefined : b) ?? undefined"),
  fed("J21 nested choices of no input, each arm's effects once", `const none = (tag: string): undefined => { up(); console.log(tag); return undefined; };`,
    `(say("a", n) > 100 ? none("b") : n % 2 === 0 ? (up(), none("c")) : (none("d"), undefined))`),
  fed("J22 ?? of no input on both sides", `const none = (tag: string): undefined => { up(); console.log(tag); return undefined; };`, `none("a") ?? (none("b"), none("c"))`),
  fed("J23 effects beside an input that is there", `${B}
const none = (tag: string): undefined => { up(); console.log(tag); return undefined; };`, `(none("a"), n > 100 ? none("b") : (say("c", 0), b)) ?? none("d")`),
  fed("J24 a variable that could hold bytes, and holds text", `let b: Buffer | string | undefined = undefined;
const put = (): void => { b = "text"; };
put();`, "b"),
  { ...row("J25 a variable that holds bytes stops by name", `let b: Buffer | string | undefined = undefined;
const put = (): void => { b = Buffer.from("bytes"); };
put();
console.log("before");
console.log(execSync("cat", { input: b, encoding: "utf8" }));`), fence: { text: /execSync with an input that is not a string/, stdout: "before\n" } },
  row("J20 with a spread and later options", `${B}
const extra: { timeout?: number } = { timeout: 600000 };
console.log(execSync("cat; echo .", { ...extra, input: b, encoding: "utf8" }));
console.log(execFileSync("sh", ["-c", "cat; echo ."], { ...extra, input: b, encoding: "utf8" }));
const cwd = (): string => { b = "late"; return "/"; };
console.log(execSync("cat; echo .", { input: b ?? undefined, cwd: cwd(), encoding: "utf8" }));`),
];

defineRows("an input that may be undefined", INPUT);
