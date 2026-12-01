/* GH #266: coverage counts a statement as failed when a rejected construct
 * deferred to a runtime fence below it, and only then
 * (src/frontend/lowering/fence-accounting.ts). Every row states the whole
 * count on the wasm lane; the rows on rejections no counted statement
 * answers for state it on the default analysis too (no binary is built). */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import type { ScrDiagnostic } from "../src/diagnostics/diagnostic.js";
import { FenceLedger } from "../src/frontend/lowering/fence-accounting.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import { analyze, compile, renderCoverage } from "../src/index.js";

const root = join(import.meta.dirname, "../../..");
const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh266-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const NEVER = "if (process.argv.length > 99)";
const lineOf = (src: string, at: number): number => src.slice(0, at).split("\n").length;

type Lane = "wasm" | "legacy";
const coverageOf = (file: string, lane: Lane = "wasm") => analyze(file, lane === "wasm" ? { backend: "wasm" } : {}).coverage;

/** [total, failed, island] and the lines of the ledger's fences. */
function count(file: string, lane: Lane = "wasm"): { stats: number[]; fences: number[] } {
  const src = readFileSync(file, "utf8");
  const coverage = coverageOf(file, lane);
  expect(coverage.diagnostics).toEqual([]);
  const s = coverage.stats;
  return {
    stats: [s.statementsTotal, s.statementsFailed, s.statementsIsland],
    fences: (coverage.runtimeFences ?? []).map((d) => lineOf(src, d.loc.start)),
  };
}

const ROWS: [name: string, src: string, stats: number[], fences: number[]][] = [
  ["an object member (its block is not failed too)", `${NEVER} {\n  console.log({ m: Math });\n}\n`, [2, 1, 0], [2]],
  ["a concise lambda body", `const f = () => ["x"].includes(Math);\n${NEVER} {\n  console.log(f());\n}\n`, [3, 1, 0], [1]],
  ["a callback inside an inner statement", `${NEVER} {\n  ["a"].forEach((x) => console.log({ m: Math }, x));\n}\n`, [2, 1, 0], [2]],
  ["a method of an object literal: only the inner statement", `const o = { run() { console.log({ m: Math }); } };\n${NEVER} {\n  o.run();\n}\n`, [4, 1, 0], [1]],
  ["a function lowered on demand: never its caller", `function f(x) { const y = [x].includes(Math); return y; }\n${NEVER} {\n  console.log(f("a"));\n  console.log(f(1));\n}\n`, [5, 1, 0], [1]],
  ["an instance field", `class A { m = (() => ["x"].includes(Math))(); }\n${NEVER} console.log(new A().m);\n`, [3, 1, 0], [1]],
  ["a static field", `class A { static m = (() => ["x"].includes(Math)); }\n${NEVER} console.log(typeof A.m);\n`, [3, 1, 0], [1]],
  ["a super() call's argument", `class B { constructor(f) { this.f = f; } }\nclass A extends B { constructor() { super(() => ["x"].includes(Math)); } }\n${NEVER} console.log(typeof new A().f);\n`, [4, 1, 0], [2]],
];

describe("a rejected construct deferred below its statement", () => {
  test.each(ROWS)("%s", (name, src, stats, fences) => {
    const file = join(scratch, `${name.replace(/\W+/g, "-")}.js`);
    writeFileSync(file, src);
    expect(count(file)).toEqual({ stats, fences });
  });

  test("a stub builtin touch: one failed statement, not 'fully static'", () => {
    const file = join(root, "tests/fixtures/node-types/import-fences.ts");
    expect(count(file)).toEqual({ stats: [4, 1, 0], fences: [14] });
    expect(renderCoverage(analyze(file, { backend: "wasm" }).coverage)).not.toContain("fully static");
  });
});

