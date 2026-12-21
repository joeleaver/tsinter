/* Island-boundary lowering: island-expression detection (isIslandExpr,
 * the test in front of every engine-op lowering), the --dynamic gate on
 * every ISLAND_SURFACE lowering, and the island-backed ambient global
 * functions (parseFloat, isFinite). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { ISLAND_SURFACE, IslandFnEntry } from "../surfaces/island.js";
import { requiresDynamicApiDiag } from "../../../diagnostics/registry/dynamic.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { moduleNsSourceFileOf } from "../namespaces/references.js";
import { PoisonError } from "../lower-errors.js";
import { own } from "../own.js";
import { isArrayNarrowed } from "../isarray-narrowing.js";
import { isLibArrayLikeType } from "../../types/array-like.js";

/** A property or element read whose checker type is the standard
 * library's `ArrayLike<T>` (`parts.positions`): a dyn slot. */
export function isArrayLikeMember(L: Lowerer, node: ts.Expression): boolean {
  let e: ts.Expression = node;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (!ts.isPropertyAccessExpression(e) && !ts.isElementAccessExpression(e)) return false;
  return isLibArrayLikeType(L.checker.getNonNullableType(L.typeOf(e)), L.typeCtx);
}

/** True iff the checker's type for this node maps to jsval ('any') —
   * the island test in front of every engine-op lowering (receivers,
   * callees, assignment targets). ALSO true for an identifier bound to an
   * island-HANDLE local whose declared type says otherwise (`const {
   * readFileSync } = await import("fs")` — the binding's declared
   * function/Buffer type never held the value; the handle is the value's
   * only story), so its uses dispatch to engine ops instead of
   * re-reporting the declared type. The one exclusion is promise-mapped
   * declared types: a package promise held as a handle keeps its existing
   * checker-driven dispatch (the await/.catch bridge lowerings own it). */
  export function isIslandExpr(L: Lowerer, node: ts.Expression): boolean {
    // The `arguments` binding of a compiled function is never an island
    // value (its IArguments type absorbs to jsval through the `any` index
    // signature once `any` maps — unit U1a); its own lowerings claim it.
    if (L.sharedDynamic && ts.isIdentifier(node) && node.text === "arguments" && L.typeOf(node).getSymbol()?.name === "IArguments") return false;
    // A program module's namespace binding (`core` under `import * as core`,
    // or a nested `core.util`) is never an island value, whatever its
    // namespace type maps to (one `any`-typed export makes it jsval): its
    // members resolve statically at their qualified access sites, and a
    // value use takes the namespace fences. zod's `core.$constructor(...)`
    // and `core.config()` inside its JS functions.
    if (moduleNsSourceFileOf(L, node) !== null) return false;
    // The receiver a dynamic chain's guard bound (`h.x` inside `h.x?.a.b`).
    if (L.sharedDynamic && L.chainRecvByNode.get(node)?.type.kind === "jsval") return true;
    // One world without the engine (U1b): a member of a BUILTIN value
    // (`EventEmitter.setMaxListeners`, `events.EventEmitter.x`,
    // `URL.revokeObjectURL`) that a JS source's checker types 'any' is
    // never an island value — no engine object exists; the builtin
    // surfaces own it (and fence what they do not model).
    if (L.sharedDynamic && ts.isPropertyAccessExpression(node) && isJsSourceFile(node.getSourceFile())) {
      const recv = node.expression;
      if (L.builtinMemberOf(node) !== null) return false;
      if (ts.isPropertyAccessExpression(recv) && L.builtinMemberOf(recv) !== null) return false;
      if (ts.isIdentifier(recv) && (L.builtinImportOf(recv) !== null || L.isStdlibSymbol(L.checker.getSymbolAtLocation(recv)))) return false;
    }
    // One world without the engine (U1b): a JS local the lowering holds
    // TYPED although the checker says 'any' (an implicit-any parameter in
    // a per-site instance — `merge(target, source)` instantiated with
    // (number[], number[])), and a member of one, are that typed value:
    // its own lowerings answer, as on main.
    // (A member typed the standard library's `ArrayLike<T>` is not that
    // case: its slot holds the dynamic value whatever the base's type,
    // types/array-like.ts.)
    if (L.sharedDynamic && (isJsSourceFile(node.getSourceFile()) || !L.engine) && !isArrayLikeMember(L, node)) {
      let base: ts.Expression = node;
      while (ts.isParenthesizedExpression(base)) base = base.expression;
      if (ts.isPropertyAccessExpression(base) || ts.isElementAccessExpression(base)) {
        base = base.expression;
        while (ts.isParenthesizedExpression(base)) base = base.expression;
      }
      // (Nor is a name an array predicate narrowed to `any[]`: it is read
      // through its array's view, isarray-narrowing.ts.)
      if (ts.isIdentifier(base) && base.text !== "arguments" && !isArrayNarrowed(L, base) && !isArrayNarrowed(L, node)) {
        const t = L.peekLocal(base)?.type;
        const islandElems = t?.kind === "array" && (t.elem.kind === "jsval" || t.elem.kind === "dyn");
        if (t !== undefined && !islandElems && !L.nestsJsval(t) && ["array", "record", "object", "f64", "string", "bool", "union", "map", "set"].includes(t.kind)) return false;
      }
    }
    // (`readonly [A, B]` narrows to `readonly [A, B] & any[]`, which maps
    // to no single type.)
    if (L.sharedDynamic && isArrayNarrowed(L, node)) return true;
    const mapped = L.mapTypeOf(L.typeOf(node));
    if (mapped?.kind === "jsval") return true;
    if (mapped?.kind !== "promise" && ts.isIdentifier(node)) {
      const local = L.peekLocal(node);
      if (local?.type.kind === "jsval") return true;
      // File-scope handle bindings (a module global slotted jsval by the
      // island-pattern or unchecked-overload rules) take the same rule as
      // locals: the handle is the value's only story.
      if (!local && L.globalOf(node)?.type.kind === "jsval") return true;
    }
    return false;
  }

/** The gate on every ISLAND_SURFACE lowering: under --dynamic the caller
   * proceeds to engine ops; without it the use site is a per-site SC2012
   * (poison-recovered, so every site in the program reports — and the
   * coverage report groups them under "runs with --dynamic"). */
  export function requireDynamicApi(L: Lowerer, feature: string, node: ts.Node): void {
    // (One world in a JavaScript source without the engine — U1b: the
    // engine API is still absent, so the JS lane's named fence stands, as
    // on main.)
    if (L.dynamic && !(L.sharedDynamic && !L.engine && isJsSourceFile(node.getSourceFile()))) return;
    L.pushDiag(requiresDynamicApiDiag(feature, locOf(node)));
    throw new PoisonError();
  }

/** Resolves an identifier to an island-backed ambient GLOBAL function
   * (parseFloat, isFinite). Provenance, not name: the
   * symbol's declaration must live in the ambient file, so a user function
   * named `parseFloat` never matches. */
  export function islandGlobalFnOf(L: Lowerer, ident: ts.Identifier): IslandFnEntry | null {
    const entry = own(ISLAND_SURFACE.globals, ident.text);
    if (!entry) return null;
    const symbol = L.resolveValueSymbol(ident);
    if (!symbol || !L.isStdlibSymbol(symbol)) return null;
    return entry;
  }
