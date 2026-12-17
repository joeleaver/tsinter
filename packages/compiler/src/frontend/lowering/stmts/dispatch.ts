/* The statement dispatch: lowerStmts (a statement list, with its
 * per-statement PoisonError fence) and lowerStmt (one statement), plus
 * the scoped block. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { stmtUsesIsland } from "../lower-api.js";
import { iteratorMethodReturn } from "../lower-iterables.js";
import { BOOL, DYN, IrExpr, IrStmt, JSVAL, isUnitType } from "../../../ir/nodes.js";
import { lowerSpecDecl, lowerSpecSplit } from "../dyn-arm-spec.js";
import { isDynClassDecl, lowerDynClass } from "../objmodel/dyn-class.js";
import { enforceLibBoundary } from "../lib-boundary.js";
import { declaredSymbolsOf, onlyStubTouches } from "../stub-builtins.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { UNSUPPORTED_STMT } from "../surfaces/syntax.js";
import { lowerImportEquals } from "../namespaces/references.js";
import { lowerEnumDeclaration } from "../lower-enums.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { aliasTypeofNarrows } from "../exprs/typeof.js";
import { UNSUPPORTED } from "../../../diagnostics/registry/unsupported.js";
import { checkerPanicDiag, isCheckerPanic } from "../../../diagnostics/registry/process.js";
import { lowerLabeled, noteNeverReturn } from "./control-flow.js";
import { jumpThroughWalk } from "./dynamic-walk.js";
import { lowerForIn } from "./for-in.js";

/** Lowers statements, one poison catch per statement so one unsupported
   * construct doesn't hide the rest of the file's diagnostics. A single
   * source statement may expand to several IR statements (multi-declaration
   * `let a = 1, b = a + 1;`) but is counted once. */
  export function lowerStmts(L: Lowerer, stmts: readonly ts.Statement[]): IrStmt[] {
    const out: IrStmt[] = [];
    // JAVASCRIPT sources defer their compile fences to runtime (the
    // JS-input design: no annotations exist to change what lowers, so a
    // statement whose construct has no static lowering compiles to a
    // runtimeFence — a catchable, SC-coded throw at the statement's
    // position — instead of failing the whole build). TypeScript keeps
    // compile fences. ICEs (SC9001) always stay compile errors.
    const sf = stmts[0]?.getSourceFile();
    const deferFences = sf !== undefined && isJsSourceFile(sf);
    // Register this list as open for the forward-capture machinery: a
    // nested function lowering mid-list may pre-declare a LATER const of
    // this list as a TDZ box (predeclareForwardCapture), pushing the
    // scope-entry varDecl into `out` before the current statement's IR.
    const entry = {
      stmts,
      index: 0,
      ctx: L.ctx,
      frame: L.scopes[L.scopes.length - 1]!,
      out,
    };
    L.activeStmtLists.push(entry);
    try {
      for (let i = 0; i < stmts.length; i++) {
        const stmt = stmts[i]!;
        entry.index = i;
        // Unit U2b (dyn-arm-spec.ts): the first statement naming a speculative
        // binding lowers the statements that read it on both arms.
        if (L.specBindings.size > 0) {
          const split = lowerSpecSplit(L, stmts, i);
          if (split !== null) {
            out.push(split.stmt);
            i += split.consumed - 1;
            continue;
          }
        }
        const counted = L.runtimeFences.begin(stmt, !L.suppressStats);
        let outcome: "failed" | "island" | "static" = "static";
        const diagsBefore = L.diags.length;
        try {
          const lowered = lowerSpecDecl(L, stmt, stmts, i) ?? L.lowerStmt(stmt);
          // The lib-boundary chokepoint (lib-boundary.ts): checked-dynamic
          // arguments that reached builtin-call slots without the checked
          // coercion get their dynCheck here, and the uncoercible ones
          // fence — inside this statement's poison window, so a JS fence
          // becomes the statement's runtimeFence exactly like every other
          // deferred rejection.
          if (lowered) enforceLibBoundary(L, lowered);
          // Module-TDZ (module-tdz.ts): a guarded read the statement's
          // lowering folded away (no expression hook saw it) is checked
          // before the statement.
          const owed = L.moduleTdz !== null && L.moduleTdz.occByFile.size > 0 ? L.moduleTdz.owedChecks(stmt, lowered) : null;
          if (owed !== null) out.push(...owed);
          if (Array.isArray(lowered)) out.push(...lowered);
          else if (lowered) out.push(lowered);
          // Island accounting (--dynamic coverage): a statement that lowered
          // but carries island constructs compiles DYNAMICALLY — its work
          // runs in the embedded engine, and the report says so instead of
          // counting it as static.
          if (lowered && stmtUsesIsland(lowered)) outcome = "island";
          // A JS statement that lowered CLEAN can still have flushed
          // DEFERRED collection diagnostics (a symbol lookup on an alias
          // resolves through flushDeferred — informational here, not a
          // blocker of THIS statement): those belong to the runtime-fence
          // ledger, not the build — real uses of the broken declaration
          // meet their own per-site fences.
          if (deferFences && L.diagSink === null && L.diags.length > diagsBefore) {
            const flushed = L.diags.splice(diagsBefore);
            const ice = flushed.filter((d) => d.code === "SC9001");
            L.diags.push(...ice);
            L.runtimeFences.record("collection", ...flushed.filter((d) => d.code !== "SC9001"));
          }
        } catch (e) {
          // A Go panic inside tsgo, surfaced by the sync channel as a
          // thrown Error (server intact — the prefetch fence's finding):
          // an upstream checker bug reached through this statement's
          // queries. It poisons the statement under a source-anchored
          // diagnostic exactly like a fence — never a crashed CLI.
          if (isCheckerPanic(e)) {
            L.pushDiag(checkerPanicDiag(e.message.split("\n", 1)[0]!, locOf(stmt)));
          } else if (!(e instanceof PoisonError)) {
            throw e;
          }
          outcome = "failed";
          L.noteBlockedBindings(stmt);
          // The runtime-fence conversion (JS sources, direct diagnostics
          // only — a capture wrapper in force means collection owns the
          // report). The statement's diagnostics move OFF the build and
          // onto the fence: executing the statement throws the first
          // one's message, so nothing is ever silently dropped — either
          // the statement never runs (Node parity: the construct never
          // executed) or it reports exactly what the compile fence would
          // have said.
          // R2 (SEMANTICS.md S129): a statement whose only diagnostics
          // are stub-builtin touches defers in TypeScript too — the
          // program runs until it reaches the statement, which stops it
          // by name.
          const stubOnly = !deferFences && L.diagSink === null && onlyStubTouches(L, L.diags.slice(diagsBefore));
          if (stubOnly) for (const sym of declaredSymbolsOf(L, stmt)) L.stubBlocked.add(sym);
          if ((deferFences || stubOnly) && L.diagSink === null) {
            const captured = L.diags.splice(diagsBefore);
            if (captured.some((d) => d.code === "SC9001")) {
              L.diags.push(...captured); // ICEs stay compile errors
            } else {
              const first = captured[0];
              if (first !== undefined) L.runtimeFences.record("statement", ...captured);
              else L.runtimeFences.recordUnexplained("statement", stmt, "a construct with no static lowering");
              // The thrown message carries the fence's own position (the
              // statement's line when the capture was empty) — a run-phase
              // failure must name its blocker as precisely as a compile
              // diagnostic would have.
              const at = (d?: { loc: { file: string; start: number } }): string => {
                const loc = d?.loc ?? { file: sf!.fileName, start: stmt.getStart(sf) };
                const pos = ts.getLineAndCharacterOfPosition(
                  d ? L.program.getSourceFile(loc.file) ?? sf! : sf!,
                  loc.start,
                );
                return `${loc.file}:${pos.line + 1}`;
              };
              out.push({
                kind: "runtimeFence",
                code: first?.code ?? "SC1090",
                message: first
                  ? `${first.message} [${first.code} at ${at(first)}]`
                  : `this statement uses a construct with no static lowering [SC1090 at ${at()}]`,
                loc: locOf(stmt),
              });
            }
          }
        } finally {
          L.runtimeFences.finish(counted, outcome);
        }
      }
    } finally {
      L.activeStmtLists.pop();
      // A speculative binding lives as long as its declaring list.
      if (L.specBindings.size > 0) {
        for (const [sym, s] of L.specBindings) if (s.owner === stmts) L.specBindings.delete(sym);
      }
      if (L.armTransient.size > 0) {
        for (const [sym, owner] of L.armTransient) {
          if (owner !== stmts) continue;
          L.armTransient.delete(sym);
          L.dynArmSyms.delete(sym);
        }
      }
    }
    return out;
  }

