/* Which record shapes the runtime makes, or might (GH #1066, SEMANTICS.md
 * S091 (b)).
 *
 * A record that holds undefined in an optional field keeps that key only if
 * whatever made it, or stored the undefined, noted the record's keys
 * (shape.ts). Source literals, spreads, rests, copies and writes do, and so
 * does a checked conversion (the emitter's dyn/check-order.ts). The records
 * the runtime makes itself do not: Promise.allSettled's, an iterator's
 * results, those of the standard library and of Node's modules; nor does the
 * rest of a class instance (class-rest.ts). While their field is not optional
 * nothing asks, and the key shows. So a field that gets its `?` late is not
 * made optional from the start where such a record may have the shape: the
 * program stays as it was.
 *
 * The rule must hold for makers nobody thought of. It does not list them: it
 * lists the IR nodes that only carry records about, or are known to note their
 * keys (CARRIES, and storesKeys for those where it depends on who made the node).
 * Every other node counts as a maker of each shape its type or an operand's
 * type can reach, so a new node, library function or lowering that makes
 * records falls on the safe side until it is proven here. */
import type { IrExpr, IrModule, IrStmt, IrType } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { valueMayBeUndef } from "./undecided.js";

/** On a `recordLit`, `recordSet` or `recordKeySet` whose lowering noted its
 * record's keys: the id of that record's shape. A symbol, so that a copy of the
 * node has it and nothing that lists the node's own names does. */
const NOTED = Symbol("noted keys");

/** `node`, of shape `shapeId`, is lowered by code that stores the keys of its
 * record where the shape has a place for them. */
export function storesKeys(node: IrExpr | IrStmt, shapeId: string): void {
  (node as { [NOTED]?: string })[NOTED] = shapeId;
}

/** Takes the marks of storesKeys off a finished module: only the passes ask
 * for them, and a module is what its serialized form says. (Not recursive: a
 * module can nest deeper than the stack.) */
export function dropMarks(mod: IrModule): void {
  const left: object[] = [mod.functions];
  for (let v = left.pop(); v !== undefined; v = left.pop()) {
    if (NOTED in v) delete v[NOTED];
    for (const [k, x] of Object.entries(v)) if (x !== null && typeof x === "object" && k !== "type" && k !== "loc") left.push(x as object);
  }
}

const notesKeys = (node: object, shapeId: string): boolean => (node as { [NOTED]?: string })[NOTED] === shapeId;

export type Kind = (IrExpr | IrStmt)["kind"];
type Node = { kind: Kind; type?: IrType } & Record<string, unknown>;

/** The nodes that make no record and store into none, whatever types they
 * have: what they give, or pass on, some other node made. Two do make
 * records, `dynCheck` and `jsExit`: with the keys of the dynamic value
 * (KnownOptional asks for them; the emitter's dynCheckHelper). A `jsView`'s
 * writes are functions of the module. */
const CARRIES: ReadonlySet<string> = new Set<Kind>([
  // values
  "varRef", "assignExpr", "ternary", "nullish", "logical", "orDefault", "optChain", "chainRecv", "seqExpr", "slotUndef", "unitLit",
  "isUndef", "toBool", "arrHasUndef", "closure", "selfRef", "callValue",
  // (its operand, tested. Nothing fails where a kind that hands its value on is
  // missing here: it counts as a maker, and the lowering is refused for it.)
  "present",
  "fieldGet", "recordGet", "recordKeyGet", "recordOvfKeys", "recordOrder", "arrayGet", "arrayLit", "arrayNewLen", "mapNew", "setNew",
  "upcast", "downcast", "arityWiden", "instanceOf", "typedIntegrity", "typedLevel", "typedDefined", "tupleOpen", "tupleLength", "tupleCheck",
  "unionWrap", "unionNarrow", "unionIsTag", "unionDisc", "unionKeyGet", "unionEq", "caughtNarrow", "caughtCheck",
  "awaitExpr", "awaitUnionExpr", "yieldExpr", "newPromise", "asyncDelegate", "promiseVoidWiden",
  // to and from dynamic values
  "dynFrom", "dynCheck", "jsExit", "jsView", "jsUnview", "jsFits", "jsonStringify",
  // statements
  "varDecl", "assign", "exprStmt", "if", "while", "doWhile", "switch", "for", "forOf", "return", "break", "continue", "block", "throw",
  "rethrow", "tryCatch", "arraySet", "fieldSet", "recordOrderSet", "recordKeyDelete", "runtimeFence",
]);

/** The same for the nodes that stand for many operations, by operation. */
const CARRYING_OPS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["arrIntrinsic", new Set([
    "length", "push", "pushSpread", "pop", "indexOf", "includes", "join", "slice", "shift", "splice", "toReversed", "toSpliced", "with",
    "sort", "toSorted",
  ])],
  ["mapIntrinsic", new Set([
    "get", "set", "has", "delete", "size", "clear", "iterCount", "iterLive", "iterKey", "iterValue", "iterEnter", "iterExit",
  ])],
  ["setIntrinsic", new Set(["add", "has", "delete", "size", "clear", "iterCount", "iterLive", "iterKey", "iterEnter", "iterExit", "toArray"])],
  ["intrinsic", new Set(["promise.race", "promise.all", "promise.reject", "promise.resolve", "module.await"])],
  // (tests of an object's identity while it is printed)
  ["libCall", new Set(["insp.circCheck", "insp.seenPush", "insp.refWrap", "insp.circular"])],
]);

