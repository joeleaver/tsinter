/* The repeated pass for new types with named members is left out when it could
 * not differ from the one before (lower-entry.ts, array-extras/live-types.ts,
 * types/pass-memory.ts). It may only save time: each row builds to the same
 * bytes and messages with the pass left out, made and compared, and made as
 * before; and the rows say how many passes a build takes, so that neither a
 * pass too few nor one too many goes unseen. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { analyze, compile, renderCoverage } from "../src/index.js";
import type { IrType, SrcLoc } from "../src/ir/nodes.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { armFailureNote, noteArmFailure } from "../src/frontend/lowering/arm-failures.js";
import { LiveTypes } from "../src/frontend/lowering/array-extras/live-types.js";
import { markIteratorLambda } from "../src/frontend/lowering/lower-iterables.js";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { describe as described, PassCheck, setPassCheck } from "../src/frontend/lowering/pass-check.js";
import { walksItself } from "../src/frontend/lowering/regex/match-walks.js";
import { mapType, MapTypeBudgetError } from "../src/frontend/types/map-type.js";
import { alreadyMapped, forgetRememberedTypes } from "../src/frontend/types/remembered-types.js";
import { notePassMemory, passMemoryGrown, passMemorySize } from "../src/frontend/types/pass-memory.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import * as ad from "../src/frontend/ts7/adapter.js";
import { BOUND_PARTS_ROWS } from "./bound-parts-rows.js";
import { checkRow, scratchDir } from "./top10-paperclip-rows.js";
import { options7 } from "./ts7/harness.js";

const scratch = scratchDir("skip-pass");
afterEach(() => {
  setPassCheck(null);
  vi.restoreAllMocks();
});

/** An array type whose values may carry `tag`, and a plain array of its core. */
const TAGGED = `interface Tagged extends Array<number> { tag?: string }
function tagged(): Tagged { const t: Tagged = [1, 2]; t.tag = "x"; return t; }
const plain: number[] = [3, 4];
`;
/** A record given attributes. */
const DEFINED = `function def(o: Record<string, number>): void { Object.defineProperty(o, "a", { value: 1, enumerable: true }); }
const r: Record<string, number> = {};
def(r);
`;
/** The record is mapped after an interface that takes its layout once its keys
 * are known: the two are one record then, with another number. */
const RENUMBERED = `interface Named { readonly name: number; readonly [k: string]: number }
function show(n: Named): void { console.log(n.name); }
${DEFINED}show({ name: 1 });
`;
const KEYS = `${TAGGED}function f(a: number[]): string { return Object.keys(a).join(); }
console.log(f(plain), f(tagged()));
`;
const PRINT = `${TAGGED}function f(a: number[]): void { console.log(a); }
f(plain); f(tagged());
`;

interface PassRow {
  id: string;
  src: string;
  /** Passes that go into the build, and those left out. */
  passes: number;
  leftOut: number;
  /** Why the others were made again. */
  again?: Record<string, number>;
  /** Its refusal, where it has one: it can't run. */
  refuses?: string;
}

