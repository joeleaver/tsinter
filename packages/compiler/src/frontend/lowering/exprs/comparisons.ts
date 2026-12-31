/* Unit comparisons and loose null comparisons, with their constant folds. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, IrExpr, REF_TRUTHY_KINDS, SrcLoc, isUnitType } from "../../../ir/nodes.js";
import { unitEffects } from "../unit-values.js";
import { droppableStatic, bindOnce, holdGetterRead, mayRunGetter, pureReemittable } from "./operands.js";
import { asDynOperand } from "./unary.js";
import { mayHoldSlotUndef, isUndefExpr } from "./undef-values.js";
import { afterStmts, inPlaceOf } from "./carried-tests.js";
import { besideNull } from "./null-stores.js";

/** `v === undefined` / `v !== null` — the narrowing tests for unit-armed
   * unions. A union operand compared with a unit literal lowers to a
   * runtime TAG test (unionIsTag); afterwards tsc's control-flow narrowing
   * types the branches and reads bridge through maybeNarrow as usual. When
   * the checker already narrowed the non-literal side PAST the union
   * (`w = 5; if (w !== null)`), the comparison is statically decided and
   * folds to a bool literal — that drops only a side-effect-free read
   * (flow narrowing applies to references, never to calls), and soundness
   * is the same trust-the-checker bet unionNarrow already makes. Null when
   * neither side is a unit literal (not a unit comparison). */
  export function lowerUnitComparison(L: Lowerer, left: IrExpr, right: IrExpr, negated: boolean, loc: SrcLoc): IrExpr | null {
    const [unit, other] = left.kind === "unitLit" ? [left, right] : [right, left];
    if (unit.kind !== "unitLit") return null;
    return besideNull(other, (e) => (unit === left ? unitComparison(L, unit, e, negated, loc) : unitComparison(L, e, unit, negated, loc)),
      { kind: "boolLit", value: (unit.unit === "null") !== negated, type: BOOL, loc });
  }

  function unitComparison(L: Lowerer, left: IrExpr, right: IrExpr, negated: boolean, loc: SrcLoc): IrExpr | null {
    const unit = left.kind === "unitLit" ? left : right.kind === "unitLit" ? right : null;
    if (!unit) return null;
    const other = unit === left ? right : left;
    if (other.kind === "unitLit") {
      // Two unit literals (`undefined === undefined`): statically decided.
      return inPlaceOf([left, right], { kind: "boolLit", value: (other.unit === unit.unit) !== negated, type: BOOL, loc });
    }
    if (other.type.kind === "union") {
      const tag = L.armTag(other.type.unionId, unit.type);
      if (tag < 0 && unit.unit === "undefined") {
        // Unit U (SEMANTICS.md S119): a union with no undefined arm still
        // holds undefined on the WasmGC lanes — its reserved tag.
        return isUndefExpr(other, negated, loc);
      }
      if (tag < 0) {
        // A union WITHOUT that unit arm: legal TS (`miss === null` on a
        // `number | undefined` — null/undefined guard comparisons are
        // permitted against nullable-adjacent types), and === never
        // coerces, so the answer is the constant `negated`. The literal
        // must NOT flow into the union representation (the unionEq
        // fallback would coerce it through the stranded-arm trap and
        // throw where Node answers false). JS still evaluates the
        // operand, so a non-droppable one (`xs.find(f) === null` — the
        // callback's effects are observable) rides one throwaway tag
        // test; droppable reads fold to the bare literal.
        const answer: IrExpr = { kind: "boolLit", value: negated, type: BOOL, loc };
        if (droppableStatic(other)) return inPlaceOf(other, answer);
        const evalOnce: IrExpr = {
          kind: "unionIsTag", unionId: other.type.unionId, tag: 0, negated: false, value: other, type: BOOL, loc,
        };
        return { kind: "logical", op: negated ? "||" : "&&", left: evalOnce, right: answer, type: BOOL, loc };
      }
      // Unit U (SEMANTICS.md S119): a union's undefined is one box, with or
      // without an undefined arm, and isUndef is its test.
      if (unit.unit === "undefined") return isUndefExpr(other, negated, loc);
      return {
        kind: "unionIsTag",
        unionId: other.type.unionId,
        tag,
        negated,
        value: other,
        type: BOOL,
        loc,
      };
    }
    // A process.env read tsc narrowed past its union (an earlier write to
    // the same key): the environment is VOLATILE — `delete process.env.K`
    // undoes the write the narrowing rode on — so folding would bake a
    // stale answer. Compare the fresh read's union tag instead.
    const envRead = volatileEnvRead(other);
    if (envRead && envRead.type.kind === "union") {
      const tag = L.armTag(envRead.type.unionId, unit.type);
      if (tag >= 0) {
        return { kind: "unionIsTag", unionId: envRead.type.unionId, tag, negated, value: envRead, type: BOOL, loc };
      }
    }
    // A VOID-typed operand (`foo() === undefined` where foo's declared
    // return is undefined/void — the mapping folds both to void): JS
    // yields undefined from such a call, so the compare is TRUE-when-equal
    // — the opposite of the never-holds-units fold below — and the IR has
    // no value (nor a sequence form to keep the call's effects). Fall
    // through to the caller's comparison fence instead of folding a lie.
    if (other.type.kind === "void") return null;
    // Unit U (SEMANTICS.md S119): on the WasmGC lanes a plain-typed value
    // can hold undefined (never null) — test it at run time.
    if (unit.unit === "undefined" && mayHoldSlotUndef(other)) return isUndefExpr(other, negated, loc);
    // Non-union operand: it can never hold undefined/null at runtime (the
    // checker narrowed it to a concrete arm), so `=== unit` is false and
    // `!== unit` is true — after the operand evaluates (board #204).
    return foldKeepingOperand(L, other, negated, loc);
  }

