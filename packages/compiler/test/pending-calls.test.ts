/* GH #1051: follows the calls that programs make into the runtime, in their
 * finished modules, and holds the table of runtime calls to what it finds
 * (src/backend/shared/runtime-throws.ts):
 *   - a call declared `cannot` never gets to a place that raises, in the forms
 *     in which these programs make it;
 *   - after a call that can raise, every path tests for the exception before
 *     the next node of the program or the next call that can raise, but for
 *     the known gaps (gaps.ts), each by kind and by what raises;
 *   - each place in the compiler that writes a check is needed by one of these
 *     programs, so that its loss is reported, but for those of unproven.ts.
 *
 * What it can't see: a call no program here makes, or whose raise none shows
 * (unreached.ts); a place that writes a check in no program here, or that loses
 * it for only some of the forms it writes it for; which function a call by
 * reference reaches (every one of its type is taken); that a raise lies on a
 * path never taken (known.ts, by reading); a second raise in a function that is
 * already known to raise there; a gap in the runtime's own functions, or in what
 * the compiler writes outside any node (a function's front); the imports, the
 * host's and in library mode the program's own, taken to raise nothing.
 *
 * The wasm lane only: wasm-native translates the same module. */
import { rmSync } from "node:fs";
import { afterAll, afterEach, describe, expect, test } from "vitest";
import { RUNTIME_THROWS, SHARED_CHECKS } from "../src/backend/shared/runtime-throws.js";
import { cannot } from "../src/backend/shared/runtime-throws/entry.js";
import { Code } from "../src/backend/wasm/code.js";
import { Assembler } from "../src/backend/wasm/emitter.js";
import { newChecks, notHeld, type Checks } from "./pending-calls/checks.js";
import { addTo, followProgram, usedHarmless, type Findings, type Program } from "./pending-calls/follow.js";
import { KNOWN_GAPS, KNOWN_GAPS_SHARED } from "./pending-calls/gaps.js";
import { against, beyondHarmless, judge } from "./pending-calls/judge.js";
import { HARMLESS } from "./pending-calls/known.js";
import type { LeaveOut } from "./pending-calls/nodes.js";
import { CELL, readBody } from "./pending-calls/ops.js";
import { GAP_PROGRAMS, ownProgram, PROGRAMS, scratch } from "./pending-calls/programs.js";
import { NEVER_SEEN_RAISING, UNREACHED } from "./pending-calls/unreached.js";
import { UNPROVEN_CHECKS } from "./pending-calls/unproven.js";
import { KEEPS, NONE, PENDING, walk, type NodeMark } from "./pending-calls/walk.js";

afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => { SHARED_CHECKS.on = false; });

async function follow(programs: readonly Program[], leaveOut?: LeaveOut, checks?: Checks): Promise<Findings> {
  const all: Findings = new Map();
  for (const p of programs) addTo(all, await followProgram(p, leaveOut, checks), p.name);
  return all;
}

describe("the programs' modules", () => {
  test("the table is right, and only the known gaps are open", async () => {
    const checks = newChecks(KNOWN_GAPS);
    const v = judge(await follow(PROGRAMS, undefined, checks), RUNTIME_THROWS);
    expect.soft(v.wrong).toEqual([]);
    expect.soft(v.undecided).toEqual([]);
    expect.soft(against(v.gaps, KNOWN_GAPS)).toEqual([]);
    expect.soft(v.unreached).toEqual(UNREACHED);
    expect.soft(v.neverSeenRaising).toEqual(NEVER_SEEN_RAISING);
    expect.soft(beyondHarmless(usedHarmless, HARMLESS)).toEqual({ hidden: [], idle: [] });
    expect.soft(notHeld(checks)).toEqual(UNPROVEN_CHECKS);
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
    expect.soft(against(v.gaps, KNOWN_GAPS_SHARED)).toEqual([]);
  }, 600_000);
});

