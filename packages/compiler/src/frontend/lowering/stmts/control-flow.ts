/* Control flow beside the dispatch: labeled statements, jumps that
 * cross a finally (the fence), try/catch/finally, the C-style for loop,
 * and the never-return note. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { CAUGHT, IrStmt } from "../../../ir/nodes.js";
import { keepingDelegated } from "../delegate-close.js";
import { dynArmKey } from "../dyn-arm.js";
import { locOf } from "../../program.js";

/** The finally fences. `return` crossing OUT of a try/catch body guarded
   * by a finally is SUPPORTED now (the backend's pending-return path runs
   * every crossed finally inner-to-outer before the function returns, the
   * value snapshotted first — Node-exact); what stays rejected is (a) any
   * jump out of a finally BLOCK itself (a return there would REPLACE a
   * pending completion — clearing a still-propagating exception or
   * abandoning a pending return, a model the emitter doesn't implement),
   * and (b) break/continue crossing a try-with-finally (their targets bind
   * inside the function; the pending-action plumbing exists only for
   * return, the shape real code needs). Rejected, not miscompiled. Plain
   * try/catch is transparent to jumps (it never appears in ctl). A LABELED
   * jump walks outward past every construct (labeled targets can be
   * arbitrarily far out) until the entry carrying its label, applying the
   * same finally fences to everything crossed on the way. The "walk" of a
   * guarded dynamic loop (dynamic-walk.ts) is crossed like any construct:
   * jumpThroughWalk carries the jump past its finally. */
  export function rejectJumpCrossingFinally(L: Lowerer, kw: "break" | "continue" | "return", stmt: ts.Statement, label?: string): void {
    const ctl = L.ctx.ctl;
    for (let i = ctl.length - 1; i >= 0; i--) {
      const c = ctl[i]!;
      if (c.kind === "finallyBlock") {
        L.unsupported(
          "SC1090",
          stmt,
          `'${kw}' out of a 'finally' block (it would replace the pending completion — restructure so the finally only cleans up)`,
        );
      }
      if (c.kind === "tryFinally") {
        if (kw !== "return") {
          L.unsupported("SC1090", stmt, `'${kw}' crossing a 'finally' block`);
        }
        continue; // return runs the finally on the way out — supported
      }
      if (kw === "return") continue; // return crosses every construct
      if (label !== undefined) {
        if (c.labels?.includes(label)) return; // the labeled target — binds here
        continue; // an inner construct the labeled jump exits
      }
      if (c.kind === "loop" || (kw === "break" && c.kind === "switch")) return; // binds inside the region
    }
  }

/** `lbl: stmt` — labeled statements. A label chain collapses to one name
   * list (`a: b: while ...` — both names target the same loop, JS-exact).
   * Loops and switches take the labels DIRECTLY (a labeled continue needs
   * the loop's own continue point — the condition/update — and a labeled
   * switch-break its end): pendingLabels hands them to the construct's own
   * lowering, which consumes them before lowering anything nested (so an
   * inner loop can never steal them). Every other labeled statement wraps
   * in a labeled BLOCK — `break lbl` exits it (the only jump tsc allows to
   * target a non-loop label), and a label nothing jumps to is just the
   * statement itself. Loop shapes whose lowering is a label-free desugar
   * (container/matchAll/stdin for-ofs, union switches) DROP the labels
   * after consuming them: an unused label costs nothing, and a labeled
   * jump naming one fences by name at the jump site instead of compiling
   * against the wrong target. */
  export function lowerLabeled(L: Lowerer, stmt: ts.LabeledStatement): IrStmt | IrStmt[] | null {
    const labels: string[] = [];
    let inner: ts.Statement = stmt;
    while (ts.isLabeledStatement(inner)) {
      labels.push(inner.label.text);
      inner = inner.statement;
    }
    if (
      ts.isWhileStatement(inner) ||
      ts.isDoStatement(inner) ||
      ts.isForStatement(inner) ||
      ts.isForOfStatement(inner) ||
      ts.isForInStatement(inner) ||
      ts.isSwitchStatement(inner)
    ) {
      L.pendingLabels = labels;
      try {
        return L.lowerStmt(inner);
      } finally {
        // Defensive: a path that never consumed them must not leak labels
        // into whatever lowers next.
        L.pendingLabels = null;
      }
    }
    const body = L.inCtl("block", () => L.lowerScopedBlock(inner), labels);
    return { kind: "block", body, labels, loc: locOf(stmt) };
  }

