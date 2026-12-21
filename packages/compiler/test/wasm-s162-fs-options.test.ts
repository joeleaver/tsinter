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
 *   bytes   arguments the text proves keep develop's code: the same binary
 *           as the literal, and an unproven one does not.
 * The wasm lane's test host reads no stdin and performs no fs operation
 * (`stdinCall` and `fsCall` are loud by design): there the right rows are
 * built only; the stop rows fire before any such operation and run on
 * both lanes. Files are
 * written only under a directory the program makes with mkdtempSync and
 * removes; a stop row's call names a path under a directory that does not
 * exist, so Node's ENOENT is caught and nothing is written. */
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

const stop = (what: string, lit: string, line: number): RegExp => new RegExp(`^tsinter: unsupported: ${what.replace(/\./g, "\\.")} whose value is not ${lit} \\(the argument's type names one value, but the program holds another — SEMANTICS\\.md S162\\) \\[SC1090 at [^\\]]*main\\.ts:${line}\\]$`);

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    const on = (r: Row): Row => (overlay ? { ...r, narrowingOverlay: true } : r);
    describe(`S162 fs options (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const r of RIGHT) {
        const row = on({ id: `fso-${r.id}`, src: r.src });
        test(`right: ${r.id}`, () => (backend === "wasm" ? builds(row, backend) : check(row, backend)), 120_000);
      }
      for (const r of STOPS) {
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

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`S162 proven fs options keep their bytes (${backend})`, () => {
    test("a const, a const of a const, a cast, parentheses, a boolean const", async () => {
      // A read passes its encoding on (develop lowered a const there to a read of it): a cast and parentheses.
      const proven = (n: string): string => (n === "R" ? `(${n} as "r")` : n === "WX" ? `((${n}))` : n === "YES" ? `(YES satisfies true)` : n === "RE" ? `(("utf8") as "utf8")` : n);
      const a = await binary(CALLS(proven), backend);
      const b = await binary(CALLS((n) => LIT[n]!), backend);
      expect(a.equals(b)).toBe(true);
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
    }, 120_000);
    test("a `let` is not proven: its call is checked", async () => {
      const a = await binary(CALLS((n) => (n === "ENC" ? "l" : LIT[n]!)), backend);
      const b = await binary(CALLS((n) => LIT[n]!), backend);
      expect(a.equals(b)).toBe(false);
    }, 120_000);
  });
}
