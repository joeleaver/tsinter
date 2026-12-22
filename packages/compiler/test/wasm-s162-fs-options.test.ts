/* An fs or readline option's TYPE is not its value (SEMANTICS.md S162 item
 * 8, GH #722, builtins/option-guards.ts). An encoding typed "utf8", a
 * `flag` typed "wx", `withFileTypes` typed `true`, fs/promises open's
 * flags typed "r" or createInterface's `terminal` typed `false` may hold
 * another value by the time the call runs; before #722 each site lowered
 * the type's value, and most never evaluated the argument. Each row, on
 * both WasmGC lanes with the narrowing overlay off and on:
 *
 *   right   equals Node: a held value the site lowers the same way (a
 *           UTF-8 name in any letter case, a flag of the same disposition,
 *           the literal itself held by a `let`) runs, every operand
 *           evaluated once in Node's order;
 *   stop    any other held value stops by name before the call, after
 *           evaluating every operand in Node's order;
 *   held    GH #839: an operand or guarded option a later option
 *           reassigns, directly or through a function it calls, is used
 *           as it was at its own place: a match overwritten runs, a
 *           mismatch overwritten stops;
 *   loose   undefined and null run where Node takes the default the site
 *           lowers (writes, readdirSync's encoding, open typed "r"), and a
 *           boolean option is read by its truth;
 *   bytes   arguments the text proves keep develop's code: the same binary
 *           as the literal, with no stop in it; an unproven one has one.
 * The wasm lane's test host reads no stdin and performs no fs operation
 * (`stdinCall` and `fsCall` are loud by design): there the right rows are
 * built only; the stop rows fire before any such operation and run on
 * both lanes. Files are
 * written only under a directory the program makes with mkdtempSync and
 * removes; a stop row's call names a path under a directory that does not
 * exist, so Node's ENOENT is caught and nothing is written. */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** `as<'utf8'>(v)` answers v while its type says 'utf8': a cast the type
 * checker takes on trust. */
const AS = "const as = <K extends string>(v: string): K => v as K;";
/** The same for a boolean. */
const ASB = "const asB = <B extends boolean>(v: boolean): B => v as B;";
/** `stale(v)` answers v while its type says 'utf8': a write through a
 * looser alias of the array the value comes from (the issue's kind). */
const STALE = `const set = <T>(o: T[], v: T): void => { o[0] = v; }; const sl: 'utf8'[] = ['utf8'];
const stale = (v: string): 'utf8' => { set<string>(sl, v); return sl[0]!; };`;
/** Prints a tag as it evaluates an operand: Node's order. */
const SAY = "const say = <T>(tag: string, v: T): T => { console.log(tag); return v; };";
const FS = `import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { open, readFile, writeFile } from "node:fs/promises";
import * as readline from "node:readline";
import { join } from "node:path";
import { tmpdir } from "node:os";
${AS}\n${ASB}\n${STALE}\n${SAY}
const NO = "/nonexistent-s162-fs-options/f";`;
/** The FS preamble's line count: a stop row's line is FS_LINES + its own. */
const FS_LINES = FS.split("\n").length;

