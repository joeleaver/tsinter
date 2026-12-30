/* Whether a tuple of one shape can come to have another length than its type
 * says, told from the finished program (GH #1318).
 *
 * In Node a value is one array wherever it goes. Here it can be several: a
 * conversion to a slot of another type builds a new value (SEMANTICS.md S125),
 * and so does a crossing into or out of an `any` (S115). What changes the
 * length of one of them in Node changes all, and here only the one. So the
 * question is asked of the array, not of the shape: `lengthChanges` follows
 * every conversion of the finished program that takes or gives a tuple, all of
 * which are a call of a width helper (width-copy-tables.ts) or a node between
 * typed and dynamic, wherever they stand (in a helper that converts a record,
 * a list, a union or a function included).
 *
 *   - a tuple converted to another tuple type: whatever holds for the one
 *     shape has to hold for the other (copyGroup);
 *   - a tuple that is held as a list, the same object (tuple-open-pass.ts) or a
 *     copy: every such list is only read (onlyReadAsLists). Most often a
 *     function adds up or prints a list: `total(p)` with `total(xs: number[])`;
 *   - a tuple that crosses into an `any` as a copy, or out of one: nothing is
 *     known of what dynamic code does with the other. Only what `JSON.parse`
 *     answers in the very place of the crossing is held by nobody else.
 *
 * A tuple built in the conversion's own operand is held by nobody else. */
import { type IrExpr, type IrFunction, type IrStmt, type IrType, typeKey } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { eachNode } from "./tuple-length-settle.js";
import { DYN_READER, isCopyHelper, spreadSources } from "./width-copy-tables.js";

type Node = Record<string, unknown>;

/** The array methods that give their receiver to nobody and leave it alone. */
const READS: ReadonlySet<string> = new Set(["length", "indexOf", "includes", "join", "slice"]);
/** The checks a value passes through unchanged (exprs/holes.ts, undef-guards.ts,
 * present.ts). */
const CHECK = /^%undef\.(fence|recv|iter)\./;

/** What the check `e` answers where it passes; null for any other node. */
const passes = (e: IrExpr | IrStmt): IrExpr | null =>
  e.kind === "present" ? e.value : e.kind === "call" && CHECK.test(e.callee) ? e.args[0]! : null;

/** `e` without the checks around it. */
function checked(e: IrExpr): IrExpr {
  let at = e;
  for (let inner = passes(at); inner !== null; inner = passes(at)) at = inner;
  return at;
}

/** The helpers that build a dynamic value from a typed one (lowererb/jsval.ts):
 * `%jsin.elems` a list of them, the others one. */
const INTO_DYNAMIC = /^%jsin\./;

type Call = IrExpr & { kind: "call" };

/** Is `e` a call that answers a new value built from its one argument, for a
 * slot of another type? */
const isConversion = (e: IrExpr | IrStmt): e is Call => e.kind === "call" && (isCopyHelper(e.callee) || INTO_DYNAMIC.test(e.callee));

/** The tuple or record literal `e` is, built right there, so that nothing else
 * holds it; or null. */
function literalOf(e: IrExpr): (IrExpr & { kind: "recordLit" }) | null {
  const at = checked(e);
  const value = at.kind === "seqExpr" ? at.result : at;
  return value.kind === "recordLit" ? value : null;
}

/** Calls `f` on every place an expression stands in: `item` is the operand
 * `key` (or item `index` of it) of `node`. By place, not by expression: the
 * lowering puts one node in several (`l[5] = 1` tests and writes the same `l`). */
function eachPlace(functions: IrFunction[], f: (item: IrExpr, node: Node, key: string, index: number, fn: IrFunction) => void): void {
  eachNode(functions, (node, fn) => {
    for (const [key, value] of Object.entries(node)) {
      if (key === "type" || key === "loc") continue;
      for (const [i, item] of (Array.isArray(value) ? value : [value]).entries()) if (isExpr(item)) f(item, node, key, i, fn);
    }
  });
}

