/* What a module global's binding and initializer allow collectGlobals to
 * register: the bindings that own a global, scalar `module.exports =` values,
 * untyped container `new`s, initializers a dyn global can hold, array-preserving
 * calls, and frozen JavaScript globals. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { objectStaticMember } from "../../types/static-alias.js";
import { isJsSourceFile } from "../../program.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { dynFallbackType } from "../binding-types.js";

/** A scalar-literal expression a single-value `module.exports =` can carry
 * without any declaration to alias to: string/number/boolean literals,
 * substitution-free templates, and negated numbers. */
/** True when a module-scope variable or class declaration of `sf` binds
 * `name` — the bindings that own a `%g.<tag><name>` global. */
export function topLevelBindsName(sf: ts.SourceFile, name: string): boolean {
  for (const s of sf.statements) {
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        if (boundIdentifiersOf(d.name).some((id) => id.text === name)) return true;
      }
    } else if (ts.isClassDeclaration(s) && s.name?.text === name) {
      return true;
    }
  }
  return false;
}

export function cjsScalarLiteral(e: ts.Expression): boolean {
  if (ts.isNumericLiteral(e) || ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return true;
  return (
    ts.isPrefixUnaryExpression(e) &&
    e.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(e.operand)
  );
}

/** True when a JS file-scope declaration's initializer provably LOWERS to
 * a checked-dynamic (or unit) value, so a DYN module global can hold it:
 * no initializer, a unit literal, or a checker-`any` call/member/
 * identifier read (any-typed operations lower through the checked-dynamic tree in JS).
 * `new` expressions stay OUT even when checker-any (`new Anon.Sub()` over
 * an expando class member constructs a TYPED instance — corpus 2032), as
 * does everything else (object/array literals have their own rules;
 * typed-but-unmappable initializers keep the %init-local adoption). */
/** GH #183/#185: an untyped `new Map()` / `new WeakMap()` / `new WeakSet()`
 * (no arguments, the standard library's class): the dynamic container
 * object classes/new-collections.ts builds. */
export function untypedContainerNew(L: Lowerer, init: ts.Expression | undefined): boolean {
  if (init === undefined) return false;
  let e: ts.Expression = init;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (!ts.isNewExpression(e) || !ts.isIdentifier(e.expression) || (e.arguments?.length ?? 0) !== 0 || e.typeArguments !== undefined) return false;
  const name = e.expression.text;
  if (name !== "Map" && name !== "WeakMap" && name !== "WeakSet") return false;
  const sym = L.resolveValueSymbol(e.expression);
  if (!sym || !L.isStdlibSymbol(sym)) return false;
  // Only where the value lowers as the container object: the type does
  // not map (an annotated or contextually typed one keeps its typed Map).
  return L.mapTypeOf(L.typeOf(e)) === null && (() => {
    const ctx = L.checker.getContextualType(e);
    return !ctx || L.mapTypeOf(ctx) === null;
  })();
}

export function jsDynHoldableInitializer(L: Lowerer, init: ts.Expression | undefined): boolean {
  if (init === undefined) return true;
  let e: ts.Expression = init;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (e.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isIdentifier(e) && e.text === "undefined") return true;
  if (
    (ts.isCallExpression(e) || ts.isPropertyAccessExpression(e) || ts.isIdentifier(e)) &&
    (L.typeOf(e).flags & ts.TypeFlags.Any) !== 0
  ) {
    return true;
  }
  // A CALL whose inferred type has no static mapping and whose residue
  // falls to the checked-dynamic kind (`const exec = common.mustCall(() =>
  // ... exec ...)` — the wrapper's rest-args type is not checker-`any`,
  // but the VALUE lowers through the checked-dynamic tree the same way): registering the
  // dyn global BEFORE the initializer lowers is what lets the callback
  // capture the binding itself — the Node-suite self-referential-const
  // idiom. Non-dyn residues (pure single-signature function types, typed
  // arrays) keep their static stories.
  if (ts.isCallExpression(e)) {
    const t = L.typeOf(e);
    if (L.jsUnmapped(t) && dynFallbackType(L, e, t)?.kind === "dyn") return true;
  }
  return false;
}

/** True iff this initializer's VALUE is a jsval-element array from a
   * module global already registered as one (the evolving-`any` binding
   * under --dynamic): the global itself, or a receiver-TYPE-PRESERVING
   * array-method call chain over it (filter/slice/splice/concat — each
   * answers the receiver's own array type). Registration runs in source
   * order, so the root's global — declared above, TDZ-guaranteed — is
   * already in the table. */
  export function handleArrayPreservingCall(L: Lowerer, e: ts.Expression): boolean {
    const PRESERVING = new Set(["filter", "slice", "splice", "concat"]);
    let cur = e;
    for (;;) {
      while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
      if (
        ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression) &&
        PRESERVING.has(cur.expression.name.text)
      ) {
        cur = cur.expression.expression;
        continue;
      }
      break;
    }
    if (!ts.isIdentifier(cur)) return false;
    const sym = L.checker.getSymbolAtLocation(cur);
    const g = sym ? L.globalsBySymbol.get(sym) : undefined;
    return g?.type.kind === "jsval";
  }

/** A JavaScript module-scope binding initialized by `Object.freeze(…)` (or
 * seal / preventExtensions) — zod's `export const NEVER =
 * Object.freeze({ status: "aborted" })`, a sentinel compared by identity:
 * its global holds the dynamic object from the first pass (the object
 * itself, frozen, one identity), as the dynamic arm would after S125 (c)
 * refused its checked copy. TypeScript reads see that object. */
export function jsFrozenGlobal(L: Lowerer, sf: ts.SourceFile, decl: ts.VariableDeclaration): boolean {
  if (!isJsSourceFile(sf) || !ts.isIdentifier(decl.name) || decl.initializer === undefined) return false;
  let init: ts.Expression = decl.initializer;
  while (ts.isParenthesizedExpression(init)) init = init.expression;
  if (!ts.isCallExpression(init) || init.arguments.length !== 1) return false;
  const member = objectStaticMember(L.staticAliases, init, (e) => ts.isIdentifier(e) && e.text === "Object");
  return member !== null && ["freeze", "seal", "preventExtensions"].includes(member);
}
