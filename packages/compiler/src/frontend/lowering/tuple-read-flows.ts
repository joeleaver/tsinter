/* Whether the code a tuple shape is opened for (tuple-open-pass.ts) can change
 * the length of a tuple it gets.
 *
 * A tuple most often opens for a function that adds up or prints a list:
 * `total(p)` with `total(xs: number[])`. There the tuple's length holds,
 * though it is read live. Told by the uses: every opened tuple is an
 * argument of a known function, and every use of that parameter reads
 * an element, reads the length, copies, walks it with `for...of`, or passes it
 * on to a function that does no more. */
import type { IrExpr, IrFunction } from "../../ir/nodes.js";
import type { FnValueSources } from "./fn-value-sources.js";
import { eachNode } from "./tuple-length-settle.js";

type Node = Record<string, unknown>;

/** The array methods that give their receiver to nobody and leave it alone. */
const READS: ReadonlySet<string> = new Set(["length", "indexOf", "includes", "join", "slice"]);
/** The checks a value passes through unchanged (exprs/holes.ts, undef-guards.ts). */
const CHECK = /^%undef\.(fence|recv|iter)\./;

/** `e` without the checks around it. */
function checked(e: IrExpr): IrExpr {
  let at = e;
  while (at.kind === "call" && CHECK.test(at.callee)) at = at.args[0]!;
  return at;
}

/** One use of a value as an argument: the functions it goes to, or null where
 * they are not known, and the parameter. */
type Hold = (callees: readonly (IrFunction | undefined)[] | null, index: number) => boolean;

/** Is every tuple of shape `shapeId` that is opened in `functions` only read
 * as a list? */
export function onlyReadAsLists(functions: IrFunction[], sources: FnValueSources, shapeId: string): boolean {
  const byName = new Map(functions.map((f) => [f.name, f]));
  /** The parameters that hold such a tuple, by function and index. */
  const params = new Map<string, { fn: IrFunction; localId: string }>();
  const hold: Hold = (callees, index) => callees !== null && callees.every((fn) => {
    const param = fn?.params[index];
    if (fn === undefined || param === undefined) return false;
    params.set(`${fn.name} ${index}`, { fn, localId: param.localId });
    return true;
  });
  const calleesOf = (e: IrExpr): readonly (IrFunction | undefined)[] | null => {
    if (e.kind === "call") return [byName.get(e.callee)];
    return e.kind === "callValue" && e.callee.type.kind === "func" ? sources.of(e.callee.type) : null;
  };
  const opened = new Set<unknown>();
  eachNode(functions, (node) => {
    const e = node as unknown as IrExpr;
    if (e.kind === "tupleOpen" && e.tuple.type.kind === "record" && e.tuple.type.shapeId === shapeId) opened.add(e);
  });
  let known = true;
  eachNode(functions, (node) => {
    eachArg(node as unknown as IrExpr, (e, value, i) => {
      if (opened.delete(value)) known &&= hold(calleesOf(e), i);
    });
  });
  if (!known || opened.size > 0) return false;
  // (a Map visits the entries added while it is walked)
  for (const { fn, localId } of params.values()) if (!onlyRead(fn, localId, calleesOf, hold)) return false;
  return true;
}

/** Calls `f` with each argument of the call `e`, the checks around it off. */
function eachArg(e: IrExpr, f: (call: IrExpr, value: IrExpr, index: number) => void): void {
  if (e.kind !== "callValue" && (e.kind !== "call" || CHECK.test(e.callee))) return;
  e.args.forEach((arg, i) => f(e, checked(arg), i));
}

/** Does `fn` only read its parameter `localId`? A function it passes it on to
 * is one more to `hold`. */
function onlyRead(fn: IrFunction, localId: string, calleesOf: (e: IrExpr) => readonly (IrFunction | undefined)[] | null, hold: Hold): boolean {
  const reads = new Set<unknown>();
  let ok = true;
  const read = (value: IrExpr): void => {
    reads.add(checked(value));
  };
  eachNode([fn], (node) => {
    const e = node as unknown as IrExpr | { kind: "forOf"; iterable: IrExpr };
    if (e.kind === "arrayGet" || e.kind === "arrHasUndef") read(e.arr);
    else if (e.kind === "isUndef") read(e.operand);
    else if (e.kind === "arrIntrinsic" && READS.has(e.method)) read(e.receiver);
    else if (e.kind === "forOf") read(e.iterable);
    else {
      eachArg(e, (call, value, i) => {
        if (value.kind !== "varRef" || value.localId !== localId) return;
        read(value);
        ok &&= hold(calleesOf(call), i);
      });
    }
  });
  eachNode([fn], (node) => {
    if (node["kind"] === "varRef" ? node["localId"] === localId && !reads.has(node) : names(node, localId)) ok = false;
  });
  return ok;
}

/** Does `node` name the local in another way than a read of it: an assignment,
 * a capture? */
function names(node: Node, localId: string): boolean {
  return Object.values(node).some((v) => v === localId || (Array.isArray(v) && v.includes(localId)));
}
