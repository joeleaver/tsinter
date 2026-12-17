/* The narrowing sweep (tests/narrowing, docs/design/narrowing-after-calls.md §7) inside the normal suite: the generator
 * accounts for every syntax node, the tables hold exactly its programs, a small subset gives the table's results, and
 * the runner reports every kind of failure. The whole sweep runs on demand: `pnpm narrowing check`. */
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { ACCEPTED, withoutProgram, withoutSweep, type AcceptedStop } from "../narrowing/accepted.js";
import { classifyRefusal, classifyRun, uncaughtOfNode, type Verdict } from "../narrowing/classify.js";
import type { Program } from "../narrowing/cross.js";
import { judgeAll } from "../narrowing/pool.js";
import { SLOT_USES, SLOTS_WITHOUT_USES } from "../narrowing/slots.js";
import { SWEEP_NAMES, digest, programsOf } from "../narrowing/sweeps.js";
import { kindsIn, slotsOfX, syntaxTables } from "../narrowing/syntax-tables.js";
import { compare, failsGate, parseTable, readTable, type Table } from "../narrowing/table.js";
import { HARMLESS_NODES, WRITER_NODES } from "../narrowing/writer-nodes.js";

const WORKERS = Number(process.env["SCRIPTC_TEST_WORKERS"] ?? "") || 4;

describe("narrowing: the generator accounts for the whole syntax", () => {
  const tables = syntaxTables();

  test("the parser's tables were read", () => {
    expect(tables.kinds.length).toBeGreaterThan(150);
    expect(tables.slots).toContain("BinaryExpression.left");
    expect(tables.slots).toContain("CallExpression.arguments");
  });

  test("every slot that can hold an expression has a use, or a reason it has none", () => {
    const listed = [...Object.keys(SLOT_USES), ...Object.keys(SLOTS_WITHOUT_USES)];
    expect(listed.sort()).toEqual([...tables.slots].sort());
  });

  test("every use fills the slot it is listed under", () => {
    for (const [slot, uses] of Object.entries(SLOT_USES)) {
      for (const use of uses) {
        const code = use.replace(/\b(COM|OWN)\b/g, "x.n").replace(/\bMETH\b/g, "x.m()");
        expect([...slotsOfX(code)], use).toContain(slot);
      }
    }
  });

  test("every node kind has a writer, or a reason it runs nothing", () => {
    const listed = [...Object.keys(WRITER_NODES), ...Object.keys(HARMLESS_NODES)];
    expect(listed.sort()).toEqual([...tables.kinds].sort());
  });

  test("every writer contains the node kind it is listed under", () => {
    for (const [kind, writers] of Object.entries(WRITER_NODES)) {
      for (const w of writers) expect([...kindsIn((w.decl ?? "") + w.code)], w.code).toContain(kind);
    }
  });
});

describe("narrowing: the tables", () => {
  test.each(SWEEP_NAMES)("%s holds exactly the generator's programs", (sweep) => {
    const rows = [...readTable(sweep)].map(([name, row]) => `${name} ${row.digest}`);
    expect(rows).toEqual([...programsOf(sweep).values()].map((p) => `${p.name} ${digest(p.source)}`));
  });
});

describe("narrowing: a subset gives the table's results", () => {
  test.each(SWEEP_NAMES)("%s", async (sweep) => {
    const all = [...programsOf(sweep)];
    const every = sweep === "repros" ? 1 : 1000;
    const programs = new Map(all.filter((_, i) => i % every === 0));
    const compiler = join(import.meta.dirname, "../../packages/compiler/src/index.ts");
    const verdicts = await judgeAll([...programs.values()], { compiler, workers: WORKERS });
    expect(compare(readTable(sweep), programs, verdicts, false)).toEqual([]);
  });
});

