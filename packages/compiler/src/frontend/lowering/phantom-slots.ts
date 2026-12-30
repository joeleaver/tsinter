/* Does a phantom field's slot stay inside the records (GH #1166)?
 *
 * The slot holds undefined alone, while the checker goes on calling the field
 * `number | undefined`. A value read from it at the slot's own type, or a type
 * made from the slot's, has no place for what the program may compare or join
 * it with: such a use stops when it runs. The reads the lowering knows answer
 * at the checker's type (exprs/phantom-read.ts). That they are all is
 * not assumed but looked up here, in the finished module: a place where the
 * slot is met and that is not KNOWN TO BE SAFE rules the form out, and the
 * program gets what it gets without it.
 *
 * It is enough to look where a record's fields are read or written: nothing
 * else brings a slot out, and in a module that phantomMayArrive lets pass every
 * record field of such a name is a phantom. So each kind of node is in one of
 * the three lists below; a new kind does not compile until it is in one. */
import type { IrExpr, IrModule, IrStmt, IrType } from "../../ir/nodes.js";
import { isUnitType, typeEquals } from "../../ir/nodes.js";
import { PHANTOM_READ } from "./exprs/operands.js";

type Kind = IrExpr["kind"] | IrStmt["kind"];
type Node = Record<string, unknown> & { readonly kind: Kind };

/** Reads or writes a field, or may: `met` has the rule for each. */
const FIELDS = ["recordGet", "recordKeyGet", "unionDisc", "unionKeyGet", "recordLit", "recordSet", "recordKeySet"] as const satisfies readonly Kind[];

/** The backend goes through all fields, each by the type of its slot, and what
 * comes out is no slot: text, a boolean, an object with the same fields, or a
 * dynamic value, in which the field is JavaScript's undefined. What a dynamic
 * value may bring back is phantomMayArrive's question. */
const WHOLE = [
  "jsonStringify", "toString", "unionEq", "typedIntegrity", "typedLevel", "typedDefined", "copyOrigin",
  "dynFrom", "dynCheck", "jsMarshal", "jsView", "jsViewOfClass", "jsExit", "jsUnview", "jsFits", "throw", "libCall", "hostCall",
] as const satisfies readonly Kind[];

/** Hands a record on as it is, asks about it (its order, its keys, its
 * prototype, whether it is there), or never holds one. */
const HANDS_ON = [
  "arityWiden", "arrayGet", "arrayLit", "arrayNewLen", "arrExtras", "arrHasUndef", "arrIntrinsic", "assignExpr", "asyncDelegate", "awaitExpr", "awaitUnionExpr", "bin", "boolLit",
  "bytesIntrinsic", "bytesNew", "call", "callValue", "caughtCheck", "caughtNarrow", "caughtTest", "caughtToDyn", "chainRecv", "classRef", "closure", "closureCapture", "downcast",
  "dynArrLit", "dynCall", "dynDestrCheck", "dynFromJsval", "dynHasKey", "dynInvoke", "dynIterN", "dynKeyGet", "dynObjLit", "dynScalarEq", "dynTest", "fieldGet", "fieldIncDec",
  "genResume", "incDec", "instanceOf", "instanceOfValue", "intrinsic", "isUndef", "jsBridgePromise", "jsHoldsPromise", "jsOp", "lengthHeld", "logical", "mapIntrinsic", "mapNew",
  "new", "newPromise", "newValue", "nullish", "numLit", "optChain", "orDefault", "present", "promiseVoidWiden", "promiseWithResolvers", "recordOrder", "recordOvfKeys", "recordProto",
  "regexIntrinsic", "regexLit", "selfRef", "seqExpr", "setIntrinsic", "setNew", "slotUndef", "strCmp", "strConcat", "strEq", "strIntrinsic", "strLit", "templateStrings", "ternary",
  "toBool", "tplStringsDyn", "tupleCheck", "tupleLength", "tupleOpen", "unary", "unionIsTag", "unionNarrow", "unionWrap", "unitLit", "upcast", "varRef", "virtualCall", "voidResolve", "yieldExpr",
  "arraySet", "assign", "block", "break", "bytesSet", "continue", "doWhile", "exprStmt", "fieldSet", "for", "forOf", "if", "recordKeyDelete", "recordOrderSet", "rethrow", "return",
  "runtimeFence", "switch", "tryCatch", "varDecl", "while",
] as const satisfies readonly Kind[];

