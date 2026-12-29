/* collectGlobals' per-name global storage for module-scope declarations: the JS
 * checked-dynamic and handle forms, then the typed registration
 * (modules/globals.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { voidVarType } from "../thenables/void-vars.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFile } from "../../program.js";
import { DYN, IrGlobal, JSVAL, canConvertToDyn, isUnitType } from "../../../ir/nodes.js";
import { dynFallbackType, importCallHandleType, uncheckedOverloadHandleCall } from "../binding-types.js";
import { dynArmDecl, dynArmGlobalDecl } from "../dyn-arm.js";
import { registerSpecGlobal, specGlobalTarget } from "../dyn-arm-spec.js";
import { isVarDeclared } from "../stmts/hoisting.js";
import { genericIfaceBindingKeepsClass } from "../classes/generics.js";
import {
  untypedContainerNew,
  jsDynHoldableInitializer,
  handleArrayPreservingCall,
  jsFrozenGlobal,
} from "./global-initializers.js";
import { isNamespaceVariable } from "../namespaces/collect.js";
import { noteVarGlobalEntryInit } from "./var-globals.js";

// JS file-scope bindings whose storage is checked-dynamic or an engine handle
// (evolving arrays, object literals, any-residue values, getter literals,
// untyped containers), and JS bindings whose strict type has no mapping (no
// global). True when the name is settled here; false leaves it to
// collectTypedBindingGlobal.
export function collectJsDynBindingGlobal(
  L: Lowerer,
  sf: ts.SourceFile,
  decl: ts.VariableDeclaration,
  nameNode: ts.Identifier,
  tag: string,
  nsPrefix: string,
  isLet: boolean,
): boolean {
  // A JS file-scope evolving ARRAY (`const mustCallChecks = [];`
  // — test/common's exit-accounting ledger): the strict type
  // (any[]) has no mapping, but the VALUE is the dyn array the
  // literal builds (lowerArrayLiteral's JS fallback) — register
  // a checked-dynamic global so separately-declared function
  // bodies (runCallChecks, _mustCallInner) reach the SAME
  // storage instead of fencing per reference. Identifier
  // declarations only: a destructured array literal binds its
  // pieces, not the array.
  if (
    isJsSourceFile(sf) && L.jsUnmapped(L.typeOf(nameNode)) &&
    ts.isIdentifier(decl.name) && nameNode === decl.name &&
    decl.initializer !== undefined && ts.isArrayLiteralExpression(decl.initializer)
  ) {
    const symbol = L.checker.getSymbolAtLocation(nameNode);
    if (symbol) {
      const g: IrGlobal = { id: `%g.${tag}${nameNode.text}`, name: nameNode.text, type: DYN, mutable: isLet };
      L.globalsBySymbol.set(symbol, g);
      L.globalsList.push(g);
    }
    return true;
  }
  // A JS file-scope OBJECT LITERAL (`const input = { foo: 'bar' }`
  // — the Node-suite trace-context idiom): JS object identity is
  // the literal's contract — the SAME object flows into untyped
  // callees, gets stamped by them, and is compared back against
  // the binding (assert.strictEqual(found, input)). A static
  // record global would re-box at every dyn crossing and lose
  // that identity, so the binding holds the dyn object itself.
  // Gated to literals that are PURE DATA WRITTEN INLINE — every
  // property a non-computed PropertyAssignment whose value is
  // dyn-representable (unmappable member types are the checked-dynamic tree
  // fallback's own case) — so shorthand aggregates (test/common's
  // export object: alias plumbing importers resolve THROUGH),
  // spreads, accessors, and literals holding unconvertible typed
  // values (a Map member) keep their static/alias stories.
  if (
    isJsSourceFile(sf) &&
    ts.isIdentifier(decl.name) && nameNode === decl.name &&
    decl.initializer !== undefined && ts.isObjectLiteralExpression(decl.initializer) &&
    decl.initializer.properties.every((p) => {
      if (!ts.isPropertyAssignment(p) || ts.isComputedPropertyName(p.name)) return false;
      const mt = L.mapTypeOf(L.typeOf(p.initializer));
      return mt === null || mt.kind === "dyn" || L.jsUnmapped(L.typeOf(p.initializer)) ||
        canConvertToDyn(mt, (id) => L.shapes.get(id), (id) => L.unions.get(id));
    })
  ) {
    const symbol = L.checker.getSymbolAtLocation(nameNode);
    if (symbol && !L.globalsBySymbol.has(symbol)) {
      const g: IrGlobal = { id: `%g.${tag}${nameNode.text}`, name: nameNode.text, type: DYN, mutable: isLet };
      L.globalsBySymbol.set(symbol, g);
      L.globalsList.push(g);
    }
    return true;
  }
  // A JS file-scope ANY-RESIDUE binding whose VALUE provably
  // lives in the checked-dynamic tree: no initializer (`let catchWarning;` —
  // test/common's warning ledger), a unit initializer (`let
  // localhostIPv4 = null;` — the lazy-cache idiom), or an
  // initializer whose own checker type is `any` (`const handler
  // = common.mustCall(cb)` — a dyn call result). Register a
  // checked-dynamic global (the evolving-array precedent above)
  // so separately-declared functions and getters reach the SAME
  // storage instead of fencing per reference. Typed-but-
  // unmappable initializers (`new Set(...)` — a real Set the
  // decl keeps as an %init local) stay OUT: forcing those into
  // the checked-dynamic tree would trade their working typed representation for
  // fences.
  if (
    isJsSourceFile(sf) && L.jsUnmapped(L.typeOf(nameNode)) &&
    ts.isIdentifier(decl.name) && nameNode === decl.name &&
    jsDynHoldableInitializer(L, decl.initializer) &&
    dynFallbackType(L, nameNode, L.typeOf(nameNode))?.kind === "dyn"
  ) {
    const symbol = L.checker.getSymbolAtLocation(nameNode);
    if (symbol && !L.globalsBySymbol.has(symbol)) {
      const g: IrGlobal = { id: `%g.${tag}${nsPrefix}${nameNode.text}`, name: nameNode.text, type: DYN, mutable: isLet };
      L.globalsBySymbol.set(symbol, g);
      L.globalsList.push(g);
      // Mutable dyn globals hold the dyn undefined from module
      // entry (the main path's rule below): a closure called
      // above the declaration reads undefined instead of
      // faulting on NULL.
      if (g.mutable) noteVarGlobalEntryInit(L, sf, g);
    }
    return true;
  }
  // A JS file-scope object literal carrying GET accessors whose
  // strict type has no mapping (the doc-printer root-indent
  // shape — a self-referential getter): the literal builds
  // ISLAND-NATIVE (the getter defines through the engine), so
  // the binding holds the HANDLE — a jsval global, so exports
  // and separately-declared functions reach the same engine
  // object.
  if (
    L.dynamic && isJsSourceFile(sf) && L.jsUnmapped(L.typeOf(nameNode)) &&
    ts.isIdentifier(decl.name) && nameNode === decl.name &&
    decl.initializer !== undefined && ts.isObjectLiteralExpression(decl.initializer) &&
    decl.initializer.properties.some((p) => ts.isGetAccessorDeclaration(p))
  ) {
    const symbol = L.checker.getSymbolAtLocation(nameNode);
    if (symbol && !L.globalsBySymbol.has(symbol)) {
      const g: IrGlobal = { id: `%g.${tag}${nsPrefix}${nameNode.text}`, name: nameNode.text, type: JSVAL, mutable: isLet };
      L.globalsBySymbol.set(symbol, g);
      L.globalsList.push(g);
    }
    return true;
  }
  // JS declarations whose STRICT type has no mapping register no
  // global at all: the declaration lowers as an %init-body LOCAL
  // whose type adopts the initializer's (lowerVarDecl's JS
  // rule — `new Set([...tokens])` becomes a real Set<string>),
  // and closures created in the init body capture it normally.
  // References from separately-declared functions cascade to
  // their own per-site runtime fences.
  // GH #183/#185: an untyped `new Map()` / `new WeakMap()` / `new
  // WeakSet()` is a dynamic container object: its binding is a
  // dynamic global, so every function reaches it.
  if (isJsSourceFile(sf) && ts.isIdentifier(decl.name) && nameNode === decl.name && untypedContainerNew(L, decl.initializer)) {
    const symbol = L.checker.getSymbolAtLocation(nameNode);
    if (symbol && !L.globalsBySymbol.has(symbol)) {
      const g: IrGlobal = { id: `%g.${tag}${nsPrefix}${nameNode.text}`, name: nameNode.text, type: DYN, mutable: isLet };
      L.globalsBySymbol.set(symbol, g);
      L.globalsList.push(g);
    }
    return true;
  }
  if (isJsSourceFile(sf) && L.jsUnmapped(L.typeOf(nameNode))) return true;
  return false;
}

// The ordinary registration of one bound name: its global's type, then the
// global itself (merged `var` redeclarations register once).
export function collectTypedBindingGlobal(
  L: Lowerer,
  sf: ts.SourceFile,
  decl: ts.VariableDeclaration,
  nameNode: ts.Identifier,
  tag: string,
  nsPrefix: string,
  isLet: boolean,
): void {
  // `var p1 = import("./m")` at file scope: the global holds the
  // island promise/handle — the import expression's only
  // production — whatever the checker's namespace type mapped to
  // (lowerVarDecl's rule at module scope; the init body assigns
  // it).
  // Unit U2b (dyn-arm-spec.ts): a module-scope fresh cast takes two
  // arms — this global holds the dynamic value.
  const specT = ts.isIdentifier(decl.name) && nameNode === decl.name ? specGlobalTarget(L, decl) : null;
  // A site whose global keeps typed storage this pass (dyn-arm.ts
  // dynArmGlobalDecl) is no dynamic-arm binding: its reads keep
  // the declared type.
  if (L.dynamic && ts.isIdentifier(decl.name) && nameNode === decl.name && specT === null &&
      dynArmDecl(L, decl) && !dynArmGlobalDecl(L, decl)) {
    const s = L.checker.getSymbolAtLocation(decl.name);
    if (s !== undefined) L.dynArmSyms.delete(s);
  }
  const handleT =
    L.dynamic && ts.isIdentifier(decl.name) && nameNode === decl.name
      ? ((specT !== null ? JSVAL : dynArmGlobalDecl(L, decl) || jsFrozenGlobal(L, sf, decl) ? (isJsSourceFile(sf) ? DYN : JSVAL) : null) ??
        importCallHandleType(decl.initializer) ??
        // An unchecked-overload call result stores the handle,
        // exactly the local rule (uncheckedOverloadHandleCall).
        (uncheckedOverloadHandleCall(L, decl.initializer) ? JSVAL : null))
      : null;
  let type = handleT ?? L.irTypeOf(nameNode);
  // An evolving-`any` array's DERIVED file-scope binding under
  // --dynamic (`const kept = fns.filter(...)` where `fns`
  // registered as the island array at its `any[]` declaration —
  // SEMANTICS.md S014's unit-H amendment): the receiver-type-
  // preserving methods answer an engine array, while tsc's
  // evolving-array analysis spells the pushed element type here
  // — the value is the truth, so the global slot holds the
  // island array (lowerVarDecl's adoption, the file-scope face).
  // Annotated declarations keep the validated-boundary fence.
  if (
    L.dynamic && ts.isIdentifier(decl.name) && nameNode === decl.name &&
    decl.type === undefined && decl.initializer !== undefined &&
    type.kind === "array" &&
    handleArrayPreservingCall(L, decl.initializer)
  ) {
    type = JSVAL;
  }
  // `const r: Repo = new MemRepo()` over an all-generic-method
  // interface: the binding keeps the initializer's CLASS
  // representation (the record shape maps empty and the width
  // copy would drop the class the generic-method calls
  // monomorphize against) — see genericIfaceBindingKeepsClass.
  if (
    type.kind === "record" && ts.isIdentifier(decl.name) && nameNode === decl.name &&
    genericIfaceBindingKeepsClass(L, decl, type)
  ) {
    const initT = L.mapTypeOf(L.typeOf(decl.initializer!));
    if (initT?.kind === "object") type = initT;
  }
  // A file-scope PATTERN over an ISLAND-bound source (`export
  // let { toString } = 1;` — the engine reads the wrapper's
  // prototype member): the bound value follows the island
  // property-read rule, so the global slot must too — declared
  // primitives exit eagerly to their static type, everything
  // else stores the HANDLE (a func-typed slot could never take
  // the engine value the desugar assigns).
  if (L.dynamic && !ts.isIdentifier(decl.name) && decl.initializer !== undefined) {
    const srcT = L.mapTypeOf(L.typeOf(decl.initializer));
    const island =
      srcT !== null &&
      (srcT.kind === "jsval" || srcT.kind === "f64" || srcT.kind === "bool" ||
        srcT.kind === "string" || isUnitType(srcT));
    if (island && type.kind !== "f64" && type.kind !== "bool" && type.kind !== "string") {
      type = JSVAL;
    }
  }
  // File-scope unit-only bindings (`var x: undefined`, `const
  // y: void = undefined`) ride the unit-only union, exactly
  // like function-scope locals (lowerVarDecl's rule).
  type = voidVarType(L, nameNode, type);
  if (type.kind === "void") L.badType(nameNode, L.typeOf(nameNode));
  // A JS file-scope FUNCTION binding whose unannotated return
  // infers a record (`const wrapped = function () { return
  // expectedResult; }`): the closure VALUE lowers with a dyn
  // return (declaredReturnType's record twin — JS object
  // literals are dyn values, and a record return would copy
  // identity away), so the binding's slot must agree or an
  // adapter would re-copy at the assignment.
  if (
    isJsSourceFile(sf) &&
    type.kind === "func" &&
    type.ret.kind === "record" &&
    decl.initializer !== undefined &&
    (ts.isFunctionExpression(decl.initializer) || ts.isArrowFunction(decl.initializer)) &&
    decl.initializer.type === undefined &&
    type.params.every((pt) => pt.kind === "dyn")
  ) {
    type = { ...type, ret: DYN };
  }
  // A file-scope JS `let x = {}`: the same checked-dynamic rule
  // lowerVarDecl applies to locals — TS's empty-object-literal
  // type admits ANY later non-nullish assignment, so the static
  // empty struct cannot hold the binding's future.
  if (isLet && type.kind === "record" && isJsSourceFile(sf)) {
    const shape = L.shapes.get(type.shapeId);
    if (shape && shape.fields.length === 0 && !shape.indexValue && !shape.tuple) type = DYN;
  }
  const symbol = L.checker.getSymbolAtLocation(nameNode);
  // Merged `var` redeclarations (`var y = 1; ...; var y = 2;` —
  // one symbol) register exactly one global; later declarations
  // are plain assignments.
  if (!symbol || L.globalsBySymbol.has(symbol)) return;
  const g: IrGlobal = {
    id: `%g.${tag}${nsPrefix}${nameNode.text}`,
    name: nameNode.text,
    type,
    mutable: isLet,
  };
  L.globalsBySymbol.set(symbol, g);
  L.globalsList.push(g);
  if (specT !== null && g.type.kind === "jsval") registerSpecGlobal(L, decl, g, specT);
  // Mutable checked-dynamic LET globals ride the same entry
  // init, so the slot is never NULL. A closure that can run
  // above the declaration statement does not observe it: its
  // access is guarded by the module-TDZ analysis
  // (module-tdz.ts) and throws Node's ReferenceError there.
  // A namespace's variable has no such guard, and reading a union's null
  // crashes: a union is undefined from the start too. That only fills the
  // null; which writes are kept or lost doesn't depend on it.
  const unguardedUnion = g.type.kind === "union" && decl.initializer === undefined && isNamespaceVariable(decl);
  if (isVarDeclared(decl) || (g.type.kind === "dyn" && g.mutable) || unguardedUnion) {
    noteVarGlobalEntryInit(L, sf, g);
  }
}