describe("narrowing: the runner can fail", () => {
  const compiler = join(import.meta.dirname, "../narrowing/fakes/compiler.mjs");
  const EXPECTED: Record<string, string> = {
    right: "right",
    "wrong-output": "wrong",
    "no-output": "wrong",
    "more-output": "wrong",
    "wrong-exit": "wrong",
    "wrong-stderr": "wrong",
    stop: "stop",
    "stop-after-wrong-output": "wrong",
    "stop-exit-0": "wrong",
    trap: "trap",
    uncaught: "wrong",
    "throws-right": "right",
    "throws-stop": "stop",
    "throws-trap": "trap",
    "throws-other-error": "wrong",
    "throws-other-message": "wrong",
    "throws-silently": "wrong",
    "throws-after-stderr": "right",
    "throws-dropping-stderr": "wrong",
    "throws-value": "right",
    "exits-silently": "right",
    "exits-saying-syntax-error": "right",
    "stop-no-code": "wrong",
    "stop-mid-line": "wrong",
    "runtime-syntax-error": "wrong",
    "type-error-and-internal": "crash",
    "no-code": "crash",
    mute: "mute",
    killed: "trap",
    hangs: "timeout",
    "oracle-hangs": "oracle-timeout",
    "no-oracle": "no-oracle",
    "type-error": "rejected",
    refuses: "refused",
    "internal-error": "crash",
    "no-diagnostic": "crash",
    throws: "crash",
    exits: "crash",
    dies: "crash",
    loops: "timeout",
    "no-binary": "crash",
  };
  const body: Record<string, string> = {
    "oracle-hangs": "setInterval(() => {}, 1000);",
    "no-oracle": "@((c: any) => c) class Q {}",
    "stop-mid-line": 'console.log("12");',
    mute: "",
    "runtime-syntax-error": 'JSON.parse("{");',
    "throws-value": 'console.error("w"); throw 5;',
    "exits-silently": 'console.log("ok"); process.exit(1);',
    "exits-saying-syntax-error": 'console.error("SyntaxError: x"); process.exit(1);',
    ...Object.fromEntries(
      ["throws-after-stderr", "throws-dropping-stderr"].map((n) => [n, 'console.error("w"); console.log("ok"); throw new TypeError("x");']),
    ),
    ...Object.fromEntries(
      ["throws-right", "throws-stop", "throws-trap", "throws-other-error", "throws-other-message", "throws-silently"].map((n) => [
        n,
        'console.log("ok"); throw new TypeError("x");',
      ]),
    ),
  };
  const programs: Program[] = Object.keys(EXPECTED).map((name) => ({
    name,
    source: `// ${name}\n${body[name] ?? 'console.log("ok");'}\n`,
  }));

  test("every failure is told apart, none is right, and the other programs still get their verdicts", async () => {
    const verdicts = await judgeAll(programs, { compiler, workers: WORKERS, limitMs: 20_000, runLimitMs: 5_000 });
    expect(Object.fromEntries([...verdicts].map(([n, v]) => [n, v.class]).sort())).toEqual(
      Object.fromEntries(Object.entries(EXPECTED).sort()),
    );
  });

  test("a compiler that cannot be loaded fails the run", async () => {
    await expect(judgeAll(programs.slice(0, 2), { compiler: "/nowhere.mjs", workers: 1 })).rejects.toThrow(/did not start/);
  });

  test("an internal error outranks a type error, which outranks a refusal", () => {
    const d = (code: string) => ({ code, message: "m" });
    expect(classifyRefusal([d("SC1090"), d("SC9001")]).class).toBe("crash");
    expect(classifyRefusal([d("SC0001"), d("SC9001")]).class).toBe("crash");
    expect(classifyRefusal([d("SC1090"), d("TS2322")]).class).toBe("rejected");
    expect(classifyRefusal([d("SC1090")]).class).toBe("refused");
    expect(classifyRefusal([d("")]).class).toBe("crash");
  });
});

