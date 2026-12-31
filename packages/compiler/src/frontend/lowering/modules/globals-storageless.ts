/* collectGlobals' module-scope declarations that register no global storage
 * (modules/globals.ts dispatches here). */
import { isFactoryDecl } from "../calls/generic-factories.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { builtinMemberRequireDecl, builtinNamespaceDestructureModuleOf } from "../builtins/imports.js";
import { calledMathConst } from "../builtins/math-consts.js";
import { createRequireBindingDecl, createRequireNamespaceDecl } from "../builtins/create-require.js";
import { isPromisifyCall } from "../builtins/exec-file.js";
import {
  bindingContextualGenericFnNodeOf,
  bindingGenericFnAliasInfoOf,
  bindingGenericFnInfoOf,
  bindingGenericFnNodeOf,
  bindingRestFnInfoOf,
  bindingRestFnNodeOf,
} from "../calls/generic-fn-bindings.js";
import { deadUnmappableBinding, nullishGenericBindingUnitOf } from "../calls/nullish-bindings.js";
import { implicitLocalFnInfoOf, implicitLocalFnNodeOf } from "../calls/implicit-instances.js";
import { numericIteratorSourceOf, provenanceElidedConstDecl } from "../stmts/var-statement.js";
import { isProtoLiteralDecl } from "../proto-literal/methods.js";
import { streamClassAliasDecl } from "../stream/module-calls.js";
import { bindingNeverWritten, stdlibGlobalAliasDecl } from "../surfaces/provenance.js";
import { trapDeclRootOf } from "../namespaces/ambient-reads.js";
import { isMixinFnBinding, mixinResultBindingClassOf } from "../lower-mixins.js";
import { deferJsCollectionDiags } from "./var-globals.js";

