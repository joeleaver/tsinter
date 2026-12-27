/* Forward declarations and hoisting: TDZ boxes for forward captures,
 * hoisted function declarations, `var` hoisting, and blocked-binding
 * poisoning. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { dynFallbackType, jsMixedObjectUnion, dynUndefinedExpr, importCallHandleType, neverResidueTsBinding, uncheckedOverloadHandleCall } from "../binding-types.js";
import { DYN, IrLocal, IrStmt, IrType, JSVAL, STRING, SrcLoc, isUnitType } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { calledMathConst } from "../builtins/math-consts.js";

/** The TDZ kinds: pointer-backed representations, where the box's empty
   * NULL slot IS the not-yet-initialized sentinel — plus the scalars
   * (f64/bool), whose TDZ boxes store a one-element ARRAY cell so the
   * empty-slot sentinel still works (a scalar slot has no spare state:
   * every bit pattern is a legal value — the setTimeout-handle shape,
   * `clearTimeout(timer)` captured above `const timer = setTimeout(...)`).
   * dyn/caught/jsval keep their existing capture fences. Unit-only types
   * never carry a useful forward capture. */
  const TDZ_KINDS = new Set<IrType["kind"]>([
    "func", "string", "array", "record", "object", "union", "map", "set", "regex", "bytes",
    "f64", "bool",
    // The runtime HANDLE kinds — heap, refcounted, pointer-backed like
    // `object`, so the box's NULL sentinel works unchanged. The canonical
    // shape is the const's own initializer capturing the const:
    // `const server = http.createServer(h).listen(0, done)` with `done`
    // reading `server` — a TDZ read until the assign completes, JS exactly.
    "child", "childStream", "netServer", "netSocket", "dgramSocket", "testCtx",
    "httpReq", "httpRes", "httpClientReq",
    // The h2 handles — `const client = http2.connect(url, mustCall(() =>
    // ...client...))` is the suite's canonical self-capturing const.
    "http2Session", "http2Stream",
  ]);

/** The hoisted-handler shape: a function declared BEFORE a const it
   * captures, in the same (or an enclosing) statement list —
   *
   *   const cleanup = () => { process.removeListener("SIGINT", onSigInt); };
   *   const onSigInt = () => handleSignal("SIGINT");
   *
   * JS hoists the BINDING to scope entry (TDZ) and initializes it at the
   * declaration; a read before initialization throws ReferenceError. Model
   * exactly that: when a reference fails to resolve anywhere on the
   * function stack, look for its declaration LATER in an open statement
   * list — a const with an initializer, pointer-backed type — and
   * pre-declare it there as a TDZ box (varDecl init:null, boxed, tdz),
   * registered in the list's scope frame so resolution finds it and
   * threads captures normally. The source declaration later becomes the
   * initializing `assign` (lowerVarDecl consumes tdzPredeclared). Reads
   * test the box and throw Node's exact catchable ReferenceError while it
   * is empty. CONST ONLY: `let` would need the same trap on writes, a
   * surface nothing yet needs. */
  export function predeclareForwardCapture(L: Lowerer, symbol: ts.Symbol): boolean {
    const decl = L.checker.valueDeclarationOf(symbol);
    if (!decl || !ts.isVariableDeclaration(decl) || decl.name === undefined || !ts.isIdentifier(decl.name)) return false;
    if (!decl.initializer) return false;
    if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return false;
    if (L.tdzPredeclared.has(symbol)) return false; // defensive: never twice
    // MODULE-scope consts are pre-registered globals (collectGlobals):
    // references resolve through globalOf after the local search fails, so
    // a TDZ box here would SHADOW the global and never fill (the top-level
    // `const id = setInterval(cb)` self-capture — the global slot is the
    // binding). Function-scope declarations have no global; they predeclare.
    if (L.globalsBySymbol.has(symbol)) return false;
    const varStmt = decl.parent.parent;
    if (!ts.isVariableStatement(varStmt)) return false; // for-initializers stay out
    for (let i = L.activeStmtLists.length - 1; i >= 0; i--) {
      const entry = L.activeStmtLists[i]!;
      const idx = entry.stmts.indexOf(varStmt);
      if (idx < 0) continue;
      // Not forward (already lowered — resolution would have found it) or
      // a direct same-function forward read (tsc's TS2448 rejects those;
      // only reads from NESTED functions belong here). The declaration
      // CURRENTLY lowering counts as forward too: a callback inside the
      // const's own initializer capturing the const (`const server =
      // createServer(h).listen(0, go)` with `go` reading `server`) is a
      // TDZ read until the initializing assign completes — JS exactly.
      if (idx < entry.index || entry.ctx === L.ctx) return false;
      // (A variadic Math method's const has only its holder to declare.)
      const type = calledMathConst(L, decl) !== null ? STRING : L.irTypeOf(decl.name);
      if (!TDZ_KINDS.has(type.kind) || isUnitType(type)) return false;
      const name = decl.name.text;
      const count = entry.ctx.localCounters.get(name) ?? 0;
      entry.ctx.localCounters.set(name, count + 1);
      const local: IrLocal = { id: `${name}.${count}`, name, type, mutable: false, boxed: true, tdz: true };
      entry.ctx.locals.push(local);
      entry.frame.set(symbol, local);
      entry.out.push({ kind: "varDecl", localId: local.id, init: null, loc: locOf(decl) });
      L.tdzPredeclared.set(symbol, local);
      return true;
    }
    return false;
  }