describe("a rejection no counted statement answers for", () => {
  const CLS =
    "class A { foo() { return 4; } }\n" +
    "class B extends A { constructor() { super(); this.foo = () => 3; } static s() { return 1; } }\n";
  const FN = "function g(a, ...[b]) { return a; }\n";
  // A class or function declaration is not a counted statement. `unreached`
  // is the lines of the unreached remainder's rejections. No row is "fully
  // static" on either lane, and the report names each rejection once: in
  // the fences' group when it is a runtime fence too, else as unreached.
  const UNCOUNTED: [name: string, src: string, stats: number[], fences: number[], unreached: number[]][] = [
    // The export lowers clean and runs like Node: it does not count as failed.
    ["a class, module.exports = { B }", `${CLS}module.exports = { B };\n`, [1, 0, 0], [2], [2]],
    ["a function, module.exports = { g }", `${FN}module.exports = { g };\n`, [1, 0, 0], [1], [1]],
    // The contrasts: nothing flushes, or the exporting statement fails itself.
    ["a class, exports.B = B", `${CLS}exports.B = B;\n`, [1, 0, 0], [], [2]],
    ["a function, exports.g = g", `${FN}exports.g = g;\n`, [1, 1, 0], [1, 2], []],
    ["a class nothing uses", `${CLS}console.log(1);\n`, [1, 0, 0], [], [2]],
    ["a function nothing uses", `${FN}console.log(1);\n`, [1, 0, 0], [], [1]],
    // The flush happens in a body only the remainder pass lowers.
    ["a class an unreached function returns", `${CLS}function never() { return { B }; }\nconsole.log(1);\n`, [1, 0, 0], [], [2]],
    ["a function an unreached function returns", `${FN}function never() { return { g }; }\nconsole.log(1);\n`, [1, 0, 0], [], [1]],
    // The flush happens below a reached statement, which counts for its own
    // "uses of" rejection and not for the declaration's.
    ["a class a lambda returns", `${CLS}const f = () => ({ B });\nconsole.log(typeof f);\n`, [2, 1, 0], [2, 3, 3], [2]],
    ["a function a lambda returns", `${FN}const f = () => ({ g });\nconsole.log(typeof f);\n`, [2, 1, 0], [1, 2], [1]],
    ["a class a reached function returns", `${CLS}function used() { return { B }; }\nconsole.log(typeof used);\n`, [2, 1, 0], [2, 3], [2]],
    ["a function a reached function returns", `${FN}function used() { return { g }; }\nconsole.log(typeof used);\n`, [2, 1, 0], [1, 2], [1]],
    ["a class an unreached lambda returns", `${CLS}function never() { return () => ({ B }); }\nconsole.log(1);\n`, [1, 0, 0], [], [2]],
    ["a function an unreached lambda returns", `${FN}function never() { return () => ({ g }); }\nconsole.log(1);\n`, [1, 0, 0], [], [1]],
    // A construct in the declaration itself, outside every statement of its body.
    ["a parameter's default", `function f(a = { m: Math }) { return a; }\n${NEVER} console.log(f());\n`, [2, 0, 0], [1], [1]],
    ["a method parameter's default", `class P { m(a = (() => ["x"].includes(Math))()) { return a; } }\n${NEVER} console.log(new P().m());\n`, [3, 0, 0], [1], [1]],
  ];
  describe.each(["wasm", "legacy"] as const)("%s lane", (lane) => {
    test.each(UNCOUNTED)("%s", (name, src, stats, fences, unreached) => {
      const file = join(scratch, `uncounted-${name.replace(/\W+/g, "-")}.js`);
      writeFileSync(file, src);
      const coverage = coverageOf(file, lane);
      const uncounted = coverage.unreached?.diagnostics ?? [];
      const unreachedLines = uncounted.map((d) => lineOf(src, d.loc.start));
      expect({ ...count(file, lane), unreached: unreachedLines }).toEqual({ stats, fences, unreached });
      const report = renderCoverage(coverage).split("\n");
      expect(report.filter((l) => /fully static|builds with --dynamic/.test(l))).toEqual([]);
      const heading = (text: string): number => report.findIndex((l) => l.includes(text));
      for (const d of uncounted) {
        // The report's entries drop this suffix.
        const entry = d.message.replace(/ (?:is|are) not supported yet$/, "");
        const at = report.flatMap((l, n) => (l.includes(entry) ? [n] : []));
        expect(at.length).toBe(1);
        const unreachedAt = heading("in unreached code");
        if (coverage.runtimeFences?.includes(d)) {
          expect(at[0]).toBeGreaterThan(heading("deferred to runtime"));
          if (unreachedAt >= 0) expect(at[0]).toBeLessThan(unreachedAt);
        } else {
          expect(unreachedAt).toBeGreaterThan(0);
          expect(at[0]).toBeGreaterThan(unreachedAt);
        }
      }
    });
  });

  // The site's own choice, whatever it counts: the statement around it lowered clean.
  test("the flush below a clean statement records the declaration as a collection failure", () => {
    const record = vi.spyOn(FenceLedger.prototype, "record");
    try {
      const file = join(scratch, "flush-kind.js");
      writeFileSync(file, `${CLS}module.exports = { B };\n`);
      coverageOf(file);
      const kinds = record.mock.calls.filter(([, ...ds]) => ds.length > 0).map(([kind]) => kind);
      expect([...new Set(kinds)]).toEqual(["collection"]);
    } finally {
      record.mockRestore();
    }
  });

  // streamzoo's `const fmt = (c) => ...`: an emitter callback in a function
  // declaration instantiates it before the const's statement lowers (clean).
  test("a rejection recorded before its statement opens", () => {
    const main = join(root, "tests/fixtures/npm/cases/stream-shims/main.ts");
    const { coverage } = analyze(main, { backend: "wasm", dynamic: true, npmStatic: "auto" });
    const uncounted = (coverage.unreached?.diagnostics ?? []).map((d) => `${d.code} ${d.loc.file.split("/").at(-2)}:${lineOf(readFileSync(d.loc.file, "utf8"), d.loc.start)}`);
    expect(uncounted).toEqual(["SC2020 streamzoo:19"]);
  });
});

