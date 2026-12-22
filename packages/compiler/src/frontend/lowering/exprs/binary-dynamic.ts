/* Binary operators over the dynamic worlds: a checked-dynamic (dyn) operand,
 * or an island ('any', jsval) operand (exprs/binary.ts's lowerBinary
 * dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrJsOp,
  JSVAL,
  STRING,
  SrcLoc,
  jsOpResultKind,
} from "../../../ir/nodes.js";
import { viewableClass } from "../class-views.js";
import { isJsSourceFile } from "../../program.js";
import { lowerStaticBinary } from "./binary-static.js";

// Operators with a checked-dynamic (dyn) operand, both operands already
// lowered.
export function lowerDynBinary(
  L: Lowerer,
  expr: ts.BinaryExpression,
  op: ts.SyntaxKind,
  loc: SrcLoc,
  left: IrExpr,
  right: IrExpr,
): IrExpr {
  // The narrowing unit comparisons ARE answerable on unknown: `v ===
  // undefined` / `v !== null` test the dyn node's kind directly, and
  // tsc's control flow narrows the branches (reads then bridge through
  // maybeNarrow's validated extraction).
  if (
    op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
    op === ts.SyntaxKind.ExclamationEqualsEqualsToken
  ) {
    const negated = op === ts.SyntaxKind.ExclamationEqualsEqualsToken;
    const unit = left.kind === "unitLit" ? left : right.kind === "unitLit" ? right : null;
    const other = unit === left ? right : left;
    if (unit && other.type.kind === "dyn") {
      return {
        kind: "dynTest",
        test: unit.unit,
        ...(negated ? { negated: true as const } : {}),
        value: other,
        type: BOOL,
        loc,
      };
    }
    // dyn vs SCALAR strict equality (`value !== ""`, `u === 5` — the
    // normalizePricing filter): a guarded kind test + payload compare,
    // JS-exact (strict equality never coerces; a non-matching dyn kind
    // answers false). dyn vs dyn keeps the fence below.
    // A class instance beside a dynamic value (`picked === a`, where
    // `picked` came out of a dynamic `a || b`): the instance is its
    // live view (class-views.ts), one dynamic value per instance, so
    // the whole-dyn strict equality answers identity as Node does.
    if (L.sharedDynamic) {
      const typedSide = left.type.kind === "dyn" ? right : left;
      // A RegExp beside a dynamic value (`BLOCK_RE === CJKT_WIDE_RE`
      // over a regex read back out of an `any[]`): shared by reference
      // into dynamic code (its one island box), so the whole-dyn strict
      // equality answers identity as Node does.
      if (typedSide.type.kind === "regex" && L.regexSharesIntoDynamic()) {
        const asDyn: IrExpr = { kind: "dynFromJsval", value: L.jsvalLiftExpr(typedSide, typedSide.loc), type: DYN, loc: typedSide.loc };
        return {
          kind: "dynScalarEq",
          left: typedSide === left ? asDyn : left,
          right: typedSide === right ? asDyn : right,
          ...(negated ? { negated: true as const } : {}),
          type: BOOL,
          loc,
        };
      }
      if (typedSide.type.kind !== "dyn" && viewableClass(L, typedSide.type) !== null) {
        const asDyn = L.coerceToExpected(typedSide, DYN);
        if (asDyn.type.kind === "dyn") {
          return {
            kind: "dynScalarEq",
            left: typedSide === left ? asDyn : left,
            right: typedSide === right ? asDyn : right,
            ...(negated ? { negated: true as const } : {}),
            type: BOOL,
            loc,
          };
        }
      }
    }
    const dynSide = left.type.kind === "dyn" ? left : right;
    const scalarSide = dynSide === left ? right : left;
    if (
      dynSide.type.kind === "dyn" &&
      (scalarSide.type.kind === "f64" || scalarSide.type.kind === "string" || scalarSide.type.kind === "bool" ||
        // dyn vs dyn (`context.actual !== context.exact` —
        // test/common's exit accounting): the runtime's whole-dyn
        // strict equality — scalars by value, units by kind,
        // reference kinds by node identity (scr_dyn_strict_eq).
        scalarSide.type.kind === "dyn")
    ) {
      return {
        kind: "dynScalarEq",
        left,
        right,
        ...(negated ? { negated: true as const } : {}),
        type: BOOL,
        loc,
      };
    }
  }
  // GH #961: an element of a borrowed slice's list: Node's own operator.
  if (!L.bigWiden && L.borrowed.operators.has(expr)) {
    const own = lowerBorrowedOperator(L, expr, op, loc, left, right);
    if (own !== null) return own;
  }
  // JS `any`-origin operands (the checked-dynamic declaration story):
  // arithmetic and ordering CHECK the dyn side to the static side's
  // scalar kind (dynCheck — a catchable TypeError on mismatch) and
  // compute natively. Node would ToNumber-coerce instead — the honest
  // divergence is loud (a throw), never a silent wrong answer
  // (SEMANTICS.md). tsc rejects these forms on real `unknown`, so only
  // any-typed JS reaches this; when BOTH sides are dyn a number
  // context is the only honest guess for arithmetic — both check.
  // GH #187 (big-widen.ts): where the program can hold a bigint, the
  // arithmetic the checker typed `any` is the island's own (a bigint
  // operand computes a bigint, as in Node), and so is a JavaScript
  // source's ordering over a dynamic operand (bigints compare).
  if (L.sharedDynamic && L.bigWiden && isJsSourceFile(expr.getSourceFile())) {
    const ORDER: Partial<Record<ts.SyntaxKind, IrJsOp>> = {
      [ts.SyntaxKind.LessThanToken]: "lt",
      [ts.SyntaxKind.LessThanEqualsToken]: "le",
      [ts.SyntaxKind.GreaterThanToken]: "gt",
      [ts.SyntaxKind.GreaterThanEqualsToken]: "ge",
    };
    const cop = ORDER[op];
    const other = left.type.kind === "dyn" ? right : left;
    if (cop !== undefined && (other.type.kind === "f64" || other.type.kind === "dyn" || other.type.kind === "bigint")) {
      return { kind: "jsOp", op: cop, args: [L.jsvalIn(left, expr.left), L.jsvalIn(right, expr.right)], type: BOOL, loc };
    }
  }
  if (L.sharedDynamic && L.bigWiden && (L.typeOf(expr).flags & ts.TypeFlags.Any) !== 0) {
    const WIDE: Partial<Record<ts.SyntaxKind, IrJsOp>> = {
      [ts.SyntaxKind.PlusToken]: "add",
      [ts.SyntaxKind.MinusToken]: "sub",
      [ts.SyntaxKind.AsteriskToken]: "mul",
      [ts.SyntaxKind.SlashToken]: "div",
      [ts.SyntaxKind.PercentToken]: "mod",
      [ts.SyntaxKind.AsteriskAsteriskToken]: "pow",
    };
    const jop = WIDE[op];
    if (jop !== undefined) {
      return { kind: "jsOp", op: jop, args: [L.jsvalIn(left, expr.left), L.jsvalIn(right, expr.right)], type: JSVAL, loc };
    }
  }
  if (isJsSourceFile(expr.getSourceFile())) {
    const checkNum = (e: IrExpr): IrExpr =>
      e.type.kind === "dyn" ? { kind: "dynCheck", value: e, type: F64, loc: e.loc } : e;
    const other = left.type.kind === "dyn" ? right : left;
    const NUM_BIN: Partial<Record<ts.SyntaxKind, "-" | "*" | "/" | "%" | "**">> = {
      [ts.SyntaxKind.MinusToken]: "-",
      [ts.SyntaxKind.AsteriskToken]: "*",
      [ts.SyntaxKind.SlashToken]: "/",
      [ts.SyntaxKind.PercentToken]: "%",
      [ts.SyntaxKind.AsteriskAsteriskToken]: "**",
    };
    const NUM_CMP: Partial<Record<ts.SyntaxKind, "<" | "<=" | ">" | ">=">> = {
      [ts.SyntaxKind.LessThanToken]: "<",
      [ts.SyntaxKind.LessThanEqualsToken]: "<=",
      [ts.SyntaxKind.GreaterThanToken]: ">",
      [ts.SyntaxKind.GreaterThanEqualsToken]: ">=",
    };
    const arith = NUM_BIN[op];
    const cmp = NUM_CMP[op];
    if ((arith || cmp) && (other.type.kind === "f64" || other.type.kind === "dyn")) {
      const l = checkNum(left);
      const r = checkNum(right);
      if (arith) return { kind: "bin", op: arith, left: l, right: r, type: F64, loc };
      return { kind: "bin", op: cmp!, left: l, right: r, type: BOOL, loc };
    }
    // `+`: number when the OTHER side is a number, string concat when
    // it is a string — the two static homes; dyn+dyn stays a number.
    if (op === ts.SyntaxKind.PlusToken) {
      if (other.type.kind === "f64" || other.type.kind === "dyn") {
        return { kind: "bin", op: "+", left: checkNum(left), right: checkNum(right), type: F64, loc };
      }
      if (other.type.kind === "string") {
        // String-context `+`: JS's answer is String(unknown) — the
        // JS-exact dyn walker (numbers format, arrays join, objects
        // print [object Object], handles the same) — never a checked
        // cast: `'status ' + res.statusCode` concatenates like Node.
        // GH #134: with `+`'s DEFAULT hint (an own valueOf first).
        const strOf = (e: IrExpr): IrExpr =>
          e.type.kind === "dyn" ? { kind: "toString", operand: e, hint: "default", type: STRING, loc: e.loc } : e;
        return { kind: "strConcat", left: strOf(left), right: strOf(right), type: STRING, loc };
      }
    }
  }
  // `any`-origin operands (tsc rejects these operator forms on real
  // `unknown`, so in a checker-clean TS program only `any` reaches
  // here): JS's full coercion semantics (ToPrimitive, NaN, string +)
  // live in the engine — the dynamic-family fence, so the island
  // retry lifts the site. Genuine unknown keeps the SC1100 story.
  if (
    (left.type.kind === "dyn" && L.anyOrigin(expr.left)) ||
    (right.type.kind === "dyn" && L.anyOrigin(expr.right))
  ) {
    L.anyOpFence(`the '${ts.tokenToString(op) ?? ts.SyntaxKind[op]}' operator`, expr);
  }
  // A string-context `+` over a dynamic operand tsc typed by its static
  // result (`lvl + " " + args.map(str).join(" ")` with `args: unknown[]` —
  // the dynamic value on the one-world lanes, so the join answers dyn):
  // with a string on the other side JS's answer is that string beside
  // String(ToPrimitive(v, default)) whatever v holds — the JS-exact dyn
  // walker the JavaScript-source branch above uses (GH #725).
  if (op === ts.SyntaxKind.PlusToken) {
    const other = left.type.kind === "dyn" ? right : left;
    if (other.type.kind === "string") {
      const strOf = (e: IrExpr): IrExpr =>
        e.type.kind === "dyn" ? { kind: "toString", operand: e, hint: "default", type: STRING, loc: e.loc } : e;
      return { kind: "strConcat", left: strOf(left), right: strOf(right), type: STRING, loc };
    }
  }
  // tsc allows ===/!== on unknown (arithmetic/comparisons it rejects
  // itself); a dynamic equality would need a dyn walk — validate first.
  L.unsupported("SC1100", expr, "operators on 'unknown' values");
}

const BITWISE: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.AmpersandToken,
  ts.SyntaxKind.BarToken,
  ts.SyntaxKind.CaretToken,
  ts.SyntaxKind.LessThanLessThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
]);

/** `left op right` as Node computes it, over any two values: ordering,
 * `+` and the numeric operators where an operand comes out of a borrowed
 * slice's list (GH #961). The number check below stops at a string there,
 * in programs that could catch the TypeError the slice used to throw.
 * Null for the other operators. (A program that can hold a bigint has its
 * own exact operators, big-widen.ts.) */