const RIGHT: { id: string; src: string }[] = [
  // GH #722's kind: an encoding typed "utf8" holding another spelling of UTF-8, at every encoding site
  { id: "utf8-spellings", src: `${FS}
const dir = mkdtempSync(join(tmpdir(), "s162-fs-"));
writeFileSync(join(dir, "a"), "alpha", say("bare", as<"utf8">("UTF-8")));
writeFileSync(join(dir, "b"), "beta", { encoding: say("member", stale("Utf8")), mode: say("mode", 0o644) });
writeFileSync(join(dir, "c"), "gamma", { encoding: as<"utf-8">("utf8") });
writeFileSync(join(dir, "f"), "phi", as<"utf8">("")); writeFileSync(join(dir, "g"), "psi", { encoding: stale("") });
console.log(readFileSync(join(dir, "a"), as<"utf8">("utf-8")), readFileSync(join(dir, "b"), stale("UTF8")), readFileSync(join(dir, "c"), "utf8"));
console.log(readFileSync(join(dir, "f"), "utf8"), readFileSync(join(dir, "g"), "utf8"));
console.log(readdirSync(dir, { withFileTypes: true, encoding: as<"utf8">("UTF-8") }).map((d) => d.name).join(","));
console.log(readdirSync(dir, { withFileTypes: true, encoding: as<"utf8">("") }).length);
async function main(): Promise<void> {
  await writeFile(join(dir, "d"), "delta", say("fsp bare", as<"utf8">("utf-8")));
  await writeFile(join(dir, "e"), "eps", { encoding: say("fsp member", as<"utf8">("UTF8")), mode: 0o600 });
  await writeFile(join(dir, "h"), "eta", as<"utf8">(""));
  console.log(await readFile(join(dir, "d"), as<"utf8">("UTF-8")), await readFile(join(dir, "e"), stale("utf-8")));
  rmSync(dir, { recursive: true });
}
void main();` },
  // a flag holding the same disposition under another spelling ('xw' is 'wx'), and a `let` holding its literal
  { id: "flags", src: `${FS}
const dir = mkdtempSync(join(tmpdir(), "s162-fs-"));
let w: "w" = "w"; w = "w";
writeFileSync(join(dir, "a"), "one", { flag: w });
writeFileSync(join(dir, "a"), "two", { flag: w, mode: 0o600 });
writeFileSync(join(dir, "x"), "x", { flag: say("flag", as<"wx">("xw")) });
try { writeFileSync(join(dir, "x"), "y", { flag: as<"wx">("xw") }); } catch (e) { console.log("again", (e as NodeJS.ErrnoException).code); }
console.log(readFileSync(join(dir, "a"), "utf8"), readFileSync(join(dir, "x"), "utf8"));
async function main(): Promise<void> {
  await writeFile(join(dir, "p"), "p", { flag: say("fsp flag", as<"wx">("xw")) });
  await writeFile(join(dir, "p"), "q", { flag: as<"wx">("xw") }).catch((e) => console.log("fsp again", (e as NodeJS.ErrnoException).code));
  const h = await open(join(dir, "p"), say("open flags", as<"r">("r")));
  console.log(await h.readFile("utf8"));
  await h.close();
  await open(join(dir, "p"), as<"wx">("xw")).catch((e) => console.log("open again", (e as NodeJS.ErrnoException).code));
  rmSync(dir, { recursive: true });
}
void main();` },
  // readdirSync's withFileTypes held true by a `let`; every operand once, in order
  { id: "readdir-order", src: `${FS}
const dir = mkdtempSync(join(tmpdir(), "s162-fs-"));
writeFileSync(join(dir, "f"), "f");
let yes: true = true; yes = true;
const rows = readdirSync(say("path", dir), { encoding: say("enc", as<"utf8">("utf-8")), withFileTypes: say("types", yes) });
console.log(rows.map((d) => d.name + ":" + d.isFile()).join(","));
writeFileSync(say("p", join(dir, "g")), say("d", "g"), { encoding: say("e", stale("utf-8")), mode: say("m", 0o600) });
console.log(readFileSync(say("rp", join(dir, "g")), say("re", stale("UTF-8"))));
rmSync(dir, { recursive: true });` },
  // createInterface's terminal held false by a `let`, in property order
  { id: "readline-terminal", src: `${FS}
let t: false = false; t = false;
const rl = readline.createInterface({ input: process.stdin, terminal: say("terminal", t), crlfDelay: say("delay", 100) });
rl.on("close", () => console.log("closed"));
console.log("made");` },
];

/** The fs preamble and what the HELD rows share: a directory holding `a`
 * and `b`, and what the directory holds. */
const HELD = `${FS.replace("import { mkdtempSync,", "import { closeSync, mkdirSync, mkdtempSync, openSync,")}
const dir = mkdtempSync(join(tmpdir(), "s162-fs-")); const at = (f: string): string => join(dir, f);
writeFileSync(at("a"), "A"); writeFileSync(at("b"), "B");
const done = (): void => { console.log(readdirSync(dir).sort().map((f) => f + "=" + readFileSync(at(f), "utf8")).join(";")); rmSync(dir, { recursive: true }); };`;

/** GH #839: a later option reassigns an operand, itself (`direct`) or
 * through a function it calls (`called`); the call takes the operand as it
 * was at its own place. A path and data are concatenations where the site
 * checks a plain variable for undefined (checkedStrParam), which already
 * held it. */
