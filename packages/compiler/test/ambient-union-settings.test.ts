/* The emitter's part of the comparison behind an ambient union's crossing
 * (driver/ambient-union-build.ts emitsAlike): which settings of the whole
 * module the code only the crossing compiles may turn on. No program is known
 * whose output the three settings asked about here change, so these are tests
 * of the comparison, not of programs. The programs are in
 * ambient-global-own-views.test.ts. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { emitsAlike } from "../src/driver/ambient-union-build.js";
import { runFrontend } from "../src/driver/frontend.js";
import type { IrModule } from "../src/ir/nodes.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-ambient-union-settings-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let count = 0;
function lower(src: string, libRoots?: readonly string[]): IrModule {
  const dir = join(scratch, String(count++));
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src);
  const fe = runFrontend(entry);
  try {
    expect(fe.preflight).toEqual([]);
    const r = fe.lower({ dynamic: false, ...(libRoots !== undefined ? { libRoots } : {}) });
    expect(r.diagnostics).toEqual([]);
    return r.module!;
  } finally {
    fe.dispose();
  }
}

/** Is `program` emitted alike with `extra` in a branch it never takes? */
function alike(program: string, extra: string): boolean {
  const whole = (body: string): string => `${program}\nconst some: number[] = [1];\nif (some.length > 5) {\n${body}}\nexport {};\n`;
  return emitsAlike(lower(whole("")), lower(whole(extra)));
}

/** A program with a dynamic value of its own, which must agree. */
const PLAIN = `const d: any = 1;\nconsole.log(d);`;

/** Each setting: code that turns it on, and a program that relies on it. */
const SETTINGS: { name: string; extra: string; relies: string }[] = [
  {
    name: "undefMarksLive",
    extra: `  const p: { a: number; b: number } = JSON.parse('{"a":1,"b":2}');\n  console.log(p.b);\n`,
    relies: `interface Q { a: number; b: string }
function* g(): Generator<Q> {
  yield { a: 0, b: "b" };
  const v: any = { a: 1, b: "c" };
  return v;
}
const it = g();
it.next();
const last: Q = it.next().value;
console.log(last.a);`,
  },
  {
    name: "viewsLive",
    extra: `  const o = { n: 1 };\n  const v: any = o;\n  v.n = 2;\n  console.log(o.n);\n`,
    relies: `import { EventEmitter } from "node:events";
const ee = new EventEmitter();
process.env["A"] = "1";
ee.on("e", (o: typeof process.env) => console.log(typeof o));
ee.emit("e", process.env);`,
  },
  {
    name: "mayThrowIndirect",
    extra: `  const t = [(): number => { throw new Error("t"); }];\n  t[0]!();\n`,
    relies: `${PLAIN}
const fns = [(): number => 1];
console.log(fns[0]!());`,
  },
];

describe("the settings code that never runs may turn on", () => {
  for (const { name, extra, relies } of SETTINGS) {
    it(`${name}: where nothing in the program relies on its being off`, () => {
      expect(alike(PLAIN, extra)).toBe(true);
    });
    it(`${name}: not where something does`, () => {
      expect(alike(relies, extra)).toBe(false);
    });
  }

  it("strings built from parts and pieces of strings, in any program", () => {
    expect(alike(PLAIN, `  const s = String(some.length) + "x";\n  console.log(s.slice(1));\n`)).toBe(true);
  });

  it("what only a library's exports reach counts", () => {
    const lib = (body: string): IrModule => lower(`export function go(): string {\n${body}  return "x";\n}\n`, ["go"]);
    const [before, after] = [lib(""), lib(`  const o: any = Object.create(null);\n  o.a = 1;\n`)];
    expect(emitsAlike(before, before, ["go"])).toBe(true);
    expect(emitsAlike(before, after, ["go"])).toBe(false);
  });
});
