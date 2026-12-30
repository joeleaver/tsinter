/* Which programs may carry accessors through their width copies (GH #1366,
 * carried-accessors.ts): only one in which no record that would carry one
 * can become a dynamic value.
 *
 * A dynamic value of a carrying record would need its accessors too (a cell
 * per getter, a setter run by a dynamic write), and code that reads a
 * dynamic value back into a type would meet them. Neither is there yet, so
 * such a program is left as it was without this pass.
 *
 * The question is asked of the finished IR, where every conversion is a
 * node with the static type of what it converts, and it is asked the safe
 * way round: the kinds and helpers named here are known to keep a typed
 * value typed. Any other node or compiler-made function that is handed a
 * type holding a carrying record counts as a conversion. */
import { typeKey, type IrExpr, type IrFunction, type IrStmt, type IrType } from "../../ir/nodes.js";
import type { ClassInfo } from "./classes/class-info.js";
import { descendantsOf } from "./integrity-helpers.js";
import type { Lowerer } from "./lowerer.js";

type Kind = IrExpr["kind"] | IrStmt["kind"];

/** Bind, move, store, compare or take apart a typed value. */
const TYPED: ReadonlySet<string> = new Set<Kind>([
  "varRef", "closure", "varDecl", "assign", "assignExpr", "exprStmt", "return", "block", "if", "while", "doWhile", "for", "forOf", "seqExpr", "switch",
  "ternary", "logical", "nullish", "orDefault", "optChain", "chainRecv", "present", "isUndef", "slotUndef", "toBool", "unary", "bin", "unionEq",
  "unionIsTag", "unionDisc", "unionWrap", "unionNarrow", "lengthHeld", "instanceOf", "upcast", "downcast",
  "recordLit", "recordGet", "recordKeyGet", "recordSet", "recordKeySet", "recordKeyDelete", "recordOvfKeys", "recordOrder", "recordOrderSet", "copyOrigin",
  "unionKeyGet", "typedIntegrity", "typedLevel", "arrayLit", "arrayNewLen", "arrayGet", "arraySet", "arrIntrinsic", "arrHasUndef",
  "mapNew", "setNew", "mapIntrinsic", "setIntrinsic", "new", "fieldGet", "fieldSet", "call", "callValue", "virtualCall", "awaitExpr",
]);

/** Answer a member by a key: a dynamic answer may hold a carrying record
 * where a member's type does. */
const KEYED: ReadonlySet<string> = new Set<Kind>(["recordKeyGet", "unionKeyGet"]);

/** Compiler-made functions whose bodies are made of the kinds above, or that
 * print a record from its fields (carried-uses.ts labels the accessors).
 * Their bodies are walked like any other: `%arr.map` into an engine list
 * still counts. A view (`%view.*`) reads a record for dynamic code, so it is
 * not here. */
const TYPED_FNS = /^%(dual|rec\.(width|other|merge)|arr\.(width|map)|fn\.width|obj\.(keys|values|entries|forInLive)|union\.(narrow|recv)|undef\.(recv|iter|fence)|ord|ordsnap|ti|xkeys|xvals|narrow\.owed|util\.insp)\./;

/** Answers whether a value of a type may hold a record of a shape in
 * `shapes`: in a part, a class's or its relatives' fields, or what a
 * function takes and answers. */
function holder(L: Lowerer, shapes: { has(id: string): boolean }): (t: IrType) => boolean {
  const known = new Map<string, boolean>();
  const reach = (top: IrType): boolean => {
    const seen = new Set<string>();
    const open: IrType[] = [top];
    const info = (c: ClassInfo): void => { for (const t of c.fields.values()) open.push(t); };
    for (let t = open.pop(); t !== undefined; t = open.pop()) {
      const key = typeKey(t);
      if (seen.has(key)) continue;
      seen.add(key);
      if (t.kind === "record") {
        if (shapes.has(t.shapeId)) return true;
        const shape = L.shapes.get(t.shapeId);
        for (const f of shape?.fields ?? []) open.push(f.type);
        if (shape?.indexValue !== undefined) open.push(shape.indexValue);
      } else if (t.kind === "union") {
        open.push(...(L.unions.get(t.unionId)?.arms ?? []));
      } else if (t.kind === "object") {
        const c = L.classes.get(t.className);
        if (c !== undefined) for (const each of [c, ...descendantsOf(c)]) info(each);
      }
      // A list's element, a map's key and value, a function's parameters...
      for (const part of Object.values(t).flat() as unknown[]) if (isType(part)) open.push(part);
    }
    return false;
  };
  return (t) => {
    const key = typeKey(t);
    let hit = known.get(key);
    if (hit === undefined) known.set(key, (hit = reach(t)));
    return hit;
  };
}

const isType = (x: unknown): x is IrType => x !== null && typeof x === "object" && typeof (x as IrType).kind === "string" && !("loc" in x);

/** May a record of a shape in `shapes` become a dynamic value in
 * `functions`? */
export function mayTurnDynamic(L: Lowerer, functions: readonly IrFunction[], shapes: { has(id: string): boolean }): boolean {
  const holds = holder(L, shapes);
  /** A node's own type, or the types it names beside its operands. */
  const typesOf = (n: Record<string, unknown>): IrType[] => {
    const out: IrType[] = [];
    for (const [key, part] of Object.entries(n)) {
      if (key === "loc") continue;
      for (const p of Array.isArray(part) ? part as unknown[] : [part]) {
        if (p === null || typeof p !== "object") continue;
        const at = "loc" in p ? (p as { type?: unknown }).type : p;
        if (isType(at)) out.push(at);
      }
    }
    return out;
  };
  const converts = (n: Record<string, unknown>): boolean => {
    const kind = n["kind"] as string;
    if (!typesOf(n).some(holds)) return false;
    if (!TYPED.has(kind)) return true;
    if (!KEYED.has(kind) || !answersDynamic(L, n["type"] as IrType)) return false;
    const of = (kind === "unionKeyGet" ? n["value"] : n["obj"]) as IrExpr;
    const arms = of.type.kind === "union" ? L.unions.get(of.type.unionId)?.arms ?? [] : [of.type];
    return arms.some((a) => a.kind === "record" && (L.shapes.get(a.shapeId)?.fields ?? []).some((f) => holds(f.type)));
  };
  const seen = new Set<object>();
  const visit = (n: unknown): boolean => {
    if (n === null || typeof n !== "object" || seen.has(n)) return false;
    seen.add(n);
    if (typeof (n as { kind?: unknown }).kind === "string" && converts(n as Record<string, unknown>)) return true;
    return Object.entries(n).some(([key, child]) => key !== "type" && key !== "loc" && visit(child));
  };
  return functions.some((f) =>
    (compilerMade(L, f.name) && !TYPED_FNS.test(f.name) && [f.returnType, ...f.params.map((p) => p.type), ...(f.captures ?? []).map((c) => c.type)].some(holds))
    || visit(f.body));
}

/** Is `name` no function of the program: neither a declared function, a
 * lambda (`%fn3`) nor a class's member (`%Class.member`)? */
function compilerMade(L: Lowerer, name: string): boolean {
  return name.startsWith("%") && !/^%fn\d+$/.test(name) && !L.classes.has(name.slice(1, name.lastIndexOf(".")));
}

/** Is `t` a dynamic value, or a union with an arm that is? */
function answersDynamic(L: Lowerer, t: IrType): boolean {
  const arms = t.kind === "union" ? L.unions.get(t.unionId)?.arms ?? [] : [t];
  return arms.some((a) => a.kind === "dyn" || a.kind === "jsval");
}
