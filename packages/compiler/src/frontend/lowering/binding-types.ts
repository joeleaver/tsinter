/* A binding's storage where the checker's type has no plain static
 * mapping: the checked-dynamic fallback (dynFallbackType) and its
 * function-shape arms, `never` residue in JavaScript and TypeScript
 * sources, JSDoc mixed object unions, island handles held from import()
 * and unchecked overloads, the dyn undefined a binding starts as, the
 * checked-dynamic array-pattern gate, and exact crossings into the dyn
 * rest array. */
import * as ts from "../ts7/adapter.js";
import { viewableClass } from "./class-views.js";
import { type IrExpr, type IrType, type SrcLoc, DYN, isUnitType, JSVAL, RUNTIME_ERROR_CLASSES, UNDEFINED_T, VOID, RUNTIME_EMITTER_CLASS, RUNTIME_STREAM_CLASSES } from "../../ir/nodes.js";
import { isJsSourceFile } from "../program.js";
import { bodyReadsArguments } from "./calls/lambdas.js";
import type { Lowerer } from "./lowerer.js";

/** An await or a call, under parentheses, casts and non-null
 * assertions (lowerVarDecl's one-world handle-rescue gate). */
export function isProducerInit(e: ts.Expression): boolean {
  let cur = e;
  while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isTypeAssertion(cur) || ts.isNonNullExpression(cur)) cur = cur.expression;
  return ts.isAwaitExpression(cur) || ts.isCallExpression(cur);
}

/** The island-handle type a `import(...)` initializer gives a binding
 * whose DECLARED type has no static mapping (`Promise<typeof
 * import("./m")>` — module-namespace types don't map): the direct form
 * holds the static promise-of-handle, the awaited form holds the handle
 * itself. Null for every other initializer shape. */
export function importCallHandleType(expr: ts.Expression | undefined): IrType | null {
  if (!expr) return null;
  let e = expr;
  let awaited = false;
  for (;;) {
    if (ts.isParenthesizedExpression(e)) {
      e = e.expression;
    } else if (ts.isAwaitExpression(e)) {
      awaited = true;
      e = e.expression;
    } else {
      break;
    }
  }
  if (ts.isCallExpression(e) && e.expression.kind === ts.SyntaxKind.ImportKeyword) {
    return awaited ? JSVAL : { kind: "promise", inner: JSVAL };
  }
  return null;
}

/** True when `expr` is a call that resolved to an overload SIGNATURE of a
 * source-implemented function whose implementation returns an island value
 * (`any` under --dynamic): tsc never checks overload return types against
 * the body — only the implementation signature is checked — so the
 * overload's return is an unverifiable claim about an island value. The
 * binding stores the HANDLE instead of trap-extracting the claimed type
 * (reconcileOverloadReturn keeps the call jsval by the same rule), and
 * uses dispatch to engine ops — exactly the value Node's binding holds.
 * Ambient (.d.ts) declarations never reach this: they have no compiled
 * implementation, so their calls lower through the island/builtin paths
 * whose validated exits keep the checker-trust trap. */
export function uncheckedOverloadHandleCall(L: Lowerer, expr: ts.Expression | undefined): boolean {
  if (!L.dynamic || !expr) return false;
  let e = expr;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  // Tagged templates are calls too (tag(strings, ...values)) and resolve
  // overload sets the same way — foo1`${1}` against a TemplateStringsArray
  // overload of an any-returning implementation stores the handle.
  if (!ts.isCallExpression(e) && !ts.isTaggedTemplateExpression(e)) return false;
  const rsig = L.checker.getResolvedSignature(e);
  const rdecl = rsig ? L.checker.signatureDeclaration(rsig) : undefined;
  if (!rsig || !rdecl) return false;
  if (!(ts.isFunctionDeclaration(rdecl) || ts.isMethodDeclaration(rdecl)) || rdecl.body) return false;
  const name = rdecl.name;
  const symbol = name ? L.checker.getSymbolAtLocation(name) : undefined;
  if (!symbol) return false;
  const impl = L.checker
    .declarationsOf(symbol)
    .find((d) => (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) && (d as ts.FunctionDeclaration).body !== undefined);
  if (!impl) return false;
  const implSig = L.checker.getSignatureFromDeclaration(impl);
  if (!implSig) return false;
  return L.mapTypeOf(L.checker.getReturnTypeOfSignature(implSig))?.kind === "jsval";
}

/** The JavaScript declaration fallback for unmappable binding types (see
 * irTypeOf): `any` and every other inference residue is the checked-
 * dynamic 'unknown' kind, and array types keep their array-ness with the
 * fallback applied to the ELEMENT (any[]/never[] evolving arrays become
 * unknown[], so length/push/index still lower). Null for TypeScript
 * files and for void (no value exists to represent). */
