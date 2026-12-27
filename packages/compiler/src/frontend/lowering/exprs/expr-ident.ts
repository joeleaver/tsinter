/* Identifier reads: the program's bindings, then the globals and the
 * identifier fences (lowerExprInner, exprs/expr-inner.ts, dispatches here). */
import { lowerBuiltinCallbackValue } from "../builtins/builtin-callbacks.js";
import * as ts from "../../ts7/adapter.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { blockedBindingUseDiag } from "../../../diagnostics/registry/type-rules.js";
import { requiresDynamicPackageDiag } from "../../../diagnostics/registry/dynamic.js";
import { dirname } from "node:path";
import type { Lowerer } from "../lowerer.js";
import {
  DYN,
  F64,
  IrExpr,
  IrType,
  STRING,
  SrcLoc,
  UNDEFINED_T,
} from "../../../ir/nodes.js";
import { memberFunctionSlot } from "../calls/closed-member.js";
import { isJsSourceFile, isNodeEsmFile } from "../../program.js";
import { builtinFenceHintOf, builtinModuleConstExprOf, builtinModulesArrayLit, builtinModuleFnOf } from "../surfaces/module-lookup.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { PoisonError } from "../lower-errors.js";
import { stubBuiltinModuleOf, unsupportedModuleFeatureOf } from "../../shared.js";
import { stubModuleOf, stubTouch } from "../stub-builtins.js";
import { fenceEnumObjectValue } from "../lower-enums.js";
import { ambientUndefReadType, ambientUndefinedFnSymbolOf, contextualUndefReadType, nsUndefRead } from "../namespaces/ambient-reads.js";
import { fenceEarlyAliasUse } from "../namespaces/order-fences.js";
import { lowerNsIdentifierValue } from "../namespaces/references.js";
import { lowerTlsRootCertificates } from "../server/tls.js";
import { mixinFnOfCallee } from "../lower-mixins.js";
import { builtinConvFnValue, requireBuiltinTokenUse } from "./builtin-tokens.js";
import { primitiveCtorClosure } from "./dispatch.js";
import { cjsExportAccessorRead, realSourcePath } from "./module-reads.js";
import { funcTypeOfShapes } from "../calls/params.js";

/** An identifier read of a binding the program holds: locals, module globals,
 * `undefined`, the CommonJS module globals, top-level and generic function
 * values, CommonJS export-table accessors, baked constants and builtin-module
 * import bindings. Undefined for any other identifier. */
