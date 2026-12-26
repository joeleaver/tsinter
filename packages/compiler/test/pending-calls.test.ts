/* GH #1051: follows the calls that programs make into the runtime, in their
 * finished modules, and holds the table of runtime calls to what it finds
 * (src/backend/shared/runtime-throws.ts):
 *   - a call declared `cannot` never gets to a place that raises;
 *   - after a call that can raise, every path tests for the exception before
 *     anything else of the program runs, but for the known gaps.
 *
 * What it can't see: a call no program here makes (unreached.ts); which
 * function a call by reference reaches (every one of its type is taken); that
 * a raise lies on a path never taken (known.ts, HARMLESS, by reading); a gap
 * inside the runtime's own functions; the host, taken to raise nothing.
 *
 * The wasm lane only: wasm-native translates the same module. */
import { rmSync } from "node:fs";
import { afterAll, afterEach, describe, expect, test } from "vitest";
import { RUNTIME_THROWS, SHARED_CHECKS } from "../src/backend/shared/runtime-throws.js";
import { cannot } from "../src/backend/shared/runtime-throws/entry.js";
import { Code } from "../src/backend/wasm/code.js";
import { Assembler } from "../src/backend/wasm/emitter.js";
import { addTo, followProgram, usedHarmless, type Findings, type Program } from "./pending-calls/follow.js";
import { against, judge } from "./pending-calls/judge.js";
import { HARMLESS, UNCHECKED, UNCHECKED_SHARED } from "./pending-calls/known.js";
import { CELL, readBody } from "./pending-calls/ops.js";
import { GAP_PROGRAMS, ownProgram, PROGRAMS, scratch } from "./pending-calls/programs.js";
import { UNREACHED } from "./pending-calls/unreached.js";
import { KEEPS, NONE, PENDING, walk, type NodeMark } from "./pending-calls/walk.js";

afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => { SHARED_CHECKS.on = false; });

async function follow(programs: readonly Program[]): Promise<Findings> {
  const all: Findings = new Map();
  for (const p of programs) addTo(all, await followProgram(p), p.name);
  return all;
}

describe("the programs' modules", () => {
  test("the table is right, and only the known gaps are open", async () => {
    const v = judge(await follow(PROGRAMS), RUNTIME_THROWS);
    expect.soft(v.wrong).toEqual([]);
    expect.soft(v.undecided).toEqual([]);
    expect.soft(against(v.declared, UNCHECKED.declared)).toEqual([]);
    expect.soft(against(v.throws, UNCHECKED.throws)).toEqual([]);
    expect.soft(against(v.nodes, UNCHECKED.nodes)).toEqual([]);
    expect.soft(v.unreached).toEqual(UNREACHED);
    expect.soft(HARMLESS.map((h) => `${h.from} > ${h.to}`).filter((h) => !usedHarmless.has(h)), "in HARMLESS for nothing").toEqual([]);
  }, 600_000);

  test("a call that no program makes is not declared unable to throw", () => {
    const table = RUNTIME_THROWS as Record<string, unknown>;
    expect(UNREACHED.filter((fn) => typeof table[fn] === "object" && "cannot" in (table[fn] as object))).toEqual([]);
  });

  test("with the shared checks on, these gaps are left", async () => {
    SHARED_CHECKS.on = true;
    const v = judge(await follow(GAP_PROGRAMS), RUNTIME_THROWS);
    expect.soft(v.wrong).toEqual([]);
    expect.soft(v.undecided).toEqual([]);
    expect.soft(against(v.declared, UNCHECKED_SHARED.declared)).toEqual([]);
    expect.soft(against(v.throws, UNCHECKED_SHARED.throws)).toEqual([]);
    expect.soft(against(v.nodes, UNCHECKED_SHARED.nodes)).toEqual([]);
  }, 600_000);
});