/** The FUNCTION-DECLARATION twin of predeclareForwardCapture: JS hoists a
   * nested `function f() {}` to scope entry — the binding is LIVE from the
   * first statement, so a reference lexically above the declaration in the
   * SAME function lowers the declaration eagerly at the reference (varDecl
   * pushed before the current statement's IR, registered in the list's
   * scope frame) and the statement loop skips the source statement when it
   * arrives (FnCtx.hoistedFnDecls). Same-function only: the declaration's own
   * lowering runs under the ctx that owns its statement list, and a
   * cross-function early capture would need lowering under a DIFFERENT
   * ctx than the one currently open — that shape keeps the honest fence. */
  export function predeclareForwardFnDecl(L: Lowerer, symbol: ts.Symbol): boolean {
    const decl = L.checker.valueDeclarationOf(symbol);
    if (!decl || !ts.isFunctionDeclaration(decl) || !decl.body || decl.typeParameters) return false;
    for (let i = L.activeStmtLists.length - 1; i >= 0; i--) {
      const entry = L.activeStmtLists[i]!;
      const idx = entry.stmts.indexOf(decl);
      if (idx < 0) continue;
      // Not forward — already lowered; resolution would have found it.
      if (idx <= entry.index) return false;
      // The declaration may live in an ENCLOSING function's open list (a
      // sibling hoisted function calling a later one — mutual recursion):
      // lower it under the OWNER's lexical environment by truncating the
      // function stack to the owning ctx and its scope stack to the list's
      // frame, so the local declares in the right scope and the body's
      // captures thread from the right parents. Both stacks restore
      // afterwards; the reference that triggered this then resolves the
      // fresh local and threads its own captures normally.
      const depth = L.fnStack.indexOf(entry.ctx);
      const frameIdx = entry.ctx.scopes.indexOf(entry.frame);
      if (depth < 0 || frameIdx < 0) return false;
      if (entry.ctx.hoistedFnDecls.has(decl)) return false; // defensive: never twice
      entry.ctx.hoistedFnDecls.add(decl);
      const fnTail = L.fnStack.splice(depth + 1);
      const scopeTail = entry.ctx.scopes.splice(frameIdx + 1);
      try {
        entry.out.push(...L.lowerNestedFunctionDecl(decl));
      } catch (e) {
        entry.ctx.hoistedFnDecls.delete(decl);
        throw e;
      } finally {
        entry.ctx.scopes.push(...scopeTail);
        L.fnStack.push(...fnTail);
      }
      return true;
    }
    return false;
  }