const HELD_RIGHT: { id: string; src: string }[] = [
  { id: "write-path-data-direct", src: `let p = "/a"; let d = "one"; writeFileSync(dir + p, d + "!", { encoding: ((p = "/b"), (d = "two"), as<"utf8">("utf-8")) }); done();` },
  { id: "write-path-data-called", src: `let p = "/a"; let d = "one"; const b = (): "utf8" => { p = "/b"; d = "two"; return as("utf-8"); }; writeFileSync(dir + p, d + "!", b()); done();` },
  { id: "write-path-param", src: `const w = (p: string): void => { writeFileSync(dir + p, "one", { flag: ((p = "/b"), as<"w">("w")) }); }; w("/a"); done();` },
  { id: "write-path-property", src: `const o = { p: "/a" }; const b = (): "w" => { o.p = "/b"; return as("w"); }; writeFileSync(dir + o.p, "one", { flag: b() }); done();` },
  { id: "write-mode-direct", src: `let m = 0o600; writeFileSync(at("n"), "n", { mode: m, flag: ((m = -1), as<"w">("w")) }); done();` },
  { id: "write-mode-called", src: `let m = 0o600; const b = (): "wx" => { m = -1; return as("wx"); }; writeFileSync(at("n"), "n", { mode: m, flag: b() }); done();` },
  { id: "read-path-direct", src: `let p = "/a"; console.log(readFileSync(dir + p, ((p = "/b"), as<"utf8">("utf8")))); done();` },
  { id: "read-path-called", src: `let p = "/a"; const b = (): "utf8" => { p = "/b"; return as("utf8"); }; console.log(readFileSync(dir + p, b())); done();` },
  { id: "read-fd-direct", src: `const fa = openSync(at("a"), "r"); const fb = openSync(at("b"), "r"); let fd = fa; console.log(readFileSync(fd, ((fd = fb), as<"utf8">("utf8")))); closeSync(fa); closeSync(fb); done();` },
  { id: "read-fd-called", src: `const fa = openSync(at("a"), "r"); const fb = openSync(at("b"), "r"); let fd = fa; const b = (): "utf8" => { fd = fb; return as("utf8"); }; console.log(readFileSync(fd, b())); closeSync(fa); closeSync(fb); done();` },
  { id: "readdir-path-direct", src: `mkdirSync(at("s")); let p = dir; console.log(readdirSync(p, { withFileTypes: ((p = at("s")), asB<true>(true)) }).length); rmSync(at("s"), { recursive: true }); done();` },
  { id: "readdir-path-called", src: `mkdirSync(at("s")); let p = dir; const b = (): true => { p = at("s"); return asB(true); }; console.log(readdirSync(p, { withFileTypes: b() }).length); rmSync(at("s"), { recursive: true }); done();` },
  { id: "fsp-write-direct", src: `let p = at("a"); let d = "one"; let m = 0o600; writeFile(p, d, { mode: m, encoding: ((p = at("b")), (d = "two"), (m = -1), as<"utf8">("utf8")) }).then(done);` },
  { id: "fsp-write-called", src: `let p = "/a"; let d = "one"; const b = (): "utf8" => { p = "/b"; d = "two"; return as("utf8"); }; writeFile(dir + p, d + "!", b()).then(done);` },
  { id: "fsp-read-direct", src: `let p = at("a"); readFile(p, ((p = at("b")), as<"utf8">("utf8"))).then((t) => { console.log(t); done(); });` },
  { id: "fsp-read-called", src: `let p = at("a"); const b = (): "utf8" => { p = at("b"); return as("utf8"); }; readFile(p, b()).then((t) => { console.log(t); done(); });` },
  // the length of a tuple an array resizes (SEMANTICS.md S164)
  { id: "write-tuple-length", src: `const t: [number, number] = [1, 2]; const l: number[] = t; writeFileSync(dir + "/n" + t.length, t.length + "!", { mode: 0o600 * (5 - 2 * t.length), encoding: (l.push(3), as<"utf8">("utf-8")) }); writeFileSync(dir + "/n" + t.length, -t.length + "!", (l.pop(), as<"utf8">("utf-8"))); done();` },
  // the review's program: open(p, b()) truncated the wrong file
  { id: "open-path-direct", src: `let p = at("a"); open(p, ((p = at("b")), as<"w">("w"))).then(async (h) => { await h.close(); done(); });` },
  { id: "open-path-called", src: `let p = at("a"); const b = (): "w" => { p = at("b"); return as("w"); }; open(p, b()).then(async (h) => { await h.close(); done(); });` },
  // the guarded option itself: it holds its literal at its place, and a later option writes another value
  { id: "encoding-direct", src: `let e: "utf8" = "utf8"; writeFileSync(at("a"), "one", { encoding: e, mode: ((e = as("latin1")), 0o600) }); done();` },
  { id: "encoding-called", src: `let e: "utf8" = "utf8"; const b = (): number => { e = as("latin1"); return 0o600; }; writeFileSync(at("a"), "one", { encoding: e, mode: b() }); done();` },
  { id: "flag-direct", src: `let f: "w" = "w"; writeFileSync(at("a"), "one", { flag: f, mode: ((f = as("a")), 0o600) }); done();` },
  { id: "flag-called", src: `let f: "w" = "w"; const b = (): number => { f = as("a"); return 0o600; }; writeFile(at("a"), "one", { flag: f, mode: b() }).then(done);` },
  { id: "types-direct", src: `let y: true = true; console.log(readdirSync(dir, { withFileTypes: y, encoding: ((y = asB(false)), as<"utf8">("utf8")) }).length); done();` },
  { id: "types-called", src: `let y: true = true; const b = (): "utf8" => { y = asB(false); return as("utf8"); }; console.log(readdirSync(dir, { withFileTypes: y, encoding: b() }).length); done();` },
  { id: "terminal-direct", src: `let t: false = false; readline.createInterface({ input: process.stdin, terminal: t, crlfDelay: ((t = asB(true)), 100) }).on("close", done);` },
  { id: "terminal-called", src: `let t: false = false; const b = (): number => { t = asB(true); return 100; }; readline.createInterface({ input: process.stdin, terminal: t, crlfDelay: b() }).on("close", done);` },
];