/** Board #204: the constant `answer` of a comparison the checker decided,
   * with the operand still evaluated exactly once when it is not
   * droppable — JS runs it (a call's effects, a ToString that throws). The
   * IR has no sequence form, so the operand rides a ToBoolean whose value
   * the short-circuit then ignores: `toBool(x) && false`, `toBool(x) ||
   * true`. */
  function foldKeepingOperand(L: Lowerer, other: IrExpr, answer: boolean, loc: SrcLoc): IrExpr | null {
    const lit: IrExpr = { kind: "boolLit", value: answer, type: BOOL, loc };
    if (droppableStatic(other)) return inPlaceOf(other, lit);
    let evalOnce: IrExpr | null = null;
    const k = other.type.kind;
    // A boolean slot's undefined (S119) is not a real boolean: `&&` would
    // answer it, so the operand rides its undefined test instead.
    if (k === "bool") evalOnce = mayHoldSlotUndef(other) ? isUndefExpr(other, false, loc) : other;
    else if (k === "f64" || k === "string" || REF_TRUTHY_KINDS.has(k)) evalOnce = { kind: "toBool", operand: other, type: BOOL, loc };
    else if (k === "dyn") evalOnce = { kind: "dynTest", test: "truthy", value: other, type: BOOL, loc };
    else if (k === "jsval") evalOnce = { kind: "jsOp", op: "truthy", args: [other], type: BOOL, loc };
    else if (other.type.kind === "union") {
      const def = L.unions.get(other.type.unionId);
      if (def && def.arms.every((a) => a.kind !== "dyn" && a.kind !== "caught")) {
        evalOnce = { kind: "toBool", operand: other, type: BOOL, loc };
      }
    }
    // No ToBoolean for this kind: null, so the caller's comparison fence
    // fires rather than the operand being dropped.
    if (evalOnce === null) return null;
    return { kind: "logical", op: answer ? "||" : "&&", left: evalOnce, right: lit, type: BOOL, loc };
  }

/** The union-typed process.envGet read inside a checker-narrowed operand,
   * or null — the volatility escape above (and lowerLooseNullCompare's). */
  function volatileEnvRead(e: IrExpr): IrExpr | null {
    if (e.kind === "libCall" && e.fn === "process.envGet") return e;
    if (e.kind === "unionNarrow" && e.value.kind === "libCall" && e.value.fn === "process.envGet") {
      return e.value;
    }
    return null;
  }