/** The open statement list a nested function declaration's IR lands in:
   * the innermost list of the CURRENT function holding the declaration
   * directly (its statement position, or the list predeclareForwardFnDecl
   * pushes into). Null for a declaration hoisted from a switch clause,
   * whose IR goes ahead of the switch instead. */
  export function fnDeclOwnerList(L: Lowerer, decl: ts.FunctionDeclaration): (typeof L.activeStmtLists)[number] | null {
    for (let i = L.activeStmtLists.length - 1; i >= 0; i--) {
      const entry = L.activeStmtLists[i]!;
      if (entry.ctx === L.ctx && entry.stmts.includes(decl)) return entry;
    }
    return null;
  }

/** GH #740: JS initializes EVERY function declaration of a scope before
   * any of its statements runs, so siblings see each other. Here a
   * declaration lowers at its statement (or its first forward reference),
   * and a LATER sibling its body calls lowers eagerly in the middle of it
   * (predeclareForwardFnDecl), its closure pushed into the owning list
   * ahead of this declaration's own `varDecl`. When that sibling (or one it
   * pulled in) captures this declaration's binding, the closure would pack
   * a box that does not exist yet — a null box, read on the first call
   * back. Mint the box empty at `mark` (where this declaration's lowering
   * began, ahead of every such closure) and let the caller fill it with an
   * `assign`: nothing runs between, so the binding is initialized before
   * any statement can call through it, exactly Node. The local becomes
   * mutable because the IR now writes it once after an empty declaration
   * (a function declaration's binding is an ordinary writable one in JS).
   * Programs with no such capture keep the single initializing `varDecl`.
   * Returns true when the box was minted ahead.
   *
   * The capture check recognizes only closures whose IR kind is
   * `"closure"`. A future closure-like IR kind that captures bindings must
   * be added to `capturesLocal`, or this would silently skip the early
   * variable and leave the null box. */
  export function mintFnBoxAhead(out: IrStmt[], mark: number, local: IrLocal, loc: SrcLoc): boolean {
    if (!out.slice(mark).some((s) => capturesLocal(s, local.id))) return false;
    out.splice(mark, 0, { kind: "varDecl", localId: local.id, init: null, loc });
    local.mutable = true;
    return true;
  }

/** Does any closure built by `root` pack the binding `id`? An explicit-
   * stack walk over the IR tree (lifted bodies are separate functions, so
   * only closure-creation sites of this function are seen). */
  function capturesLocal(root: unknown, id: string): boolean {
    const stack: unknown[] = [root];
    while (stack.length > 0) {
      const n = stack.pop();
      if (n === null || typeof n !== "object") continue;
      if (Array.isArray(n)) {
        for (const c of n) stack.push(c);
        continue;
      }
      const rec = n as Record<string, unknown>;
      if (rec["kind"] === "closure" && Array.isArray(rec["captures"]) && rec["captures"].includes(id)) return true;
      for (const key of Object.keys(rec)) {
        if (key !== "type" && key !== "loc") stack.push(rec[key]);
      }
    }
    return false;
  }

/** True when `decl` (a variable declaration or a pattern name inside one)
   * was declared with `var` — no const/let/using flag anywhere on its
   * binding chain. */
  export function isVarDeclared(decl: ts.Node): boolean {
    return (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.BlockScoped) === 0;
  }

/** The VariableDeclaration hosting a binding name (walking out of any
   * enclosing binding patterns), or null when the name belongs to some
   * other declaration form — a parameter pattern, a catch binding. */
  function hostVariableDeclarationOf(name: ts.Identifier): ts.VariableDeclaration | null {
    let n: ts.Node = name.parent;
    while (ts.isBindingElement(n) || ts.isArrayBindingPattern(n) || ts.isObjectBindingPattern(n)) {
      n = n.parent;
    }
    return ts.isVariableDeclaration(n) ? n : null;
  }

