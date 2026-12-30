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

/** Is the operand `key` of `e` only read there, as a list? */
function isRead(e: Node, key: string): boolean {
  switch (e["kind"]) {
    case "arrayGet":
    case "arrHasUndef":
      return key === "arr";
    case "isUndef":
      return key === "operand";
    case "forOf":
      return key === "iterable";
    case "arrIntrinsic":
      return key === "receiver" && READS.has(e["method"] as string);
    default:
      return false;
  }
}

/** Is every tuple of shape `shapeId` that is opened in `functions` only read
 * as a list? */
export function onlyReadAsLists(functions: IrFunction[], sources: FnValueSources, shapeId: string): boolean {
  const byName = new Map(functions.map((f) => [f.name, f]));
  /** The parameters that hold such a tuple, by function and index. */
  const params = new Map<string, { fn: IrFunction; localId: string }>();
  const calleesOf = (e: IrExpr): readonly (IrFunction | undefined)[] | null => {
    if (e.kind === "call") return [byName.get(e.callee)];
    return e.kind === "callValue" && e.callee.type.kind === "func" ? sources.of(e.callee.type) : null;
  };
  /** Notes the parameters that argument `index` of the call `e` comes to;
   * false where they are not all known. */
  const passes = (e: IrExpr, index: number): boolean => {
    const callees = calleesOf(e);
    return callees !== null && callees.every((fn) => {
      const param = fn?.params[index];
      if (fn === undefined || param === undefined) return false;
      params.set(`${fn.name} ${index}`, { fn, localId: param.localId });
      return true;
    });
  };
  /** Is every place in `fns` where a value that `held` names stands a read, or
   * an argument of known functions? Judged by place: the lowering puts one
   * node in several (`l[5] = 1` tests and writes the same `l`). */
  const onlyRead = (fns: IrFunction[], held: (e: IrExpr) => boolean): boolean => {
    let ok = true;
    eachNode(fns, (node) => {
      const e = node as unknown as IrExpr;
      // What a check gives is judged where that stands.
      if (e.kind === "call" && CHECK.test(e.callee)) return;
      for (const [key, value] of Object.entries(node)) {
        if (key === "type" || key === "loc") continue;
        for (const [i, item] of (Array.isArray(value) ? value : [value]).entries()) {
          if (!isExpr(item) || !held(checked(item))) continue;
          ok &&= key === "args" ? passes(e, i) : isRead(node, key);
        }
      }
    });
    return ok;
  };

  const opened = (e: IrExpr): boolean => e.kind === "tupleOpen" && e.tuple.type.kind === "record" && e.tuple.type.shapeId === shapeId;
  if (!onlyRead(functions, opened)) return false;
  // (a Map visits the entries added while it is walked)
  for (const { fn, localId } of params.values()) {
    if (namedOtherwise(fn, localId) || !onlyRead([fn], (e) => e.kind === "varRef" && e.localId === localId)) return false;
  }
  return true;
}

const isExpr = (x: unknown): x is IrExpr => typeof x === "object" && x !== null && "kind" in x;

/** Does `fn` name its local in another way than a use of its value: an
 * assignment, a capture? */
function namedOtherwise(fn: IrFunction, localId: string): boolean {
  let found = false;
  eachNode([fn], (node) => {
    if (node["kind"] === "varRef") return;
    found ||= Object.values(node).some((v) => v === localId || (Array.isArray(v) && v.includes(localId)));
  });
  return found;
}