export function lowerIdentBindingRead(L: Lowerer, expr: ts.Identifier, loc: SrcLoc): IrExpr | undefined {
  if (L.isSelfReference(expr)) {
    return { kind: "selfRef", type: L.ctx.selfType!, loc };
  }
  // `arguments` in a variadic JS function (the rest-marked form): the
  // synthetic trailing dyn-array param — lambdaSignature marked the
  // type and lowerLambda declared the local.
  if (expr.text === "arguments" && L.ctx.argumentsLocal) {
    return { kind: "varRef", localId: L.ctx.argumentsLocal.id, type: DYN, loc };
  }
  // A `const x = promisify(execFile)` binding as a VALUE: the
  // promisified function never exists at runtime (its calls lower to
  // the interned async-exec helper) — call it directly.
  {
    const sym = L.resolveValueSymbol(expr);
    if (sym && L.promisifiedExecFile.has(sym)) {
      L.unsupported(
        "SC1090",
        expr,
        `a promisified execFile as a value (call '${expr.text}' directly)`,
      );
    }
  }
  {
    const sym = L.resolveValueSymbol(expr);
    const alias = sym ? L.staticAliases.ofSymbol(sym) : null;
    if (alias !== null) {
      L.unsupported("SC1090", expr, `${alias.owner}.${alias.member} as a value through '${expr.text}' (call '${expr.text}' directly)`);
    }
  }
  // Union-typed bindings read through tsc's control-flow narrowing:
  // when the checker types this USE as a single arm, maybeNarrow
  // bridges the tagged representation with a unionNarrow.
  const local = L.resolveLocal(expr);
  if (local) {
    if (local.type.kind === "caught") return L.caughtRead(expr, local, loc);
    return L.maybeNarrow({ kind: "varRef", localId: local.id, type: local.type, loc }, expr);
  }
  // `import x = N.y` aliases resolve transparently through globalOf/
  // fnSigOf below; their source-order guards live here (a no-op for
  // every non-import= binding — see namespaces/order-fences.ts).
  fenceEarlyAliasUse(L, expr, expr);
  const g = L.globalOf(expr);
  // Unit U2b (dyn-arm-spec.ts): a module-scope speculative binding read
  // where no split fixed its arm — the next pass binds it eagerly.
  if (g && L.specBindings.size > 0) {
    const sym = L.resolveValueSymbol(expr);
    const spec = sym ? L.specBindings.get(sym) : undefined;
    if (spec !== undefined && spec.owner === null && !L.specFixed.has(sym!)) {
      L.specRetry.add(spec.key);
      L.unsupported("SC1090", expr, "a speculative typed binding read outside its split (internal: retried without speculation)");
    }
  }
  if (g) {
    // A global typed by a class that never REGISTERED (its collection
    // fenced): the initializing assignment never lowered, so the read
    // can only observe garbage — and the emitter would name a struct
    // that does not exist. The blocked-binding cascade names the use;
    // without this the validator's registration check ICEs on the live
    // reference (`@this {T}` inference — signature 07).
    if (L.typeNamesUnregisteredClass(g.type)) {
      L.pushDiag(blockedBindingUseDiag(expr.text, loc));
      throw new PoisonError();
    }
    return L.maybeNarrow({ kind: "varRef", localId: g.id, type: g.type, loc }, expr);
  }
  // `undefined` — tsc's intrinsic global (a local shadowing the name
  // resolved above): a unit literal, exactly like the `null` keyword.
  if (expr.text === "undefined" && L.typeOf(expr).flags & ts.TypeFlags.Undefined) {
    return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
  }
  // `__dirname` / `__filename` — the CommonJS module globals: per-
  // MODULE compile-time constants, the containing file's REAL
  // location (Node's exact values when the same tree runs in place;
  // locals shadowing the names resolved above). In a file with ESM
  // syntax Node never defines them (ReferenceError) — fence rather
  // than invent a value there.
  if (
    (expr.text === "__dirname" || expr.text === "__filename") &&
    L.isStdlibGlobal(expr, expr.text)
  ) {
    const sf = expr.getSourceFile();
    if (isNodeEsmFile(sf)) {
      L.unsupported(
        "SC1090",
        expr,
        `'${expr.text}' in an ES module (Node defines the CJS module globals only in CommonJS modules)`,
      );
    }
    // Node's CJS loader names the module by its REAL path (symlinks
    // resolved), so the constants do too.
    const real = realSourcePath(sf.fileName);
    const value = expr.text === "__dirname" ? dirname(real) : real;
    return { kind: "strLit", value, type: STRING, loc };
  }
  const sig = L.fnSigOf(expr);
  if (sig && L.isTopLevelFnSymbol(expr)) {
    // A declared function used as a value: a zero-capture closure. The
    // backend interns one per function so `f === f` holds (JS identity).
    // The value's type is the completed ABI signature — exact-arity, so
    // optional/default/rest declarations pass the value fence first.
    L.noteEdge(sig.name);
    // dynRest slots stay out of the VALUE type's param list (fn.length
    // semantics); the rest marker carries the rest ABI (funcTypeOfShapes).
    const funcType: IrType = funcTypeOfShapes(sig.params, sig.returnType);
    const slot = memberFunctionSlot(L, expr, funcType);
    if (slot !== null) return { kind: "closure", fnName: sig.name, captures: [], type: slot, loc };
    L.admitFunctionValue(expr, expr, sig.params, funcType);
    return { kind: "closure", fnName: sig.name, captures: [], type: funcType, loc };
  }
  {
    // A generic function as a VALUE: monomorphized by flow — the
    // reference's pinned concrete signature (contextual type or an
    // instantiation expression) names the instance; unpinned
    // references fence inside (lowerGenericFnValue).
    const gfn = L.genericFnOf(expr);
    if (gfn) return L.lowerGenericFnValue(expr, gfn);
  }
  // A CJS export-table ACCESSOR read (`tmpdir.path`, or a destructured
  // binding aliasing one): the getter is a real function of module
  // scope — its body reads module globals, so it lifts like a lambda
  // (interned per declaration) and every read is a call. Node runs the
  // getter per read; so does this.
  {
    const acc = cjsExportAccessorRead(L, expr);
    if (acc) return acc;
  }
  // A binding destructured from a baked constants object
  // (http2.constants / crypto.constants): the literal — the
  // declaration emitted nothing (builtinConstantsDestructureDecl).
  {
    const h2c = L.builtinConstantBindingOf(expr);
    if (h2c) return h2c;
  }
  // Builtin-module import bindings: constants (path.sep, os.EOL) read
  // as interned string literals; functions have no closure
  // representation (they lower to libCall at call sites only); members
  // with no lowering at all fence with the module-qualified name.
  {
    const bi = L.builtinImportOf(expr);
    if (bi) {
      const c = builtinModuleConstExprOf(bi.module, bi.member, loc);
      if (c !== undefined) return c;
      // module.builtinModules — the baked Node v24 list, a fresh
      // string[] per read.
      if (bi.module === "module" && bi.member === "builtinModules") {
        return builtinModulesArrayLit(loc);
      }
      // tls.rootCertificates: a runtime-valued module constant (the
      // cached bundled-CA array) — the one member read that lowers
      // to a libCall instead of a baked literal.
      {
        const roots = lowerTlsRootCertificates(L, bi, loc);
        if (roots) return roots;
      }
      // JavaScript sources: a builtin member taken as a bare VALUE is
      // the same identity-token story as stdlib globals (lowerIdentGlobalRead) (the
      // harness adds worker_threads.Worker to its identity Set) —
      // identity uses only (builtinTokenUseOk), anything else refuses.
      if (isJsSourceFile(expr.getSourceFile())) {
        requireBuiltinTokenUse(L, expr, `${bi.module}.${bi.member}`);
        return { kind: "strLit", value: `[builtin ${bi.module}.${bi.member}]`, type: STRING, loc };
      }
      if (builtinModuleFnOf(bi.module, bi.member)) {
        L.unsupported(
          "SC1090",
          expr,
          `library functions as values (call '${expr.text}' directly)`,
        );
      }
      L.noLowering(
        `${bi.module}.${bi.member}`,
        expr,
        builtinFenceHintOf(bi.module, bi.member),
        L.resolveValueSymbol(expr),
      );
    }
  }
  return undefined;
}