/** Is a binding name declared by `var` (its hosting VariableDeclaration's
   * list carries no `let`/`const`)? The host, not the name: a name inside
   * a pattern is no declaration, so its own combined flags never see the
   * list's — every `const`/`let` pattern name would answer `var`, one
   * function-scoped slot that every closure made in a loop shares. */
  export function hostIsVar(name: ts.Identifier): boolean {
    const host = hostVariableDeclarationOf(name);
    return host !== null && isVarDeclared(host);
  }

/** `for (var x of ...)` loop variables: the ONE function-scoped binding
   * every for-of desugar must ASSIGN per iteration instead of declaring a
   * fresh per-pass local — a captured `var` loop variable is shared by
   * every closure made in the loop (where `let` gets a fresh binding per
   * iteration), and it persists after the loop. Returns the write target
   * (a module global for top-level loops, the hoisted function slot
   * otherwise); null when the binding isn't a `var` identifier. */
  export function forOfVarTarget(L: Lowerer, decl: ts.VariableDeclaration): { id: string; type: IrType } | null {
    if (!ts.isIdentifier(decl.name) || !isVarDeclared(decl)) return null;
    const symbol = L.checker.getSymbolAtLocation(decl.name);
    if (!symbol) return null;
    const g = L.globalsBySymbol.get(symbol);
    if (g) return g;
    return hoistVarBinding(L, symbol, decl.name);
  }

/** The `var` symbol's function-scoped binding TYPE — the declared type at
   * the binding name, with the JS-source fallbacks every mutable binding
   * takes (an empty-object-literal type is checked-dynamic because tsc
   * admits ANY later assignment to it; an unmappable strict type in a JS
   * file rides the dyn fallback). Null when no static type can hold the
   * binding. */
  export function varBindingType(L: Lowerer, nameNode: ts.Identifier): IrType | null {
    // GH #236: a destructured element typed by inference residue `never`
    // holds the dynamic value (neverResidueTsBinding — irTypeOf's rule).
    if (neverResidueTsBinding(L, nameNode, L.typeOf(nameNode))) return JSVAL;
    let type = L.mapTypeOf(L.typeOf(nameNode));
    if (jsMixedObjectUnion(L, nameNode, type)) type = DYN; // S014's U1b amendment
    if (type?.kind === "record" && isJsSourceFile(nameNode.getSourceFile())) {
      const shape = L.shapes.get(type.shapeId);
      if (shape && shape.fields.length === 0 && !shape.indexValue && !shape.tuple) type = DYN;
    }
    if (!type) type = dynFallbackType(L, nameNode, L.typeOf(nameNode));
    // `var p = import("./m")` in a function body: the hoisted slot holds
    // the island promise/handle — the import expression's only production
    // (lowerVarDecl's rule for block-scoped bindings).
    if (L.dynamic && ts.isVariableDeclaration(nameNode.parent) && nameNode.parent.name === nameNode) {
      type =
        importCallHandleType(nameNode.parent.initializer) ??
        // An unchecked-overload call result stores the handle, exactly the
        // let/const rule (see uncheckedOverloadHandleCall).
        (uncheckedOverloadHandleCall(L, nameNode.parent.initializer) ? JSVAL : null) ??
        type;
    }
    if (!type || type.kind === "void") return null;
    return type;
  }

