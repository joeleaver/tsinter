/* What the program does with the values of each type, as far as a COPY of one
 * could tell (SEMANTICS.md S125 (Q)).
 *
 * The answer is a closed list of the places a record or an array can stand in
 * the IR. A place is on it because of what it does with the value:
 *
 *   moves     hands on, stores or reads back the reference it was given, or
 *             reads one field, one element or the length. A copy answers the
 *             same, as long as nothing writes to either object.
 *   writes    changes the object: the other one does not see it.
 *   identity  asks which object it is.
 *   keys      lists or prints what the object holds: a copy differs where its
 *             type names other fields than the original's.
 *   unknown   everything else, whatever it is: dynamic code, the host, a
 *             thrown value, a helper or a node this file does not name.
 *
 * Whoever adds a node, a method or a helper to the IR has nothing to do here
 * and gets `unknown`, the strictest answer. Read by the judgement of the
 * function adapters that copy (adapter-copy-judge.ts); written so that the
 * plain copies' can ask it too (GH #312, #313). */
import type { IrExpr, IrFunction, IrType } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { ARG_MUTATOR, isCopyHelper, isScalar, MUTATING_ARR, ORDER_HELPER, PASS_THROUGH, PRINT_HELPER, KEYS_HELPER, fillsItsOwn, tkey } from "./width-copy-tables.js";
import { PROTO_METHOD_FN } from "../types/proto-literal.js";

export type Place = "moves" | "writes" | "identity" | "keys" | "unknown" | "copies";
export type Node = Record<string, unknown>;

/** Per node kind, the operands it only moves or reads a part of, and why
 * that is harmless. What is not here, or below in `placeOf`, is `unknown`. */
const MOVES: ReadonlyMap<string, readonly string[]> = new Map(Object.entries({
  // the reference is stored or handed on as it is
  varDecl: ["init"],
  assign: ["value"],
  assignExpr: ["value"],
  return: ["value"],
  recordLit: ["fields"],
  arrayLit: ["elems"],
  recordSet: ["value"],
  fieldSet: ["obj", "value"], // (what is said of a class's own fields is not on this list: a judgement that meets a class refuses)
  arraySet: ["value"],
  unionWrap: ["value"],
  unionNarrow: ["value"],
  ternary: ["then", "else_"],
  logical: ["left", "right"],
  nullish: ["left", "right"],
  orDefault: ["left", "right"],
  seqExpr: ["result"],
  optChain: ["receiver", "body"],
  upcast: ["value"],
  downcast: ["value"],
  arityWiden: ["value"],
  awaitExpr: ["value"],
  yieldExpr: ["value"],
  callValue: ["callee", "args"],
  virtualCall: ["args"],
  new: ["args"],
  mapNew: ["seed"],
  // one part of the value, or whether there is a value
  exprStmt: ["expr"],
  toBool: ["operand"],
  isUndef: ["operand"],
  unionIsTag: ["value"],
  unionDisc: ["value"],
  arrayGet: ["arr"],
  fieldGet: ["obj"],
  forOf: ["iterable"],
  tupleLength: ["tuple"],
  tupleCheck: ["tuple"],
  numLit: ["tupleOf"],
  bytesNew: ["source"],
  arrHasUndef: ["arr"], // an element that is undefined is so in the copy, and an array with a hole is `holed`
  // the own-key order a record keeps beside its fields: part of the literal
  // or the write it belongs to
  recordOrder: ["obj"],
  recordOrderSet: ["obj"],
}));

/** Array methods that read the elements, the length, or build a new array of
 * the same elements. */
const READS_ARRAY: ReadonlySet<string> = new Set(["length", "slice", "join", "toReversed", "toSpliced", "with", "toSorted"]);

/** Helpers whose bodies are walked like any function's and which hand their
 * arguments nowhere else: the array loops, concatenation, and the union's
 * narrows and re-tags. (Not the union's own comparison, whose body compares.) */
const WALKED_HELPER = /^%(arr\.(map|filter|forEach|reduce|reduceRight|find|findIndex|findLast|findLastIndex|some|every|flatMap|filterNarrow|concat|at|includes|indexOf|idxOr)|union\.(retag|narrow|strand|recv|same)|nullish\.retag|unit\.strand|narrow\.owed)(\.|$)/;

/** Does a function of this name have a body in the walked program whose
 * parameters are ordinary ones: the program's own, its lambdas', its
 * classes', or a helper named above? */
export function walked(L: Lowerer, name: string, byName: ReadonlyMap<string, IrFunction>): boolean {
  if (!byName.has(name)) return false;
  return !name.startsWith("%") || /^%fn\d+$/.test(name) || /^%m\d+\.[^%]/.test(name) || PROTO_METHOD_FN.test(name) ||
    WALKED_HELPER.test(name) || (/^%[^%]+\.[^.]+$/.test(name) && L.classes.has(name.slice(1, name.lastIndexOf("."))));
}