/** The identifier reads left: builtin namespace and npm bindings as values,
 * unsupported builtin modules, `Infinity` / `NaN`, the primitive constructors,
 * the lib fence's identifier chokepoint, ambient declares, trap bindings, class
 * and namespace names. Never falls through: a binding nothing lowers is
 * refused by name. */
export function lowerIdentGlobalRead(L: Lowerer, expr: ts.Identifier, loc: SrcLoc): IrExpr {
  // parseInt / parseFloat / isNaN / isFinite / String / Number / Boolean
  // as an array-method callback: the generated wrapper.
  {
    const cb = lowerBuiltinCallbackValue(L, expr);
    if (cb !== null) return cb;
  }
  // A builtin namespace import used as a bare VALUE (`const f = fs`):
  // the namespace object has no representation — members lower at
  // their access sites only. The CommonJS namespace binding
  // (`const lib = require("./lib.js")`) gets the same fence.
  if (L.builtinNamespaceModuleOf(expr) !== null || L.cjsLocalModuleBindingOf(expr)) {
    L.unsupported(
      "SC1090",
      expr,
      `module namespace objects as values (access '${expr.text}' members directly)`,
    );
  }
  if (L.islandGlobalFnOf(expr)) {
    // Island-backed functions have no closure representation (they
    // lower to engine ops at call sites only).
    L.unsupported(
      "SC1090",
      expr,
      `library functions as values (call '${expr.text}' directly)`,
    );
  }
  // npm import bindings in a STATIC build: the binding's value lives
  // in the embedded engine — the per-package requires-dynamic
  // diagnostic, not the generic fallthrough. (Under --dynamic these
  // resolve as jsval globals in lowerIdentBindingRead.)
  if (!L.dynamic) {
    const pkg = L.npmPackageOfSymbol(L.resolveValueSymbol(expr) ?? undefined);
    if (pkg) {
      L.pushDiag(requiresDynamicPackageDiag(pkg, loc));
      throw new PoisonError();
    }
  }
  // Bindings imported from an UNSUPPORTED builtin module: coverage
  // analyzes past import fences, so uses of `spawn` from
  // child_process reach lowering — the use site reports the same
  // "the '<module>' module" diagnostic as the import line, and the
  // report groups them into one blocker. (Builds never get here: the
  // import already failed preflight.)
  {
    const stubSpec = stubModuleOf(L, expr);
    if (stubSpec !== null) stubTouch(L, expr, stubSpec);
    const spec = L.fencedBuiltinImportOf(expr);
    if (spec !== null && stubBuiltinModuleOf(spec) !== null) stubTouch(L, expr, spec);
    if (spec !== null) {
      L.pushDiag(unsupportedDiag("SC1010", loc, unsupportedModuleFeatureOf(spec)));
      throw new PoisonError();
    }
  }
  // The globals `Infinity` and `NaN` (lib-declared, provenance-checked
  // like every stdlib name): non-finite numLits — `-Infinity` arrives
  // through the unary-minus literal fold. Arithmetic, comparisons, and
  // formatting are IEEE-exact in C (String(Infinity) is "Infinity" and
  // String(NaN) is "NaN" in the number formatter; `NaN !== NaN` holds
  // because f64 compares are IEEE compares).
  if (expr.text === "Infinity" || expr.text === "NaN") {
    const sym = L.checker.getSymbolAtLocation(expr);
    if (L.isStdlibSymbol(sym)) {
      return { kind: "numLit", value: expr.text === "NaN" ? NaN : Infinity, type: F64, loc };
    }
  }
  // The primitive constructors as VALUES (`const f = String`, an
  // option table's `type: Boolean` field, `opt.type === Number`): the
  // interned coercion closure — one synthesized module function per
  // constructor per program, so every reference is the SAME zero-
  // capture closure and `===` is JS identity (the type mapping in
  // types.ts pins the one concrete signature `(value: string) =>
  // primitive`; direct calls `String(x)` never reach here — the call
  // lowering intercepts them with the wider static coercions).
  // JavaScript sources keep the identity-token path below.
  if (
    (expr.text === "String" || expr.text === "Number" || expr.text === "Boolean") &&
    !isJsSourceFile(expr.getSourceFile()) &&
    L.isStdlibSymbol(L.checker.getSymbolAtLocation(expr))
  ) {
    return primitiveCtorClosure(L, expr.text, loc);
  }
  // The lib fence's IDENTIFIER chokepoint: the real standard library
  // resolves names the old minimal ambient world never declared
  // (Symbol, Reflect, Infinity, Date, ...) — and the adopted
  // @types/node resolves its whole global surface (Buffer, fetch,
  // setInterval, URL, ...). Reaching one that no earlier lowering
  // claimed is SC2020, never an ICE — EXCEPT in JavaScript sources,
  // where a stdlib global taken as a VALUE (never called through this
  // path — call sites lower earlier) whose every use is an IDENTITY
  // use becomes an opaque IDENTITY TOKEN: an interned string naming
  // the global. The identity uses (builtinTokenUseOk: ===/!==, `!`
  // and conditions, Set/array membership queries, the harness's
  // knownGlobals Set) are exact — one global, one token, always
  // truthy. Anything else would observe the string carrier where Node
  // has the object (typeof "string", a callee's member reads — GH
  // #74), so it refuses by name: no runtime object exists for the
  // global here.
  {
    const sym = L.checker.getSymbolAtLocation(expr);
    if (L.isStdlibSymbol(sym) || expr.text === "globalThis") {
      {
        const conv = builtinConvFnValue(L, expr, stdlibGlobalNameOf(L, expr) ?? expr.text);
        if (conv !== null) return conv;
      }
      if (isJsSourceFile(expr.getSourceFile())) {
        const canonical = stdlibGlobalNameOf(L, expr) ?? expr.text;
        requireBuiltinTokenUse(L, expr, canonical);
        return { kind: "strLit", value: `[builtin ${canonical}]`, type: STRING, loc };
      }
      // The families with a WHY: each hint states what makes the
      // surface genuinely non-static (or what to use instead).
      const globalHints: Record<string, string | undefined> = {
        BigInt: "the BigInt function as a value has no lowering — call it directly (BigInt(x), BigInt.asIntN, BigInt.asUintN)",
        Proxy: "property-access metaprogramming has no static lowering (every property read must resolve at compile time)",
        Reflect: "reflective property access has no static lowering — read and call members directly",
        Intl: "locale- and ICU-backed behavior lives outside the static runtime (no locale data beyond localeCompare's root collation) — what lowers: the composed new Intl.NumberFormat(\"en-US\").format(x) and x.toLocaleString(\"en-US\") with default options",
        SharedArrayBuffer: "no shared-memory threads exist in a compiled program — Uint8Array is the byte storage",
        ArrayBuffer: "no free-standing ArrayBuffer value exists — typed arrays own their storage (new Uint8Array(n) allocates; new Uint8Array(new ArrayBuffer(n)) erases the buffer into the view)",
        WeakRef: "deref()-after-collect exposes GC timing — genuinely dynamic; hold a strong reference instead",
        FinalizationRegistry: "finalization callbacks expose GC timing — genuinely dynamic; release resources explicitly instead",
        eval: "runtime code evaluation cannot be compiled ahead of time",
      };
      L.noLowering(expr.text, expr, globalHints[expr.text], sym ?? undefined);
    }
  }
  // `declare const __VERSION__: string` — an ambient global NOTHING
  // defines (a bundler define in the real pipeline; scriptc has no
  // define mechanism, and neither does Node running the source —
  // the oracle). The read compiles to exactly what Node does at the
  // access: the catchable ReferenceError "<name> is not defined".
  // Stdlib/@types/node ambients never reach here (their chokepoint
  // is above); only user-file declares do.
  {
    const sym = L.resolveValueSymbol(expr);
    const decl = sym ? L.checker.declarationsOf(sym)[0] : undefined;
    if (
      decl !== undefined &&
      ts.isVariableDeclaration(decl) &&
      decl.initializer === undefined &&
      ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Ambient
    ) {
      const declared = L.mapTypeOf(L.typeOf(expr));
      // (guarded: a global the program defined stops by name here —
      // the uses that cross read it earlier, ambient-globals.ts)
      if (declared && declared.kind !== "void") return nsUndefRead(L, expr.text, expr, declared);
    }
  }
  // An ambient `declare function` nothing defines, taken as a VALUE
  // (call sites lower earlier, in lowerCall): the same story as the
  // ambient `declare const` above — Node erases the declaration and
  // the read throws the catchable ReferenceError at the access.
  {
    if (ambientUndefinedFnSymbolOf(L, expr)) {
      const t = ambientUndefReadType(L, expr);
      if (t) return nsUndefRead(L, expr.text, expr, t);
    }
  }
  // A read of a TRAP binding — a declaration whose own initializer
  // provably threw (module init unwound there), so this reference can
  // never execute: any lowering is sound, and the trap keeps the
  // shape honest. Typed by the use site when it maps, the F64 dummy
  // otherwise (never observed — never even reached).
  {
    const sym = L.resolveValueSymbol(expr);
    if (sym !== null && L.trapBindings.has(sym)) {
      const t = ambientUndefReadType(L, expr) ?? contextualUndefReadType(L, expr) ?? F64;
      return nsUndefRead(L, expr.text, expr, t);
    }
  }
  // A program CLASS NAME as a value: the classRef over the class's
  // immortal class object (member accesses and construction never
  // reach here — their hooks claim the property/new forms first).
  {
    const sym = L.resolveValueSymbol(expr);
    const classInfo = sym ? L.classBySymbol.get(sym) : undefined;
    // A GENERIC class name whose CONTEXTUAL type pins one instantiation
    // (`const B: new (v: string) => Counter<string> = Counter`): the
    // value is that instantiation's class object — the generic-fn
    // pinning rule on the static side. Unpinned references fall
    // through to classValueRef's family fence.
    if (classInfo?.generic) {
      const ctxT = L.checker.getContextualType(expr);
      const mapped = ctxT ? L.mapTypeOf(ctxT) : null;
      const instInfo = mapped?.kind === "classval" ? L.classes.get(mapped.className) : undefined;
      if (instInfo && instInfo.genericInstance?.family === classInfo) {
        return L.classValueRef(instInfo, expr);
      }
    }
    if (classInfo) {
      // A decorated name a replacing decorator can REBIND: the value
      // is the decoration result — the mutable classval global %init
      // assigned at the class statement (TC39's name binding), never
      // the declaration's own class object.
      const decoratedGlobal = classInfo.classDecorators?.valueGlobalId;
      if (decoratedGlobal !== undefined) {
        return {
          kind: "varRef",
          localId: decoratedGlobal,
          type: { kind: "classval", className: classInfo.def.name },
          loc,
        };
      }
      return L.classValueRef(classInfo, expr);
    }
    // The enum OBJECT as a value (member reads never reach here — the
    // access hooks fold them): iteration, storage, reverse lookups
    // through variables all land on this pointed fence.
    if (sym) fenceEnumObjectValue(L, expr, sym);
    // A MIXIN function as a first-class value: no runtime function
    // exists — calls instantiate a class per call site
    // (lower-mixins.ts). Generic mixins took the generic-fn value
    // fence (lowerIdentBindingRead); this names the non-generic spelling.
    if (mixinFnOfCallee(L, expr)) {
      L.unsupported(
        "SC1090",
        expr,
        `the mixin function '${expr.text}' as a value (mixin calls compile per call site — call it directly)`,
      );
    }
  }
  // A NAMESPACE object as a first-class value: members lower at their
  // qualified access sites; the object itself has no runtime
  // representation (ambient namespaces compile to Node's
  // ReferenceError instead — the object never exists at runtime).
  {
    const ns = lowerNsIdentifierValue(L, expr);
    if (ns) return ns;
  }
  // Preflight guarantees no unresolved identifiers; anything else here
  // is a blocked declaration's binding (the SC2004 cascade) or a
  // binding form we don't model yet.
  L.rejectUnresolved(expr, `the reference to '${expr.text}' (a binding form with no lowering)`);
}
