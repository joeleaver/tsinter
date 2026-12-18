/* A view accessor's slots (SEMANTICS.md S115 (b)): an island value
 * stored into a typed slot after the declared-type check, and a typed
 * element or field read out as its island value. */
import { refuseOptionalFunctionView } from "../rest-keys.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  STRING,
  canExitIslandToType,
  isUnitType,
  typeKey,
  type IrExpr,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import { isTypedComposite, fmtS, str, fenceStmt } from "./shared.js";

/** The island value `v` (a jsval local) stored into a typed slot of type
 * `t`: the declared-type check, then the static value — or a named
 * TypeError (SEMANTICS.md S115 (b)). `what` renders the container. */
export function convertIn(
  L: Lowerer,
  v: IrExpr,
  t: IrType,
  what: string,
  loc: SrcLoc,
  current: () => IrExpr,
): { stmts: IrStmt[]; value: IrExpr } {
  const tyOf: IrExpr = { kind: "jsOp", op: "typeof", args: [v], type: STRING, loc };
  const refuse = (tag: string, expected: string): IrStmt =>
    fenceStmt(`Cannot store a value that is not a ${tag} into ${what} shared from typed code (it holds ${expected} only — SEMANTICS.md S115)`, loc);
  const prim = (tag: string, expected: string, exitT: IrType): { stmts: IrStmt[]; value: IrExpr } => ({
    stmts: [{
      kind: "if",
      cond: { kind: "strEq", negated: true, left: tyOf, right: str(tag, loc), type: BOOL, loc },
      // Unit U (SEMANTICS.md S119): the slot holds undefined, so writing it
      // is no mismatch on the WasmGC lanes.
      then: [{ kind: "if", cond: { kind: "strEq", negated: true, left: tyOf, right: str("undefined", loc), type: BOOL, loc }, then: [refuse(tag, expected)], else_: null, loc }],
      else_: null,
      loc,
    }],
    value: { kind: "jsExit", value: v, type: exitT, loc },
  });
  if (t.kind === "f64") return prim("number", "numbers", F64);
  if (t.kind === "string") return prim("string", "strings", STRING);
  if (t.kind === "bool") return prim("boolean", "booleans", BOOL);
  if (t.kind === "dyn") return { stmts: [], value: { kind: "dynFromJsval", value: v, type: DYN, loc } };
  if (t.kind === "array" || t.kind === "record") {
    return {
      stmts: [],
      value: { kind: "jsUnview", value: v, typeKey: typeKey(t), what: `${what} (a '${fmtS(L, t)}' slot takes only a value shared from a typed '${fmtS(L, t)}')`, type: t, loc },
    };
  }
  if (
    isUnitType(t) ||
    (t.kind === "union" && !isTypedComposite(L, t) && L.boundaryExitSafe(t) &&
      canExitIslandToType(t, (id) => L.shapes.get(id), (id) => L.unions.get(id)))
  ) {
    return { stmts: [], value: { kind: "jsExit", value: v, type: t, loc } };
  }
  // No conversion: the write refuses by name; `current` (the slot's own
  // value, never reached) keeps the store well-typed.
  return {
    stmts: [fenceStmt(`Cannot store into ${what} shared from typed code: a '${fmtS(L, t)}' slot cannot be written from dynamic code yet (SEMANTICS.md S115)`, loc)],
    value: current(),
  };
}

/** The island value of a typed `e`: a view for composites, the ordinary
 * lift for everything else. */
export function liftOut(L: Lowerer, e: IrExpr, loc: SrcLoc): IrExpr {
  return L.jsvalLiftExpr(e, loc);
}

/** A record field's island value: liftOut, with a function member boxed
 * under its KEY (GH #140 — ES SetFunctionName's answer for a method or an
 * anonymous function defined there; SEMANTICS.md S020's GH #140
 * amendment: one stored from elsewhere answers the key too). */
export function liftField(L: Lowerer, e: IrExpr, key: string, loc: SrcLoc): IrExpr {
  refuseOptionalFunctionView(L, e.type, loc);
  const out = liftOut(L, e, loc);
  if (L.sharedDynamic && e.type.kind === "func" && out.kind === "jsMarshal" && out.fnName === undefined) return { ...out, fnName: key };
  return out;
}
