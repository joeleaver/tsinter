/* GH #1051: which bytes of a user function each of its expressions and
 * statements wrote. The compiler doesn't keep that, so the emitter's walk is
 * wrapped here while a program is compiled; what it writes stays the same. */
import { Assembler } from "../../src/backend/wasm/emitter.js";
import type { WExpr, WStmt } from "../../src/backend/wasm/smb/wir.js";
import type { NodeMark } from "./walk.js";

export interface WrittenFunction {
  name: string;
  /** Its index in the module. */
  func: number;
  /** Positions count from the end of the body, whose front is written last. */
  marks: NodeMark[];
  size: number;
  nodes: (WExpr | WStmt)[];
}

export interface Written { bytes: Uint8Array; kindG: number | null; functions: WrittenFunction[] }

/** Told of each check that is about to be written, with the name of the node
 * it stands in (null: in none). True leaves the check out. */
export type LeaveOut = (node: string | null) => boolean;

/** Runs `work`, and answers the modules that were finished while it ran. */
export async function recordNodes(work: () => Promise<unknown>, leaveOut?: LeaveOut): Promise<Written[]> {
  const proto = Assembler.prototype;
  const { walkFunction, walkExpr, walkExprValue, walkStmt, emitPendingCheck, finish } = proto;
  const written: Written[] = [];
  const of = new WeakMap<Assembler, WrittenFunction[]>();
  let now: WrittenFunction | null = null;
  let current = -1;
  function inNode(asm: Assembler, n: WExpr | WStmt, walkIt: () => void): void {
    const f = now!;
    const { w } = asm.fn.code;
    const node = f.nodes.push(n) - 1;
    const parent = current;
    f.marks.push({ pos: w.length, node, parent, begins: true });
    current = node;
    walkIt();
    current = parent;
    f.marks.push({ pos: w.length, node, parent, begins: false });
  }
  proto.walkFunction = function (this: Assembler, fn) {
    const outer = [now, current] as const;
    now = { name: fn.name, func: -1, marks: [], size: 0, nodes: [] };
    current = -1;
    walkFunction.call(this, fn);
    now.func = this.funcIndexByName.get(fn.name)!;
    now.size = this.fn.code.w.length;
    const list = of.get(this);
    if (list === undefined) of.set(this, [now]); else list.push(now);
    [now, current] = outer;
  };
  // walkExpr writes some strings without walkExprValue, and calls it for the rest.
  proto.walkExpr = function (this: Assembler, e) { inNode(this, e, () => walkExpr.call(this, e)); };
  proto.walkExprValue = function (this: Assembler, e) {
    if (current >= 0 && now!.nodes[current] === e) walkExprValue.call(this, e);
    else inNode(this, e, () => walkExprValue.call(this, e));
  };
  proto.walkStmt = function (this: Assembler, s) { inNode(this, s, () => walkStmt.call(this, s)); };
  proto.emitPendingCheck = function (this: Assembler) {
    if (leaveOut?.(now === null || current < 0 ? null : nodeName(now.nodes[current]!)) !== true) emitPendingCheck.call(this);
  };
  proto.finish = function (this: Assembler) {
    const bytes = finish.call(this);
    written.push({ bytes, kindG: this.excField?.kindG ?? null, functions: of.get(this) ?? [] });
    return bytes;
  };
  try {
    await work();
  } finally {
    Object.assign(proto, { walkFunction, walkExpr, walkExprValue, walkStmt, emitPendingCheck, finish });
  }
  return written;
}

/** What a node is called in a report: the runtime call it makes, or its
 * kind, with the method if the runtime has one for each. */
export function nodeName(n: WExpr | WStmt): string {
  const x = n as unknown as { kind: string; fn?: string; method?: string; op?: string };
  if (x.kind === "libCall") return x.fn!;
  if (x.kind.endsWith("Intrinsic")) return `${x.kind} ${x.method}`;
  return x.kind === "jsOp" ? `jsOp ${x.op}` : x.kind;
}