/** Lowers a statement in a fresh lexical scope (if/while/for bodies). */
  export function lowerScopedBlock(L: Lowerer, stmt: ts.Statement): IrStmt[] {
    L.scopes.push(new Map());
    try {
      const stmts = ts.isBlock(stmt) ? L.lowerStmts(stmt.statements) : L.lowerStmts([stmt]);
      return stmts;
    } finally {
      L.scopes.pop();
    }
  }

export function lowerStmt(L: Lowerer, stmt: ts.Statement): IrStmt | IrStmt[] | null {
    if (ts.isVariableStatement(stmt)) {
      // `declare const` — ambient: no storage, no init (collectGlobals
      // skipped it; reads throw Node's ReferenceError at the access).
      const first = stmt.declarationList.declarations[0];
      if (first && ts.getCombinedModifierFlags(first) & ts.ModifierFlags.Ambient) return null;
      return L.lowerVarStatement(stmt);
    }
    if (ts.isExpressionStatement(stmt)) return L.lowerExprStatement(stmt.expression);
    // `export default <expr>` (top-level only — preflight admitted it):
    // the assignment of the module's pre-registered `default` global.
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      return L.lowerDefaultExport(stmt);
    }
    if (ts.isIfStatement(stmt)) {
      const cond = L.lowerCondition(stmt.expression);
      // Aliased-typeof narrows (ms's `var type = typeof val` guard): the
      // then-branch lowers under what a TRUE condition proves, the
      // else-branch under a FALSE one — the var/let alias narrowing the
      // checker only performs for consts (aliasTypeofNarrows).
      const then = L.narrowingAliases(aliasTypeofNarrows(L, stmt.expression, true), () =>
        L.lowerScopedBlock(stmt.thenStatement),
      );
      const else_ = stmt.elseStatement
        ? L.narrowingAliases(aliasTypeofNarrows(L, stmt.expression, false), () =>
            L.lowerScopedBlock(stmt.elseStatement!),
          )
        : null;
      return { kind: "if", cond, then, else_, loc: locOf(stmt) };
    }
    if (ts.isWhileStatement(stmt)) {
      const labels = L.takeLabels();
      const cond = L.lowerCondition(stmt.expression);
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      return { kind: "while", cond, body, ...(labels && { labels }), loc: locOf(stmt) };
    }
    if (ts.isDoStatement(stmt)) {
      // Source order: body first, then the condition.
      const labels = L.takeLabels();
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      const cond = L.lowerCondition(stmt.expression);
      return { kind: "doWhile", body, cond, ...(labels && { labels }), loc: locOf(stmt) };
    }
    if (ts.isSwitchStatement(stmt)) return L.lowerSwitch(stmt);
    if (ts.isForStatement(stmt)) return L.lowerForStatement(stmt);
    if (ts.isForOfStatement(stmt)) return L.lowerForOf(stmt);
    if (ts.isLabeledStatement(stmt)) return lowerLabeled(L, stmt);
    if (ts.isReturnStatement(stmt)) {
      L.rejectJumpCrossingFinally("return", stmt);
      // Implicit-any instance RETURN INFERENCE (calls/generic-bodies.ts's
      // resolveInferredReturn): the value lowers BARE and the statement
      // records itself — the post-pass settles the instance's return type
      // over every recorded return and wraps them in place. A VOID-typed
      // value (`return log(x)`) evaluates for effect and returns JS's
      // undefined: the expression statement plus a recorded bare return.
      if (L.ctx.inferReturn) {
        const value = stmt.expression ? L.lowerExpr(stmt.expression) : null;
        if (value !== null && value.type.kind === "void") {
          const bare: IrStmt = { kind: "return", value: null, loc: locOf(stmt) };
          L.ctx.inferReturn.entries.push({ stmt: bare, node: null });
          return {
            kind: "block",
            body: [{ kind: "exprStmt", expr: value, loc: locOf(stmt) }, bare],
            loc: locOf(stmt),
          };
        }
        const rec: IrStmt = { kind: "return", value, loc: locOf(stmt) };
        L.ctx.inferReturn.entries.push({ stmt: rec, node: stmt.expression ?? null });
        return rec;
      }
      // A bare `return;` in a union-returning function yields undefined
      // (JS), which the undefined arm carries — tsc only allows the bare
      // form when the return type includes undefined/void. A CHECKED-
      // DYNAMIC return slot holds the dyn undefined directly (the
      // appendImplicitUndefinedReturn rule). What remains is JS-only —
      // a JSDoc return claim the body contradicts (ms's parse: `@return
      // {Number}` with a bare early `return;`): no undefined fits the
      // declared representation, so the statement fences honestly (the
      // per-statement JS deferral — the claimed paths still run) instead
      // of slipping an empty return past the validator.
      let value: IrExpr | null = null;
      if (stmt.expression) {
        noteNeverReturn(L, stmt);
        // `[Symbol.iterator]() { return this.items.values(); }` declared
        // IterableIterator<T>: the array iterator as a generator (see
        // lower-iterables' header for why that is exact there only).
        const itRet = iteratorMethodReturn(L, stmt.expression);
        if (itRet) return { kind: "return", value: itRet, loc: locOf(stmt) };
        return L.lowerReturnStmt(stmt.expression, locOf(stmt));
      } else if (L.ctx.returnType.kind === "union") {
        value = L.wrappedUndefined(L.ctx.returnType, locOf(stmt));
        if (value === null) {
          L.unsupported(
            "SC1090",
            stmt,
            `bare 'return' where the declared return type is '${L.fmt(L.ctx.returnType)}' (JS hands the caller undefined, which this representation cannot hold — return a value, or widen the declared return type with undefined)`,
          );
        }
      } else if (L.ctx.returnType.kind === "dyn") {
        value = dynUndefinedExpr(locOf(stmt));
      } else if (L.ctx.returnType.kind === "jsval") {
        // A dynamic result (an `any` one, or a function on the dynamic
        // arm's result, S125 A1 / (L)) holds JS's undefined itself, as the
        // implicit completion does (appendImplicitUndefinedReturn).
        value = { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc: locOf(stmt) };
      } else if (L.ctx.returnType.kind !== "void") {
        L.unsupported(
          "SC1090",
          stmt,
          `bare 'return' where the declared return type is '${L.fmt(L.ctx.returnType)}' (JS hands the caller undefined, which this representation cannot hold — return a value, or widen the declared return type with undefined)`,
        );
      }
      return { kind: "return", value, loc: locOf(stmt) };
    }
    if (ts.isBreakStatement(stmt) || ts.isContinueStatement(stmt)) {
      const kw = ts.isBreakStatement(stmt) ? ("break" as const) : ("continue" as const);
      if (stmt.label) {
        // tsc already validated the label RESOLVES (a matching enclosing
        // labeled statement exists; continue's target is a loop). What can
        // still be missing is OUR side: a labeled statement whose lowering
        // is a desugar that doesn't carry labels (the exotic for-of
        // desugars) never registered them in ctl — fence by name there
        // rather than compile the jump against the wrong target.
        const label = stmt.label.text;
        const target = [...L.ctx.ctl].reverse().find((c) => c.labels?.includes(label));
        if (!target || (kw === "continue" && target.kind !== "loop")) {
          L.unsupported(
            "SC1050",
            stmt,
            `'${kw} ${label}' targeting this statement form (the labeled statement lowers through a desugar that has no label point)`,
          );
        }
        L.rejectJumpCrossingFinally(kw, stmt, label);
        const through = jumpThroughWalk(L, stmt, label, locOf(stmt));
        if (through !== null) return through;
        return { kind: kw, label, loc: locOf(stmt) };
      }
      L.rejectJumpCrossingFinally(kw, stmt);
      // tsc rejects break outside loops/switches and continue outside loops,
      // so the context is always valid here (the validator re-checks).
      return { kind: kw, loc: locOf(stmt) };
    }
    if (ts.isThrowStatement(stmt)) {
      // `throw e` of a catch binding is a RETHROW: the saved exception is
      // re-raised exactly (kind and payload preserved), whatever the
      // checker narrowed e to at this point (same value either way, and
      // the snapshot keeps un-narrowed rethrows working).
      const caughtLocal = L.caughtLocalOf(stmt.expression);
      if (caughtLocal) {
        return { kind: "rethrow", localId: caughtLocal.id, loc: locOf(stmt) };
      }
      // Any supported value type can be thrown; ownership moves into the
      // runtime's exception cell. `throw f()` of a void call has no value —
      // rejected via the type fence.
      const value = L.lowerExpr(stmt.expression);
      if (value.type.kind === "void") L.badType(stmt.expression, L.typeOf(stmt.expression));
      // GH #155: `throw undefined` / `throw null` (and `throw void 0`, a
      // value typed `undefined` / `null`, a call returning one) throws the
      // dynamic undefined / null — the same cell #127's unit arm fills, so
      // a catch binding reads back `e === undefined` / `e === null` and an
      // uncaught one reports "Uncaught undefined" (SEMANTICS.md S007).
      // A unit kind has no standalone runtime value, so a non-literal
      // operand runs for its effects first.
      if (isUnitType(value.type)) {
        const loc = locOf(stmt);
        const unit: IrExpr = { kind: "unitLit", unit: value.type.kind === "nullT" ? "null" : "undefined", type: value.type, loc };
        const thrown: IrStmt = { kind: "throw", value: { kind: "dynFrom", value: unit, type: DYN, loc }, loc };
        if (value.kind === "unitLit") return thrown;
        return { kind: "block", body: [{ kind: "exprStmt", expr: value, loc }, thrown], loc };
      }
      // A dyn throw rides the REF cell arm (scr_throw_ref over the checked-dynamic tree
      // node — identity preserved through catch bindings, caughtToDyn
      // passes it back by reference). The JS-lane traced-call shape:
      // `throw err` where err arrived as a dyn argument. instanceof
      // narrowing over the payload stays false (the checked-dynamic tree's %error encoding
      // is not a hierarchy object — SEMANTICS.md).
      // GH #104 (SEMANTICS.md S119): a plain slot holding undefined throws
      // undefined itself — the dynamic undefined, which a catch binding
      // reads back as Node's.
      if (value.type.kind !== "dyn" && value.type.kind !== "union" && mayHoldSlotUndef(value)) {
        const loc = locOf(stmt);
        const t = L.declareHiddenLocal("%thrown", value.type);
        const read: IrExpr = { kind: "varRef", localId: t.id, type: value.type, loc };
        return {
          kind: "block",
          body: [
            { kind: "varDecl", localId: t.id, init: value, loc },
            { kind: "if", cond: { kind: "isUndef", operand: read, type: BOOL, loc }, then: [{ kind: "throw", value: dynUndefinedExpr(loc), loc }], else_: [{ kind: "throw", value: read, loc }], loc },
          ],
          loc,
        };
      }
      // GH #127: a union-typed value throws AS ITS ARM. The exception cell
      // records the thrown value's kind from its static type, so a union
      // thrown whole rode the generic ref arm and every catch read it back
      // as an object. A switch on the tag throws each arm with the arm's
      // own static type: a number, string or boolean arm fills the cell's
      // scalar kinds, an Error arm its class kind, a unit arm the dynamic
      // undefined / null — exactly what throwing that value directly does.
      if (value.type.kind === "union") {
        const def = L.unions.get(value.type.unionId);
        if (def !== undefined) {
          const loc = locOf(stmt);
          const ut = value.type;
          const t = L.declareHiddenLocal("%thrown", ut);
          const read = (): IrExpr => ({ kind: "varRef", localId: t.id, type: ut, loc });
          const throwArm = (tag: number): IrStmt => {
            const arm = def.arms[tag]!;
            if (isUnitType(arm)) {
              return {
                kind: "throw",
                value: { kind: "dynFrom", value: { kind: "unitLit", unit: arm.kind === "nullT" ? "null" : "undefined", type: arm, loc }, type: DYN, loc },
                loc,
              };
            }
            return { kind: "throw", value: { kind: "unionNarrow", unionId: ut.unionId, tag, value: read(), type: arm, loc }, loc };
          };
          let chain: IrStmt = throwArm(def.arms.length - 1);
          for (let tag = def.arms.length - 2; tag >= 0; tag--) {
            chain = {
              kind: "if",
              cond: { kind: "unionIsTag", unionId: ut.unionId, tag, negated: false, value: read(), type: BOOL, loc },
              then: [throwArm(tag)],
              else_: [chain],
              loc,
            };
          }
          // Unit U (SEMANTICS.md S119): the union may hold its slot's
          // undefined (an array hole, a fall-off return), which is none of
          // its arms — it throws the dynamic undefined, as Node throws
          // undefined.
          chain = {
            kind: "if",
            cond: { kind: "isUndef", operand: read(), type: BOOL, loc },
            then: [{ kind: "throw", value: dynUndefinedExpr(loc), loc }],
            else_: [chain],
            loc,
          };
          return { kind: "block", body: [{ kind: "varDecl", localId: t.id, init: value, loc }, chain], loc };
        }
      }
      return { kind: "throw", value, loc: locOf(stmt) };
    }
    if (ts.isTryStatement(stmt)) return L.lowerTry(stmt);
    if (ts.isBlock(stmt)) {
      return { kind: "block", body: L.lowerScopedBlock(stmt), loc: locOf(stmt) };
    }
    if (ts.isEmptyStatement(stmt)) return null;
    // Type-world declarations in statement position (an interface/alias
    // inside a block or function — the top-level ones never reach
    // lowerStmt): no runtime artifact; shapes intern on demand at use
    // sites through mapType.
    if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) return null;
    // `export = x` — the CommonJS export-assignment form (tsc only accepts
    // it in CJS-shaped modules/.d.ts): named, not the generic syntax
    // fence.
    if (ts.isExportAssignment(stmt) && stmt.isExportEquals) {
      L.unsupported(
        "SC1090",
        stmt,
        "'export =' assignments (use named ESM exports: export function f() {} / export const x = ...)",
      );
    }
    // A body-less nested declaration is an OVERLOAD SIGNATURE (nested
    // `declare` is a parse error, so nothing else is body-less here):
    // type-world, lowers to nothing — the implementation's statement
    // declares the local, and calls flow through its ABI.
    if (ts.isFunctionDeclaration(stmt) && !stmt.body) return null;
    if (ts.isFunctionDeclaration(stmt)) {
      // Already lowered eagerly by the forward-hoisting machinery
      // (predeclareForwardFnDecl) — the varDecl is in the list's output.
      if (L.ctx.hoistedFnDecls.has(stmt)) return null;
      // An earlier declaration of a function its scope declares again is
      // never observable (GH #111: the last declaration is the binding's
      // value from scope entry on) — the live one lowers in its place.
      if (L.checker.liveFunctionDeclarationFor(stmt) !== null) return null;
      return L.lowerNestedFunctionDecl(stmt);
    }
    // Enum declarations: constant-member enums emit nothing (member reads
    // fold at their sites); computed members fence — see lower-enums.ts.
    if (ts.isEnumDeclaration(stmt)) return lowerEnumDeclaration(L, stmt);

    if (ts.isForInStatement(stmt)) return lowerForIn(L, stmt);

    // `import a = A` / `export import a = N.y` (entity form): pure alias
    // plumbing — references resolve through the checker; the require form
    // and mutable-target aliases fence (namespaces/references.ts).
    if (ts.isImportEqualsDeclaration(stmt)) return lowerImportEquals(L, stmt);

    if (ts.isClassDeclaration(stmt) && stmt.name !== undefined && isDynClassDecl(L, stmt)) {
      // Units U3 + U4: a member-less class over a dynamic base.
      const local = L.declareLocal(stmt.name, stmt.name.text, DYN, false);
      const loc = locOf(stmt);
      return { kind: "varDecl", localId: local.id, init: { kind: "dynFromJsval", value: lowerDynClass(L, stmt), type: DYN, loc }, loc };
    }
    const entry = UNSUPPORTED_STMT[stmt.kind];
    if (entry) L.unsupported(entry.code as `SC${number}` & keyof typeof UNSUPPORTED, stmt, entry.feature);
    L.unsupported("SC1090", stmt, `syntax '${ts.SyntaxKind[stmt.kind]}'`);
  }