/** A JS-file type carrying `never[]` (or a never element) ANYWHERE in its
 * array/tuple/union structure: tsc's inference residue for evolving and
 * information-free shapes — the bare `const gb = []` (never[]), the mixed
 * command tuple `['pwd', []]` ((string | never[])[]). never's f64
 * representation (mapType's uninhabited stance, sound for genuinely dead
 * TS reads) must not capture these VALUES — a later dyn push would
 * dynCheck strings into a number array, a union arm would re-tag as
 * number[] and fence. Callers treat a tainted type as unmappable so the
 * checked-dynamic fallbacks apply, the pre-never-mapping behavior. Bare
 * `never` at the ROOT stays out (`for (const v of [])`'s loop var — the
 * dead read the f64 mapping is FOR). */
export function neverTaintedJsType(L: Lowerer, node: ts.Node, t: ts.Type): boolean {
  if (!isJsSourceFile(node.getSourceFile())) return false;
  const walk = (x: ts.Type, depth: number): boolean => {
    if (depth === 0) return false;
    if (x.isUnionType()) return x.getTypes().some((a) => walk(a, depth - 1));
    if (L.checker.isArrayType(x) || L.checker.isTupleType(x)) {
      return L.checker
        .getTypeArguments(x as ts.TypeReference)
        .some((a) => (a.flags & ts.TypeFlags.Never) !== 0 || walk(a, depth - 1));
    }
    return false;
  };
  return walk(t, 4);
}

/** S128 (zod's `export declare const NEVER: never`): a read of a binding
 * that declarations type `never` while an implementation gives it a value
 * (a compiled package's sentinel object) holds that value — the dynamic
 * object itself — not never's f64 dead-read slot: comparing it, printing it
 * or handing it on reads Node's object. */
export function neverDeclaredRead(L: Lowerer, node: ts.Node, t: ts.Type): boolean {
  if ((t.flags & ts.TypeFlags.Never) === 0 || !L.sharedDynamic || L.engine) return false;
  const name = ts.isIdentifier(node) ? node : ts.isPropertyAccessExpression(node) ? node.name : null;
  if (name === null) return false;
  let sym = L.checker.getSymbolAtLocation(name);
  if (sym === undefined) return false;
  if ((sym.flags & ts.SymbolFlags.Alias) !== 0) sym = L.checker.getAliasedSymbol(sym);
  // (the binding the read resolves to is the implementation's — a compiled
  // package's JavaScript `const` with a value — while the checker spells
  // the declarations' `never`)
  return [...L.checker.rawDeclarationsOf(sym), ...L.checker.declarationsOf(sym)].some((d) =>
    ts.isVariableDeclaration(d) && d.initializer !== undefined && isJsSourceFile(d.getSourceFile()));
}

/** GH #236: the TypeScript twin of neverTaintedJsType, for BINDINGS on the
 * dynamic tier. `Object.entries(o)` over an `object` with no index
 * signature (an `unknown` narrowed by `typeof o === "object"`) infers its
 * element `[string, never]`, so the callback in
 * `Object.entries(o).map(([k, v]) => …)` gets a pattern parameter typed
 * `[string, never]` and a `v` typed `never`. The values are whatever the
 * object holds, and never's f64 mapping would fence the first one that is
 * not a number. A parameter or destructured binding whose type carries
 * `never` inside an array or tuple, or a destructured element typed `never`
 * itself, holds the dynamic value instead. Bare `never` on a plain binding
 * keeps the f64 mapping (a dead read). Only where `any` maps to the
 * dynamic value (TypeScript sources on the dynamic tier). */
