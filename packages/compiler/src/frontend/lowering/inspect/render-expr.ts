/* The per-type rendering expression: inspectExpr renders one value of a
 * static type (scalars inline, composites through the interned helper),
 * and the cycle tests that decide whether a helper joins the runtime
 * seen/circular protocol (typeReachesItself, holdsDynamicSlot). */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, typeKey } from "../../../ir/nodes.js";
import { pureReemittable } from "../exprs/operands.js";
import { mayBeMissing } from "../exprs/present.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { inspectHelper } from "./helper.js";
import { constAfter, str, boolLit } from "./shared.js";
import { isErrorClass } from "./support.js";

/* ── the per-type rendering expression ───────────────────────────────── */

/** True when a runtime value of `t` at index expr `v` answers
 * `typeof v === 'number'` — the grid-grouping order flag. */
export function isNumberFlag(L: Lowerer, t: IrType, v: () => IrExpr, loc: SrcLoc): IrExpr {
  if (t.kind === "f64") return boolLit(true, loc);
  if (t.kind === "union") {
    const def = L.unions.get(t.unionId);
    const tag = def ? def.arms.findIndex((a) => a.kind === "f64") : -1;
    if (tag >= 0) {
      return { kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: v(), type: BOOL, loc };
    }
  }
  return boolLit(false, loc);
}

/** The rendering of one value of type `t` at runtime depth `recurse`
 * with the depth budget `depth` — a direct scalar libCall or a call of
 * the interned per-type helper. */
export function inspectExpr(
  L: Lowerer,
  t: IrType,
  value: IrExpr,
  recurse: IrExpr,
  depth: IrExpr,
  loc: SrcLoc,
): IrExpr {
  // Unit U (SEMANTICS.md S119): a value of a plain type can hold its slot
  // kind's undefined on the WasmGC lanes — it renders `undefined`. Numbers,
  // booleans and strings answer it in their own renderers, and every
  // per-type helper tests its parameter first (undefGuard); only the
  // remaining library renderers need the test here, over a pure read.
  if (
    (t.kind === "regex" || t.kind === "symbol" || t.kind === "bigint" || t.kind === "bytes" || t.kind === "object") &&
    mayHoldSlotUndef(value) && pureReemittable(value)
  ) {
    return {
      kind: "ternary",
      cond: isUndefExpr(value, false, loc),
      then: str("undefined", loc),
      else_: inspectExprRaw(L, t, value, recurse, depth, loc),
      type: STRING,
      loc,
    };
  }
  // An element or a call's result is read once, by a helper with the test.
  if ((t.kind === "regex" || (t.kind === "object" && isErrorClass(L, t.className))) && mayBeMissing(L, value)) {
    return { kind: "call", callee: maybeMissingHelper(L, t, loc), args: [value, recurse, depth], type: STRING, loc };
  }
  return inspectExprRaw(L, t, value, recurse, depth, loc);
}

/** `%util.inspm.<n>(v, r, d)`: "undefined" for a missing RegExp or Error,
 * whose own renderers don't test. */