// A module-scope declaration that registers no global storage: elided, trap,
// nullish and dead bindings, generic / rest / implicit function bindings,
// mixins, promisify, and the builtin alias-plumbing forms. Each registers what
// it needs HERE, before any body lowers. True when the declaration is one of
// them (the caller skips its per-name globals); the statement lowering skips
// by the same tests.
export function collectStoragelessDecl(
  L: Lowerer,
  sf: ts.SourceFile,
  decl: ts.VariableDeclaration,
  isConst: boolean,
): boolean {
  // --provenance-sources: an elided pure-annotated dead const in a
  // fetched source module registers no global (the statement
  // lowering emits nothing by the same test — see
  // provenanceElidedConstDecl). Checked FIRST: the mixin/promisify
  // probes below would otherwise claim the call-initializer shape
  // and put its fences on the build.
  if (provenanceElidedConstDecl(L, decl)) return true;
  // SEMANTICS.md S161: a prototype literal is never a value. Its methods
  // are module functions and its one use, setPrototypeOf, names it
  // statically (proto-literal/).
  if (isProtoLiteralDecl(L, decl)) return true;
  // `const seal = Object.preventExtensions`, `const { freeze } = Object`:
  // calls through the constant lower as calls of the static
  // (calls/static-alias.ts); the statement lowering skips by the same test.
  if (L.staticAliases.isAliasDecl(decl)) return true;
  // A stored built-in numeric value iterator has no first-class
  // global representation. Its same-%init for-of uses are backed by
  // hidden source/cursor/done locals registered when the declaration
  // lowers; skip the unmappable iterator global here so collection
  // does not fence that statically closed protocol path.
  // Cross-function or exported uses still fence at reference sites.
  if (
    isConst &&
    ts.isIdentifier(decl.name) &&
    numericIteratorSourceOf(L, decl.initializer) !== null
  ) {
    return true;
  }
  // The trap/nullish/dead classification probes below resolve
  // symbols INSIDE the initializer, and resolution can fence (the
  // cross-block merged-namespace SC1090, resolveValueSymbol →
  // fenceCrossBlockNsRef): a fence mid-probe means the probe cannot
  // classify the declaration, not that collection dies — the
  // diagnostic is recorded, the binding falls through to ordinary
  // registration, and the statement lowering re-fences at its own
  // site (pushDiag dedupes), exactly the per-probe recovery the
  // alias/generic-fn registrations below already use.
  const classifyDiagsBefore = L.diags.length;
  const classified = (() => {
    try {
      // A TRAP declaration at file scope — the initializer's chain roots
      // at an ambient-undefined name (`declare const t: Type<string>;
      // export const out = t.pipe(...)`): Node throws the root's
      // ReferenceError evaluating the initializer, so no value ever
      // exists and no reference can ever run. No global registers; the
      // binding enters trapBindings (registered HERE, before any body
      // lowers, so hoisted-function references resolve the trap), and
      // the statement lowering emits the throw at its position.
      // Written bindings keep ordinary storage (trapDeclRootOf).
      if (trapDeclRootOf(L, decl) !== null) {
        for (const nameNode of boundIdentifiersOf(decl.name)) {
          const sym = L.checker.getSymbolAtLocation(nameNode);
          if (sym) L.trapBindings.add(sym);
        }
        return true;
      }
      // A NULLISH generic binding at file scope (`export const Mixin:
      // MixinHelperFunc = null as any`): no storage — reads know the
      // value (exprs/expr-member-fallback.ts and calls/call-early.ts claim them); the statement
      // lowering emits nothing by the same test.
      if (
        ts.isIdentifier(decl.name) &&
        nullishGenericBindingUnitOf(L, L.checker.getSymbolAtLocation(decl.name) ?? null) !== null
      ) {
        return true;
      }
      // A DEAD unmappable binding at file scope (`var xs2: typeof
      // Array;` — never read anywhere): no global, no statement, no
      // type fence for a value the program never consumes.
      if (
        ts.isIdentifier(decl.name) &&
        deadUnmappableBinding(L, L.checker.getSymbolAtLocation(decl.name) ?? null, decl)
      ) {
        return true;
      }
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
      // A probe fenced mid-classification: JS files defer the
      // recorded diagnostics to runtime fences like every other
      // collection failure; TS keeps the eager report (the
      // statement lowering re-fences at its own site — pushDiag
      // dedupes).
      deferJsCollectionDiags(L, sf, classifyDiagsBefore);
    }
    return false;
  })();
  if (classified) return true;
  if (isConst && isFactoryDecl(L, decl)) return true;
  // `const f = <T>(x: T) => x` at file scope: a generic function
  // value binding — no global exists (the binding is never read;
  // calls and pinned references monomorphize against the
  // initializer like a generic function declaration, registered
  // HERE so hoisted function bodies and cross-module references
  // resolve it). Non-qualifying shapes (reassigned bindings) fence
  // by name; the statement lowering skips (or re-fences — pushDiag
  // dedupes) by the same test.
  {
    const gfnNode = bindingGenericFnNodeOf(decl) ?? bindingContextualGenericFnNodeOf(L, decl);
    if (gfnNode) {
      try {
        bindingGenericFnInfoOf(L, decl, gfnNode);
      } catch (e) {
        if (!(e instanceof PoisonError)) throw e;
      }
      return true;
    }
  }
  // `const one = (...scopes: string[]) => …` at file scope, only ever
  // called: lowered like a function declaration (bindingRestFnNodeOf).
  // No global exists; the statement lowering skips by the same test.
  {
    const restNode = bindingRestFnNodeOf(L, decl);
    if (restNode) {
      bindingRestFnInfoOf(L, decl, restNode);
      return true;
    }
  }
  // `const hypot = Math.hypot` at file scope, only ever called: each call
  // is the direct one (builtins/math-consts.ts); the statement lowering
  // skips by the same test.
  if (calledMathConst(L, decl) !== null) return true;
  // `const h = id` at file scope — an ALIAS of a generic function:
  // registers the target's info under the alias's symbol (no global
  // exists; the binding is never read). Aliases resolve in
  // declaration order, so a chain (`const h2 = h`) registers link by
  // link; an unresolved target falls through to the ordinary global
  // registration and its fences.
  {
    let aliased = false;
    try {
      aliased = bindingGenericFnAliasInfoOf(L, decl) !== null;
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
      aliased = true; // fenced by name — no global either way
    }
    if (aliased) return true;
  }
  // `const f = (x) => ...` at file scope of an npm-static JS file
  // whose params are implicit-any: the implicit-monomorphization
  // twin of the generic binding above — no global exists; calls and
  // value references resolve through genericFnsBySymbol, and the
  // statement lowering skips by the same test.
  {
    const implicitNode = implicitLocalFnNodeOf(L, decl);
    if (implicitNode) {
      implicitLocalFnInfoOf(L, decl, implicitNode);
      return true;
    }
  }
  // `const M = (Base: Ctor) => class extends Base {…}` — a
  // NON-generic mixin function binding (generic ones took the
  // branch above): no global exists — calls instantiate the class
  // inside per site (lower-mixins.ts); the statement lowering skips
  // by the same test.
  if (isMixinFnBinding(L, decl)) return true;
  // `const Thing1 = Tagged(Derived)` — a mixin RESULT binding: the
  // binding provably holds that one call's class object forever
  // (const), so it registers like a class declaration
  // (classBySymbol) HERE — before any body lowers — and every
  // downstream path (new, statics, extends, instanceof, reads)
  // answers directly. No global exists; the statement lowering
  // skips by the same test. A poisoned instantiation reported its
  // own diagnostics — the binding registers nothing and use sites
  // fence per reference.
  if (ts.isIdentifier(decl.name) && decl.initializer !== undefined && isConst) {
    let init: ts.Expression = decl.initializer;
    while (ts.isParenthesizedExpression(init)) init = init.expression;
    if (ts.isCallExpression(init)) {
      const bindSym = L.checker.getSymbolAtLocation(decl.name);
      try {
        if (mixinResultBindingClassOf(L, bindSym)) return true;
      } catch (e) {
        if (!(e instanceof PoisonError)) throw e;
        return true;
      }
    }
  }
  // `const execFileAsync = promisify(execFile)` at file scope: no
  // global exists (the promisified function value never does) — the
  // symbol registers HERE, before any use site can lower, and the
  // statement lowering skips the declaration by the same check. A
  // bad promisify target reports here (recorded once; the statement
  // lowering poisons too, like every collectGlobals failure).
  if (ts.isIdentifier(decl.name) && decl.initializer && isPromisifyCall(L, decl.initializer)) {
    try {
      L.promisifiedExecFileDecl(decl.name, decl.initializer);
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
    }
    return true;
  }
  // `const inspect = require("util").inspect` at file scope: a
  // named import in const clothing (builtinImportOf resolves uses)
  // — no global storage; the statement lowering skips it by the
  // same test.
  if (builtinMemberRequireDecl(decl.name, decl.initializer)) return true;
  // `const require = createRequire(import.meta.url)` at file scope:
  // compile-time plumbing — no global storage; the statement
  // lowering skips it by the same test.
  if (isConst && createRequireBindingDecl(L, decl.name, decl.initializer)) return true;
  // `const fs = require("node:fs")` through that binding at file
  // scope — a namespace import in const clothing, same story.
  if (isConst && createRequireNamespaceDecl(L, decl.name, decl.initializer)) return true;
  // `const { createSign } = crypto` over a builtin NAMESPACE binding
  // at file scope: alias plumbing like the destructured-require form
  // — no storage (the statement lowering skips by the same test).
  if (builtinNamespaceDestructureModuleOf(L, decl) !== null) return true;
  // `const { NGHTTP2_CANCEL } = http2.constants` at file scope: a
  // destructure over the baked constants table — alias plumbing, no
  // global storage (the statement lowering skips it by the same
  // test).
  if (L.builtinConstantsDestructureDecl(decl.name, decl.initializer)) return true;
  // `const Writable = stream.Writable` at file scope: a stream
  // class through the namespace binding — alias plumbing, no
  // global storage (the statement lowering skips it by the same
  // test).
  if (isConst && streamClassAliasDecl(L, decl.name, decl.initializer)) return true;
  // `const process = globalThis.process` at file scope: a stdlib-
  // global snapshot — alias plumbing, no global storage (see
  // stdlibGlobalAliasDecl; the statement lowering skips it by the
  // same test).
  if ((isConst || bindingNeverWritten(L, decl.name)) && stdlibGlobalAliasDecl(L, decl.name, decl.initializer)) return true;
  return false;
}
