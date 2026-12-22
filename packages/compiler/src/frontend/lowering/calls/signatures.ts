/* Function signatures and return types: collecting a declaration's
 * signature (plain or generic), its declared and body return types, and
 * the implicit `return undefined` at the end of a body. */
import { returnWidens } from "../big-widen.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrStmt, IrType, JSVAL, SrcLoc, UNDEFINED_T, VOID, isUnitType } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { dynFallbackType, jsMixedObjectUnion } from "../binding-types.js";
import { dynArmResultType } from "../dyn-arm.js";
import { mixinFnShapeOf } from "../lower-mixins.js";
import { nsPathPrefix } from "../namespaces/collect.js";
import { borrowedResultType } from "../objmodel/borrowed-results.js";
import { declSymbolOf } from "../modules/file-init.js";
import { checkFunctionDeclBinding } from "./fn-decls.js";
import { implicitMonoFile, implicitAnyParamSymbolsOf } from "./implicit-instances.js";
import { iterableParamSymbolsOf } from "./iterable-params.js";
import { bodyReadsArguments } from "./lambdas.js";

/** The BODY-facing return type of a (possibly async) function: an async
   * body's `return v` fulfills its promise with v, so the body returns the
   * promise's INNER type while call sites keep Promise<T>. The declared
   * type of an async function is always a promise (collectSignature /
   * lowerLambda reject anything else before calling this). */
  export function bodyReturnType(L: Lowerer, isAsync: boolean, declared: IrType): IrType {
    return isAsync && declared.kind === "promise" ? declared.inner : declared;
  }

/** A union-returning body may complete WITHOUT returning — JS yields
   * undefined then (`(): string | undefined => { if (c) return "x"; }`), so
   * an undefined-armed union return gets a trailing `return <undefined
   * arm>` appended unless the body's last statement already returns or
   * throws (deeper always-returning control flow keeps the appended return
   * as dead code — harmless).
   *
   * Every OTHER non-void body gets a trailing return of its slot's
   * undefined (Unit U, S119): tsc's reachability can prove completions the
   * validator's conservative alwaysReturns cannot (an exhaustive `switch
   * (typeof x)` with a return in every case — signature 16), and those
   * bodies end without a terminal statement of their own; the proof can
   * also fail on a lying value (GH #126), and Node's function answers
   * undefined. A `caught` or unit return type, which has no slot
   * undefined, gets an UNREACHABLE trap instead: it can only fire if the
   * checker's proof was violated, which would be a lowering bug — hence
   * the please-report wording. */
  export function appendImplicitUndefinedReturn(L: Lowerer, body: IrStmt[],
    bodyReturn: IrType, loc: SrcLoc,): void {
    if (bodyReturn.kind === "void") return;
    const last = body[body.length - 1];
    if (last && (last.kind === "return" || last.kind === "throw" || last.kind === "rethrow" || last.kind === "runtimeFence")) {
      return;
    }
    // A DYN body that can complete without returning (a JS function whose
    // guarded return may not run — mustSucceed's `if (typeof fn ===
    // 'function') return fn.apply(...)`): JS completes with undefined —
    // the undefined dyn value.
    if (bodyReturn.kind === "dyn") {
      body.push({
        kind: "return",
        value: { kind: "dynFrom", value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc }, type: DYN, loc },
        loc,
      });
      return;
    }
    // A dynamic body (an ES5 constructor whose one path returns an
    // object, U4): JS completes with undefined.
    if (bodyReturn.kind === "jsval") {
      body.push({ kind: "return", value: { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, loc });
      return;
    }
    if (bodyReturn.kind === "union") {
      const value = L.wrappedUndefined(bodyReturn, loc);
      if (value) {
        body.push({ kind: "return", value, loc });
        return;
      }
      // no undefined arm: the trap below stands in, exactly like non-unions
    }
    // GH #126 (SEMANTICS.md S119): every plain slot has an undefined, so a
    // body the checker proved always returns but that completes anyway — an
    // exhaustive switch over a discriminant a checked dynamic value lied
    // about (`JSON.parse('{"kind":"c"}') as S`) — answers undefined, as
    // Node's function does, instead of the trap.
    if (bodyReturn.kind !== "caught" && !isUnitType(bodyReturn)) {
      body.push({ kind: "return", value: { kind: "slotUndef", type: bodyReturn, loc }, loc });
      return;
    }
    body.push({
      kind: "runtimeFence",
      code: "SC9002",
      message:
        "unreachable: a non-void function completed without returning " +
        "(the checker proved every path returns) — please report this",
      loc,
    });
  }

