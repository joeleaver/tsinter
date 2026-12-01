/* Which npm packages --npm-static=auto and library mode compile. */

import type { SrcLoc } from "../ir/nodes.js";
import { npmStaticIneligibleReason, npmStaticPackageOfPath, runtimeOfTypesTwin } from "../frontend/npm-static.js";
import {
  canonicalBuiltinModule,
  isNodeTypesPath,
  locOf,
  requiresOf,
  resolveNpmImport,
  type LoadResult,
} from "../frontend/program.js";
import { resolveBareModule } from "../frontend/resolve.js";
import { isJsSourceFileName, isRelativeSpecifier, npmPackageNameOf } from "../frontend/shared.js";
import type { NpmStaticStatus } from "../coverage/report.js";

/** --npm-static=auto (and library mode's mandatory twin): one throwaway
 * load finds every bare npm import the program's own modules make, then
 * the eligibility heuristics (npm-static.ts) pick the packages whose
 * shipped JS is worth attempting. Rejected candidates report their reason
 * so the coverage output says why auto skipped them.
 *
 * "lib" widens the scan to the STATIC-OR-REFUSE posture (a fallback
 * status is a build-stopping SC4020 there, never an island note):
 *   - opted-in packages' OWN files are scanned too — import statements
 *     and top-level requires alike — so runFrontend's fixpoint loop
 *     judges every bare edge the growing graph exposes (the executable
 *     lane leaves a package's deps to the island; the library lane has
 *     no island);
 *   - a bare specifier no TYPES resolution answers but whose runtime JS
 *     resolves (a package with no own .d.ts) is judged instead of
 *     skipped — it fails the bar by name, not as a generic import fence;
 *   - `judged` dedups across fixpoint iterations and `sites` records
 *     each package's first import site, the SC4020 anchor. */
export function detectAutoPackages(
  load: LoadResult,
  statuses: NpmStaticStatus[],
  mode: "auto" | "lib" | "deps" = "auto",
  judged?: Set<string>,
  sites?: Map<string, SrcLoc>,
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
    const edges: { spec: string; loc: SrcLoc }[] = [];
    for (const stmt of sf.statements) {
      if (ts7IsImportWithStringSpec(stmt)) {
        edges.push({ spec: (stmt as { moduleSpecifier: { text: string } }).moduleSpecifier.text, loc: locOf(stmt) });
      } else if (mode === "lib" || mode === "deps") {
        // CJS packages spell their dep edges as top-level requires; the
        // import-statement scan alone would miss every one of them.
        for (const req of requiresOf(stmt)) edges.push({ spec: req.spec, loc: locOf(req.node) });
      }
    }
    for (const { spec, loc } of edges) {
      if (isRelativeSpecifier(spec) || spec.startsWith("node:") || spec.startsWith("#")) continue;
      // Bare builtin names ("fs", "path") are the builtin machinery's
      // business (and the SC4005 async_free gate's, in library mode) —
      // never npm candidates. Auto keeps its original path (the
      // @types/node answer skips them below), byte-for-byte.
      if (mode !== "auto" && canonicalBuiltinModule(spec) !== null) continue;
      const npm = resolveNpmImport(sf.fileName, spec);
      if (npm !== null && isNodeTypesPath(npm.typesFile)) continue;
      if (npm === null) {
        if (mode !== "lib") continue;
        const js = resolveBareModule(sf.fileName, spec, "js-only");
        if (js === null || judged!.has(js.packageName)) continue;
        judged!.add(js.packageName);
        sites!.set(js.packageName, loc);
        statuses.push({ package: js.packageName, status: "fallback", detail: "it ships no own .d.ts declaration surface" });
        continue;
      }
      // An import typed by its @types twin (`js-yaml` → @types/js-yaml)
      // is judged as the RUNTIME package it describes: that package's JS
      // is what would compile, and the twin is its declared surface (S133).
      const pkgName = runtimeOfTypesTwin(npm.packageName) ?? npm.packageName;
      if (judged?.has(pkgName)) continue;
      if (!seen.has(pkgName)) {
        seen.set(pkgName, { typesFile: npm.typesFile, fromFile: sf.fileName });
        sites?.set(pkgName, loc);
      }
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
      mode !== "lib" && wasmGc,
    );
    if (reason === null) chosen.push(pkg);
    // (A transitive dependency auto judges ineligible stays where it was —
    // its importer's JS loads it from the island — with no status line of
    // its own: the program never imports it.)
    else if (mode !== "deps") statuses.push({ package: pkg, status: "fallback", detail: mode === "lib" ? reason : `auto: ${reason}` });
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
