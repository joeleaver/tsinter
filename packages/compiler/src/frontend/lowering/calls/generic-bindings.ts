/* Binding a generic call's type parameters: explicit type arguments,
 * inference from the arguments, keyof constraints and defaults. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrType } from "../../../ir/nodes.js";
import type { GenericFnInfo } from "./generic-instances.js";
import { typeParamOrder } from "./same-signature.js";

/** The type parameters of `info` declared with a `keyof` CONSTRAINT
   * (`K extends keyof T`) — the parameters whose bound literal is semantic
   * (the body's `o[k]` reads the named field), computed once per info from
   * the declaration's syntax. */
  export function keyofConstrainedTypeParams(info: GenericFnInfo): Set<ts.Symbol> {
    if (info.keyofTps) return info.keyofTps;
    const out = new Set<ts.Symbol>();
    info.decl.typeParameters?.forEach((tpDecl, i) => {
      const sym = info.typeParams[i];
      if (!sym || tpDecl.constraint === undefined) return;
      if (ts.isTypeOperatorNode(tpDecl.constraint) && tpDecl.constraint.operator === ts.SyntaxKind.KeyOfKeyword) {
        out.add(sym);
      }
    });
    info.keyofTps = out;
    return out;
  }

/** Type-parameter symbol → concrete IR type for one instantiation.
   * Explicit type arguments bind directly; the rest come from structurally
   * matching each DECLARED param/return type (which mentions the type
   * parameters) against the checker's INSTANTIATED one — the latter is the
   * former with the substitution applied, so the shapes are parallel by
   * construction. A type parameter left unbound only matters if the body
   * mentions it, where mapType fails and badType names the shape
   * (carrying the instantiation context).
   *
   * Explicit type arguments are written for the signature the call names: an
   * annotation's, an interface member's or an overridden method's if the
   * function stands under one. They bind by position, unless that signature is
   * known to have the function's own type parameters in another order
   * (same-signature.ts) and this lowering is to bind them so
   * (type-argument-order.ts, GH #1438). */
  export function inferTypeParamBindings(L: Lowerer, expr: ts.CallExpression,
    info: GenericFnInfo,
    rsig: ts.Signature,
    tsBindings?: Map<ts.Symbol, ts.Type>,): Map<ts.Symbol, IrType> {
    const written = (expr.typeArguments ?? []).map((a) => L.checker.getTypeFromTypeNode(a));
    const byPosition = bindTypeArguments(L, info, rsig, written, tsBindings);
    const moved = inOwnOrder(L, expr, info, rsig);
    if (moved === null || !L.typeArguments.bindsRightly(L, info, expr, byPosition)) return byPosition;
    tsBindings?.clear();
    return bindTypeArguments(L, info, rsig, moved, tsBindings);
  }

/** The type arguments of the call `expr` in the order of the function's own type
   * parameters; null if they are in it, or if that isn't known. (A call that
   * leaves some to their defaults stays as it is.) */
  export function inOwnOrder(L: Lowerer, expr: ts.CallExpression, info: GenericFnInfo, rsig: ts.Signature): ts.Type[] | null {
    if ((expr.typeArguments?.length ?? 0) < 2) return null;
    const order = writtenOrder(L, expr, info, rsig);
    if (order === null) return null;
    const written = expr.typeArguments!.map((a) => L.checker.getTypeFromTypeNode(a));
    const moved = order.map((j) => written[j]!);
    return moved.every((t, i) => t === written[i]) ? null : moved;
  }

/** For each of the function's own type parameters, which of the type arguments
   * that `expr` writes is its own; null if that isn't known. */
  function writtenOrder(L: Lowerer, expr: ts.CallExpression, info: GenericFnInfo, rsig: ts.Signature): number[] | null {
    const named = L.checker.signatureDeclaration(rsig) as ts.SignatureDeclaration | undefined;
    if (named === info.decl) return info.typeParams.map((_, i) => i);
    if (named === undefined || expr.typeArguments?.length !== info.typeParams.length) return null;
    return typeParamOrder(L.checker, info.decl, named);
  }

/** Are the type arguments of the call `expr` known to go to the right type
   * parameters, once inOwnOrder has moved them? (Inferred ones are.) */
  export function orderKnown(L: Lowerer, expr: ts.CallExpression, info: GenericFnInfo, rsig: ts.Signature): boolean {
    return expr.typeArguments === undefined || writtenOrder(L, expr, info, rsig) !== null;
  }