const ROWS: PassRow[] = [
  { id: "SP-NONE an array type with a member that nothing prints or lists", passes: 1, leftOut: 1,
    src: `${TAGGED}console.log(plain.length, tagged().length);\n` },
  { id: "SP-FREEZE freezing asks nothing", passes: 1, leftOut: 1,
    src: `${TAGGED}function f(a: number[]): boolean { Object.freeze(a); return Object.isFrozen(a); }\nconsole.log(f(plain), f(tagged()));\n` },
  { id: "SP-DEFINE a record with attributes that nothing writes: the pass for its keys still comes", passes: 2, leftOut: 1,
    src: `${DEFINED}console.log(1);\n` },
  { id: "SP-KEYS Object.keys asks", passes: 2, leftOut: 0, again: { asked: 1 }, src: KEYS },
  { id: "SP-PRINT a printer asks", passes: 2, leftOut: 0, again: { asked: 1 }, src: PRINT },
  { id: "SP-FORIN for-in asks", passes: 2, leftOut: 0, again: { asked: 1 },
    src: `${TAGGED}function f(a: number[]): string { let s = ""; for (const k in a) s += k; return s; }\nconsole.log(f(plain), f(tagged()));\n` },
  { id: "SP-HASOWN hasOwnProperty asks", passes: 2, leftOut: 0, again: { asked: 1 },
    src: `${TAGGED}function f(a: number[]): boolean { return a.hasOwnProperty("tag"); }\nconsole.log(f(plain), f(tagged()));\n` },
  { id: "SP-WRITE the search for writes to a record with attributes asks, also while none is known", passes: 3, leftOut: 0, again: { asked: 1 },
    src: `"use strict";\n${DEFINED}try { r["a"] = 2; } catch (e) { console.log("no"); }\ntry { delete r["a"]; } catch (e) { console.log("no"); }\nconsole.log(r["a"]);\n` },
  { id: "SP-DYN so does the one for views", passes: 3, leftOut: 0, again: { asked: 1 }, refuses: "a record that Object.defineProperty gave attributes",
    src: `${DEFINED}const u: unknown = r; console.log(typeof u, u);\n` },
  { id: "SP-ISFROZEN and isFrozen of such a record", passes: 3, leftOut: 0, again: { asked: 1 },
    src: `${DEFINED}console.log(Object.isFrozen(r), Object.isSealed(r));\n` },
  { id: "SP-UNKNOWN keys of a type parameter's value: which type is not known without mapping it", passes: 2, leftOut: 0, again: { unknown: 1 },
    src: `${TAGGED}function names<T extends object>(o: T): string { return Object.keys(o).join(); }\nconsole.log(names(tagged()));\n` },
  { id: "SP-RENUMBERED the pass for a record's keys gives it another number, so its type is new twice", passes: 2, leftOut: 2, src: RENUMBERED },
  { id: "SP-HALF where a type is not known, only the repeat after that pass is made", passes: 3, leftOut: 1, again: { unknown: 1 },
    src: `${RENUMBERED}function names<T extends object>(o: T): string { return Object.keys(o).join(); }\nconsole.log(names({ b: 1 }));\n` },
];