/** A value Node reads as the default, or by its truth, at a site that
 * lowers that. */
const LOOSE_RIGHT: { id: string; src: string }[] = [
  { id: "undefined-write", src: `const o: { e?: "utf8"; w?: "w" } = {}; writeFileSync(at("a"), "1", o.e!); writeFileSync(at("b"), "2", { encoding: o.e!, flag: o.w! }); const none: "utf8"[] = []; writeFileSync(at("c"), "3", none[0]!); done();` },
  { id: "undefined-fsp-write", src: `const o: { e?: "utf8"; w?: "w" } = {}; writeFile(at("a"), "1", o.e!).then(() => writeFile(at("b"), "2", { encoding: o.e!, flag: o.w!, mode: 0o600 })).then(done);` },
  { id: "undefined-readdir-open", src: `const o: { e?: "utf8"; r?: "r" } = {}; console.log(readdirSync(dir, { withFileTypes: true, encoding: o.e! }).length); open(at("a"), o.r!).then(async (h) => { console.log(await h.readFile("utf8")); await h.close(); done(); });` },
  { id: "null-write", src: `const o: { e: "utf8" | null; w: "w" | null } = { e: null, w: null }; writeFileSync(at("a"), "1", o.e!); writeFileSync(at("b"), "2", { encoding: o.e as "utf8", flag: o.w! }); done();` },
  { id: "null-fsp-write", src: `const o: { e: "utf8" | null; w: "w" | null } = { e: null, w: null }; writeFile(at("a"), "1", o.e!).then(() => writeFile(at("b"), "2", { encoding: o.e!, flag: o.w!, mode: 0o600 })).then(done);` },
  { id: "null-readdir-open", src: `const o: { e: "utf8" | null; r: "r" | null } = { e: null, r: null }; console.log(readdirSync(dir, { withFileTypes: true, encoding: o.e! }).length); open(at("a"), o.r!).then(async (h) => { console.log(await h.readFile("utf8")); await h.close(); done(); });` },
  { id: "null-dynamic", src: `const t = JSON.parse('{"e":null}'); writeFileSync(at("a"), "1", t.e as "utf8"); writeFileSync(at("b"), "2", { encoding: t.none as "utf8", flag: t.e as "w" }); done();` },
  { id: "empty-flag", src: `writeFileSync(at("a"), "1", { flag: as<"w">("") }); writeFile(at("b"), "2", { flag: as<"w">("") }).then(done);` },
  { id: "truthy-types", src: `const o: { t: true | null } = { t: true }; console.log(readdirSync(dir, { withFileTypes: o.t! }).length); for (const v of ["1", '"y"', "{}"]) console.log(readdirSync(dir, { withFileTypes: JSON.parse(v) as true }).length); done();` },
  ...[["number", "", 'JSON.parse("0") as false'], ["undefined", "const o: { t?: false } = {};", "o.t!"], ["null", "const o: { t: false | null } = { t: null };", "o.t!"]].map(([id, decl, value]) => (
    { id: `falsy-terminal-${id}`, src: `${decl} readline.createInterface({ input: process.stdin, terminal: ${value} }).on("close", done);` })),
];

