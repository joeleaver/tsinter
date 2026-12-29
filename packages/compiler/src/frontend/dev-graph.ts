/* The checker's half of dev-runner resolution (SEMANTICS.md S130).
 *
 * Preflight resolves every import edge with scriptc's own resolver
 * (resolve.ts), which consults dev-resolve.ts per importing file. The tsgo
 * checker has ONE module resolution per program, so it cannot follow a
 * per-file tsconfig "paths" lookup or the workspace dist → src mapping by
 * itself. Before the program is created, this module walks the program's
 * source graph from its roots — relative edges, package.json-mediated
 * project edges and dev-runner edges, never into node_modules — and turns
 * every dev-runner answer into an EXACT-specifier tsconfig "paths" entry
 * (absolute target) for the checker. Both worlds then answer the same file
 * for every such specifier.
 *
 * A specifier exact paths cannot express is a CONFLICT: two importers
 * resolving it to different files (two packages' tsconfigs mapping "@/*"
 * to their own directories, both used with the same text), or one importer
 * resolving it through a dev-runner rule while another resolves it through
 * Node or not at all. Conflicts get no entry and refuse by name (SC1010) at
 * every import site involved: the checker would type one of them against
 * the wrong module, which is never a silent outcome here.
 *
 * One importer is no part of a conflict: a use that is types only, in a file
 * for which the name leads nowhere, where a declaration file of the program
 * has a `declare module "x"` block for it. The checker takes the block for
 * every importer, that one too, as tsc does, and nothing loads for it. Where
 * the program ends with an error at startup, it is a conflict still
 * (driver/frontend.ts).
 *
 * The scan parses with typescript5 (createSourceFile, no checker), memoized
 * per path on the compile's source world (world/world-cache.ts). */

import { dirname, resolve } from "node:path";
import ts5 from "typescript5";
import { devResolve, leadsNowhere } from "./dev-resolve.js";
import { isNodeModulesPath, resolveProjectImport, resolveRelativeModule } from "./resolve.js";
import { currentWorld } from "./world/source-world.js";
import { WorldMap } from "./world/world-cache.js";

interface SpecUse {
  spec: string;
  kind: "import" | "require";
  start: number;
  end: number;
  /** A type-only use (`import type`, `export type`, an `import("x")`
   * type): no JS is loaded for it. An all-inline-`type` specifier list
   * (`import { type X } from "m"`) still LOADS the module under Node. */
  typeOnly: boolean;
}

/** Each file's specifier uses, scanned once per compile (the world's view
 * of a file does not change while a compile runs). */
const usesCache = new WorldMap<string, SpecUse[]>();

function scriptKindOf(file: string): ts5.ScriptKind {
  if (/\.(tsx)$/.test(file)) return ts5.ScriptKind.TSX;
  if (/\.(jsx)$/.test(file)) return ts5.ScriptKind.JSX;
  if (/\.(js|mjs|cjs)$/.test(file)) return ts5.ScriptKind.JS;
  return ts5.ScriptKind.TS;
}

/** Every module specifier a file names: import/export declarations (type-
 * only ones too — the checker resolves them), `import x = require()`,
 * import() and require() calls with a literal, and `import("x")` types. */
function specifierUsesOf(file: string): SpecUse[] {
  const hit = usesCache.get(file);
  if (hit !== undefined) return hit;
  let text: string;
  const world = currentWorld();
  try {
    text = world.readText(file);
  } catch {
    return [];
  }
  const sf = ts5.createSourceFile(file, text, ts5.ScriptTarget.Latest, true, scriptKindOf(file));
  const uses: SpecUse[] = [];
  const push = (lit: ts5.Node & { text: string }, kind: "import" | "require", typeOnly = false): void => {
    uses.push({ spec: lit.text, kind, start: lit.getStart(sf), end: lit.getEnd(), typeOnly });
  };
  // Only `import type` / `export type` erase the statement; inline `type`
  // specifiers leave an import Node still evaluates.
  const importTypeOnly = (n: ts5.ImportDeclaration | ts5.ExportDeclaration): boolean =>
    ts5.isExportDeclaration(n) ? n.isTypeOnly : n.importClause?.isTypeOnly === true;
  const visit = (n: ts5.Node): void => {
    if ((ts5.isImportDeclaration(n) || ts5.isExportDeclaration(n)) && n.moduleSpecifier !== undefined && ts5.isStringLiteral(n.moduleSpecifier)) {
      push(n.moduleSpecifier, "import", importTypeOnly(n));
    } else if (ts5.isImportEqualsDeclaration(n) && ts5.isExternalModuleReference(n.moduleReference) && ts5.isStringLiteral(n.moduleReference.expression)) {
      push(n.moduleReference.expression, "require");
    } else if (ts5.isCallExpression(n)) {
      const arg = n.arguments[0];
      if (arg !== undefined && ts5.isStringLiteralLike(arg)) {
        if (n.expression.kind === ts5.SyntaxKind.ImportKeyword) push(arg, "import");
        else if (ts5.isIdentifier(n.expression) && n.expression.text === "require" && n.arguments.length === 1) push(arg, "require");
      }
    } else if (ts5.isImportTypeNode(n) && ts5.isLiteralTypeNode(n.argument) && ts5.isStringLiteral(n.argument.literal)) {
      push(n.argument.literal, "import", true);
    }
  };
  // An explicit stack, never recursion: a long binary chain (a corpus
  // program's generated expression) nests deeper than the JS stack. Children
  // go on in reverse, so the walk stays in source order.
  const stack: ts5.Node[] = [sf];
  while (stack.length > 0) {
    const n = stack.pop()!;
    visit(n);
    const kids: ts5.Node[] = [];
    ts5.forEachChild(n, (c) => {
      kids.push(c);
    });
    for (let k = kids.length - 1; k >= 0; k--) stack.push(kids[k]!);
  }
  usesCache.set(file, uses);
  return uses;
}

