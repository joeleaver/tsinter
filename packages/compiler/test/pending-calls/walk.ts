/* GH #1051: follows one function body (ops.ts) along every path, with the
 * answer to one question at each point: can an exception be pending here, can
 * none be? A loop is followed until nothing new comes round.
 *
 * With the nodes of the program that wrote the body (nodes.ts), it also
 * follows each runtime call whose exception is still open: a call is open from
 * where it is made until the cell is tested, and the test has to come before
 * the node that made the call ends, another node begins, or the node makes
 * another call that can raise. A call in between that can't raise is not
 * reported, whatever else it does. */
import { CELL, type Op, type Test } from "./ops.js";

/** Which of the two can hold, as bits. No bit: this point is never reached. */
export const NONE = 1;
export const PENDING = 2;

/** What a call does to the cell, for a cell that is empty before it, and for
 * one that is not. 0: the call never comes back. */
export interface Effect { none: number; pending: number }
export const KEEPS: Effect = { none: NONE, pending: PENDING };

interface State {
  bits: number;
  /** What is known of the locals that hold a kind. */
  vars: ReadonlyMap<number, number>;
  /** The open calls, by their op's index. */
  open: ReadonlySet<number>;
}

const EMPTY_VARS: ReadonlyMap<number, number> = new Map();
const NOTHING_OPEN: ReadonlySet<number> = new Set();

function join(a: State | null, b: State | null): State | null {
  if (a === null || a === b) return b;
  if (b === null) return a;
  let vars = a.vars;
  if (a.vars !== b.vars) {
    const m = new Map<number, number>();
    for (const [x, v] of a.vars) { const w = b.vars.get(x); if (w !== undefined) m.set(x, v | w); }
    vars = m;
  }
  return { bits: a.bits | b.bits, vars, open: b.open.size === 0 ? a.open : a.open.size === 0 ? b.open : new Set([...a.open, ...b.open]) };
}

function same(a: State | null, b: State | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.bits !== b.bits || a.vars.size !== b.vars.size || a.open.size !== b.open.size) return false;
  for (const [x, v] of a.vars) if (b.vars.get(x) !== v) return false;
  for (const o of a.open) if (!b.open.has(o)) return false;
  return true;
}

/** `s` where the test came out `yes`; null where it cannot. */
function branch(s: State, test: Test | null, yes: boolean): State | null {
  if (test === null) return s;
  if (!yes && test.one) return s;
  const bit = (test.whenTrue === "pending") === yes ? PENDING : NONE;
  const now = test.var === CELL ? s.bits : s.vars.get(test.var) ?? NONE | PENDING;
  if ((now & bit) === 0) return null;
  if (now === bit) return s;
  if (test.var === CELL) return { ...s, bits: bit, open: bit === NONE ? NOTHING_OPEN : s.open };
  return { ...s, vars: new Map(s.vars).set(test.var, bit) };
}

/** Where the nodes begin and end in a body, in the order they were written. */
export interface NodeMark { pos: number; node: number; parent: number; begins: boolean }

export type Lost =
  /** The node that made the call ended. */
  | "its node ends"
  /** Another node of the program begins. */
  | "another node begins"
  /** The function is left, or a jump taken, though nobody tested. */
  | "a jump"
  /** The program is stopped by a trap instead of the exception. */
  | "a trap"
  /** The same node makes another call that can raise. (Whether the first
   * one's exception gets out is still open.) */
  | "another call that can raise";

export interface NodeWatch {
  marks: readonly NodeMark[];
  /** The exception of the call at `op` gets out of its node. */
  raises(op: number, node: number): void;
  /** On some path nothing tests for it before `why`. */
  unchecked(op: number, node: number, why: Lost): void;
}

interface Level { op: Op; at: number; out: State | null; elseIn: State | null; node: number; mark: number; again: boolean }