/** The bindings where the function's own type parameters have the type
   * arguments `types`, by position; the others are inferred. */
  function bindTypeArguments(L: Lowerer, info: GenericFnInfo, rsig: ts.Signature,
    types: readonly ts.Type[],
    tsBindings: Map<ts.Symbol, ts.Type> | undefined,): Map<ts.Symbol, IrType> {
    const bindings = new Map<ts.Symbol, IrType>();
    types.forEach((t, i) => {
      const tp = info.typeParams[i];
      if (!tp) return;
      const mapped = L.mapTypeOf(t);
      if (mapped && mapped.kind !== "void") {
        bindings.set(tp, mapped);
        tsBindings?.set(tp, t);
      }
    });
    unifySignatureBindings(L, info, rsig, bindings, tsBindings);
    bindDefaultTypeParams(L, info.typeParams, info.decl.typeParameters, bindings, tsBindings);
    return bindings;
  }

/** Type parameters still unbound after unification take their declared
   * DEFAULT (`<T = number>`), mapped — the checker already substituted the
   * default into every resolved signature, so this only fills the bindings
   * an instance body's mapType consults. */
  export function bindDefaultTypeParams(L: Lowerer, typeParams: readonly ts.Symbol[],
    typeParamDecls: readonly ts.TypeParameterDeclaration[] | undefined,
    bindings: Map<ts.Symbol, IrType>,
    tsBindings?: Map<ts.Symbol, ts.Type>,): void {
    typeParamDecls?.forEach((tpDecl, i) => {
      const tp = typeParams[i];
      if (!tp || bindings.has(tp) || !tpDecl.defaultType) return;
      const defT = L.checker.getTypeFromTypeNode(tpDecl.defaultType);
      const mapped = L.mapTypeOf(defT);
      if (mapped && mapped.kind !== "void") {
        bindings.set(tp, mapped);
        tsBindings?.set(tp, defT);
      }
    });
  }

