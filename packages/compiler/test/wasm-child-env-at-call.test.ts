/* GH #987: `env: process.env` in execSync and execFileSync is read when the
 * child starts, as Node reads it (child-options/in-order.ts), so what a later
 * option writes to the environment reaches the child. Any other env object
 * is copied where the option stands; a conditional spread of the option
 * evaluates its object at the call. A program with no getter reads every
 * option at the call; one with an object's or a class's getter evaluates
 * them in order. Each row runs real children on both lanes, against Node. */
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
// Changes, adds and deletes a variable, and replaces each object.
function swap(dir: string): string {
  process.env.STAGE = "prod"; process.env.NEW = "new"; delete process.env.GONE;
  rec = { STAGE: "other" }; maybe = { STAGE: "other" }; box.env = { STAGE: "other" }; list[0] = { STAGE: "other" };
  return dir;
}
// The same to a key of each object, before it is replaced.
function prep(dir: string): string {
  for (const e of [rec, fixed, box.env, list[0]!]) { e.STAGE = (e.STAGE ?? "") + "-prod"; e.NEW = "new"; delete e.GONE; }
  if (maybe) { maybe.STAGE = (maybe.STAGE ?? "") + "-prod"; maybe.NEW = "new"; }
  return swap(dir);
}
function give(): Env { console.log("give"); return fixed; }
function getEnv(): Env { return process.env; }
`;

/** Each option text run through execSync, `later` after it. */
const each = (later: "swap" | "prep", ...options: string[]): string =>
  options.map((o) => `reset(); console.log(${JSON.stringify(o)}, execSync(CMD, { encoding: "utf8", ${o}, cwd: ${later}("/") }));`).join("\n");

interface EnvRow {
  id: string;
  body: string;
  /** The getters it is run beside, where not all three. */
  beside?: (keyof typeof GETTERS)[];
  /** What comes before the body, where not PRELUDE. */
  prelude?: string;
  /** The output, where it is not yet Node's (#987). */
  pinned?: string;
}

/** The programs that evaluate each option at its place. The others take the
 * env object after a cwd's own code, whatever replaced it (they always did). */
const HELD: (keyof typeof GETTERS)[] = ["object", "class"];

const ROWS: EnvRow[] = [
  {
    id: "EAC-01 process.env, plain and through casts, satisfies, parentheses and !",
    body: `${each("prep", "env: process.env", "env: process.env as Env", "env: (process.env)", "env: process.env!", "env: process.env satisfies Env",
      "env: process.env as unknown as Env", "env: process.env as Record<string, string>", "env: process.env as { STAGE?: string; NEW?: string; GONE?: string }")}
reset(); console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: process.env, input: prep("in") }));
reset(); console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: (process.env as Env)!, input: prep("in") }));
reset(); console.log(execSync(CMD, { cwd: prep("/"), encoding: "utf8", env: process.env }));
reset(); execSync(CMD, { env: process.env, cwd: prep("/"), stdio: "ignore" });
console.log(execSync(CMD, { env: process.env, cwd: "/" }).toString());`,
  },
  {
    id: "EAC-02 a variable, a field, an element, a call, ??: what the object held at the option's place",
    beside: HELD,
    body: `${each("swap", "env: rec", "env: fixed", "env: box.env", "env: list[0]!", "env: give()", "env: maybe!", "env: maybe ?? process.env", "env: nothing ?? give()")}
reset(); console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: box.env, input: swap("in") }));
reset(); console.log(execSync(CMD, { cwd: prep("/"), encoding: "utf8", env: rec }));`,
  },
  {
    id: "EAC-03 a getter that returns the object runs at its place, once",
    beside: HELD,
    body: `const holder = { get env(): Env { console.log("got"); return rec; } };
class Holder { get env(): Env { console.log("class got"); return box.env; } }
const instance = new Holder();
const later = (): string => { console.log("later"); return swap("/"); };
reset(); console.log(execSync(CMD, { encoding: "utf8", env: holder.env, cwd: later() }));
reset(); console.log(execSync(CMD, { encoding: "utf8", env: instance.env, cwd: later() }));`,
  },
  {
    id: "EAC-04 ? : with process.env as an arm: the condition and any other arm at their place",
    beside: HELD,
    body: `let on = true;
const pick = (v: boolean): boolean => { console.log("pick", v); return v; };
const off = (): string => { on = false; return swap("/"); };
${each("swap",
      "env: yes ? process.env : {}", "env: no ? {} : process.env", "env: no ? process.env : rec", "env: yes ? rec : process.env",
      "env: yes ? (no ? rec : process.env) : give()", "env: no ? give() : (no ? process.env : box.env)", "env: no ? process.env : give()", "env: yes ? process.env : give()",
      "env: pick(yes) ? process.env : give()", "env: pick(no) ? process.env : give()", "env: pick(yes) ? process.env : pick(no) ? process.env : rec", "env: yes ? process.env! : (process.env as Env)",
      "env: yes ? { ...process.env } : process.env", "env: no ? { ...process.env } : process.env",
      "env: (yes ? process.env : rec) as Env", "env: (no ? process.env : rec) as Record<string, string>", "env: (yes ? process.env : fixed) as Record<string, string>",
      "env: (yes ? process.env : undefined)!", "env: (no ? process.env : maybe)!", "env: (yes ? process.env : undefined) as Env")}
