/* assert.ifError: the per-type runtime entry, the %Error hierarchy
 * test it uses, and the interned helper for union arguments. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  IrExpr,
  IrStmt,
  IrType,
  RUNTIME_ERROR_CLASSES,
  STRING,
  SrcLoc,
  VOID,
  isUnitType,
  typeKey,
} from "../../../ir/nodes.js";
import { requireStatementPosition } from "./common.js";

/* ── assert.ifError ────────────────────────────────────────────────────── */

/** The typed runtime entry for one non-union ifError argument type:
 * "unit" for null/undefined (can never throw — the evaluated expression
 * alone suffices), a libCall name for scalars and %Error-hierarchy
 * objects, null for everything else (the caller fences). */
function ifErrorLibFn(
  L: Lowerer,
  t: IrType,
): "assert.ifErrorErr" | "assert.ifErrorF64" | "assert.ifErrorStr" | "assert.ifErrorBool" | "unit" | null {
  switch (t.kind) {
    case "undefinedT":
    case "nullT":
      return "unit";
    case "f64":
      return "assert.ifErrorF64";
    case "string":
      return "assert.ifErrorStr";
    case "bool":
      return "assert.ifErrorBool";
    case "object":
      return inErrorHierarchy(L, t.className) ? "assert.ifErrorErr" : null;
    default:
      return null;
  }
}

/** Is `className` the runtime %Error root or a class inside its
 * hierarchy (builtin kinds and user subclasses alike)? */
function inErrorHierarchy(L: Lowerer, className: string): boolean {
  if (className === "%Error" || RUNTIME_ERROR_CLASSES.has(className)) return true;
  for (let c = L.classes.get(className)?.base ?? null; c; c = c.base) {
    if (c.def.name === "%Error") return true;
  }
  return false;
}

/** assert.ifError(value): Node throws for ANY value except null and
 * undefined — falsy scalars included — with "ifError got unwanted
 * exception: " + the error's message (its name when the message is
 * empty) or the value's inspection. Unit-typed arguments lower to the
 * evaluated expression alone; scalars and %Error-hierarchy objects
 * throw through the typed runtime entries; unions dispatch per arm in
 * an interned helper. Anything else fences. */
export function lowerAssertIfError(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  requireStatementPosition(L, expr, "assert.ifError");
  if (expr.arguments.length !== 1) {
    L.noLowering(
      `assert.ifError with ${expr.arguments.length} arguments`,
      expr,
      "the supported form is ifError(value)",
    );
  }
  const argNode = expr.arguments[0]!;
  const argT = L.mapTypeOf(L.typeOf(argNode));
  if (argT && isUnitType(argT)) {
    // null/undefined can never throw, and a unit-typed expression has no
    // standalone runtime value to evaluate — a passing assert.ok is the
    // void-typed no-op.
    return {
      kind: "libCall",
      fn: "assert.ok",
      args: [
        { kind: "boolLit", value: true, type: BOOL, loc },
        { kind: "strLit", value: "", type: STRING, loc },
      ],
      type: VOID,
      loc,
    };
  }
  const v0 = L.lowerExpr(argNode);
  // One world (U1a): an island value takes the dyn arm (assert.ifErrorDyn).
  const v = L.sharedDynamic && v0.type.kind === "jsval" ? { kind: "dynFromJsval" as const, value: v0, type: DYN, loc: v0.loc } : v0;
  const fence = (t: IrType): never =>
    L.noLowering(
      `assert.ifError over '${L.fmt(t)}' values`,
      argNode,
      "numbers, strings, booleans, Errors, null/undefined, and unions of those are the lowered forms",
    );
  const direct = ifErrorLibFn(L, v.type);
  if (direct === "unit") {
    // A unit-typed value that mapped through some other checker spelling:
    // the same no-op (unreachable in practice — the mapTypeOf branch
    // above catches unit checker types).
    return {
      kind: "libCall",
      fn: "assert.ok",
      args: [
        { kind: "boolLit", value: true, type: BOOL, loc },
        { kind: "strLit", value: "", type: STRING, loc },
      ],
      type: VOID,
      loc,
    };
  }
  if (direct !== null) return { kind: "libCall", fn: direct, args: [v], type: VOID, loc };
  // A checked-dynamic argument (test/common's mustSucceed wrapper — the
  // callback's err parameter is untyped): the runtime dispatches over the
  // dyn kind — units pass quietly, %error-marked objects throw with the
  // error's message, everything else with the inspection.
  if (v.type.kind === "dyn") {
    return { kind: "libCall", fn: "assert.ifErrorDyn", args: [v], type: VOID, loc };
  }
  if (v.type.kind !== "union") fence(v.type);
  const unionT = v.type as IrType & { kind: "union" };
  const def = L.unions.get(unionT.unionId);
  if (!def) fence(v.type);
  for (const arm of def!.arms) {
    if (ifErrorLibFn(L, arm) === null) fence(arm);
  }
  const helper = ifErrorHelper(L, unionT, loc);
  return { kind: "call", callee: helper, args: [v], type: VOID, loc };
}

/** The interned per-union ifError helper `%assert.iferr.<n>(v): void` —
 * one tag test per arm: unit arms return quietly, every other arm
 * narrows and throws through its typed runtime entry. */
function ifErrorHelper(L: Lowerer, t: IrType & { kind: "union" }, loc: SrcLoc): string {
  const key = `assert.iferr:${typeKey(t)}`;
  const existing = L.assertHelpers.get(key);
  if (existing) return existing;
  const name = `%assert.iferr.${L.assertHelpers.size}`;
  L.assertHelpers.set(key, name);
  const def = L.unions.get(t.unionId);
  if (!def) throw new Error(`assert.ifError over unknown union ${t.unionId}`);
  const v = (): IrExpr => ({ kind: "varRef", localId: "v.0", type: t, loc });
  const doReturn: IrStmt = { kind: "return", value: null, loc };
  const body: IrStmt[] = [];
  def.arms.forEach((arm, tag) => {
    const fn = ifErrorLibFn(L, arm);
    if (fn === null) throw new Error("assert.ifError helper over an unfenced arm");
    const then: IrStmt[] =
      fn === "unit"
        ? [doReturn]
        : [
            {
              kind: "exprStmt",
              expr: {
                kind: "libCall",
                fn,
                args: [{ kind: "unionNarrow", unionId: t.unionId, tag, value: v(), type: arm, loc }],
                type: VOID,
                loc,
              },
              loc,
            },
            doReturn,
          ];
    body.push({
      kind: "if",
      cond: { kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: v(), type: BOOL, loc },
      then,
      else_: null,
      loc,
    });
  });
  body.push(doReturn); // unreachable: some arm always matches
  L.liftedFns.push({
    name,
    params: [{ localId: "v.0", name: "v", type: t }],
    returnType: VOID,
    locals: [{ id: "v.0", name: "v", type: t, mutable: false }],
    body,
    loc,
  });
  return name;
}
