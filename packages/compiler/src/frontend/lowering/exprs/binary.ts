/* Binary operators (lowerBinary). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  DYN_HANDLE_KINDS,
  F64,
  IrExpr,
  IrJsOp,
  IrStmt,
  IrType,
  JSVAL,
  REF_TRUTHY_KINDS,
  STRING,
  VOID,
  isUnitType,
  jsOpResultKind,
  typeEquals,
} from "../../../ir/nodes.js";
import { viewableClass } from "../class-views.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { nsWritableTarget } from "../namespaces/references.js";
import { expandoWritableTarget } from "../lower-expando.js";
import { lowerBigBinary } from "../lower-bigint.js";
import { lowerMemberAssignValue, seqExprSafeStmt } from "./assign-capture.js";
import { lowerLooseNullCompare, provablyPresentOperand } from "./comparisons.js";
import { boolArmOnlyFalse } from "./conditional.js";
import { lowerInExpression } from "./in-expr.js";
import { refuseDeclaredDynamicClassInstanceof } from "./instanceof.js";
import { bindOnce, evaluateArgsFirst, afterArgs } from "./operands.js";
import { probeLower } from "./probes.js";
import { ensureConcatString } from "./to-string.js";
import { lowerErrorCodeTypeofTest, lowerUnionTypeofTest, lowerDynTypeofTest } from "./typeof.js";
import { asDynOperand } from "./unary.js";
import { mayHoldSlotUndef, undefPlusGuard, isUndefExpr } from "./undef-values.js";

export function lowerBinary(L: Lowerer, expr: ts.BinaryExpression): IrExpr {
    const loc = locOf(expr);
    const op = expr.operatorToken.kind;

    if (op === ts.SyntaxKind.EqualsToken || (op >= ts.SyntaxKind.FirstCompoundAssignment && op <= ts.SyntaxKind.LastCompoundAssignment)) {
      // `x = e` in EXPRESSION position (`while ((idx = s.indexOf("\n")) !== -1)`,
      // `f(x = v)`): evaluate e once, write the binding, yield the assigned
      // value — JS evaluation order. Variable targets only (locals and module
      // globals, captured/boxed included); the RHS coerces into the binding's
      // type exactly like statement position, and the expression's value is
      // the coerced binding-typed value (representation change only — never
      // observably different from JS's raw-RHS yield). Compound operators,
      // property/element targets, and destructuring targets stay fenced.
      if (op === ts.SyntaxKind.EqualsToken && ts.isIdentifier(expr.left)) {
        const target = L.resolveWritable(expr.left);
        if (!target) {
          L.rejectUnresolved(expr.left, `assignment to '${expr.left.text}' (not a writable local or module global)`);
        }
        const value = L.lowerExprExpecting(expr.right, target.type);
        return { kind: "assignExpr", localId: target.id, value, type: target.type, loc };
      }
      // `events.defaultMaxListeners = v` — the module-property write
      // Node validates (validateNumber(n, 'defaultMaxListeners', 0)):
      // the value crosses into the checked-dynamic tree and the runtime ladder throws
      // ERR_INVALID_ARG_TYPE / ERR_OUT_OF_RANGE with Node's exact slot
      // name; valid numbers apply. The expression's value is the RHS
      // (JS's assignment yield).
      if (
        op === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(expr.left) &&
        !expr.left.questionDotToken &&
        expr.left.name.text === "defaultMaxListeners"
      ) {
        const bi = L.builtinMemberOf(expr.left);
        if (bi && bi.module === "events" && bi.member === "defaultMaxListeners") {
          let rhs = L.lowerExpr(expr.right);
          if (isUnitType(rhs.type)) rhs = { kind: "dynFrom", value: rhs, type: DYN, loc: rhs.loc };
          if (rhs.type.kind === "dyn" || L.dynConvertible(rhs.type)) {
            const valTmp = L.declareHiddenLocal("%setVal", rhs.type);
            const valRef = (): IrExpr => ({ kind: "varRef", localId: valTmp.id, type: rhs.type, loc });
            const dynVal: IrExpr =
              rhs.type.kind === "dyn" ? valRef() : { kind: "dynFrom", value: valRef(), type: DYN, loc };
            return {
              kind: "seqExpr",
              stmts: [
                { kind: "varDecl", localId: valTmp.id, init: rhs, loc },
                {
                  kind: "exprStmt",
                  expr: {
                    kind: "libCall",
                    fn: "emitter.setDefaultMaxChk",
                    args: [dynVal, { kind: "strLit", value: "defaultMaxListeners", type: STRING, loc }],
                    type: VOID,
                    loc,
                  },
                  loc,
                },
              ],
              result: valRef(),
              type: rhs.type,
              loc,
            };
          }
        }
      }
      // Member targets whose storage IS a module global — namespace
      // members (`N.x`) and expando function members (`Foo.baz`): the
      // same assignExpr, since the "member" is a variable.
      if (
        op === ts.SyntaxKind.EqualsToken &&
        (ts.isPropertyAccessExpression(expr.left) || ts.isElementAccessExpression(expr.left)) &&
        !(ts.isPropertyAccessExpression(expr.left) && expr.left.questionDotToken)
      ) {
        const target =
          expandoWritableTarget(L, expr.left) ??
          (ts.isPropertyAccessExpression(expr.left) ? nsWritableTarget(L, expr.left) : null);
        if (target) {
          const value = L.lowerExprExpecting(expr.right, target.type);
          return { kind: "assignExpr", localId: target.id, value, type: target.type, loc };
        }
        // `h.k = v` on an ISLAND receiver in VALUE position: the engine
        // property write (setProp throws the engine's TypeErrors on
        // nullish receivers, bridged catchably), the RHS value threaded
        // through as the expression's value.
        if (ts.isPropertyAccessExpression(expr.left) && !expr.left.questionDotToken && L.isIslandExpr(expr.left.expression)) {
          const recv = L.lowerExpr(expr.left.expression);
          const recvTmp = L.declareHiddenLocal("%setRecv", recv.type);
          let rhsVal = L.lowerExpr(expr.right);
          // A bare unit RHS (`exports.a = exports.b = void 0`, the webpack
          // export reset on a JavaScript `exports` parameter) has no
          // standalone slot: it rides as the engine's own undefined or
          // null, the value the write stores anyway (GH #180).
          if (isUnitType(rhsVal.type)) rhsVal = L.jsvalIn(rhsVal, expr.right);
          const valTmp = L.declareHiddenLocal("%setVal", rhsVal.type);
          const valRef = (): IrExpr => ({ kind: "varRef", localId: valTmp.id, type: rhsVal.type, loc });
          return {
            kind: "seqExpr",
            stmts: [
              { kind: "varDecl", localId: recvTmp.id, init: recv, loc },
              { kind: "varDecl", localId: valTmp.id, init: rhsVal, loc },
              {
                kind: "exprStmt",
                expr: {
                  kind: "jsOp",
                  op: "setProp",
                  name: expr.left.name.text,
                  args: [{ kind: "varRef", localId: recvTmp.id, type: recv.type, loc }, L.jsvalIn(valRef(), expr.right)],
                  type: VOID,
                  loc,
                },
                loc,
              },
            ],
            result: valRef(),
            type: rhsVal.type,
            loc,
          };
        }
        // `h.k = v` on a CHECKED-DYNAMIC receiver in VALUE position
        // (`var _ = module.exports = foo`): receiver first, then RHS
        // (JS's reference-before-value order), the keyed write, and the
        // RHS value is the expression's value — its OWN type, so the
        // consumer sees exactly what the checker typed.
        if (ts.isPropertyAccessExpression(expr.left) && !expr.left.questionDotToken) {
          const recv = probeLower(L, expr.left.expression);
          if (recv && recv.type.kind === "dyn") {
            const recvTmp = L.declareHiddenLocal("%setRecv", DYN);
            // A bare unit RHS (`a.x = b.y = void 0`, the bundler's export
            // reset) has no standalone slot: it rides as the dyn unit, the
            // value the dyn write stores anyway (GH #107: an undefinedT
            // temp was an ICE).
            let rhsVal = L.lowerExpr(expr.right);
            if (isUnitType(rhsVal.type)) rhsVal = { kind: "dynFrom", value: rhsVal, type: DYN, loc: rhsVal.loc };
            const valTmp = L.declareHiddenLocal("%setVal", rhsVal.type);
            const valRef = (): IrExpr => ({ kind: "varRef", localId: valTmp.id, type: rhsVal.type, loc });
            const stored = L.coerceToExpected(valRef(), DYN);
            if (stored.type.kind !== "dyn") {
              L.unsupported("SC1101", expr.right, `assigning '${L.fmt(rhsVal.type)}' values into a checked-dynamic member`);
            }
            const key: IrExpr = { kind: "strLit", value: expr.left.name.text, type: STRING, loc: locOf(expr.left.name) };
            return {
              kind: "seqExpr",
              stmts: [
                { kind: "varDecl", localId: recvTmp.id, init: recv, loc },
                { kind: "varDecl", localId: valTmp.id, init: rhsVal, loc },
                {
                  kind: "exprStmt",
                  expr: { kind: "libCall", fn: "dyn.keySet", args: [{ kind: "varRef", localId: recvTmp.id, type: DYN, loc }, key, stored], type: VOID, loc },
                  loc,
                },
              ],
              result: valRef(),
              type: rhsVal.type,
              loc,
            };
          }
        }
      }
      if (
        op === ts.SyntaxKind.EqualsToken &&
        (ts.isPropertyAccessExpression(expr.left) || ts.isElementAccessExpression(expr.left)) &&
        !expr.left.questionDotToken
      ) {
        const v = lowerMemberAssignValue(L, expr);
        if (v) return v;
      }
      // Destructuring assignment in VALUE position (`(() => [i] = [i+1])()`,
      // `({} = {x} = a)`, `var d = ([] = src)`): the statement machinery's
      // parts under a seqExpr — the expression's value is the RHS value
      // (JS's GetValue of the right reference), which is exactly the
      // parts' hidden temp.
      if (
        op === ts.SyntaxKind.EqualsToken &&
        (ts.isObjectLiteralExpression(expr.left) || ts.isArrayLiteralExpression(expr.left))
      ) {
        const parts = L.lowerDestructuringAssignParts(expr.left, expr.right, loc);
        return { kind: "seqExpr", stmts: parts.stmts, result: parts.value, type: parts.value.type, loc };
      }
      // GH #254: `x ??= e` in VALUE position over a dynamic variable or a
      // union one: the statement (e only when x is nullish), then x's value
      // afterwards — the expression's value either way. A typed non-union
      // variable keeps the refusal below: its slot can read a zero value
      // where Node has undefined (`let m!: number`, GH #255).
      if (op === ts.SyntaxKind.QuestionQuestionEqualsToken && ts.isIdentifier(expr.left)) {
        const target = L.resolveWritable(expr.left);
        if (target && (target.type.kind === "dyn" || target.type.kind === "jsval" || target.type.kind === "union")) {
          const stmt = L.lowerExprStatement(expr);
          return {
            kind: "seqExpr",
            stmts: [stmt],
            result: { kind: "varRef", localId: target.id, type: target.type, loc: locOf(expr.left) },
            type: target.type,
            loc,
          };
        }
      }
      L.unsupported(
        "SC1090",
        expr,
        op === ts.SyntaxKind.EqualsToken
          ? "assignment to non-variables as an expression (only `x = e` over a variable yields a value; write property/destructuring assignments as statements)"
          : "compound assignment as an expression (write `x op= e` as a statement, or spell out `x = x op e`)",
      );
    }
    if (op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) {
      const nullTest = lowerLooseNullCompare(L, expr, loc);
      if (nullTest) return nullTest;
      // SAME-KIND loose equality IS strict equality (the spec's ==
      // dispatches to === when both operands share a type): `typeof v ==
      // 'object'`, `n != 0`, `flag == true` all lower exactly. Mixed
      // kinds (where == coerces) keep the fence.
      {
        const negated = op === ts.SyntaxKind.ExclamationEqualsToken;
        const left = L.lowerExpr(expr.left);
        const right = L.lowerExpr(expr.right);
        if (left.type.kind === "string" && right.type.kind === "string") {
          return { kind: "strEq", negated, left, right, type: BOOL, loc };
        }
        // bigint == bigint (by value), bigint == number (mathematical
        // value: 1n == 1, never 1n == 1.5)
        if (left.type.kind === "bigint" || right.type.kind === "bigint") {
          const big = lowerBigBinary(L, expr, left, right);
          if (big) return big;
        }
        if (
          (left.type.kind === "f64" && right.type.kind === "f64") ||
          (left.type.kind === "bool" && right.type.kind === "bool")
        ) {
          return { kind: "bin", op: negated ? "!==" : "===", left, right, type: BOOL, loc };
        }
      }
      L.unsupported("SC1040", expr);
    }
    if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
      // JS value semantics: `a && b` is `toBool(a) ? b : a` — the result is
      // an operand value, so both operands must share one IR kind (which is
      // also what tsc's type says, modulo literal-union collapsing that
      // mapType already handles). Mixed kinds (`n && s`) stay rejected.
      const left = L.lowerExpr(expr.left);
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
      if (REF_TRUTHY_KINDS.has(left.type.kind) && (L.undefSlots || provablyPresentOperand(L, expr.left))) {
        if (!mayHoldSlotUndef(L, left) || provablyPresentOperand(L, expr.left)) {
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
      const right = L.lowerExpr(expr.right);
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
      if (left.kind === "seqExpr" && left.result.kind === "unitLit" && op === ts.SyntaxKind.BarBarToken) {
        return { kind: "seqExpr", stmts: left.stmts, result: right, type: right.type, loc };
      }
      if (left.type.kind === "dyn" || right.type.kind === "dyn") {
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
      if (left.type.kind === "jsval" || right.type.kind === "jsval") {
        return {
          kind: "logical",
          op: op === ts.SyntaxKind.AmpersandAmpersandToken ? "&&" : "||",
          left: L.jsvalIn(left, expr.left),
          right: L.jsvalIn(right, expr.right),
          type: JSVAL, loc,
        };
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
        const target = L.mapTypeOf(L.typeOf(expr));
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
            left: L.coerceInto(expr.left, left, target),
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
        const target = L.mapTypeOf(L.typeOf(expr));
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
    if (op === ts.SyntaxKind.QuestionQuestionToken) {
      return L.lowerNullishCoalesce(expr, loc);
    }
    if (op === ts.SyntaxKind.CommaToken) {
      // Comma expression in VALUE position (`r = ({} = a, [] = a)` — the
      // conformance corpus's paired-destructuring idiom): the left operand
      // runs for EFFECT exactly as its statement lowering (JS discards its
      // value), the right operand is the expression's value — a seqExpr.
      // The validator restricts seqExpr statements to straight-line writes
      // (the C emission point is mid-expression), so a left operand whose
      // statement lowering needs real control flow keeps a pointed fence
      // instead of tripping the validator downstream.
      const effect = L.lowerExprStatement(expr.left);
      if (!seqExprSafeStmt(effect)) {
        L.unsupported(
          "SC1090",
          expr.left,
          "comma expressions whose left operand needs control flow (run it as its own statement first)",
        );
      }
      const result = L.lowerExpr(expr.right);
      return { kind: "seqExpr", stmts: [effect], result, type: result.type, loc };
    }
    if (op === ts.SyntaxKind.InstanceOfKeyword) {
      refuseDeclaredDynamicClassInstanceof(L, expr);
      return L.lowerInstanceOf(expr, loc);
    }
    if (op === ts.SyntaxKind.InKeyword) {
      return lowerInExpression(L, expr, loc);
    }
    // `typeof e === "string"` on a catch binding or an `unknown` value: a
    // runtime kind test — intercepted BEFORE the operands lower (a raw
    // read of the binding is the narrowness fence, and bare `typeof e`
    // has no lowering).
    if (
      op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      op === ts.SyntaxKind.ExclamationEqualsEqualsToken
    ) {
      const test =
        lowerErrorCodeTypeofTest(L, expr, loc) ??
        L.lowerCaughtTypeofTest(expr, loc) ??
        lowerDynTypeofTest(L, expr, loc) ??
        lowerUnionTypeofTest(L, expr, loc);
      if (test) return test;
    }

    let left = L.lowerExpr(expr.left);
    let right = L.lowerExpr(expr.right);
    // One world (U1a): beside a checked-dynamic operand, an island operand
    // is the same \$dyn value — the dyn arms below answer the pair.
    if (L.sharedDynamic && (left.type.kind === "dyn" || right.type.kind === "dyn")) {
      left = asDynOperand(left);
      right = asDynOperand(right);
      // a symbol beside a dynamic value: its box (DK.SYMBOL), so strict
      // equality compares identity like any reference kind
      if (left.type.kind === "symbol") left = { kind: "dynFrom", value: left, type: DYN, loc: left.loc } as IrExpr;
      if (right.type.kind === "symbol") right = { kind: "dynFrom", value: right, type: DYN, loc: right.loc } as IrExpr;
      // a process stream beside a dynamic value (`o === process.stdout`):
      // its HANDLE box, whose tag is its identity
      if (left.type.kind === "procStream") left = { kind: "dynFrom", value: left, type: DYN, loc: left.loc } as IrExpr;
      if (right.type.kind === "procStream") right = { kind: "dynFrom", value: right, type: DYN, loc: right.loc } as IrExpr;
    }
    if (left.type.kind === "dyn" || right.type.kind === "dyn") {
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
      // tsc allows ===/!== on unknown (arithmetic/comparisons it rejects
      // itself); a dynamic equality would need a dyn walk — validate first.
      L.unsupported("SC1100", expr, "operators on 'unknown' values");
    }
    // Operators over 'any' execute in the island with JS-exact semantics
    // (ToPrimitive, NaN, string +): both operands marshal in, the engine
    // computes. Comparisons come back as static bools; arithmetic stays
    // an island value ('1 as any + "x"' is a string over there).
    if (left.type.kind === "jsval" || right.type.kind === "jsval") {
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
    if (left.type.kind === "bigint" || right.type.kind === "bigint") {
      const big = lowerBigBinary(L, expr, left, right);
      if (big) return big;
    }
    const bothNum = left.type.kind === "f64" && right.type.kind === "f64";
    const bothStr = left.type.kind === "string" && right.type.kind === "string";

    switch (op) {
      case ts.SyntaxKind.PlusToken:
        if (bothNum) return { kind: "bin", op: "+", left, right, type: F64, loc };
        if (left.type.kind === "string" || right.type.kind === "string") {
          // GH #117 sweep: both operands evaluate before either converts
          // (`a + String(a.reverse())` joins the reversed array twice).
          const ops = evaluateArgsFirst(L, [left, right], loc);
          return afterArgs(ops.stmts, undefPlusGuard(L, ops.values[0]!, ops.values[1]!, loc, (l, r) => ({
            kind: "strConcat",
            left: ensureConcatString(L, l, expr.left),
            right: ensureConcatString(L, r, expr.right),
            type: STRING, loc,
          })), loc);
        }
        L.unsupported("SC1043", expr);
        break;
      case ts.SyntaxKind.MinusToken:
      case ts.SyntaxKind.AsteriskToken:
      case ts.SyntaxKind.SlashToken:
      case ts.SyntaxKind.PercentToken:
      case ts.SyntaxKind.AsteriskAsteriskToken: {
        if (!bothNum) L.unsupported("SC1043", expr);
        const binOp = op === ts.SyntaxKind.MinusToken ? "-"
          : op === ts.SyntaxKind.AsteriskToken ? "*"
          : op === ts.SyntaxKind.SlashToken ? "/"
          : op === ts.SyntaxKind.PercentToken ? "%" : "**";
        return { kind: "bin", op: binOp, left, right, type: F64, loc };
      }
      // The bitwise six, JS-exact: operands through ToInt32/ToUint32
      // (NaN/±Infinity → 0, truncate, wrap mod 2^32), the operation in
      // 32-bit space (shift counts masked to 5 bits), the result back to
      // f64 — `>>>` as Uint32, the rest as Int32 (runtime scr_bit_*).
      case ts.SyntaxKind.AmpersandToken:
      case ts.SyntaxKind.BarToken:
      case ts.SyntaxKind.CaretToken:
      case ts.SyntaxKind.LessThanLessThanToken:
      case ts.SyntaxKind.GreaterThanGreaterThanToken:
      case ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken: {
        if (!bothNum) L.unsupported("SC1043", expr);
        const bitOp = op === ts.SyntaxKind.AmpersandToken ? "&"
          : op === ts.SyntaxKind.BarToken ? "|"
          : op === ts.SyntaxKind.CaretToken ? "^"
          : op === ts.SyntaxKind.LessThanLessThanToken ? "<<"
          : op === ts.SyntaxKind.GreaterThanGreaterThanToken ? ">>" : ">>>";
        return { kind: "bin", op: bitOp, left, right, type: F64, loc };
      }
      case ts.SyntaxKind.EqualsEqualsEqualsToken:
      case ts.SyntaxKind.ExclamationEqualsEqualsToken: {
        const negated = op === ts.SyntaxKind.ExclamationEqualsEqualsToken;
        if (bothNum) return { kind: "bin", op: negated ? "!==" : "===", left, right, type: BOOL, loc };
        if (bothStr) return { kind: "strEq", negated, left, right, type: BOOL, loc };
        // bool === bool: a plain value compare (the config-drift checks'
        // `desired.lanMode !== actual.lanMode` shape).
        if (left.type.kind === "bool" && right.type.kind === "bool") {
          return { kind: "bin", op: negated ? "!==" : "===", left, right, type: BOOL, loc };
        }
        // GH #248: two operands that are each statically one unit (a
        // literal, or a JavaScript source's read of a key its record lacks
        // — the unit behind its receiver guard): strict equality is known,
        // after both operands' statements.
        {
          const unitOf = (e: IrExpr): { stmts: IrStmt[]; unit: string } | null =>
            e.kind === "unitLit" ? { stmts: [], unit: e.unit } : e.kind === "seqExpr" && e.result.kind === "unitLit" ? { stmts: e.stmts, unit: e.result.unit } : null;
          const lu = unitOf(left);
          const ru = unitOf(right);
          if (lu !== null && ru !== null && (lu.stmts.length > 0 || ru.stmts.length > 0)) {
            const value: IrExpr = { kind: "boolLit", value: (lu.unit === ru.unit) !== negated, type: BOOL, loc };
            return { kind: "seqExpr", stmts: [...lu.stmts, ...ru.stmts], result: value, type: BOOL, loc };
          }
        }
        const unitTest = L.lowerUnitComparison(left, right, negated, loc);
        if (unitTest) return unitTest;
        if (left.type.kind === "union" || right.type.kind === "union") {
          // JS strict equality of the ARM values, per union tag (a
          // per-union helper): equal tags compare payloads (f64 ==, string
          // bytes, bool ==, ref-arm POINTER identity), different tags are
          // never equal. Two shapes lower: same union on both sides, and
          // union vs plain arm value (`u === "text"` where the checker
          // didn't narrow) — the plain side wraps into the union, which
          // preserves payload identity. Different unions (tsc admits
          // partially-overlapping ones) still need narrowing first.
          const ut = left.type.kind === "union" ? left.type : (right.type as IrType & { kind: "union" });
          const bothUnion = left.type.kind === "union" && right.type.kind === "union";
          const sameUnion = bothUnion && typeEquals(left.type, right.type);
          if ((sameUnion || !bothUnion) && L.eqComparableUnion(ut.unionId)) {
            return {
              kind: "unionEq",
              unionId: ut.unionId,
              negated,
              sameValue: false,
              left: L.coerceInto(expr.left, left, ut),
              right: L.coerceInto(expr.right, right, ut),
              type: BOOL,
              loc,
            };
          }
          L.unsupported(
            "SC1090",
            expr,
            `comparisons of union-typed values (${NARROW_FIRST})`,
          );
        }
        // Arrays, maps, functions, class instances and records compare by
        // reference identity (pointer compare) — JS-exact object equality.
        // Hierarchy-related classes compare after widening the derived side
        // (same pointer either way — prefix layout).
        let idLeft = left;
        let idRight = right;
        if (left.type.kind === "object" && right.type.kind === "object") {
          if (L.isSubclassOf(left.type.className, right.type.className)) {
            idLeft = L.upcastTo(left, right.type.className);
          } else if (L.isSubclassOf(right.type.className, left.type.className)) {
            idRight = L.upcastTo(right, left.type.className);
          }
        }
        // Two function values compare by identity whatever their STATIC
        // signatures (tsc admits the comparison when one side is
        // assignable to the other — a tuple-typed listeners() element
        // against a prefix-declared handler): the pointer answers it.
        if (idLeft.type.kind === "func" && idRight.type.kind === "func") {
          return { kind: "bin", op: negated ? "!==" : "===", left: idLeft, right: idRight, type: BOOL, loc };
        }
        // Two CLASS values compare by identity whatever their static
        // classes — one immortal object per class, one pointer compare
        // (the function-identity rule verbatim; `X === D` through a
        // base-typed slot answers exactly JS).
        if (idLeft.type.kind === "classval" && idRight.type.kind === "classval") {
          return { kind: "bin", op: negated ? "!==" : "===", left: idLeft, right: idRight, type: BOOL, loc };
        }
        if (
          (idLeft.type.kind === "array" ||
            idLeft.type.kind === "map" ||
            idLeft.type.kind === "set" ||
            idLeft.type.kind === "object" ||
            idLeft.type.kind === "record" ||
            // Symbols ARE identity: `Symbol('a') === Symbol('a')` is false,
            // a symbol equals exactly itself, and Symbol.for's interned
            // values compare equal across call sites — all one pointer
            // compare, JS's spec without approximation.
            idLeft.type.kind === "symbol" ||
            // Typed arrays / Buffers ARE objects to ===: pointer identity
            // (buf === buf.swap16() — the in-place mutators return this).
            idLeft.type.kind === "bytes" ||
            // ArrayBuffers: the storage array IS the value, so two reads of
            // one view's .buffer compare equal (docs/design/arraybuffer.md).
            idLeft.type.kind === "arraybuffer" ||
            // RegExps are objects to === (see the note below the handle
            // rule): every literal evaluation and every `new RegExp` is a
            // fresh value (board #301's %w.re.fresh), so pointer identity
            // is Node's. The WasmGC lanes only (the legacy lanes keep
            // SC1043).
            (idLeft.type.kind === "regex" && L.regexSharesIntoDynamic()) ||
            idLeft.type.kind === "promise") &&
          typeEquals(idLeft.type, idRight.type)
        ) {
          return { kind: "bin", op: negated ? "!==" : "===", left: idLeft, right: idRight, type: BOOL, loc };
        }
        // Runtime HANDLES are objects to === too: one handle per socket/
        // request/response, so pointer identity IS JS's object equality
        // (`c.pause() === c` — Node's chaining assertions). */
        if (DYN_HANDLE_KINDS.has(idLeft.type.kind) && typeEquals(idLeft.type, idRight.type)) {
          return { kind: "bin", op: negated ? "!==" : "===", left: idLeft, right: idRight, type: BOOL, loc };
        }
        // REGEX IDENTITY (formerly a tripwire note here): regex-vs-regex
        // `===`/`!==` now compares by pointer in the object rule above.
        // The note's precondition held when it was lifted: a regex LITERAL
        // is no longer one interned immortal per (pattern, flags) — board
        // #301 made every literal EVALUATION a fresh value (%w.re.fresh
        // copies the interned template), and `new RegExp` was never
        // interned — so pointer identity is exactly Node's object
        // identity, with no divergence to register. A RegExp shared into
        // dynamic code keeps that identity there too (its one island box,
        // dyn.ts regexBox).
        L.unsupported("SC1043", expr);
        break;
      }
      case ts.SyntaxKind.LessThanToken:
      case ts.SyntaxKind.LessThanEqualsToken:
      case ts.SyntaxKind.GreaterThanToken:
      case ts.SyntaxKind.GreaterThanEqualsToken: {
        const cmpOp = op === ts.SyntaxKind.LessThanToken ? "<"
          : op === ts.SyntaxKind.LessThanEqualsToken ? "<="
          : op === ts.SyntaxKind.GreaterThanToken ? ">" : ">=";
        if (bothNum) return { kind: "bin", op: cmpOp, left, right, type: BOOL, loc };
        if (bothStr) return { kind: "strCmp", op: cmpOp, left, right, type: BOOL, loc };
        L.unsupported("SC1043", expr);
        break;
      }
      default:
        break;
    }
    L.unsupported("SC1090", expr, `operator '${ts.tokenToString(op) ?? ts.SyntaxKind[op]}'`);
  }
