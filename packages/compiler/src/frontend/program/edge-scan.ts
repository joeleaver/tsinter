/* The state preflight's module-edge scan (module-edges.ts) shares with its
 * per-statement walks. */

import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import * as ts from "../ts7/adapter.js";
import type { StartupCrash } from "./load-result.js";
import type { CycleEdge } from "./cycle-admission.js";

// Import edges Node's RESOLUTION refuses before any module evaluates —
// recorded in source order per file (interleaved with the resolved deps
// via `pos`) so the Node-order walk (evaluation-order.ts) can answer which refusal Node
// reports first. Each carries a fallback fence: a refusal in a module
// the entry never reaches contributes no startup crash (Node never
// resolves it), so it keeps today's compile-time diagnostic instead (null
// when nothing can load the module at run time either: a module only
// type-only imports name, stripping-model parse refusals).
export interface RefusalCandidate {
  crash: StartupCrash;
  fallback: ScrDiagnostic | null;
  pos: number;
}

/** Every user file's outgoing edges. */
export interface ModuleEdges {
  edges: Map<ts.SourceFile, CycleEdge[]>;
  refusals: Map<ts.SourceFile, RefusalCandidate[]>;
  depPositions: Map<ts.SourceFile, { dep: ts.SourceFile; pos: number }[]>;
}

/** One file's scan: the program-wide state and the file's own. */
export interface FileScan extends ModuleEdges {
  program: ts.Program;
  diags: ScrDiagnostic[];
  ambientModules: ReadonlySet<string>;
  ambientDeclared: (spec: string) => boolean;
  sf: ts.SourceFile;
  deps: CycleEdge[];
  attributeRefusal: (
    stmt: ts.ImportDeclaration | ts.ExportDeclaration,
    spec: string,
    target: string | null,
  ) => void;
}
