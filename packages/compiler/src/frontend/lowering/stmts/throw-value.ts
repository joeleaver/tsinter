/* What a `throw` stores (GH #683): the thrown value itself, whatever reads
 * it later.
 *
 * The exception cell — and the rejection payload an async function's throw
 * becomes — keeps a number, a string, a boolean and an Error by their own
 * kinds, and everything else as one reference. A typed record, array,
 * closure or class instance stored there bare has no run-time shape a
 * dynamic read could walk, so it is thrown as the value it is in an `any`
 * binding: the live view of typed storage (SEMANTICS.md S115), a shared
 * RegExp or typed array, a boxed function. Identity, writes and keys are
 * then the thrown object's own at every catch, however the binding is
 * read.
 *
 * A value with no dynamic form (a Map, a Date) keeps the bare reference:
 * throwing and catching it runs, and a dynamic read of the binding stops
 * by name (SEMANTICS.md S022). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { BOOL, DYN, type IrExpr, type IrStmt, type IrType, JSVAL, type SrcLoc, isUnitType } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";

/** `value` as the exception cell takes it (see the header). */
export function thrownValue(L: Lowerer, value: IrExpr): IrExpr {
  const t = value.type;
  if (!L.sharedDynamic || L.engine) return value;
  if (t.kind === "f64" || t.kind === "bool" || t.kind === "string" || t.kind === "dyn" || t.kind === "jsval") return value;
  // an Error of any class keeps its own class in the cell
  if (t.kind === "object" && L.errorHierarchyClassOf(t.className)) return value;
  const dynamic = L.coerceToExpected(value, JSVAL);
  return dynamic.type.kind === "jsval" ? dynamic : value;
}

/** `value` as one expression the exception cell takes, for a throw that is
 * no statement (a generator's `.throw(v)`): what lowerThrow's blocks do for
 * an empty slot and for a union's arms. Null when an arm has no dynamic
 * form. */
export function thrownArgument(L: Lowerer, value: IrExpr): IrExpr | null {
  if (!L.sharedDynamic || L.engine) return value;
  if (value.type.kind === "union") {
    const helper = thrownUnionHelper(L, value.type.unionId, value.loc);
    return helper === null ? null : { kind: "call", callee: helper, args: [value], type: DYN, loc: value.loc };
  }
  const t = value.type;
  if ((t.kind === "f64" || t.kind === "bool" || t.kind === "string") && mayHoldSlotUndef(value)) return L.coerceToExpected(value, DYN);
  return thrownValue(L, value);
}

/** Interned `%thrown.union.<n>(u)`: the arm a union holds, as the dynamic
 * value throwing that arm fills the cell from. Null when an arm has none. */
function thrownUnionHelper(L: Lowerer, unionId: string, loc: SrcLoc): string | null {
  const key = `thrown:${unionId}`;
  const existing = L.jsinHelpers.get(key);
  if (existing !== undefined) return existing;
  const from: IrType = { kind: "union", unionId };
  const u: IrExpr = { kind: "varRef", localId: "u.0", type: from, loc };
  const body: IrStmt[] = [];
  for (const [tag, arm] of L.unions.get(unionId)!.arms.entries()) {
    const held: IrExpr = isUnitType(arm)
      ? { kind: "unitLit", unit: arm.kind === "nullT" ? "null" : "undefined", type: arm, loc }
      : thrownValue(L, { kind: "unionNarrow", unionId, tag, value: u, type: arm, loc });
    const value = L.coerceToExpected(held, DYN);
    if (value.type.kind !== "dyn") return null;
    const cond: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value: u, type: BOOL, loc };
    body.push({ kind: "if", cond, then: [{ kind: "return", value, loc }], else_: null, loc });
  }
  body.push({ kind: "return", value: dynUndefinedExpr(loc), loc });
  const name = `%thrown.union.${L.jsinHelpers.size}`;
  L.jsinHelpers.set(key, name);
  L.liftedFns.push({ name, params: [{ localId: "u.0", name: "u", type: from }], returnType: DYN, locals: [{ id: "u.0", name: "u", type: from, mutable: true }], body, loc });
  return name;
}

/** The dynamic `undefined` / `null` a unit-typed value throws. */
function unitThrow(t: IrType, loc: SrcLoc): IrStmt {
  const unit: IrExpr = { kind: "unitLit", unit: t.kind === "nullT" ? "null" : "undefined", type: t, loc };
  return { kind: "throw", value: { kind: "dynFrom", value: unit, type: DYN, loc }, loc };
}

