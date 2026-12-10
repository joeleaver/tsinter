/* Splitting each source file into its function and class declarations and the
 * top-level statements of its init body, and (--dynamic) the program modules
 * reachable only through dynamic `import()`, appended to the module graph. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isRelativeSpecifier } from "../../shared.js";
import {
  isCjsJsFile,
  locOf,
  makeCycleAdmission,
  orderedImportsOf,
  resolveImport,
  type CycleEdge,
} from "../../program.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { duplicateFnSyntaxErrors } from "../calls/fn-decls.js";
import { collectNamespaceStmt } from "../namespaces/collect.js";

/** One file's declarations, split for collection and init-body lowering. */
export interface FileParts {
  sf: ts.SourceFile;
  fnDecls: ts.FunctionDeclaration[];
  classDecls: ts.ClassDeclaration[];
  topStmts: ts.Statement[];
}

/** Splits each file into function/class declarations and the top-level
   * statements that form its init body. Node's evaluation order (depth-first
   * postorder, entry last), computed by preflight. Single-file programs
   * (tests, coverage on broken files) may arrive with an empty order — fall
   * back to the entry alone. */
  export function splitFiles(L: Lowerer): FileParts[] {
    const files = L.moduleOrder.length > 0 ? L.moduleOrder : [L.entry];
    return files.map((sf) => {
      // GH #111 (review): duplicate declarations Node rejects at parse
      // time refuse the BUILD (a JavaScript source too — nothing runs).
      if (!sf.isDeclarationFile && !L.syntaxErrorChecked.has(sf)) {
        L.syntaxErrorChecked.add(sf);
        for (const e of duplicateFnSyntaxErrors(sf)) L.pushDiag(unsupportedDiag("SC1090", locOf(e.node), e.text));
      }
      const fp: FileParts = { sf, fnDecls: [], classDecls: [], topStmts: [] };
      for (const stmt of sf.statements) {
        if (ts.isFunctionDeclaration(stmt)) {
          // GH #111: only the LAST of a same-scope run of declarations of
          // one function is live (checker facade's declarationsOf).
          if (L.checker.liveFunctionDeclarationFor(stmt) === null) fp.fnDecls.push(stmt);
        } else if (ts.isClassDeclaration(stmt)) fp.classDecls.push(stmt);
        // Namespaces: ambient/type-only ones are zero-runtime and skip;
        // instantiated bodies FLATTEN into this file's parts (functions/
        // classes hoist under namespace-qualified names, statements join
        // the init body in source order) — namespaces/collect.ts.
        else if (ts.isModuleDeclaration(stmt)) collectNamespaceStmt(L, stmt, fp);
        else if (
          ts.isInterfaceDeclaration(stmt) ||
          ts.isTypeAliasDeclaration(stmt) ||
          ts.isImportDeclaration(stmt) ||
          // Export lists and re-exports are pure alias plumbing (importers
          // resolve through them to the original declarations); their
          // module EDGES live in preflight/buildInitSteps. Nothing runs.
          ts.isExportDeclaration(stmt)
        ) {
          continue; // type-only / already-resolved module plumbing
        } else fp.topStmts.push(stmt);
      }
      return fp;
    });
  }

/** A source file dynamic `import("<relative>")` can host as a COMPILED
   * module namespace (lowerOwnModuleImport): a non-declaration program file
   * that is not JSON and not CommonJS-flavored (a CJS namespace is built
   * from module.exports through Node's lexer — a different surface with no
   * static story here). Null for everything else. */
  export function dynamicImportProgramTargetOf(
    program: ts.Program,
    sf: ts.SourceFile,
    spec: string,
  ): ts.SourceFile | null {
    if (!isRelativeSpecifier(spec) && !spec.startsWith("/")) return null;
    const dep = resolveImport(program, sf, spec);
    if (!dep || dep.isDeclarationFile) return null;
    if (dep.fileName.endsWith(".json") || dep.fileName.endsWith(".cts")) return null;
    if (isCjsJsFile(dep)) return null;
    return dep;
  }

/** Every distinct program module a file's `import("literal")` sites name
   * (source order, deduped). */
  function dynamicProgramImportsOf(program: ts.Program, sf: ts.SourceFile): ts.SourceFile[] {
    const out: ts.SourceFile[] = [];
    const seen = new Set<ts.SourceFile>();
    ts.walkPreorder(sf, (node) => {
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] !== undefined &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        const dep = dynamicImportProgramTargetOf(program, sf, node.arguments[0].text);
        if (dep && !seen.has(dep)) {
          seen.add(dep);
          out.push(dep);
        }
      }
    });
    return out;
  }

/** --dynamic builds: program modules reachable ONLY through dynamic
   * `import()` join the compiled module graph — appended to `order` (before
   * the entry, which stays last) in depth-first postorder over their own
   * static import edges, exactly like preflight ordered the static graph.
   * NOTHING calls their %init at startup (%main runs only the entry's init,
   * and no static import header names these), so a dynamic-only module
   * still evaluates exactly when Node evaluates it: the import() site's
   * namespace builder calls the guarded init on the engine microtask.
   * Fixpoint: an added module's own import() sites are scanned too. Static
   * cycles inside the added subgraph ride preflight's own admission engine
   * (makeCycleAdmission — preflight only walked the entry's static graph,
   * so it never judged these): benign back edges are Node cache hits the
   * run-once init guards reproduce, and inadmissible ones get preflight's
   * SC1016 with the same narrowed reason via `onCycle`. Idempotent —
   * re-running on an already-extended order adds nothing (both lowering
   * passes share one array). */
  export function appendDynamicImportModules(
    program: ts.Program,
    order: ts.SourceFile[],
    onCycle: (cycle: string, reason: string) => void,
  ): void {
    if (order.length === 0) return; // no preflight order — sites keep their fences
    const state = new Map<ts.SourceFile, "visiting" | "done">();
    for (const sf of order) state.set(sf, "done");
    const added: ts.SourceFile[] = [];
    const stack: string[] = [];
    const staticEdgesOf = (sf: ts.SourceFile): CycleEdge[] =>
      orderedImportsOf(program, sf).flatMap(({ stmt, dep }) =>
        dep !== null && dep !== sf
          ? [{ dep, stmt: stmt as ts.ImportDeclaration | ts.ExportDeclaration }]
          : [],
      );
    const cycleAdmissionReason = makeCycleAdmission(program, staticEdgesOf, true);
    const visit = (sf: ts.SourceFile): void => {
      if (state.get(sf) !== undefined) return;
      state.set(sf, "visiting");
      stack.push(sf.fileName);
      for (const e of staticEdgesOf(sf)) {
        const s = state.get(e.dep);
        if (s === "done") continue;
        if (s === "visiting") {
          // A back edge: Node answers it from the cache. Same admission
          // question as preflight's static walk, same fence when refused.
          const reason = cycleAdmissionReason(sf, e);
          if (reason !== null) {
            const cycleStart = stack.indexOf(e.dep.fileName);
            onCycle([...stack.slice(cycleStart), e.dep.fileName].join(" → "), reason);
          }
          continue;
        }
        visit(e.dep);
      }
      stack.pop();
      state.set(sf, "done");
      added.push(sf);
    };
    const scanned = new Set<ts.SourceFile>();
    for (;;) {
      const scan = [...order, ...added].filter((sf) => !scanned.has(sf));
      if (scan.length === 0) break;
      for (const sf of scan) {
        scanned.add(sf);
        for (const dep of dynamicProgramImportsOf(program, sf)) visit(dep);
      }
    }
    if (added.length > 0) order.splice(order.length - 1, 0, ...added);
  }
