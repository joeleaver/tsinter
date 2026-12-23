/* Lowering a generic instance's body (and its inferred return type), and a
 * generic function used as a value. */
import * as ts from "../../ts7/adapter.js";
import { enforceLibBoundary } from "../lib-boundary.js";
import type { Lowerer } from "../lowerer.js";
import { type SrcLoc,
  DYN,
  IrExpr,
  IrFunction,
  IrParam,
  IrStmt,
  IrType,
  UNDEFINED_T,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { newFnCtx } from "../fn-ctx.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { lowerVoidTernaryStatement, returned } from "../stmts/expr-statement.js";
import { scopeEntryFences, blockBodyOf } from "./fn-decls.js";
import { bindDefaultTypeParams, unifySignatureBindings } from "./generic-bindings.js";
import { entersAnySlot, genericAnyInstance, lowerAdapterInstance, sameFunctionValue } from "./generic-any-value.js";
import { genericValuesOn } from "./generic-lowering.js";
import { type GenericFnInfo, type GenericInstance, internGenericInstance } from "./generic-instances.js";
import { implicitDefaultInstance } from "./implicit-instances.js";
import { funcTypeOfShapes, type ParamShape } from "./params.js";
import { appendImplicitUndefinedReturn, fenceGenericSignatureResult } from "./signatures.js";

/** Lowers ONE monomorphic instance of a generic function: the same body
   * AST, re-lowered with the type parameters bound (threaded into every
   * mapType call via typeParamResolver — the checker keeps reporting the
   * unsubstituted `T`s inside the body). Coverage stats count a base
   * function's statements once: only the FIRST instance contributes. */
  export function lowerGenericInstance(L: Lowerer, info: GenericFnInfo, inst: GenericInstance): IrFunction {
    const decl = info.decl;
    const adapter = lowerAdapterInstance(L, info, inst);
    if (adapter !== null) return adapter;
    const cls = info.member?.cls ?? null;
    const prevBindings = L.typeParamBindings;
    const prevContext = L.instantiationContext;
    const prevSuppress = L.suppressStats;
    const prevClass = L.currentClass;
    const prevImplicit = L.implicitParamTypes;
    // A generic METHOD of a generic-class INSTANTIATION lowers under BOTH
    // binding sets: the receiver instantiation's class type parameters
    // underneath, the method instantiation's own on top (disjoint symbol
    // sets — tsc rejects shadowing a class type parameter in a method).
    const clsBindings = cls?.genericInstance?.bindings;
    L.typeParamBindings = clsBindings
      ? new Map([...clsBindings, ...inst.bindings])
      : inst.bindings;
    // The ts-level bindings ride along: `T[K]` and literal-keyed `o[k]`
    // reads inside the body resolve through the bound CHECKER types
    // (typeParamTsResolver). Generic-class instantiations carry no
    // ts-level bindings (their type arguments widened at the reference),
    // so only the method instantiation's own map installs.
    const prevTsBindings = L.typeParamTsBindings;
    L.typeParamTsBindings = inst.tsBindings ?? null;
    // Implicit-any instances thread their param bindings through typeOf
    // (the checker reports `any` inside the body — there is no T for
    // mapType to substitute); see the implicit-monomorphization section.
    L.implicitParamTypes =
      info.implicitParams !== undefined ? (inst.implicitArgTypes ?? new Map()) : null;
    L.instantiationContext = `instantiating '${info.baseName}' with ${inst.typeArgsText}`;
    // Coverage counts a generic source body once: re-instantiations of the
    // method AND re-instantiations of the declaring generic class re-visit
    // the same source lines.
    L.suppressStats = inst.ordinal > 0 || inst.widthInstance === true || (cls?.genericInstance?.ordinal ?? 0) > 0;
    // A generic ASYNC instance is an async IrFunction like any other: the
    // body returns the resolved promise's INNER type, calls enter through
    // the instance's own spawn wrapper (the emitter routes by fn.async),
    // and awaits park this instance's fibers.
    const isAsync = decl.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;
    const nameBlame: ts.Node = (ts.isArrowFunction(decl) ? undefined : decl.name) ?? decl;
    if (isAsync && inst.returnType.kind !== "promise") {
      L.badType(nameBlame, L.checker.getTypeAtLocation(nameBlame));
    }
    // A generic GENERATOR instance mirrors async: the body returns the
    // resolved TReturn channel, calls enter through the instance's own
    // gen-spawn wrapper (the emitter routes by fn.generator).
    const isGenerator = decl.asteriskToken !== undefined;
    if (isGenerator && isAsync) {
      L.unsupported("SC1071", decl, "async generators (async function*)");
    }
    if (isGenerator && inst.returnType.kind !== "generator") {
      L.badType(nameBlame, L.checker.getTypeAtLocation(nameBlame));
    }
    let bodyReturn = isGenerator
      ? L.genBodyReturnType(inst.returnType)
      : L.bodyReturnType(isAsync, inst.returnType);
    const fnCtx = newFnCtx(false, null, null, bodyReturn);
    fnCtx.isAsync = isAsync;
    // Implicit-any instances whose declared return did not map lower in
    // return-INFERENCE mode: `return` statements record here bare, and the
    // post-pass (resolveInferredReturn) settles the type and wraps them.
    if (inst.implicitInferReturn) fnCtx.inferReturn = { entries: [] };
    if (cls && info.member!.kind === "method") L.currentClass = cls;
    if (isGenerator && inst.returnType.kind === "generator") {
      fnCtx.generator = { yieldT: inst.returnType.yieldT, nextT: inst.returnType.nextT };
    }
    L.fnStack.push(fnCtx);
    try {
      // STATIC generic methods: `this`/`super` name the RECEIVER class (a
      // dynamic value) — the lowerStaticMethod fence, applied here because
      // generic statics have no non-generic lowering pass. Arrow functions
      // are transparent (they inherit the method's `this`); this-binding
      // function forms are opaque.
      if (info.member?.kind === "static" && decl.body) {
        const checkThis = (n: ts.Node): void => {
          if (
            ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) ||
            ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) ||
            ts.isGetAccessor(n) || ts.isSetAccessor(n) ||
            ts.isClassDeclaration(n) || ts.isClassExpression(n)
          ) {
            return;
          }
          if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) {
            L.unsupported(
              "SC1090",
              n,
              `'${n.kind === ts.SyntaxKind.ThisKeyword ? "this" : "super"}' in static methods (it names the RECEIVER class — a dynamic value; reference the class by name instead)`,
            );
          }
          n.forEachChild(checkThis);
        };
        decl.body.forEachChild(checkThis);
      }
      const params: IrParam[] = [];
      if (cls && info.member!.kind === "method") {
        // Instance methods take `this` as param 0, exactly like plain
        // `%C.method` functions (lowerClassMethodMemberInner).
        const thisType: IrType = { kind: "object", className: cls.def.name };
        const thisLocal = L.declareThis(thisType);
        params.push({ localId: thisLocal.id, name: "this", type: thisType });
      }
      // Default-param initializers lower per instance, with the bindings
      // threaded — a default mentioning T resolves like any body expression.
      const declared = L.declareParams(decl.parameters, inst.params);
      params.push(...declared.params);
      const body = [...declared.prologue];
      const bodyBlock = blockBodyOf(decl);
      if (bodyBlock) {
        body.push(...scopeEntryFences(L, decl), ...L.lowerStmts(bodyBlock.statements));
        if (fnCtx.inferReturn) {
          bodyReturn = resolveInferredReturn(L, inst, fnCtx.inferReturn, body, decl);
        }
        appendImplicitUndefinedReturn(L, body, bodyReturn, locOf(decl));
      } else if (ts.isArrowFunction(decl) && decl.body !== undefined && !ts.isBlock(decl.body)) {
        // A concise arrow body: the expression IS the return value —
        // generic properties (`id: <T>(x: T) => x`), and implicit-any
        // local arrows (`(cmd) => [cmd.name()].concat(cmd.aliases())`),
        // whose inferred return is simply the expression's own type.
        if (fnCtx.inferReturn) {
          const voidTernary = isAsync ? null : lowerVoidTernaryStatement(L, decl.body, true);
          const value: IrExpr = voidTernary ? { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: locOf(decl.body) } : L.lowerExpr(decl.body);
          if (voidTernary) {
            body.push(returned(voidTernary));
            bodyReturn = resolveInferredReturn(L, inst, fnCtx.inferReturn, body, decl);
            appendImplicitUndefinedReturn(L, body, bodyReturn, locOf(decl));
          } else if (value.type.kind === "void") {
            body.push({ kind: "exprStmt", expr: value, gives: true, loc: locOf(decl.body) });
            bodyReturn = resolveInferredReturn(L, inst, fnCtx.inferReturn, body, decl);
            appendImplicitUndefinedReturn(L, body, bodyReturn, locOf(decl));
          } else {
            const stmt: IrStmt = { kind: "return", value, loc: locOf(decl.body) };
            fnCtx.inferReturn.entries.push({ stmt, node: decl.body });
            body.push(stmt);
            bodyReturn = resolveInferredReturn(L, inst, fnCtx.inferReturn, body, decl);
          }
        } else {
          const value = L.lowerExprExpecting(decl.body, bodyReturn);
          if (bodyReturn.kind === "void") {
            body.push({ kind: "exprStmt", expr: value, gives: true, loc: locOf(decl.body) });
          } else {
            body.push({ kind: "return", value, loc: locOf(decl.body) });
          }
        }
      } else {
        L.unsupported("SC1090", decl, "function declarations whose block body the frontend cannot locate");
      }
      // A concise body and the default-parameter prologue never pass through
      // lowerStmts, so the lib-boundary chokepoint runs here, as it does for
      // lambdas (idempotent for block statements, already walked).
      enforceLibBoundary(L, body, true);
      const fn: IrFunction = {
        name: inst.name,
        params,
        returnType: bodyReturn,
        locals: L.ctx.locals,
        body,
        loc: locOf(decl),
      };
      if (isAsync) fn.async = true;
      if (fnCtx.generator) fn.generator = fnCtx.generator;
      return fn;
    } finally {
      L.fnStack.pop();
      L.currentClass = prevClass;
      L.typeParamBindings = prevBindings;
      L.typeParamTsBindings = prevTsBindings;
      L.implicitParamTypes = prevImplicit;
      L.instantiationContext = prevContext;
      L.suppressStats = prevSuppress;
    }
  }