/** A comparison with a value that is no object: never equal to one. */
const besideScalar = (other: IrExpr): boolean => {
  const plain = other.kind === "unionWrap" ? other.value : other;
  return plain.kind === "unitLit" || isScalar(plain.type);
};

/** What the node `up` does with the operand `at` under `key`. */
export function placeOf(L: Lowerer, byName: ReadonlyMap<string, IrFunction>, up: Node, key: string, at: IrExpr): Place {
  const kind = up["kind"] as string;
  if (MOVES.get(kind)?.includes(key) === true) return "moves";
  switch (kind) {
    case "recordGet":
      // (A spread's read of one field stands for a read of them all.)
      return key !== "obj" ? "unknown" : up["spreadCopy"] === true ? "keys" : "moves";
    case "recordSet":
    case "recordKeySet":
    case "recordKeyDelete":
      return key === "obj" ? "writes" : "unknown";
    case "arraySet":
      return key === "arr" ? "writes" : "unknown";
    case "recordKeyGet":
    case "recordOvfKeys":
      return key === "obj" ? "keys" : "unknown";
    case "jsonStringify":
    case "toString":
    case "strConcat":
      return "keys";
    case "arrIntrinsic": {
      const method = up["method"] as string;
      if (key === "receiver") {
        if (READS_ARRAY.has(method)) return "moves";
        if (method === "indexOf" || method === "includes") return isScalar((at.type as { elem?: IrType }).elem ?? at.type) ? "moves" : "identity";
        return MUTATING_ARR.has(method) ? "writes" : "unknown";
      }
      if (method === "indexOf" || method === "includes") return "identity";
      return READS_ARRAY.has(method) || MUTATING_ARR.has(method) ? "moves" : "unknown";
    }
    case "mapIntrinsic":
    case "setIntrinsic":
      if (key === "receiver") return "moves";
      // The value a Map holds is stored; its keys, and a Set's elements, are
      // found by identity.
      return up["method"] === "set" && (up["args"] as IrExpr[]).indexOf(at) === 1 ? "moves" : "identity";
    case "setNew":
      return key === "seed" ? (at.type.kind === "array" && isScalar(at.type.elem) ? "moves" : "identity") : "unknown";
    case "bin":
    case "unionEq": {
      const other = (key === "left" ? up["right"] : up["left"]) as IrExpr;
      return besideScalar(other) ? "moves" : "identity";
    }
    case "switch":
      return "identity";
    case "intrinsic":
      if (/^console\./.test(up["name"] as string)) return "keys";
      return up["name"] === "promise.resolve" ? "moves" : "unknown";
    case "call": {
      const callee = up["callee"] as string;
      if (isCopyHelper(callee)) return "copies";
      if (PASS_THROUGH.test(callee) || ORDER_HELPER.test(callee)) return "moves";
      if (ARG_MUTATOR.test(callee)) return "writes";
      if (PRINT_HELPER.test(callee)) return /^%util\.insp\./.test(callee) ? "keys" : "unknown";
      if (KEYS_HELPER.test(callee)) return "keys";
      // An adapter's factory takes a function, called through its slot.
      if (/^%fn\.adapt\.\d+$/.test(callee)) return "moves";
      return walked(L, callee, byName) ? "moves" : "unknown";
    }
    default:
      return "unknown";
  }
}

/** The console's formatters. What they are handed is judged where they are
 * called; in their bodies they write to lists of their own. */
export const isFormatter = (fn: string): boolean => /^%util\.(insp|fmt[a-z]+)\./.test(fn);

/** Is `n` an expression (a node with a type), or a statement? */
export const isNode = (n: unknown): n is Node => n !== null && typeof n === "object" && typeof (n as Node)["kind"] === "string" && (n as Node)["loc"] !== undefined;
const isExpr = (n: Node): boolean => n["type"] !== undefined;

/** Visits every operand under `body` with the node that takes it and the key
 * it is under (a field's value stands under "fields", a seed's under "seed"). */
export function eachOperand(body: unknown, visit: (at: IrExpr, up: Node | null, key: string) => void, node?: (n: Node, up: Node | null) => void): void {
  const go = (n: unknown, up: Node | null, key: string): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) go(x, up, key);
      return;
    }
    const r = n as Node;
    const own = isNode(r);
    if (own) {
      node?.(r, up);
      if (isExpr(r)) visit(r as unknown as IrExpr, up, key);
    }
    for (const k of Object.keys(r)) if (k !== "type" && k !== "loc") go(r[k], own ? r : up, own ? k : key);
  };
  go(body, null, "");
}

