/* Object literal keys: computed, folded and spelled property names. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";

/** `{ a: 1, b: "x" }` → recordLit. The record type comes from the
   * contextual type when tsc has one (annotated declarations, arguments,
   * nested literals) and from the literal's own type otherwise — both intern
   * to the same shapeId unless width subtyping is in play (an `as` cast can
   * smuggle a wider/narrower literal past tsc's freshness check), which the
   * exact-shape checks below reject with SC2002. Fields lower IN SOURCE
   * ORDER: JS evaluates property values in source order. */
  /** The dropped-field names of the PromiseSettledResult honest subset
   * (SEMANTICS.md 46): when the literal's target type is (a union
   * containing) the lib's PromiseFulfilledResult / PromiseRejectedResult,
   * the record mapping kept only `status` — `value` and `reason` evaluate
   * for effect and are not stored. Null for every other target. */
  export function settledDropNames(L: Lowerer, tsType: ts.Type): Set<string> | null {
    let names: Set<string> | null = null;
    const parts: readonly ts.Type[] = tsType.isUnionType() ? tsType.getTypes() : [tsType];
    for (const part of parts) {
      const sym = part.getSymbol();
      if (
        !sym ||
        !L.checker.declarationsOf(sym).some(
          (d) => ts.isInterfaceDeclaration(d) && L.isStdlibFile(d.getSourceFile()),
        )
      ) {
        continue;
      }
      if (sym.name === "PromiseFulfilledResult") (names ??= new Set()).add("value");
      if (sym.name === "PromiseRejectedResult") (names ??= new Set()).add("reason");
    }
    return names;
  }

  /** `{ [KEY]: v }` where KEY is a compile-time-known string or number:
   * the key folds into an ordinary (spelled) property name — the record
   * shape is exactly what tsc computed for the literal (the late-bound
   * name IS the checker's literal type), so the fold is just spelling.
   * PURE key forms only, so skipping the key's evaluation is exact (JS
   * evaluates the key before the value; effectful expressions keep the
   * fence): any side-effect-free expression — identifiers, property
   * chains with no accessor on them (enum members, `other.name` reads),
   * literals, parenthesized/as-wrapped forms, operators over those —
   * whose checker type is ONE string or number literal (or a union whose
   * arms all spell the same name — `E1.x || E2.x` where both are 0).
   * Number keys take JS's canonical spelling (`{ [E.member]: v }` stores
   * "0" — ToPropertyKey), exactly the name tsc late-bound. Templates
   * fold structurally span by span as well (a template of literals whose
   * checker type widened still spells one string). Symbol-typed and
   * runtime-valued keys stay out. */
  export function literalComputedKey(L: Lowerer, name: ts.ComputedPropertyName): string | null {
    return foldedStringKeyOf(L, name.expression);
  }

  export function foldedStringKeyOf(L: Lowerer, expr: ts.Expression): string | null {
    if (ts.isParenthesizedExpression(expr)) return foldedStringKeyOf(L, expr.expression);
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return expr.text;
    if (ts.isTemplateExpression(expr)) {
      // Structural fold first — exact even where the checker widened the
      // template's own type; the general type-directed fold below is the
      // fallback (a template the checker DID type as one literal).
      let out = expr.head.text;
      let folded = true;
      for (const span of expr.templateSpans) {
        const part = foldedStringKeyOf(L, span.expression);
        if (part === null) {
          folded = false;
          break;
        }
        out += part + span.literal.text;
      }
      if (folded) return out;
    }
    // The general fold: a PURE expression whose checker type spells one
    // property name. An as-cast folds by its OWN checker type — that is
    // the name tsc late-bound the property under, so shape and storage
    // stay one name (the standard trust-the-checker bet); a cast that
    // WIDENS to string un-late-binds the property, its type is no literal,
    // and the fence stays.
    if (!pureKeyExpr(L, expr)) return null;
    // (A checker literal type's value crosses the tsgo bridge as UTF-8, so
    // a lone surrogate arrives as U+FFFD: such a spelling is not the
    // program's string — the runtime key path answers instead.)
    const spelled = literalKeySpellingOf(L.typeOf(expr));
    return spelled !== null && spelled.includes("�") ? null : spelled;
  }

  /** The property-name spelling of a single-literal checker type: string
   * literals directly, number literals in JS's canonical ToString spelling
   * (enum members included — their literal flags carry the value), and
   * unions whose arms all spell the SAME name (`E1.x || E2.x` — two enum
   * literal types, one value). Null for everything else. */
  function literalKeySpellingOf(t: ts.Type): string | null {
    if (t.isStringLiteralType()) return t.value;
    if (t.isNumberLiteralType()) return String(t.value);
    if (t.isUnionType()) {
      let out: string | null = null;
      for (const arm of t.getTypes()) {
        const s = arm.isStringLiteralType() ? arm.value : arm.isNumberLiteralType() ? String(arm.value) : null;
        if (s === null || (out !== null && s !== out)) return null;
        out = s;
      }
      return out;
    }
    return null;
  }

  /** True iff evaluating `expr` can have no observable effect, so a fold
   * may skip it: literals, identifier reads, property chains whose every
   * member is a plain field/enum member (an accessor anywhere on the chain
   * is a call), operators and casts over those. Calls, `new`, assignments,
   * and element accesses stay impure. A data member some literal supplies
   * with a getter (types/dual-members.ts) passes: like any member read that
   * is not a constant, it is never a proven key (provenKey, literal-key.ts),
   * so whatever takes the fold evaluates it, once, in its place. */
  function pureKeyExpr(L: Lowerer, expr: ts.Expression): boolean {
    if (ts.isParenthesizedExpression(expr) || ts.isNonNullExpression(expr)) return pureKeyExpr(L, expr.expression);
    if (ts.isAsExpression(expr) || ts.isTypeAssertion(expr)) return pureKeyExpr(L, expr.expression);
    if (ts.isIdentifier(expr)) return true;
    if (ts.isStringLiteralLike(expr) || ts.isNumericLiteral(expr)) return true;
    if (expr.kind === ts.SyntaxKind.TrueKeyword || expr.kind === ts.SyntaxKind.FalseKeyword ||
        expr.kind === ts.SyntaxKind.NullKeyword) return true;
    if (ts.isPropertyAccessExpression(expr)) {
      // A member of an `any`/`unknown` receiver (a Proxy, an accessor the
      // checker cannot see) or one with no symbol proves nothing: a cast
      // to a literal type (`p.k as "a"`) would otherwise fold its read away.
      if ((L.typeOf(expr.expression).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return false;
      const sym = L.checker.getSymbolAtLocation(expr.name);
      if (!sym || sym.flags & (ts.SymbolFlags.GetAccessor | ts.SymbolFlags.SetAccessor)) return false;
      return pureKeyExpr(L, expr.expression);
    }
    if (ts.isPrefixUnaryExpression(expr) &&
        (expr.operator === ts.SyntaxKind.MinusToken || expr.operator === ts.SyntaxKind.PlusToken ||
         expr.operator === ts.SyntaxKind.ExclamationToken || expr.operator === ts.SyntaxKind.TildeToken)) {
      return pureKeyExpr(L, expr.operand);
    }
    if (ts.isBinaryExpression(expr)) {
      const op = expr.operatorToken.kind;
      const pureOp =
        op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken ||
        (op >= ts.SyntaxKind.LessThanToken && op <= ts.SyntaxKind.CaretToken &&
          op !== ts.SyntaxKind.InstanceOfKeyword && op !== ts.SyntaxKind.InKeyword);
      return pureOp && pureKeyExpr(L, expr.left) && pureKeyExpr(L, expr.right);
    }
    if (ts.isConditionalExpression(expr)) {
      return pureKeyExpr(L, expr.condition) && pureKeyExpr(L, expr.whenTrue) && pureKeyExpr(L, expr.whenFalse);
    }
    if (ts.isTemplateExpression(expr)) return expr.templateSpans.every((s) => pureKeyExpr(L, s.expression));
    return false;
  }

  /** The own keys an object literal creates, in creation order, or null when
   * its spelling doesn't say: a spread, a computed key, or a key V8 puts
   * elsewhere (an array index) or makes no key of (`__proto__`). */
  export function spelledKeys(L: Lowerer, expr: ts.ObjectLiteralExpression): string[] | null {
    const keys = new Set<string>();
    for (const prop of expr.properties) {
      if (ts.isSpreadAssignment(prop) || ts.isComputedPropertyName(prop.name)) return null;
      const key = propNameText(L, prop.name);
      if (key === "__proto__" || /^\d+$/.test(key)) return null;
      keys.add(key); // (a repeated key keeps its first place)
    }
    return [...keys];
  }

  /** A property's field name: identifier/string-literal keys directly,
   * foldable computed keys through literalComputedKey (the syntax pass
   * fenced everything else). */
  export function propNameText(L: Lowerer, name: ts.PropertyName): string {
    if (ts.isComputedPropertyName(name)) {
      const k = literalComputedKey(L, name);
      if (k === null) throw new Error("lowerer bug: unfoldable computed key past the fence");
      return k;
    }
    // Numeric literals name their canonical string key (JS's ToPropertyKey
    // — the same name the checker gives the property symbol).
    if (ts.isNumericLiteral(name)) return String(Number(name.text));
    return (name as ts.Identifier | ts.StringLiteral).text;
  }