function maybeMissingHelper(L: Lowerer, t: IrType, loc: SrcLoc): string {
  const key = `inspm:${typeKey(t)}`;
  const existing = L.inspectHelpers.get(key);
  if (existing !== undefined) return existing;
  const name = `%util.inspm.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, name);
  const params = [["v.0", "v", t], ["r.0", "r", F64], ["d.0", "d", F64]] as const;
  const [v, r, d] = params.map(([localId, , type]): IrExpr => ({ kind: "varRef", localId, type, loc }));
  L.liftedFns.push({
    name,
    params: params.map(([localId, name, type]) => ({ localId, name, type })),
    returnType: STRING,
    locals: params.map(([id, name, type]) => ({ id, name, type, mutable: false })),
    body: [...undefGuard(t, loc), { kind: "return", value: inspectExprRaw(L, t, v!, r!, d!, loc), loc }],
    loc,
  });
  return name;
}

/** Unit U (SEMANTICS.md S119): a render helper's first statement — its
 * parameter `v` holding its slot kind's undefined renders `undefined`. */
export function undefGuard(t: IrType, loc: SrcLoc): IrStmt[] {
  const v: IrExpr = { kind: "varRef", localId: "v.0", type: t, loc };
  if (!mayHoldSlotUndef(v)) return [];
  return [{ kind: "if", cond: isUndefExpr(v, false, loc), then: [{ kind: "return", value: str("undefined", loc), loc }], else_: null, loc }];
}

function inspectExprRaw(
  L: Lowerer,
  t: IrType,
  value: IrExpr,
  recurse: IrExpr,
  depth: IrExpr,
  loc: SrcLoc,
): IrExpr {
  switch (t.kind) {
    case "f64":
      return { kind: "libCall", fn: "insp.f64", args: [value], type: STRING, loc };
    case "string":
      return { kind: "libCall", fn: "insp.str", args: [value], type: STRING, loc };
    case "bool":
      return { kind: "toString", operand: value, type: STRING, loc };
    // A unit value renders its constant text; its effects still run
    // first (`(f(), undefined)`, GH #797).
    case "undefinedT":
      return constAfter(value, "undefined", loc);
    case "nullT":
      return constAfter(value, "null", loc);
    case "regex":
      return { kind: "libCall", fn: "insp.regex", args: [value], type: STRING, loc };
    case "symbol":
      // inspect(sym) IS Symbol.prototype.toString's text ("Symbol(foo)")
      // — Node prints it unquoted at every depth.
      return { kind: "libCall", fn: "sym.toString", args: [value], type: STRING, loc };
    case "bigint":
      // `123n` at every depth
      return { kind: "libCall", fn: "big.inspect", args: [value], type: STRING, loc };
    case "bytes":
      return { kind: "libCall", fn: "insp.buffer", args: [value], type: STRING, loc };
    case "dyn":
      return { kind: "libCall", fn: "insp.dyn", args: [value, recurse, depth], type: STRING, loc };
    case "jsval":
      return { kind: "libCall", fn: "insp.jsval", args: [value, recurse, depth], type: STRING, loc };
    case "object":
      if (isErrorClass(L, t.className)) {
        return { kind: "libCall", fn: "insp.error", args: [value, recurse, depth], type: STRING, loc };
      }
      return { kind: "call", callee: inspectHelper(L, t, loc), args: [value, recurse, depth], type: STRING, loc };
    default:
      return { kind: "call", callee: inspectHelper(L, t, loc), args: [value, recurse, depth], type: STRING, loc };
  }
}

/** True when a VALUE of `t` can contain itself — t's type graph reaches t
 * again through record fields (index values included), array elements,
 * union arms, map keys/values, set elements, or class fields. Inspect
 * helpers over such types run Node's circular machinery (seen stack +
 * <ref *N>/[Circular *N]); everything acyclic keeps the zero-cost path
 * (a value of an acyclic type can never repeat on its own path). */
/** Can a value of type `t` hold a dynamic value (an `unknown`/`any` field,
 * element or index value) — one that may be a view of this very value?
 * Its printer then joins the seen protocol, whose identity for a view is
 * the static value it views (S125 unit 2 review: `r.self = r`). */
export function holdsDynamicSlot(L: Lowerer, t: IrType, seen: Set<string> = new Set()): boolean {
  if (t.kind === "dyn" || t.kind === "jsval") return true;
  const k = typeKey(t);
  if (seen.has(k)) return false;
  seen.add(k);
  switch (t.kind) {
    case "record": {
      const sh = L.shapes.get(t.shapeId);
      if (sh === undefined) return false;
      if (sh.indexValue !== undefined && holdsDynamicSlot(L, sh.indexValue, seen)) return true;
      return sh.fields.some((f) => holdsDynamicSlot(L, f.type, seen));
    }
    case "array":
      return holdsDynamicSlot(L, t.elem, seen);
    case "union":
      return (L.unions.get(t.unionId)?.arms ?? []).some((a) => holdsDynamicSlot(L, a, seen));
    default:
      return false;
  }
}

export function typeReachesItself(L: Lowerer, t: IrType): boolean {
  const root = typeKey(t);
  const seen = new Set<string>();
  const walk = (u: IrType): boolean => {
    const constituents: IrType[] = [];
    switch (u.kind) {
      case "record": {
        const shape = L.shapes.get(u.shapeId);
        if (!shape) return false;
        constituents.push(...shape.fields.map((f) => f.type));
        if (shape.indexValue) constituents.push(shape.indexValue);
        break;
      }
      case "array":
      case "set":
        constituents.push(u.elem);
        break;
      case "map":
        constituents.push(u.key, u.value);
        break;
      case "union": {
        const def = L.unions.get(u.unionId);
        if (def) constituents.push(...def.arms);
        break;
      }
      case "object": {
        const info = L.classes.get(u.className);
        if (info) constituents.push(...info.def.fields.map((f) => f.type));
        break;
      }
      default:
        return false;
    }
    for (const c of constituents) {
      const k = typeKey(c);
      if (k === root) return true;
      if (!seen.has(k)) {
        seen.add(k);
        if (walk(c)) return true;
      }
    }
    return false;
  };
  return walk(t);
}
