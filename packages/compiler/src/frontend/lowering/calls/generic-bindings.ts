/* Binding a generic call's type parameters: explicit type arguments,
 * inference from the arguments, keyof constraints and defaults. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrType } from "../../../ir/nodes.js";
import type { GenericFnInfo } from "./generic-instances.js";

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
   * Explicit type arguments bind first; the rest come from structurally
   * matching each DECLARED param/return type (which mentions the type
   * parameters) against the checker's INSTANTIATED one — the latter is the
   * former with the substitution applied, so the shapes are parallel by
   * construction. A type parameter left unbound only matters if the body
   * mentions it, where mapType fails and badType names the shape
   * (carrying the instantiation context).
   *
   * Explicit type arguments bind by position, unless that is wrong
   * (typeArgumentSources) and this lowering is to bind them rightly
   * (type-argument-order.ts, GH #1438). */
  export function inferTypeParamBindings(L: Lowerer, expr: ts.CallExpression,
    info: GenericFnInfo,
    rsig: ts.Signature,
    tsBindings?: Map<ts.Symbol, ts.Type>,): Map<ts.Symbol, IrType> {
    const args = expr.typeArguments;
    const byPosition = bindTypeArguments(L, info, rsig, args, info.typeParams.map((_, i) => i), tsBindings);
    if (args === undefined) return byPosition;
    const from = typeArgumentSources(L, info, rsig);
    if (from.every((j, i) => j === i || sameArgument(L, args[i], j === null ? undefined : args[j]))) return byPosition;
    if (!L.typeArguments.bindsRightly(L, info, byPosition)) return byPosition;
    tsBindings?.clear();
    return bindTypeArguments(L, info, rsig, args, from, tsBindings);
  }

/** Are two type arguments of a call written, and one type? */
  function sameArgument(L: Lowerer, a: ts.TypeNode | undefined, b: ts.TypeNode | undefined): boolean {
    return a !== undefined && b !== undefined && L.checker.getTypeFromTypeNode(a) === L.checker.getTypeFromTypeNode(b);
  }

/** The bindings where own type parameter `i` takes the type argument
   * `from[i]`, or none (null). */
  function bindTypeArguments(L: Lowerer, info: GenericFnInfo, rsig: ts.Signature,
    args: readonly ts.TypeNode[] | undefined,
    from: readonly (number | null)[],
    tsBindings: Map<ts.Symbol, ts.Type> | undefined,): Map<ts.Symbol, IrType> {
    const bindings = new Map<ts.Symbol, IrType>();
    const bind = (i: number, ta: ts.TypeNode | undefined): void => {
      const tp = info.typeParams[i];
      if (!tp || !ta) return;
      const taT = L.checker.getTypeFromTypeNode(ta);
      const mapped = L.mapTypeOf(taT);
      if (mapped && mapped.kind !== "void") {
        bindings.set(tp, mapped);
        tsBindings?.set(tp, taT);
      }
    };
    if (args !== undefined) from.forEach((j, i) => {
      if (j !== null) bind(i, args[j]);
    });
    unifySignatureBindings(L, info, rsig, bindings, tsBindings);
    // A parameter that no written argument belongs to, and that the walk above
    // did not find: the wider walk, then its own position. (None where each
    // takes its position.)
    const open = info.typeParams.filter((tp, i) => !bindings.has(tp) && (from[i] === null || (from[i] !== i && args?.[from[i]!] === undefined)));
    if (open.length > 0) {
      unifySignatureBindings(L, info, rsig, bindings, tsBindings, true);
      for (const tp of open) {
        const i = info.typeParams.indexOf(tp);
        if (!bindings.has(tp)) bind(i, args?.[i]);
      }
    }
    bindDefaultTypeParams(L, info.typeParams, info.decl.typeParameters, bindings, tsBindings);
    return bindings;
  }