describe("the ledger itself", () => {
  const FILE = "/a.js";
  const at = (start: number): ScrDiagnostic =>
    ({ code: "SC1090", message: `construct at ${start}`, loc: { file: FILE, start, end: start + 1 } }) as ScrDiagnostic;
  const node = (pos: number, end: number): ts.Node =>
    ({ pos, end, getStart: () => pos, getEnd: () => end, getSourceFile: () => ({ fileName: FILE }) }) as unknown as ts.Node;
  function ledger() {
    const stats = { statementsTotal: 0, statementsFailed: 0, statementsIsland: 0, functionsSkipped: 0 };
    const byFile = new Map<string, { total: number; failed: number; island: number }>();
    const bumpFileStat = (file: string, kind: "total" | "failed" | "island"): void => {
      const s = byFile.get(file) ?? { total: 0, failed: 0, island: 0 };
      byFile.set(file, s);
      s[kind]++;
    };
    const host = { stats, statsByFile: byFile, bumpFileStat, suppressStats: false };
    return { l: new FenceLedger(host), host, counts: () => [stats, byFile.get(FILE)].map((s) => Object.values(s!).slice(0, 3)) };
  }
  // No known program records a rejection after its statement closed.
  test.each(["static", "island", "failed"] as const)("a rejection after its %s statement closed counts there, once", (lowered) => {
    const { l, counts } = ledger();
    const outer = l.begin(node(0, 100), true);
    const inner = l.begin(node(10, 50), true);
    l.finish(inner, lowered);
    l.finish(outer, "static");
    l.record("rejected", at(20));
    l.record("rejected", at(30));
    expect(counts()).toEqual([[2, 1, 0], [2, 1, 0]]);
    expect(FenceLedger.uncountedRejections([l], [])).toEqual([]);
  });
  test("a late rejection outside every statement, or while statistics are suppressed, counts nobody", () => {
    const { l, host, counts } = ledger();
    l.finish(l.begin(node(0, 50), true), "static");
    l.record("rejected", at(60));
    host.suppressStats = true;
    l.record("rejected", at(20));
    expect(counts()).toEqual([[1, 0, 0], [1, 0, 0]]);
    expect(FenceLedger.uncountedRejections([l], []).map((d) => d.loc.start)).toEqual([60, 20]);
  });
  test("a rejection before its statement opens counts nobody and is reported", () => {
    const { l, counts } = ledger();
    l.record("rejected", at(20));
    l.finish(l.begin(node(0, 50), true), "static");
    expect(counts()).toEqual([[1, 0, 0], [1, 0, 0]]);
    expect(FenceLedger.uncountedRejections([l], []).map((d) => d.loc.start)).toEqual([20]);
  });
  test.each([
    ["no statement contains it", "static", 60, [60]],
    ["the statement that contains it did not fail", "static", 20, [20]],
    ["the statement that contains it failed", "failed", 20, []],
  ] as const)("a collection failure: %s", (_name, lowered, start, uncounted) => {
    const { l, counts } = ledger();
    l.finish(l.begin(node(0, 100), true), "failed"); // an outer failure answers for nothing inside another statement
    l.finish(l.begin(node(10, 100), true), "static");
    l.finish(l.begin(node(10, 50), true), lowered);
    l.record("collection", at(start));
    const failed = lowered === "failed" ? 2 : 1;
    expect(counts()).toEqual([[3, failed, 0], [3, failed, 0]]);
    expect(FenceLedger.uncountedRejections([l], []).map((d) => d.loc.start)).toEqual(uncounted);
  });
  test("a dropped probe takes its constructs back, never a declaration's rejection", () => {
    const { l } = ledger();
    const [construct, declaration] = [at(60), at(70)];
    l.record("collection", declaration);
    l.record("rejected", construct);
    l.remove([construct, declaration]);
    expect(l.length).toBe(0);
    expect(FenceLedger.uncountedRejections([l], [])).toEqual([declaration]);
    expect(FenceLedger.uncountedRejections([l, l], [])).toEqual([declaration]);
    expect(FenceLedger.uncountedRejections([l, l], [at(70)])).toEqual([]);
  });
});