let nth = 0;
/** What a build of `src` gives: its bytes or none, and its messages. */
async function build(src: string, check: PassCheck | null, others: Record<string, string> = {}): Promise<{ bytes: string | null; messages: string[] }> {
  // One folder for every build of a row: messages and bytes can name it.
  const dir = join(scratch, `build-${nth}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  for (const [name, text] of Object.entries({ ...others, "main.ts": src })) writeFileSync(join(dir, name), text);
  const outPath = join(dir, "p.wasm");
  rmSync(outPath, { force: true });
  setPassCheck(check);
  try {
    const res = await compile(entry, { outPath, outDir: dir, backend: "wasm" });
    return {
      bytes: res.ok ? readFileSync(outPath).toString("base64") : null,
      messages: (res.ok ? [] : res.diagnostics).map((d) => `${d.code} ${d.message} ${d.loc.file}:${d.loc.start}:${d.loc.end}`),
    };
  } finally {
    setPassCheck(null);
  }
}

describe("a pass left out", () => {
  for (const row of ROWS) {
    test(row.id, async () => {
      nth++;
      const never = new PassCheck("never");
      const before = await build(row.src, never);
      const count = new PassCheck("count");
      const now = await build(row.src, count);
      expect(now).toEqual(before);
      expect(await build(row.src, new PassCheck("compare"))).toEqual(before);
      expect([count.passes, count.leftOut, Object.fromEntries(count.madeAgain)]).toEqual([row.passes, row.leftOut, row.again ?? {}]);
      expect(never.passes).toBe(row.passes + row.leftOut);
      if (row.refuses !== undefined) expect(before.messages.join("\n")).toContain(row.refuses);
      else await checkRow(scratch, { id: row.id, files: { "main.ts": row.src } }, "wasm");
    }, 240_000);
  }

  // A pass left out read an entry of the one before it here, and the build
  // that makes it stopped with SC9001 (bound-parts-leftover.test.ts, which also
  // runs these against Node).
  for (const row of BOUND_PARTS_ROWS) {
    test(`SP-LEFTOVER ${row.id}`, async () => {
      nth++;
      const { "main.ts": src, ...others } = row.files;
      const never = await build(src!, new PassCheck("never"), others);
      expect(never.messages).toEqual([]);
      const count = new PassCheck("count");
      expect(await build(src!, count, others)).toEqual(never);
      expect(await build(src!, new PassCheck("compare"), others)).toEqual(never);
      expect([count.passes, count.leftOut]).toEqual(row.id.startsWith("BP-NOTAG") ? [2, 0] : [2, 2]);
    }, 240_000);
  }

  test("SP-NEEDED where a question was asked but not noted, the program is wrong, and the comparison says so", async () => {
    nth++;
    const right = [await build(KEYS, null), await build(PRINT, null)];
    vi.spyOn(LiveTypes.prototype, "grow").mockReturnValue(null);
    // Without the second pass Object.keys and the printer miss `tag`.
    const wrong = [await build(KEYS, null), await build(PRINT, null)];
    expect(wrong[0]).not.toEqual(right[0]);
    expect(wrong[1]).not.toEqual(right[1]);
    await expect(checkRow(scratch, { id: "SP-NEEDED", files: { "main.ts": PRINT } }, "wasm")).rejects.toThrow();
    await expect(build(KEYS, new PassCheck("compare"))).rejects.toThrow(/a pass left out differs from the one kept in /);
    await expect(build(PRINT, new PassCheck("compare"))).rejects.toThrow(/a pass left out differs from the one kept in /);
  }, 240_000);

  test("SP-MEMORY a pass that filled a table all passes share is made again", async () => {
    nth++;
    const src = ROWS[0]!.src;
    const run = Lowerer.prototype.run;
    vi.spyOn(Lowerer.prototype, "run").mockImplementation(function (this: Lowerer) {
      notePassMemory("arm failure");
      return run.call(this);
    });
    const count = new PassCheck("count");
    await build(src, count);
    expect([count.passes, count.leftOut, [...count.madeAgain]]).toEqual([2, 0, [["arm failure", 1]]]);
  }, 120_000);

  test("SP-COVERAGE the lowering of unreached code knows the types of the pass left out", () => {
    const dir = mkdtempSync(join(scratch, "coverage-"));
    const entry = join(dir, "main.ts");
    writeFileSync(entry, `${TAGGED}export function unused(a: number[]): string { return Object.keys(a).join() + String(a); }\nconsole.log(plain.length, tagged().length);\n`);
    const cover = (check: PassCheck) => {
      setPassCheck(check);
      const { coverage } = analyze(entry, { backend: "wasm" });
      return { text: renderCoverage(coverage), stats: coverage.stats, fences: coverage.runtimeFences, messages: coverage.diagnostics };
    };
    const lives: LiveTypes[] = [];
    const run = Lowerer.prototype.run;
    vi.spyOn(Lowerer.prototype, "run").mockImplementation(function (this: Lowerer) {
      lives.push(this.extrasLive);
      return run.call(this);
    });
    const count = new PassCheck("count");
    const now = cover(count);
    expect(count.leftOut).toBe(1);
    expect(lives.at(-1)!.has(NUMBERS)).toBe(true);
    expect(now).toEqual(cover(new PassCheck("never")));
  }, 120_000);
});

const NUMBERS: IrType = { kind: "array", elem: { kind: "f64" } };
const STRINGS: IrType = { kind: "array", elem: { kind: "string" } };

describe("the set of types", () => {
  test("SP-SET notes each no, and grows only by types nobody asked about", () => {
    const live = new LiveTypes().with(new Set(["array<f64>"]));
    expect([live.has(NUMBERS), live.has(STRINGS)]).toEqual([true, false]);
    expect(live.grow(new Set(["array<bool>", "array<string>"]))).toBe("asked");
    expect(live.holdsAll(new Set(["array<bool>"]))).toBe(false);
    expect(live.grow(new Set(["array<bool>"]))).toBe(null);
    expect(live.holdsAll(new Set(["array<f64>", "array<bool>"]))).toBe(true);
    // A new pass starts with the types and without the questions.
    expect(new LiveTypes(live).grow(new Set(["array<string>"]))).toBe(null);
  });

  test("SP-MAPPED maps only where some type is live, else a type it can't name counts as asked", () => {
    const map = vi.fn(() => NUMBERS);
    const none = new LiveTypes();
    expect(none.mapped(() => STRINGS, map)).toEqual(STRINGS);
    expect(none.grow(new Set())).toBe(null);
    expect(none.mapped(() => undefined, map)).toBe(null);
    expect(map).not.toHaveBeenCalled();
    expect(none.grow(new Set(["array<f64>"]))).toBe("unknown");
    expect(new LiveTypes().with(new Set(["array<f64>"])).mapped(() => undefined, map)).toEqual(NUMBERS);
  });

  test("SP-SEALED can't be asked unseen (the typecheck of this file is the test)", () => {
    const live = new LiveTypes();
    // @ts-expect-error no size
    expect(live.size).toBe(undefined);
    // @ts-expect-error no walk
    expect(() => [...live]).toThrow();
    // @ts-expect-error a question takes the type, not its key
    expect(() => live.has("array<f64>")).not.toThrow(RangeError);
  });

  test("SP-DESCRIBE the comparison tells apart what differs", () => {
    const one = { a: 1 };
    expect(described([one, one])).not.toBe(described([one, { a: 1 }]));
    expect(described(0)).not.toBe(described(-0));
    expect(described("1")).not.toBe(described(1));
    expect(described({ a: undefined })).not.toBe(described({}));
    expect(described(new Map([[1, 2]]))).not.toBe(described(new Map([[1, 3]])));
    expect(described([one, new Set([1])])).toBe(described([{ a: 1 }, new Set([1])]));
    let deep: unknown = null;
    for (let i = 0; i < 100_000; i++) deep = { deep };
    expect(described(deep)).toBe(described(deep));
  });
});

const host = new ad.Ts7Host();
const programs: ad.Ts7Program[] = [];
afterAll(() => {
  for (const p of programs.reverse()) p.dispose();
  host.close();
});

/** Runs `body` on a lowering of `text` that has lowered nothing. */
function withLowerer(text: string, body: (l: Lowerer, main: ad.SourceFile, alias: (name: string) => ad.Type) => void): void {
  withSourceWorld(() => {
    const path = join(mkdtempSync(join(tmpdir(), "skip-pass-")), "main.ts");
    writeFileSync(path, text);
    const p = host.createProgram([path, ambientDtsPath(), fallbackDtsPath()], options7());
    programs.push(p);
    const main = p.getSourceFile(path)!;
    const l = new Lowerer(p, main, [main], false, { sharedDynamic: true });
    body(l, main, (name) => l.checker.getTypeAtLocation(main.statements.filter(ad.isTypeAliasDeclaration).find((a) => a.name.text === name)!.name));
    rmSync(join(path, ".."), { recursive: true, force: true });
  });
}

/** The table that got an entry while `run` ran, or null. */
function filled(run: () => void): string | null {
  const before = passMemorySize();
  run();
  return passMemoryGrown(before);
}

describe("tables that outlive a pass tell of new entries, once", () => {
  test("SP-ARM an arm failure counts where the pass asked for it before", () => {
    withLowerer("export {};\n", (l, main) => {
      const at = (start: number): SrcLoc => ({ file: main.fileName, start, end: start + 1 }) as SrcLoc;
      const why = { text: "why" };
      expect(filled(() => noteArmFailure(l, [at(1)], "arm", why))).toBe(null);
      expect(armFailureNote(l, at(1))).toContain("why");
      expect(armFailureNote(l, at(2))).toBe("");
      expect(filled(() => noteArmFailure(l, [at(2)], "arm", why))).toBe("arm failure");
      expect(filled(() => noteArmFailure(l, [at(2)], "arm", why))).toBe(null);
    });
  });

  test("SP-NODES iterator functions and walks", () => {
    withLowerer("f(); g();\nfunction f() {} function g() {}\nexport {};\n", (_l, main) => {
      const call = (main.statements[0] as ad.ExpressionStatement).expression;
      expect(filled(() => markIteratorLambda(call))).toBe("iterator function");
      expect(filled(() => markIteratorLambda(call))).toBe(null);
      expect(filled(() => walksItself(call))).toBe("walk that takes the position");
      expect(filled(() => walksItself(call))).toBe(null);
    });
  });

  test("SP-GROUP a recursive record that can't be mapped as a group", () => {
    // It reads the function's type parameter, which the group's one answer can't.
    withLowerer("function f<V>(v: V) { interface P { next: P | null; v: V } type T = P; }\nexport {};\n", (l, main) => {
      const fn = main.statements[0] as ad.FunctionDeclaration;
      const type = fn.body!.statements.find(ad.isTypeAliasDeclaration)!;
      const alias = (_: string): ad.Type => l.checker.getTypeAtLocation(type.name);
      l.typeParamBindings = new Map([[l.checker.getTypeAtLocation(fn.typeParameters![0]!.name).getSymbol()!, { kind: "f64" }]]);
      expect(filled(() => mapType(alias("T"), l.typeCtx))).toBe("record group mapped per path");
      expect(filled(() => mapType(alias("T"), l.typeCtx))).toBe(null);
    });
  });

  test("SP-BUDGET a type past the step budget", () => {
    const at = (k: number): string => `N${k % 30}`;
    const ast = Array.from({ length: 30 }, (_, i) =>
      `interface N${i} { kind: "n${i}"; left: ${at(i + 1)} | ${at(i + 2)} | null; right: Array<${at(i + 3)} | ${at(i + 5)}>; meta: { start: number; inner: ${at(i + 7)} | ${at(i + 11)} | null } }`).join("\n");
    const groups = process.env["TSINTER_RECURSIVE_GROUPS"];
    process.env["TSINTER_RECURSIVE_GROUPS"] = "off";
    try {
      withLowerer(`${ast}\ntype Big = N0; export {};\n`, (l, _main, alias) => {
        expect(filled(() => expect(() => mapType(alias("Big"), l.typeCtx)).toThrow(MapTypeBudgetError))).toBe("exhausted type");
      });
    } finally {
      if (groups === undefined) delete process.env["TSINTER_RECURSIVE_GROUPS"];
      else process.env["TSINTER_RECURSIVE_GROUPS"] = groups;
    }
  });

  test("SP-FORGOTTEN no answer from before a type passed the budget is given", () => {
    withLowerer("type A = number[]; export {};\n", (l, _main, alias) => {
      const a = alias("A");
      expect(alreadyMapped(a, l.typeCtx)).toBe(undefined);
      const answer = mapType(a, l.typeCtx);
      expect(alreadyMapped(a, l.typeCtx)).toBe(answer);
      // What mapType does at the budget (SP-BUDGET): types that mapped may refuse now.
      forgetRememberedTypes();
      expect(alreadyMapped(a, l.typeCtx)).toBe(undefined);
    });
  });

  test("SP-THEN a generic method lowered as a thenable's then", async () => {
    nth++;
    const before = passMemorySize();
    await build(`const lazy = (): PromiseLike<void> => ({
  then<A = void, B = never>(done?: ((value: void) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return new Promise<void>((resolve) => { setTimeout(resolve, 1); }).then(done, failed);
  },
});
void (async () => { await lazy(); console.log("done"); })();
`, null);
    expect(passMemoryGrown(before)).toBe("thenable's then");
  }, 120_000);
});