export function neverResidueTsBinding(L: Lowerer, node: ts.Node, t: ts.Type): boolean {
  if (isJsSourceFile(node.getSourceFile()) || !L.typeCtx.dynamic) return false;
  const p = node.parent;
  const isPattern = ts.isArrayBindingPattern(node) || ts.isObjectBindingPattern(node);
  const inElement = ts.isIdentifier(node) && p !== undefined && ts.isBindingElement(p) && p.name === node;
  const isParamName = ts.isIdentifier(node) && p !== undefined && ts.isParameter(p) && p.name === node;
  // `e[1]` over such a tuple (`Object.entries(o).map((e) => e[1])`): the
  // element read is typed `never` and holds whatever the object held.
  const residueRead = ts.isElementAccessExpression(node) && (t.flags & ts.TypeFlags.Never) !== 0;
  if (!isPattern && !inElement && !isParamName && !residueRead) return false;
  if (inElement && (t.flags & ts.TypeFlags.Never) !== 0) return true;
  // A function literal's parameter typed `never` by its context:
  // `Object.values(o).map((v) => typeof v)` (Object.values over such an
  // object infers `never[]`). Folding `typeof v` to "number" would be a
  // silent divergence; the parameter holds the dynamic argument.
  if (isParamName && (t.flags & ts.TypeFlags.Never) !== 0 && (p as ts.ParameterDeclaration).type === undefined &&
      (ts.isArrowFunction(p!.parent) || ts.isFunctionExpression(p!.parent))) {
    return true;
  }
  const walk = (x: ts.Type, depth: number): boolean => {
    if (depth === 0) return false;
    if (x.isUnionType()) return x.getTypes().some((a) => walk(a, depth - 1));
    if (L.checker.isArrayType(x) || L.checker.isTupleType(x)) {
      return L.checker
        .getTypeArguments(x as ts.TypeReference)
        .some((a) => (a.flags & ts.TypeFlags.Never) !== 0 || walk(a, depth - 1));
    }
    return false;
  };
  if (residueRead) return walk(L.checker.getTypeAtLocation((node as ts.ElementAccessExpression).expression), 4);
  return walk(t, 4);
}

/** The dyn undefined value — what an uninitialized checked-dynamic
 * binding holds (JS: declared bindings read `undefined` before any
 * assignment). A NULL dyn slot is a trap, never a value, so every dyn
 * binding that is READABLE before its first assignment must start here:
 * `let x;` declarations, hoisted `var`s (function and module scope,
 * forward captures included), and the implicit-return completion
 * (calls/signatures.ts's own copy of this pattern predates the helper). */
export function dynUndefinedExpr(loc: SrcLoc): IrExpr {
  return {
    kind: "dynFrom",
    value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
    type: DYN,
    loc,
  };
}

/** An array pattern the checked-dynamic pattern arm lowers whole in a
 * TypeScript source: identifiers (with or without defaults), holes and
 * nested array patterns of the same — no rest element, no object pattern. */
export function dynArmPattern(p: ts.ArrayBindingPattern): boolean {
  return p.elements.every((el) => {
    if (ts.isOmittedExpression(el)) return true;
    if (el.dotDotDotToken) return false;
    const n = el.name;
    return n !== undefined && (ts.isIdentifier(n) || (ts.isArrayBindingPattern(n) && dynArmPattern(n)));
  });
}

/** SEMANTICS.md S014's U1b amendment (the JSDoc-union rule): in a
 * JavaScript source on the one-world lanes, a type that maps to a UNION
 * mixing a program-class or Promise arm with any other arm is no storage
 * — the checked-dynamic value holds it (dynFallbackType answers). Such
 * unions come from JSDoc and declared surfaces (commander's
 * `@return {(Promise|undefined)}`, `string|Command` getter-setters,
 * `Command | null` fields); the value is the same object either way, and
 * every use then consults it at run time. */
export function jsMixedObjectUnion(L: Lowerer, node: ts.Node, t: IrType | null): boolean {
  if (t === null || !L.sharedDynamic || L.engine || !isJsSourceFile(node.getSourceFile())) return false;
  return containsJsMixedUnion(L, t, 0);
}

/** The rule's union test, through the containers a JavaScript value
 * carries such a union in: an array's elements (`[cmd.name()]`), a
 * function's parameters and result (`function () { return p ?? undefined }`). */
function containsJsMixedUnion(L: Lowerer, t: IrType, depth: number): boolean {
  if (depth > 4) return false;
  if (t.kind === "array") return containsJsMixedUnion(L, t.elem, depth + 1);
  if (t.kind === "func") return t.params.some((p) => containsJsMixedUnion(L, p, depth + 1)) || containsJsMixedUnion(L, t.ret, depth + 1);
  if (t.kind !== "union") return false;
  const arms = L.unions.get(t.unionId)?.arms ?? [];
  // A program class arm: a viewable class, or (while classes are still
  // being collected — method signatures map mid-collection) any class the
  // runtime does not provide. Runtime classes (errors, emitters, streams)
  // keep their own dynamic crossings.
  const programClass = (a: IrType): boolean => {
    if (a.kind !== "object") return false;
    const info = L.classes.get(a.className);
    if (info !== undefined) return viewableClass(L, a) !== null;
    return a.className !== RUNTIME_EMITTER_CLASS && !RUNTIME_ERROR_CLASSES.has(a.className) && !RUNTIME_STREAM_CLASSES.has(a.className);
  };
  if (arms.length < 2) return false;
  // A Promise arm beside anything (`Promise | undefined`), or a class arm
  // beside a NON-unit arm (`string | Command`). A class beside only
  // undefined/null (an array `find` result, an optional field) keeps its
  // typed union: its arms are told apart by the unit tag.
  if (arms.some((a) => a.kind === "promise")) return true;
  return arms.some(programClass) && arms.some((a) => !programClass(a) && !isUnitType(a));
}