/** The structural half of binding inference: unify the DECLARED signature
   * (whose types mention the type parameters) against a TARGET signature
   * with the substitution applied — a call's resolved signature, or the
   * completed signature a VALUE reference is pinned to (the contextual
   * type's one call signature). Mutates `bindings`; already-bound
   * parameters (explicit type arguments) win. */
  export function unifySignatureBindings(L: Lowerer, info: GenericFnInfo,
    rsig: ts.Signature,
    bindings: Map<ts.Symbol, IrType>,
    tsBindings?: Map<ts.Symbol, ts.Type>,): void {
    const tpSet = new Set(info.typeParams);

    const seen = new Set<ts.Type>(); // recursive declared types must not loop
    // The identity-keyed set cannot catch LAZILY INFINITE anonymous types
    // (`function rec<T>(x: T) { return { deeper: <U>(y: U) => rec<[T, U]>(...) }; }`
    // — every property/signature walk instantiates FRESH type objects, and
    // no Reference target exists to shortcut on), so a depth cap bounds the
    // walk. Stopping only stops INFERENCE: a type parameter left unbound
    // surfaces as an ordinary mapping diagnostic later, never a wrong
    // binding — and every practical signature binds its parameters within
    // a few levels.
    const MAX_UNIFY_DEPTH = 24;
    const unify = (declared: ts.Type, inst: ts.Type, depth = 0): void => {
      if (depth > MAX_UNIFY_DEPTH) return;
      if (declared.flags & ts.TypeFlags.TypeParameter) {
        const sym: ts.Symbol | undefined = declared.getSymbol();
        if (sym && tpSet.has(sym)) {
          // The checker type records even when an explicit type argument
          // already bound the IrType: the raw type is the SAME binding
          // pre-widening, and first-hit-wins keeps the two maps parallel.
          // A generic body FORWARDING its own parameter (`pluck`'s
          // `pick(it, key)` binds pick's K to pluck's K) resolves through
          // the enclosing instantiation's ts bindings first — the literal
          // carries through the chain.
          if (tsBindings && !tsBindings.has(sym)) {
            tsBindings.set(sym, L.typeParamTsResolver(inst) ?? inst);
          }
          if (!bindings.has(sym)) {
            const mapped = L.mapTypeOf(inst);
            if (mapped && mapped.kind !== "void") bindings.set(sym, mapped);
          }
        }
        return;
      }
      if (seen.has(declared)) return;
      seen.add(declared);
      // Optional-flavored unions (`x?: T` declares `T | undefined`): strip
      // the unit parts from both sides and unify the lone remaining pair.
      // Multi-part unions have no positional correspondence — skipped (an
      // unbound type parameter surfaces as a mapping diagnostic later).
      if (declared.isUnionType()) {
        const unitFlags = ts.TypeFlags.Undefined | ts.TypeFlags.Null;
        const dParts = declared.getTypes().filter((t) => !(t.flags & unitFlags));
        const iParts: readonly ts.Type[] = inst.isUnionType() ? inst.getTypes().filter((t) => !(t.flags & unitFlags)) : [inst];
        if (dParts.length === 1 && iParts.length === 1) unify(dParts[0]!, iParts[0]!, depth + 1);
        return;
      }
      // Instantiations of the SAME generic ALIAS (Partial<T> vs
      // Partial<Config>) unify by alias arguments: instantiation preserves
      // aliasSymbol/aliasTypeArguments, and the two argument lists are
      // parallel by construction. Without this, a mapped-type parameter
      // leaves T unbound — the declared `Partial<T>` has no resolvable
      // members for the property walk below (keyof T is unknown).
      const dAlias = declared.getAliasSymbol();
      const dAliasArgs = declared.getAliasTypeArguments();
      const iAliasArgs = inst.getAliasTypeArguments();
      if (
        dAlias &&
        dAlias === inst.getAliasSymbol() &&
        dAliasArgs.length &&
        iAliasArgs.length === dAliasArgs.length
      ) {
        dAliasArgs.forEach((da, i) => {
          const ia = iAliasArgs[i];
          if (ia) unify(da, ia, depth + 1);
        });
        return;
      }
      // References to the SAME generic (Promise<T> vs Promise<string>, or
      // any interface reference) unify by type ARGUMENTS only. Walking
      // members instead diverges: a self-referential member like Promise's
      // `then<U>(...): Promise<U>` instantiates a FRESH type object on
      // every property read, so an identity-keyed visited set never trips.
      const dRef = declared as ts.TypeReference;
      const iRef = inst as ts.TypeReference;
      if (
        declared.flags & ts.TypeFlags.Object &&
        inst.flags & ts.TypeFlags.Object &&
        (declared as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference &&
        (inst as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference &&
        dRef.getTarget() === iRef.getTarget()
      ) {
        const dArgs = L.checker.getTypeArguments(dRef);
        const iArgs = L.checker.getTypeArguments(iRef);
        dArgs.forEach((da, i) => {
          const ia = iArgs[i];
          if (ia) unify(da, ia, depth + 1);
        });
        return;
      }
      if (L.checker.isArrayType(declared) && L.checker.isArrayType(inst)) {
        const dElem = L.checker.getTypeArguments(declared as ts.TypeReference)[0];
        const iElem = L.checker.getTypeArguments(inst as ts.TypeReference)[0];
        if (dElem && iElem) unify(dElem, iElem, depth + 1);
        return;
      }
      const dSigs = L.checker.getCallSignatures(declared);
      const iSigs = L.checker.getCallSignatures(inst);
      if (dSigs.length === 1 && iSigs.length === 1) {
        const ds = dSigs[0]!;
        const is = iSigs[0]!;
        ds.getParameters().forEach((dp, i) => {
          const ip = is.getParameters()[i];
          if (ip) unify(L.checker.getTypeOfSymbol(dp), L.checker.getTypeOfSymbol(ip), depth + 1);
        });
        unify(L.checker.getReturnTypeOfSignature(ds), L.checker.getReturnTypeOfSignature(is), depth + 1);
        return;
      }
      if (declared.flags & ts.TypeFlags.Object) {
        for (const dp of L.checker.getPropertiesOfType(declared)) {
          const ip = L.checker.getPropertyOfType(inst, dp.name);
          if (ip) unify(L.checker.getTypeOfSymbol(dp), L.checker.getTypeOfSymbol(ip), depth + 1);
        }
      }
    };

    const declSig = L.checker.getSignatureFromDeclaration(info.decl);
    if (declSig) {
      declSig.getParameters().forEach((dp, i) => {
        const ip = rsig.getParameters()[i];
        if (ip) unify(L.checker.getTypeOfSymbol(dp), L.checker.getTypeOfSymbol(ip));
      });
      unify(
        L.checker.getReturnTypeOfSignature(declSig),
        L.checker.getReturnTypeOfSignature(rsig),
      );
    }
  }
