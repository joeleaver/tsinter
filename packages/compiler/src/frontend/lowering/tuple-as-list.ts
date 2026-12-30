/* Whether a tuple of one shape can come to have another length than its type
 * says, told from the finished program (GH #1318). Two ways:
 *
 *   - it is held as a list. A tuple most often opens (tuple-open-pass.ts) for a
 *     function that adds up or prints a list: `total(p)` with
 *     `total(xs: number[])`. There the length holds. Told by the uses: every
 *     opened tuple is read in place, or is the argument of a call of one known
 *     function or the value of a local, and every use of that parameter or
 *     local reads an element or the length, copies, walks it with `for...of`,
 *     or is such an argument or value again. Anything else, a call of a
 *     function value that may be another included, may resize it;
 *   - it comes out of an `any`, where it is a copy of a list that others may
 *     hold (SEMANTICS.md S115): Node has the list itself there. */
import { type IrExpr, type IrFunction, type IrStmt, type IrType, typeKey } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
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
export function onlyReadAsLists(functions: IrFunction[], shapeId: string): boolean {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const bound = boundFunctions(functions);
  /** The function the call `e` in `fn` runs, if it can be only one. */
  const calleeOf = (fn: IrFunction, e: IrExpr | IrStmt): IrFunction | undefined => {
    if (e.kind === "call") return byName.get(e.callee);
    if (e.kind !== "callValue") return undefined;
    const callee = checked(e.callee);
    return callee.kind === "varRef" ? byName.get(bound.get(bindingKey(fn, callee.localId)) ?? "") : undefined;
  };
  /** The parameters and locals that hold such a tuple. */
  const holders = new Map<string, { fn: IrFunction; localId: string }>();
  const holds = (fn: IrFunction, localId: string): true => {
    holders.set(`${fn.name} ${localId}`, { fn, localId });
    return true;
  };
  /** Does the operand `key` (item `index` of it) of `e` in `fn` go to a
   * parameter or local, now noted? */
  const isHeld = (fn: IrFunction, e: IrExpr | IrStmt, key: string, index: number): boolean => {
    if (e.kind === "varDecl") return key === "init" && fn.locals.some((l) => l.id === e.localId) && holds(fn, e.localId);
    if (key !== "args") return false;
    const callee = calleeOf(fn, e);
    const param = callee?.params[index];
    return callee !== undefined && param !== undefined && holds(callee, param.localId);
  };
  /** Is every place in `fns` where a value that `held` names stands a read, or
   * a parameter or local? Judged by place: the lowering puts one node in
   * several (`l[5] = 1` tests and writes the same `l`). */
  const onlyRead = (fns: IrFunction[], held: (e: IrExpr) => boolean): boolean => {
    let ok = true;
    eachNode(fns, (node, fn) => {
      const e = node as unknown as IrExpr | IrStmt;
      // What a check gives is judged where that stands.
      if (e.kind === "call" && CHECK.test(e.callee)) return;
      for (const [key, value] of Object.entries(node)) {
        if (key === "type" || key === "loc") continue;
        for (const [i, item] of (Array.isArray(value) ? value : [value]).entries()) {
          if (isExpr(item) && held(checked(item))) ok &&= isRead(node, key) || isHeld(fn, e, key, i);
        }
      }
    });
    return ok;
  };

  if (!onlyRead(functions, (e) => e.kind === "tupleOpen" && e.tuple.type.kind === "record" && e.tuple.type.shapeId === shapeId)) return false;
  // (a Map visits the entries added while it is walked)
  for (const { fn, localId } of holders.values()) {
    if (namedOtherwise(fn, localId) || !onlyRead([fn], (e) => e.kind === "varRef" && e.localId === localId)) return false;
  }
  return true;
}

/** A name for a binding in all of the program: a module's are the same in every
 * function, any other is its function's own. */
const bindingKey = (fn: IrFunction, id: string): string => (id.startsWith("%g.") ? id : `${fn.name} ${id}`);

