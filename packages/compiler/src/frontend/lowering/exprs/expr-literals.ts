/* Literals, the erasing wrappers, and the globalThis copy fences
 * (lowerExprInner, exprs/expr-inner.ts, dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { isGlobalBox } from "../objmodel/builtin-box.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrType,
  NULL_T,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  typeEquals,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { sideEffectFreeOptionValue } from "../surfaces/options.js";
import { PoisonError } from "../lower-errors.js";
import { lowerGlobalObjectAssign } from "../global-object-assign.js";
import { lowerTaggedTemplate } from "../calls/tagged-template.js";
import { GLOBAL_REFLECT_STATICS, parenIsWriteReceiver } from "./dispatch.js";
import { assertedRecvGuard } from "./narrowing.js";
import { evaluateArgsFirst, afterArgs } from "./operands.js";
import { templateRawTextOf } from "./to-string.js";
import { undefinedAsText } from "./undef-values.js";

/** Literals (numeric, boolean, null, string, regex, template, tagged template)
 * and the wrappers whose value is the inner expression's: parentheses, `!`,
 * `satisfies`, `as`, and `void`. Undefined for any other expression. */
export function lowerLiteralOrWrapper(L: Lowerer, expr: ts.Expression, loc: SrcLoc): IrExpr | undefined {
  if (ts.isNumericLiteral(expr)) {
    const value = Number(expr.text.replace(/_/g, ""));
    // Ask 4's representability input: a DECIMAL INTEGER source spelling
    // that does not survive the trip through f64 (parse, format back,
    // compare) rides the literal so the library integer-boundary check
    // can refuse on the author's source text. `expr.text` is the
    // scanner's COOKED value (already the nearest double), so the
    // source spelling comes from the file text; numeric separators are
    // spelling sugar and strip first. Round-tripping literals (every
    // integer within ±(2^53−1)) and non-integer spellings carry
    // nothing, so the IR is unchanged for programs that held their
    // numbers.
    const spelled = expr.getText().replace(/_/g, "");
    if (/^\d+$/.test(spelled) && String(Number(spelled)) !== spelled) {
      return { kind: "numLit", value: Number(spelled), spelling: spelled, type: F64, loc };
    }
    return { kind: "numLit", value, type: F64, loc };
  }
  if (expr.kind === ts.SyntaxKind.TrueKeyword) {
    return { kind: "boolLit", value: true, type: BOOL, loc };
  }
  if (expr.kind === ts.SyntaxKind.FalseKeyword) {
    return { kind: "boolLit", value: false, type: BOOL, loc };
  }
  if (expr.kind === ts.SyntaxKind.NullKeyword) {
    // A unit literal: representable only where a union slot's coercion
    // immediately wraps it (coerceToExpected), or against a union in
    // ===/!== (lowerUnitComparison). Anything else fails on its type.
    return { kind: "unitLit", unit: "null", type: NULL_T, loc };
  }
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return { kind: "strLit", value: expr.text, type: STRING, loc };
  }
  if (ts.isRegularExpressionLiteral(expr)) return L.lowerRegexLiteral(expr);
  if (ts.isTemplateExpression(expr)) return L.lowerTemplate(expr);
  if (ts.isTaggedTemplateExpression(expr)) {
    // `String.raw` — the ONE lowered tag: the template's RAW text,
    // escapes staying characters (String.raw`C:\System` keeps the
    // backslash; the wslpath idiom). Substitutions splice exactly like
    // an untagged template, just over the raw spans. Every other tag
    // is the general lowering — an interned per-site strings object
    // plus an ordinary call (lowerTaggedTemplate).
    if (
      ts.isPropertyAccessExpression(expr.tag) &&
      L.stdlibGlobalMember(expr.tag, "String") === "raw"
    ) {
      if (ts.isNoSubstitutionTemplateLiteral(expr.template)) {
        return { kind: "strLit", value: templateRawTextOf(expr.template), type: STRING, loc };
      }
      const t = expr.template;
      const pieces: IrExpr[] = [];
      const headRaw = templateRawTextOf(t.head);
      if (headRaw !== "") pieces.push({ kind: "strLit", value: headRaw, type: STRING, loc });
      // GH #117 sweep: the tag receives every substitution VALUE before
      // it stringifies any (`String.raw\`${a}-${a.reverse()}\`` joins the
      // reversed array twice) — unlike an untagged template, whose
      // ToString runs per substitution.
      const subs = t.templateSpans.map((span) => L.caughtToString(span.expression) ?? L.lowerExpr(span.expression));
      const bound = evaluateArgsFirst(L, subs, loc);
      t.templateSpans.forEach((span, i) => {
        pieces.push(L.ensureString(bound.values[i]!, span.expression));
        const raw = templateRawTextOf(span.literal);
        if (raw !== "") {
          pieces.push({ kind: "strLit", value: raw, type: STRING, loc: locOf(span.literal) });
        }
      });
      if (pieces.length === 0) return { kind: "strLit", value: "", type: STRING, loc };
      if (pieces.length === 1) return afterArgs(bound.stmts, undefinedAsText(L, pieces[0]!, loc), loc);
      return afterArgs(bound.stmts, pieces.reduce((acc, p) => ({ kind: "strConcat", left: acc, right: p, type: STRING, loc })), loc);
    }
    return lowerTaggedTemplate(L, expr);
  }
  if (ts.isParenthesizedExpression(expr)) {
    const inner = L.lowerExpr(expr.expression);
    // A JSDoc cast of a checked-dynamic value to a composite type, as the
    // receiver of a WRITE (`(/** @type {{x: number}} */ (q)).x = 9`): the
    // member write would go through the checked cast's COPY, and Node
    // writes the original — refused by name (the #107 review).
    // (The checker may already type the inner read as the cast, so the
    // inner value arrives as that checked cast: a dynCheck to a
    // composite IS the copy.)
    const composite = (t: IrType | null): boolean =>
      t !== null && (t.kind === "record" || t.kind === "object" || t.kind === "union" || t.kind === "array");
    if (
      isJsSourceFile(expr.getSourceFile()) && parenIsWriteReceiver(expr) &&
      ((inner.kind === "dynCheck" && composite(inner.type)) || inner.type.kind === "dyn")
    ) {
      const cast = inner.kind === "dynCheck" ? inner.type : L.mapTypeOf(L.typeOf(expr));
      if (composite(cast)) {
        L.unsupported(
          "SC1090",
          expr,
          `JSDoc @type casts that change a value's type ('${L.fmt(DYN)}' cast to '${L.fmt(cast!)}' — a comment cast has no runtime check; narrow with instanceof instead)`,
        );
      }
    }
    // A JSDoc cast in JavaScript (`/** @type {Dimension} */ (node)`):
    // the parentheses carry a type the inner value does not have. A
    // reference value cast to a DIFFERENT class/union/record has no
    // lowering (no checked downcast exists for comment casts): name it
    // (GH #107: the value kept its own class under the cast's type — an
    // ICE, or a thrown lowerer bug at a union read). Same-type casts and
    // casts of primitives and dyn values erase as before.
    if (
      (inner.type.kind === "object" || inner.type.kind === "union" || inner.type.kind === "record") &&
      isJsSourceFile(expr.getSourceFile())
    ) {
      const cast = L.mapTypeOf(L.typeOf(expr));
      if (cast && cast.kind !== "dyn" && cast.kind !== "jsval" && !typeEquals(cast, inner.type)) {
        // A cast never changes identity: only a widening that keeps the
        // reference — a subclass to its base (`upcast`) — lowers. A cast
        // that would need a conversion (an object or record re-shaped
        // into a record, which COPIES) stays refused: a write through it
        // would land on the copy (`(/** @type {{x: number}} */ (this)).x
        // = 0`).
        const diagsBefore = L.diags.length;
        try {
          const widened = L.coerceInto(expr, inner, cast);
          if (typeEquals(widened.type, cast) && widened.kind === "upcast" && widened.value === inner) return widened;
        } catch (e) {
          if (!(e instanceof PoisonError)) throw e;
          L.diags.length = diagsBefore;
        }
        L.diags.length = diagsBefore;
        L.unsupported(
          "SC1090",
          expr,
          `JSDoc @type casts that change a value's type ('${L.fmt(inner.type)}' cast to '${L.fmt(cast)}' — a comment cast has no runtime check; narrow with instanceof instead)`,
        );
      }
    }
    return inner;
  }
  // Type-level wrappers: `satisfies` and `!` erase completely; the runtime
  // value is the inner expression's. `as` erases too UNLESS the inner
  // value is dyn ('unknown') — then the cast is THE dynamic boundary and
  // compiles to a runtime validation (see lowerAsExpression). A cast
  // between non-dyn IR types can't change representation (the inner
  // expression's own lowering/mapType already rejects what doesn't map).
  // `x!` erases the TYPE but must NARROW the VALUE: tsc types the
  // assertion as the non-nullish type, so a union-typed inner bridges to
  // the asserted arm (`groups.get(k)!.push(v)` — the Map get-or-init
  // idiom). Unlike checker-PROVEN narrowing, `!` is an unchecked
  // assertion, so the extraction is CHECKED: a lying `!` (the value
  // still held undefined/null, or another arm) throws the catchable
  // TypeError — divergence 38's stance, matching the widening-site
  // traps. Sub-union assertions and non-union inners keep their
  // historic erasure (the widening sites re-tag with traps already).
  if (ts.isNonNullExpression(expr)) {
    const inner = L.lowerExpr(expr.expression);
    if (inner.type.kind === "union") {
      const target = L.mapTypeOf(L.typeOf(expr));
      if (target && target.kind !== "union" && !typeEquals(target, inner.type)) {
        const helper = L.narrowedArmHelper(inner.type.unionId, target, loc);
        if (helper) {
          return { kind: "call", callee: helper, args: [assertedRecvGuard(L, expr, inner, loc)], type: target, loc };
        }
      }
      return inner;
    }
    return L.maybeNarrow(inner, expr);
  }
  if (ts.isSatisfiesExpression(expr)) {
    return L.lowerExpr(expr.expression);
  }
  if (ts.isAsExpression(expr) || ts.isTypeAssertion(expr)) return L.lowerAsExpression(expr);
  if (ts.isVoidExpression(expr)) {
    // `void e` in VALUE position is the undefined value after evaluating
    // e. A side-effect-free operand drops entirely (`void 0` — the
    // classic undefined spelling; the surrounding slot's coercion wraps
    // the unit like any bare `undefined`). Effectful operands compile
    // where the value is DISCARDED — statement position
    // (lowerExprStatement) and void-returning arrow bodies — but here
    // the value is consumed and the effect would need to sequence before
    // it, which no expression shape carries: fence by name.
    if (sideEffectFreeOptionValue(expr.expression)) {
      return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: locOf(expr) };
    }
    L.unsupported(
      "SC1090",
      expr,
      "'void' with an effectful operand in value position (hoist the operand to its own statement — statement-position 'void e' and void-returning arrow bodies compile)",
    );
  }
  return undefined;
}

