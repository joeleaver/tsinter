/* The workspace-linked packages the program's import edges name: preflight
 * registers them before the tsc gate runs. */

import { dirname } from "node:path";
import * as ts from "../ts7/adapter.js";
import { resolveBareModule } from "../resolve.js";
import { devResolve } from "../dev-resolve.js";
import { isRelativeSpecifier, registerWorkspacePackage, SUPPORTED_NODE_MODULES } from "../shared.js";
import { importEdgeSpecs } from "./import-edge-memo.js";

export function registerWorkspaceImports(program: ts.Program): void {
  // Workspace-linked packages register BEFORE the tsc gate. Their files
  // live at realpaths OUTSIDE node_modules (the monorepo-tool symlink
  // shape), so nothing path-shaped marks them as npm surface — yet their
  // shipped JS is the identical foreign-tsconfig story as node_modules JS
  // (the island executes it under --dynamic; the author's own build
  // checked it, the program's author cannot fix it). The lazy
  // registration inside the import-fence walk (import-targets.ts) runs AFTER errorsOf,
  // too late for the gate, so one pass over the program's import edges
  // registers them up front: every bare specifier any program file loads —
  // import/export declarations, dynamic import("literal") (tsgo chases
  // those into the program too; a CLI reaches its workspace sibling exactly
  // that way), require("literal") — resolved with the own resolver,
  // workspace answers recorded.
  const supportedBuiltins = new Set<string>(SUPPORTED_NODE_MODULES);
  const probed = new Set<string>();
  const probe = (fromFile: string, spec: string): void => {
    if (
      isRelativeSpecifier(spec) ||
      spec.startsWith("#") ||
      spec.startsWith("node:") ||
      supportedBuiltins.has(spec)
    ) {
      return;
    }
    const key = `${dirname(fromFile)} ${spec}`;
    if (probed.has(key)) return;
    probed.add(key);
    // A dev-runner answer is program source (S130), not workspace npm
    // surface: its package must not register.
    if (devResolve(fromFile, spec) !== null) return;
    const r = resolveBareModule(fromFile, spec);
    if (r !== null && r.workspaceDir !== undefined) registerWorkspacePackage(r.packageName, r.workspaceDir);
  };
  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile || sf.fileName.endsWith(".json")) continue;
    for (const spec of importEdgeSpecs(sf)) probe(sf.fileName, spec);
  }
}