/** What a helper may answer that was given the slot's value. */
const ANSWERS = new Set<IrType["kind"]>(["string", "bool", "void", "dyn", "jsval"]);

/** The parts of a node that are types and not nodes. */
const TYPES = new Set(["type", "valueT", "target"]);

/** A kind that is in none of the lists. */
type Unlisted = Exclude<Kind, (typeof FIELDS)[number] | (typeof WHOLE)[number] | (typeof HANDS_ON)[number]>;
const listed = (all: readonly Kind[] & ([Unlisted] extends [never] ? unknown : Unlisted)): ReadonlySet<string> => new Set(all);
const KNOWN = listed([...FIELDS, ...WHOLE, ...HANDS_ON]);

/** The first place of the module where the slot of one of `phantoms` is met and
 * that is not known to be safe, or null. */
export function phantomSlotGetsOut(mod: IrModule, phantoms: ReadonlySet<string>): string | null {
  const records = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u]));
  const functions = new Map(mod.functions.map((f) => [f.name, f]));

  const unitsOnly = (t: IrType): boolean => isUnitType(t) || (t.kind === "union" && unions.get(t.unionId)?.arms.every(isUnitType) === true);
  const hasPhantom = (shapeId: string): boolean => records.get(shapeId)?.fields.some((f) => phantoms.has(f.name)) !== false;
  /** May the key name a phantom? */
  const mayName = (key: IrExpr): boolean => key.kind !== "strLit" || phantoms.has(key.value);

  for (const f of mod.functions) {
    /** The locals that hold a slot's value. */
    const held = new Set<string>();
    /** Is `v` the value of a slot, at the slot's type? */
    const isRaw = (v: unknown): v is IrExpr => {
      const e = v as IrExpr;
      if (e.kind === "varRef") return held.has(e.localId);
      if (e.kind === "recordGet" || e.kind === "unionDisc") return phantoms.has(e.field);
      return e.kind === "recordKeyGet" && e.overflowOnly !== true && mayName(e.key) && hasPhantom(e.shapeId) && unitsOnly(e.type);
    };
    /** Is it undefined for certain? */
    const isUndefined = (e: IrExpr): boolean =>
      e.kind === "slotUndef" || (e.kind === "unitLit" && e.unit === "undefined") || (e.kind === "unionWrap" && isUndefined(e.value)) ||
      ((e.kind === "recordGet" || e.kind === "unionDisc") && isRaw(e));

    /** What is wrong with a node of FIELDS by itself. */
    const met = (e: IrExpr | IrStmt): string | null => {
      switch (e.kind) {
        // The answer's type is the slot's (isRaw), or that of the index
        // signature, which the program wrote.
        case "recordKeyGet": {
          const index = records.get(e.shapeId)?.indexValue;
          if (e.overflowOnly === true || !mayName(e.key) || !hasPhantom(e.shapeId) || unitsOnly(e.type)) return null;
          return index !== undefined && typeEquals(e.type, index) ? null : "a read by key, joined with the slot";
        }
        // Its answer's type is joined from the slots.
        case "unionKeyGet": {
          const arms = unions.get(e.unionId)?.arms;
          return mayName(e.key) && arms?.some((a) => a.kind === "record" && hasPhantom(a.shapeId)) !== false ? "a read of a union, joined with the slot" : null;
        }
        case "recordLit":
          if (e.fields.some((x) => x.drop !== true && (x.overflow === true || !phantoms.has(x.name)) && isRaw(x.value))) return "the slot's value in a real field";
          return e.fields.some((x) => x.overflow !== true && x.drop !== true && phantoms.has(x.name) && !isUndefined(x.value)) ? "a value put in the slot" : null;
        case "recordSet":
          // A view's setter brings a dynamic value in, converted to the slot's
          // type before: phantomMayArrive's question.
          return phantoms.has(e.field) && !isUndefined(e.value) && !f.name.startsWith("%view.") ? "a value put in the slot" : null;
        case "recordKeySet":
          return e.overflowOnly !== true && mayName(e.key) && hasPhantom(e.shapeId) ? "a write by key" : null;
        default:
          return null;
      }
    };

    /** May `parent` have the slot's value as its `key`? Each line says why. */
    const mayTake = (parent: Node, key: string): boolean => {
      const n = parent as unknown as IrExpr | IrStmt;
      switch (n.kind) {
        // The answer at the checker's type; or a helper of the compiler's that
        // takes the slot at its own type (it may do so with null and undefined
        // wherever they come from) and answers with none: a text, a truth or a
        // dynamic value, in which this is JavaScript's undefined.
        case "call": {
          if (n.callee.startsWith(PHANTOM_READ)) return true;
          const helper = n.callee.startsWith("%") ? functions.get(n.callee) : undefined;
          return helper !== undefined && helper.params.every((p, i) => !isRaw(n.args[i]) || unitsOnly(p.type)) && ANSWERS.has(helper.returnType.kind);
        }
        // Only asks whether it is undefined.
        case "isUndef":
        case "unionIsTag":
        // Its text, made by the slot's own type.
        case "toString":
          return true;
        // Another phantom's slot. (A literal's fields: `met`.)
        case "recordSet":
          return key === "value" && phantoms.has(n.field);
        // A local, whose uses are looked at like the read itself.
        case "varDecl":
        case "assign":
          return held.has(n.localId);
        default:
          return false;
      }
    };

    let out: string | null = null;
    const collect = (v: unknown): void => {
      if (v === null || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(collect);
      const n = v as Node;
      const value = (n.kind === "varDecl" ? n["init"] : n.kind === "assign" ? n["value"] : null) as unknown;
      if (value !== null && value !== undefined && isRaw(value) && f.locals.some((l) => l.id === n["localId"])) held.add(n["localId"] as string);
      for (const [k, x] of Object.entries(n)) if (!TYPES.has(k) && k !== "loc") collect(x);
    };
    for (let before = -1; before !== held.size;) {
      before = held.size;
      collect(f.body);
    }
    /** `parent`: the node that `v` is part of, under `key`. */
    const walk = (v: unknown, parent: Node | null, key: string): void => {
      if (v === null || typeof v !== "object") return;
      if (out !== null) return;
      if (Array.isArray(v)) return v.forEach((x) => walk(x, parent, key));
      const n = v as Node;
      if (typeof n.kind === "string") {
        if (!KNOWN.has(n.kind)) out ??= `an unknown kind of node: ${n.kind as string}`;
        out ??= met(n as unknown as IrExpr | IrStmt);
        if (isRaw(n) && parent !== null && !(parent.kind === "recordLit" && key === "fields") && !mayTake(parent, key)) out ??= `the slot's value in ${parent.kind}.${key}`;
      }
      const by = typeof n.kind === "string" ? n : parent;
      for (const [k, x] of Object.entries(n)) {
        if (TYPES.has(k) || k === "loc" || k === "kind") continue;
        const own = k === "localId" && (n.kind === "varRef" || n.kind === "varDecl" || n.kind === "assign");
        if (!own && (Array.isArray(x) ? x : [x]).some((s) => typeof s === "string" && held.has(s))) out ??= `a local with the slot's value named by ${n.kind ?? "a part"}.${k}`;
        walk(x, by, typeof n.kind === "string" ? k : key);
      }
    };
    walk(f.body, null, "");
    if (out !== null) return `${out as string}, in ${f.name}`;
  }
  return null;
}