function lowerBorrowedOperator(L: Lowerer, expr: ts.BinaryExpression, op: ts.SyntaxKind, loc: SrcLoc, left: IrExpr, right: IrExpr): IrExpr | null {
  const OPS: Partial<Record<ts.SyntaxKind, IrJsOp>> = {
    [ts.SyntaxKind.LessThanToken]: "lt",
    [ts.SyntaxKind.LessThanEqualsToken]: "le",
    [ts.SyntaxKind.GreaterThanToken]: "gt",
    [ts.SyntaxKind.GreaterThanEqualsToken]: "ge",
    [ts.SyntaxKind.PlusToken]: "add",
    [ts.SyntaxKind.MinusToken]: "sub",
    [ts.SyntaxKind.AsteriskToken]: "mul",
    [ts.SyntaxKind.SlashToken]: "div",
    [ts.SyntaxKind.PercentToken]: "mod",
    [ts.SyntaxKind.AsteriskAsteriskToken]: "pow",
  };
  const jop = OPS[op];
  // (`+` with a string on one side is typed a string and joined below.)
  if (jop === "add" && (L.typeOf(expr).flags & ts.TypeFlags.Any) === 0) return null;
  if (jop !== undefined) {
    const type = jsOpResultKind(jop) === "bool" ? BOOL : JSVAL;
    const value: IrExpr = { kind: "jsOp", op: jop, args: [L.jsvalIn(left, expr.left), L.jsvalIn(right, expr.right)], type, loc };
    // (`+` answers a number or a string; the others a number.)
    return type === BOOL || jop === "add" ? value : { kind: "dynCheck", value: { kind: "dynFromJsval", value, type: DYN, loc }, type: F64, loc };
  }
  if (!BITWISE.has(op)) return null;
  const num = (e: IrExpr): IrExpr | null =>
    e.type.kind === "f64" ? e
      : e.type.kind === "dyn" ? { kind: "libCall", fn: "dyn.toNumber", args: [e], type: F64, loc: e.loc }
      : e.type.kind === "string" ? { kind: "libCall", fn: "num.fromString", args: [e], type: F64, loc: e.loc } : null;
  const l = num(left);
  const r = num(right);
  return l === null || r === null ? null : lowerStaticBinary(L, expr, op, loc, l, r);
}