/** `var` declarations hoist to their FUNCTION: the binding exists across
   * the whole enclosing function body regardless of block position, and
   * every same-name `var` in that function is the SAME binding (tsc merges
   * the declarations into one symbol, so symbol-keyed resolution gets the
   * merge for free). This mints the one function-scoped slot on first
   * encounter: an IrLocal registered in the function's ROOT scope frame
   * (never popped by block exits) whose `varDecl` is PUSHED into the
   * function-root statement list at the current position — everything
   * already lowered never referenced the symbol (resolution would have
   * found it), so the position is observationally function entry. Types
   * with an undefined arm initialize to the interned undefined (JS's
   * hoisted value — reads before the first assignment are `undefined`, and
   * tsc's flow analysis rejects such reads for every OTHER type); the rest
   * start empty, their pre-assignment reads impossible by that analysis.
   * A `var` merging with a PARAMETER of the same name (one symbol in JS
   * and in tsc's binder) resolves to the parameter's slot — `var x = 2`
   * simply overwrites the argument, exactly Node. The source declaration
   * lowers to a plain `assign` (see lowerVarDecl), so a declaration inside
   * a loop re-ASSIGNS the one binding per pass and never resets it — the
   * classic capture semantics fall out: closures made in a loop share the
   * single boxed binding, where `let` gets a fresh box per iteration. */
  export function hoistVarBinding(L: Lowerer, symbol: ts.Symbol, nameNode: ts.Identifier): IrLocal {
    const existing = L.ctx.hoistedVars.get(symbol);
    if (existing) return existing;
    // The parameter merge: the symbol already binds a function-root local.
    const bound = L.bindingIn(L.ctx, symbol);
    if (bound) {
      L.ctx.hoistedVars.set(symbol, bound);
      return bound;
    }
    const type = varBindingType(L, nameNode);
    if (!type) L.badType(nameNode, L.typeOf(nameNode));
    const root = L.activeStmtLists.find((e) => e.ctx === L.ctx);
    if (!root) throw new Error("lowerer bug: var hoisting with no open statement list");
    const name = nameNode.text;
    const count = L.ctx.localCounters.get(name) ?? 0;
    L.ctx.localCounters.set(name, count + 1);
    const local: IrLocal = { id: `${name}.${count}`, name, type, mutable: true };
    L.ctx.locals.push(local);
    L.ctx.scopes[0]!.set(symbol, local);
    // A checked-dynamic slot holds the dyn undefined (a NULL dyn is a
    // trap); everything else rides unassignedSlotInit (interned union arm,
    // engine undefined for jsval).
    const wrapped = type.kind === "dyn" ? dynUndefinedExpr(locOf(nameNode)) : L.unassignedSlotInit(type, locOf(nameNode));
    root.out.push({ kind: "varDecl", localId: local.id, init: wrapped, loc: locOf(nameNode) });
    L.ctx.hoistedVars.set(symbol, local);
    return local;
  }

