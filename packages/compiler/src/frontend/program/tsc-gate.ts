/* The tsc gate, and the per-package type-shaping check (SEMANTICS.md S136)
 * that rides its errors. */

import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { packageTypingDiag } from "../../diagnostics/registry/process.js";
import { resolve } from "node:path";
import * as ts from "../ts7/adapter.js";
import { appendDynamicImportModules } from "../lowering/modules/files.js";
import { typeShapingDiffers } from "../package-options.js";
import type { LoadResult } from "./load-result.js";
import type { CheckerErrors } from "./checker-errors.js";

/** Reports the type errors that gate the build, and answers the
 * lowering-program errors refuseTypeShapingSites judges once the module
 * order is known. */
export function runTscGate(load: LoadResult, checkerErrors: CheckerErrors, diags: ScrDiagnostic[]): ts.Diagnostic[] {
  const { program } = load;
  const { errorsOf, toPassthrough } = checkerErrors;
  // The tsc gate, with a second chance: the LOWERING world's checker
  // includes the divergence overrides (JSON.parse(): unknown, the Promise
  // executor shape, ...), which are TIGHTER than the standard lib — a
  // project that typechecks clean under its own tsc can still error here
  // (any-typed JSON.parse results, most commonly). Those errors are OURS,
  // not the project's, so they must not fail preflight: when the lowering
  // world has errors, the PROJECT world (same program without the override
  // declarations) is built and consulted. Clean there → preflight passes
  // and the override-affected sites meet the lowerer's honest fences
  // instead (the SC1100 checked-cast family). Dirty there → the project-
  // world errors are the ones reported: they are reproducible with the
  // project's own tsc, which is what "fix type errors first" asks for.
  const tscErrors = errorsOf(program);
  // Per-package checking (SEMANTICS.md S136): a mixed project's files are
  // gated by their own set's program, always (the lowering program's
  // relaxed knobs would let a package's own errors through). A lowering-
  // program error in a file whose TYPE-SHAPING knobs differ from the
  // lowering's marks a site whose static types do not hold: it refuses by
  // name if Node evaluates that file (checked after the module order).
  const shapingSites: ts.Diagnostic[] = [];
  const pkg = load.packageChecks;
  if (pkg !== undefined) {
    const own = new Set<string>();
    for (const w of pkg.worlds()) {
      for (const d of errorsOf(w.program)) {
        if (!w.owns(d.fileName)) continue;
        own.add(`${d.fileName}:${d.pos}`);
        diags.push(toPassthrough(d));
      }
    }
    for (const d of tscErrors) {
      if (d.fileName === undefined || own.has(`${d.fileName}:${d.pos}`)) continue;
      if (typeShapingDiffers(pkg.setOf(d.fileName), pkg.loweringSet)) shapingSites.push(d);
    }
  } else if (tscErrors.length > 0) {
    for (const d of errorsOf(load.projectWorld())) diags.push(toPassthrough(d));
  }
  return shapingSites;
}

export function refuseTypeShapingSites(
  load: LoadResult,
  checkerErrors: CheckerErrors,
  shapingSites: readonly ts.Diagnostic[],
  order: readonly ts.SourceFile[],
  diags: ScrDiagnostic[],
): void {
  const { program } = load;
  const { errorsOf, toPassthrough } = checkerErrors;
  // S136's type-shaping sites, in files Node evaluates (a file reached only
  // through type imports never runs, so its lowering-program errors are the
  // checker's business alone).
  if (shapingSites.length > 0) {
    // Modules reached only through import() evaluate too (--dynamic builds
    // append them to the order in the lowering; the same walk here).
    const reached = [...order];
    appendDynamicImportModules(program, reached, () => {});
    const evaluated = new Set(reached.map((sf) => resolve(sf.fileName)));
    // An error the PROJECT world (no override declarations) does not
    // report is scriptc's own tighter lib's, not the package's typing:
    // those sites keep the checked-cast fences, as in a single-set project.
    const projectErrs = new Set(
      errorsOf(load.projectWorld()).map((d) => `${d.fileName}:${d.pos}:${d.code}`),
    );
    for (const d of shapingSites) {
      if (!evaluated.has(resolve(d.fileName!))) continue;
      if (!projectErrs.has(`${d.fileName}:${d.pos}:${d.code}`)) continue;
      diags.push(packageTypingDiag(toPassthrough(d)));
    }
  }
}
