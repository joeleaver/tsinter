/* Preflight: the tsc gate, the import/export form fences, CommonJS require
 * discipline and the module evaluation order, in that order. */

import { hasSuppression, suppressedWriteSites } from "../ts-directives.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { dirname } from "node:path";
import * as ts from "../ts7/adapter.js";
import { isNodeModulesPath } from "../resolve.js";
import { npmStaticPackageOfPath } from "../npm-static.js";
import { ambientDtsPath } from "../shared.js";
import type { LoadResult, StartupCrash } from "./load-result.js";
import { loadProgram7 } from "./load-program.js";
import { starConflictUses, declaredOnlyExportUses } from "./export-uses.js";
import { locOf7 } from "./module-forms.js";
import { clearImportEdgeMemo } from "./import-edge-memo.js";
import { cjsNamedImportLinkCheck } from "./cjs-link-check.js";
import { erasedNamespaceReads, parseRefusals } from "./stripped-exports.js";
import { makeCheckerErrors } from "./checker-errors.js";
import { registerWorkspaceImports } from "./workspace-registration.js";
import { runTscGate, refuseTypeShapingSites } from "./tsc-gate.js";
import { collectModuleEdges } from "./module-edges.js";
import { hasWrittenTypes } from "./written-types.js";
import { evaluationOrder, resolutionCrash } from "./evaluation-order.js";

/** tsc diagnostics (syntax + types), the supported-import fence, and the
 * module evaluation order: fills load.moduleOrder (the SourceFiles
 * themselves — the lowering consumes them directly) and returns the
 * preflight diagnostics. The lowerer runs only on programs that pass. */
export function checkPreflight(load: LoadResult): ScrDiagnostic[] {
  const { diags, moduleOrder, startupCrash } = preflight7(load);
  load.moduleOrder = moduleOrder;
  load.startupCrash = startupCrash;
  return [...diags, ...declaredOnlyExportUses(load), ...starConflictUses(load)];
}

/** The whole TS7-lane lifecycle for one entry: spawn (or share) a tsgo
 * host, build the lowering-world program, run the ported preflight, and
 * dispose EVERYTHING before returning — the CLI process must exit promptly,
 * so no snapshot or tsgo child outlives the call. */
export function checkPreflightTs7(
  entryPath: string,
  sharedHost?: ts.Ts7Host,
): { diags: ScrDiagnostic[]; moduleOrder: string[] } {
  const host = sharedHost ?? new ts.Ts7Host({ cwd: dirname(entryPath) });
  try {
    const load = loadProgram7(host, entryPath);
    try {
      const { diags, moduleOrder } = preflight7(load);
      return { diags, moduleOrder: moduleOrder.map((sf) => sf.fileName) };
    } finally {
      load.disposeAll();
    }
  } finally {
    if (!sharedHost) host.close();
    clearImportEdgeMemo();
  }
}

interface Preflight {
  diags: ScrDiagnostic[];
  moduleOrder: ts.SourceFile[];
  startupCrash: StartupCrash | null;
}

/** One pass over the load, and a second one with the other lowering program
 * (LoadResult.packageChecks.typedByWrites, which `load` then holds) when the
 * first is refused with SC0006: its error may come from noImplicitAny being
 * off, not from the package. The second is held to the same rule, so an
 * error the declaration order makes still refuses. Only refused builds get
 * there, these and the ones refused later (preflightWrittenTypes): every
 * other program lowers from the first one, since arrays and variables without
 * a type compile differently from the second, and some that build today would
 * not. */
function preflight7(load: LoadResult): Preflight {
  const first = preflightOnce(load);
  const typedByWrites = load.packageChecks?.typedByWrites;
  if (typedByWrites === undefined || !first.diags.some((d) => d.code === "SC0006")) return first;
  takeTypedByWrites(load, typedByWrites);
  return preflightOnce(load);
}

function takeTypedByWrites(load: LoadResult, typedByWrites: () => Partial<LoadResult>): void {
  Object.assign(load, typedByWrites());
  load.packageChecks!.typedByWrites = undefined;
}

/** Can a load that passed preflight be lowered from the other program too,
 * and does that one type some variable differently? */
export function mayHaveWrittenTypes(load: LoadResult): boolean {
  return load.packageChecks?.typedByWrites !== undefined && hasWrittenTypes(load.program);
}

/** Preflight again, with the lowering program that has noImplicitAny on in
 * the load. It is for a build refused without it, so any error that program
 * alone has refuses. */
export function preflightWrittenTypes(load: LoadResult): ScrDiagnostic[] {
  const pkg = load.packageChecks!;
  takeTypedByWrites(load, pkg.typedByWrites!);
  pkg.strict = true;
  return checkPreflight(load);
}

function preflightOnce(load: LoadResult): Preflight {
  const { program, entry } = load;
  const diags: ScrDiagnostic[] = [...load.configDiags];
  registerWorkspaceImports(program);

  const checkerErrors = makeCheckerErrors(entry);
  const { islandJsFile } = checkerErrors;
  const shapingSites = runTscGate(load, checkerErrors, diags);

  const ambient = ambientDtsPath();
  // node_modules JS that no --npm-static opt-in claims is NOT program
  // source even when maxNodeModuleJsDepth pulled it into the checker's
  // program (see checker-errors.ts nodeModulesJsSuppressed): its execution home is the
  // island, so preflight's statement walks skip it — no import fences, no
  // module edges, no statement counts from files the lowering never lowers.
  const userFiles = program
    .getSourceFiles()
    .filter(
      (sf) =>
        sf.fileName !== ambient &&
        !sf.isDeclarationFile &&
        !sf.fileName.endsWith(".json") &&
        (!isNodeModulesPath(sf.fileName) || npmStaticPackageOfPath(sf.fileName) !== null) &&
        // Workspace-linked shipped JS (see islandJsFile): its execution
        // home is the island exactly like node_modules JS, so no import
        // fences, no module edges, no statement counts from it. Its .ts
        // files (a workspace package imported bare AND reached relatively)
        // stay program source — only the island-bound JS steps out.
        !islandJsFile(sf.fileName),
    );

  // docs/design/ts-directives.md: in a file whose TypeScript errors a
  // directive can suppress, the writes Node rejects that a suppressed
  // error would otherwise let through (a const binding, a read-only value)
  // refuse by name at the site.
  {
    const holeChecker = program.getTypeChecker();
    for (const sf of userFiles) {
      if (!hasSuppression(sf)) continue;
      for (const site of suppressedWriteSites(sf, holeChecker)) {
        diags.push(unsupportedDiag("SC1090", locOf7(site.node), site.feature));
      }
    }
  }

  // A namespace import's member read of an export type stripping erases
  // (Node's undefined) refuses by name (stripped-exports.ts).
  diags.push(...erasedNamespaceReads(program.getTypeChecker(), userFiles));

  const moduleEdges = collectModuleEdges(program, userFiles, diags);
  // A module whose local export names a binding type stripping erases is
  // V8's parse-time SyntaxError, in the resolution walk's order.
  parseRefusals(program.getTypeChecker(), entry, userFiles, moduleEdges.refusals);
  const order = evaluationOrder(program, entry, moduleEdges, diags);
  refuseTypeShapingSites(load, checkerErrors, shapingSites, order, diags);
  const resolveCrash = resolutionCrash(entry, moduleEdges, diags);

  const linkCrash = resolveCrash !== null ? null : cjsNamedImportLinkCheck(program, entry, order, diags);

  return { diags, moduleOrder: order, startupCrash: resolveCrash ?? linkCrash };
}