/** A declaration's checker-derived IR return type. The unmappable-type
   * diagnostic points at `blame` (the name for top-level declarations, the
   * whole node for lambda-likes — preserving each caller's historical loc). */
  export function declaredReturnType(L: Lowerer, decl: ts.SignatureDeclaration, blame: ts.Node): IrType {
    const sig = L.checker.getSignatureFromDeclaration(decl);
    if (!sig) L.unsupported("SC1090", decl, "this function form");
    const retTsType = L.checker.getReturnTypeOfSignature(sig);
    // A body that always throws infers `never` — as a RETURN type that is
    // void with a stronger guarantee (`() => never` is assignable to
    // `() => void`), and throw-only callbacks are ordinary code
    // (`.action(() => { throw ... })`). `never` VALUES stay unmapped.
    if (retTsType.flags & ts.TypeFlags.Never) return VOID;
    // GH #187 (big-widen.ts): an un-annotated function returning
    // arithmetic over `any`, in a program that can hold a bigint, returns
    // the dynamic value (number or bigint).
    if (returnWidens(L, decl)) return L.mapTypeOf(L.checker.getAnyType())!;
    // GH #204 (objmodel/widened-arrays.ts collectWidenedArrays): a JavaScript
    // function returning a widened array binding returns that dynamic
    // array itself, the same value, no copy.
    if (L.es5 !== null && L.es5.rets.has(decl)) return DYN;
    // GH #961: a function returning a borrowed `[].slice.call(x)`'s list.
    const borrowed = borrowedResultType(L, decl);
    if (borrowed !== null) return borrowed;
    // A JS function whose UNANNOTATED return infers a FUNCTION type
    // (test/common's mustCall — tsc infers `() => any` from the wrapper
    // it returns): the inferred arity is the wrapper's spelling, not a
    // contract — JS callers call the result however they like, and a
    // static func slot would force an arity-narrowing adapter that DROPS
    // arguments. Function-valued results stay checked-dynamic (dyn): the
    // value rides its own box, calls go through the boxed thunk (JS
    // arity), and typed slots re-check with dynCheck as usual.
    if (
      isJsSourceFile(decl.getSourceFile()) &&
      decl.type === undefined &&
      L.mapTypeOf(retTsType)?.kind === "func"
    ) {
      return DYN;
    }
    // The RECORD twin (the tracing suite's traced closures — `function ()
    // { return expectedResult; }` infers `{ foo: string }`): JS object
    // literals are checked-dynamic VALUES, so a record-typed return would
    // copy the dyn value into a struct at the return and copy it back out
    // at any dyn boundary — identity lost twice (found.result !==
    // expectedResult where Node passes the object through). The inferred
    // shape is inference, not a contract: the return stays checked-
    // dynamic, and typed consumers re-check with dynCheck as usual.
    // GATED to the untyped-wrapper shape — every parameter itself
    // checked-dynamic (or none): a lambda with RECORD-typed parameters
    // (a reduce reducer over a typed array) legitimately returns its
    // parameters' records and keeps the static type.
    if (
      isJsSourceFile(decl.getSourceFile()) &&
      decl.type === undefined &&
      L.mapTypeOf(retTsType)?.kind === "record" &&
      decl.parameters.every((p) => {
        const mt = L.mapTypeOf(L.typeOf(p));
        return mt === null || mt.kind === "dyn";
      })
    ) {
      return DYN;
    }
    const returnType = L.mapTypeOf(retTsType);
    if (jsMixedObjectUnion(L, decl, returnType)) return DYN; // S014's U1b amendment (never the array-keeping fallback)
    if (!returnType) {
      // JS inference residue (an `any` return, an unmappable union): the
      // checked-dynamic fallback, exactly the declaration story in
      // irTypeOf — callers' typed slots re-check with dynCheck.
      const js = dynFallbackType(L, decl, retTsType);
      if (js) return js;
      fenceGenericSignatureResult(L, blame, retTsType);
      L.badType(blame, retTsType);
    }
    return returnType;
  }

/** A RESULT position whose type is itself a generic signature (`const
   * satisfies = <T>() => <N extends T>(n: N) => n` — the call's result
   * keeps type parameters): the returned value is a fresh generic value
   * per call, the pinned/unpinned rule applies at the result, and nothing
   * here can pin it — the value would also need the producing call's
   * frame, which module-function instances cannot capture. Named fence
   * instead of the generic supported-types recitation; a no-op for every
   * other unmappable type (the caller's badType reports those). */
  export function fenceGenericSignatureResult(L: Lowerer, blame: ts.Node, t: ts.Type): void {
    const parts = t.isUnionType() ? t.getTypes() : [t];
    if (!parts.some((p) => L.checker.getCallSignatures(p).some((s) => (s.typeParameters?.length ?? 0) > 0))) {
      return;
    }
    L.unsupported(
      "SC1090",
      blame,
      `results that are themselves generic functions ('${L.checker.typeToString(t)}' keeps its type parameters — no call-site instantiation pins them, and the returned value would need the producing call's frame; restructure to one generic function taking all arguments)`,
    );
  }