describe("a validation ladder's last step", () => {
  // The call lowered and throws Node's own errors: in the ledger, uncounted.
  test.each([
    ["2595-fs-arg-ladders.cjs", 24],
    ["2596-net-arg-ladders.cjs", 1],
    ["2597-dgram-send-ladders.cjs", 18],
    ["2598-tls-arg-ladders.cjs", 2],
  ])("%s: %i fences, no failed statement", (name, n) => {
    const { stats, fences } = count(join(root, "tests/corpus", name));
    expect(stats[1]).toBe(0);
    expect(fences.length).toBe(n);
  });
});

describe("a whole-module pass's verdict", () => {
  // The sites lowered; the stop is at run time (SEMANTICS.md S125, S149 (c), S115).
  test.each([
    [
      "a dynamic Object.fromEntries crossing (S125)",
      "function removeUndefined<T extends Record<string, unknown>>(input: T): T {\n" +
      "  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as T;\n" +
      "}\n" +
      "if (process.argv.length > 99) { const a = { o: { n: 1 } }; const b = removeUndefined(a); b.o.n = 2; console.log(a.o.n, b.o.n); }\n",
      [6, 0, 0],
      [2],
    ],
    [
      "a class view's set() (S115)",
      "class K { items: number[] = [1]; n = 1; }\n" +
      "const x: any = new K();\n" +
      "if (process.argv.length > 99) { x.items = [2]; console.log(x.items); }\n",
      [6, 0, 2],
      [2],
    ],
  ])("%s: in the ledger, uncounted, not unreached", (name, src, stats, fences) => {
    const file = join(scratch, `pass-${name.replace(/\W+/g, "-")}.ts`);
    writeFileSync(file, src);
    expect(count(file)).toEqual({ stats, fences });
    expect(coverageOf(file).unreached?.diagnostics ?? []).toEqual([]);
  });
});

describe("the analyzer and the build agree on the @deferred-fences programs", () => {
  // `build` is every fence in the built module, by the position its message
  // names. 2825's two at 13 and 14 are not rejections: Array.prototype.map's
  // run-time stop on an array that may hold holes (SEMANTICS.md S110). In
  // 2616 the statement at line 25 fails on the class at line 20, whose
  // rejection its fence names; the ledger lists both.
  test.each([
    ["1614-js-fence-dodges.cjs", 1, [15], [15]],
    ["2616-js-collect-probe-defers.js", 2, [20, 25, 26], [20, 26]],
    ["2824-builtin-global-values.js", 8, [30, 33, 37, 40, 43, 46, 49, 56], [30, 33, 37, 40, 43, 46, 49, 56]],
    ["2825-variadic-callback-object-args.js", 4, [16, 19, 22, 25], [13, 14, 16, 19, 22, 25]],
  ])("%s", async (name, failed, ledger, build) => {
    const file = join(root, "tests/corpus", name);
    const { stats, fences } = count(file);
    expect(stats[1]).toBe(failed);
    expect(fences.sort((a, b) => a - b)).toEqual(ledger);
    const dir = mkdtempSync(join(scratch, "ir-"));
    const res = await compile(file, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr: true });
    expect(res.ok).toBe(true);
    const built: number[] = [];
    JSON.parse(readFileSync(join(dir, `${name.replace(/\.c?js$/, "")}.ir.json`), "utf8"), (_k, v: unknown) => {
      const s = v as { kind?: string; message?: string } | null;
      if (s !== null && typeof s === "object" && s.kind === "runtimeFence") built.push(Number(/:(\d+)\]$/.exec(s.message ?? "")?.[1]));
      return v;
    });
    expect(built.sort((a, b) => a - b)).toEqual(build);
  });
});