/** Each stop follows Node's prefix: the operands, each evaluated once in
 * order. `line` counts from the row's own first line (1). */
const STOPS: { id: string; src: string; stdout: string; line: number; what: string; lit: string }[] = [
  // the plan's row: writeFileSync with "wx" held where the type says "w"
  { id: "write-flag", what: "a writeFileSync flag", lit: "'w'", line: 1, stdout: "path\ndata\nflag\nmode\n",
    src: `try { writeFileSync(say("path", NO), say("data", "s"), { flag: say("flag", as<"w">("wx")), mode: say("mode", 0o600) }); } catch { console.log("caught"); }` },
  // an encoding naming another decoder, bare and in the options (both operands run first: the plan's order row)
  { id: "write-encoding", what: "a writeFileSync encoding", lit: "'utf8'", line: 1, stdout: "path\ndata\nenc\n",
    src: `try { writeFileSync(say("path", NO), say("data", "s"), say("enc", stale("latin1"))); } catch { console.log("caught"); }` },
  { id: "write-options-order", what: "a writeFileSync encoding", lit: "'utf8'", line: 1, stdout: "e\nm\n",
    src: `try { writeFileSync(NO, "s", { encoding: say("e", stale("hex")), mode: say("m", 0o644) }); } catch { console.log("caught"); }` },
  { id: "fsp-write-encoding", what: "an fs.promises.writeFile encoding", lit: "'utf8'", line: 1, stdout: "path\ndata\nenc\n",
    src: `writeFile(say("path", NO), say("data", "s"), say("enc", stale("base64"))).catch(() => console.log("caught"));` },
  { id: "fsp-write-flag", what: "an fs.promises.writeFile flag", lit: "'wx'", line: 1, stdout: "flag\nmode\n",
    src: `writeFile(NO, "s", { flag: say("flag", as<"wx">("w")), mode: say("mode", 0o600) }).catch(() => console.log("caught"));` },
  // readFileSync with a stale encoding, by path and by descriptor
  { id: "read-encoding", what: "a readFileSync encoding", lit: "'utf8'", line: 1, stdout: "path\nenc\n",
    src: `try { console.log(readFileSync(say("path", NO), say("enc", stale("latin1")))); } catch { console.log("caught"); }` },
  // "" is UTF-8 to a write, but a read decodes it as a Buffer
  { id: "read-empty-encoding", what: "a readFileSync encoding", lit: "'utf8'", line: 1, stdout: "enc\n",
    src: `try { console.log(readFileSync(NO, say("enc", stale("")))); } catch { console.log("caught"); }` },
  { id: "read-fd-encoding", what: "a readFileSync encoding", lit: "'utf8'", line: 1, stdout: "fd\nenc\n",
    src: `console.log(JSON.stringify(readFileSync(say("fd", 0), say("enc", stale("hex")))));` },
  { id: "fsp-read-encoding", what: "an fs.promises.readFile encoding", lit: "'utf8'", line: 1, stdout: "path\nenc\n",
    src: `readFile(say("path", NO), say("enc", as<"utf8">("ucs2"))).catch(() => console.log("caught"));` },
  // readdirSync with withFileTypes false held where the type says true (through `as`), and a stale encoding
  { id: "readdir-types", what: "a readdirSync withFileTypes", lit: "true", line: 1, stdout: "path\ntypes\n",
    src: `try { readdirSync(say("path", NO), { withFileTypes: say("types", asB<true>(false)) }); } catch { console.log("caught"); }` },
  { id: "readdir-encoding", what: "a readdirSync encoding", lit: "'utf8'", line: 1, stdout: "types\nenc\n",
    src: `try { readdirSync(NO, { withFileTypes: say("types", true), encoding: say("enc", stale("buffer")) }); } catch { console.log("caught"); }` },
  // fs/promises open with flags that open another way
  { id: "open-flags", what: "an fs.promises.open flags argument", lit: "'r'", line: 1, stdout: "path\nflags\n",
    src: `open(say("path", NO), say("flags", as<"r">("w"))).catch(() => console.log("caught"));` },
  // createInterface's terminal held true where the type says false
  { id: "readline-terminal", what: "a createInterface terminal", lit: "false", line: 1, stdout: "delay\nterminal\n",
    src: `const rl = readline.createInterface({ input: process.stdin, crlfDelay: say("delay", 100), terminal: say("terminal", asB<false>(true)) });
rl.on("close", () => console.log("closed"));` },
];