/** Record fields, by the id of their shape. */
export type ShapeFields = ReadonlyMap<string, ReadonlySet<string>>;

/** The shapes of `wanted` some of whose records may hold undefined in one of
 * the fields named with it and have no note of their keys: all that some
 * maker in the module can reach. `harmless`: further kinds of nodes that the
 * caller knows to make none of them (record-families.ts). */
export function unnotedShapes(L: Lowerer, mod: IrModule, wanted: ShapeFields, harmless: ReadonlySet<Kind> = new Set()): Set<string> {
  const found = new Set<string>();
  if (wanted.size === 0) return found;
  const functions = new Set(mod.functions.map((f) => f.name));
  const classes = new Map((mod.classes ?? []).map((c) => [c.name, c] as const));
  const written = (name: string): boolean => classes.has(name) && classes.get(name)!.runtime !== true;
  const seen = new Set<string>();

  /** Every shape a value of type `t` can hold. With `outer`, the records
   * nearest to it only. */
  const reach = (t: IrType, outer: boolean): void => {
    const all = (...ts: IrType[]): void => ts.forEach((x) => reach(x, outer));
    const once = (key: string): boolean => !seen.has(`${outer} ${key}`) && (seen.add(`${outer} ${key}`), true);
    switch (t.kind) {
      case "record": {
        if (!once(t.shapeId)) return;
        if (wanted.has(t.shapeId)) found.add(t.shapeId);
        const shape = L.shapes.get(t.shapeId);
        if (outer || shape === undefined) return;
        all(...shape.fields.map((f) => f.type), ...(shape.indexValue === undefined ? [] : [shape.indexValue]));
        return;
      }
      case "union":
        if (once(t.unionId)) all(...(L.unions.get(t.unionId)?.arms ?? []));
        return;
      case "object":
      case "classval": {
        if (outer || !once(t.className)) return;
        const c = classes.get(t.className);
        if (c === undefined) return;
        all(...c.fields.map((f) => f.type));
        if (c.base !== undefined) all({ kind: "object", className: c.base });
        return;
      }
      case "array": case "set": return all(t.elem);
      case "map": return all(t.key, t.value);
      case "promise": return all(t.inner);
      case "func": return all(...t.params, t.ret);
      case "generator": return all(t.yieldT, t.retT, t.nextT);
      default: return;
    }
  };

  const mayAsk = (shapeId: string, field: string, value: IrExpr): boolean => wanted.get(shapeId)?.has(field) === true && valueMayBeUndef(L, value);

  /** Does this node make or change no record without noting its keys? */
  const carries = (n: Node): boolean => {
    if (CARRIES.has(n.kind) || harmless.has(n.kind)) return true;
    const ops = CARRYING_OPS.get(n.kind);
    if (ops !== undefined) return ops.has((n["method"] ?? n["name"] ?? n["fn"]) as string);
    const e = n as unknown as IrExpr | IrStmt;
    switch (e.kind) {
      case "call": return functions.has(e.callee);
      case "new": case "virtualCall": return written(e.className);
      // a field that is not asked for, or never undefined, needs no note
      case "recordLit": {
        if (e.type.kind !== "record") return false;
        if (notesKeys(e, e.type.shapeId)) return true;
        // (one the literal leaves out holds undefined too)
        const given = (name: string): boolean => e.fields.some((f) => f.name === name && !valueMayBeUndef(L, f.value));
        return [...(wanted.get(e.type.shapeId) ?? [])].every(given);
      }
      case "recordSet": return notesKeys(e, e.shapeId) || !mayAsk(e.shapeId, e.field, e.value);
      case "recordKeySet": return notesKeys(e, e.shapeId) || !valueMayBeUndef(L, e.value);
      default: return false;
    }
  };

  /** `maker`: the node this is a part of makes records. */
  const visit = (v: unknown, maker: boolean): void => {
    if (v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) visit(x, maker);
      return;
    }
    if (typeof (v as Node).kind !== "string") {
      for (const x of Object.values(v)) visit(x, maker);
      return;
    }
    const n = v as Node;
    // a type, or a part of a node: neither has a place in the source
    if (!("loc" in n)) {
      if (maker) reach(n as unknown as IrType, false);
      for (const x of Object.values(n)) visit(x, maker);
      return;
    }
    if (maker && n.type !== undefined) reach(n.type, false);
    let makes = false;
    if (n.kind === "genResume" || (n.kind === "intrinsic" && n["name"] === "promise.allSettled")) {
      // These make the records nearest in their type, and no others: what the
      // generator yields and what the promises settle with is carried.
      reach(n.type!, true);
    } else if (n.kind === "recordLit") {
      // (its fields are nodes of their own)
      if (!carries(n)) reach(n.type!, true);
    } else if (n.kind === "recordSet" || n.kind === "recordKeySet") {
      if (!carries(n)) reach({ kind: "record", shapeId: n["shapeId"] as string }, true);
    } else makes = !carries(n);
    for (const [k, x] of Object.entries(n)) if (k !== "loc" && (makes || k !== "type")) visit(x, makes);
  };
  for (const f of mod.functions) visit(f.body, false);
  return found;
}
