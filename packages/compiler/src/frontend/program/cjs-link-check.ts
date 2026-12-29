/* Node's link-time check of named imports: from CommonJS modules (their
 * lexer-built facade), JSON modules, stub builtins, and program ES modules
 * whose export type stripping erases (stripped-exports.ts: the module
 * record does not have it). */

import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { resolveProjectImport } from "../resolve.js";
import { isNpmStaticPackage, reportNpmStaticOffender } from "../npm-static.js";
import { cjsLexerVisibleNames } from "../cjs-lexer/lex.js";
import { STUB_BUILTIN_EXPORTS } from "../stub-builtin-exports.js";
import { isRelativeSpecifier, stubBuiltinModuleOf } from "../shared.js";
import type { StartupCrash } from "./load-result.js";
import { parsesInNode } from "./early-errors.js";
import { linksForCertain } from "./module-record.js";
import { isNodeEsmFile7, isCjsJsFile7, locOf7 } from "./module-forms.js";
import { resolveImport7, resolveNpmImport7, npmStaticDepSf7 } from "./import-targets.js";
import { isStrippedEsmSource, namesErasedExport } from "./stripped-exports.js";

/* ── the CJS named-import link check ─────────────────────────────────────
 * Node builds a CommonJS module's ESM facade from its LEXER (cjs-lexer/lex.ts
 * mirrors it), never from execution — so a named import the checker binds
 * happily can still fail Node's instantiate phase with a SyntaxError,
 * thrown before ANY module in the graph evaluates. The checker's word is
 * NOT Node's word exactly here, and shipping the checker's answer is the
 * silent-divergence trap (`module.exports = { a: 7 }` served `a` where
 * Node refuses the program). This walk asks Node's question at compile
 * time, in Node's exact ORDER, and answers with Node's exact message. */

interface BadCjsImport {
  /** The export name requested from the CJS module. */
  exportName: string;
  /** The import specifier as written. */
  spec: string;
  /** The failing name token (`a` in `import { a }` / `export { a } from`,
   * the PROPERTY name in the aliased forms). */
  nameNode: ts.Node;
  sf: ts.SourceFile;
  /** The target is a program ES module whose export stripping erases. */
  stripped: boolean;
}

/** What the check came to. */
export interface LinkCheck {
  crash: StartupCrash | null;
  /** Does the program link a name whose declaration is erased, a `declare
   * module` block's, as the module's own source has it (module-record.ts)?
   * What the checker says of such a name is the block's word, not the
   * module's (lowering/block-reads.ts). False beside a crash. */
  namesPastBlocks: boolean;
}

/** Walks the entry's ESM instantiate graph exactly as V8 does — children
 * in request order, each module's own imports checked AFTER its children
 * (postorder), regular imports sorted by LOCAL name (code units), then
 * `export ... from` re-exports in source order — and answers the first
 * named import of a lexer-INVISIBLE CommonJS export as Node's link-time
 * SyntaxError (the caller compiles the program to that startup crash).
 * ESM modules OUTSIDE the instantiate graph (reached only through
 * require() of an ES module from CommonJS) instantiate mid-evaluation in
 * Node, where the SyntaxError interleaves with output already produced —
 * not modeled: those get a pointed fence instead. */