/** GH #839, the other way: the guarded option holds another value at its
 * place, and a later option writes its literal; and what a loose site
 * still stops (undefined and null where Node takes another default). */
const HELD_STOPS: typeof STOPS = [
  ...([
    ["encoding", "a writeFileSync encoding", "'utf8'", `let v = as<"utf8">("latin1");`, `"utf8"`, (l: string) => `writeFileSync(NO, "s", { encoding: v, mode: ${l} })`, "0o600", "number"],
    ["flag", "a writeFileSync flag", "'w'", `let v = as<"w">("a");`, `"w"`, (l: string) => `writeFileSync(NO, "s", { flag: v, mode: ${l} })`, "0o600", "number"],
    ["types", "a readdirSync withFileTypes", "true", `let v = asB<true>(false);`, "true", (l: string) => `readdirSync(NO, { withFileTypes: v, encoding: ${l} })`, `as<"utf8">("utf8")`, `"utf8"`],
    ["terminal", "a createInterface terminal", "false", `let v = asB<false>(true);`, "false", (l: string) => `readline.createInterface({ input: process.stdin, terminal: v, crlfDelay: ${l} })`, "100", "number"],
  ] as const).flatMap(([id, what, lit, decl, good, call, later, type]) => [
    { id: `held-${id}-direct`, what, lit, line: 2, stdout: "before\n", src: `${decl} console.log("before");\ntry { ${call(`((v = ${good}), ${later})`)}; } catch { console.log("caught"); }` },
    { id: `held-${id}-called`, what, lit, line: 2, stdout: "before\n", src: `${decl} const b = (): ${type} => { v = ${good}; return ${later}; }; console.log("before");\ntry { ${call("b()")}; } catch { console.log("caught"); }` },
  ]),
  { id: "undefined-read", what: "a readFileSync encoding", lit: "'utf8'", line: 1, stdout: "", src: `const o: { e?: "utf8" } = {}; try { readFileSync(NO, o.e!); } catch { console.log("caught"); }` },
  { id: "undefined-types", what: "a readdirSync withFileTypes", lit: "true", line: 1, stdout: "", src: `const o: { t?: true } = {}; try { readdirSync(NO, { withFileTypes: o.t! }); } catch { console.log("caught"); }` },
  { id: "undefined-wx", what: "a writeFileSync flag", lit: "'wx'", line: 1, stdout: "", src: `const o: { f?: "wx" } = {}; try { writeFileSync(NO, "s", { flag: o.f! }); } catch { console.log("caught"); }` },
  { id: "undefined-open-w", what: "an fs.promises.open flags argument", lit: "'w'", line: 1, stdout: "", src: `const o: { f?: "w" } = {}; open(NO, o.f!).catch(() => console.log("caught"));` },
  // the text "null" is no null
  { id: "text-null", what: "a writeFileSync encoding", lit: "'utf8'", line: 1, stdout: "", src: `const o: { e: "utf8" | null } = { e: as<"utf8">("null") }; try { writeFileSync(NO, "s", o.e!); } catch { console.log("caught"); }` },
  // a truthy value where the type says false stops after the later options
  { id: "truthy-terminal", what: "a createInterface terminal", lit: "false", line: 1, stdout: "delay\n", src: `readline.createInterface({ input: process.stdin, terminal: JSON.parse("1") as false, crlfDelay: say("delay", 100) });` },
];

