/* INC-28 U1 — child_process's synchronous surface (spawnSync, execSync,
 * execFileSync and promisified execFile) on the WasmGC tier, in fs.ts's
 * shape: one builder with its own `cached()` memo and its own `%w.cp.*`
 * name prefix, standalone wasm functions with numbered locals, errors
 * written into the pending-exception cell by the caller's own check.
 *
 * THE HOST RUNS THE CHILD ONCE (abi.ts, `cpCall`): a child cannot be
 * re-run, so there is no retry-on-short-buffer loop here. `%w.cp.run`
 * stages ONE request record, RUNs it, reads the fixed 32-byte result
 * record (META), copies each non-empty stream out (READ) and releases the
 * host's handle (FREE) — all inside one function, so no handle outlives
 * it. Any answer outside the import's contract is a named trap
 * ("cpCall: host failure"): every program-reachable Node throw is
 * validated by the family wrappers BEFORE `run` is called, so a host
 * failure is a host bug, never a program outcome.
 *
 * THE MODULE BUILDS EVERY MESSAGE. The host transcribes Node's own child
 * result field by field (status, signal number, an errno index); the
 * text a program can read is assembled here from those numbers and the
 * program's own strings.
 *
 * OUTPUT ORDER inside one call: stdout's bytes are written to fd 1 when
 * stdout was inherited; then stderr's bytes to fd 2 when stderr was
 * inherited or when the call echoes (execSync/execFileSync with no stdio
 * option) — always the RAW bytes, always before the caller can throw.
 * Captured streams are decoded with the tier's UTF-8 decoder (the WHATWG
 * maximal-subpart rule Buffer#toString shares). A stream that is not
 * captured reads "" (SEMANTICS.md S085). */
import { ModuleBuilder } from "./module.js";
import type { ChildProcDeps } from "./childprocb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { cpTypesPart } from "./childprocb/types.js";
import { cpRecordsPart } from "./childprocb/records.js";
import { cpRunPart } from "./childprocb/run.js";
import { cpMessagesPart } from "./childprocb/messages.js";
import { cpValidatePart } from "./childprocb/validate.js";
import { cpSpawnSyncPart } from "./childprocb/spawn-sync.js";
import { cpExecSyncPart } from "./childprocb/exec-sync.js";
import { cpExecFilePart } from "./childprocb/exec-file.js";

export class ChildProcBuilder {
  readonly fns = new Map<string, number>();
  spawnResTypeCache: number | undefined;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: ChildProcDeps,
  ) {}

}

/* ChildProcBuilder's methods that live in part files (childprocb/, partial-class/install-part.ts). */
installPart(ChildProcBuilder, cpTypesPart);
installPart(ChildProcBuilder, cpRecordsPart);
installPart(ChildProcBuilder, cpRunPart);
installPart(ChildProcBuilder, cpMessagesPart);
installPart(ChildProcBuilder, cpValidatePart);
installPart(ChildProcBuilder, cpSpawnSyncPart);
installPart(ChildProcBuilder, cpExecSyncPart);
installPart(ChildProcBuilder, cpExecFilePart);