/** For each of the function's own type parameters, the index of the call's
   * type argument that belongs to it, or null if none does and the resolved
   * signature tells its type.
   *
   * Type arguments are written for the signature the call names. That is an
   * annotation's, an interface member's or an overridden method's if the
   * function stands under one, and it may have another order or number of type
   * parameters. So the two DECLARED signatures are matched: `<X, Y>(a: Y, b:
   * X)` under `<A, B>(a: A, b: B)` gives Y the first argument and X the
   * second. What a parameter meets there decides:
   *   - its namesake by position, among others: that one;
   *   - another type parameter, alone or in a union or an intersection with
   *     other types (`B | undefined`, `NonNullable<B>`): that one's argument;
   *   - only another type (`Ctor<X>` under `Ctor<C>`): no argument, unless its
   *     namesake stands in the same value parameter and is nobody else's
   *     (`X` under `A[]`): that one, as ever;
   *   - nothing, though both signatures mention exactly one such parameter:
   *     they belong together;
   *   - nothing else: its position. TypeScript relates such a parameter to
   *     none of the signature's, so no argument is the right one. */
  function typeArgumentSources(L: Lowerer, info: GenericFnInfo, rsig: ts.Signature): (number | null)[] {
    const position = info.typeParams.map((_, i) => i);
    const named = L.checker.signatureDeclaration(rsig) as ts.SignatureDeclaration | undefined;
    if (named === undefined || named === info.decl || info.decl.typeParameters === undefined) return position;
    const theirSig = L.checker.getSignatureFromDeclaration(named);
    const theirs = (theirSig?.getTypeParameters() ?? []).map((t) => t.getSymbol());
    if (theirSig === undefined || theirs.length === 0) return position;
    const met = new Map<ts.Symbol, { at: number; param: number }[]>();
    matchSignature(L, info, theirSig, (tp, t, param) => {
      const parts = t.isUnionType() || t.isIntersectionType() ? t.getTypes() : [t];
      const among = parts.map((p) => (p.isTypeParameter() ? theirs.indexOf(p.getSymbol()) : -1)).filter((j) => j >= 0);
      const at = among.length === 1 ? among[0]! : -1;
      // `unknown` and a result's type only bound the parameter.
      if (at < 0 && (param < 0 || t.flags & (ts.TypeFlags.AnyOrUnknown | ts.TypeFlags.Void | ts.TypeFlags.Never))) return;
      met.set(tp, [...(met.get(tp) ?? []), { at, param }]);
    }, true);
    const taken = new Set([...met.values()].flat().map((m) => m.at));
    const ownLeft = position.filter((i) => !met.has(info.typeParams[i]!) && mentions(L, [...info.decl.parameters, info.decl], info.typeParams[i]));
    const theirLeft = theirs.flatMap((tp, j) => (!taken.has(j) && mentions(L, [...named.parameters, named], tp) ? [j] : []));
    return position.map((i) => {
      const at = met.get(info.typeParams[i]!);
      if (at !== undefined) {
        const first = at[0]!;
        if (at.some((m) => m.at === i) || (first.at < 0 && !taken.has(i) && mentions(L, [named.parameters[first.param]!], theirs[i]))) return i;
        return first.at < 0 ? null : first.at;
      }
      return ownLeft.length === 1 && theirLeft.length === 1 && ownLeft[0] === i ? theirLeft[0]! : i;
    });
  }