/** Is there a `declare module "spec"` block in a declaration file, no module,
 * that is one of `files` or that a `/// <reference path>` leads to from one? */
function hasBlockFor(spec: string, files: Iterable<string>): boolean {
  // The set grows while it is walked.
  const all = new Set(files);
  for (const file of all) {
    let text: string;
    try {
      text = currentWorld().readText(file);
    } catch {
      continue;
    }
    const sf = ts5.createSourceFile(file, text, ts5.ScriptTarget.Latest, false, scriptKindOf(file));
    if (sf.isDeclarationFile && !ts5.isExternalModule(sf) &&
      sf.statements.some((s) => ts5.isModuleDeclaration(s) && ts5.isStringLiteral(s.name) && s.name.text === spec)) return true;
    for (const r of sf.referencedFiles) all.add(resolve(dirname(file), r.fileName));
  }
  return false;
}

export interface DevGraphConflict {
  spec: string;
  /** Every import site of the specifier in the scanned graph, with its
   * answer: a file, "node" (plain Node resolves it) or null (nothing). */
  sites: DevGraphSite[];
}
interface DevGraphSite { file: string; start: number; end: number; answer: string | null | "node" }

export interface DevGraph {
  /** Exact-specifier tsconfig "paths" for the checker (absolute targets). */
  paths: Record<string, string[]>;
  conflicts: DevGraphConflict[];
  /** The specifiers of `paths` that are no conflict only because such uses
   * are left out. */
  lifted: DevGraphConflict[];
  /** Every source file the walk reached (absolute; node_modules excluded). */
  files: string[];
  /** Every non-relative specifier the reached files name (type-only uses
   * included), with the first file naming it — the npm subpaths a program
   * imports (SEMANTICS.md S133 (f)). */
  bareSpecs: Map<string, string>;
  /** Every site naming each non-relative specifier, with its syntax
   * (`import` — static or dynamic — or `require`): the declared-surface
   * view of a dual package resolves from these (SEMANTICS.md S133 (j)). */
  bareSites: Map<string, { file: string; kind: "import" | "require"; typeOnly: boolean }[]>;
}

/** Walks the source graph from `roots` (see the header) and answers the
 * checker's paths and the conflicts. Empty when no edge needs a dev-runner
 * rule — the common case, and every single-package program. */
export function scanDevGraph(roots: readonly string[]): DevGraph {
  const seen = new Set<string>();
  const queue: string[] = [];
  const enqueue = (f: string | null): void => {
    if (f === null || seen.has(f) || isNodeModulesPath(f) || f.endsWith(".json")) return;
    seen.add(f);
    queue.push(f);
  };
  for (const r of roots) enqueue(r);
  const bySpec = new Map<string, DevGraphConflict["sites"]>();
  const bareSites = new Map<string, { file: string; kind: "import" | "require"; typeOnly: boolean }[]>();
  const devSpecs = new Set<string>();
  /** The sites that ask for types only, and that no file or alias answers. */
  const typesOnly = new Set<DevGraphSite>();
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const u of specifierUsesOf(file)) {
      const { spec } = u;
      if (spec === "" || spec.startsWith("node:")) continue;
      if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") {
        enqueue(resolveRelativeModule(file, spec));
        continue;
      }
      let bs = bareSites.get(spec);
      if (bs === undefined) bareSites.set(spec, (bs = []));
      bs.push({ file, kind: u.kind, typeOnly: u.typeOnly });
      const dev = devResolve(file, spec, u.kind);
      let sites = bySpec.get(spec);
      if (sites === undefined) bySpec.set(spec, (sites = []));
      if (dev !== null) {
        devSpecs.add(spec);
        sites.push({ file, start: u.start, end: u.end, answer: dev.file });
        enqueue(dev.file);
        continue;
      }
      const proj = resolveProjectImport(file, spec, u.kind);
      if (proj !== null) enqueue(proj);
      const site = { file, start: u.start, end: u.end, answer: proj ?? "node" };
      sites.push(site);
      if (proj === null && u.typeOnly) typesOnly.add(site);
    }
  }
  const paths: Record<string, string[]> = {};
  const conflicts: DevGraphConflict[] = [];
  const lifted: DevGraphConflict[] = [];
  for (const spec of devSpecs) {
    const sites = bySpec.get(spec)!;
    const nowhere = new Set(sites.some((s) => typesOnly.has(s)) && hasBlockFor(spec, seen)
      ? sites.filter((s) => typesOnly.has(s) && leadsNowhere(s.file, spec)) : []);
    const answers = new Set(sites.filter((s) => !nowhere.has(s)).map((s) => s.answer));
    const [only] = answers;
    if (answers.size === 1 && typeof only === "string" && only !== "node") {
      paths[spec] = [only];
      if (nowhere.size > 0) lifted.push({ spec, sites });
    } else conflicts.push({ spec, sites });
  }
  const bareSpecs = new Map<string, string>();
  for (const [spec, sites] of bySpec) bareSpecs.set(spec, sites[0]!.file);
  return { paths, conflicts, lifted, files: [...seen], bareSpecs, bareSites };
}
