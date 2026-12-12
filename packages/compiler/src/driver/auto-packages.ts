/* Which npm packages --npm-static=auto compiles. */

import { npmStaticIneligibleReason, npmStaticPackageOfPath, runtimeOfTypesTwin } from "../frontend/npm-static.js";
import {
  canonicalBuiltinModule,
  isNodeTypesPath,
  requiresOf,
  resolveNpmImport,
  type LoadResult,
} from "../frontend/program.js";
import { resolveBareModule } from "../frontend/resolve.js";
import { isJsSourceFileName, isRelativeSpecifier, npmPackageNameOf } from "../frontend/shared.js";
import type { NpmStaticStatus } from "../coverage/report.js";

/** --npm-static=auto: one throwaway load finds every bare npm import the
 * program's own modules make, then the eligibility heuristics
 * (npm-static.ts) pick the packages whose shipped JS is worth attempting.
 * Rejected candidates report their reason so the coverage output says why
 * auto skipped them. Mode "deps" is auto's transitive pass over the
 * opted-in packages' own files; `judged` dedups across its iterations. */
export function detectAutoPackages(
  load: LoadResult,
  statuses: NpmStaticStatus[],
  mode: "auto" | "deps" = "auto",
  judged?: Set<string>,
  wasmGc = false,
): string[] {
  // package → the resolved types file AND the file whose import found it:
  // the runtime-JS probe below must resolve from the SAME importing file,
  // or a package visible only to a nested package.json realm (a pnpm
  // monorepo's packages/*/node_modules, unreachable from the entry's own
  // walk-up) answers "no runtime JS" for perfectly ordinary installs.
  const seen = new Map<string, { typesFile: string; fromFile: string }>();
  for (const sf of [...load.moduleOrder, load.entry]) {
    if (mode === "auto" && sf.fileName.includes("/node_modules/")) continue;
    // Auto's transitive pass (SEMANTICS.md S133 (m)): only the files of a
    // package already opted in, whose own imports Node follows.
    if (mode === "deps" && npmStaticPackageOfPath(sf.fileName) === null) continue;
    const edges: string[] = [];
    for (const stmt of sf.statements) {
      if (ts7IsImportWithStringSpec(stmt)) {
        edges.push((stmt as { moduleSpecifier: { text: string } }).moduleSpecifier.text);
      } else if (mode === "deps") {
        // CJS packages spell their dep edges as top-level requires; the
        // import-statement scan alone would miss every one of them.
        for (const req of requiresOf(stmt)) edges.push(req.spec);
      }
    }
    for (const spec of edges) {
      if (isRelativeSpecifier(spec) || spec.startsWith("node:") || spec.startsWith("#")) continue;
      // Bare builtin names ("fs", "path") are the builtin machinery's
      // business — never npm candidates. Auto keeps its original path (the
      // @types/node answer skips them below), byte-for-byte.
      if (mode !== "auto" && canonicalBuiltinModule(spec) !== null) continue;
      const npm = resolveNpmImport(sf.fileName, spec);
      if (npm !== null && isNodeTypesPath(npm.typesFile)) continue;
      if (npm === null) continue;
      // An import typed by its @types twin (`js-yaml` → @types/js-yaml)
      // is judged as the RUNTIME package it describes: that package's JS
      // is what would compile, and the twin is its declared surface (S133).
      const pkgName = runtimeOfTypesTwin(npm.packageName) ?? npm.packageName;
      if (judged?.has(pkgName)) continue;
      if (!seen.has(pkgName)) seen.set(pkgName, { typesFile: npm.typesFile, fromFile: sf.fileName });
    }
  }
  const chosen: string[] = [];
  for (const [pkg, { typesFile, fromFile }] of seen) {
    judged?.add(pkg);
    const jsEntry = resolveBareModule(fromFile, pkg, "js-only");
    const reason = npmStaticIneligibleReason(
      pkg,
      typesFile,
      jsEntry !== null && isJsSourceFileName(jsEntry.typesFile) ? jsEntry.typesFile : null,
      wasmGc,
    );
    if (reason === null) chosen.push(pkg);
    // (A transitive dependency auto judges ineligible stays where it was —
    // its importer's JS loads it from the island — with no status line of
    // its own: the program never imports it.)
    else if (mode !== "deps") statuses.push({ package: pkg, status: "fallback", detail: `auto: ${reason}` });
  }
  return chosen;
}

/** The opted-in packages in the order the loaded program first evaluates
 * a module of each (load.moduleOrder is Node's evaluation order); packages
 * with no module in the program keep their relative order, last. */
export function byEvaluationOrder(pkgs: readonly string[], load: LoadResult): string[] {
  const first = new Map<string, number>();
  load.moduleOrder.forEach((sf, i) => {
    const pkg = npmPackageNameOf(sf.fileName);
    if (pkg !== null && !first.has(pkg)) first.set(pkg, i);
  });
  const rank = (pk: string): number => first.get(pk) ?? Number.MAX_SAFE_INTEGER;
  return pkgs.map((pk, i) => ({ pk, i })).sort((a, b) => rank(a.pk) - rank(b.pk) || a.i - b.i).map((x) => x.pk);
}

/** Duck-typed import-declaration test (the ts7 AST types stay inside the
 * frontend; this file only needs the specifier text). */
function ts7IsImportWithStringSpec(stmt: unknown): stmt is { moduleSpecifier: { text: string } } {
  const s = stmt as { kind?: unknown; moduleSpecifier?: { text?: unknown } };
  return typeof s.moduleSpecifier?.text === "string";
}
