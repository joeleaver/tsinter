/* Each file's %init function: its top-level statements in order, the
 * `export default` binding, and the declaration symbols they register under. */
import { unprovenMemberNames } from "../classes/statics.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFile, locOf, orderedImportsOf } from "../../program.js";
import { BOOL, IrExpr, IrFunction, IrStmt, IrType, SrcLoc, VOID, arrayOf } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import { lexThisEntry, newFnCtx } from "../fn-ctx.js";
import { scopeEntryFences } from "../calls/fn-decls.js";
import type { ClassInfo } from "../classes/class-info.js";
import { decoratorNodesOf, guaranteedDecorationThrow } from "../classes/decorators.js";
import { erasedDefaultKind, lowerErasedTypeDefault } from "../erased-default-export.js";

/** The checker's symbol for a module's default export — the symbol a
   * default import of this module aliases to (getAliasedSymbol), so keying
   * the default's global by it makes every importer resolve to the same
   * storage through the ordinary globalOf path. Null for modules without
   * a default export (or non-module files). */
  export function defaultExportSymbolOf(L: Lowerer, sf: ts.SourceFile): ts.Symbol | null {
    const moduleSym = L.checker.getSymbolAtLocation(sf);
    return moduleSym?.getExports().get(ts.InternalSymbolName.Default as ts.__String) ?? null;
  }

/** The declaration symbol of a top-level function/class declaration,
   * covering the one legal NAMELESS form: `export default function () {}` /
   * `export default class {}`. A named declaration answers through its
   * name node; the anonymous default IS the module's `default` export
   * symbol (the binder declares it there), so collection, reachability,
   * and body lowering all key that one identity — which is also what a
   * default import's alias chain resolves to. */
  export function declSymbolOf(
    L: Lowerer,
    decl: ts.FunctionDeclaration | ts.ClassDeclaration,
  ): ts.Symbol | undefined {
    if (decl.name) return L.checker.getSymbolAtLocation(decl.name);
    const isDefault = ts.canHaveModifiers(decl) &&
      ts.getModifiers(decl)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) === true;
    if (!isDefault) return undefined;
    const sym = defaultExportSymbolOf(L, decl.getSourceFile());
    return sym ?? undefined;
  }

/** `export default <expr>` in a module's init body: the first (and only)
   * assignment of the pre-registered `default` global — evaluated at the
   * statement's source position, exactly where Node runs it (Node's
   * expression defaults snapshot exactly once, here). ENTITY-NAME defaults
   * of immutable targets are alias plumbing with no storage of their own:
   * the statement lowers to nothing — importers' alias-resolved reads
   * equal the snapshot. MUTABLE entity-name defaults registered snapshot
   * storage in collection and assign it here like any expression default
   * (the identifier read takes the let's value at this statement's
   * position — Node's snapshot). A NON-alias default whose type had no
   * registration (collection reported the blocker) re-lowers the
   * expression so the expression's OWN diagnostic wins when it has one,
   * then poisons. */
  export function lowerDefaultExport(L: Lowerer, stmt: ts.ExportAssignment): IrStmt | null {
    const symbol = defaultExportSymbolOf(L, stmt.getSourceFile());
    if (symbol && symbol.flags & ts.SymbolFlags.Alias && !L.globalsBySymbol.has(symbol)) return null;
    const g = symbol ? L.globalsBySymbol.get(symbol) : undefined;
    if (!g) {
      // A provably-throwing decorated class expression registered no
      // storage (the registration pass skipped it): the statement IS the
      // throw — lowerClassExpression answers the ambient undefRead.
      {
        let inner: ts.Expression = stmt.expression;
        while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
        if (
          ts.isClassExpression(inner) && !isJsSourceFile(stmt.getSourceFile()) &&
          inner.typeParameters === undefined &&
          (decoratorNodesOf(inner).length > 0 || inner.members.some((m) => decoratorNodesOf(m).length > 0)) &&
          guaranteedDecorationThrow(L, inner) !== null
        ) {
          return { kind: "exprStmt", expr: L.lowerExpr(stmt.expression), loc: locOf(stmt) };
        }
      }
      L.lowerExpr(stmt.expression);
      L.badType(stmt.expression, L.typeOf(stmt.expression));
    }
    const target = symbol && symbol.flags & ts.SymbolFlags.Alias ? L.checker.getAliasedSymbol(symbol) : undefined;
    const value =
      target !== undefined && erasedDefaultKind(L, stmt, target) === "type"
        ? lowerErasedTypeDefault(L, stmt)
        : L.lowerExprExpecting(stmt.expression, g.type);
    return { kind: "assign", localId: g.id, value, loc: locOf(stmt) };
  }