/** The return-inference post-pass of an implicit-any instance: unify the
   * recorded return statements' value types into the instance's settled
   * return type, then wrap each return to it — arm values wrap into the
   * union, dyn-convertible values ride dynFrom, and a value that cannot
   * ride the settled type converts ITS return statement into the standard
   * per-statement runtime fence (JS sources defer fences to runtime).
   *
   * The settled type: the one distinct value type when every return
   * agrees; `T | undefined` when a bare `return;` or possible fallthrough
   * adds JS's undefined; DYN when returns disagree (the checked-dynamic
   * result slot — today's shape). Same-key recursion PINNED the fallback
   * type mid-lowering (callers already hold it), so a pinned instance
   * keeps it and the wrap pass coerces every return to the pin. */
  function resolveInferredReturn(L: Lowerer, inst: GenericInstance,
    infer: NonNullable<import("../fn-ctx.js").FnCtx["inferReturn"]>,
    body: IrStmt[],
    decl: ts.Node,): IrType {
    // The conservative completion test appendImplicitUndefinedReturn uses:
    // a body whose last statement isn't a terminator may complete without
    // returning — JS answers undefined.
    const last = body[body.length - 1];
    const mayFallThrough =
      !last || !(last.kind === "return" || last.kind === "throw" || last.kind === "rethrow" || last.kind === "runtimeFence");
    const valued = infer.entries.filter(
      (e): e is { stmt: { kind: "return"; value: IrExpr; loc: SrcLoc }; node: ts.Expression | null } =>
        e.stmt.kind === "return" && e.stmt.value !== null && e.stmt.value !== undefined,
    );
    const sawBare =
      mayFallThrough || infer.entries.some((e) => e.stmt.kind === "return" && (e.stmt.value === null || e.stmt.value === undefined));
    let final: IrType;
    if (inst.returnPinned) {
      final = inst.returnType;
    } else {
      const distinct: IrType[] = [];
      for (const e of valued) {
        if (!distinct.some((t) => typeEquals(t, e.stmt.value.type))) distinct.push(e.stmt.value.type);
      }
      if (distinct.length === 0) {
        final = DYN; // no valued return: JS completes with undefined — the dyn undefined, today's slot
      } else if (distinct.length === 1) {
        const t = distinct[0]!;
        // A bare unit (every valued return is `null`, or `undefined` —
        // the other returns fenced away) has no standalone slot type; the
        // dyn unit carries it (GH #107: a nullT return type was an ICE).
        final = isUnitType(t) ? DYN : !sawBare ? t : t.kind === "dyn" ? DYN : (L.withUndefinedArmOf(t) ?? DYN);
      } else {
        final = DYN; // disagreeing returns: the checked-dynamic join
      }
      inst.returnType = final;
    }
    // The wrap pass: settle every recorded return onto `final`, in place.
    for (const e of infer.entries) {
      if (e.stmt.kind !== "return") continue;
      const st = e.stmt as IrStmt & { kind: "return"; value: IrExpr | null };
      const diagsBefore = L.diags.length;
      try {
        if (st.value === null || st.value === undefined) {
          if (final.kind === "dyn") st.value = dynUndefinedExpr(st.loc);
          else if (final.kind === "union") {
            const wrapped = L.wrappedUndefined(final, st.loc);
            if (!wrapped) {
              L.unsupported("SC1090", e.node ?? decl, `bare 'return' in a function whose inferred return type is '${L.fmt(final)}'`);
            }
            st.value = wrapped;
          }
          // void final: bare return stands as-is
        } else if (!typeEquals(st.value.type, final)) {
          st.value = L.coerceInto(e.node ?? decl, st.value, final);
        }
      } catch (err) {
        if (!(err instanceof PoisonError)) throw err;
        // The per-return fence: this value cannot ride the settled type —
        // executing THIS return throws the recorded reason (the JS
        // per-statement deferral, applied to one return of an instance).
        const captured = L.diags.splice(diagsBefore);
        const ice = captured.filter((d) => d.code === "SC9001");
        if (ice.length > 0) L.diags.push(...ice);
        if (captured.length > 0) L.runtimeFences.record("rejected", ...captured.filter((d) => d.code !== "SC9001"));
        else if (L.diagSink === null) L.runtimeFences.recordUnexplained("rejected", e.node ?? decl, "a return value with no lowering onto its settled return type");
        const first = captured.find((d) => d.code !== "SC9001");
        const mutable = st as unknown as Record<string, unknown>;
        delete mutable["value"];
        mutable["kind"] = "runtimeFence";
        mutable["code"] = first?.code ?? "SC1090";
        mutable["message"] = first
          ? `${first.message} [${first.code}]`
          : "this return value has no lowering onto the instance's settled return type [SC1090]";
      }
    }
    return final;
  }