/** `x == null` / `x != null` — JS's idiomatic null-OR-undefined test, the
   * ONE loose comparison with static semantics: `== null` matches exactly
   * null and undefined (0, "", and false do not). Requires a syntactic
   * null LITERAL on either side; the other operand's unit arms become a
   * runtime tag test — one `unionIsTag` when the union has a single unit
   * arm, a short-circuit pair over both tags otherwise (that shape re-emits
   * the operand, so only side-effect-free reads compose; anything else
   * keeps the fence). A unit-literal operand folds (null and undefined are
   * mutually loose-equal), and a non-nullable operand folds statically —
   * the same trust-the-checker bet as lowerUnitComparison. Null (fence)
   * when this isn't a null-literal comparison or the operand has no
   * lowering here (dyn/jsval/void). */
  export function lowerLooseNullCompare(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc,): IrExpr | null {
    const negated = expr.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken;
    const unwrap = (e: ts.Expression): ts.Expression =>
      ts.isParenthesizedExpression(e) ? unwrap(e.expression) : e;
    const left = unwrap(expr.left);
    const right = unwrap(expr.right);
    const leftIsNull = left.kind === ts.SyntaxKind.NullKeyword;
    if (!leftIsNull && right.kind !== ts.SyntaxKind.NullKeyword) return null;
    const otherNode = leftIsNull ? right : left;
    return besideNull(L.lowerExpr(otherNode), (e) => looseNullTest(L, expr, otherNode, e, negated, loc), { kind: "boolLit", value: !negated, type: BOOL, loc });
  }

  function looseNullTest(L: Lowerer, expr: ts.BinaryExpression, otherNode: ts.Expression, operand: IrExpr, negated: boolean, loc: SrcLoc): IrExpr | null {
    let other = operand;
    // The one-world lanes: an island operand is the same \$dyn value, and
    // its nullish test is the checked-dynamic one.
    if (L.sharedDynamic) other = asDynOperand(other);
    if (isUnitType(other.type)) {
      // `null == null`, `undefined == null`: units are mutually loose-equal,
      // after the operand's effects (`(f(), null) == null`, GH #163).
      const value: IrExpr = { kind: "boolLit", value: !negated, type: BOOL, loc };
      const effects = unitEffects(other, loc);
      return afterStmts(effects, value, loc);
    }
    if (other.type.kind === "dyn") {
      // `v != null` on unknown: one dyn kind test covers both units.
      return {
        kind: "dynTest",
        test: "nullish",
        ...(negated ? { negated: true as const } : {}),
        value: other,
        type: BOOL,
        loc,
      };
    }
    if (other.type.kind === "union") {
      const ut = other.type;
      const def = L.unions.get(ut.unionId);
      if (!def) L.badType(otherNode, L.typeOf(otherNode));
      const tags = def.arms.flatMap((a, i) => (isUnitType(a) ? [i] : []));
      if (!def.arms.some((a) => a.kind === "undefinedT")) {
        // Unit U (SEMANTICS.md S119): no undefined arm, so undefined is
        // the reserved tag on the WasmGC lanes; a null arm joins it.
        const nullTag = def.arms.findIndex((a) => a.kind === "nullT");
        return bindOnce(L, other, loc, (read) => {
          const u = isUndefExpr(read, negated, loc);
          if (nullTag < 0) return u;
          const n: IrExpr = { kind: "unionIsTag", unionId: ut.unionId, tag: nullTag, negated, value: read, type: BOOL, loc };
          return { kind: "logical", op: negated ? "&&" : "||", left: u, right: n, type: BOOL, loc };
        });
      }
      if (tags.length === 0) {
        // No unit arms: never null-ish (defensive — the fold below).
        return inPlaceOf(other, { kind: "boolLit", value: negated, type: BOOL, loc });
      }
      const isTag = (tag: number, value: IrExpr): IrExpr => ({
        kind: "unionIsTag", unionId: ut.unionId, tag, negated, value, type: BOOL, loc,
      });
      if (tags.length === 1) return isTag(tags[0]!, other);
      // Both null AND undefined arms: tag-in-set as a short-circuit pair
      // (De Morgan for `!=`). The operand IrExpr rides both tests, so the
      // backend emits it per test — restricted to re-emittable pure reads;
      // a read a getter may answer rides them in a local, and anything else
      // effectful gets its own actionable fence (the generic SC1040 hint
      // would wrongly suggest `== null` as the fix).
      if (!pureReemittable(other) && !mayRunGetter(other)) {
        L.unsupported(
          "SC1090",
          expr,
          `'== null' / '!= null' on a '${L.fmt(ut)}' value that isn't a plain read ` +
            `(both unit arms need the operand twice — bind it to a const first)`,
        );
      }
      return holdGetterRead(L, other, loc, (read): IrExpr => ({
        kind: "logical",
        op: negated ? "&&" : "||",
        left: isTag(tags[0]!, read),
        right: isTag(tags[1]!, read),
        type: BOOL,
        loc,
      }));
    }
    if (other.type.kind === "jsval" || other.type.kind === "void") {
      return null; // no static tag to test — keep the fence
    }
    // The env-volatility escape (see lowerUnitComparison): a narrowed
    // process.env read compares its FRESH union tag instead of folding.
    const envRead = volatileEnvRead(other);
    if (envRead && envRead.type.kind === "union") {
      const def = L.unions.get(envRead.type.unionId);
      const tag = def ? def.arms.findIndex((a) => isUnitType(a)) : -1;
      if (tag >= 0) {
        return { kind: "unionIsTag", unionId: envRead.type.unionId, tag, negated, value: envRead, type: BOOL, loc };
      }
    }
    // Unit U (SEMANTICS.md S119): a plain-typed value can hold undefined
    // on the WasmGC lanes, and undefined == null.
    if (mayHoldSlotUndef(other)) return isUndefExpr(other, negated, loc);
    // A non-nullable operand (tsc allows the comparison as a guard):
    // `== null` is statically false, `!= null` statically true — after the
    // operand evaluates (board #204).
    return foldKeepingOperand(L, other, negated, loc);
  }

/** An operand that cannot hold a missing (undefined) value whatever its
 * lowered form: a construction, a literal, a function, or a member of
 * the process global (`process.argv`, `process.env` — Node always
 * defines them; picocolors' `p.argv || []` through a process alias). */
export function provablyPresentOperand(L: Lowerer, e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (
    ts.isNewExpression(e) || ts.isArrayLiteralExpression(e) || ts.isObjectLiteralExpression(e) ||
    ts.isFunctionExpression(e) || ts.isArrowFunction(e) || ts.isClassExpression(e) ||
    ts.isRegularExpressionLiteral(e)
  ) {
    return true;
  }
  return ts.isPropertyAccessExpression(e) && !e.questionDotToken && L.stdlibGlobalMember(e, "process") !== null;
}
