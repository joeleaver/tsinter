/* The tsc gate, and the per-package type-shaping check (SEMANTICS.md S136)
 * that rides its errors. */

import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { packageTypingDiag } from "../../diagnostics/registry/process.js";
import { resolve } from "node:path";
import * as ts from "../ts7/adapter.js";
import { appendDynamicImportModules } from "../lowering/modules/files.js";
import { typeShapingDiffers } from "../package-options.js";
import type { CheckWorld, LoadResult } from "./load-result.js";
import type { CheckerErrors } from "./checker-errors.js";

/** One option set's errors, and whether files were checked again in the
 * order their own tsconfig lists the declarations.
 *
 * Overloads and merged interfaces declared across files resolve by load
 * order, and the world loads its own files first. So files with errors there
 * are checked again in the order their tsconfig gives tsc, and that answer
 * stands. A file clean in the first order is not asked again: what compiled
 * keeps compiling. */
function worldErrors(
  world: CheckWorld,
  configOf: (file: string | undefined) => string | null,
  errorsOf: CheckerErrors["errorsOf"],
): { errors: ts.Diagnostic[]; checkedAgain: boolean } {
  const first = errorsOf(world.program).filter((d) => world.owns(d.fileName));
  const errors: ts.Diagnostic[] = [];
  let checkedAgain = false;
  for (const config of new Set(first.map((d) => configOf(d.fileName)))) {
    const under = (d: ts.Diagnostic): boolean => world.owns(d.fileName) && configOf(d.fileName) === config;
    const before = first.filter(under);
    const again = config === null ? null : world.inOrderOf(config);
    errors.push(...(again === null ? before : errorsOf(again).filter(under)));
    checkedAgain ||= again !== null;
  }
  return { errors, checkedAgain };
}

/** "Cannot find name / namespace / module", with the hints about a missing
 * library or types package. The declaration order never makes one, as both orders load the same files:
 * the lowering program lacks what a file's own `types` or lib gives, as it
 * may in a project no file of which was checked again. */
const NAME_MISSING: ReadonlySet<number> = new Set([
  2304, 2307, 2503, 2552, 2580, 2581, 2582, 2583, 2584, 2591, 2592, 2593, 2792, 2833, 2867, 2868, 7016,
]);

const siteOf = (d: ts.Diagnostic): string => `${d.fileName}:${d.pos}`;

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
  // Once files were checked again in their own tsconfig's declaration order,
  // so does every such error but a missing name, in any file: the lowering
  // program loads the declarations in the entry's order, and what that
  // changes may show at another place than the first check's error did. And
  // so it is for a build refused before (packageChecks.strict): it has nothing
  // that compiled to keep.
  const shapingSites: ts.Diagnostic[] = [];
  const pkg = load.packageChecks;
  if (pkg !== undefined) {
    const own = new Set<string>();
    let checkedAgain = pkg.strict === true;
    for (const w of pkg.worlds()) {
      const world = worldErrors(w, pkg.configOf, errorsOf);
      checkedAgain ||= world.checkedAgain;
      for (const d of world.errors) {
        own.add(siteOf(d));
        diags.push(toPassthrough(d));
      }
    }
    for (const d of tscErrors) {
      if (d.fileName === undefined || own.has(siteOf(d))) continue;
      if ((checkedAgain && !NAME_MISSING.has(d.code)) || typeShapingDiffers(pkg.setOf(d.fileName), pkg.loweringSet)) shapingSites.push(d);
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
