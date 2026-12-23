/* GH #987: execSync and execFileSync take the `env` option's object where
 * the program writes it and read its contents when the child starts
 * (builtins/env-at-call.ts), so what a later option writes to the object
 * reaches the child, and what replaces it does not. A literal or a spread
 * is an object of its own, with the contents it had there. A program with
 * no getter reads every option at the call; one with an object's or a
 * class's getter holds them in order. Each row runs real children on both
 * lanes, against Node. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { binaryRun, bothSides, nodeRun, type Out } from "./child-run.js";
import { runWasm } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-env-at-call-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const GETTERS = {
  object: 'const G = { get g(): string { return "/"; } }; G.g;',
  class: 'class GC { get g(): string { return "/"; } } new GC().g;',
  none: "",
};

const PRELUDE = `import { execSync, execFileSync } from "node:child_process";
type Env = { [k: string]: string | undefined };
const yes: boolean = process.argv.length > 0;
const no: boolean = !yes;
let rec: Env = {};
let maybe: Env | undefined;
const nothing: Env | undefined = no ? {} : undefined;
const fixed: Env = {};
const box: { env: Env } = { env: {} };
const list: Env[] = [{}];
const CMD = "cat >/dev/null; echo stage=$STAGE new=$NEW gone=$GONE";
function reset(): void {
  process.env.STAGE = "dev"; process.env.GONE = "here"; delete process.env.NEW;
  rec = { STAGE: "rec", GONE: "here" }; maybe = { STAGE: "maybe", GONE: "here" };
  box.env = { STAGE: "box", GONE: "here" }; list[0] = { STAGE: "list", GONE: "here" };
  fixed.STAGE = "fixed"; fixed.GONE = "here"; delete fixed.NEW;
}
// Changes, adds and deletes a key of each object, then replaces each.
function prep(dir: string): string {
  process.env.STAGE = "prod"; process.env.NEW = "new"; delete process.env.GONE;
  for (const e of [rec, fixed, box.env, list[0]!]) { e.STAGE = (e.STAGE ?? "") + "-prod"; e.NEW = "new"; delete e.GONE; }
  if (maybe) { maybe.STAGE = (maybe.STAGE ?? "") + "-prod"; maybe.NEW = "new"; }
  rec = { STAGE: "other" }; maybe = { STAGE: "other" }; box.env = { STAGE: "other" }; list[0] = { STAGE: "other" };
  return dir;
}
function give(): Env { console.log("give"); return fixed; }
`;

/** Each option text run through execSync, a change after it. */
const each = (...options: string[]): string =>
  options.map((o) => `reset(); console.log(${JSON.stringify(o)}, execSync(CMD, { encoding: "utf8", ${o}, cwd: prep("/") }));`).join("\n");

interface EnvRow {
  id: string;
  body: string;
  /** The getters it is run beside, where not all three. */
  beside?: (keyof typeof GETTERS)[];
}

/** The programs that hold each option at its place. The others take the env
 * object after a cwd's own code, whatever replaced it (they always did). */
const HELD: (keyof typeof GETTERS)[] = ["object", "class"];

const ROWS: EnvRow[] = [
  {
    id: "EAC-01 process.env, plain and through casts, parentheses and !",
    body: `${each("env: process.env", "env: process.env as Env", "env: (process.env)", "env: process.env!", "env: process.env as unknown as Env")}
reset(); console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: process.env, input: prep("in") }));
reset(); console.log(execSync(CMD, { cwd: prep("/"), encoding: "utf8", env: process.env }));
reset(); execSync(CMD, { env: process.env, cwd: prep("/"), stdio: "ignore" });
console.log(execSync(CMD, { env: process.env, cwd: "/" }).toString());`,
  },
  {
    id: "EAC-02 a variable, a field, an element, a call: the object it was, with the later change",
    beside: HELD,
    body: `${each("env: rec", "env: fixed", "env: box.env", "env: list[0]!", "env: give()", "env: maybe!")}
reset(); console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: box.env, input: prep("in") }));
reset(); console.log(execSync(CMD, { cwd: prep("/"), encoding: "utf8", env: rec }));`,
  },
  {
    id: "EAC-03 a getter that returns the object runs at its place, once",
    beside: HELD,
    body: `const holder = { get env(): Env { console.log("got"); return rec; } };
class Holder { get env(): Env { console.log("class got"); return box.env; } }
const instance = new Holder();
const later = (): string => { console.log("later"); return prep("/"); };
reset(); console.log(execSync(CMD, { encoding: "utf8", env: holder.env, cwd: later() }));
reset(); console.log(execSync(CMD, { encoding: "utf8", env: instance.env, cwd: later() }));`,
  },
  {
    id: "EAC-04 a conditional, ?? and ||: one arm evaluated at its place",
    beside: HELD,
    body: each(
      "env: yes ? process.env : {}", "env: no ? {} : process.env", "env: yes ? rec : fixed", "env: no ? process.env : rec",
      "env: yes ? (no ? rec : process.env) : give()", "env: no ? process.env : give()", "env: yes ? { ...process.env } : process.env",
      "env: maybe ?? process.env", "env: nothing ?? process.env", "env: nothing ?? give()", "env: nothing ?? (no ? process.env : box.env)", "env: maybe || process.env", "env: nothing || process.env", "env: (yes ? process.env : undefined) ?? rec", "env: (no ? process.env : undefined) || give()",
    ),
  },
  {
    id: "EAC-05 the conditional spread of the option, over and under a plain one",
    beside: HELD,
    body: each(
      "...(yes ? { env: process.env } : {})", "...(no ? {} : { env: process.env })", "...(yes ? { env: { ...process.env } } : {})",
      "env: fixed, ...(no ? { env: give() } : {})", "...(yes ? { env: rec } : {}), env: fixed",
    ),
  },
  {
    id: "EAC-06 the conditional spread's object is taken at its place",
    beside: HELD,
    body: each(
      "...(yes ? { env: rec } : {})", "...(no ? {} : { env: box.env })", "...(yes ? { env: give() } : {})", "...(maybe ? { env: maybe } : {})",
      "...(yes ? { env: no ? rec : process.env } : {})", "env: rec, ...(yes ? { env: list[0]! } : {})", "env: rec, ...(no ? { env: list[0]! } : {})",
    ),
  },
  {
    id: "EAC-07 a spread, a literal, an empty one and undefined values keep what they had",
    beside: HELD,
    body: each(
      "env: { ...process.env }", 'env: { ...process.env, X: "x" }', "env: { ...rec }", 'env: { STAGE: "lit" }',
      'env: { STAGE: process.env.STAGE ?? "", GONE: rec.GONE! }', "env: { STAGE: process.env.NEW, GONE: process.env.GONE }", "env: {}",
    ),
  },
  {
    id: "EAC-08 an object nothing replaces, in every program",
    body: each("env: fixed", "env: give()", "env: yes ? process.env : {}", "env: no ? process.env : fixed", "env: nothing ?? process.env", "...(yes ? { env: process.env } : {})", "...(no ? {} : { env: fixed })"),
  },
  {
    id: "EAC-09 one call inside another's options, in a loop, and before an await",
    body: `reset();
console.log(execSync("echo $STAGE; cat", { encoding: "utf8", env: process.env, input: execSync(CMD, { encoding: "utf8", env: process.env, cwd: prep("/") }) }));
for (let i = 0; i < 3; i++) { reset(); console.log(i, execSync(CMD, { encoding: "utf8", env: i === 1 ? fixed : process.env, cwd: prep("/") })); }
async function main(): Promise<void> {
  const dir = async (): Promise<string> => { await null; return prep("/"); };
  reset(); console.log(execSync(CMD, { encoding: "utf8", env: process.env, cwd: await dir() }));
  reset(); console.log(execSync(CMD, { encoding: "utf8", ...(yes ? { env: fixed } : {}), cwd: await dir() }));
}
void main();`,
  },
];

