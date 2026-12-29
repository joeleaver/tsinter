/* An overloaded function held by an object literal that is built for no
 * declared type (GH #1138, SEMANTICS.md S173; types/sole-member.ts
 * literalMember), and what a program refused in the last step says of it
 * (lowering/last-step.ts). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const overloaded = (name: string, x: string, t: string): string => `function ${name}(f: "x"): number;
function ${name}(f: "t"): string;
function ${name}(f: string): number | string { return f === "x" ? ${x} : "${t}"; }
`;
const GET = overloaded("get", "1", "s");
const TWO = GET + overloaded("got", "2", "o");
const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};`, ...more });

const MATCH: Row[] = [
  row("forms", `${GET}const a = { get }, b = { get: get, v: 1 }, c = { get read() { return get; } };
console.log(a.get("x"), a.get("t"), b.get("x"), b.v, c.read("t"), Object.keys(c).join());
console.log(a.get === get, a.get === b.get, c.read === a.get);`),
  row("places", `${GET}const make = () => ({ get, n: 1 });
const h = { in: { get } };
const list = [{ get }, { get }];
class K { api = { get }; run(): number { return this.api.get("x"); } }
console.log(make().get("x"), h.in.get("t"), list.map((o) => o.get("t")).join(), new K().run(), make().get === h.in.get);`),
  row("spread", `${GET}const a = { get, n: 1 };
const c = { ...a };
console.log(c.get("x"), c.n, c.get === a.get);`),
  row("written-in-a-loop", `${GET}const h = { get, i: -1 };
const list: (typeof h)[] = [];
for (let i = 0; i < 3; i++) { list.push({ get, i }); h.get = list[i]!.get; h.i = i; }
console.log(list.map((o) => o.get("x") + o.i).join(), h.get("t"), h.i, h.get === get);`),
  row("two-names", `${GET}const again = get;
const a = { get }, b = { get: again };
console.log(a.get("x"), b.get("t"), a.get === b.get);`),
  row("beside-an-interface", `${GET}interface Api { read(f: "x"): number; read(f: "t"): string }
const api: Api = { read: get };
const h = { get };
console.log(api.read("x"), h.get("t"), h.get === api.read);`),
  { id: "files", src: `import dflt, { fetchIt, lib } from "./lib.ts";
const mine = { fetchIt };
console.log(lib.get("x"), dflt.get("t"), mine.fetchIt("x"), mine.fetchIt === lib.get);`, files: {
    "lib.ts": `export ${GET.replaceAll("\nfunction", "\nexport function")}export { get as fetchIt };\nexport const lib = { get };\nexport default { get };\n`,
    "tsconfig.json": `{"compilerOptions":{"strict":true,"allowImportingTsExtensions":true,"noEmit":true,"target":"es2022","module":"esnext","moduleResolution":"bundler"}}`,
  } },
  // The arguments and a callback's result are those of the function, not of
  // the overload.
  row("arguments", `function on(cb: () => void, to: string[]): number;
function on(cb: () => void, to: string[], n: number): string;
function on(cb: () => unknown, to: string[], n?: number): number | string { to.push(typeof cb()); return n === undefined ? to.length : "n" + n; }
const h = { on };
const to: string[] = [];
console.log(h.on(() => 5, to), h.on(() => { console.log("in"); }, to, 2), to.join());`),
  // Built before there were such slots, by the interface's: `p` has none,
  // though a literal that is never lowered holds it.
  row("never-lowered", `${GET}interface Api { read(f: "x"): number; read(f: "t"): string }
const api: Api = { read: get };
function p(cb: () => void): number;
function p(cb: () => void, n: number): string;
function p(cb: () => void, n?: number): number | string { cb(); return n === undefined ? 1 : "n"; }
function dead<T>(t: T): unknown { const h = { p, t }; return h.p(() => {}); }
console.log(api.read("x"), p(() => {}), p(() => {}, 2));`),
];

/** The diagnostics are the plain lowering's, the first one's hint tells what
 * the last step was refused for. */
const refused = (id: string, src: string, hint: RegExp): Row => row(id, src, { refuses: /SC2009/, refusesText: /does(?: not)? compile/, refusesHint: hint });
const OTHER = /the overloaded member could compile, but with it main\.ts:\d+ is refused: SC1090 (?:the function 'got'|a function not known to be it) in a slot that holds only the overloaded function 'get'/;
const REFUSES: Row[] = [
  refused("two-functions-written", `${TWO}const h = { get: get };\nh.get = got;\nconsole.log(h.get("x"));`, OTHER),
  refused("two-functions-either", `${TWO}const h = process.argv.length > 90 ? { get: get } : { get: got };\nconsole.log(h.get("x"));`, OTHER),
  refused("two-functions-listed", `${TWO}const l = [{ get: get }, { get: got }];\nconsole.log(l.map((o) => o.get("x")).join());`, OTHER),
  refused("two-functions-passed", `${TWO}const a = { get: get }, b = { get: got };\nconst use = (o: typeof a): number => o.get("x");\nconsole.log(use(a), use(b));`, OTHER),
  // What is wrong with the program is not the member.
  refused("the-real-reason", `${GET}declare global { var api: { get: typeof get; readonly v: number } }
const lib = { get, get v() { return 1; } };
Object.assign(globalThis, { api: lib });
console.log(api.get("x"));`, /the overloaded member could compile, but with it main\.ts:6 is refused: SC1090 .*S115/),
  refused("the-real-reason-of-an-interface", `interface Api { get(f: "x"): number; get(f: "t"): string; readonly v: number }
${GET}declare global { var api: Api }
const lib: Api = { get, get v() { return 1; } };
Object.assign(globalThis, { api: lib });
console.log(lib.get("x"));`, /the interface member could compile, but with it main\.ts:7 is refused: SC1090 .*S115/),
];

describe.each(["wasm", "wasm-native"] as const)("an overloaded function in a literal of its own type (%s)", (backend) => {
  test.concurrent.each(MATCH)("$id", async (r) => check(r, backend));
  test.concurrent.each(REFUSES)("refused: $id", async (r) => check(r, backend));
});
