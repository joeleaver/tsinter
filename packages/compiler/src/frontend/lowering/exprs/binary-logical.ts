/* The logical operators `&&` / `||` in VALUE position (exprs/binary.ts's
 * lowerBinary dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  DYN,
  IrExpr,
  JSVAL,
  REF_TRUTHY_KINDS,
  SrcLoc,
  isUnitType,
  typeEquals,
  type IrType,
} from "../../../ir/nodes.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { provablyPresentOperand } from "./comparisons.js";
import { boolArmOnlyFalse } from "./conditional.js";
import { dynamicArms } from "./object-literal-generic.js";
import { bindOnce } from "./operands.js";
import { answeredAt, slotOfAnswer } from "./phantom-read.js";
import { andOfUnion } from "./logical-union.js";
import { defaultInSlotMap, fillsMapSlot, slotMapType } from "./slot-map.js";
import { mayHoldSlotUndef, isUndefExpr } from "./undef-values.js";
import { isUnitSeq, unitEffects } from "../unit-values.js";

// `&&` / `||` in VALUE position: JS value semantics, the result an
// operand value.
export function lowerLogicalAndOr(
  L: Lowerer,
  expr: ts.BinaryExpression,
  op: ts.SyntaxKind,
  loc: SrcLoc,
): IrExpr {
  // JS value semantics: `a && b` is `toBool(a) ? b : a` — the result is
  // an operand value, so both operands must share one IR kind (which is
  // also what tsc's type says, modulo literal-union collapsing that
  // mapType already handles). Mixed kinds (`n && s`) stay rejected.
  return logicalAndOr(L, expr, op, loc, dynamicArms(L, expr), L.lowerExpr(expr.left));
}

function logicalAndOr(L: Lowerer, expr: ts.BinaryExpression, op: ts.SyntaxKind, loc: SrcLoc, dynamic: boolean, left: IrExpr): IrExpr {
  // An OBJECT left operand (an array, record, class instance, map, ...
  // — REF_TRUTHY_KINDS). An object is always truthy, but a plain-typed
  // READ can still hold undefined at run time (S119: `m["x"]`, `arr[5]`,
  // a `!` field, `mp.get(k)!`):
  //   - a value that cannot be missing (a `new`, a literal, a process
  //     member — picocolors' `p.argv || []`) folds JS-exactly: `obj ||
  //     X` IS obj (X never runs, so it is not even lowered: `p.env ||
  //     {}`), `obj && X` evaluates obj, then IS X;
  //   - a read that may be missing, under `||` with a default of the
  //     same type, tests it at run time (undefined takes the default);
  //   - anything else takes the paths below (a union result, or the
  //     named refusal).
  // (Lanes without typed-slot undefined — c, llvm — have no run-time
  // test for a missing read: only the provably present operands fold
  // there, and the rest take the paths below.)
  if (REF_TRUTHY_KINDS.has(left.type.kind)) {
    if (!mayHoldSlotUndef(left) || provablyPresentOperand(L, expr.left)) {
      if (op === ts.SyntaxKind.BarBarToken) return left;
      const r = L.lowerExpr(expr.right);
      return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: left, loc }], result: r, type: r.type, loc };
    }
    const target = L.mapTypeOf(L.typeOf(expr));
    if (op === ts.SyntaxKind.BarBarToken && target !== null && typeEquals(target, left.type)) {
      const dflt = L.lowerExprExpecting(expr.right, left.type);
      return bindOnce(L, left, loc, (read) => ({
        kind: "ternary",
        cond: isUndefExpr(read, false, loc),
        then: dflt,
        else_: read,
        type: left.type,
        loc,
      }));
    }
    // `read && X`: a missing read IS the result (undefined, held in the
    // right side's plain slot — S119), else X; X runs only when the
    // read is present.
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      const r = L.lowerExpr(expr.right);
      if (r.type.kind !== "void" && !isUnitType(r.type) && r.type.kind !== "dyn" && r.type.kind !== "jsval") {
        return bindOnce(L, left, loc, (read) => ({
          kind: "ternary",
          cond: isUndefExpr(read, false, loc),
          then: { kind: "slotUndef", type: r.type, loc },
          else_: r,
          type: r.type,
          loc,
        }));
      }
    }
  }
  let right = L.lowerExpr(expr.right);
  // A LITERAL-unit left operand (a compile-time undefined/null — the
  // capability-probe members: `process.features.inspector ||
  // !flag.startsWith('--inspect')` reads undefined in a compiled
  // binary): statically falsy, so the operator folds JS-exactly —
  // `unit || X` IS X, `unit && X` IS the unit (X's side effects never
  // run in JS either; the lowered right is simply dropped). Literal
  // units only — computed unit-typed values keep the fences below.
  if (left.kind === "unitLit") {
    return op === ts.SyntaxKind.BarBarToken ? right : left;
  }
  // (GH #248: the same unit behind its receiver guard — a JavaScript
  // source's read of a key its record lacks, `o.w || 2` over a `{}`
  // instance: the guard's statements run, then the fold.)
  // GH #163: likewise any unit with effects (`(f(), (g(), undefined)) ||
  // x`); `&&` keeps the unit, its effects and all.
  if (isUnitSeq(left)) {
    if (op !== ts.SyntaxKind.BarBarToken) return left;
    return { kind: "seqExpr", stmts: unitEffects(left, loc), result: right, type: right.type, loc };
  }
  if (!dynamic && (left.type.kind === "dyn" || right.type.kind === "dyn")) {
    // A checked-dynamic operand (`fn.name || '<anonymous>'` —
    // test/common's _mustCallInner): both sides live in the checked-dynamic tree and
    // the deciding test is ToBoolean over the dyn kind
    // (scr_dyn_truthy) — JS value semantics exactly, result dyn. The
    // non-dyn side converts through the usual boundary; a value with
    // no dyn representation keeps the fence.
    const l = L.coerceToExpected(left, DYN);
    const r = L.coerceToExpected(right, DYN);
    if (l.type.kind !== "dyn" || r.type.kind !== "dyn") {
      L.unsupported("SC1100", expr, "logical operators on 'unknown' values");
    }
    return {
      kind: "logical",
      op: op === ts.SyntaxKind.AmpersandAmpersandToken ? "&&" : "||",
      left: l,
      right: r,
      type: DYN, loc,
    };
  }
  if (dynamic || left.type.kind === "jsval" || right.type.kind === "jsval") {
    return {
      kind: "logical",
      op: op === ts.SyntaxKind.AmpersandAmpersandToken ? "&&" : "||",
      left: L.jsvalIn(left, expr.left),
      right: L.jsvalIn(right, expr.right),
      type: JSVAL, loc,
    };
  }
  // An object built for the map the slot wants keeps its keys (#1323): the
  // default of `(c ? { ...v } : null) || {}`, the right of `s && (c ? { ...v } : {})`.
  let withMap: IrType | null = null;
  if (fillsMapSlot(L, expr)) {
    const own = L.mapTypeOf(L.typeOf(expr));
    if (op === ts.SyntaxKind.BarBarToken) {
      const inMap = defaultInSlotMap(L, expr, own, left, right, loc);
      if (inMap !== null) return inMap;
    } else {
      withMap = slotMapType(L, expr, own, [{ node: expr.right, value: right }]);
      if (withMap !== null) right = L.coerceInto(expr.right, right, withMap);
    }
  }
  if (left.type.kind === "union" || right.type.kind === "union") {
    // JS value semantics over a union: the deciding test is the ARM
    // value's ToBoolean (a per-union helper), and the result is the
    // deciding operand. Supported when the checker's type of the whole
    // expression maps to ONE union both operands coerce into (same
    // union passes through; a plain arm wraps — `u || undefined`).
    // Everything else (`u && flag`, whose value would need a wider
    // re-tagged union) stays fenced — in CONDITION position those
    // shapes lower through lowerCondition's bool descent instead.
    const target = withMap ?? L.mapTypeOf(L.typeOf(expr));
    // `u && X` whose result leaves out u's always-truthy arms
    // (logical-union.ts): the shared shape below would coerce them.
    if (
      op === ts.SyntaxKind.AmpersandAmpersandToken &&
      left.type.kind === "union" &&
      !(target?.kind === "union" && (typeEquals(left.type, target) || L.unionRetagMappable(left.type.unionId, target.unionId)))
    ) {
      const and = andOfUnion(L, expr, left, right, target, loc);
      if (and !== null) return and;
    }
    if (target?.kind === "union") {
      // `||` whose left does NOT fit the result union: the checker built
      // that result by DROPPING the left's falsy arms (`process.env.X ||
      // null` is `string | null`, `|| 3000` is `string | number` — the
      // `undefined` is gone from both), so coercing the left eagerly, as
      // the shared shape below does, retags an arm the test is about to
      // rule out and throws where Node yields the default. Single-eval
      // instead: test the left in its OWN union and retag only on the
      // truthy side, where the dropped arms are unreachable. `&&` keeps
      // the eager shape — there the falsy left IS the result, so the
      // checker keeps those arms in the target and they must coerce.
      if (op === ts.SyntaxKind.BarBarToken && left.type.kind === "union" && !typeEquals(left.type, target)) {
        const retag = L.unionRetagHelper(left.type.unionId, target.unionId, loc);
        if (retag) {
          L.requireTruthyUnion(left.type.unionId, expr);
          return {
            kind: "orDefault",
            left,
            right: L.coerceInto(expr.right, right, target),
            retag,
            type: target,
            loc,
          };
        }
      }
      L.requireTruthyUnion(target.unionId, expr);
      return {
        kind: "logical",
        op: op === ts.SyntaxKind.AmpersandAmpersandToken ? "&&" : "||",
        left: op === ts.SyntaxKind.AmpersandAmpersandToken ? answeredAt(L, L.coerceInto(expr.left, left, target), target) : L.coerceInto(expr.left, left, target),
        right: L.coerceInto(expr.right, right, target),
        type: target, loc,
      };
    }
    // `u || d` NARROWED by the default: the checker types the result
    // as u's single non-unit arm (`marker() || "default"`) — evaluate
    // u once, truthy extracts the arm, falsy takes d lazily (the
    // orDefault node, nullish's truthiness sibling). An UNMAPPABLE
    // checker result takes the same rule (`options.runner ||
    // defaultRunner` — tsc's union of two structurally-compatible
    // function types has no representation, while the left's one
    // non-unit arm is the only representable answer): the default
    // must coerce into the arm or fence on its own.
    if (
      op === ts.SyntaxKind.BarBarToken &&
      left.type.kind === "union"
    ) {
      const def = L.unions.get(left.type.unionId);
      // A boolean arm only `c && X` forms contribute (moment's
      // relativeTime chain, `(c && [x]) || (c2 && [y]) || d`) holds
      // only `false`: `c && X` yields c only when c is falsy, and X is
      // no boolean. It is falsy like a unit arm, so the default
      // replaces it and it never reaches the result. Proved from the
      // syntax alone: a value merely TYPED `false` (narrowing can be
      // wrong: a flag a call flipped) keeps the bool arm and refuses.
      const hasBool = def?.arms.some((a) => a.kind === "bool") === true;
      const falseArm = hasBool && boolArmOnlyFalse(L, expr.left);
      const rest = def ? def.arms.filter((a) => !isUnitType(a) && !(falseArm && a.kind === "bool")) : [];
      const funcArmDefault =
        rest[0]?.kind === "func" && (target === null || target.kind === "func");
      if (rest.length === 1 && ((target !== null && typeEquals(target, rest[0]!)) || funcArmDefault)) {
        L.requireTruthyUnion(left.type.unionId, expr);
        const dflt = L.lowerExprExpecting(expr.right, rest[0]!);
        return falseArm
          ? { kind: "orDefault", left, right: dflt, falseArm: true, type: rest[0]!, loc }
          : { kind: "orDefault", left, right: dflt, type: rest[0]!, loc };
      }
    }
    // One world: where the checker typed the whole expression `any` (a
    // compiled package's `(o.short && this._find(o.short)) || …` —
    // commander's _registerOption), both operands lift into the dynamic
    // world (a class instance as its view) and the operator runs there
    // with JS value semantics, its result dynamic.
    if (L.sharedDynamic && (target === null || target.kind === "jsval")) {
      const l = L.coerceToExpected(left, JSVAL);
      const r = L.coerceToExpected(right, JSVAL);
      if (l.type.kind === "jsval" && r.type.kind === "jsval") {
        return {
          kind: "logical",
          op: op === ts.SyntaxKind.AmpersandAmpersandToken ? "&&" : "||",
          left: l,
          right: r,
          type: JSVAL, loc,
        };
      }
    }
    const slot = slotOfAnswer(left);
    if (slot !== null) return logicalAndOr(L, expr, op, loc, dynamic, slot);
    L.unsupported(
      "SC1090",
      expr,
      `logical operators on union-typed values outside conditions (${NARROW_FIRST})`,
    );
  }
  const kind = left.type.kind;
  if (
    kind !== right.type.kind ||
    (kind !== "f64" && kind !== "string" && kind !== "bool")
  ) {
    // Mixed PLAIN operands (`value || null`, `flag || undefined`,
    // `s || 0`): JS value semantics still compile when the checker
    // types the RESULT as one union both operands coerce into — the
    // same lift the union-operand path above takes, arriving here
    // with two plain arm values instead.
    const target = withMap ?? L.mapTypeOf(L.typeOf(expr));
    if (target?.kind === "union") {
      L.requireTruthyUnion(target.unionId, expr);
      return {
        kind: "logical",
        op: op === ts.SyntaxKind.AmpersandAmpersandToken ? "&&" : "||",
        left: L.coerceInto(expr.left, left, target),
        right: L.coerceInto(expr.right, right, target),
        type: target, loc,
      };
    }
    L.unsupported("SC1042", expr);
  }
  return {
    kind: "logical",
    op: op === ts.SyntaxKind.AmpersandAmpersandToken ? "&&" : "||",
    left, right, type: left.type, loc,
  };
}