/** The function each binding holds for good, by name: one that a single
 * declaration or assignment gives a function, and that nothing else names but
 * its reads. A parameter has none, nor a captured local: the capture names it. */
function boundFunctions(functions: IrFunction[]): ReadonlyMap<string, string | null> {
  const bound = new Map<string, string | null>();
  for (const fn of functions) for (const p of fn.params) bound.set(bindingKey(fn, p.localId), null);
  eachNode(functions, (node, fn) => {
    const e = node as unknown as IrExpr | IrStmt;
    if (e.kind === "varRef") return;
    const given = e.kind === "varDecl" ? e.init : e.kind === "assign" ? e.value : null;
    for (const id of new Set(Object.values(node).flat())) {
      if (typeof id !== "string") continue;
      const key = bindingKey(fn, id);
      bound.set(key, given?.kind === "closure" && !bound.has(key) ? given.fnName : null);
    }
  });
  return bound;
}

const isExpr = (x: unknown): x is IrExpr => typeof x === "object" && x !== null && "kind" in x;

/** Does `fn` name its local in another way than its declaration and a use of
 * its value: an assignment, a capture? */
function namedOtherwise(fn: IrFunction, localId: string): boolean {
  let found = false;
  eachNode([fn], (node) => {
    if (node["kind"] === "varRef" || node["kind"] === "varDecl") return;
    found ||= Object.values(node).some((v) => v === localId || (Array.isArray(v) && v.includes(localId)));
  });
  return found;
}

const isDynamic = (t: IrType | undefined): boolean => t?.kind === "dyn" || t?.kind === "jsval";

/** Can a tuple of shape `shapeId` come out of a dynamic value, other than one
 * `JSON.parse` has just built? A function carries values both ways: a typed one
 * in an `any` gets its arguments from there, one taken from an `any` its
 * results. */
export function entersFromDynamic(L: Lowerer, functions: IrFunction[], shapeId: string): boolean {
  const known = new Map<string, boolean>();
  /** Does a value of type `t` bring such a tuple, going into typed code (`into`)
   * or out of it? */
  const brings = (t: IrType, into: boolean): boolean => {
    const key = `${into} ${typeKey(t)}`;
    const before = known.get(key);
    if (before !== undefined) return before;
    known.set(key, false); // (a type inside itself brings nothing more)
    const same = (x: IrType): boolean => brings(x, into);
    const found = ((): boolean => {
      switch (t.kind) {
        case "array": case "set":
          return same(t.elem);
        case "map":
          return same(t.key) || same(t.value);
        case "union":
          return L.unions.get(t.unionId)?.arms.some(same) ?? false;
        case "record": {
          if (into && t.shapeId === shapeId) return true;
          const shape = L.shapes.get(t.shapeId);
          return shape !== undefined && (shape.fields.some((f) => same(f.type)) || (shape.indexValue !== undefined && same(shape.indexValue)));
        }
        case "promise":
          return same(t.inner);
        case "generator":
          return same(t.yieldT) || same(t.retT) || brings(t.nextT, !into);
        case "func":
          return same(t.ret) || t.params.some((p) => brings(p, !into));
        default:
          return false;
      }
    })();
    known.set(key, found);
    return found;
  };
  let enters = false;
  eachNode(functions, (node) => {
    const { value, type, kind } = node as { value?: IrExpr | null; type?: IrType; kind?: string };
    // (jsUnview gives the program's own value back, no copy: tuple-open-pass.ts)
    if (enters || !isExpr(value) || type === undefined || kind === "jsUnview") return;
    if (isDynamic(value.type) && !isDynamic(type)) enters = !parsedHere(value) && brings(type, true);
    else if (!isDynamic(value.type) && isDynamic(type)) enters = brings(value.type, false);
  });
  return enters;
}

/** Is the dynamic value `e` what a `JSON.parse` in its place answers? */
function parsedHere(e: IrExpr): boolean {
  let at: IrExpr = e;
  while ("value" in at && isExpr(at.value) && isDynamic(at.type) && isDynamic(at.value.type)) at = at.value;
  return at.kind === "libCall" && at.fn === "json.parse";
}