describe("a fault put in on purpose is found", () => {
  const program = (): Program => ownProgram(scratch, "parses", `function read(s: string): number { const v: any = JSON.parse(s); return 1; }
try { console.log(read("{")); } catch { console.log("caught"); }`);

  test("none: nothing is said of the call", async () => {
    const v = judge(await follow([program()]), RUNTIME_THROWS);
    expect(v.wrong).toEqual([]);
    expect([...v.gaps.keys()]).toEqual([]);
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

  /** The gaps that nobody knows of, with some checks left out. */
  async function newGaps(programs: Program[], leaveOut: LeaveOut): Promise<{ found: Findings; gaps: string[] }> {
    const found = await follow(programs, leaveOut);
    return { found, gaps: [...judge(found, RUNTIME_THROWS).gaps.keys()].filter((g) => !KNOWN_GAPS.has(g)) };
  }

  const KINDS = `import { Readable } from "node:stream";
const o: any = JSON.parse('{"a":1}');
class K { n: number; constructor(s: string) { this.n = JSON.parse(s).a.b; } get g(): number { return o.a.b.c; } m(): number { return o.a.b.c; } }
class L extends K { m(): number { return o.x.y; } }
function read(s: string): number { return o.x.y; }
const l: K[] = [new K("{}"), new L("{}")];
const fs: ((s: string) => number)[] = [read, (s) => o.b.c];
const all = (): void => {
  console.log(read("a"), fs[0]!("b"), l[1]!.m(), l[0]!.g, o.f(1), o.a < o.b, o.a - o.b, \`\${o}\`);
  o.k = 1;
  o[o.a] = 2;
};
try { all(); } catch { console.log("caught"); }`;
  test("the checks of one kind of node left out, of each kind in turn", async () => {
    const p = ownProgram(scratch, "kinds", KINDS);
    const written = new Set<string>();
    const checks = newChecks(KNOWN_GAPS);
    const whole = judge(await follow([p], (node) => { if (node !== null) written.add(node); return false; }, checks), RUNTIME_THROWS);
    expect([...whole.gaps.keys()].filter((g) => !KNOWN_GAPS.has(g))).toEqual([]);
    // What is worked out for the places agrees with what really happens below.
    expect(notHeld(checks)).toEqual([]);
    expect([...written]).toEqual(expect.arrayContaining(["call", "new", "callValue", "virtualCall", "json.parse", "jsOp lt", "jsOp sub"]));
    for (const kind of written) {
      const { gaps } = await newGaps([p], (node) => node === kind);
      expect.soft(gaps.filter((g) => g.startsWith(`${kind}: `)), kind).not.toEqual([]);
    }
  }, 60_000);

  /** The places of a program's checks that nothing holds. */
  async function placesNotHeld(name: string, src: string, known: ReadonlySet<string> = KNOWN_GAPS): Promise<string[]> {
    const checks = newChecks(known);
    await follow([ownProgram(scratch, name, src)], undefined, checks);
    return notHeld(checks);
  }
  test("a check whose loss nothing would report is named", async () => {
    // Its call can't raise.
    expect(await placesNotHeld("to-fixed", `const n = Number("2.5");
console.log(n.toFixed());`)).toEqual(["assembler/expr/libcall/math-string.ts: num.toFixed0"]);
    // Its call can raise, but the gap is one that is known.
    const bytes = `const n = Number("-1");
try { console.log(new Uint8Array(n).length); } catch { console.log("caught"); }`;
    const place = "assembler/expr/bytes.ts: bytesNew";
    expect(await placesNotHeld("bytes", bytes)).not.toContain(place);
    expect(await placesNotHeld("bytes-known", bytes, new Set(["bytesNew: bytes.new:u8; then its node ends"]))).toContain(place);
  });

  test("all checks left out: every kind that can raise and had one is reported", async () => {
    const written = new Set<string>();
    const { found, gaps } = await newGaps(GAP_PROGRAMS, (node) => { if (node !== null) written.add(node); return node !== null; });
    expect(written.size).toBeGreaterThan(100);
    const silent = [...written].filter((kind) => {
      const { yes, maybe } = found.get(kind)!.raises;
      return (yes ?? maybe) !== undefined && !gaps.some((g) => g.startsWith(`${kind}: `));
    });
    expect(silent).toEqual([]);
  }, 600_000);

  test("a new raise behind a call that is taken as harmless", async () => {
    const p = ownProgram(scratch, "socket", `import { connect } from "node:net";
const s = connect(1, "127.0.0.1");
s.on("error", () => { console.log("error"); });
s.write("a");
s.end();`);
    const { finish } = Assembler.prototype;
    let changed = 0;
    Assembler.prototype.finish = function (this: Assembler) {
      // if (true) kind = 1, before all else
      const raise = new Code();
      raise.i32Const(1);
      raise.ifVoid();
      raise.i32Const(1);
      raise.globalSet(this.exc().kindG);
      raise.end();
      for (const f of this.mb["funcs"]) if (f.name === "%w.net.onwrite" && f.body !== null) { f.body.code = new Uint8Array([...raise.bytes(), ...f.body.code]); changed++; }
      return finish.call(this);
    };
    usedHarmless.clear();
    try {
      await followProgram(p);
    } finally {
      Assembler.prototype.finish = finish;
    }
    expect(changed).toBe(1);
    expect(beyondHarmless(usedHarmless, HARMLESS).hidden).toEqual(expect.arrayContaining([
      "%w.net.doWrite > %w.net.onwrite: net.onwrite", "%w.net.writeOrBuffer > %w.net._writeGeneric: net._writeGeneric > net.onwrite",
    ]));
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
  test("a trap where the check should be", () => {
    expect(said((c) => { c.call(2); c.unreachable(); })).toMatchObject({ raises: true, unchecked: ["a trap"] });
    expect(said((c) => { c.call(2); check(c); c.unreachable(); })).toMatchObject({ raises: true, unchecked: [] });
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