/** `throw e`. */
export function lowerThrow(L: Lowerer, stmt: ts.ThrowStatement): IrStmt {
  const loc = locOf(stmt);
  // `throw e` of a catch binding is a RETHROW: the saved exception is
  // re-raised exactly (kind and payload preserved), whatever the
  // checker narrowed e to at this point (same value either way, and
  // the snapshot keeps un-narrowed rethrows working).
  const caughtLocal = L.caughtLocalOf(stmt.expression);
  if (caughtLocal) return { kind: "rethrow", localId: caughtLocal.id, loc };
  // Any supported value type can be thrown; ownership moves into the
  // runtime's exception cell. `throw f()` of a void call has no value —
  // rejected via the type fence.
  const value = L.lowerExpr(stmt.expression);
  if (value.type.kind === "void") L.badType(stmt.expression, L.typeOf(stmt.expression));
  // GH #155: `throw undefined` / `throw null` (and `throw void 0`, a
  // value typed `undefined` / `null`, a call returning one) throws the
  // dynamic undefined / null — the same cell #127's unit arm fills, so
  // a catch binding reads back `e === undefined` / `e === null` and an
  // uncaught one reports "Uncaught undefined" (SEMANTICS.md S007).
  // A unit kind has no standalone runtime value, so a non-literal
  // operand runs for its effects first.
  if (isUnitType(value.type)) {
    const thrown = unitThrow(value.type, loc);
    if (value.kind === "unitLit") return thrown;
    return { kind: "block", body: [{ kind: "exprStmt", expr: value, loc }, thrown], loc };
  }
  const throwOf = (v: IrExpr): IrStmt => ({ kind: "throw", value: thrownValue(L, v), loc });
  // GH #104 (SEMANTICS.md S119): a plain slot holding undefined throws
  // undefined itself — the dynamic undefined, which a catch binding
  // reads back as Node's.
  if (value.type.kind !== "dyn" && value.type.kind !== "union" && mayHoldSlotUndef(value)) {
    const t = L.declareHiddenLocal("%thrown", value.type);
    const read: IrExpr = { kind: "varRef", localId: t.id, type: value.type, loc };
    return {
      kind: "block",
      body: [
        { kind: "varDecl", localId: t.id, init: value, loc },
        { kind: "if", cond: { kind: "isUndef", operand: read, type: BOOL, loc }, then: [{ kind: "throw", value: dynUndefinedExpr(loc), loc }], else_: [throwOf(read)], loc },
      ],
      loc,
    };
  }
  // GH #127: a union-typed value throws AS ITS ARM. The exception cell
  // records the thrown value's kind from its static type, so a union
  // thrown whole would hide which arm it holds. A switch on the tag throws
  // each arm with the arm's own static type: a number, string or boolean
  // arm fills the cell's scalar kinds, an Error arm its class kind, a unit
  // arm the dynamic undefined / null — exactly what throwing that value
  // directly does.
  if (value.type.kind === "union") {
    const ut = value.type;
    const def = L.unions.get(ut.unionId);
    if (def !== undefined) {
      const t = L.declareHiddenLocal("%thrown", ut);
      const read = (): IrExpr => ({ kind: "varRef", localId: t.id, type: ut, loc });
      const throwArm = (tag: number): IrStmt => {
        const arm = def.arms[tag]!;
        if (isUnitType(arm)) return unitThrow(arm, loc);
        return throwOf({ kind: "unionNarrow", unionId: ut.unionId, tag, value: read(), type: arm, loc });
      };
      let chain: IrStmt = throwArm(def.arms.length - 1);
      for (let tag = def.arms.length - 2; tag >= 0; tag--) {
        chain = {
          kind: "if",
          cond: { kind: "unionIsTag", unionId: ut.unionId, tag, negated: false, value: read(), type: BOOL, loc },
          then: [throwArm(tag)],
          else_: [chain],
          loc,
        };
      }
      // Unit U (SEMANTICS.md S119): the union may hold its slot's
      // undefined (an array hole, a fall-off return), which is none of
      // its arms — it throws the dynamic undefined, as Node throws
      // undefined.
      chain = {
        kind: "if",
        cond: { kind: "isUndef", operand: read(), type: BOOL, loc },
        then: [{ kind: "throw", value: dynUndefinedExpr(loc), loc }],
        else_: [chain],
        loc,
      };
      return { kind: "block", body: [{ kind: "varDecl", localId: t.id, init: value, loc }, chain], loc };
    }
  }
  return throwOf(value);
}
