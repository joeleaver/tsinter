/* GH #1051: the table of runtime calls that can leave an exception pending
 * (src/backend/shared/runtime-throws.ts). It is complete by its type; what
 * its type refuses is compiled here. */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript5";
import { afterEach, describe, expect, test } from "vitest";
import { libFnThrows, nodeThrows, RUNTIME_THROWS, SHARED_CHECKS } from "../src/backend/shared/runtime-throws.js";
import type { IrLibFn } from "../src/ir/nodes.js";
import { NODE_RAISES_NONE, NOT_YET_CHECKED } from "./runtime-throws-pending.js";
import { check, type Row } from "./two-lane-rows.js";

const SRC = join(import.meta.dirname, "../src");
const ENTRY = join(SRC, "backend/shared/runtime-throws/entry.ts");

/** The members of the IrLibFn union, as the type checker sees them. */
function members(): string[] {
  const file = join(SRC, "ir/nodes/lib-fn.ts");
  const program = ts.createProgram([file], { noEmit: true, strict: true, skipLibCheck: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext });
  const checker = program.getTypeChecker();
  const exported = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(file)!)!);
  const type = checker.getDeclaredTypeOfSymbol(exported.find((s) => s.name === "IrLibFn")!) as ts.UnionType;
  return type.types.map((t) => (t as ts.StringLiteralType).value);
}

/** The type errors of a table of the calls "a", "b" and "c". */
function errorsOf(tables: string): string[] {
  const file = join(dirname(ENTRY), "%check.ts");
  const text = `import { cannot, joined, THROWS, unsure } from "./entry.js";\nexport const T = joined<"a" | "b" | "c">()([${tables}]);\n`;
  const options: ts.CompilerOptions = { noEmit: true, strict: true, skipLibCheck: true, target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (f) => f === file || fileExists(f);
  host.readFile = (f) => (f === file ? text : readFile(f));
  host.getSourceFile = (f, v, ...rest) => (f === file ? ts.createSourceFile(f, text, v) : getSourceFile(f, v, ...rest));
  return ts.getPreEmitDiagnostics(ts.createProgram([file], options, host)).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

describe("the table's type", () => {
  test("each call in exactly one table compiles", () => {
    expect(errorsOf(`{ a: THROWS, b: cannot("it adds two numbers") }, { c: unsure("callers know", "not read") }`)).toEqual([]);
  });
  test("a call in no table does not", () => {
    expect(errorsOf(`{ a: THROWS }, { c: THROWS }`).join("\n")).toMatch(/missing: "b"/);
  });
  test("a call in two tables does not", () => {
    expect(errorsOf(`{ a: THROWS, b: THROWS }, { b: THROWS, c: THROWS }`).join("\n")).toMatch(/twice: "b"/);
  });
  test("a call twice in one table does not", () => {
    expect(errorsOf(`{ a: THROWS, b: THROWS, c: THROWS, a: THROWS }`).join("\n")).toMatch(/multiple properties with the same name/);
  });
});

describe("the table", () => {
  test("holds every runtime call, and no other", () => {
    expect(Object.keys(RUNTIME_THROWS).sort()).toEqual(members().sort());
  });

  test("the calls of each family stand in its own file", () => {
    const dir = dirname(ENTRY);
    const files = readdirSync(dir).filter((f) => f !== "entry.ts").sort();
    expect(files).toEqual(readdirSync(join(SRC, "ir/nodes/lib-fn")).sort());
    const listed = files.flatMap((f) => [...readFileSync(join(dir, f), "utf8").matchAll(/^ {2}"([^"]+)": /gm)].map((m) => m[1]!));
    expect(listed.sort()).toEqual(Object.keys(RUNTIME_THROWS).sort());
  });

  test("a name that is no runtime call is an error that says so", () => {
    for (const name of ["buffer.alloc", "toString"]) {
      const bug = `emitter bug: the runtime call "${name}" is not in the table`;
      expect(() => libFnThrows(name as IrLibFn, false)).toThrow(bug);
      expect(() => nodeThrows({ kind: "libCall", fn: name } as { kind: string })).toThrow(bug);
    }
  });

  test("a call that cannot throw says why", () => {
    for (const [fn, entry] of Object.entries(RUNTIME_THROWS)) {
      if (typeof entry === "object" && "cannot" in entry) expect(entry.cannot.trim().split(/\s+/).length, fn).toBeGreaterThan(3);
    }
  });

  // The list only gets shorter: #1051 looks at each `unsure` call and gives
  // every `fault` its check. A new call is never added to it.
  test("the calls not yet checked are the listed ones, with their issue", () => {
    const found: Record<string, { faults: string[]; unsure: string[] }> = {};
    for (const [fn, entry] of Object.entries(RUNTIME_THROWS)) {
      if (typeof entry !== "object" || !("notYetChecked" in entry)) continue;
      const of = (found[entry.issue] ??= { faults: [], unsure: [] });
      (entry.notYetChecked === "fault" ? of.faults : of.unsure).push(fn);
    }
    expect(found).toEqual(NOT_YET_CHECKED);
    const notInNode = Object.entries(RUNTIME_THROWS).filter(([, e]) => typeof e === "object" && "nodeRaisesNone" in e).map(([fn]) => fn);
    expect(notInNode).toEqual(NODE_RAISES_NONE);
  });
});

describe("the shared check", () => {
  afterEach(() => { SHARED_CHECKS.on = false; });
  /** A listener's error, which the call it runs inside leaves pending. */
  const row = (id: string): Row => ({ id, dynamic: true, src: `import { Readable } from "node:stream";
const r = new Readable({ read() {} });
r.on("data", () => {});
r.on("pause", () => { throw new Error("no pause"); });
function go(): void { r.pause(); console.log("ran on"); }
try { go(); } catch (e) { console.log("caught", (e as Error).message); }
try { JSON.parse("1"); } catch { console.log("too late"); }` });

  test("is off: a call not yet checked is treated as before the table", async () => {
    expect(SHARED_CHECKS.on).toBe(false);
    expect(libFnThrows("readable.pause", true)).toBe(false);
    await check({ ...row("shared-check-off"), gap: { issue: "#1051", stdout: "ran on\ntoo late\n" } }, "wasm");
  }, 60_000);

  test("on, it writes the check and callers know", async () => {
    SHARED_CHECKS.on = true;
    expect(libFnThrows("readable.pause", false)).toBe(true);
    await check(row("shared-check-on"), "wasm");
  }, 60_000);

  test("a node that cannot throw gets none", () => {
    const lib = (fn: IrLibFn) => ({ kind: "libCall", fn });
    expect(nodeThrows(lib("process.emitWarning"))).toBe(true);
    expect(nodeThrows(lib("json.parse"))).toBe(true);
    expect(nodeThrows(lib("emitter.new"))).toBe(false);
    expect(nodeThrows({ kind: "strConcat" })).toBe(false);
    const weak = (key: string) => ({ kind: "setIntrinsic", method: "add", receiver: { type: { kind: "set", weak: true, elem: { kind: key } } } });
    expect(nodeThrows(weak("dyn"))).toBe(true);
    expect(nodeThrows(weak("object"))).toBe(false);
  });
});