describe("narrowing: Node's report of an uncaught error", () => {
  // Node 24's stderr, as it ends a program; `undefined:1` is how other versions place text JSON.parse read.
  const end = "\n\nNode.js v24.18.1\n";
  test.each([
    ["an Error", 'w\n/p/a.ts:2\nthrow new TypeError("x");\n^\n\nTypeError: x\n    at Object.<anonymous> (/p/a.ts:2:7)' + end, "w\n", "TypeError: x"],
    ["a value", "w\n\n/p/a.ts:2\nthrow 5;\n^\n5\n(Use `node --trace-uncaught ...` to show where the exception was thrown)" + end, "w\n", "5"],
    ["a value after a partial line", "w\n/p/a.ts:2\nthrow 5;\n^\n5\n(Use `node --trace-uncaught ...` to show where the exception was thrown)" + end, "w", "5"],
    ["an object", "\n/p/a.ts:1\nthrow {a:1};\n^\n{ a: 1 }" + end, "", "{ a: 1 }"],
    ["JSON.parse's error", "w\n<anonymous_script>:1\n{\n\nSyntaxError: m\n    at JSON.parse (<anonymous>)\n    at Object.<anonymous> (/p/a.ts:2:6)" + end, "w\n", "SyntaxError: m"],
    ["JSON.parse's error, placed at undefined", "undefined:1\n{\n ^\n\nSyntaxError: m\n    at JSON.parse (<anonymous>)" + end, "", "SyntaxError: m"],
  ])("%s", (_, stderr, before, error) => {
    expect(uncaughtOfNode(stderr)).toEqual({ before, error });
  });
  test("ours: `Uncaught`, or a rejected top-level await's unhandled rejection (S010), of the same error", () => {
    const node = { stdout: "w\n", stderr: "/p/a.ts:2\nx.n;\n ^\n\nTypeError: m\n    at f (/p/a.ts:2:2)" + end, status: 1, signal: null, timedOut: false };
    const ours = (stderr: string) => classifyRun(node, { stdout: "w\n", stderr, status: 1, signal: null, timedOut: false }).class;
    expect(ours("Uncaught TypeError: m\nRuntimeError: unreachable\n")).toBe("right");
    expect(ours("Unhandled promise rejection: TypeError: m\nRuntimeError: unreachable\n")).toBe("right");
    expect(ours("Unhandled promise rejection: TypeError: other\nRuntimeError: unreachable\n")).toBe("trap");
    expect(ours("RuntimeError: unreachable\n")).toBe("trap");
  });

  test("a process that exits by itself is none", () => {
    expect(uncaughtOfNode("SyntaxError: x\n")).toBeNull();
    // A value with no blank line of Node's before it.
    expect(uncaughtOfNode("/p/a.ts:1\nx\n^\nnot a report" + end)).toBeNull();
  });
});

describe("narrowing: the comparison can fail", () => {
  const p: Program = { name: "p", source: "1" };
  const programs = new Map([["p", p]]);
  const row = (cls: string, hash = digest(p.source)): Table => parseTable(`p\t${cls}\t${hash}\n`);
  const diff = (table: Table, cls: "right" | "wrong" | "stop" | "refused" | "timeout" | "crash", whole = true) =>
    compare(table, programs, new Map([["p", { class: cls, detail: "" }]]), whole).map((d) => [d.from, d.to, d.kind, failsGate(d)]);

  test("the same result is no difference", () => {
    expect(diff(row("right"), "right")).toEqual([]);
    expect(diff(row("wrong"), "wrong")).toEqual([]);
  });
  test("right becoming anything else fails: a named stop or refusal is lost, the rest are regressions", () => {
    for (const cls of ["wrong", "crash", "timeout"] as const) {
      expect(diff(row("right"), cls)).toEqual([["right", cls, "regression", true]]);
    }
    for (const cls of ["stop", "refused"] as const) expect(diff(row("right"), cls)).toEqual([["right", cls, "lost", true]]);
  });
  test("anything becoming wrong is a regression; an improvement is a difference", () => {
    expect(diff(row("stop"), "wrong")).toEqual([["stop", "wrong", "regression", true]]);
    expect(diff(row("wrong"), "right")).toEqual([["wrong", "right", "changed", false]]);
    expect(diff(row("stop"), "refused")).toEqual([["stop", "refused", "changed", false]]);
  });
  test("a changed program, a missing row, a missing program and a missing result are regressions", () => {
    expect(diff(row("right", "00000000"), "right")).toEqual([["right (other text)", "right", "regression", true]]);
    expect(diff(new Map(), "right")).toEqual([["(no row)", "right", "regression", true]]);
    expect(diff(parseTable(`p\tright\t${digest("1")}\nq\tright\t00000000\n`), "right")).toEqual([["right", "(no program)", "regression", true]]);
    expect(compare(row("right"), programs, new Map(), true)).toMatchObject([{ to: "(not run)", kind: "regression" }]);
  });
  test("a table row that is no row, or twice there, is an error", () => {
    expect(() => parseTable("p\tfine\t00000000\n")).toThrow(/not a table row/);
    expect(() => parseTable("p\tright\t0\np\tright\t0\n")).toThrow(/two rows/);
  });
});