/** The checked-dynamic declaration fallback for unmappable binding types
 * (see irTypeOf), two gates over one story:
 *
 * JAVASCRIPT files: `any` and every other inference residue is the
 * checked-dynamic 'unknown' kind, and array types keep their array-ness
 * with the fallback applied to the ELEMENT (any[]/never[] evolving arrays
 * become unknown[], so length/push/index still lower).
 *
 * TYPESCRIPT files: genuine checker-`any` residue ONLY — a bare `any`
 * binding (`flags & Any`), or a single-call-signature function type whose
 * only unmappable pieces are `any` (`(value: any) => value is string` —
 * the arrow the binding holds lowers those params to dyn, so the binding
 * keeps its func-ness with the same per-piece fallback). The honest
 * static subset of `any` is a binding whose VALUES are dyn-representable:
 * the binding is 'unknown' storage with the boundary conversions
 * coerceToExpected already applies (dynFrom into the slot, validated
 * dynCheck out) and per-site SC2011 fences for the operations the checked-dynamic tree
 * cannot carry JS-exactly (the island still lifts those). Every OTHER
 * unmappable TS type keeps its own diagnostic — annotations exist there,
 * and the fence names the real blocker. `--dynamic` builds never reach
 * this fallback for `any` (mapType answers jsval first).
 *
 * Null for void (no value exists to represent). */
export function dynFallbackType(L: Lowerer, node: ts.Node, t: ts.Type): IrType | null {
  if (t.flags & ts.TypeFlags.Void) return null;
  if (!isJsSourceFile(node.getSourceFile())) {
    if (t.flags & ts.TypeFlags.Any) return DYN;
    // TS single-call-signature function types: per-piece fallback, but
    // ONLY `any` pieces fall to dyn — any other unmappable piece keeps
    // the whole type's own fence.
    return anyPiecedFuncType(L, node, t);
  }
  if (L.checker.isArrayType(t)) {
    const elem = L.checker.getTypeArguments(t as ts.TypeReference)[0];
    const elemTainted =
      elem !== undefined &&
      ((elem.flags & ts.TypeFlags.Never) !== 0 || neverTaintedJsType(L, node, elem));
    const mappedElem = elem !== undefined && !elemTainted && !L.jsUnmapped(elem) ? L.mapTypeOf(elem) : null;
    // A mappable element keeps the static array; an unmappable one makes
    // the WHOLE value dyn (the checked-dynamic tree has real arrays — length/index/push
    // read through the keyed-dyn paths; dyn-element STATIC arrays have no
    // backend representation).
    if (mappedElem) return { kind: "array", elem: mappedElem };
  }
  // A PURE single-call-signature type (an implicit-any JS function —
  // `exports.check = function (certs) {...}`, common/tls's shape): keep
  // its func-ness like arrays keep array-ness, with the fallback applied
  // per PIECE — unmappable params/returns become the checked-dynamic
  // kind, so direct calls stay static calls and value uses cross the
  // boundary by boxing (canBoxFuncIntoDyn). Generics, rest params,
  // construct signatures, overloads, and function-with-properties shapes
  // stay out (the whole value falls to dyn below, where every reached
  // use meets its own fence or boxes as-is).
  const sig = pureSingleCallSignatureOf(L, t);
  if (sig) {
    const params = sig.getParameters().map((p): IrType => {
      const pt = L.checker.getTypeOfSymbolAtLocation(p, node);
      const mapped = L.mapTypeOf(pt);
      if (mapped === null) return DYN;
      // An optional/defaulted param's ABI slot is the undefined-armed
      // union, exactly as mapType's completed signature spells it (the
      // function's own collected signature agrees).
      const decl = L.checker.valueDeclarationOf(p);
      const optional = decl !== undefined && ts.isParameter(decl) && (decl.questionToken !== undefined || decl.initializer !== undefined);
      return optional && mapped.kind !== "dyn" && mapped.kind !== "jsval" ? (L.withUndefinedArm(mapped) ?? DYN) : mapped;
    });
    const retT = L.checker.getReturnTypeOfSignature(sig);
    const ret: IrType =
      retT.flags & ts.TypeFlags.Void ? VOID : L.mapTypeOf(retT) ?? DYN;
    return { kind: "func", params, ret };
  }
  // A JavaScript binding on the one-world lanes without the engine keeps
  // the JS lane's checked-dynamic storage (U1b): the same $dyn value the
  // island type names, held where every use takes the JS-exact arms.
  if (L.sharedDynamic && !L.engine) return DYN;
  return L.sharedDynamic ? JSVAL : DYN;
}