/** The forward twin of hoistVarBinding, entered from resolution failure: a
   * reference to a `var` whose declaration statement has not lowered yet —
   * a read/write lexically above the declaration in the same function
   * (legal under tsc exactly when the type carries `undefined`), or a
   * nested function created above it that captures the binding. JS gives
   * such reads `undefined`, never a TDZ error, so the hoisted slot must
   * hold `undefined` from function entry — which is only honest for
   * undefined-armed union types (the interned arm) and checked-dynamic
   * bindings (the dyn undefined). Everything else returns false
   * and the reference lands on the named fence in rejectUnresolvedSymbol:
   * a slot of a narrower type has no bit pattern for the `undefined` Node
   * would yield if the capture ran early, and guessing "it won't" is the
   * silent-wrong-output sin. */
  export function predeclareForwardVar(L: Lowerer, symbol: ts.Symbol): boolean {
    const decl = L.checker.valueDeclarationOf(symbol);
    if (!decl || !ts.isVariableDeclaration(decl) || !isVarDeclared(decl)) return false;
    const nameNode = ts.isIdentifier(decl.name) ? decl.name : null;
    if (!nameNode) {
      // Pattern-declared vars forward-hoist per bound NAME; find this
      // symbol's own identifier inside the pattern.
      return false;
    }
    // A module-scope var is a module global (its own resolution path), never
    // a function-root local: a local here would split the binding — the
    // declaration writes the global while reads take the local (GH #255's
    // number/boolean slots made such vars eligible).
    if (L.globalsBySymbol.has(symbol)) return false;
    // The owning function: the innermost OPEN statement list containing an
    // ancestor of the declaration (statement lists never cross function
    // boundaries, so its ctx is the var's function).
    const ancestors = new Set<ts.Node>();
    for (let n: ts.Node | undefined = decl; n !== undefined; n = n.parent) ancestors.add(n);
    let owner: (typeof L.activeStmtLists)[number] | null = null;
    for (let i = L.activeStmtLists.length - 1; i >= 0 && owner === null; i--) {
      const entry = L.activeStmtLists[i]!;
      if (entry.stmts.some((s) => ancestors.has(s))) owner = entry;
    }
    if (!owner) return false;
    const ctx = owner.ctx;
    if (ctx.hoistedVars.has(symbol)) return false; // would have resolved
    // Only a slot that can hold `undefined` can carry the pre-
    // initialization reads: an undefined-armed union (the interned arm),
    // a checked-dynamic binding (the dyn undefined), or a jsval 'any'
    // binding (the engine's undefined).
    const type = varBindingType(L, nameNode);
    if (!type) return false;
    const wrapped = type.kind === "dyn" ? dynUndefinedExpr(locOf(decl)) : L.unassignedSlotInit(type, locOf(decl));
    if (!wrapped) return false;
    const root = L.activeStmtLists.find((e) => e.ctx === ctx)!;
    const name = nameNode.text;
    const count = ctx.localCounters.get(name) ?? 0;
    ctx.localCounters.set(name, count + 1);
    const local: IrLocal = { id: `${name}.${count}`, name, type, mutable: true };
    ctx.locals.push(local);
    ctx.scopes[0]!.set(symbol, local);
    root.out.push({ kind: "varDecl", localId: local.id, init: wrapped, loc: locOf(decl) });
    ctx.hoistedVars.set(symbol, local);
    return true;
  }

/** Records the symbols a poisoned DECLARATION statement would have bound
   * (identifier and pattern names alike, for-initializers included) so
   * later references report the SC2004 cascade. Registered bindings win:
   * lowerVarDecl's salvage path declares the local when it can, and
   * resolution checks locals/globals before the fallthroughs consult
   * blockedBindings. */
  export function noteBlockedBindings(L: Lowerer, stmt: ts.Statement): void {
    let list: ts.VariableDeclarationList | null = null;
    if (ts.isVariableStatement(stmt)) list = stmt.declarationList;
    else if (
      (ts.isForStatement(stmt) || ts.isForOfStatement(stmt) || ts.isForInStatement(stmt)) &&
      stmt.initializer !== undefined &&
      ts.isVariableDeclarationList(stmt.initializer)
    ) {
      list = stmt.initializer;
    }
    if (!list) return;
    for (const decl of list.declarations) {
      for (const nameNode of boundIdentifiersOf(decl.name)) {
        const symbol = L.checker.getSymbolAtLocation(nameNode);
        if (symbol) L.blockedBindings.add(symbol);
      }
    }
  }

/** True when a reference/assignment fell through resolution because the
   * binding's DECLARATION never compiled: a poisoned declaration statement
   * (blockedBindings) or a deferred-diagnostic declaration (a blocked
   * signature/class/global — deferred now, flushed earlier this pass, or
   * flushed by the emit pass). */
  export function isBlockedBinding(L: Lowerer, symbol: ts.Symbol | null): boolean {
    if (!symbol) return false;
    return (
      L.blockedBindings.has(symbol) ||
      L.deferredDiags.has(symbol) ||
      L.flushedSymbols.has(symbol) ||
      L.alreadyFlushed.has(symbol)
    );
  }