export function cjsNamedImportLinkCheck(
  program: ts.Program,
  entry: ts.SourceFile,
  moduleOrder: ts.SourceFile[],
  diags: ScrDiagnostic[],
): LinkCheck {
  const lexMemo = new Map<ts.SourceFile, Set<string>>();
  const checker = program.getTypeChecker();
  const isRelative = isRelativeSpecifier;
  // Relative specifiers resolve as ever; PROJECT imports (#alias/self-name
  // — the same package.json-mediated edges preflight admits) join them so
  // a named import THROUGH one of a CommonJS module keeps Node's lexer
  // check. Builtin/npm targets contribute nothing here — except opted-in
  // --npm-static packages, whose CJS entries face Node's lexer exactly
  // like program CJS files (their JS IS the program now).
  const resolveEdge = (
    from: ts.SourceFile,
    spec: string,
    kind: "import" | "require" = "import",
  ): ts.SourceFile | null => {
    if (isRelative(spec)) return resolveImport7(program, from, spec);
    const npmStatic = npmStaticDepSf7(program, from, spec, kind);
    if (npmStatic !== null) return npmStatic;
    const p = resolveProjectImport(from.fileName, spec, kind);
    return p !== null ? (program.getSourceFile(p) ?? null) : null;
  };
  // Reexport targets union in only when they resolve to CommonJS program
  // files (Node's cjsPreparseModuleExports rule) — a reexport is a
  // require() inside the CJS module, so it resolves with require's
  // conditions.
  const resolveCjsDep = (from: ts.SourceFile, spec: string): ts.SourceFile | null => {
    const dep = resolveEdge(from, spec, "require");
    return dep !== null && isCjsJsFile7(dep) ? dep : null;
  };
  const visible = (dep: ts.SourceFile | string, name: string): boolean =>
    // R2 (SEMANTICS.md S129): a stub builtin links against the export names
    // Node's own namespace for it has (generated from the oracle).
    typeof dep === "string" ? (STUB_BUILTIN_EXPORTS[dep]?.includes(name) ?? true) :
    // `default` is the module.exports binding itself — always provided; a
    // JSON module provides nothing else.
    dep.fileName.endsWith(".json") ? name === "default" :
    // (cjs-lexer/lex.ts lexes SOURCE TEXT — only strings cross into the
    // typescript5 island; the SourceFile is just the memo/resolve handle.)
    name === "default" || cjsLexerVisibleNames(dep, (d) => d.text, resolveCjsDep, lexMemo).has(name);

  /** The statement's resolved LOCAL CommonJS dependency, when it is an
   * import/re-export from one. */
  const cjsDepOf = (sf: ts.SourceFile, spec: string): ts.SourceFile | null => {
    const dep = resolveEdge(sf, spec);
    return dep !== null && isCjsJsFile7(dep) ? dep : null;
  };

  /** The first lexer-invisible CJS name request of ONE module, in V8's
   * check order: all regular named imports sorted by local binding name,
   * then `export { x } from` elements in source order. */
  /** --npm-static: true (and the package reported an offender) when the
   * import statement at (sf, spec) went through a CJS-first WRAPPER
   * substitution. Node links such an import against the wrapper, whose
   * names are destructured off the CJS module at evaluation — no lexer
   * involved — so a wrapper name the CJS lexer cannot see is NOT Node's
   * SyntaxError: the substitution cannot honor it, and the package is an
   * offender instead of a fabricated startup crash. */
  const invisibleThroughWrapper = (sf: ts.SourceFile, spec: string, name: string): boolean => {
    if (isRelative(spec) || spec.startsWith("#") || spec.startsWith("node:")) return false;
    const npm = resolveNpmImport7(sf.fileName, spec);
    if (npm?.viaWrapper === undefined || !isNpmStaticPackage(npm.packageName)) return false;
    reportNpmStaticOffender(
      npm.packageName,
      `its ESM entry '${npm.viaWrapper.wrapper}' is a named-export wrapper over its CommonJS entry, and the wrapper's '${name}' is not visible to Node's CommonJS export lexer in that entry (the static compile links only the CommonJS entry's lexer-visible names)`,
    );
    return true;
  };
  // The link-checked targets: CommonJS modules (their lexer-built facade),
  // JSON modules (a default export only), and program ES modules (an
  // export type stripping erases is not in the record).
  const linkDepOf = (sf: ts.SourceFile, spec: string): ts.SourceFile | string | null => {
    const stub = stubBuiltinModuleOf(spec);
    if (stub !== null) return Object.hasOwn(STUB_BUILTIN_EXPORTS, stub) ? stub : null;
    const dep = resolveEdge(sf, spec);
    return dep !== null && (isCjsJsFile7(dep) || dep.fileName.endsWith(".json") || isStrippedEsmSource(dep)) ? dep : null;
  };
  const isStrippedTarget = (dep: ts.SourceFile | string): boolean => typeof dep !== "string" && isStrippedEsmSource(dep);
  const linksPastBlock = (from: ts.SourceFile, spec: ts.Expression, name: string): boolean =>
    linksForCertain(from, spec, name, {
      // Of a package, Node may load another file (invisibleThroughWrapper).
      follow: (at, to) => (npmStaticDepSf7(program, at, to) === null ? resolveEdge(at, to) : null),
      facadeHas: visible,
    });
  /** The first import of a name whose declaration is erased and which the
   * module has all the same: the error for it is taken back. */
  let past = null as BadCjsImport | null;
  // `binding`: the import's local name, or the re-export's exported name
  // (either resolves to the target's export, or to a `declare module` block's
  // declaration of it, which says nothing of what the target exports).
  const provides = (sf: ts.SourceFile, spec: ts.StringLiteral, dep: ts.SourceFile | string, nameNode: ts.Node, name: string, binding: ts.Node): boolean => {
    if (typeof dep === "string" || !isStrippedEsmSource(dep)) return visible(dep, name);
    if (!namesErasedExport(checker, binding)) return true;
    if (!linksPastBlock(sf, spec, name)) return false;
    past ??= { exportName: name, spec: spec.text, nameNode, sf, stripped: true };
    return true;
  };
  /** Does every import and re-export of a name in `sf` link for certain? */
  const allLink = (sf: ts.SourceFile): boolean =>
    sf.statements.every((stmt) => {
      if (ts.isImportDeclaration(stmt)) {
        const clause = stmt.importClause;
        if (clause === undefined || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
        const names = clause.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : [];
        return (clause.name === undefined || linksPastBlock(sf, stmt.moduleSpecifier, "default")) &&
          names.every((e) => e.isTypeOnly || linksPastBlock(sf, stmt.moduleSpecifier, (e.propertyName ?? e.name).text));
      }
      if (!ts.isExportDeclaration(stmt) || stmt.isTypeOnly || stmt.moduleSpecifier === undefined) return true;
      const from = stmt.moduleSpecifier;
      const names = stmt.exportClause !== undefined && ts.isNamedExports(stmt.exportClause) ? stmt.exportClause.elements : [];
      return names.every((e) => e.isTypeOnly || linksPastBlock(sf, from, (e.propertyName ?? e.name).text));
    });
  /** Does Node parse `sf`? Its early errors, a `@ts-ignore` may hide. */
  const parses = (sf: ts.SourceFile): boolean =>
    sf.isDeclarationFile || sf.fileName.endsWith(".json") || parsesInNode(sf.fileName, sf.text, isNodeEsmFile7(sf));
  const firstInvisibleOf = (sf: ts.SourceFile): BadCjsImport | null => {
    const entries: { local: string; exportName: string; nameNode: ts.Node; binding: ts.Node; spec: ts.StringLiteral; dep: ts.SourceFile | string }[] = [];
    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt) || stmt.moduleSpecifier === undefined || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
      const clause = stmt.importClause;
      if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
      const spec = stmt.moduleSpecifier;
      const dep = linkDepOf(sf, spec.text);
      if (dep === null) continue;
      // A default import requests `default`: always provided by a CommonJS
      // or JSON module, and by a stripped module unless erased
      // (`export default interface`).
      if (clause.name !== undefined && isStrippedTarget(dep)) {
        entries.push({ local: clause.name.text, exportName: "default", nameNode: clause.name, binding: clause.name, spec, dep });
      }
      if (!clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) continue;
      for (const e of clause.namedBindings.elements) {
        if (e.isTypeOnly) continue;
        const nameNode = e.propertyName ?? e.name;
        entries.push({ local: e.name.text, exportName: nameNode.text, nameNode, binding: e.name, spec, dep });
      }
    }
    entries.sort((a, b) => (a.local < b.local ? -1 : a.local > b.local ? 1 : 0));
    for (const e of entries) {
      if (!provides(sf, e.spec, e.dep, e.nameNode, e.exportName, e.binding)) {
        if (!isStrippedTarget(e.dep) && invisibleThroughWrapper(sf, e.spec.text, e.exportName)) continue;
        return { exportName: e.exportName, spec: e.spec.text, nameNode: e.nameNode, sf, stripped: isStrippedTarget(e.dep) };
      }
    }
    for (const stmt of sf.statements) {
      if (!ts.isExportDeclaration(stmt) || stmt.isTypeOnly) continue;
      if (stmt.moduleSpecifier === undefined || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
      if (!stmt.exportClause || !ts.isNamedExports(stmt.exportClause)) continue;
      const spec = stmt.moduleSpecifier;
      const dep = linkDepOf(sf, spec.text);
      if (dep === null) continue;
      for (const e of stmt.exportClause.elements) {
        if (e.isTypeOnly) continue;
        const nameNode = e.propertyName ?? e.name;
        if (!provides(sf, spec, dep, nameNode, nameNode.text, e.name)) {
          if (!isStrippedTarget(dep) && invisibleThroughWrapper(sf, spec.text, nameNode.text)) continue;
          return { exportName: nameNode.text, spec: spec.text, nameNode, sf, stripped: isStrippedTarget(dep) };
        }
      }
    }
    return null;
  };

  // The instantiate graph: from an ESM entry, every import/re-export
  // request in source order, recursing into ESM dependencies only (CJS
  // and JSON modules are leaves — their own requires never join V8's
  // linking). A CommonJS ENTRY has no instantiate phase at all.
  const visited = new Set<ts.SourceFile>();
  const dfs = (sf: ts.SourceFile): BadCjsImport | null => {
    if (visited.has(sf)) return null;
    visited.add(sf);
    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt) && !(ts.isExportDeclaration(stmt) && !stmt.isTypeOnly)) continue;
      if (ts.isImportDeclaration(stmt) && stmt.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
      const specNode = stmt.moduleSpecifier;
      if (specNode === undefined || !ts.isStringLiteral(specNode)) continue;
      const spec = specNode.text;
      const dep = resolveEdge(sf, spec);
      if (dep === null || dep.fileName.endsWith(".json") || !isNodeEsmFile7(dep)) continue;
      const bad = dfs(dep);
      if (bad !== null) return bad;
    }
    return firstInvisibleOf(sf);
  };
  let bad = isNodeEsmFile7(entry) ? dfs(entry) : null;
  // An error taken back uncovers what this check does not look at, such as a
  // name that a JavaScript module lacks, or two `export default` under a
  // `@ts-ignore`: Node refuses that program too. So the error stands unless all
  // of the graph links, and every module Node loads parses.
  if (bad === null && past !== null && !([...visited].every(allLink) && [...visited, ...moduleOrder].every(parses))) bad = past;

  // ESM modules only require() reaches: same invisibility, but Node's
  // SyntaxError fires mid-evaluation at the require — a pointed fence
  // instead of a mismodeled crash position.
  const fence = (b: BadCjsImport, what: string): void => {
    diags.push(unsupportedDiag("SC1013", locOf7(b.nameNode), `a named import of ${what}`));
  };
  const lacks = (b: BadCjsImport): string =>
    `'${b.exportName}', which the '${b.spec}' module does not export, reached through require() of an ES module (Node throws its SyntaxError mid-evaluation at that require)`;
  const required = moduleOrder.filter((sf) => isNodeEsmFile7(sf) && !visited.has(sf));
  let fenced = false;
  for (const sf of required) {
    const b = firstInvisibleOf(sf);
    if (b === null) continue;
    fenced = true;
    fence(b, b.stripped || stubBuiltinModuleOf(b.spec) !== null
      ? lacks(b)
      : "a CommonJS export Node's lexer cannot detect, reached through require() of an ES module (Node throws its SyntaxError mid-evaluation at that require; import the CommonJS module's default and read members off it instead)");
  }
  // As above, for what these modules import.
  if (bad === null && !fenced && past !== null && !required.every(allLink)) fence(past, lacks(past));
  if (bad === null) return { crash: null, namesPastBlocks: past !== null };

  // Node's message: V8's generic missing-export SyntaxError, rewritten to
  // the CommonJS hint form only when the failing SPECIFIER STRING is also
  // one of the ENTRY module's own requests and the entry's resolution of
  // it is CommonJS (module_job.js consults the ROOT job's moduleRequests/
  // commonJsDeps — a deep module's failure keeps the generic wording).
  let flavored = false;
  for (const stmt of entry.statements) {
    if (!ts.isImportDeclaration(stmt) && !(ts.isExportDeclaration(stmt) && !stmt.isTypeOnly)) continue;
    if (ts.isImportDeclaration(stmt) && stmt.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    const specNode = stmt.moduleSpecifier;
    if (specNode === undefined || !ts.isStringLiteral(specNode) || specNode.text !== bad.spec) continue;
    if (cjsDepOf(entry, bad.spec) !== null) {
      flavored = true;
      break;
    }
  }
  const loc = locOf7(bad.nameNode);
  if (!flavored) {
    const message = `The requested module '${bad.spec}' does not provide an export named '${bad.exportName}'`;
    return { crash: { message, className: "%SyntaxError", loc }, namesPastBlocks: false };
  }
  // The destructuring hint: Node regexes the failing name's SOURCE LINE
  // for its brace group (greedy, first `{` to last `}` on the line) and
  // swaps ` as ` for `: ` — reproduced byte for byte, quirks included
  // (multi-line import statements simply lose the hint).
  const text = bad.sf.text;
  const pos = bad.nameNode.getStart(bad.sf);
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const lineEnd = text.indexOf("\n", pos);
  let line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
  if (line.endsWith("\r")) line = line.slice(0, -1);
  const braces = /{.*}/.exec(line);
  const destructuring = braces === null ? null : braces[0].replace(/\s+as\s+/g, ": ");
  const message =
    `Named export '${bad.exportName}' not found. The requested module '${bad.spec}' is a CommonJS module, which may not support all module.exports as named exports.\n` +
    "CommonJS modules can always be imported via the default export, for example using:\n\n" +
    `import pkg from '${bad.spec}';\n` +
    (destructuring !== null ? `const ${destructuring} = pkg;\n` : "");
  return { crash: { message, className: "%SyntaxError", loc }, namesPastBlocks: false };
}