/** A host for the wasm lane's cpCall that runs the child the module asks
 * for (the request record of abi.ts), its output captured. */
function childHost(memory: () => WebAssembly.Memory): (op: number, ptr: number, len: number, h: number) => number {
  const outputs: Buffer[] = [];
  return (op, ptr, len, h) => {
    if (op === 1) {
      const dv = new DataView(memory().buffer, ptr, len);
      let off = 32;
      const u32 = (): number => { off += 4; return dv.getUint32(off - 4, true); };
      const text = (): string => {
        const n = u32();
        const s = Buffer.from(memory().buffer, ptr + off, 2 * n).toString("utf16le");
        off += (2 * n + 3) & ~3;
        return s;
      };
      const file = text();
      const argv = Array.from({ length: u32() }, text);
      const cwd = text();
      const env = Object.fromEntries(Array.from({ length: u32() }, () => [text(), text()]));
      const n = u32();
      const r = spawnSync(file, argv, { cwd: cwd || undefined, env, input: Buffer.from(Buffer.from(memory().buffer, ptr + off, n)) });
      if (r.status !== 0) throw new Error(`${file} ${argv.join(" ")}: ${String(r.error ?? r.stderr)}`);
      return outputs.push(r.stdout) - 1;
    }
    const out = outputs[h]!;
    if (op === 2) {
      const dv = new DataView(memory().buffer, ptr, 32);
      for (let i = 0; i < 32; i += 4) dv.setUint32(i, 0, true);
      dv.setUint32(0, 1, true);
      dv.setUint32(20, out.length, true);
      return 32;
    }
    if (op === 3) new Uint8Array(memory().buffer, ptr, out.length).set(out);
    return op === 3 ? out.length : 0;
  };
}

async function wasmRun(path: string): Promise<Out> {
  let memory: WebAssembly.Memory | undefined;
  const r = await runWasm(path, {
    imports: { cpCall: childHost(() => memory!) },
    env: Object.entries(process.env) as [string, string][],
    onInstance: (i) => { memory = i.exports["memory"] as WebAssembly.Memory; },
  });
  return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
}

describe("GH #987: a child's env is read when the child starts", () => {
  for (const r of ROWS) {
    for (const g of r.beside ?? (Object.keys(GETTERS) as (keyof typeof GETTERS)[])) {
      test(`${r.id} (getter: ${g})`, { timeout: 240_000 }, async () => {
        const dir = join(scratch, `${r.id.split(" ")[0]}-${g}`);
        mkdirSync(dir);
        const entry = join(dir, "main.ts");
        writeFileSync(join(dir, "tsconfig.json"), '{ "compilerOptions": { "strict": true, "skipLibCheck": true } }\n');
        writeFileSync(entry, `${PRELUDE}${GETTERS[g]}\n${r.body}\n`);
        const node = nodeRun(entry);
        expect(node.exitCode, node.stderr).toBe(0);
        for (const backend of ["wasm", "wasm-native"] as const) {
          const outDir = join(dir, backend);
          mkdirSync(outDir);
          const res = await compile(entry, { outPath: join(outDir, backend === "wasm" ? "p.wasm" : "program"), outDir, backend });
          if (!res.ok) throw new Error(`refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
          const got = backend === "wasm" ? await wasmRun(res.binaryPath) : await binaryRun(res.binaryPath);
          expect(got, `${backend}\n${bothSides(got, node)}`).toEqual(node);
        }
      });
    }
  }
});