/** A generic function taken as a VALUE, monomorphized by flow. A function
   * value needs ONE concrete signature; tsc pins one at exactly two
   * reference shapes — an instantiation EXPRESSION (`identity<number>`,
   * whose own checker type is the substituted signature) and a reference
   * whose CONTEXTUAL type completes the signature (`const f: (x: number) =>
   * number = identity`, `take(identity)`). The declared signature unifies
   * against the pinned one to recover the bindings; the instance then
   * registers in the SAME table call sites use (one compiled copy per
   * signature however it is reached), and the value is the instance's
   * zero-capture closure — `f === f` holds within an instantiation, the
   * declared-function identity rule. References with no pinning context
   * (the slot keeps `<T>(x: T) => T`) fence by name, except in an `any` or
   * `unknown` slot. */
  export function lowerGenericFnValue(L: Lowerer, ref: ts.Expression, info: GenericFnInfo): IrExpr {
    const loc = locOf(ref);
    // An IMPLICIT-ANY function taken as a VALUE: indirect calls carry no
    // per-site types to bind, so the value is the all-dyn DEFAULT
    // instance's closure — today's compiled body exactly (one interned
    // closure per function, so `f === f` holds like any declaration).
    if (info.implicitParams) {
      const inst = implicitDefaultInstance(L, ref, info);
      const funcType: IrType = funcTypeOfShapes(inst.params, inst.returnType);
      L.admitFunctionValue(ref, ref, inst.params, funcType);
      L.noteEdge(inst.name);
      return { kind: "closure", fnName: inst.name, captures: [], type: funcType, loc };
    }
    const fenceUnpinned: () => never = () =>
      L.unsupported(
        "SC1090",
        ref,
        `generic functions as values without a pinned concrete signature (annotate the destination — e.g. 'const f: (x: number) => number = ${info.baseName}' — instantiate explicitly ('${info.baseName}<number>'), or call '${info.baseName}' directly)`,
      );
    // The PINNING type: an instantiation expression's own checker type
    // (explicit type arguments applied), else the reference's contextual
    // type — the slot or argument the value flows into. Namespace/CJS
    // member paths delegate the member NAME here (`lib.tag` hands over
    // `tag`), and the checker hangs the contextual type on the whole
    // property access — hop to it.
    const ctxNode =
      ref.parent !== undefined && ts.isPropertyAccessExpression(ref.parent) && ref.parent.name === ref
        ? ref.parent
        : ref;
    const pinT = ts.isExpressionWithTypeArguments(ref)
      ? L.typeOf(ref)
      : L.checker.getContextualType(ctxNode);
    let target: ts.Signature | null = null;
    if (pinT) {
      const sigs = L.checker.getCallSignatures(pinT);
      if (sigs.length === 1) target = sigs[0]!;
      else if (sigs.length === 0 && pinT.isUnionType()) {
        // A `Fn | undefined`-flavored slot: the value can only inhabit the
        // one callable arm — judge by it (the admitFunctionValue union
        // rule).
        const callable = pinT.getTypes().map((t) => L.checker.getCallSignatures(t)).filter((s) => s.length === 1);
        if (callable.length === 1) target = callable[0]![0]!;
      }
    }
    if (!target || L.genericAnySlots.has(ctxNode)) {
      // An `any` or `unknown` slot pins nothing: it takes the instance over
      // dynamic values (generic-any-value.ts).
      if (entersAnySlot(L, ctxNode) && genericValuesOn(L, ref)) return instanceValue(L, ref, genericAnyInstance(L, ref, info, (bindings) => genericValueInstance(L, ref, info, bindings)));
      fenceUnpinned();
    }
    const bindings = new Map<ts.Symbol, IrType>();
    unifySignatureBindings(L, info, target, bindings);
    bindDefaultTypeParams(L, info.typeParams, info.decl.typeParameters, bindings);
    // A pinning signature that itself keeps type parameters (`let g: <T>(x:
    // T) => T = identity` — storing the generic signature as such) binds
    // nothing: mapType answers null for an unsubstituted parameter.
    if (info.typeParams.some((tp) => !bindings.get(tp))) fenceUnpinned();
    const inst = genericValueInstance(L, ref, info, bindings);
    const value = instanceValue(L, ref, inst);
    return sameFunctionValue(L, info, inst, value, (any) => genericValueInstance(L, ref, info, any)) ?? value;
  }

