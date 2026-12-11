/* GH #266: coverage counts a statement as failed when a rejected construct
 * deferred to a runtime fence below it, and only then
 * (src/frontend/lowering/fence-accounting.ts). Every row states the whole
 * count on the wasm lane; the rows on rejections no counted statement
 * answers for state it on the default analysis too (no binary is built). */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import type { ScrDiagnostic } from "../src/diagnostics/registry/diagnostic.js";
import { FenceLedger } from "../src/frontend/lowering/fence-accounting.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import { analyze, compile, renderCoverage } from "../src/index.js";

const root = join(import.meta.dirname, "../../..");
const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh266-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const NEVER = "if (process.argv.length > 99)";
const lineOf = (src: string, at: number): number => src.slice(0, at).split("\n").length;

// "default": a flagless analyze(), which lowers for wasm-native.
type Lane = "wasm" | "default";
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

const MIXIN = (body: string) => `const M = (B) => class extends B {\n${body}\n};\nclass C { v() { return "abc"; } }\nclass D { v() { return 4; } }\nclass E1 extends M(C) {}\nclass F1 extends M(D) {}\n`;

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

  // The initializer or the super() call fails itself: a build diagnostic.
  test.each([
    ["a static field", `class A { static s = ["x"].includes(Math); }\n${NEVER} console.log(A.s);\n`],
    ["an instance field", `class A { f = ["x"].includes(Math); }\n${NEVER} console.log(new A().f);\n`],
    ["a super() call", `class B { constructor(f) { this.f = f; } }\nclass A extends B { constructor() { super(["x"].includes(Math)); } }\n${NEVER} console.log(new A().f);\n`],
  ])("%s that fails on its own counts as failed", (name, src) => {
    const file = join(scratch, `own-${name.replace(/\W+/g, "-")}.js`);
    writeFileSync(file, src);
    const { diagnostics, stats } = coverageOf(file);
    expect(diagnostics.length).toBe(1);
    expect([stats.statementsTotal, stats.statementsFailed]).toEqual([3, 1]);
  });

  test("a constructor's statements count once however often its mixin applies", () => {
    const file = join(scratch, "mixin-twice.js");
    writeFileSync(file, `${MIXIN("  constructor() { super(); console.log(1); }")}new E1();\nnew F1();\n`);
    expect(count(file)).toEqual({ stats: [5, 0, 0], fences: [] });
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
  const GENERIC = "/** @template T @param {T} x */\nfunction f(x) {\n";
  const USE = (f: string) => `console.log(${f}(1));\n${NEVER} console.log(${f}(Symbol("q")));\n`;
  // A class or function declaration is not a counted statement. `unreached`
  // is the lines of the unreached remainder's rejections. No row is "fully
  // static" on either lane, and the report names each rejection once: in
  // the fences' group when it is a runtime fence too, else in its own group
  // (no failed statement), or in the unreached code's.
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
    // A statement only a re-lowered copy fails: a second instantiation, a
    // second application of a mixin. Its counted copy lowered clean.
    ["a generic function's second instance", `${GENERIC}  const k = \`\${x}\`;\n  return k;\n}\n${USE("f")}`, [5, 0, 0], [3], [3]],
    ["a generic method's second instance", `class K {\n  /** @template T @param {T} x */\n  m(x) {\n    const k = \`\${x}\`;\n    return k;\n  }\n}\n${USE("new K().m")}`, [5, 0, 0], [4], [4]],
    ["a lambda in a generic function's second instance", `${GENERIC}  return () => \`\${x}\`;\n}\n${USE("f")}`, [4, 0, 0], [3], [3]],
    ["a mixin's second application", `${MIXIN("  m() {\n    const q = super.v();\n    console.log(q.length);\n  }")}new E1().m();\n${NEVER} new F1().m();\n`, [8, 0, 0], [4], [4]],
    // The copy's outer statement fails too: its own rejection is the one in
    // the build, the inner copy's went with the discarded lowering.
    ["a statement inside a failed statement's discarded copy", `${GENERIC}  const a = [1].map((y) => {\n    const k = \`\${x}\`;\n    return k;\n  }).join(\`\${x}\`);\n  return a;\n}\n${USE("f")}`, [9, 0, 0], [4, 4, 6], [6]],
    ["a method parameter's default", `class P { m(a = (() => ["x"].includes(Math))()) { return a; } }\n${NEVER} console.log(new P().m());\n`, [3, 0, 0], [1], [1]],
  ];
  describe.each(["wasm", "default"] as const)("%s lane", (lane) => {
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
        const group = coverage.unreached?.uncounted?.includes(d) ? "in no failed statement" : "in unreached code";
        const unreachedAt = heading(group);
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

  // dyn-arm-spec.ts lowers the statements that read `v` twice; only the
  // second, uncounted copy (the dynamic arm) fails.
  test("a statement only its dynamic arm fails", () => {
    const file = join(scratch, "dyn-arm.js");
    const src = `function go() {\n  /** @type {{items: {n: number}[], k: string}} */\n  const v = JSON.parse('{"items":[{"n":1}],"k":"a"}');\n  console.log(["x"].includes(v.k));\n}\ngo();\n`;
    writeFileSync(file, src);
    const coverage = coverageOf(file);
    expect(count(file)).toEqual({ stats: [3, 0, 1], fences: [4] });
    expect(coverage.unreached?.uncounted).toEqual(coverage.runtimeFences);
    expect(renderCoverage(coverage)).not.toMatch(/fully static|builds with --dynamic/);
  });

  // Each site's own choice of kind, where no row above reaches it.
  test.each([
    ["a runtime-keyed object literal's member with no dynamic conversion", { backend: "wasm" as const }, `const o = { [String(process.argv.length)]: 1, m: (function* () { yield 1; })() };\nconsole.log(Object.keys(o).length);\n`],
    ["a runtime-keyed object literal's lambda", { backend: "wasm" as const }, `const o = { [String(process.argv.length)]: 1, f: (...m) => new Map(m), w: new WeakMap() };\nconsole.log(Object.keys(o).length);\n`],
    ["a closure probe", {}, "function f(x) { return () => ({ x, e: (function (a, ...[b]) { return a;\n}) });\n} f(1)();\n"],
    ["an island function (2570)", { backend: "wasm" as const, dynamic: true }, readFileSync(join(root, "tests/corpus/2570-buffer-arg-validation.cjs"), "utf8")],
  ])("%s records rejections", (name, opts, src) => {
    const record = vi.spyOn(FenceLedger.prototype, "record");
    try {
      const file = join(scratch, `kind-${name.replace(/\W+/g, "-")}.cjs`);
      writeFileSync(file, src);
      analyze(file, opts);
      expect([...new Set(record.mock.calls.filter(([, ...ds]) => ds.length > 0).map(([kind]) => kind))]).toEqual(["rejected"]);
    } finally {
      record.mockRestore();
    }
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
  const at = (start: number, file = FILE, message = `construct at ${start}`): ScrDiagnostic =>
    ({ code: "SC1090", message, loc: { file, start, end: start + 1 } }) as ScrDiagnostic;
  const node = (pos: number, end: number, file = FILE): ts.Node =>
    ({ pos, end, getStart: () => pos, getEnd: () => end, getSourceFile: () => ({ fileName: file }) }) as unknown as ts.Node;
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
  // A program that does: "a return that cannot ride the inferred type", below.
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
  const starts = (l: FenceLedger) => FenceLedger.uncountedRejections([l], []).map((d) => d.loc.start);
  test("a statement of another file never owns a rejection, nor answers for one", () => {
    const { l, host } = ledger();
    const other = l.begin(node(0, 100, "/b.js"), true);
    l.record("rejected", at(20));
    l.finish(other, "static");
    expect(host.stats.statementsFailed).toBe(0);
    l.finish(l.begin(node(0, 100, "/b.js"), true), "failed");
    expect(starts(l)).toEqual([20]);
  });
  test("a statement holds its first position and not its end", () => {
    const { l, counts } = ledger();
    const s = l.begin(node(10, 50), true);
    l.record("rejected", at(50));
    l.finish(s, "static");
    expect(counts()[0]).toEqual([1, 0, 0]);
    l.finish(l.begin(node(10, 50), true), "failed");
    expect(starts(l)).toEqual([50]);
    const t = l.begin(node(60, 70), true);
    l.record("rejected", at(60));
    l.finish(t, "static");
    expect(counts()[0]).toEqual([3, 2, 0]);
  });
  test("one message at two positions, or in two files, is two rejections", () => {
    const { l } = ledger();
    l.record("rejected", at(1, "/a.js", "m"), at(2, "/a.js", "m"), at(1, "/b.js", "m"), at(1, "/a.js", "m"));
    expect(FenceLedger.uncountedRejections([l], []).map((d) => `${d.loc.file} ${d.loc.start}`)).toEqual(["/a.js 1", "/a.js 2", "/b.js 1"]);
  });
  test("a failed copy answers for nothing; a failed counted statement does", () => {
    const { l } = ledger();
    l.finish(l.begin(node(0, 50), true), "static");
    l.record("collection", at(20));
    l.finish(l.begin(node(0, 50), false), "failed");
    expect(starts(l)).toEqual([20]);
    l.finish(l.begin(node(0, 50), true), "failed");
    expect(starts(l)).toEqual([]);
  });
  test("a failed copy's rejections, wherever they lie, belong to its statement", () => {
    const { l, counts } = ledger();
    const copy = (file: string, start: number, d: ScrDiagnostic): void => {
      const s = l.begin(node(start, 50, file), false);
      l.record("statement", d);
      l.finish(s, "failed");
    };
    l.finish(l.begin(node(0, 50), true), "failed");
    copy(FILE, 0, at(20)); // the counted copy failed too
    copy(FILE, 0, at(90)); // a declaration's failure the statement met
    expect(starts(l)).toEqual([]);
    l.finish(l.begin(node(5, 50), true), "static");
    l.finish(l.begin(node(5, 40), true), "failed"); // a statement of the same start
    copy(FILE, 5, at(21)); // another statement of the same end
    copy("/b.js", 0, at(22, "/b.js"));
    expect(starts(l)).toEqual([21, 22]);
    expect(counts()[0]).toEqual([3, 2, 0]);
    const counted = l.begin(node(60, 70), true);
    l.record("statement", at(80));
    l.finish(counted, "failed");
    expect(starts(l)).toEqual([21, 22]);
  });
  test("a dropped probe leaves no rejection on an open statement, and keeps a declaration's", () => {
    const { l, counts } = ledger();
    const s = l.begin(node(0, 50), true);
    l.record("rejected", at(19));
    const copy = l.begin(node(10, 30), false);
    const [own, declaration] = [at(20), at(90)];
    l.record("statement", own, declaration);
    l.finish(copy, "failed");
    l.remove([...l.all()]);
    l.finish(s, "static");
    expect(counts()[0]).toEqual([1, 0, 0]);
    expect(starts(l)).toEqual([90]);
  });
  test("a poisoned statement discards what its lowering recorded inside it, and nothing else", () => {
    const { l } = ledger();
    const copy = (pos: number, end: number, outcome: "failed" | "static", below?: () => void): void => {
      const s = l.begin(node(pos, end), false);
      below?.();
      if (outcome === "failed") l.record("statement", at(pos));
      l.finish(s, outcome);
    };
    copy(10, 20, "failed"); // recorded before the next copy opened
    copy(0, 50, "failed", () => {
      copy(30, 40, "failed"); // in the discarded lowering
      copy(60, 70, "failed"); // a function lowered on demand, written elsewhere
      l.record("collection", at(45)); // a declaration's, flushed once
    });
    expect(starts(l)).toEqual([10, 60, 45, 0]);
    copy(80, 99, "static", () => copy(85, 90, "failed"));
    expect(starts(l)).toEqual([10, 60, 45, 0, 85]);
  });
  // No known program captures nothing where the counted lowering of the same
  // statement does not fail.
  test("a failure with no diagnostic is recorded, unless a counted statement's own", () => {
    const { l } = ledger();
    const counted = l.begin(node(0, 50), true);
    l.recordUnexplained("statement", node(0, 50), "a construct");
    l.finish(counted, "failed");
    expect(l.length).toBe(0);
    l.finish(l.begin(node(60, 90), true), "static");
    const copy = l.begin(node(60, 90), false);
    l.recordUnexplained("statement", node(60, 90), "a construct");
    l.finish(copy, "failed");
    l.recordUnexplained("rejected", node(95, 99), "a value");
    expect(FenceLedger.uncountedRejections([l], []).map((d) => [d.code, d.loc.start, d.message])).toEqual([
      ["SC1090", 60, "a construct is not supported yet"],
      ["SC1090", 95, "a value is not supported yet"],
    ]);
  });
  test("a discarded lowering takes what it recorded inside its node, since its mark", () => {
    const { l } = ledger();
    const all = [at(10), at(20), at(30), at(40), at(20, "/b.js")];
    l.record("rejected", all[0]!);
    const mark = l.length;
    l.record("rejected", ...all.slice(1));
    l.record("collection", at(21));
    l.discardNode(node(10, 40), mark);
    expect(starts(l)).toEqual([10, 40, 20, 21]);
    const s = l.begin(node(50, 99), true);
    l.record("rejected", at(60));
    l.finish(s, "static");
    const t = l.begin(node(50, 99), false);
    l.record("rejected", at(60, undefined, "the copy's"), at(40, undefined, "also the copy's"));
    l.discardNode(node(0, 99)); // the innermost open statement's mark
    l.finish(t, "static");
    expect(starts(l)).toEqual([10, 40, 20, 21]);
  });
  test("what an instance lowered along the way recorded stays", () => {
    const { l } = ledger();
    const before = at(10);
    l.record("rejected", before);
    const mark = l.length;
    const [discarded, dropped] = [at(20), at(30)];
    l.record("rejected", discarded, dropped);
    l.keepSince(mark);
    l.discardNode(node(0, 25), 0);
    l.remove([dropped]);
    expect(starts(l)).toEqual([20, 30]);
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

describe("an untyped function of a package, one copy per call's types", () => {
  const INNER = "() => { const k = `${x}`; return k; }";
  const lines = (name: string, pkg: string) => {
    const dir = join(scratch, `pkg-${name.replace(/\W+/g, "-")}`);
    const lib = join(dir, "node_modules/pk");
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, "package.json"), JSON.stringify({ name: "pk", version: "1.0.0", type: "module", main: "index.js", types: "index.d.ts" }));
    writeFileSync(join(lib, "index.d.ts"), "export declare function run(): void;\n");
    const index = join(lib, "index.js");
    writeFileSync(index, pkg);
    writeFileSync(join(dir, "main.js"), 'import { run } from "pk";\nrun();\n');
    const { coverage } = analyze(join(dir, "main.js"), { backend: "wasm", dynamic: true, npmStatic: "auto" });
    expect(coverage.diagnostics).toEqual([]);
    const at = (d: ScrDiagnostic): number => {
      expect(d.loc.file.split("/").slice(-2)).toEqual(["pk", "index.js"]);
      return lineOf(pkg, d.loc.start);
    };
    const s = coverage.stats;
    return { stats: [s.statementsTotal, s.statementsFailed, s.statementsIsland], fences: (coverage.runtimeFences ?? []).map(at), uncounted: (coverage.unreached?.diagnostics ?? []).map(at) };
  };
  const run = (...calls: string[]) => `export function run() {\n${calls.map((c) => `  ${c};\n`).join("")}}\n`;
  const TWO = run("console.log(f(1))", `${NEVER} console.log(f(Symbol("q")))`);
  test.each<[name: string, pkg: string, stats: number[], fences: number[], uncounted: number[]]>([
    ["a return that cannot ride the inferred type", `function f(x) {\n  if (x > 2) return Symbol("a");\n  return x;\n}\n${run("f(1)")}`, [5, 1, 0], [2], []],
    ["a return only the second copy cannot type", `function f(x, y) {\n  if (y === 5) return x;\n  return y;\n}\n${run("f(1, 2)", 'f(Symbol("q"), 2)')}`, [6, 0, 0], [2], [2]],
    // The copy's own parameter fails after another's default lowered: the
    // call's statement fails, and nothing of the copy is in the program.
    ["a copy whose parameter fails", `function f(x, a = ${INNER}, b = \`\${x}\`) {\n  return a;\n}\n${TWO}`, [7, 1, 0], [1, 1], []],
    // g's copy for a symbol lowers inside r's failed copy, and r's next copy
    // calls it.
    ["a copy that outlives the failed lowering that met it", `function f(x) {\n  const r = (z, w) => [(() => {\n    const g = (y) => {\n      const k = \`\${y}\`;\n      return k;\n    };\n    return [g(w), g(1)];\n  })(), \`\${z}\`];\n  const a = [1];\n  if (a.length > 99) console.log(r(Symbol("w"), x));\n  return [a, r(true, x)];\n}\n${TWO}`, [13, 1, 0], [8, 4, 8], [4]],
  ])("%s", (name, pkg, stats, fences, uncounted) => {
    expect(lines(name, pkg)).toEqual({ stats, fences, uncounted });
  });
});

describe("what a failed lowering recorded inside itself", () => {
  const INNER = "() => { const k = `${x}`; return k; }";
  const GEN = (body: string) => `/** @template T @param {T} x */\nfunction f(x) {\n  /** @type {any} */ const a = JSON.parse("1");\n  ${body}\n  return a;\n}\nf(1);\n${NEVER} f(Symbol("q"));\n`;
  test.each<[name: string, src: string, dynamic: boolean, fences: number[], uncounted: number[]]>([
    ["a lambda", GEN(`const g = () => [${INNER}, \`\${x}\`];`), false, [4, 4], [4]],
    ["a function declaration", `function f(a = () => ["x"].includes(Math), b = ["x"].includes(Math)) { return a; }\n${NEVER} console.log(f());\n`, false, [1, 1], [1]],
    ["a member's value", GEN(`a.foo({ m: [${INNER}] });`), true, [4, 4, 4], []],
    ["a function that cannot cross", GEN(`/** @type {any} */ const z = (p = new WeakMap()) => { const k = \`\${x}\`; return p; };`), true, [4, 4, 4], []],
  ])("%s", (name, src, dynamic, fences, uncounted) => {
    const file = join(scratch, `discarded-${name.replace(/\W+/g, "-")}.js`);
    writeFileSync(file, src);
    const { coverage } = analyze(file, { backend: "wasm", dynamic });
    const at = (d: ScrDiagnostic): number => lineOf(src, d.loc.start);
    expect(coverage.diagnostics).toEqual([]);
    expect((coverage.runtimeFences ?? []).map(at)).toEqual(fences);
    expect((coverage.unreached?.diagnostics ?? []).map(at)).toEqual(uncounted);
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