/** What the program does with the values of each type, by type key. */
export interface CopyUses {
  /** Objects of the type are changed (a write to a value the writing
   * function is still building, and holds alone, is not one). */
  readonly written: ReadonlySet<string>;
  readonly compared: ReadonlySet<string>;
  /** Listed or printed, themselves or inside another value. */
  readonly listed: ReadonlySet<string>;
  /** Handed to something this file does not know, themselves or inside
   * another value. */
  readonly unknown: ReadonlySet<string>;
  /** Arrays that may hold a hole, which a copy fills. */
  readonly holed: ReadonlySet<string>;
  /** Listed, or read whole, where the IR has no trace of it. */
  readonly traceless: ReadonlySet<string>;
  /** May dynamic code write to a typed value it was handed? */
  readonly dynamicWrites: boolean;
}

/** The single types a value of type `t` may have. */
export function armsOf(L: Lowerer, t: IrType): readonly IrType[] {
  return t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t];
}

/** The types directly inside a value of type `t`. */
export function innerTypes(L: Lowerer, t: IrType): IrType[] {
  switch (t.kind) {
    case "record": {
      const s = L.shapes.get(t.shapeId);
      return [...(s?.fields ?? []).map((f) => f.type), ...(s?.indexValue ? [s.indexValue] : [])];
    }
    case "object": {
      // (An instance may be a subclass's.)
      const out: IrType[] = [];
      for (const [name, info] of L.classes) {
        if (name !== t.className && !L.isSubclassOf(name, t.className) && !L.isSubclassOf(t.className, name)) continue;
        out.push(...info.fields.values());
      }
      return out;
    }
    case "union":
      return [...armsOf(L, t)];
    case "func":
      return [...t.params, t.ret];
    default:
      return Object.values(t as unknown as Node).filter((v): v is IrType => v !== null && typeof v === "object" && typeof (v as Node)["kind"] === "string");
  }
}

/** `types` and every type inside them. */
export function closureOf(L: Lowerer, types: Iterable<IrType>): Set<string> {
  const seen = new Set<string>();
  const queue = [...types];
  for (let t = queue.pop(); t !== undefined; t = queue.pop()) {
    const k = tkey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    queue.push(...innerTypes(L, t));
  }
  return seen;
}

/** Island and dynamic operations that can store through a view of a typed
 * value. */
const DYNAMIC_WRITER = /^(dyn\.(keySet|assign|assignAll|defineProps)|setProp|setIdx|callMethod|callFn|callSpread|construct|defineGetter|optCallMethod)$/;

/** One walk over the finished functions. */
export function copyUses(L: Lowerer, functions: readonly IrFunction[], byName: ReadonlyMap<string, IrFunction>): CopyUses {
  const written = new Set<string>();
  const compared = new Set<string>();
  const holed = new Set<string>();
  const listed = new Map<string, IrType>();
  const unknown = new Map<string, IrType>();
  let dynamicWrites = false;
  const note = (into: Set<string>, t: IrType): void => {
    for (const a of armsOf(L, t)) into.add(tkey(a));
  };
  for (const f of functions) {
    // A plain copy's helper reads what it copies; the copy itself is an edge
    // of the judgement's graph.
    if (isCopyHelper(f.name) || isFormatter(f.name)) continue;
    const building = fillsItsOwn(f.name);
    eachOperand(f.body, (at, up, key) => {
      if (up === null || isScalar(at.type)) return;
      const place = placeOf(L, byName, up, key, at);
      if (place === "moves" || place === "copies") return;
      if (place === "writes") {
        if (!building) note(written, at.type);
      } else if (place === "identity") note(compared, at.type);
      else (place === "keys" ? listed : unknown).set(tkey(at.type), at.type);
    }, (n, up) => {
      switch (n["kind"]) {
        case "arrayNewLen":
          note(holed, n["type"] as IrType);
          return;
        case "arrayLit":
          // (An array loop's own mark, a statement that makes nothing.)
          if (n["holes"] !== undefined && up?.["kind"] !== "exprStmt") note(holed, n["type"] as IrType);
          return;
        case "arraySet": {
          // A write past the end leaves holes; one at 0 cannot.
          const index = n["index"] as IrExpr;
          if (!building && !(index.kind === "numLit" && index.value === 0)) note(holed, (n["arr"] as IrExpr).type);
          return;
        }
        case "libCall":
          if (DYNAMIC_WRITER.test(n["fn"] as string)) dynamicWrites = true;
          return;
        case "jsOp":
          if (DYNAMIC_WRITER.test(n["op"] as string)) dynamicWrites = true;
          return;
        case "dynInvoke":
        case "dynCall":
        case "hostCall":
          dynamicWrites = true;
      }
    });
  }
  // What the lowering answered or read without a trace in the IR.
  const traceless = [...L.keyObservedTypes, ...L.classObservedTypes, ...L.wholeReads];
  for (const t of traceless) listed.set(tkey(t), t);
  return { written, compared, holed, dynamicWrites, traceless: closureOf(L, traceless), listed: closureOf(L, listed.values()), unknown: closureOf(L, unknown.values()) };
}