/** The literal and Object-static forms that would copy or reflect over the
 * global object, stopped by name, and `Object.assign(globalThis, ...)`, which
 * installs globals. Undefined for any other expression. */
export function lowerGlobalThisCopy(L: Lowerer, expr: ts.Expression): IrExpr | undefined {
  // Literals in an `any`-typed slot (the CONTEXTUAL type is what the
  // record/array lowerings would consult) build natively in the island:
  // each value lowers statically and marshals in. An UNMAPPABLE
  // contextual type falls back to the literal's own type, exactly like
  // lowerObjectLiteral's fallback — a package call's options parameter
  // is often an unmappable intersection while the literal's own type
  // absorbs to jsval (a bare-jsval field, an npm-typed member).
  // Units U3 + U4: spreading globalThis (`{ ...globalThis }`) copies the
  // global object's own enumerable properties, which no value here holds
  // (the box's keys are a stand-in): stopped by name.
  if (ts.isObjectLiteralExpression(expr)) {
    for (const p of expr.properties) {
      if (ts.isSpreadAssignment(p) && isGlobalBox(L, p.expression)) {
        L.unsupported("SC1090", p, "spreading globalThis into an object literal (copying the global object's own properties)");
      }
      // GH #238 review, GH #244: `{ __proto__: v }` (a non-computed,
      // non-shorthand key) sets the new object's prototype in JavaScript;
      // it is not an own key, which is what a record would make of it.
      if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === "__proto__") {
        L.unsupported("SC1090", p, "a `__proto__: value` entry in an object literal (it sets the object's prototype, GH #244)");
      }
    }
  }
  // ... and the Object statics that list, copy, describe or seal it
  // (`Object.assign({}, globalThis)`): some lower statically over the
  // checker's `typeof globalThis`, so they stop here, by name.
  // `Object.assign(globalThis, { k, … })` installs globals (global-object-assign.ts).
  if (ts.isCallExpression(expr)) {
    const installs = lowerGlobalObjectAssign(L, expr);
    if (installs !== null) return installs;
  }
  if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.expression) &&
      expr.expression.expression.text === "Object" && GLOBAL_REFLECT_STATICS.has(expr.expression.name.text) &&
      expr.arguments.some((a) => isGlobalBox(L, a)) && L.isStdlibGlobal(expr.expression.expression, "Object")) {
    L.unsupported("SC1090", expr, `Object.${expr.expression.name.text} over globalThis (reflecting over the global object's own properties)`);
  }
  return undefined;
}