export function collectSignature(L: Lowerer, decl: ts.FunctionDeclaration): void {
    L.collectDeferring(
      () => declSymbolOf(L, decl),
      () => L.collectSignatureInner(decl),
    );
  }

export function collectSignatureInner(L: Lowerer, decl: ts.FunctionDeclaration): void {
    // The one legal nameless declaration form is `export default function
    // () {}` — its symbol is the module's default export (declSymbolOf)
    // and it registers under the synthetic "%default" spelling.
    if (!decl.name && declSymbolOf(L, decl) === undefined) {
      L.unsupported("SC1090", decl, "anonymous function declarations");
    }
    // A body-less declaration is type-world and lowers to NOTHING: an
    // OVERLOAD SIGNATURE when an implementation shares the symbol (the
    // implementation's own collection registers the one real ABI — tsc
    // resolved every call site against the signatures, and the
    // implementation's parameter types are supersets by the
    // overload-compatibility rules, so calls flow through that ABI), or an
    // AMBIENT `declare function` nothing defines (references compile to
    // Node's ReferenceError at the use site — the `declare const` /
    // ambient-namespace undefRead stance, ambientUndefinedFnSymbolOf).
    if (!decl.body) return;
    // GH #111: duplicate declarations, var merges, Annex B (lowerNestedFunctionDecl's twin).
    if (decl.name) checkFunctionDeclBinding(L, decl);
    // A MIXIN function (`function M(Base: T) { return class extends Base
    // {…} }`) has no callable signature of its own — its return type is a
    // per-call class, so calls instantiate per site (lower-mixins.ts) and
    // nothing ever dispatches through an ABI. Recognized here so the
    // declaration neither registers a broken signature nor lowers as a
    // body (run()/discover() skip by the same test). Generic mixins still
    // register their generic signature below: non-mixin-shaped calls
    // degrade to the generic machinery's own per-site fences.
    if (!decl.typeParameters && mixinFnShapeOf(L, decl)) return;
    const isAsync = decl.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;
    const isGenerator = decl.asteriskToken !== undefined;
    if (isGenerator && isAsync) {
      L.unsupported("SC1071", decl, "async generators (async function*)");
    }
    if (decl.typeParameters) {
      // Generic async composes: each monomorphized instance is an async
      // IrFunction like any other — its own spawn wrapper, its body
      // returning the resolved promise's inner (lowerGenericInstance).
      L.collectGenericSignature(decl);
      return;
    }
    // IMPLICIT-ANY monomorphization (npm-static JS): a function whose
    // signature carries bindable untyped params registers like a generic
    // declaration — no ABI of its own, one instance per call-site type
    // tuple (see the implicit-monomorphization section). Everything that
    // routes generic declarations (direct calls, namespace/CJS member
    // calls, value references) resolves it through genericFnsBySymbol
    // unchanged.
    if (implicitMonoFile(decl.getSourceFile()) && !isAsync && !isGenerator) {
      const implicit = implicitAnyParamSymbolsOf(L, decl);
      if (implicit) {
        const nameText = decl.name?.text ?? "%default";
        const symbol = declSymbolOf(L, decl);
        if (!symbol) L.unsupported("SC1090", decl, "this function form");
        L.genericFnsBySymbol.set(symbol, {
          decl,
          baseName: nameText,
          qualifiedName: L.qualify(decl.getSourceFile(), nsPathPrefix(decl) + nameText),
          typeParams: [],
          instances: new Map(),
          implicitParams: implicit,
        });
        return;
      }
    }
    // An `Iterable<T>` parameter (iterable-params.ts): the same per-call-site
    // instances, each binding the slot to its argument's own type. An
    // overloaded implementation keeps its one ABI (and its refusal).
    {
      const symbol = declSymbolOf(L, decl);
      const iterable = symbol !== undefined && L.checker.declarationsOf(symbol).length === 1 ? iterableParamSymbolsOf(L, decl) : null;
      if (iterable && symbol) {
        const nameText = decl.name?.text ?? "%default";
        L.genericFnsBySymbol.set(symbol, {
          decl,
          baseName: nameText,
          qualifiedName: L.qualify(decl.getSourceFile(), nsPathPrefix(decl) + nameText),
          typeParams: [],
          instances: new Map(),
          implicitParams: iterable,
          iterableParams: true,
        });
        return;
      }
    }

    const params = L.paramShapes(decl.parameters);
    // The VARIADIC `arguments` form on a DECLARED function: same rule as
    // lambdas (lambdaSignature) — zero declared params, the body reads
    // `arguments`, a synthetic trailing dynRest shape carries the call's
    // arguments (completeArgs packs direct calls; the boxed thunk packs
    // indirect ones; lowerFunction declares the `arguments` local).
    if (
      !params.some((sh) => sh.mode === "dynRest") &&
      isJsSourceFile(decl.getSourceFile()) &&
      bodyReadsArguments(decl)
    ) {
      if (decl.parameters.length > 0) {
        L.unsupported(
          "SC1090",
          decl,
          "'arguments' in functions with declared parameters (use a rest parameter: (...args))",
        );
      }
      params.push({ type: DYN, mode: "dynRest" });
    }
    const nameBlame: ts.Node = decl.name ?? decl;
    let returnType = L.declaredReturnType(decl, nameBlame);
    if (isAsync && returnType.kind !== "promise") {
      L.badType(nameBlame, L.typeOf(nameBlame));
    }
    if (isGenerator && returnType.kind !== "generator") {
      L.badType(nameBlame, L.typeOf(nameBlame));
    }
    // S125 A1: a plain function whose result copy was refused at a `return`
    // returns on the dynamic arm in this pass (dyn-arm.ts `ret:` sites);
    // (L) an async one returns `Promise<jsval>` (dyn-arm-async.ts).
    if (!isGenerator && returnType.kind !== "void") {
      const armRet = dynArmResultType(L, decl);
      if (armRet !== null) returnType = armRet;
    }

    const symbol = declSymbolOf(L, decl);
    if (!symbol) L.unsupported("SC1090", decl, "this function form");
    L.fnSigsBySymbol.set(symbol, {
      // Namespace-nested functions carry the namespace path (nsPathPrefix)
      // so `namespace A { export function f }` and a top-level `f` never
      // collide. The anonymous default export takes the synthetic
      // "%default" spelling ('%' cannot appear in a user identifier).
      name: L.qualify(decl.getSourceFile(), nsPathPrefix(decl) + (decl.name?.text ?? "%default")),
      params,
      returnType,
      isAsync,
      ...(isGenerator && returnType.kind === "generator"
        ? { generator: { yieldT: returnType.yieldT, nextT: returnType.nextT } }
        : {}),
    });
  }

