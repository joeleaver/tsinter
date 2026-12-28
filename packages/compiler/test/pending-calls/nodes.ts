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
  /** The checks its nodes wrote. */
  checks: WrittenCheck[];
}

/** One check in a function, from `from` up to `to` (positions as in `marks`). */
export interface WrittenCheck { from: number; to: number; node: number; by: Writer }

/** The place in the compiler that writes a check. */
export interface Writer { file: string; line: number; column: number }

export interface Written { bytes: Uint8Array; kindG: number | null; functions: WrittenFunction[] }

/** Told of each check that is about to be written, with the name of the node
 * it stands in (null: in none). True leaves the check out. */
export type LeaveOut = (node: string | null) => boolean;

/** Runs `work`, and answers the modules that were finished while it ran. */
export async function recordNodes(work: () => Promise<unknown>, leaveOut?: LeaveOut): Promise<Written[]> {
  const proto = Assembler.prototype;
  const { walkFunction, walkExpr, walkExprValue, walkStmt, checkOpenCalls, closeNode, emitPendingCheck, finish } = proto;
  const written: Written[] = [];
  const of = new WeakMap<Assembler, WrittenFunction[]>();
  let now: WrittenFunction | null = null;
  let current = -1;
  let closing = false;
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
    now = { name: fn.name, func: -1, marks: [], size: 0, nodes: [], checks: [] };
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
  proto.closeNode = function (this: Assembler, ...args) {
    closing = true;
    closeNode.apply(this, args);
    closing = false;
  };
  // Before an operand, the shared place checks the calls of the node around it:
  // the check is that node's, and the operand begins after it.
  proto.checkOpenCalls = function (this: Assembler, code) {
    const begins = now?.marks.at(-1);
    if (closing || begins === undefined) { checkOpenCalls.call(this, code); return; }
    const operand = current;
    current = begins.parent;
    checkOpenCalls.call(this, code);
    current = operand;
    begins.pos = code.w.length;
  };
  proto.emitPendingCheck = function (this: Assembler) {
    const node = now === null || current < 0 ? null : now.nodes[current]!;
    if (leaveOut?.(node === null ? null : nodeName(node)) === true) return;
    const { w } = this.fn.code;
    const from = w.length;
    emitPendingCheck.call(this);
    if (node !== null) now!.checks.push({ from, to: w.length, node: current, by: writer() });
  };
  proto.finish = function (this: Assembler) {
    const bytes = finish.call(this);
    written.push({ bytes, kindG: this.excField?.kindG ?? null, functions: of.get(this) ?? [] });
    return bytes;
  };
  try {
    await work();
  } finally {
    Object.assign(proto, { walkFunction, walkExpr, walkExprValue, walkStmt, checkOpenCalls, closeNode, emitPendingCheck, finish });
  }
  return written;
}

/** Who called emitPendingCheck. Lines are those of the compiled source: they
 * tell two places apart, and give their order. */
function writer(): Writer {
  const { prepareStackTrace, stackTraceLimit } = Error;
  Error.stackTraceLimit = 12;
  Error.prepareStackTrace = (_e, sites) => sites;
  const sites = new Error().stack as unknown as NodeJS.CallSite[];
  Object.assign(Error, { prepareStackTrace, stackTraceLimit });
  // The parts in builders/ only hand the function on.
  for (const s of sites) {
    const file = /\/src\/backend\/wasm\/(.*?\.ts)/.exec(s.getFileName() ?? "")?.[1];
    if (file === undefined || file.startsWith("assembler/builders/")) continue;
    return { file, line: s.getLineNumber() ?? 0, column: s.getColumnNumber() ?? 0 };
  }
  throw new Error("a check that no place in the compiler wrote");
}

/** What a node is called in a report: the runtime call it makes, or its
 * kind, with the method if the runtime has one for each. A new byte array
 * without a source is told from one with a length, which may be refused, and
 * a bigint operator that tests its operands (S119), whose TypeError is the
 * test's, from the runtime call alone. */
export function nodeName(n: WExpr | WStmt): string {
  const x = n as unknown as { kind: string; fn?: string; method?: string; op?: string; source?: unknown; checked?: unknown };
  if (x.kind === "libCall") return x.checked === undefined ? x.fn! : `${x.fn} of values that may be missing`;
  if (x.kind.endsWith("Intrinsic")) return `${x.kind} ${x.method}`;
  if (x.kind === "bytesNew" && x.source === null) return "bytesNew of nothing";
  return x.kind === "jsOp" ? `jsOp ${x.op}` : x.kind;
}