on = true; reset(); console.log(execSync(CMD, { encoding: "utf8", env: on ? process.env : give(), cwd: off() }));
on = true; reset(); console.log(execSync(CMD, { encoding: "utf8", env: on ? rec : process.env, cwd: off() }));
on = true; reset(); console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: on ? process.env : give(), input: off() }));
on = true; reset(); console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: on ? box.env : process.env, input: off() }));`,
  },
  {
    id: "EAC-05 process.env before or after a conditional spread that does not override it",
    beside: HELD,
    body: each("swap", "env: process.env, ...(no ? { env: give() } : {})", "env: yes ? process.env : rec, ...(no ? { env: rec } : {})", "...(yes ? { env: rec } : {}), env: process.env"),
  },
  {
    id: "EAC-06 a conditional spread evaluates its object at the call, both ways round",
    body: each("prep",
      "...(yes ? { env: getEnv() } : {})", "...(no ? {} : { env: getEnv() })", "...(yes ? { env: process.env } : {})", "...(no ? {} : { env: process.env })",
      "...(yes ? { env: give() } : {})", "...(no ? { env: give() } : {})", "env: fixed, ...(yes ? { env: getEnv() } : {})",
    ),
  },
  {
    id: "EAC-07 a spread, a literal, an empty one and undefined values keep what they had",
    beside: HELD,
    body: each("prep",
      "env: { ...process.env }", 'env: { ...process.env, X: "x" }', "env: { ...rec }", 'env: { STAGE: "lit" }',
      'env: { STAGE: process.env.STAGE ?? "", GONE: rec.GONE! }', "env: { STAGE: process.env.NEW, GONE: process.env.GONE }", "env: {}",
    ),
  },
  {
    id: "EAC-08 ? : and a conditional spread, in every program",
    body: each("prep", "env: yes ? process.env : {}", "env: no ? {} : process.env", "...(yes ? { env: process.env } : {})", "...(no ? {} : { env: fixed })"),
  },
  {
    id: "EAC-09 one call inside another's options, in a loop, and before an await",
    body: `reset();
console.log(execSync("echo $STAGE; cat", { encoding: "utf8", env: process.env, input: execSync(CMD, { encoding: "utf8", env: process.env, cwd: prep("/") }) }));
for (let i = 0; i < 3; i++) { reset(); console.log(i, execSync(CMD, { encoding: "utf8", env: i === 1 ? fixed : process.env, cwd: swap("/") })); }
async function main(): Promise<void> {
  const dir = async (): Promise<string> => { await null; return swap("/"); };
  reset(); console.log(execSync(CMD, { encoding: "utf8", env: process.env, cwd: await dir() }));
  for (const on of [true, false, true]) { reset(); console.log(execSync(CMD, { encoding: "utf8", env: on ? process.env : fixed, cwd: await dir() })); }
  reset(); console.log(execSync(CMD, { encoding: "utf8", ...(yes ? { env: fixed } : {}), cwd: await dir() }));
}
void main();`,
  },
  {
    id: "EAC-10 a member that a conditional spread overrides is still evaluated, once, at its place",
    beside: HELD,
    body: `const ON = true;
const say = <T>(what: string, v: T): T => { console.log(what); return v; };
const bad = (): Env => { throw new Error("bad"); };
const holder = { get env(): Env { console.log("got"); return rec; } };
let slot: Env = {};
class Runner {
  mk(): Env { console.log("mk"); return fixed; }
  run(): string { return execSync(CMD, { encoding: "utf8", env: this.mk(), ...(true ? { env: rec } : {}) }); }
}
const run = (f: () => string): void => { reset(); slot = {}; try { console.log(f(), slot.STAGE); } catch (e) { console.log((e as Error).message); } };
run(() => execSync(CMD, { encoding: "utf8", env: give(), ...(true ? { env: rec } : {}) }));
run(() => execSync(CMD, { encoding: "utf8", env: give(), cwd: "/", ...(false ? {} : { env: rec }) }));
run(() => execSync(CMD, { encoding: "utf8", env: give(), ...(ON ? { env: rec } : {}) }));
run(() => execSync(CMD, { encoding: "utf8", env: give(), ...(false ? { env: rec } : {}) }));
run(() => execSync(CMD, { encoding: "utf8", env: give(), ...(say("cond", yes) ? { env: rec } : {}) }));
run(() => execSync(CMD, { encoding: "utf8", env: bad(), ...(true ? { env: rec } : {}) }));
run(() => execSync(CMD, { encoding: "utf8", env: (slot = fixed), ...(true ? { env: rec } : {}) }));
run(() => execSync(CMD, { encoding: "utf8", env: holder.env, ...(true ? { env: rec } : {}) }));
run(() => execSync(CMD, { encoding: "utf8", env: nothing ?? give(), ...(true ? { env: rec } : {}) }));
run(() => execSync(CMD, { encoding: "utf8", env: say("first", yes) ? give() : rec, ...(true ? { env: rec } : {}) }));
run(() => execSync(CMD, { encoding: "utf8", env: late, ...(true ? { env: rec } : {}) }));
run(() => execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: give(), ...(true ? { env: rec } : {}) }));
run(() => new Runner().run());
const late: Env = { STAGE: "late" };`,
  },
  {
    id: "EAC-11 a copy S125 takes only while nothing else holds the object",
    beside: HELD,
    body: `const wide = { STAGE: "w", NEW: "n", x: 1 };