/** try/catch/finally. Supported subset:
   * - `catch { }` (bindingless) discards the thrown value on entry.
   * - `catch (e)` binds it as a CAUGHT local — a snapshot of the exception
   *   cell, deliberately narrower than dyn: the supported uses are the
   *   narrowing tests (`e instanceof C` over hierarchy classes, `typeof e
   *   === "string"/"number"/"boolean"`), reads under a proven narrow
   *   (caughtRead bridges them with caughtNarrow, trust-the-checker like
   *   unionNarrow), and rethrow (`throw e`). Raw uses, captures, and
   *   assignment are fenced (SC1063 and friends); destructuring patterns
   *   are SC1062. The `: any` / `: unknown` annotations tsc admits both
   *   lower the same way (tsc narrows either through the tests).
   * - `finally` runs on normal completion, on exception paths, and on the
   *   way out of a `return` in the try/catch body (the backend's
   *   pending-return path — inner-to-outer through nested finallys, the
   *   value snapshotted before the finally runs, Node-exact).
   *   break/continue crossing a try-with-finally stay rejected, as does
   *   any jump out of the finally body itself (it would replace a pending
   *   completion — rejectJumpCrossingFinally). Plain try/catch places no
   *   restriction on jumps.
   * Each block is its own lexical scope (the binding lives in a scope
   * WRAPPING the catch block, like the spec's catch environment). */
  export function lowerTry(L: Lowerer, stmt: ts.TryStatement): IrStmt {
    return keepingDelegated(L, stmt, () => tryStatement(L, stmt));
  }

  function tryStatement(L: Lowerer, stmt: ts.TryStatement): IrStmt & { kind: "tryCatch" } {
    const hasFinally = stmt.finallyBlock !== undefined;
    // try/catch bodies are jump-fenced only when a finally guards them.
    const lowerGuarded = (block: ts.Block): IrStmt[] =>
      hasFinally
        ? L.inCtl("tryFinally", () => L.lowerScopedBlock(block))
        : L.lowerScopedBlock(block);
    const tryBody = lowerGuarded(stmt.tryBlock);
    let catchBody: IrStmt[] | null = null;
    let catchLocalId: string | null = null;
    if (stmt.catchClause) {
      const vd = stmt.catchClause.variableDeclaration;
      if (vd && !ts.isIdentifier(vd.name)) {
        L.unsupported("SC1062", vd);
      }
      if (vd && ts.isIdentifier(vd.name)) {
        // `var e = …` inside `catch (e)` (Annex B.3.5, sloppy and strict):
        // the initializer writes the CATCH PARAMETER, not the function's
        // var `e` the checker binds it to — refused by name (GH #111 sweep).
        const pname = vd.name.text;
        const catchBlock = stmt.catchClause.block;
        ts.walkPreorder(catchBlock, (n) => {
          if (n !== catchBlock && (ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n))) return "skip";
          if (ts.isVariableDeclarationList(n) && (ts.getCombinedNodeFlags(n) & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0) {
            const head = n.parent;
            const loopHead = head !== undefined && (ts.isForInStatement(head) || ts.isForOfStatement(head));
            for (const d of n.declarations) {
              const binds = (b: ts.BindingName): boolean =>
                ts.isIdentifier(b) ? b.text === pname : b.elements.some((e) => !ts.isOmittedExpression(e) && e.name !== undefined && binds(e.name));
              if (binds(d.name) && (d.initializer !== undefined || loopHead)) {
                L.unsupported("SC1090", d, `'var ${pname}' assigned inside 'catch (${pname})' (Node writes the catch parameter, not the function's var)`);
              }
            }
          }
          return undefined;
        });
        L.scopes.push(new Map());
        try {
          const local = L.declareLocal(vd.name, vd.name.text, CAUGHT, false);
          catchLocalId = local.id;
          catchBody = lowerGuarded(stmt.catchClause.block);
        } finally {
          L.scopes.pop();
        }
      } else {
        catchBody = lowerGuarded(stmt.catchClause.block);
      }
    }
    const finallyBody = stmt.finallyBlock
      ? L.inCtl("finallyBlock", () => L.lowerScopedBlock(stmt.finallyBlock!))
      : null;
    return {
      kind: "tryCatch",
      tryBody,
      catchBody,
      catchLocalId,
      finallyBody,
      loc: locOf(stmt),
    };
  }

export function lowerForStatement(L: Lowerer, stmt: ts.ForStatement): IrStmt {
    const labels = L.takeLabels();
    L.scopes.push(new Map());
    try {
      let init: IrStmt | null = null;
      if (stmt.initializer) {
        if (ts.isVariableDeclarationList(stmt.initializer)) {
          init = L.lowerVarDeclList(stmt.initializer);
        } else if (!ts.isMissingDeclaration(stmt.initializer)) {
          // (MissingDeclaration is 7's error-recovery node — a preflight-
          // clean program never carries one.)
          init = L.lowerExprStatement(stmt.initializer);
        }
      }
      const cond = stmt.condition ? L.lowerCondition(stmt.condition) : null;
      const update = stmt.incrementor ? L.lowerExprStatement(stmt.incrementor) : null;
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      return { kind: "for", init, cond, update, body, ...(labels && { labels }), loc: locOf(stmt) };
    } finally {
      L.scopes.pop();
    }
  }

/** S125 (paperclip's `return z.NEVER` transforms): a plain function that
 * returns a value its types call `never` — a package's sentinel read off a
 * binding (zod's `NEVER`, the dynamic object itself) — hands that object to
 * its caller in Node, whatever result type the other returns give the
 * function. Its result takes the dynamic arm in the next pass (a `ret:`
 * site, dyn-arm.ts), so the sentinel crosses back unchanged where the
 * typed result would have checked it and stopped. */
export function noteNeverReturn(L: Lowerer, stmt: ts.ReturnStatement): void {
  if (!L.sharedDynamic || L.engine || stmt.expression === undefined) return;
  let e: ts.Expression = stmt.expression;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return;
  if ((L.checker.getTypeAtLocation(e).flags & ts.TypeFlags.Never) === 0) return;
  let fn: ts.Node | undefined = stmt.parent;
  while (fn !== undefined && !ts.isFunctionLike(fn)) fn = fn.parent;
  if (fn === undefined || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn))) return;
  if (fn.typeParameters !== undefined || fn.asteriskToken !== undefined || (ts.getModifiers(fn) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return;
  if (L.ctx.returnType.kind === "dyn" || L.ctx.returnType.kind === "jsval") return;
  L.dynArmSoft.add(`ret:${dynArmKey(fn)}`);
}
