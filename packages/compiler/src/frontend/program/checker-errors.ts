/* Which of the checker's errors gate a build: the suppressions the tsc gate
 * applies to a program's pre-emit diagnostics. */

import { directiveCovers } from "../ts-directives.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { tscPassthroughDiag } from "../../diagnostics/registry/process.js";
import * as ts from "../ts7/adapter.js";
import { isNodeModulesPath } from "../resolve.js";
import { npmStaticPackageOfPath } from "../npm-static.js";
import {
  canonicalBuiltinModule,
  isJsSourceFileName,
  isWorkspacePackageName,
  workspacePackageOfPath,
} from "../shared.js";
import { suppressedJsStrictness7 } from "./js-relaxations.js";

export interface CheckerErrors {
  /** The passthrough (SC0001) spelling of a checker diagnostic. */
  toPassthrough: (d: ts.Diagnostic) => ScrDiagnostic;
  /** Shipped JavaScript whose execution home is the island. */
  islandJsFile: (file: string) => boolean;
  /** A program's error diagnostics, the suppressed ones left out. */
  errorsOf: (p: ts.Program) => ts.Diagnostic[];
}

export function makeCheckerErrors(entry: ts.SourceFile): CheckerErrors {
  const toPassthrough = (d: ts.Diagnostic): ScrDiagnostic => {
    const message = ts.flattenDiagnosticMessageText(d, "\n");
    // File-less (global/options) diagnostics anchor at the entry with a
    // zero span, exactly like the 5.9.3 lane's `d.start ?? 0` fallback.
    const file = d.fileName ?? entry.fileName;
    const start = d.fileName !== undefined ? d.pos : 0;
    const end = d.fileName !== undefined ? d.end : 0;
    return tscPassthroughDiag(message, { file, start, end });
  };
  /* TS7 checker change (not finding 5, same discipline): tsgo types a
   * NAMESPACE import as the spec's non-callable module namespace object
   * even when the module is declared with the callable `export =` shape —
   * 5.9.3 bound the callable value directly, so `import * as a from
   * "node:assert"; a(x)` typechecked there and draws TS2349 here. Those
   * callable module objects are scriptc's OWN declared surface, and calls
   * through the namespace binding are fenced per site by the lowering (the
   * assert-fences fixture pins the wording), so tsgo's extra TS2349 on
   * exactly those callees — an identifier that is a namespace-import
   * binding of a supported builtin module — is suppressed to the 5.9.3
   * verdict. Nothing else rides this: any other non-callable call keeps
   * tsc's voice in both lanes. */
  const builtinNamespaceNames = new Map<string, Set<string>>();
  const namespaceCalleeSuppressed = (p: ts.Program, d: ts.Diagnostic): boolean => {
    if (d.code !== 2349 || d.fileName === undefined) return false;
    let names = builtinNamespaceNames.get(d.fileName);
    if (!names) {
      names = new Set();
      builtinNamespaceNames.set(d.fileName, names);
      const sf = p.getSourceFile(d.fileName);
      for (const stmt of sf?.statements ?? []) {
        if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
        if (canonicalBuiltinModule(stmt.moduleSpecifier.text) === null) continue;
        const bindings = stmt.importClause?.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
      }
    }
    if (names.size === 0) return false;
    const sf = p.getSourceFile(d.fileName);
    return sf !== undefined && names.has(sf.text.slice(d.pos, d.end));
  };
  /* --npm-static: checker errors INSIDE an opted-in package's files never
   * gate the build — the package's author checked that JS under a foreign
   * tsconfig (their own lib choices, their own strictness), the program's
   * author cannot fix it, and the JS design already names where inference
   * gaps land: the per-statement runtime fences (trust-but-verify — a
   * statement the checker could not prove compiles to its honest trap,
   * never to a silent guess). scriptc's OWN SC1xxx fences in those files
   * still count — preflight structure problems mark the package an
   * offender and it falls back to the island. */
  const npmStaticFileSuppressed = (d: ts.Diagnostic): boolean =>
    d.fileName !== undefined && npmStaticPackageOfPath(d.fileName) !== null;
  /* The same doctrine for node_modules JS the opt-in never NAMED:
   * maxNodeModuleJsDepth (set only on --npm-static loads) admits ANY
   * node_modules JavaScript the checker's resolution touches — e.g. an
   * ambient `declare module "punycode"` in @types/node now loses to an
   * INSTALLED punycode package's JS, which checkJs then checks. Those
   * files' errors are the identical foreign-tsconfig story (third-party
   * shipped JS the program's author cannot fix), they were invisible to
   * every flagless compile (depth 0 keeps node_modules JS out of the
   * program), and the packages themselves still island — so their checker
   * errors never gate a build. */
  /* WORKSPACE-LINKED shipped JS is the same story at a different path: the
   * package's files realpath OUTSIDE node_modules (so depth-0 exclusion
   * never saw them and allowJs+checkJs pulls them straight into the
   * program), but they are npm surface all the same — the island executes
   * them, the program's author cannot fix them (a workspace package shipping
   * an ncc bundle with dozens of checker errors). Registered up front (the
   * pass, workspace-registration.ts), suppressed here unless --npm-static opted them into being
   * program modules. */
  const islandJsFile = (file: string): boolean =>
    isJsSourceFileName(file) &&
    npmStaticPackageOfPath(file) === null &&
    (isNodeModulesPath(file) || workspacePackageOfPath(file) !== null);
  const nodeModulesJsSuppressed = (d: ts.Diagnostic): boolean =>
    d.fileName !== undefined && islandJsFile(d.fileName);
  /* JSDoc TYPE positions in JS files are documentation Node never reads:
   * a name-resolution failure THERE (2304/2552 — the pattern's utilities.js
   * spells a mapped type over a @template name it never declared) types
   * as the error-any and the per-site fences apply, same stance as the
   * strictness families (js-relaxations.ts). A 2300 duplicate-identifier PAIR formed by
   * a @typedef and a same-named class/function is the same story — the
   * typedef half sits inside the comment, and the code half is suppressed
   * exactly when its partner (same file, same name) was comment-side, so
   * a REAL duplicate declaration (both halves in code — Node's own
   * SyntaxError) keeps tsc's voice. */
  /* A `@ts-expect-error` / `@ts-ignore` reaches its whole next statement
   * (ts-directives.ts): an error a newer TypeScript reports further into
   * the statement than the project's pinned one did stays suppressed. */
  const directiveStatementSuppressed = (p: ts.Program, d: ts.Diagnostic): boolean => {
    if (d.fileName === undefined || d.pos === undefined) return false;
    const sf = p.getSourceFile(d.fileName);
    return sf !== undefined && directiveCovers(sf, d.pos);
  };
  const insideBlockComment = (text: string, pos: number): boolean => {
    const open = text.lastIndexOf("/*", pos);
    if (open < 0) return false;
    const close = text.indexOf("*/", open + 2);
    return close === -1 || close >= pos;
  };
  const jsdocTypeSuppressed = (p: ts.Program, d: ts.Diagnostic, commentDup: Set<string>): boolean => {
    if (d.fileName === undefined || !isJsSourceFileName(d.fileName)) return false;
    if (d.code !== 2304 && d.code !== 2552 && d.code !== 2300 && d.code !== 1003) return false;
    if (d.pos === undefined) return false;
    const sf = p.getSourceFile(d.fileName);
    if (!sf) return false;
    if (insideBlockComment(sf.text, d.pos)) return true;
    return d.code === 2300 && commentDup.has(`${d.fileName}:${sf.text.slice(d.pos, d.end)}`);
  };
  /* A workspace member installed by COPY ships its JS inside node_modules,
   * where depth-0 exclusion keeps it out of the checker's program — an
   * UNTYPED member then types as an implicit-any module (TS7016) at every
   * import site. The symlinked install of the same tree never sees this
   * (the realpath escapes node_modules and allowJs types the member from
   * its JS), and the package is the program author's own workspace code
   * with the island as its execution home — "install @types" is not
   * actionable — so the copied shape must not gate either: a 7016 whose
   * specifier names a REGISTERED workspace package (the eager
   * registration pass, workspace-registration.ts, runs first) is suppressed, and the import
   * takes the same per-site island story as any untyped npm package. */
  const workspaceImplicitAnySuppressed = (p: ts.Program, d: ts.Diagnostic): boolean => {
    if (d.code !== 7016 || d.fileName === undefined || d.pos === undefined || d.end === undefined) return false;
    const sf = p.getSourceFile(d.fileName);
    if (!sf) return false;
    const spec = sf.text.slice(d.pos, d.end).replace(/^['"]|['"]$/g, "");
    const prefix = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!;
    return isWorkspacePackageName(prefix);
  };
  const errorsOf = (p: ts.Program): ts.Diagnostic[] => {
    const all = ts.getPreEmitDiagnostics(p);
    // First pass: every comment-side 2300's (file, name) — the partners
    // the second pass forgives.
    const commentDup = new Set<string>();
    for (const d of all) {
      if (d.code !== 2300 || d.fileName === undefined || d.pos === undefined || d.end === undefined) continue;
      if (!isJsSourceFileName(d.fileName)) continue;
      const sf = p.getSourceFile(d.fileName);
      if (sf && insideBlockComment(sf.text, d.pos)) commentDup.add(`${d.fileName}:${sf.text.slice(d.pos, d.end)}`);
    }
    return all.filter(
      (d) =>
        d.category === ts.DiagnosticCategory.Error &&
        // An UNUSED directive (TS2578) never blocks a build: it is a
        // complaint about a comment, and the line it names compiles the
        // same either way (docs/design/ts-directives.md).
        d.code !== 2578 &&
        !directiveStatementSuppressed(p, d) &&
        !suppressedJsStrictness7(d) &&
        !npmStaticFileSuppressed(d) &&
        !nodeModulesJsSuppressed(d) &&
        !namespaceCalleeSuppressed(p, d) &&
        !workspaceImplicitAnySuppressed(p, d) &&
        !jsdocTypeSuppressed(p, d, commentDup),
    );
  };
  return { toPassthrough, islandJsFile, errorsOf };
}
