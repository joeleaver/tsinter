/* GH #1051: a function body of a finished wasm module, cut down to what the
 * pending-exception analysis (flow.ts) needs: control flow, calls, and what
 * happens to the global that says an exception is pending (the cell's kind,
 * wasm/assembler/errors/exceptions.ts; 0 = none).
 *
 * A local that once held the cell's kind is followed too, because the
 * runtime sets an exception aside in one while it runs something else. */
import { Reader, readBlockType, skipImmediates } from "../../src/backend/wasm-decode.js";

/** What a condition says when it is true. `var` is CELL or a local's index.
 * `one`: true means "it is this one kind", so false says nothing. */
export interface Test { var: number; whenTrue: "pending" | "clear"; one: boolean }
export const CELL = -1;

export type Op =
  | { k: "block" | "loop"; pos: number; end: number }
  | { k: "if"; pos: number; end: number; else: number; test: Test | null }
  | { k: "else" | "end" | "return" | "unreachable"; pos: number }
  | { k: "br"; pos: number; depth: number }
  | { k: "brIf"; pos: number; depth: number; test: Test | null }
  | { k: "brTable"; pos: number; depths: number[] }
  | { k: "call"; pos: number; func: number }
  | { k: "callRef"; pos: number; type: number }
  /** The cell, or a local that is followed, gets: no exception, one, another
   * variable's value (`from`), or, for a local, something unknown. */
  | { k: "set"; pos: number; var: number; to: "clear" | "pending" | "unknown" | { from: number } };

export interface Body { ops: Op[]; refs: number[]; size: number }

type Sym = { var: number } | { num: number } | { test: Test } | null;

/** `end` and `else` of an op are indices into `ops`. */
export function readBody(code: Uint8Array, kindG: number): Body {
  const saved = localsWithKind(code, kindG);
  const ops: Op[] = [];
  const refs: number[] = [];
  const open: number[] = [];
  const r = new Reader(code);
  // What the last instruction, and the one before it, left on the stack.
  let top = null as Sym;
  let below = null as Sym;
  const asTest = (s: Sym): Test | null =>
    s === null || "num" in s ? null : "test" in s ? s.test : { var: s.var, whenTrue: "pending", one: false };
  const valueOf = (s: Sym): "clear" | "pending" | "unknown" | { from: number } =>
    s === null || "test" in s ? "unknown" : "num" in s ? (s.num === 0 ? "clear" : "pending") : { from: s.var };
  while (r.pos < code.length) {
    const pos = r.pos;
    const op = r.u8();
    let next: Sym = null;
    let keepBelow: Sym = top;
    switch (op) {
      case 0x02: case 0x03:
        readBlockType(r);
        open.push(ops.length);
        ops.push({ k: op === 0x02 ? "block" : "loop", pos, end: -1 });
        break;
      case 0x04:
        readBlockType(r);
        open.push(ops.length);
        ops.push({ k: "if", pos, end: -1, else: -1, test: asTest(top) });
        break;
      case 0x05:
        (ops[open[open.length - 1]!] as { else: number }).else = ops.length;
        ops.push({ k: "else", pos });
        break;
      case 0x0b: {
        const o = open.pop();
        if (o !== undefined) (ops[o] as { end: number }).end = ops.length;
        ops.push({ k: "end", pos });
        break;
      }
      case 0x00: ops.push({ k: "unreachable", pos }); break;
      case 0x0f: ops.push({ k: "return", pos }); break;
      case 0x0c: ops.push({ k: "br", pos, depth: r.uleb() }); break;
      case 0x0d: ops.push({ k: "brIf", pos, depth: r.uleb(), test: asTest(top) }); break;
      case 0xd5: case 0xd6: ops.push({ k: "brIf", pos, depth: r.uleb(), test: null }); break;
      case 0x0e: {
        const depths: number[] = [];
        for (let n = r.uleb(); n >= 0; n--) depths.push(r.uleb());
        ops.push({ k: "brTable", pos, depths });
        break;
      }
      case 0x10: ops.push({ k: "call", pos, func: r.uleb() }); break;
      case 0x11: ops.push({ k: "callRef", pos, type: r.uleb() }); r.uleb(); break;
      case 0x14: ops.push({ k: "callRef", pos, type: r.uleb() }); break;
      case 0xd2: refs.push(r.uleb()); break;
      case 0x20: { const x = r.uleb(); if (saved.has(x)) next = { var: x }; break; }
      case 0x21: case 0x22: {
        const x = r.uleb();
        if (saved.has(x)) ops.push({ k: "set", pos, var: x, to: valueOf(top) });
        if (op === 0x22) { next = saved.has(x) ? { var: x } : top; keepBelow = below; }
        break;
      }
      case 0x23: if (r.uleb() === kindG) next = { var: CELL }; break;
      case 0x24:
        if (r.uleb() === kindG) {
          const to = valueOf(top);
          // Any other value put into the cell is an exception's kind.
          ops.push({ k: "set", pos, var: CELL, to: to === "unknown" ? "pending" : to });
        }
        break;
      case 0x41: next = { num: r.sleb() }; break;
      case 0x45: { // i32.eqz
        const t = asTest(top);
        if (t !== null && !t.one) next = { test: { ...t, whenTrue: t.whenTrue === "pending" ? "clear" : "pending" } };
        keepBelow = below;
        break;
      }
      case 0x46: case 0x47: // i32.eq, i32.ne
        if (below !== null && "var" in below && top !== null && "num" in top) {
          if (top.num === 0) next = { test: { var: below.var, whenTrue: op === 0x46 ? "clear" : "pending", one: false } };
          else if (op === 0x46) next = { test: { var: below.var, whenTrue: "pending", one: true } };
        }
        keepBelow = null;
        break;
      default: skipImmediates(op, r);
    }
    below = keepBelow;
    top = next;
  }
  if (open.length > 0) throw new Error("a function body ended inside a block");
  return { ops, refs, size: code.length };
}

/** The locals that are somewhere given the cell's kind. */
function localsWithKind(code: Uint8Array, kindG: number): Set<number> {
  const out = new Set<number>();
  const r = new Reader(code);
  let was = false;
  while (r.pos < code.length) {
    const op = r.u8();
    let is = false;
    if (op === 0x23) is = r.uleb() === kindG;
    else if (op === 0x21 || op === 0x22) { const x = r.uleb(); if (was) { out.add(x); is = op === 0x22; } }
    else if (op === 0x02 || op === 0x03 || op === 0x04) readBlockType(r);
    else if (op !== 0x05 && op !== 0x0b) skipImmediates(op, r);
    was = is;
  }
  return out;
}

/** The functions a constant expression names. */
export function refsIn(init: Uint8Array): number[] {
  const out: number[] = [];
  const r = new Reader(init);
  while (r.pos < init.length) {
    const op = r.u8();
    if (op === 0x0b) continue;
    if (op === 0xd2) out.push(r.uleb());
    else skipImmediates(op, r);
  }
  return out;
}
