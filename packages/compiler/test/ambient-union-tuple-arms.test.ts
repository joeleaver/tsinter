/* A program both of whose settings could change its lowering: an ambient
 * global's union that may cross (SEMANTICS.md S115, GH #1001) and a tuple
 * that may be the array it enters through a `??` (S164). The order in which
 * its lowerings count is lowering-choice.ts's. */
import { describe, expect, test } from "vitest";
import { type LibHostState, setLibHost } from "../src/frontend/lib-host.js";
import type { ClosedSlotChoice } from "../src/frontend/lowering/closed-slot-choice.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { chooseLowering, type LowerSettings } from "../src/frontend/lowering/lowering-choice.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import { checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("ambient-union-tuple-arms");

/** Refused where the tuple is a copy: `r` is written, and so is the tuple. */
const TUPLE = `type Pair = [number, number];
const pair: Pair = [1, 2];
const other: number[] = [9, 8];
const pick = (t: Pair | undefined): number[] => { const r: number[] = t ?? other; r[0] = r[0]! + 10; return r; };
console.log(pick(pair), pick(undefined), pair, other);
`;
const row = (id: string, body: string): Row => ({
  id,
  files: {
    "g.d.ts": "declare function f(x: unknown): { n: number } | number;\n",
    "main.ts": `/// <reference path="./g.d.ts" />\n${body}console.log("end");\n`,
  },
});
const caught = (body: string): string => `try {\n${body}} catch (e) {\n  console.log((e as Error).name, (e as Error).message);\n}\n`;
const DEFINED = "const made = { n: 4 };\n(globalThis as unknown as Record<string, unknown>).f = (x: number): { n: number } | number => (x > 0 ? made : x);\n";
const USE = "const a = f(1);\nconst b = f(-2);\nif (typeof a !== \"number\") a.n++;\nconsole.log(a === made, made.n, b);\n";

const RUNS: Row[] = [
  row("AUT-01 the global defined: its results cross and the tuple is shared", TUPLE + DEFINED + USE),
  row("AUT-02 the global never defined: Node's ReferenceError, and the tuple is shared", TUPLE + caught("  const a = f(1);\n  console.log(typeof a);\n")),
  row("AUT-03 the crossing refused by an argument with no lowering: the tuple is shared without it", TUPLE + caught("  const a = f(Object.getOwnPropertyDescriptors(pair));\n  console.log(typeof a);\n")),
  row("AUT-04 the crossing's lowering throws inside the compiler: the tuple is shared without it", `${TUPLE}const q = { x: 1 };
const g: () => void = () => q;
${caught("  const a = f(((): number => {\n    const z: { v: any } = { v: g() };\n    return z.v === q ? 1 : 2;\n  })());\n  console.log(typeof a);\n")}`),
  row("AUT-05 a tuple only the crossing compiles, never run, in a program that builds without it", "const other: number[] = [9];\n" + caught("  const a = f(((t: [number, number] | undefined): number[] => { const r: number[] = t ?? other; r[0] = 5; return r; })([1, 2]));\n  console.log(typeof a);\n")),
  row("AUT-06 the global defined, its result a default beside a tuple", TUPLE + DEFINED + "const a = f(1);\nconst n = pick(typeof a === \"number\" ? undefined : pair);\nn[1] = 70;\nconsole.log(n === (pair as number[]), pair);\n"),
];
const REFUSED = row("AUT-07 refused every way: the text of the lowering with neither", TUPLE + "const p = new Proxy({}, {});\nconsole.log(typeof p);\n" + caught("  const a = f(Object.getOwnPropertyDescriptors(pair));\n  console.log(typeof a);\n"));

/** The lowerings chooseLowering asked for, as "crossing shared" flags, and
 * the one it kept. `says` answers for each; a missing answer is a refusal. */
function choose(says: Record<string, "builds" | "throws" | "stops">, sees: { ambient?: boolean; tuple?: boolean; js?: boolean } = {}) {
  const asked: string[] = [];
  const settings: LowerSettings[] = [];
  const used = new Map<string, { module: string; name: string }>();
  setLibHost({ used, imports: () => [...used.values()] } as unknown as LibHostState);
  const at = { getSourceFile: () => ({ fileName: "main.ts" }), getStart: () => 0, end: 1 } as unknown as ts.Expression;
  let kept: LowerResult;
  try {
    kept = chooseLowering({}, () => sees.js === true, (s) => {
      const name = `${s.ambientUnions.on ? "crossing" : "plain"}${s.tupleArms.share ? " shared" : ""}`;
      asked.push(name);
      settings.push(s);
      used.set(name, { module: "m", name: "imported" });
      if (sees.ambient !== false) s.ambientUnions.noteUse(at);
      if (sees.tuple !== false) s.tupleArms.found = true;
      const said = says[name];
      if (said === "throws") throw new Error(name);
      const fence = { code: "SC1090", message: name, loc: { file: "main.ts", start: 0, end: 1 } };
      return {
        module: said === undefined ? null : { functions: [], records: [], unions: [] },
        diagnostics: said === undefined ? [fence] : [],
        runtimeFences: said === "stops" ? [fence] : [],
        wholeProgram: { missing: new Set(said === "stops" ? [name] : []), choices: new Set() },
        name,
      } as unknown as LowerResult;
    // No interface member that closed slots could cover.
    }, (plain) => ({ needed: false, loss: null, note: () => {}, mayBuild: () => false, refused: () => plain }) as unknown as ClosedSlotChoice);
  } finally {
    setLibHost(null);
  }
  // Every lowering has settings of its own; the two without the crossing
  // note the program's uses together.
  expect(new Set(settings.map((s) => s.tupleArms)).size).toBe(settings.length);
  const k = kept as LowerResult & { name: string };
  return { asked, kept: k.name, imports: [...used.keys()], refusedAs: k.refusedAs?.map((d) => d.message) };
}

describe("an ambient union's crossing and shared tuples in one program", () => {
  for (const r of RUNS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  test(REFUSED.id, async () => {
    await checkRefuses(scratch, REFUSED, "'new Proxy'", "getOwnPropertyDescriptors");
    await checkRefuses(scratch, REFUSED, "'new Proxy'", "getOwnPropertyDescriptors", "wasm-native");
  });

  test("AUT-08 a program with neither is lowered once, and one with tuples only as if there were no crossing", () => {
    expect(choose({ plain: "builds" }, { ambient: false, tuple: false }).asked).toEqual(["plain"]);
    expect(choose({ plain: "builds" }, { ambient: false }).asked).toEqual(["plain"]);
    expect(choose({}, { ambient: false, tuple: false }).asked).toEqual(["plain"]);
    expect(choose({ "plain shared": "builds" }, { ambient: false })).toEqual({ asked: ["plain", "plain shared"], kept: "plain shared", imports: ["plain shared"], refusedAs: ["plain"] });
  });

  test("AUT-09 the order: with the crossing before without it, tuples shared only where the plain lowering is refused", () => {
    expect(choose({ plain: "builds", crossing: "builds" })).toMatchObject({ asked: ["plain", "crossing"], kept: "crossing", refusedAs: undefined });
    // The plain lowering builds: tuples are never shared, whatever the crossing needs.
    expect(choose({ plain: "builds", "crossing shared": "builds" })).toMatchObject({ asked: ["plain", "crossing"], kept: "plain" });
    // The baseline shares its tuples: one that copies them loses that.
    expect(choose({ crossing: "builds", "plain shared": "builds", "crossing shared": "builds" })).toMatchObject({ asked: ["plain", "plain shared", "crossing shared"], kept: "crossing shared" });
    expect(choose({ "plain shared": "builds" })).toMatchObject({ kept: "plain shared", refusedAs: ["plain"] });
    // Refused both ways without the crossing.
    expect(choose({ crossing: "builds", "crossing shared": "builds" }).kept).toBe("crossing");
    expect(choose({ "crossing shared": "builds" }).kept).toBe("crossing shared");
    expect(choose({}).kept).toBe("plain");
    expect(choose({}, { js: true }).asked).toEqual(["plain", "crossing"]);
  });

  test("AUT-10 a lowering that throws or stops more is not kept, and leaves no host import", () => {
    for (const bad of ["throws", "stops"] as const) {
      expect(choose({ plain: "builds", crossing: bad })).toMatchObject({ kept: "plain", imports: ["plain"] });
      expect(choose({ "plain shared": "builds", "crossing shared": bad })).toEqual({ asked: ["plain", "plain shared", "crossing shared"], kept: "plain shared", imports: ["plain shared"], refusedAs: ["plain"] });
    }
    // Without the crossing an exception is the program's own.
    expect(() => choose({ plain: "throws" })).toThrow("plain");
    expect(() => choose({ "plain shared": "throws" })).toThrow("plain shared");
  });
});