/** Registers a top-level generic function. Only the SYNTAX is checked
   * here — parameter/return types mention the type parameters and cannot
   * map yet; the body is lowered per instantiation, on demand (an unused
   * generic function costs nothing, like a C++ template). Called inside
   * collectSignature's poison catch. */
  export function collectGenericSignature(L: Lowerer, decl: ts.FunctionDeclaration): void {
    const typeParams: ts.Symbol[] = [];
    for (const tp of decl.typeParameters!) {
      // Defaults (`<T = number>`) are supported: call sites receive
      // default-substituted types from getResolvedSignature already, and
      // inferTypeParamBindings binds any still-unbound parameter from its
      // mapped defaultType.
      const sym = L.checker.getSymbolAtLocation(tp.name);
      if (!sym) L.unsupported("SC1090", decl, "this function form");
      typeParams.push(sym);
    }
    // Only NAME syntax is checkable here; optional/default/rest shapes are
    // computed per call site from the resolved signature (lowerGenericCall).
    // Binding-PATTERN parameters (`retry<T>(fn, { retries = 3 } = {})`)
    // pass: declareParams desugars patterns per instance exactly as it
    // does for non-generic functions.
    for (const param of decl.parameters) {
      if (!ts.isIdentifier(param.name) && !ts.isObjectBindingPattern(param.name) && !ts.isArrayBindingPattern(param.name)) {
        L.unsupported("SC1031", param);
      }
    }
    const nameText = decl.name?.text ?? "%default"; // nameless = the default export (checked by collectSignatureInner)
    const symbol = declSymbolOf(L, decl);
    if (!symbol) L.unsupported("SC1090", decl, "this function form");
    L.genericFnsBySymbol.set(symbol, {
      decl,
      baseName: nameText,
      qualifiedName: L.qualify(decl.getSourceFile(), nsPathPrefix(decl) + nameText),
      typeParams,
      instances: new Map(),
    });
  }
