/* Does a phantom field's slot stay inside the records (GH #1166)?
 *
 * The slot holds undefined alone, while the checker goes on calling the field
 * `number | undefined`. A value read from it at the slot's own type, or a type
 * made from the slot's, has no place for what the program may compare or join
 * it with: such a use stops when it runs. The reads the lowering knows answer
 * at the checker's type (exprs/phantom-read.ts). That they are all, and that
 * the type each answers at has a place for what the field is declared as, is
 * not assumed but looked up here, in the finished module: a place where the
 * slot is met and that is not on the lists below rules the form out, and the
 * program gets what it gets without it. That a place on a list does no harm is
 * judged by hand, with the reason beside it; no search proves it.
 *
 * Where a type the field is declared as has no representation, the read is
 * MARKED, by the slot it reads or by its call, and its value is held to the
 * places a slot's value may be in: it is only asked about, printed, tested,
 * made a dynamic value or compared (isComparable). The mark goes with the value
 * through locals, conditionals, `||` and into a wider union. It ends in two
 * places. One is the left side of an `&&` that is converted to the type of the
 * whole, if that type has a place for all that can come there (keepsAll). The
 * other is where the program casts an `||`, an `&&` or a sequence that gives it
 * to one text or boolean type of its union (NARROW): what comes out is a value
 * of that type, and if the cast was wrong, undefined rides on in its slot as in
 * every program (S119).
 *
 * It is enough to look where a record's fields are read or written: nothing
 * else brings a slot out, and in a module that phantomMayArrive lets pass every
 * record field of such a name is a phantom. So each kind of node is in one of
 * the three lists below; a new kind does not compile until it is in one. */
import type { IrExpr, IrModule, IrStmt, IrType } from "../../ir/nodes.js";
import { NULL_T, REF_TRUTHY_KINDS, UNDEFINED_T, isUnitType, typeEquals } from "../../ir/nodes.js";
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

/** The helpers that print a value of any type, by its slots. */
const PRINTS = ["%util.insp.", "%util.fmtv.", "%util.fmtcall."];

/** The helpers that give a union's value the tag it has in another union. */
const RETAG = "%union.retag.";

/** The helpers that take one arm out of a union where the checker proved it:
 * undefined rides on in the arm's slot (SEMANTICS.md S119). */
const NARROW = "%union.narrow.";

/** What gives a value at the value's own type, and is no conversion to
 * another. Not here: refused beside a marked value (isComparable). */
const OWN_TYPE: ReadonlySet<string> = new Set([
  "numLit", "strLit", "boolLit", "unitLit", "regexLit", "recordLit", "arrayLit", "new", "newValue", "mapNew", "setNew", "bytesNew", "closure", "classRef", "selfRef",
  "recordGet", "recordKeyGet", "unionDisc", "unionKeyGet", "fieldGet", "arrayGet", "tupleLength", "assignExpr", "incDec", "fieldIncDec", "optChain",
  "callValue", "virtualCall", "awaitExpr", "libCall", "hostCall", "intrinsic", "strIntrinsic", "arrIntrinsic", "mapIntrinsic", "setIntrinsic", "bytesIntrinsic", "regexIntrinsic",
  "bin", "unary", "strConcat", "strEq", "strCmp", "toString", "toBool", "isUndef", "unionEq", "unionIsTag", "instanceOf", "instanceOfValue",
] as const satisfies readonly Kind[]);

/** What a helper may answer that was given the slot's value. */
const ANSWERS = new Set<IrType["kind"]>(["string", "bool", "void", "dyn", "jsval"]);

/** The parts of a node that are types and not nodes. */
const TYPES = new Set(["type", "valueT", "target", "phantom"]);

/** A kind that is in none of the lists. */
type Unlisted = Exclude<Kind, (typeof FIELDS)[number] | (typeof WHOLE)[number] | (typeof HANDS_ON)[number]>;
const listed = (all: readonly Kind[] & ([Unlisted] extends [never] ? unknown : Unlisted)): ReadonlySet<string> => new Set(all);
const KNOWN = listed([...FIELDS, ...WHOLE, ...HANDS_ON]);

/** The first place of the module where the slot of one of `phantoms` is met and
 * that is not on the lists, or null. */