function src(): { STAGE: string; NEW: string } { return wide; }
const later = (): string => { console.log("later"); return "/"; };
process.env.STAGE = "dev";
console.log(execSync(CMD, { encoding: "utf8", env: no ? process.env : (src() as Env), cwd: later() }));`,
  },
  {
    id: "EAC-12 a later option writes null, or undefined through a cast, into the object",
    beside: HELD,
    prelude: `import { execSync, execFileSync } from "node:child_process";
type Env = { [k: string]: string | undefined };
const CMD = "cat >/dev/null; echo stage=$STAGE";
`,
    body: `const nullable: { STAGE: string; OTHER: string | null } = { STAGE: "w", OTHER: "o" };
const clear = (): string => { nullable.OTHER = null; console.log("later"); return "/"; };
console.log(execSync(CMD, { encoding: "utf8", env: nullable as Env, cwd: clear() }));
const cast: { STAGE: string; NEW: string } = { STAGE: "w", NEW: "n" };
const loseCast = (): string => { (cast as { NEW?: string }).NEW = undefined; console.log("later"); return "/"; };
console.log(execSync(CMD, { encoding: "utf8", env: cast as Env, cwd: loseCast() }));
const named: { STAGE: string; NEW: string } = { STAGE: "w", NEW: "n" };
const lose = (): string => { (named as { NEW?: string }).NEW = undefined; console.log("later"); return "/"; };
console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: named as unknown as { STAGE: string; NEW: string }, input: lose() }));`,
  },
  {
    id: "EAC-13 process.env as a type with a named field, whose variable a later option deletes",
    beside: HELD,
    body: `type Mixed = { STAGE: string; [k: string]: string | undefined };
const later = (): string => { console.log("later"); delete process.env.STAGE; return "/"; };
${["process.env as { STAGE: string }", "process.env as unknown as { STAGE: string }", "process.env as Mixed", "(yes ? process.env : fixed) as { STAGE: string }", "process.env as { STAGE: string } as Env", "(process.env as { STAGE: string } | undefined)!"].map((e) => `
reset(); console.log(execSync(CMD, { encoding: "utf8", env: ${e}, cwd: later() }));
reset(); console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: ${e}, input: later() }));`).join("")}`,
  },
  {
    id: "EAC-14 a later option's change to the program's own object is not seen (#987, open)",
    beside: HELD,
    body: `reset(); console.log(execSync(CMD, { encoding: "utf8", env: rec, cwd: prep("/") }));
reset(); console.log(execSync(CMD, { encoding: "utf8", env: no ? process.env : box.env, cwd: prep("/") }));
reset(); console.log(execFileSync("/bin/sh", ["-c", CMD], { encoding: "utf8", env: fixed, input: prep("in") }));`,
    pinned: "stage=rec new= gone=here\n\nstage=box new= gone=here\n\nstage=fixed new= gone=here\n\n",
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
        writeFileSync(entry, `${r.prelude ?? PRELUDE}${GETTERS[g]}\n${r.body}\n`);
        const node = nodeRun(entry);
        expect(node.exitCode, node.stderr).toBe(0);
        if (r.pinned !== undefined) expect(node.stdout).not.toBe(r.pinned);
        const want = r.pinned === undefined ? node : { ...node, stdout: r.pinned };
        for (const backend of ["wasm", "wasm-native"] as const) {
          const outDir = join(dir, backend);
          mkdirSync(outDir);
          const res = await compile(entry, { outPath: join(outDir, backend === "wasm" ? "p.wasm" : "program"), outDir, backend });
          if (!res.ok) throw new Error(`refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
          const got = backend === "wasm" ? await wasmRun(res.binaryPath) : await binaryRun(res.binaryPath);
          expect(got, `${backend}\n${bothSides(got, want)}`).toEqual(want);
        }
      });
    }
  }
});
