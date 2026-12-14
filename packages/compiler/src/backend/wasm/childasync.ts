/* INC-28 U2 — child_process's asynchronous surface (spawn, the ChildProcess
 * value, its 'exit' and 'error' events, kill, unref) on the WasmGC tier,
 * in childproc.ts's shape: one builder with its own `cached()` memo and its
 * own `%w.cpa.*` name prefix.
 *
 * THE HOST STARTS THE CHILD AND ANSWERS AT ONCE (abi.ts, cpCall op 5); the
 * child's later events — its exit, and the bytes of any stream the host
 * captures for it — wait in the host's queue until the module's event loop
 * polls (abi.ts, evPoll; timers.ts, `%w.loop`). The module keeps every
 * child it started in its own table, by handle, until the child's exit has
 * been delivered.
 *
 * THE MODULE BUILDS EVERY MESSAGE, from Node's own source
 * (lib/internal/child_process.js, v24.18.1): argument validation is
 * childproc.ts's (normalizeSpawnArguments, Node's order and texts); a spawn
 * failure is split exactly as ChildProcess.prototype.spawn splits it —
 * EACCES, EAGAIN, EMFILE, ENFILE and ENOENT are reported on a nextTick as an
 * 'error' event ("spawn <file> <CODE>", and the child's exitCode becomes the
 * negative errno first: onErrorNT -> onexit), every other errno is thrown at
 * once ("spawn <CODE>"). An 'error' event with no listener is the program's
 * death (Node's unhandled 'error').
 *
 * INC-28 U3 — CHILD OUTPUT STREAMS, in modules that pipe a child's output
 * only (`pipes`; every other module's bytes are U2's): a "pipe" output slot
 * is child.stdout / child.stderr's ChildStream, read by the host and fed to
 * the module as evPoll kinds 4 and 5 (abi.ts); the stream section below
 * transcribes the part of Node's Readable and ChildProcess machinery a
 * program observes through 'data' and 'end'. SEMANTICS.md S086 (k). */
import { ModuleBuilder } from "./module.js";
import type { ChildAsyncDeps } from "./childasyncb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { cpaTypeAccessorsPart } from "./childasyncb/type-accessors.js";
import { cpaTypesPart } from "./childasyncb/types.js";
import { cpaTablePart } from "./childasyncb/table.js";
import { cpaListenersPart } from "./childasyncb/listeners.js";
import { cpaSpawnPart } from "./childasyncb/spawn.js";
import { cpaKillPart } from "./childasyncb/kill.js";
import { cpaStreamListenersPart } from "./childasyncb/stream-listeners.js";
import { cpaStreamTicksPart } from "./childasyncb/stream-ticks.js";
import { cpaStreamEventsPart } from "./childasyncb/stream-events.js";
import { cpaPollPart } from "./childasyncb/poll.js";

export class ChildAsyncBuilder {
  readonly fns = new Map<string, number>();
  childTField: number | null = null;
  exitArrField: number | null = null;
  errArrField: number | null = null;
  tableTField: number | null = null;
  globalsField: { refLive: number; table: number; cap: number } | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: ChildAsyncDeps,
  ) {}

  streamTField: number | null = null;
  dataEntField: number | null = null;
  endEntField: number | null = null;
  dataArrField: number | null = null;
  endArrField: number | null = null;

  heldArrField: number | null = null;
}

/* ChildAsyncBuilder's methods that live in part files (childasyncb/, partial-class/install-part.ts). */
installPart(ChildAsyncBuilder, cpaTypeAccessorsPart);
installPart(ChildAsyncBuilder, cpaTypesPart);
installPart(ChildAsyncBuilder, cpaTablePart);
installPart(ChildAsyncBuilder, cpaListenersPart);
installPart(ChildAsyncBuilder, cpaSpawnPart);
installPart(ChildAsyncBuilder, cpaKillPart);
installPart(ChildAsyncBuilder, cpaStreamListenersPart);
installPart(ChildAsyncBuilder, cpaStreamTicksPart);
installPart(ChildAsyncBuilder, cpaStreamEventsPart);
installPart(ChildAsyncBuilder, cpaPollPart);