/** Whether the written type of one of `typed` names `tp`. */
  function mentions(L: Lowerer, typed: readonly { readonly type?: ts.TypeNode | undefined }[], tp: ts.Symbol | undefined): boolean {
    const names = (n: ts.Node): boolean =>
      ts.isIdentifier(n) ? L.checker.getSymbolAtLocation(n) === tp : ts.forEachChild(n, names) === true;
    return tp !== undefined && typed.some((t) => t.type !== undefined && names(t.type));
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
   * parameters (explicit type arguments) win. `wide`: matchSignature's. */
  export function unifySignatureBindings(L: Lowerer, info: GenericFnInfo,
    rsig: ts.Signature,
    bindings: Map<ts.Symbol, IrType>,
    tsBindings?: Map<ts.Symbol, ts.Type>,
    wide = false,): void {
    matchSignature(L, info, rsig, (sym, inst) => {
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
    }, wide);
  }

/** Walks the function's DECLARED signature and `rsig` in parallel, and calls
   * `meet` with each own type parameter and the type that stands in its place
   * (`param`: in which value parameter, -1 in the result). `wide` also looks into construct and index
   * signatures, unions and intersections of several parts, and conditional,
   * indexed, keyof and template types. Inference leaves those out: it takes the
   * first type it meets, so seeing more could bind another one. */
  function matchSignature(L: Lowerer, info: GenericFnInfo, rsig: ts.Signature,
    meet: (tp: ts.Symbol, inst: ts.Type, param: number) => void,
    wide: boolean,): void {
    const tpSet = new Set(info.typeParams);
    let param = -1;
    // (the wide walk can branch more often than the depth cap alone bounds)
    let steps = wide ? 5000 : Infinity;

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
      if (depth > MAX_UNIFY_DEPTH || steps-- <= 0) return;
      if (declared.flags & ts.TypeFlags.TypeParameter) {
        const sym: ts.Symbol | undefined = declared.getSymbol();
        if (sym && tpSet.has(sym)) meet(sym, inst, param);
        return;
      }
      if (seen.has(declared)) return;
      seen.add(declared);
      // Optional-flavored unions (`x?: T` declares `T | undefined`): strip
      // the unit parts from both sides and unify the lone remaining pair.
      // Multi-part unions have no positional correspondence — skipped unless
      // `wide` (an unbound type parameter surfaces as a mapping diagnostic
      // later).
      if (declared.isUnionType()) {
        const unitFlags = ts.TypeFlags.Undefined | ts.TypeFlags.Null;
        const dParts = declared.getTypes().filter((t) => !(t.flags & unitFlags));
        const iParts: readonly ts.Type[] = inst.isUnionType() ? inst.getTypes().filter((t) => !(t.flags & unitFlags)) : [inst];
        if (dParts.length === 1 && iParts.length === 1) unify(dParts[0]!, iParts[0]!, depth + 1);
        else if (wide) unifyParts(dParts, iParts, depth);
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
        unifySignatures(dSigs[0]!, iSigs[0]!, depth + 1);
        return;
      }
      if (wide) {
        if (declared.isIntersectionType() && inst.isIntersectionType()) return unifyParts(declared.getTypes(), inst.getTypes(), depth);
        const dInner = innerTypes(declared);
        const iInner = declared.flags === inst.flags ? innerTypes(inst) : [];
        if (dInner.length === iInner.length) dInner.forEach((d, i) => unify(d, iInner[i]!, depth + 1));
        const dNew = L.checker.getConstructSignatures(declared);
        const iNew = L.checker.getConstructSignatures(inst);
        if (dNew.length === 1 && iNew.length === 1) unifySignatures(dNew[0]!, iNew[0]!, depth + 1);
        const iInfos = L.checker.getIndexInfosOfType(inst);
        L.checker.getIndexInfosOfType(declared).forEach((d, i) => {
          if (iInfos[i]) unify(d.valueType, iInfos[i]!.valueType, depth + 1);
        });
      }
      if (declared.flags & ts.TypeFlags.Object) {
        for (const dp of L.checker.getPropertiesOfType(declared)) {
          const ip = L.checker.getPropertyOfType(inst, dp.name);
          if (ip) unify(L.checker.getTypeOfSymbol(dp), L.checker.getTypeOfSymbol(ip), depth + 1);
        }
      }
    };

    const unifySignatures = (ds: ts.Signature, is: ts.Signature, depth: number, outer = false): void => {
      ds.getParameters().forEach((dp, i) => {
        const ip = is.getParameters()[i];
        if (outer) param = i;
        if (ip) unify(L.checker.getTypeOfSymbol(dp), L.checker.getTypeOfSymbol(ip), depth);
      });
      if (outer) param = -1;
      unify(L.checker.getReturnTypeOfSignature(ds), L.checker.getReturnTypeOfSignature(is), depth);
    };
    // The parts of a union or an intersection have no order: a pair is the only
    // two of one kind, or the only two left.
    const unifyParts = (ds: readonly ts.Type[], is: readonly ts.Type[], depth: number): void => {
      const only = (t: ts.Type, among: readonly ts.Type[]): ts.Type | undefined => {
        const same = among.filter((o) => partKind(o) === partKind(t));
        return same.length === 1 ? same[0] : undefined;
      };
      const pairs = ds.flatMap((d) => {
        const i = only(d, is);
        return i !== undefined && only(d, ds) !== undefined ? [[d, i] as const] : [];
      });
      const dLeft = ds.filter((d) => !pairs.some((p) => p[0] === d));
      const iLeft = is.filter((i) => !pairs.some((p) => p[1] === i));
      if (dLeft.length === 1 && iLeft.length === 1) pairs.push([dLeft[0]!, iLeft[0]!]);
      for (const [d, i] of pairs) unify(d, i, depth + 1);
    };

    const declSig = L.checker.getSignatureFromDeclaration(info.decl);
    if (declSig) unifySignatures(declSig, rsig, 0, true);
  }

/** What two parts of a union are paired by: the alias or generic type they
   * are made from, else being a type parameter or an object, else themselves. */
  function partKind(t: ts.Type): unknown {
    if (t.isTypeParameter()) return "parameter";
    if (t.getAliasSymbol()) return t.getAliasSymbol();
    if (!t.isObjectType()) return t;
    return t.objectFlags & ts.ObjectFlags.Reference ? (t as ts.TypeReference).getTarget() : "object";
  }

/** The types a conditional, indexed, keyof or template type is made of. */
  function innerTypes(t: ts.Type): readonly ts.Type[] {
    if (t.isConditionalType()) return [t.getCheckType(), t.getExtendsType(), t.getTrueType(), t.getFalseType()];
    if (t.isIndexedAccessType()) return [t.getObjectType(), t.getIndexType()];
    if (t.isIndexType()) return [t.getTarget()];
    return t.isTemplateLiteralType() ? t.getTypes() : [];
  }