describe("a fault put in on purpose is found", () => {
  const program = (): Program => ownProgram(scratch, "parses", `function read(s: string): number { const v: any = JSON.parse(s); return 1; }
try { console.log(read("{")); } catch { console.log("caught"); }`);

  test("none: nothing is said of the call", async () => {
    const v = judge(await follow([program()]), RUNTIME_THROWS);
    expect(v.wrong).toEqual([]);
    expect([...v.throws.keys()]).toEqual([]);
  });

  test("a call wrongly declared unable to throw", async () => {
    const v = judge(await follow([program()]), { ...RUNTIME_THROWS, "json.parse": cannot("a wrong entry, on purpose") });
    expect(v.wrong).toEqual([expect.stringMatching(/^json\.parse is declared unable to throw, but: parses: read: /)]);
  });

  test("the same, where only a call by reference gets to the raise", async () => {
    const p = ownProgram(scratch, "pauses", `import { Readable } from "node:stream";
const r = new Readable({ read() {} });
r.on("pause", () => { throw new Error("no pause"); });
function go(): void { r.pause(); }
try { go(); } catch { console.log("caught"); }`);
    const v = judge(await follow([p]), { ...RUNTIME_THROWS, "readable.pause": cannot("a wrong entry, on purpose") });
    expect(v.wrong).toEqual([]);
    expect(v.undecided).toEqual([expect.stringMatching(/^readable\.pause is declared unable to throw, but perhaps: pauses: go: .*through a reference/)]);
  });

  test("a check left out", async () => {
    const { emitPendingCheck, walkExprNode } = Assembler.prototype;
    let inside = false;
    let left = 0;
    Assembler.prototype.walkExprNode = function (this: Assembler, e) {
      const outer = inside;
      inside = e.kind === "libCall" && e.fn === "json.parse";
      walkExprNode.call(this, e);
      inside = outer;
    };
    Assembler.prototype.emitPendingCheck = function (this: Assembler) {
      if (inside) left++;
      else emitPendingCheck.call(this);
    };
    try {
      const v = judge(await follow([program()]), RUNTIME_THROWS);
      expect(left).toBeGreaterThan(0);
      expect(against(v.throws, [])).toEqual([expect.stringMatching(/^json\.parse goes on without a check: parses: read: .*; then /)]);
    } finally {
      Object.assign(Assembler.prototype, { emitPendingCheck, walkExprNode });
    }
  });
});

describe("the walk", () => {
  const KIND = 5;
  /** Function 1 may leave an exception pending, 2 always does, 3 never comes back. */
  const effect = (f: number): { none: number; pending: number } =>
    f === 1 ? { none: NONE | PENDING, pending: PENDING } : f === 2 ? { none: PENDING, pending: PENDING } : f === 3 ? { none: 0, pending: 0 } : KEEPS;
  /** What is said of the calls that `write` makes, all of one node. */
  function said(write: (c: Code) => void): { exits: number; raises: boolean; unchecked: string[] } {
    const c = new Code();
    write(c);
    const size = c.w.length;
    c.end();
    const unchecked = new Set<string>();
    let raises = false;
    const marks: NodeMark[] = [{ pos: 0, node: 0, parent: -1, begins: true }, { pos: size, node: 0, parent: -1, begins: false }];
    const exits = walk(readBody(c.bytes(), KIND).ops, NONE, (op) => (op.k === "call" ? effect(op.func) : KEEPS), {
      marks, raises: () => { raises = true; }, unchecked: (_op, _node, why) => { unchecked.add(why); },
    });
    return { exits, raises, unchecked: [...unchecked] };
  }
  const check = (c: Code): void => { c.globalGet(KIND); c.ifVoid(); c.return_(); c.end(); };
  const clear = (c: Code): void => { c.i32Const(0); c.globalSet(KIND); };

  test("a check after the call", () => {
    expect(said((c) => { c.call(1); check(c); })).toEqual({ exits: NONE | PENDING, raises: true, unchecked: [] });
  });
  test("none", () => {
    expect(said((c) => c.call(1))).toMatchObject({ raises: true, unchecked: ["its node ends"] });
    expect(said((c) => { c.call(1); c.return_(); })).toMatchObject({ raises: true, unchecked: ["a jump"] });
  });
  test("one on only one of two paths", () => {
    expect(said((c) => { c.call(1); c.localGet(0); c.ifVoid(); check(c); c.end(); }).unchecked).toEqual(["its node ends"]);
  });
  test("one that comes after the next call", () => {
    expect(said((c) => { c.call(1); c.call(1); check(c); }).unchecked).toEqual(["another call that can raise"]);
  });
  test("one that a loop goes round", () => {
    const loop = (inside: boolean): string[] => said((c) => {
      c.loop();
      c.call(1);
      if (inside) check(c);
      c.localGet(0);
      c.brIf(0);
      c.end();
      check(c);
    }).unchecked;
    expect(loop(true)).toEqual([]);
    expect(loop(false)).toEqual(["another call that can raise"]);
  });
  test("a call that always raises needs only the unwinding", () => {
    expect(said((c) => { c.call(2); c.return_(); })).toEqual({ exits: PENDING, raises: true, unchecked: [] });
  });
  test("an exception that is cleared, or ends the program, gets nowhere", () => {
    expect(said((c) => { c.call(1); clear(c); })).toEqual({ exits: NONE, raises: false, unchecked: [] });
    expect(said((c) => { c.i32Const(3); c.globalSet(KIND); c.call(3); })).toEqual({ exits: 0, raises: false, unchecked: [] });
  });
  test("an exception set aside in a local and put back", () => {
    const c = new Code();
    c.globalGet(KIND);
    c.localSet(4);
    c.call(1);
    clear(c);
    c.localGet(4);
    c.globalSet(KIND);
    c.end();
    const { ops } = readBody(c.bytes(), KIND);
    expect(ops[0]).toEqual({ k: "set", pos: 2, var: 4, to: { from: CELL } });
    expect(walk(ops, NONE, () => effect(1))).toBe(NONE);
    expect(walk(ops, PENDING, () => effect(1))).toBe(PENDING);
  });
});