/** Is the operand `item` (`key` of `e`) only read there, as a list? */
function isRead(e: Node, key: string, item: IrExpr): boolean {
  if (spreadSources(e as unknown as IrExpr).some((s) => checked(s) === checked(item))) return true;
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

const isTupleOf = (shapes: ReadonlySet<string>, t: IrType): boolean => t.kind === "record" && shapes.has(t.shapeId);

/** Is every list that a tuple of one of `shapes` is held as, itself or a copy,
 * only read? */
function onlyReadAsLists(functions: IrFunction[], shapes: ReadonlySet<string>): boolean {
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
  /** Is every place in `fns` where a value that `named` names stands, or a list
   * copied from it, a read, or a parameter or local? */
  const onlyRead = (fns: IrFunction[], named: (e: IrExpr) => boolean): boolean => {
    const held = (e: IrExpr): boolean => {
      const at = checked(e);
      return named(at) || (isConversion(at) && held(at.args[0]!));
    };
    let ok = true;
    eachPlace(fns, (item, node, key, i, fn) => {
      if (!ok || !held(item)) return;
      const e = node as unknown as IrExpr | IrStmt;
      // What a check or a copy gives is judged where that stands.
      if (passes(e) !== null || (isConversion(e) && e.type.kind === "array")) return;
      ok = isRead(node, key, item) || isHeld(fn, e, key, i);
    });
    return ok;
  };

  const asList = (e: IrExpr): boolean =>
    (e.kind === "tupleOpen" && isTupleOf(shapes, e.tuple.type)) ||
    (isConversion(e) && e.type.kind === "array" && isTupleOf(shapes, e.args[0]!.type) && literalOf(e.args[0]!) === null);
  if (!onlyRead(functions, asList)) return false;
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

/** The shapes a tuple of shape `shapeId` may be copied into or from, itself
 * included; null where one is copied into or from a type that is neither a
 * tuple nor a list (`{ 0: number }`). */
function copyGroup(L: Lowerer, functions: IrFunction[], shapeId: string): ReadonlySet<string> | null {
  const tuple = (t: IrType): string | null => (t.kind === "record" && L.shapes.get(t.shapeId)?.tuple === true ? t.shapeId : null);
  const partners = new Map<string, Set<string | null>>();
  const note = (shape: string, partner: string | null): void => {
    partners.set(shape, (partners.get(shape) ?? new Set()).add(partner));
  };
  eachNode(functions, (node) => {
    const e = node as unknown as IrExpr;
    // (a list is judged by its uses, a dynamic value by crosses)
    if (!isConversion(e) || e.type.kind === "array" || isDynamic(e.type) || literalOf(e.args[0]!) !== null) return;
    const from = tuple(e.args[0]!.type);
    const to = tuple(e.type);
    if (from !== null) note(from, to);
    if (to !== null) note(to, from);
  });
  const group = new Set([shapeId]);
  // (a Set visits the items added while it is walked)
  for (const shape of group) {
    for (const partner of partners.get(shape) ?? []) {
      if (partner === null) return null;
      group.add(partner);
    }
  }
  return group;
}

/** Does a tuple of one of `shapes` cross between typed code and an `any` as a
 * copy, other than as what `JSON.parse` has just built or for a read in place?
 * A function carries values both ways: a typed one in an `any` gets its
 * arguments from there and gives its result, one taken from an `any` the other
 * way about. */
function crosses(L: Lowerer, functions: IrFunction[], shapes: ReadonlySet<string>): boolean {
  const known = new Map<string, boolean>();
  /** Does a value of type `t` hold such a tuple? */
  const holds = (t: IrType): boolean => {
    const key = typeKey(t);
    const before = known.get(key);
    if (before !== undefined) return before;
    known.set(key, false); // (a type inside itself holds nothing more)
    const found = ((): boolean => {
      switch (t.kind) {
        case "array": case "set":
          return holds(t.elem);
        case "map":
          return holds(t.key) || holds(t.value);
        case "union":
          return L.unions.get(t.unionId)?.arms.some(holds) ?? false;
        case "record": {
          if (shapes.has(t.shapeId)) return true;
          const shape = L.shapes.get(t.shapeId);
          return shape !== undefined && (shape.fields.some((f) => holds(f.type)) || (shape.indexValue !== undefined && holds(shape.indexValue)));
        }
        case "promise":
          return holds(t.inner);
        case "generator":
          return holds(t.yieldT) || holds(t.retT) || holds(t.nextT);
        case "func":
          return holds(t.ret) || t.params.some(holds);
        default:
          return false;
      }
    })();
    known.set(key, found);
    return found;
  };
  let found = false;
  eachPlace(functions, (e, node) => {
    if (found) return;
    if (isConversion(e)) {
      // (a list of dynamic values is judged as a list, its items here)
      found = isDynamic(e.type) && holds(e.args[0]!.type);
      return;
    }
    const { value, type } = e as { value?: unknown; type?: IrType };
    if (!isExpr(value) || type === undefined || isDynamic(value.type) === isDynamic(type)) return;
    if (isDynamic(value.type)) {
      // jsUnview gives the program's own value back, no copy
      // (tuple-open-pass.ts), but for one it takes as new.
      if (e.kind === "jsUnview" && e.takesNew === undefined) return;
      found = !parsedHere(value) && holds(type);
    } else {
      // A jsView is the value itself; what its functions pass on is a node of
      // its own.
      if (e.kind === "jsView" || (node["kind"] === "libCall" && DYN_READER.test(node["fn"] as string))) return;
      const literal = literalOf(value);
      found = literal === null ? holds(value.type) : literal.fields.some((f) => holds(f.value.type));
    }
  });
  return found;
}

/** Is the dynamic value `e` what a `JSON.parse` answers, with nothing between
 * the two that could keep it as well? */
function parsedHere(e: IrExpr): boolean {
  let at: IrExpr = e;
  while (at.kind === "dynFromJsval" || (at.kind === "jsMarshal" && at.value.type.kind === "dyn")) at = at.value;
  return at.kind === "libCall" && at.fn === "json.parse";
}

/** How the array a tuple of shape `shapeId` is in Node may come to have another
 * length than the tuple's type says, for a message; null where it cannot. */
export function lengthChanges(L: Lowerer, functions: IrFunction[], shapeId: string): string | null {
  const type = L.fmt({ kind: "record", shapeId });
  const group = copyGroup(L, functions, shapeId);
  if (group === null) return `copies a '${type}' into or from a type that is not a tuple`;
  // ("either": arrays of any length stand in slots of the tuple type, too)
  if ([...group].some((id) => L.shapes.get(id)?.opens === "either") || !onlyReadAsLists(functions, group)) {
    return `uses a '${type}' as an array that may change its length`;
  }
  return crosses(L, functions, group) ? `takes a '${type}' out of an 'any' or into one as a copy, and the array it is a copy of may change its length` : null;
}