const stop = (what: string, lit: string, line: number): RegExp => new RegExp(`^tsinter: unsupported: ${what.replace(/\./g, "\\.")} whose value is not ${lit} \\(the argument's type names one value, but the program holds another — SEMANTICS\\.md S162\\) \\[SC1090 at [^\\]]*main\\.ts:${line}\\]$`);

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    const on = (r: Row): Row => (overlay ? { ...r, narrowingOverlay: true } : r);
    describe(`S162 fs options (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const r of RIGHT) {
        const row = on({ id: `fso-${r.id}`, src: r.src });
        test(`right: ${r.id}`, () => (backend === "wasm" ? builds(row, backend) : check(row, backend)), 120_000);
      }
      for (const [kind, rows] of [["held", HELD_RIGHT], ["loose", LOOSE_RIGHT]] as const) {
        for (const r of rows) {
          const row = on({ id: `fso-${kind}-${r.id}`, src: `${HELD}\n${r.src}` });
          test(`${kind}: ${r.id}`, () => (backend === "wasm" ? builds(row, backend) : check(row, backend)), 120_000);
        }
      }
      for (const r of [...STOPS, ...HELD_STOPS]) {
        test(`stop: ${r.id}`, () => check(on({
          id: `fso-stop-${r.id}`,
          src: `${FS}\n${r.src}`,
          fence: { text: stop(r.what, r.lit, FS_LINES + r.line), stdout: r.stdout },
        }), backend), 120_000);
      }
    });
  }
}

const scratch = mkdtempSync(join(tmpdir(), "tsinter-s162-fs-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The program built at one entry path per lane, one after another:
 * stop texts and a wasm-native executable's symbol table name the file
 * built. */
async function binary(src: string, backend: "wasm" | "wasm-native", row?: Row): Promise<Buffer> {
  const dir = join(scratch, `same-${backend}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "main.out"), outDir: dir, backend, narrowingOverlay: row?.narrowingOverlay });
  if (!res.ok) throw new Error(`${row?.id ?? "bytes"} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return readFileSync(res.binaryPath!);
}

/** The row's program builds (the wasm lane, whose test host performs no fs operation). */
async function builds(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  expect((await binary(row.src, backend, row)).length).toBeGreaterThan(0);
}

/** Every guarded argument of every site, spelled by `v`: a const (of a
 * const), a cast, parentheses, or the literal itself. Each path is a call,
 * which a guarded call would hold in a local. */
const CALLS = (v: (name: string) => string): string => `import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { open, readFile, writeFile } from "node:fs/promises";
import * as readline from "node:readline";
const ENC = "utf8"; const ENC2 = ENC; const DASH = "utf-8"; const W = "w"; const WX = "wx"; const R = "r"; const YES = true; const NO = false; const NO2 = NO;
let l: "utf8" = "utf8"; l = "utf8";
const p = (): string => process.argv[1]! + ".s162";
writeFileSync(p(), "a", ${v("ENC2")});
writeFileSync(p(), "b", { encoding: ${v("DASH")}, flag: ${v("W")}, mode: 0o644 });
writeFileSync(p(), "c", { flag: ${v("WX")} });
console.log(readFileSync(p(), ${v("RE")}), readFileSync(0, ${v("RE")}));
console.log(readdirSync(p(), { withFileTypes: ${v("YES")}, encoding: ${v("ENC")} }).length);
async function main(): Promise<void> {
  await writeFile(p(), "d", ${v("DASH")});
  await writeFile(p(), "e", { encoding: ${v("ENC")}, flag: ${v("WX")}, mode: 0o600 });
  console.log(await readFile(p(), ${v("RE")}));
  await (await open(p(), ${v("R")})).close();
}
void main();
const rl = readline.createInterface({ input: process.stdin, terminal: ${v("NO2")}, crlfDelay: 100 });
rl.close();`;
const LIT: Record<string, string> = { ENC: '"utf8"', ENC2: '"utf8"', RE: '"utf8"', DASH: '"utf-8"', W: '"w"', WX: '"wx"', R: '"r"', YES: "true", NO: "false", NO2: "false" };

/** Does the program carry a stop of S162 item 8? A stop's text is UTF-16. */
const guarded = (binary: Buffer): boolean => binary.includes(Buffer.from("whose value is not", "utf16le"));

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`S162 proven fs options keep their bytes (${backend})`, () => {
    test("a const, a const of a const, a cast, parentheses, a boolean const", async () => {
      // A read passes its encoding on (develop lowered a const there to a read of it): a cast and parentheses.
      const proven = (n: string): string => (n === "R" ? `(${n} as "r")` : n === "WX" ? `((${n}))` : n === "YES" ? `(YES satisfies true)` : n === "RE" ? `(("utf8") as "utf8")` : n);
      const a = await binary(CALLS(proven), backend);
      const b = await binary(CALLS((n) => LIT[n]!), backend);
      expect(a.equals(b)).toBe(true);
      expect(guarded(a)).toBe(false);
    }, 120_000);
    test("a proven option the site lowers as its default compiles as the call without it", async () => {
      const opts = (enc: string, flag: string, terminal: string): string => `import { readdirSync, writeFileSync } from "node:fs";
import * as readline from "node:readline";
const E = "utf8"; const W = "w"; const NO = false;
const p = (): string => process.argv[1]! + ".s162";
writeFileSync(p(), "a"${enc === "" ? "" : `, ${enc}`});
writeFileSync(p(), "b", { mode: 0o644${flag === "" ? "" : `, flag: ${flag}`}${enc === "" ? "" : `, encoding: ${enc}`} });
console.log(readdirSync(p(), { withFileTypes: true${enc === "" ? "" : `, encoding: ${enc}`} }).length);
readline.createInterface({ input: process.stdin${terminal === "" ? "" : `, terminal: ${terminal}`} }).close();`;
      const a = await binary(opts("E", "W", "NO"), backend);
      const b = await binary(opts("", "", ""), backend);
      expect(a.equals(b)).toBe(true);
      expect(guarded(a)).toBe(false);
    }, 120_000);
    test("a `let` is not proven: its call is checked", async () => {
      const a = await binary(CALLS((n) => (n === "ENC" ? "l" : LIT[n]!)), backend);
      const b = await binary(CALLS((n) => LIT[n]!), backend);
      expect(a.equals(b)).toBe(false);
      expect([guarded(a), guarded(b)]).toEqual([true, false]);
    }, 120_000);
  });
}

/** What a program that prints two lines it reads prints for "x\\r", then
 * (500 ms after it printed x) "\\ny\\n": the "\\n" is a line of its
 * own, the empty second one, where crlfDelay is shorter than the gap. */
function linesAcrossGap(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    let sent = false;
    p.stdout.on("data", (d: Buffer) => {
      out += d.toString();
      if (!sent && out.includes("[x]")) {
        sent = true;
        setTimeout(() => p.stdin.end("\ny\n"), 500);
      }
    });
    p.on("error", reject);
    p.on("close", () => resolve(out));
    p.stdin.write("x\r");
  });
}

describe("GH #839: createInterface's crlfDelay is held at its own place (wasm-native)", () => {
  for (const [id, terminal] of [["direct", "((d = 600000), asB<false>(false))"], ["called", "b()"]] as const) {
    test(id, async () => {
      const src = `import * as readline from "node:readline";
${ASB}
let d = 100; const b = (): false => { d = 600000; return asB(false); };
const rl = readline.createInterface({ input: process.stdin, crlfDelay: d, terminal: ${terminal} });
rl.question("", (one) => { console.log("[" + one + "]", d); rl.question("", (two) => { console.log("[" + two + "]"); rl.close(); }); });`;
      await binary(src, "wasm-native");
      const dir = join(scratch, "same-wasm-native");
      const node = await linesAcrossGap(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", join(dir, "main.ts")]);
      expect(node).toBe("[x] 600000\n[]\n");
      expect(await linesAcrossGap(join(dir, "main.out"), [])).toBe(node);
    }, 120_000);
  }
});