/** The zero-capture closure of an instance, as the value of `ref`. */
  function instanceValue(L: Lowerer, ref: ts.Expression, inst: GenericInstance): IrExpr {
    // The value's type is the completed ABI signature — exact-arity, the
    // declared-function value rule (dynRest slots stay out of the param
    // list; the rest marker carries the trailing dyn-array ABI).
    const funcType: IrType = funcTypeOfShapes(inst.params, inst.returnType);
    L.admitFunctionValue(ref, ref, inst.params, funcType);
    L.noteEdge(inst.name);
    return { kind: "closure", fnName: inst.name, captures: [], type: funcType, loc: locOf(ref) };
  }

/** The instance a pinned VALUE reference names: the declaration's modes
   * over the DECLARED types mapped under the bindings (mapType's resolver
   * substitutes — the instance-body trick), which is the same result the
   * call path computes from the resolved signature, so both routes land on
   * one instance per key. */
  function genericValueInstance(L: Lowerer, ref: ts.Expression,
    info: GenericFnInfo,
    bindings: Map<ts.Symbol, IrType>,): GenericInstance {
    const prevBindings = L.typeParamBindings;
    const prevContext = L.instantiationContext;
    const rendered = info.typeParams
      .map((tp) => {
        const bound = bindings.get(tp);
        return bound ? L.fmt(bound) : tp.name;
      })
      .join(", ");
    L.typeParamBindings = bindings;
    L.instantiationContext = `instantiating '${info.baseName}' with <${rendered.length > 80 ? rendered.slice(0, 77) + "..." : rendered}>`;
    try {
      const declSig = L.checker.getSignatureFromDeclaration(info.decl);
      if (!declSig) L.unsupported("SC1090", ref, "this function form");
      const params: ParamShape[] = [];
      info.decl.parameters.forEach((declParam, i) => {
        const p = declSig.getParameters()[i];
        const pt = p ? L.checker.getTypeOfSymbol(p) : L.typeOf(declParam.name);
        const mapped = L.mapTypeOf(pt);
        if (!mapped || mapped.kind === "void") L.badType(declParam.name, pt);
        if (declParam.dotDotDotToken) {
          // An `any[]` rest is the island rest, as in instanceParamShapes.
          if (mapped.kind === "jsval" && (L.engine || (L.dynamic && !isJsSourceFile(declParam.getSourceFile()))) && genericValuesOn(L, ref)) {
            params.push({ type: mapped, mode: "islandRest" });
            return;
          }
          if (mapped.kind !== "array") L.badType(declParam.name, pt);
          params.push({ type: mapped, mode: "rest" });
        } else if (declParam.initializer) {
          if (mapped.kind === "dyn" || mapped.kind === "jsval") {
            // Dynamic-tier default: the slot holds its tier's undefined
            // directly (paramShape's rule).
            params.push({ type: mapped, mode: "omittable", bodyType: mapped });
          } else {
            const bodyType = L.stripUndefinedArm(mapped);
            L.checkDefaultParamBodyType(declParam, bodyType);
            params.push({ type: L.withUndefinedArm(bodyType), mode: "omittable", bodyType });
          }
        } else {
          if (declParam.questionToken && !L.bareUndefinedArmedUnion(mapped)) {
            L.unsupported("SC1090", declParam, `optional parameters of type '${L.fmt(mapped)}'`);
          }
          params.push({ type: mapped, mode: declParam.questionToken ? "omittable" : "required" });
        }
      });
      const retTs = L.checker.getReturnTypeOfSignature(declSig);
      const returnType = L.mapTypeOf(retTs);
      if (!returnType) {
        fenceGenericSignatureResult(L, ref, retTs);
        L.badType(ref, retTs);
      }
      return internGenericInstance(L, ref, info, params, returnType, () => bindings);
    } finally {
      L.typeParamBindings = prevBindings;
      L.instantiationContext = prevContext;
    }
  }