/** The states the function can be left in, for a cell that holds `entry`. */
export function walk(ops: readonly Op[], entry: number, effect: (op: Op & { k: "call" | "callRef" }, node: number) => Effect, watch?: NodeWatch): number {
  let cur: State | null = { bits: entry, vars: EMPTY_VARS, open: NOTHING_OPEN };
  let exits = 0;
  const levels: Level[] = [];
  const marks = watch?.marks ?? [];
  let mark = 0;
  let node = -1;
  const ownerOf = new Map<number, number>();

  /** The open calls that `lost` picks were never tested: said once, and
   * from here on the path is read as if they had not raised. */
  const giveUp = (s: State, why: Lost, lost: (owner: number) => boolean): State => {
    const gone = [...s.open].filter((o) => lost(ownerOf.get(o)!));
    if (gone.length === 0) return s;
    for (const o of gone) { watch!.raises(o, ownerOf.get(o)!); watch!.unchecked(o, ownerOf.get(o)!, why); }
    const open = new Set([...s.open].filter((o) => !gone.includes(o)));
    return { ...s, bits: open.size === 0 ? NONE : s.bits, open };
  };
  /** The state in which a jump into `to` (a node; null: out of the
   * function) arrives. Certain to be pending, it is the unwinding. */
  const leave = (s: State, to: number | null): State => {
    if (s.open.size === 0) return s;
    if ((s.bits & NONE) !== 0) return giveUp(s, "a jump", (o) => o !== to);
    const open = new Set<number>();
    for (const o of s.open) {
      if (ownerOf.get(o) === to) open.add(o);
      else watch!.raises(o, ownerOf.get(o)!);
    }
    return { ...s, open };
  };
  const jump = (s: State | null, depth: number): void => {
    if (s === null) return;
    const l = levels[levels.length - 1 - depth];
    if (l === undefined) { exits |= leave(s, null).bits; return; }
    const arrives = leave(s, l.node);
    const joined = join(l.out, arrives);
    if (!same(joined, l.out)) { l.out = joined; if (l.op.k === "loop") l.again = true; }
  };

  for (let at = 0; at < ops.length; at++) {
    const op = ops[at]!;
    for (; mark < marks.length && marks[mark]!.pos <= op.pos; mark++) {
      const m = marks[mark]!;
      if (cur !== null) cur = giveUp(cur, m.begins ? "another node begins" : "its node ends", (o) => m.begins || o === m.node);
      node = m.begins ? m.node : m.parent;
    }
    switch (op.k) {
      case "block":
        levels.push({ op, at, out: null, elseIn: null, node, mark, again: false });
        break;
      case "loop":
        levels.push({ op, at, out: cur, elseIn: null, node, mark, again: false });
        break;
      case "if": {
        const no: State | null = cur === null ? null : branch(cur, op.test, false);
        levels.push({ op, at, out: null, elseIn: no, node, mark, again: false });
        if (cur !== null) cur = branch(cur, op.test, true);
        break;
      }
      case "else": {
        const l = levels[levels.length - 1]!;
        l.out = join(l.out, cur);
        cur = l.elseIn;
        l.elseIn = null;
        break;
      }
      case "end": {
        const l = levels.pop();
        if (l === undefined) { if (cur !== null) exits |= cur.bits; break; }
        if (l.op.k !== "loop") cur = join(join(l.out, l.elseIn), cur);
        else if (l.again) {
          // Something new came round: once more from the loop's start.
          levels.push({ ...l, again: false });
          cur = l.out;
          ({ at, node, mark } = l);
        }
        break;
      }
      case "br": jump(cur, op.depth); cur = null; break;
      case "brTable": for (const d of op.depths) jump(cur, d); cur = null; break;
      case "brIf":
        if (cur !== null) {
          jump(branch(cur, op.test, true), op.depth);
          cur = branch(cur, op.test, false);
        }
        break;
      case "return": if (cur !== null) exits |= leave(cur, null).bits; cur = null; break;
      case "unreachable": if (cur !== null) giveUp(cur, "a trap", () => true); cur = null; break;
      case "set":
        if (cur !== null) cur = set(cur, op, at);
        break;
      case "call": case "callRef": {
        if (cur === null) break;
        const does = effect(op, node);
        if ((cur.bits & NONE) !== 0 && (does.none & PENDING) !== 0) for (const o of cur.open) watch!.unchecked(o, ownerOf.get(o)!, "another call that can raise");
        const bits: number = ((cur.bits & NONE) !== 0 ? does.none : 0) | ((cur.bits & PENDING) !== 0 ? does.pending : 0);
        if (bits === 0) { cur = null; break; }
        const raised: boolean = (cur.bits & NONE) !== 0 && (does.none & PENDING) !== 0;
        cur = { ...cur, bits, open: (bits & PENDING) === 0 ? NOTHING_OPEN : raised ? opened(cur.open, at) : cur.open };
        break;
      }
    }
  }
  return exits;

  function opened(open: ReadonlySet<number>, at: number): ReadonlySet<number> {
    if (watch === undefined || node < 0) return open;
    ownerOf.set(at, node);
    return new Set(open).add(at);
  }
  function set(s: State, op: Op & { k: "set" }, at: number): State {
    const value = op.to === "clear" ? NONE : op.to === "pending" ? PENDING : op.to === "unknown" ? NONE | PENDING
      : op.to.from === CELL ? s.bits : s.vars.get(op.to.from) ?? PENDING;
    if (op.var !== CELL) return { ...s, vars: new Map(s.vars).set(op.var, value) };
    // An exception put there by the node itself, not one it had set aside.
    const own = op.to === "pending" || (typeof op.to === "object" && !s.vars.has(op.to.from));
    return { ...s, bits: value, open: (value & PENDING) === 0 ? NOTHING_OPEN : own ? opened(s.open, at) : s.open };
  }
}