/** The one call signature of a PURE function type — single signature, no
 * properties, no construct signatures, no type parameters, no rest params
 * (declared or synthesized from an `arguments` read). Null for every
 * other shape. The structural gate both dynFallbackType arms share. */
function pureSingleCallSignatureOf(L: Lowerer, t: ts.Type): ts.Signature | null {
  if (!(t.flags & ts.TypeFlags.Object)) return null;
  const sigs = L.checker.getCallSignatures(t);
  if (
    sigs.length === 1 &&
    L.checker.getPropertiesOfType(t).length === 0 &&
    L.checker.getConstructSignatures(t).length === 0 &&
    sigs[0]!.getTypeParameters().length === 0 &&
    sigs[0]!.getParameters().every(
      (p) => {
        const pDecl = L.checker.valueDeclarationOf(p);
        return !pDecl || !ts.isParameter(pDecl) || pDecl.dotDotDotToken === undefined;
      },
    ) &&
    // A SYNTHESIZED rest param (tsc's `arguments` inference — no
    // valueDeclaration to carry the dotDotDot): param-count mismatch
    // against the signature's declaration; the whole value stays dyn.
    (() => {
      const sigDecl = L.checker.signatureDeclaration(sigs[0]!);
      const declParams = sigDecl !== undefined && ts.isFunctionLike(sigDecl) ? sigDecl.parameters : undefined;
      if (declParams !== undefined && declParams.length !== sigs[0]!.getParameters().length) return false;
      // tsgo never synthesizes the `arguments` pseudo-rest into the
      // inferred signature (5.9.3 did — the count mismatch above was the
      // whole detector there), so ask the declaration's body directly.
      return !(sigDecl !== undefined && ts.isFunctionLike(sigDecl) && bodyReadsArguments(sigDecl as { body?: ts.Node }));
    })()
  ) {
    return sigs[0]!;
  }
  return null;
}

/** The TS arm's function-shape fallback: a pure single-call-signature
 * type whose only UNMAPPABLE pieces are `any`-flavored keeps its
 * func-ness with those pieces as dyn (`(value: any) => value is string`
 * — the arrow the binding holds lowers its params through the same
 * irTypeOf fallback, so the binding type and the closure type agree).
 * A piece that fails to map for any other reason answers null — the
 * whole type keeps its own diagnostic. */
function anyPiecedFuncType(L: Lowerer, node: ts.Node, t: ts.Type): IrType | null {
  const sig = pureSingleCallSignatureOf(L, t);
  if (!sig) return null;
  const params: IrType[] = [];
  for (const p of sig.getParameters()) {
    const pt = L.checker.getTypeOfSymbolAtLocation(p, node);
    const mapped = L.mapTypeOf(pt) ?? (pt.flags & ts.TypeFlags.Any ? DYN : null);
    if (!mapped || mapped.kind === "void") return null;
    params.push(mapped);
  }
  const retT = L.checker.getReturnTypeOfSignature(sig);
  const ret: IrType | null =
    retT.flags & (ts.TypeFlags.Void | ts.TypeFlags.Never) ? VOID
    : L.mapTypeOf(retT) ?? (retT.flags & ts.TypeFlags.Any ? DYN : null);
  if (!ret) return null;
  return { kind: "func", params, ret };
}

/** A value whose crossing into the dyn rest array is exact: a scalar
 * (number, string, boolean) or a union of scalars and units — copying it
 * is unobservable — or a value already dyn (it crosses by reference).
 * Composites (arrays, records, objects, ...) cross as
 * copies (S014). */
export function isPrimitiveArgType(L: Lowerer, t: IrType): boolean {
  if (t.kind === "f64" || t.kind === "string" || t.kind === "bool" || t.kind === "dyn" || isUnitType(t)) return true;
  // One world (U1b): the island value IS the $dyn value — by reference.
  if (L.sharedDynamic && t.kind === "jsval") return true;
  if (t.kind === "union") {
    return L.unions.get(t.unionId)?.arms.every((a) => a.kind === "f64" || a.kind === "string" || a.kind === "bool" || isUnitType(a)) ?? false;
  }
  return false;
}