describe("narrowing: the accepted list", () => {
  const p: Program = { name: "p", source: "1" };
  const entry: AcceptedStop = { sweep: "random", name: "p", ref: "v0", assumed: "R1", line: 7, reason: "v0.a" };
  const stopOf = (ref = "v0", assumed = "R1", code = "SC1100", line = 7): string =>
    `tsinter: unsupported: '${ref}' was narrowed to '${assumed}', and a write the checker did not track (such as one inside a called function) replaced it with a value this use cannot read as '${assumed}' (SEMANTICS.md S122) [${code} at /d/main.ts:${line}]`;
  const gate = (verdict: Verdict, accepted = [entry], cls = "right") =>
    compare(parseTable(`p\t${cls}\t${digest(p.source)}\n`), new Map([["p", p]]), new Map([["p", verdict]]), true, accepted).map((d) => [d.to, d.kind, failsGate(d)]);
  const stopped = (stop?: string): Verdict => ({ class: "stop", detail: "", ...(stop === undefined ? {} : { stop }) });

  test("a listed program that ends at the listed stop is accepted", () => {
    expect(gate(stopped(stopOf()))).toEqual([["stop", "accepted", false]]);
  });
  test("the same stop of a program that is not listed is lost", () => {
    expect(gate(stopped(stopOf()), [])).toEqual([["stop", "lost", true]]);
    expect(gate(stopped(stopOf()), [{ ...entry, name: "P" }])).toEqual([["stop", "lost", true]]);
  });
  test.each([
    ["another variable", stopOf("v1")],
    ["another type", stopOf("v0", "R2")],
    ["another code", stopOf("v0", "R1", "SC9004")],
    ["another line", stopOf("v0", "R1", "SC1100", 17)],
    ["another message", "tsinter: unsupported: x [SC1100 at /d/main.ts:7]"],
    ["no text", undefined],
  ])("a listed program that stops otherwise is lost: %s", (_, stop) => {
    expect(gate(stopped(stop))).toEqual([["stop", "lost", true]]);
  });
  test("a listed program that is refused, wrong, trapped, crashed or unfinished fails", () => {
    // Even saying the listed text: only a stop is accepted.
    expect(gate({ class: "refused", detail: "", stop: stopOf() })).toEqual([["refused", "lost", true]]);
    for (const cls of ["wrong", "trap", "crash", "timeout", "mute"] as const) {
      expect(gate({ class: cls, detail: "", stop: stopOf() })).toEqual([[cls, "regression", true]]);
    }
  });
  test("a stale entry fails: the program is right, or its row is not", () => {
    expect(gate({ class: "right", detail: "" })).toEqual([["right", "regression", true]]);
    expect(gate(stopped(stopOf()), [entry], "stop")).toEqual([["stop", "regression", true]]);
  });
  test("an entry the run did not include says nothing; one the generator does not make is found", () => {
    expect(gate({ class: "right", detail: "" }, [{ ...entry, name: "q" }])).toEqual([]);
    expect(withoutProgram([entry, { ...entry, name: "q" }], new Map([["p", p]])).map((a) => a.name)).toEqual(["q"]);
  });
  test("an entry of no sweep is found", () => {
    expect(withoutSweep([entry, { ...entry, sweep: "randon" as "random" }], SWEEP_NAMES).map((a) => a.sweep)).toEqual(["randon"]);
  });
  test("the list names programs the generator makes, each once, and the line it names is in the program", () => {
    expect(new Set(ACCEPTED.map((a) => a.name)).size).toBe(ACCEPTED.length);
    expect(withoutSweep(ACCEPTED, SWEEP_NAMES)).toEqual([]);
    for (const sweep of SWEEP_NAMES) {
      const programs = programsOf(sweep);
      const entries = ACCEPTED.filter((a) => a.sweep === sweep);
      expect(withoutProgram(entries, programs)).toEqual([]);
      for (const a of entries) expect(programs.get(a.name)!.source.split("\n")[a.line - 1], a.name).toContain(`${a.ref}.`);
    }
  });

  test("the text is the compiler's: a program of the decided case, built with the overlay, is accepted", async () => {
    const source = [
      "type R1 = { k: 'a'; n: number; a: number };",
      "type R2 = { k: 'b'; n: number; b: number };",
      "let x: R1 | R2 = { k: 'a', n: 1, a: 3 };",
      "const put = (): void => { x = { k: 'b', n: 2, b: 4 }; };",
      "if (x.k === 'a') {",
      "put();",
      "console.log(x.a); }",
    ].join("\n");
    const compiler = join(import.meta.dirname, "../../packages/compiler/src/index.ts");
    const programs = new Map([["p", { name: "p", source }]]);
    const verdicts = await judgeAll([...programs.values()], { compiler, workers: 1, overlay: true });
    const table = parseTable(`p\tright\t${digest(source)}\n`);
    expect(compare(table, programs, verdicts, true, [{ ...entry, ref: "x" }])).toMatchObject([{ to: "stop", kind: "accepted" }]);
    expect(compare(table, programs, verdicts, true, [{ ...entry, ref: "x", line: 6 }])).toMatchObject([{ to: "stop", kind: "lost" }]);
  });
});