/** One file's top-level statements as its init function — RUN-ONCE like a
   * Node module body: non-entry inits open with a guard flag test (already
   * ran → return) and set the flag before anything else, so every caller —
   * hoisted import headers, inline require statements, diamonds, cache-hit
   * re-requires — gets Node's module-cache semantics from the same call.
   * After the guard comes the file's HOISTED module-edge header: one
   * guarded %init call per imported user module and the island loads for
   * npm imports, in import order (Node evaluates every imported module
   * before the importer's body — depth-first postorder falls out of the
   * nesting). CommonJS requires are NOT in the header: Node runs them at
   * their statements, so the statement lowering emits their %init calls
   * inline in the body. JSON-import bindings (pure data) load next; then
   * the body. Top-level var statements assign the pre-registered globals
   * instead of declaring locals. */
  export function lowerFileInit(L: Lowerer, sf: ts.SourceFile, stmts: ts.Statement[], name: string): IrFunction {
    const isAsync = L.asyncInitFiles.has(sf);
    const ctx = newFnCtx(false, null, null, VOID);
    ctx.isAsync = isAsync;
    if (isJsSourceFile(sf)) ctx.lexThisOk = true; // GH #133 review: FnCtx.lexThis
    L.fnStack.push(ctx);
    try {
      const loc0: SrcLoc = { file: sf.fileName, start: 0, end: 0 };
      const header: IrStmt[] = [];
      const asyncDeps: { completionId: string; loc: SrcLoc; cycleInternal: boolean }[] = [];
      const guardId = L.moduleGuardOf.get(sf);
      if (guardId !== undefined) {
        header.push({
          kind: "if",
          cond: { kind: "varRef", localId: guardId, type: BOOL, loc: loc0 },
          then: [{ kind: "return", value: null, loc: loc0 }],
          else_: null,
          loc: loc0,
        });
        // The flag sets BEFORE the body runs — Node marks the cache entry
        // before evaluating too (moot while cycles are fenced, but the
        // honest order costs nothing).
        header.push({
          kind: "assign",
          localId: guardId,
          value: { kind: "boolLit", value: true, type: BOOL, loc: loc0 },
          loc: loc0,
        });
      }
      for (const { stmt, dep } of orderedImportsOf(L.program, sf)) {
        const npm = L.npmInitActions.get(sf)?.get(stmt);
        const json = L.jsonInitActions.get(stmt);
        if (json !== undefined) {
          header.push(...json);
        } else if (npm !== undefined && npm.length > 0) {
          header.push(...npm);
        } else if (dep !== null && dep !== sf) {
          // dep === sf is the self-import (the package self-name resolving
          // to the importing module): Node answers it from the module
          // cache mid-evaluation — no re-evaluation, nothing to call (and
          // the ENTRY has no run-once guard, so a self-call would recurse).
          const depInit = L.initNameOf.get(dep);
          if (depInit !== undefined) {
            const loc = locOf(stmt);
            const depAsync = L.asyncInitFiles.has(dep);
            if (depAsync && !isAsync) {
              L.unsupported(
                "SC1090",
                stmt,
                `loading '${dep.fileName}' from a CommonJS module ` +
                  "(the required ES-module graph uses top-level await; use import() instead)",
              );
            }
            const call: IrExpr = {
              kind: "call",
              callee: depInit,
              args: [],
              type: depAsync ? { kind: "promise", inner: VOID } : VOID,
              loc,
            };
            if (depAsync) {
              // Start every dependency in source order before waiting for
              // any of them. ECMAScript's module evaluator continues into
              // later sibling dependencies while an earlier one is
              // suspended; the importer body waits for all of them.
              const p = L.declareHiddenLocal("%depInit", { kind: "promise", inner: VOID });
              header.push({ kind: "varDecl", localId: p.id, init: call, loc });
              const sfCycle = L.asyncCycleRepresentativeOf.get(sf);
              const depCycle = L.asyncCycleRepresentativeOf.get(dep);
              const cycleInternal = sfCycle !== undefined && sfCycle === depCycle;
              // An importer outside the requested member's SCC waits for
              // the SCC's RUNTIME root, not merely that member's promise.
              // Another earlier sibling can already have entered the cycle
              // through a different member; a non-root member may complete
              // while the root remains suspended. The eager spawn above has
              // published the root by the time it returns. Internal edges
              // keep the member promise: their guard-hit completion is what
              // breaks recursive evaluation without an await hop.
              const completionId =
                !cycleInternal && depCycle !== undefined
                  ? L.asyncCyclePromiseOf.get(dep)!
                  : p.id;
              asyncDeps.push({
                completionId,
                loc,
                cycleInternal,
              });
            } else {
              header.push({ kind: "exprStmt", expr: call, loc });
            }
          }
        }
      }
      if (asyncDeps.length === 1) {
        const dep = asyncDeps[0]!;
        const promiseT: IrType = { kind: "promise", inner: VOID };
        const value: IrExpr = {
          kind: "varRef",
          localId: dep.completionId,
          type: promiseT,
          loc: dep.loc,
        };
        header.push({
          kind: "exprStmt",
          expr: dep.cycleInternal
            ? { kind: "intrinsic", name: "module.await", args: [value], type: VOID, loc: dep.loc }
            : { kind: "awaitExpr", value, type: VOID, loc: dep.loc },
          loc: dep.loc,
        });
      } else if (asyncDeps.length > 1) {
        const promiseT: IrType = { kind: "promise", inner: VOID };
        const loc = asyncDeps[0]!.loc;
        const entries: IrExpr = {
          kind: "arrayLit",
          elems: asyncDeps.map((dep) => ({
            kind: "varRef",
            localId: dep.completionId,
            type: promiseT,
            loc: dep.loc,
          })),
          type: arrayOf(promiseT),
          loc,
        };
        const all: IrExpr = {
          kind: "intrinsic",
          name: "promise.all",
          args: [entries],
          type: promiseT,
          loc,
        };
        header.push({
          kind: "exprStmt",
          expr: asyncDeps.every((dep) => dep.cycleInternal)
            ? { kind: "intrinsic", name: "module.await", args: [all], type: VOID, loc }
            : { kind: "awaitExpr", value: all, type: VOID, loc },
          loc,
        });
      }
      const prelude: IrStmt[] = [];
      // Class STATIC readonly fields, static BLOCKS, and class DECORATORS
      // run at their class statement's source position (splitFiles hoisted
      // the declarations out of `stmts`, so the statements merge back in
      // by position) — exactly when JS evaluates decorators, static
      // initializers, and blocks, so code reading an earlier module
      // binding sees its assigned value.
      const statics = [...L.classes.values()]
        .filter((c) =>
          // Class DECLARATIONS only: expression classes run their static
          // inits through pendingClassExprInits (below) at the statement
          // that evaluates them. MIXIN instantiations join by their CALL
          // SITE's position instead (below) — their inner class node may
          // even live in another file.
          c.decl && ts.isClassDeclaration(c.decl) && !c.mixinInstance && c.decl.getSourceFile() === sf &&
          (c.staticFields.length > 0 || (c.staticBlocks?.length ?? 0) > 0 || c.classDecorators !== undefined || unprovenMemberNames(L, c).length > 0))
        .map((c): { pos: number; info: ClassInfo | null; tdzFlag?: IrStmt } => ({ pos: c.decl!.getStart(), info: c }));
      // Statics-bearing MIXIN instantiations whose call evaluates in THIS
      // file: their declaration-time code runs when the call does — the
      // top-level statement lower-mixins recorded. Insertion order is
      // demand order (a nested mixin's base instantiates first, a
      // heritage base before its derived class), so the stable sort keeps
      // JS's evaluation order at equal positions.
      for (const c of L.classes.values()) {
        const ms = c.mixinInstance?.statics;
        if (ms && ms.sf === sf) statics.push({ pos: ms.pos, info: c });
      }
      // Module-TDZ class flags (module-tdz.ts): the binding initializes
      // once the class definition completed — after its own statics (the
      // stable sort keeps a flag behind its class's entry).
      for (const st of L.moduleTdz === null ? [] : sf.statements) {
        if (!ts.isClassDeclaration(st)) continue;
        // (`export default class {}` binds the module's default symbol.)
        const sym = st.name !== undefined ? L.checker.getSymbolAtLocation(st.name) : defaultExportSymbolOf(L, sf) ?? undefined;
        const b = sym !== undefined ? L.moduleTdz!.bySymbol.get(sym) : undefined;
        if (b !== undefined) statics.push({ pos: st.getStart(), info: null, tdzFlag: L.moduleTdz!.flagSet(b, locOf(st)) });
        // Cycle mode: the HERITAGE expression is a top-level read the class
        // definition evaluates first (`class Leaf extends Base` with Base's
        // module still mid-evaluation is Node's TDZ) — the declaration is
        // hoisted out of the statement list, so its guard lands here, ahead
        // of the class's own statics.
        for (const h of st.heritageClauses ?? []) {
          if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue;
          for (const o of L.moduleTdz!.occByFile.get(sf.fileName) ?? []) {
            if (o.unit !== sf || o.start < h.getStart() || o.start >= h.end) continue;
            statics.push({ pos: st.getStart() - 0.5, info: null, tdzFlag: L.moduleTdz!.checkStmt(o.b, { file: sf.fileName, start: o.start, end: o.end }, o.name) });
          }
        }
      }
      statics.sort((a, b) => a.pos - b.pos);
      // GH #111 (review): the module scope's entry-time binding refusals
      // (scopeEntryFences), after the import header — Node hoists before
      // the body's first statement runs.
      let entryFences: IrStmt[] = [];
      try {
        entryFences = scopeEntryFences(L, sf);
      } catch (e) {
        if (!(e instanceof PoisonError)) throw e; // a TypeScript source: the compile refusal is recorded
      }
      const body = [...header, ...entryFences, ...prelude];
      let at = 0;
      for (const stmt of stmts) {
        // `<=`: a mixin instantiation's position IS its statement's start
        // — its statics run mid-statement in JS (the call), before
        // anything the statement's lowering emits. Hoisted class
        // declarations never share a kept statement's start, so `<=`
        // changes nothing for them.
        while (at < statics.length && statics[at]!.pos <= stmt.getStart()) {
          const ev = statics[at]!;
          body.push(...(ev.tdzFlag !== undefined ? [ev.tdzFlag] : L.lowerStaticFieldInits(ev.info!)));
          at++;
        }
        const stmtIr = L.lowerStmts([stmt]);
        // Class EXPRESSIONS inside this statement queued their static
        // inits while it lowered: they land immediately before it — JS's
        // order for the supported whole-initializer positions.
        body.push(...L.pendingClassExprInits.splice(0), ...stmtIr);
        // Module-TDZ cycle mode (module-tdz.ts): an enum and the module's
        // `default` initialize once their statement ran.
        if (L.moduleTdz !== null && L.moduleTdz.bySymbol.size > 0) {
          const sym = ts.isEnumDeclaration(stmt)
            ? L.checker.getSymbolAtLocation(stmt.name)
            : ts.isExportAssignment(stmt) && !stmt.isExportEquals
              ? defaultExportSymbolOf(L, sf) ?? undefined
              : undefined;
          const b = sym !== undefined ? L.moduleTdz.bySymbol.get(sym) : undefined;
          if (b !== undefined) body.push(L.moduleTdz.flagSet(b, locOf(stmt)));
        }
      }
      while (at < statics.length) {
        const ev = statics[at]!;
        body.push(...(ev.tdzFlag !== undefined ? [ev.tdzFlag] : L.lowerStaticFieldInits(ev.info!)));
        at++;
      }
      const loc: SrcLoc = { file: sf.fileName, start: 0, end: 0 };
      if (ctx.lexThis) body.unshift(lexThisEntry(ctx.lexThis, loc));
      return {
        name,
        params: [],
        returnType: VOID,
        locals: L.ctx.locals,
        body,
        ...(isAsync ? { async: true as const } : {}),
        ...(isAsync ? { asyncCacheGlobal: L.modulePromiseOf.get(sf)! } : {}),
        ...(L.asyncCyclePromiseOf.has(sf)
          ? { asyncCycleCacheGlobal: L.asyncCyclePromiseOf.get(sf)! }
          : {}),
        loc,
      };
    } finally {
      L.fnStack.pop();
    }
  }