export function phantomSlotGetsOut(mod: IrModule, phantoms: ReadonlySet<string>): string | null {
  const records = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u]));
  const functions = new Map(mod.functions.map((f) => [f.name, f]));

  const unitsOnly = (t: IrType): boolean => isUnitType(t) || (t.kind === "union" && unions.get(t.unionId)?.arms.every(isUnitType) === true);
  const classes = new Map((mod.classes ?? []).map((c) => [c.name, c]));
  /** Has the type `t` a place for the values of `d`? A default in a pattern can
   * make it wider than what the field is declared as. */
  const hasPlace = (t: IrType, d: IrType): boolean => {
    if (t.kind === "dyn" || t.kind === "jsval" || typeEquals(t, d)) return true;
    if (d.kind === "union") return unions.get(d.unionId)?.arms.every((a) => hasPlace(t, a)) === true;
    if (t.kind === "union") return unions.get(t.unionId)?.arms.some((a) => hasPlace(a, d)) === true;
    if (t.kind === "object" && d.kind === "object") {
      const base = classes.get(d.className)?.base;
      return base !== undefined && hasPlace(t, { ...d, className: base });
    }
    if (t.kind !== "record" || d.kind !== "record") return false;
    // Fewer fields. (Of the same types: a record that holds itself ends here.)
    const from = records.get(d.shapeId), to = records.get(t.shapeId);
    return from !== undefined && to !== undefined && to.tuple !== true && to.indexValue === undefined &&
      to.fields.every((f) => from.fields.some((x) => x.name === f.name && typeEquals(x.type, f.type)));
  };
  const hasPhantom = (shapeId: string): boolean => records.get(shapeId)?.fields.some((f) => phantoms.has(f.name)) !== false;
  /** May the key name a phantom? */
  const mayName = (key: IrExpr): boolean => key.kind !== "strLit" || phantoms.has(key.value);

  for (const f of mod.functions) {
    /** The locals that hold a slot's value. */
    const held = new Set<string>();
    /** What each local is given (a parameter: nothing that is seen here). */
    const given = new Map<string, IrExpr[]>(f.locals.map((l) => [l.id, []]));
    /** The compiler's own locals. */
    const hidden = new Set(f.locals.filter((l) => l.name.startsWith("%")).map((l) => l.id));
    /** Is `v` the value of a slot, at the slot's type? */
    const isRaw = (v: unknown): v is IrExpr => {
      const e = v as IrExpr;
      if (e.kind === "varRef") return held.has(e.localId);
      if (e.kind === "recordGet" || e.kind === "unionDisc") return phantoms.has(e.field);
      return e.kind === "recordKeyGet" && e.overflowOnly !== true && mayName(e.key) && hasPhantom(e.shapeId) && unitsOnly(e.type);
    };
    /** Is `v` such a value, or a read's answer with no type to answer at? */
    const isMarked = (v: unknown): boolean => {
      const e = v as IrExpr;
      if (e.kind === "call") return e.phantom !== undefined ? e.phantom.declared === "no type" : (e.callee.startsWith(RETAG) && e.args.some(isMarked));
      if (e.kind === "ternary") return isMarked(e.then) || isMarked(e.else_);
      if (e.kind === "logical") return isMarked(e.left) || isMarked(e.right);
      return e.kind === "seqExpr" ? isMarked(e.result) : isRaw(e);
    };
    /** The locals that a question below is about: one may be given itself. */
    const asked = new Set<string>();
    const ofLocal = (id: string, question: (v: IrExpr) => boolean, none: boolean): boolean => {
      const values = given.get(id) ?? [];
      if (asked.has(id)) return true;
      if (values.length === 0) return none;
      asked.add(id);
      const all = values.every(question);
      asked.delete(id);
      return all;
    };
    /** Is `v` never null, though its type has null? The slot's type has it, and
     * no phantom field holds it; a real field read by the same key may. */
    const neverNull = (v: IrExpr): boolean => {
      switch (v.kind) {
        case "recordGet":
        case "unionDisc":
          return isRaw(v);
        case "call":
          return (v.callee.startsWith(PHANTOM_READ) || v.callee.startsWith(RETAG)) && v.args.every(neverNull);
        case "ternary":
          return neverNull(v.then) && neverNull(v.else_);
        case "logical":
          return neverNull(v.left) && neverNull(v.right);
        case "seqExpr":
          return neverNull(v.result);
        case "varRef":
          return ofLocal(v.localId, neverNull, false);
        default:
          return false;
      }
    };
    /** The types of the values that the conversion `call` may be given and has
     * to have a place for. A read's answer is what the slot holds. The left
     * side of an `&&` (exprs/phantom-read.ts answeredAt) gets there only when
     * it is falsy; and a marked value may always be undefined. */
    const givenTo = (call: IrExpr & { kind: "call" }): IrType[] =>
      call.args.flatMap((x) => {
        const from = x.kind === "call" && x.callee.startsWith(PHANTOM_READ) && x.phantom?.declared !== "no type" ? x.args[0]!.type : x.type;
        const arms = from.kind === "union" ? (unions.get(from.unionId)?.arms ?? [from]) : [from];
        return [...(isMarked(x) ? [UNDEFINED_T] : []), ...arms.filter((a) => (call.phantom === undefined || !REF_TRUTHY_KINDS.has(a.kind)) && !(typeEquals(a, NULL_T) && neverNull(x)))];
      });
    const keepsAll = (call: IrExpr & { kind: "call" }): boolean => givenTo(call).every((d) => hasPlace(call.type, d));
    /** Can `v` be compared with a marked value? A comparison brings both sides
     * to one type, and a conversion to a type with no place for a value stops
     * there, or loses it. So each conversion on the way to `v` must have a
     * place for all it may be given; what is no conversion known here is
     * refused. */
    const isComparable = (v: IrExpr): boolean => {
      switch (v.kind) {
        case "call":
          // The program's own function, or a read's answer (`met` looks at it).
          if (!v.callee.startsWith("%") || v.callee.startsWith(PHANTOM_READ)) return true;
          return (v.callee.startsWith(NARROW) || (v.callee.startsWith(RETAG) && keepsAll(v))) && v.args.every(isComparable);
        case "unionWrap":
        case "upcast":
          return isComparable(v.value);
        case "ternary":
          return isComparable(v.then) && isComparable(v.else_);
        case "logical":
        case "nullish":
        case "orDefault":
          return isComparable(v.left) && isComparable(v.right);
        case "seqExpr":
          return isComparable(v.result);
        // A local of the program has the type the program gives it.
        case "varRef":
          return !hidden.has(v.localId) || ofLocal(v.localId, isComparable, true);
        default:
          return OWN_TYPE.has(v.kind);
      }
    };
    /** Is it undefined for certain? */
    const isUndefined = (e: IrExpr): boolean =>
      e.kind === "slotUndef" || (e.kind === "unitLit" && e.unit === "undefined") || (e.kind === "unionWrap" && isUndefined(e.value)) ||
      ((e.kind === "recordGet" || e.kind === "unionDisc") && isRaw(e));

    /** What is wrong with a node of FIELDS by itself. */
    const met = (e: IrExpr | IrStmt): string | null => {
      switch (e.kind) {
        case "call": {
          if (e.callee.startsWith(RETAG) && e.phantom !== undefined && e.args.some(isMarked)) return keepsAll(e) ? null : "the left side of an && at a type with no place for one of its falsy values";
          if (!e.callee.startsWith(PHANTOM_READ)) return null;
          const declared = e.phantom?.declared;
          if (declared === undefined) return "a read that does not say what the field is declared as";
          return declared === "no type" || declared.every((d) => hasPlace(e.type, d)) ? null : "a read at a type with no place for what the field is declared as";
        }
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
          if (e.fields.some((x) => x.drop !== true && (x.overflow === true || !phantoms.has(x.name)) && isMarked(x.value))) return "the slot's value in a real field";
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

    /** May `parent` have the slot's value, or a marked one, as its `key`? Each line says why. */
    const mayTake = (parent: Node, key: string): boolean => {
      const n = parent as unknown as IrExpr | IrStmt;
      switch (n.kind) {
        // The answer at the checker's type; the same value in another union,
        // which is marked itself; or a helper of the compiler's that
        // takes the slot at its own type (it may do so with null and undefined
        // wherever they come from) and answers with none: a text, a truth or a
        // dynamic value, in which this is JavaScript's undefined. A marked
        // value has another type than the slot's: its helper prints it, or has
        // no other operand that its type may have no place for.
        case "call": {
          if (n.callee.startsWith(PHANTOM_READ) || n.callee.startsWith(RETAG)) return true;
          const helper = n.callee.startsWith("%") ? functions.get(n.callee) : undefined;
          const prints = PRINTS.some((p) => n.callee.startsWith(p));
          return helper !== undefined && helper.params.every((p, i) => n.args[i] === undefined || !isMarked(n.args[i]) || unitsOnly(p.type) || prints || helper.params.length === 1) && ANSWERS.has(helper.returnType.kind);
        }
        // Only asks whether it is undefined.
        case "isUndef":
        case "unionIsTag":
        // Its text, made by the slot's own type.
        case "toString":
        // Its truth: the test of an `if`, a loop, `!` or `?:`, and of `&&` and
        // `||` where these are tests.
        case "toBool":
          return true;
        // Compared with what cannot stop on the way there.
        case "unionEq":
          return isComparable(n.left) && isComparable(n.right);
        // The value of `a && b`, of a conditional or of a sequence: marked
        // itself.
        case "logical":
          return true;
        case "ternary":
          return key !== "cond";
        case "seqExpr":
          return key === "result";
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
      if (value !== null && value !== undefined) given.get(n["localId"] as string)?.push(value as IrExpr);
      if (value !== null && value !== undefined && isMarked(value) && f.locals.some((l) => l.id === n["localId"])) held.add(n["localId"] as string);
      for (const [k, x] of Object.entries(n)) if (!TYPES.has(k) && k !== "loc") collect(x);
    };
    for (let before = -1; before !== held.size;) {
      before = held.size;
      for (const values of given.values()) values.length = 0;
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
        if (isMarked(n) && parent !== null && !(parent.kind === "recordLit" && key === "fields") && !mayTake(parent, key)) out ??= `the slot's value in ${parent.kind === "call" ? (parent["callee"] as string) : parent.kind}.${key}`;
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