// Operators over 'any' execute in the island with JS-exact semantics
// (ToPrimitive, NaN, string +): both operands marshal in, the engine
// computes. Comparisons come back as static bools; arithmetic stays
// an island value ('1 as any + "x"' is a string over there).
export function lowerJsvalBinary(
  L: Lowerer,
  expr: ts.BinaryExpression,
  op: ts.SyntaxKind,
  loc: SrcLoc,
  left: IrExpr,
  right: IrExpr,
): IrExpr {
  const JS_BIN: Partial<Record<ts.SyntaxKind, IrJsOp>> = {
    [ts.SyntaxKind.PlusToken]: "add",
    [ts.SyntaxKind.MinusToken]: "sub",
    [ts.SyntaxKind.AsteriskToken]: "mul",
    [ts.SyntaxKind.SlashToken]: "div",
    [ts.SyntaxKind.PercentToken]: "mod",
    [ts.SyntaxKind.AsteriskAsteriskToken]: "pow",
    [ts.SyntaxKind.LessThanToken]: "lt",
    [ts.SyntaxKind.LessThanEqualsToken]: "le",
    [ts.SyntaxKind.GreaterThanToken]: "gt",
    [ts.SyntaxKind.GreaterThanEqualsToken]: "ge",
    [ts.SyntaxKind.EqualsEqualsEqualsToken]: "eq",
    [ts.SyntaxKind.ExclamationEqualsEqualsToken]: "neq",
  };
  const jop = JS_BIN[op];
  if (jop === undefined) {
    L.unsupported("SC1090", expr, `operator '${ts.tokenToString(op) ?? ts.SyntaxKind[op]}' on 'any' values`);
  }
  // Unit H (D2): identity between an island value and a TYPED composite
  // can never hold here — the typed side crosses as a fresh copy — where
  // Node compares one object with itself. Loud, not a silent `false`.
  // A typed composite operand crosses as its VIEW, and views of one
  // static value are one island value: identity is exact (S115).
  const type = jsOpResultKind(jop) === "bool" ? BOOL : JSVAL;
  return {
    kind: "jsOp", op: jop,
    args: [L.jsvalIn(left, expr.left), L.jsvalIn(right, expr.right)],
    type, loc,
  };
}
