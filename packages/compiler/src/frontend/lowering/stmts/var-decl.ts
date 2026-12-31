/* One variable declaration with a plain identifier name (lowerVarDecl). */
import * as ts from "../../ts7/adapter.js";
import { voidVarType } from "../thenables/void-vars.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { dynFallbackType, dynUndefinedExpr, importCallHandleType, neverTaintedJsType, uncheckedOverloadHandleCall } from "../binding-types.js";
import { DYN, F64, IrExpr, IrStmt, IrType, JSVAL, UNDEFINED_T, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { onlyStubTouches } from "../stub-builtins.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { lowerMathConstDecl } from "../builtins/math-consts.js";
import { stdlibGlobalAliasDecl, bindingNeverWritten } from "../surfaces/provenance.js";
import { nsUndefRead, trapDeclRootOf } from "../namespaces/ambient-reads.js";
import { isNamespaceVariable } from "../namespaces/collect.js";
import { bindingContextualGenericFnNodeOf, bindingGenericFnAliasInfoOf, bindingGenericFnInfoOf, bindingGenericFnNodeOf, bindingRestFnInfoOf, bindingRestFnNodeOf } from "../calls/generic-fn-bindings.js";
import { deadUnmappableBinding, nullishGenericBindingUnitOf } from "../calls/nullish-bindings.js";
import { implicitLocalFnInfoOf, implicitLocalFnNodeOf } from "../calls/implicit-instances.js";
import { evolvedArrayType } from "./evolving-array.js";
import { isMixinFnBinding, mixinResultBindingClassOf } from "../lower-mixins.js";
import { genericIfaceBindingKeepsClass } from "../classes/generics.js";
import { streamClassAliasDecl } from "../stream/module-calls.js";
import { builtinMemberRequireDecl } from "../builtins/imports.js";
import { createRequireBindingDecl, createRequireNamespaceDecl } from "../builtins/create-require.js";
import { testedInitializer } from "../isarray-static-read.js";
import { isVarDeclared, hoistVarBinding } from "./hoisting.js";
import { jsvalFlavoredType } from "./jsval-patterns.js";
import { provenanceElidedConstDecl } from "./var-statement.js";
import { declaredListMap } from "../containers/empty-list-map.js";
import { inSlot } from "../exprs/slot-map.js";

/** The union a JavaScript `let` binding of class type `t` must hold: the
 * mapped type of some later assignment's right-hand side that is `t` plus
 * unit arms (null/undefined) only; null when every assignment fits `t`. */
function jsLetAssignedUnion(L: Lowerer, decl: ts.VariableDeclaration, sym: ts.Symbol, t: IrType): IrType | "dynamic" | null {
  let scope: ts.Node = decl;
  while (scope.parent !== undefined && !ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isForStatement(scope) && !ts.isFunctionLike(scope)) scope = scope.parent;
  let found: IrType | "dynamic" | null = null;
  const visit = (n: ts.Node): void => {
    if (found === "dynamic") return;
    if (
      ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(n.left) && L.checker.getSymbolAtLocation(n.left) === sym
    ) {
      let mapped: IrType | null = null;
      try {
        mapped = L.mapTypeOf(L.typeOf(n.right));
      } catch {
        mapped = null;
      }
      if (mapped?.kind === "jsval" || mapped?.kind === "dyn") found = "dynamic";
      else if (mapped?.kind === "union" && found === null) {
        const arms = L.unions.get(mapped.unionId)?.arms ?? [];
        if (arms.some((a) => typeEquals(a, t)) && arms.every((a) => typeEquals(a, t) || isUnitType(a))) found = mapped;
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(scope);
  return found;
}

/** `tested`: the initializer, where the caller has already had it lowered as
 * the typed read of a tested list's element (testedInitializer). (The TDZ box
 * below leaves it unused and lowers the initializer itself, so the index is
 * still evaluated once. The read turns away a constant that a function
 * captures.) */
export function lowerVarDecl(L: Lowerer, decl: ts.VariableDeclaration, isLet: boolean, tested: IrExpr | null = null): IrStmt | null {
    // --provenance-sources: an elided pure-annotated dead const emits
    // nothing (collectGlobals registered no global by the same test —
    // see provenanceElidedConstDecl). Checked FIRST: the mixin/alias
    // probes below would otherwise claim the call-initializer shape and
    // put its fences on the build.
    if (provenanceElidedConstDecl(L, decl)) return null;

    // A TRAP declaration — the initializer's chain roots at an
    // ambient-undefined name (`declare function factory...; const make =
    // factory<T>()`): Node throws the root's ReferenceError while
    // evaluating the initializer, module init unwinds THERE, and nothing
    // after — including every reference to this binding — ever runs. The
    // statement lowers to exactly that throw; the binding registers as a
    // trap (references lower to the same never-reached shape), and no
    // storage or type mapping is needed for a value that never exists.
    // Written bindings keep ordinary storage (trapDeclRootOf) — the
    // initializer read still lowers to the root's throw below.
    {
      const root = trapDeclRootOf(L, decl);
      if (root !== null) {
        for (const nameNode of boundIdentifiersOf(decl.name)) {
          const sym = L.checker.getSymbolAtLocation(nameNode);
          if (sym) L.trapBindings.add(sym);
        }
        return {
          kind: "exprStmt",
          expr: nsUndefRead(L, root.text, decl.initializer!, F64),
          loc: locOf(decl),
        };
      }
    }
    if (!ts.isIdentifier(decl.name)) L.unsupported("SC1031", decl.name);

    // A NULLISH generic binding (`const i: I<A & B> = null as any` — the
    // declared type has no mapping, the value is provably null/undefined
    // forever): no storage exists; reads know the value (member reads and
    // method calls lower to Node's exact TypeError, nullish-to-nullish
    // flows to nothing), so the declaration emits nothing.
    if (nullishGenericBindingUnitOf(L, L.checker.getSymbolAtLocation(decl.name) ?? null) !== null) {
      return null;
    }

    // A DEAD unmappable binding (`var xs2: typeof Array;`, the write-only
    // `var f2: { <T, U>(x: T, y: U): T }`): never read anywhere in the
    // program, its initializer (if any) a side-effect-free value — Node
    // materializes the value and drops it, zero observable effect — so
    // the declaration emits nothing instead of fencing on a type the
    // program never consumes.
    if (deadUnmappableBinding(L, L.checker.getSymbolAtLocation(decl.name) ?? null, decl)) {
      return null;
    }

    // An initializer-LESS declaration named `module` or `exports` at the
    // top level of an import/export-free TS file shadows the CommonJS
    // wrapper binding: Node hosts such a file as CJS, where
    // `var module: any;` leaves the REAL module object visible (var
    // re-declaration keeps the wrapper's value) — a compiled module would
    // read undefined where Node reads the module object, so the shape
    // fences instead of diverging. Files with ESM syntax have no wrapper
    // and keep the plain-variable lowering.
    if (
      !decl.initializer &&
      (decl.name.text === "module" || decl.name.text === "exports") &&
      ts.isVariableStatement(decl.parent.parent) &&
      ts.isSourceFile(decl.parent.parent.parent) &&
      !isJsSourceFile(decl.getSourceFile()) &&
      !decl.getSourceFile().statements.some(
        (s) =>
          ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isExportAssignment(s) ||
          (ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true),
      )
    ) {
      L.unsupported(
        "SC1090",
        decl.name,
        `initializer-less top-level declarations named '${decl.name.text}' in an import/export-free file (Node hosts the file as CommonJS, where the wrapper's own binding keeps its value — the declaration reads as the module object there, which has no lowering; rename the variable or give it an initializer)`,
      );
    }

    // `const execFileAsync = promisify(execFile)` — the one lowered
    // util.promisify shape: the binding registers (calls through it lower
    // to the interned async-exec helper; value uses fence) and the
    // declaration itself emits nothing — the promisified function value
    // never exists at runtime. collectGlobals skipped registering a
    // module global for it by the same test.
    if (L.promisifiedExecFileDecl(decl.name, decl.initializer)) return null;

    // `const inspect = require("util").inspect` — a named import in const
    // clothing: builtinImportOf resolves uses through the module tables;
    // the declaration is alias plumbing and emits nothing (collectGlobals
    // skipped its global by the same test).
    if (builtinMemberRequireDecl(decl.name, decl.initializer)) return null;

    // `const require = createRequire(import.meta.url)` — compile-time
    // plumbing: each call through the binding resolves per site
    // (lowerCreateRequireCall); no storage, no code (collectGlobals
    // skipped its global by the same test).
    if (!isLet && createRequireBindingDecl(L, decl.name, decl.initializer)) return null;

    // `const fs = require("node:fs")` through that binding — a builtin
    // namespace import in const clothing: alias plumbing, no storage
    // (builtinNamespaceModuleOf resolves member uses).
    if (!isLet && createRequireNamespaceDecl(L, decl.name, decl.initializer)) return null;

    // `const { NGHTTP2_CANCEL } = http2.constants` — a destructure over
    // the baked constants table: alias plumbing, no storage (uses read
    // their literals via builtinConstantBindingOf; collectGlobals skipped
    // the globals by the same test).
    if (L.builtinConstantsDestructureDecl(decl.name, decl.initializer)) return null;

    // `const Writable = stream.Writable` — a stream class through the
    // namespace binding: alias plumbing, no storage (uses resolve through
    // builtinStreamInfoOf's alias following).
    if (!isLet && streamClassAliasDecl(L, decl.name, decl.initializer)) return null;

    // `const process = globalThis.process` — a stdlib-global snapshot:
    // alias plumbing (see stdlibGlobalAliasDecl), no storage, no code.
    if ((!isLet || bindingNeverWritten(L, decl.name)) && stdlibGlobalAliasDecl(L, decl.name, decl.initializer)) return null;

    // `const f = <T>(x: T) => x` — a generic function value binding: the
    // initializer monomorphizes per call-site-resolved signature exactly
    // like a generic function declaration (bindingGenericFnInfoOf —
    // file-scope declarations registered at collection, block-scoped ones
    // here, before any use in source order can lower), the binding has no
    // runtime value, and the statement emits nothing. Non-qualifying
    // shapes (reassigned bindings, declarations inside functions) fence
    // by name inside; a collection-time report dedupes.
    {
      const gfnNode = bindingGenericFnNodeOf(decl) ?? bindingContextualGenericFnNodeOf(L, decl);
      if (gfnNode) {
        bindingGenericFnInfoOf(L, decl, gfnNode);
        return null;
      }
    }

    // A called-only rest-parameter arrow binding (bindingRestFnNodeOf):
    // registered at collection; the statement emits nothing.
    {
      const restNode = bindingRestFnNodeOf(L, decl);
      if (restNode) {
        bindingRestFnInfoOf(L, decl, restNode);
        return null;
      }
    }

    // `const hypot = Math.hypot`, only ever called: each call is the direct
    // one (builtins/math-consts.ts), and the const holds nothing.
    {
      const math = lowerMathConstDecl(L, decl);
      if (math !== undefined) return math;
    }

    // `const h = id` — an ALIAS of a generic function: the alias's symbol
    // registers the target's info (calls and pinned values resolve like
    // the target's own name), the binding has no runtime value, and the
    // statement emits nothing (collectGlobals skipped module-scope
    // globals by the same test; block-scoped aliases register here).
    if (bindingGenericFnAliasInfoOf(L, decl)) return null;

    // `const knownBy = (cmd) => ...` — an IMPLICIT-ANY function-value
    // binding in npm-static JS (function-scope bindings register here, in
    // source order before any use can lower; file-scope ones registered at
    // collection): calls monomorphize per argument types like a generic
    // binding, the binding has no runtime value, and the statement emits
    // nothing. Non-qualifying shapes (captures, reassignment, typed
    // params) answered null and keep today's closure story.
    {
      const implicitNode = implicitLocalFnNodeOf(L, decl);
      if (implicitNode) {
        implicitLocalFnInfoOf(L, decl, implicitNode);
        return null;
      }
    }

    // `const M = (Base: Ctor) => class extends Base {…}` — a NON-generic
    // mixin function binding: no runtime value exists (calls instantiate
    // per site — lower-mixins.ts); the statement emits nothing
    // (collectGlobals skipped its global by the same test).
    if (!isLet && isMixinFnBinding(L, decl)) return null;

    // `const Thing1 = Tagged(Derived)` — a mixin RESULT binding
    // (registered like a class declaration by collectGlobals; block-scoped
    // spellings fence inside the instantiation's position check): the
    // binding IS the instantiation's immortal class object — no storage,
    // no code. The demand here is idempotent (cached per call site) and
    // owns the diagnostics when the instantiation fences.
    if (!isLet && ts.isIdentifier(decl.name) && decl.initializer !== undefined) {
      let init: ts.Expression = decl.initializer;
      while (ts.isParenthesizedExpression(init)) init = init.expression;
      if (ts.isCallExpression(init) && mixinResultBindingClassOf(L, L.checker.getSymbolAtLocation(decl.name))) {
        return null;
      }
    }

    // File-scope declarations were pre-registered as module globals: the
    // "declaration" inside the init function is just the first assignment
    // (statics are zero/NULL-initialized; uninitialized globals need no
    // statement at all).
    const declSymbol = L.checker.getSymbolAtLocation(decl.name);
    const g = declSymbol ? L.globalsBySymbol.get(declSymbol) : undefined;
    if (g) {
      if (!decl.initializer) {
        // `let x: string | undefined;` at file scope: READABLE before any
        // assignment — JS gives undefined, so the slot must hold the
        // interned undefined arm, not stay NULL (a tag test on NULL would
        // fault). A union without that arm holds the unions' undefined
        // (S119). Any other global whose undefined is null needs no
        // statement.
        // `var x: string | undefined;` emits nothing HERE: its undefined
        // arm was assigned at the file init's entry (lowerFileInit's var
        // hoisting), and re-running the statement — a declaration inside
        // a loop — must NOT reset the persisting binding.
        if (isVarDeclared(decl)) return null;
        // Checked-dynamic globals hold the dyn undefined from their
        // declaration statement on; the rest ride unassignedGlobalInit.
        // A namespace's union without an undefined arm got its undefined at
        // the program's start (collectTypedBindingGlobal), and no dead zone
        // stops a write before this line: in Node one made inside the
        // namespace stays, so nothing is assigned here.
        const loc = locOf(decl);
        const wrapped = g.type.kind === "dyn" ? dynUndefinedExpr(loc)
          : isNamespaceVariable(decl) ? L.unassignedSlotInit(g.type, loc) : L.unassignedGlobalInit(g.type, loc);
        if (wrapped) return { kind: "assign", localId: g.id, value: wrapped, loc };
        return null;
      }
      const init = L.lowerExprExpecting(decl.initializer, g.type);
      return { kind: "assign", localId: g.id, value: init, loc: locOf(decl) };
    }

    // A forward-captured const pre-declared as a TDZ box (an earlier
    // function in this scope captured it — predeclareForwardCapture): the
    // binding and its scope-entry varDecl already exist; the source
    // declaration is the one initializing `assign` into the shared box.
    const pre = declSymbol ? L.tdzPredeclared.get(declSymbol) : undefined;
    if (pre && decl.initializer) {
      L.tdzPredeclared.delete(declSymbol!);
      const init = L.lowerExprExpecting(decl.initializer, pre.type);
      return { kind: "assign", localId: pre.id, value: init, loc: locOf(decl) };
    }

    // `var x = e` — an ASSIGNMENT into the function-scoped hoisted slot
    // (hoistVarBinding mints it on first encounter and pushes its varDecl
    // at the function root). Hoist-before-init so `var f = function () {
    // f(); }` resolves the self-reference to the binding it initializes.
    // `var x;` alone emits nothing: the binding exists (undefined-armed
    // types already hold the interned undefined arm), and a declaration
    // re-run in a loop must not reset the persisting value.
    if (isVarDeclared(decl) && declSymbol) {
      const local = hoistVarBinding(L, declSymbol, decl.name);
      if (!decl.initializer) return null;
      const init = L.lowerExprExpecting(decl.initializer, local.type);
      return { kind: "assign", localId: local.id, value: init, loc: locOf(decl) };
    }

    if (!decl.initializer) {
      // `let x: number;` — declared, uninitialized. tsc rejects most reads
      // before assignment (TS2454), not all (`x!`, a closure's; S119), and
      // an uninitialized const (TS1155).
      // Unannotated `let x;` is an evolving `any` — the checked-dynamic
      // binding fallback (irTypeOf → dynFallbackType).
      // Undefined-armed unions (`let x: string | undefined;`) are readable
      // immediately (the type covers the unassigned state), so they
      // initialize to the interned undefined arm like an omitted optional.
      let type = L.irTypeOf(decl.name);
      // `var v: void;` / `let x: undefined;` — a unit-only binding rides
      // the unit-only union (its undefined arm is the unassigned state,
      // which is also the only state).
      type = voidVarType(L, decl.name, type);
      if (type.kind === "void") L.badType(decl.name, L.typeOf(decl.name));
      const local = L.declareLocal(decl.name, decl.name.text, type, isLet);
      // tsc's definite-assignment analysis never guards `any` reads, so
      // uninitialized bindings must hold their world's undefined, never
      // NULL: unions the interned arm, dyn the dyn undefined, jsval the
      // engine's — all readable immediately, exactly Node.
      const init = type.kind === "dyn" ? dynUndefinedExpr(locOf(decl)) : L.unassignedSlotInit(type, locOf(decl));
      return { kind: "varDecl", localId: local.id, init, loc: locOf(decl) };
    }

    // Initializer first: `const f = () => ...` should report the arrow
    // function (with its hint), not the unmappable declared type. If it
    // poisons, still declare the local when its type is representable, so
    // later references to this name don't produce cascading errors.
    let init: IrExpr;
    const initDiagsBefore = L.diags.length;
    // A TypeScript evolving-array const (`const xs = []` then pushes) holds
    // the type tsc evolves it to (stmts/evolving-array.ts).
    const evolved = evolvedArrayType(L, decl);
    const given = decl.initializer;
    // (Without an annotation the local has the type its initializer has.)
    const declared = decl.type !== undefined ? () => L.mapTypeOf(L.typeOf(decl.name)) ?? undefined : undefined;
    try {
      init = evolved !== null
        ? L.lowerExprExpecting(decl.initializer, evolved)
        : (tested ?? testedInitializer(L, decl) ?? declaredListMap(L, decl) ?? inSlot(L, given, declared, () => L.lowerExpr(given)));
    } catch (e) {
      // R2 (S129): no salvage after a stub touch — the binding's uses are
      // the SC2004 cascade, which defers with the touch's fence.
      if (e instanceof PoisonError && !onlyStubTouches(L, L.diags.slice(initDiagsBefore))) {
        const salvaged = L.mapTypeOf(L.typeOf(decl.name));
        if (salvaged && salvaged.kind !== "void") {
          L.declareLocal(decl.name, decl.name.text, salvaged, isLet);
        }
      }
      throw e;
    }
    // A dyn initializer under an unmappable declared type (`const ws =
    // pkg.workspaces` — the lowering world types the unknown-receiver read
    // `any`, which a static build cannot hold): the VALUE is a dyn
    // subtree, so the local stays dyn — later narrowing tests and checked
    // casts read it like any JSON.parse result.
    // `const p = import("./m")` / `const ns = await import("./m")`: the
    // island promise/handle is the import expression's only production —
    // the binding holds it, whatever the checker's namespace type mapped
    // to (the island-HANDLE local story). Below that: a never-tainted JS
    // binding type (`const cmd = ['pwd', []]` infers (string | never[])[])
    // is inference residue, not element information — unmappable, so the
    // dyn initializer keeps the binding checked-dynamic.
    const bindingTainted = neverTaintedJsType(L, decl.name, L.typeOf(decl.name));
    let type =
      (L.dynamic &&
      (init.type.kind === "jsval" ||
        (init.type.kind === "promise" && init.type.inner.kind === "jsval"))
        ? (importCallHandleType(decl.initializer) ??
          // An unchecked-overload call result (the resolved overload's
          // return type was never checked against the jsval-returning
          // implementation): the binding stores the handle — see
          // uncheckedOverloadHandleCall.
          (init.type.kind === "jsval" && uncheckedOverloadHandleCall(L, decl.initializer) ? JSVAL : null))
        : null) ??
      // The runtime-world local rule, dyn side (383(d)'s dispatch stance —
      // the island-HANDLE local rule's mirror): a binding whose
      // INITIALIZER lowered checked-dynamic stays dyn even where the
      // checker spells 'any' (`const parsers = options.parsers ?? {}` over
      // an 'object'-typed bag — the read is a dyn keyed read). Marshaling
      // into the engine here would deep-copy data and sever aliasing; the
      // value's world is the honest dispatch, and every use site already
      // handles dyn (validated exits, routed engine ops for wrapped
      // island members).
      (L.dynamic && init.type.kind === "dyn" && jsvalFlavoredType(L.mapTypeOf(L.typeOf(decl.name)) ?? DYN) ? DYN : null) ??
      (bindingTainted ? null : L.mapTypeOf(L.typeOf(decl.name))) ??
      (init.type.kind === "dyn" ? DYN : null) ??
      // The host-fetch slice without --dynamic (the host supplies fetch,
      // SEMANTICS.md S098): a value the module's fetch minted under a
      // declared type with no static mapping (`const ab = await
      // res.arrayBuffer()`) stays the handle it is, as the --dynamic rule
      // above keeps it.
      (!L.dynamic && init.type.kind === "jsval" ? JSVAL : null);
    // A JS `let x = {}`: TS's empty-object-literal type admits ANY later
    // non-nullish assignment (`envs = {}`, later `envs =
    // Object.fromEntries(...)` — tsc accepts every such write, since
    // everything is assignable to `{}`), so the static EMPTY struct shape
    // cannot hold the binding's future. The binding is checked-dynamic
    // instead (irTypeOf's JS story): writes dynFrom, typed exits dynCheck.
    // Const keeps the static empty record — no reassignment exists.
    if (isLet && type?.kind === "record" && isJsSourceFile(decl.getSourceFile())) {
      const shape = L.shapes.get(type.shapeId);
      if (shape && shape.fields.length === 0 && !shape.indexValue && !shape.tuple) type = DYN;
    }
    // A JS `const leaked = [];` (the evolving-array idiom — test/common's
    // leak ledger): tsc types the binding by its LATER pushes, but this
    // frontend answers the declaration name with the uninhabited never[],
    // whose f64-element representation cannot hold the binding's future —
    // pushes of anything non-numeric would fence and typed exits would
    // mismatch the checker's evolved reads downstream. The binding is
    // checked-dynamic instead (the `let x = {}` stance, and
    // modules/globals-bindings.ts' file-scope evolving-array rule): pushes ride the dyn array, typed
    // exits dynCheck.
    if ((type === null || type.kind === "array") && isJsSourceFile(decl.getSourceFile())) {
      let initExpr: ts.Expression = decl.initializer;
      while (ts.isParenthesizedExpression(initExpr)) initExpr = initExpr.expression;
      if (ts.isArrayLiteralExpression(initExpr) && initExpr.elements.length === 0) {
        const t = L.typeOf(decl.name);
        if (L.checker.isArrayType(t)) {
          const elem = L.checker.getTypeArguments(t as ts.TypeReference)[0];
          if (elem !== undefined && (elem.flags & (ts.TypeFlags.Never | ts.TypeFlags.Any)) !== 0) type = DYN;
        }
      }
    }
    if (evolved !== null) type = evolved;
    // A JS binding holding an OOB-SAFE indexed read (`elem | undefined` —
    // the --npm-static last-element probe) where the checker spells the
    // bare element: the binding adopts the union — the idiom's next line
    // is the truthiness guard, which narrows it right back.
    if (
      type !== null && init.type.kind === "union" && isJsSourceFile(decl.getSourceFile()) &&
      L.armTag(init.type.unionId, UNDEFINED_T) >= 0 &&
      typeEquals(L.stripUndefinedArm(init.type), type)
    ) {
      type = init.type;
    }
    // A JS binding whose checker type spells a FUNCTION but whose VALUE is
    // already checked-dynamic (`const cb = mustCall(fn)` — the helper's
    // return rides its own box): keep the box. Extracting into the spelled
    // static signature would wrap an arity-narrowing adapter that DROPS
    // arguments JS would deliver; calls through the dyn binding take the
    // boxed thunk's JS arity instead.
    if (type?.kind === "func" && init.type.kind === "dyn" && isJsSourceFile(decl.getSourceFile())) {
      type = DYN;
    }
    // A checker-`any` CONST whose initializer lowered to a STATIC type
    // (`const name = rawName ? rawName.replace(...) : null` — the
    // dyn-receiver machinery and the any-ternary join answer static IR):
    // adopt the initializer's type. Checker-`any[]` decls take the same
    // rule (`const tlds = Array.isArray(u) ? u : [u]` — tsc's readonly
    // Array.isArray quirk types the ternary any[], while the arms lower
    // to the union's real array arm). Const only — an evolving-`any`
    // `let` may be reassigned a different shape later; genuine `any`
    // only — every other unmappable keeps its own diagnostic.
    // (One world in JS sources without the engine — U1b: a checker-`any`
    // const maps to the island type now, but main's rule still answers —
    // the initializer's static value is the binding's truth.)
    const jsAnyIsland = type?.kind === "jsval" && L.sharedDynamic && !L.engine && isJsSourceFile(decl.getSourceFile()) &&
      (L.typeOf(decl.name).flags & ts.TypeFlags.Any) !== 0;
    if (
      (type === null || jsAnyIsland) && !isLet &&
      ((L.typeOf(decl.name).flags & ts.TypeFlags.Any) !== 0 ||
        (L.checkerAnyArray(decl.name) && init.type.kind === "array") ||
        // JS declarations carry no annotations: an unmappable inferred
        // type (a union with a fence-folded arm — the typeof-'bigint'
        // dual-mode ternary) adopts the initializer's static type, the
        // same rule genuine `any` consts take.
        isJsSourceFile(decl.getSourceFile())) &&
      init.type.kind !== "void" && init.type.kind !== "caught" && init.type.kind !== "jsval" &&
      !isUnitType(init.type)
    ) {
      type = init.type;
    }
    if (!type) {
      // The JS declaration fallback (irTypeOf's story): the binding holds
      // the checked-dynamic kind when even the initializer's type has no
      // static home.
      const js = dynFallbackType(L, decl.name, L.typeOf(decl.name));
      if (js) type = js;
    }
    if (!type) L.badType(decl.name, L.typeOf(decl.name));
    // `const x: void = undefined` / `let y: undefined = undefined`: the
    // unit-only union — the initializer's unit literal wraps into its arm
    // like any optional completion. Non-literal void initializers (a
    // void CALL's result) keep their fence at the coercion below.
    type = voidVarType(L, decl.name, type);
    if (type.kind === "void") L.badType(decl.name, L.typeOf(decl.name));
    // A PACKAGE promise stored in a local stays an island HANDLE — the
    // engine's promise has no static promise value to coerce into. Awaits
    // and .catch/.finally chains on the local bridge per use site (each
    // bridge is an independent observer of the same settlement).
    if (init.type.kind === "jsval" && type.kind === "promise") type = JSVAL;
    // An island value under an `any[]`-declared LOCAL spelling stays an
    // island HANDLE too (the runtime-world rule): the jsval-element-array
    // exit is a CALL-boundary conversion (the loadPlugins param ABI) —
    // converting a local would strand the engine's own prototypes
    // (join/map/... on a native handle-element array), where the handle
    // routes every use engine-side.
    if (init.type.kind === "jsval" && type.kind === "array" && type.elem.kind === "jsval") {
      type = JSVAL;
    }
    // An island ARRAY under an unannotated declaration whose checker type
    // spells elements no exit can carry (`const kept = fns.filter(...)`
    // over an evolving-`any` closure array — tsc types the result by the
    // pushed elements, `(() => number)[]`): the value IS the engine array
    // (SEMANTICS.md S014's unit-H amendment), so the binding keeps it —
    // later method calls ride the engine's own Array.prototype.
    if (init.type.kind === "jsval" && !decl.type && type.kind === "array" && !L.boundaryExitSafe(type)) {
      type = JSVAL;
    }
    // A STATIC array of island HANDLES under an unannotated declared type
    // spelling evolved elements (`const kept = fns.filter(...)` over an
    // evolving-`any` receiver — the handle-element lowering keeps the
    // elements jsval, while tsc's evolving-array analysis types the
    // result by the pushed elements): the value's element type is the
    // truth, so the binding keeps the handle-element array (the
    // island-HANDLE local story, one level down) and later method calls
    // ride the handle-element lowering. Explicit annotations keep the
    // validated-boundary fence.
    if (
      !decl.type &&
      init.type.kind === "array" && init.type.elem.kind === "jsval" &&
      type.kind === "array" && type.elem.kind !== "jsval"
    ) {
      type = init.type;
    }
    // `const runner = options.runner || defaultRunner`: the checker types
    // the || as the union/merge of two structurally-compatible function
    // types — a signature whose RETURN is the arms' union, or the
    // spawnRes-returning one — while the VALUE the || produced is the
    // record-returning arm every consumer reads. Adopt the init's type
    // when the parameters agree and the declared return either contains
    // the init's return as a union arm or is the opaque spawnRes the
    // adapter converts (nothing coerces INTO either declared form).
    if (type.kind === "func" && init.type.kind === "func" && !typeEquals(type, init.type)) {
      const initFn = init.type;
      const paramsAgree =
        type.params.length === initFn.params.length &&
        type.params.every((p, i) => typeEquals(p, initFn.params[i]!));
      const retUnionArm =
        type.ret.kind === "union" && L.armTag(type.ret.unionId, initFn.ret) >= 0;
      if (paramsAgree && (retUnionArm || L.spawnResFnAdapterPlan(type, initFn) !== null)) {
        type = init.type;
      }
    }
    // The downstream twin: `const result = runner(cmd, args)` where the
    // checker still sees the merged signature — its return union pairs
    // the structural record with the OPAQUE spawnRes, a fiction no read
    // can narrow (spawnRes has no discriminant). The VALUE is statically
    // the record arm, so the local adopts it; flows into the union slot
    // re-wrap via the ordinary arm coercion.
    if (type.kind === "union" && init.type.kind === "record") {
      const arms = L.unions.get(type.unionId)?.arms ?? [];
      if (
        arms.length === 2 &&
        arms.some((a) => a.kind === "spawnRes") &&
        arms.some((a) => typeEquals(a, init.type))
      ) {
        type = init.type;
      }
    }
    // `const r: Repo = new MemRepo()` over an all-generic-method
    // interface: the binding keeps the initializer's CLASS representation
    // (the record shape maps empty and the width copy would drop the
    // class the generic-method calls monomorphize against) — see
    // genericIfaceBindingKeepsClass.
    if (type.kind === "record" && init.type.kind === "object" && genericIfaceBindingKeepsClass(L, decl, type)) {
      type = init.type;
    }
    // A TDZ box minted DURING this very initializer (a callback inside it
    // captured this const — predeclareForwardCapture's current-statement
    // case): the binding and its scope-entry varDecl already exist, so
    // this declaration is the initializing `assign` into the shared box,
    // not a fresh local.
    const preSelf = declSymbol ? L.tdzPredeclared.get(declSymbol) : undefined;
    if (preSelf) {
      L.tdzPredeclared.delete(declSymbol!);
      init = L.coerceInto(decl.initializer, init, preSelf.type);
      return { kind: "assign", localId: preSelf.id, value: init, loc: locOf(decl) };
    }
    // A JavaScript `let` of a class instance that the scope later assigns a
    // value which may also be null/undefined (`for (let c = this; c; c =
    // c.parent)` over a `Command | null` field — nothing narrows it in
    // JS): the binding takes that union, so the unit value is held, not a
    // narrowing failure.
    let jsWidened = false;
    if (isLet && !decl.type && type.kind === "object" && isJsSourceFile(decl.getSourceFile()) && declSymbol) {
      const widened = jsLetAssignedUnion(L, decl, declSymbol, type);
      if (widened === "dynamic") {
        // Assigned an `any` value too: the binding is dynamic (U2's arm —
        // every use asks the value), its class initializer a shared view.
        L.dynArmSyms.add(declSymbol);
        type = DYN;
      } else if (widened !== null) {
        type = widened;
        jsWidened = true;
      }
    }
    // Slot coercion: `const r: A | B = bValue;` wraps implicitly; width
    // subtyping (`const p: {a: number} = wider;`) is rejected, not coerced.
    init = L.coerceInto(decl.initializer, init, type);
    const local = L.declareLocal(decl.name, decl.name.text, type, isLet);
    if (jsWidened) L.jsWidenedLets.add(local.id);
    return { kind: "varDecl", localId: local.id, init, loc: locOf(decl) };
  }
