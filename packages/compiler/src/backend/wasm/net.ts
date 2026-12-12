/* INC-29 U1 — node:net (raw TCP) on the WasmGC tier: net.Server and
 * net.Socket built in the module from Node v24.18.1's own source, over one
 * OS-level host import (abi.ts, netCall) and the event queue every event
 * module already reads (abi.ts, evPoll).
 *
 * THE SPLIT. The host does what libuv's uv_tcp_* / uv_getaddrinfo do and
 * nothing else: bind and listen, connect, start and stop reading, write
 * bytes, shut down the write side, close, set TCP_NODELAY, resolve a name.
 * It answers with raw facts — a handle, an errno, a byte count, a
 * completion. Every Node behaviour lives HERE, transcribed function by
 * function from lib/net.js, lib/internal/stream_base_commons.js and the
 * Readable / Writable / Duplex / destroy machinery under
 * lib/internal/streams/ that a net.Socket runs on: the Readable and Writable
 * state bits are Node's own (kFlowing, kNeedReadable, kWriting, ...), the
 * functions carry Node's names, and every process.nextTick Node takes is a
 * nextTick here, on the same queue as the program's own.
 *
 * WHY NOT stream.ts. stream.ts's Duplex is a class-rooted struct
 * (%Readable / %Duplex in the IR's class graph), and a net.Socket is not:
 * the IR types it `netSocket`, and a program that uses only node:net has no
 * stream class in its module at all. A Socket also overrides a large part
 * of Duplex (_read, _write / _writev, _final, _destroy with emitClose
 * false, end, pause / resume, the 'end' listener that swaps write for
 * writeAfterFIN), so the machine below carries the Duplex subset a Socket
 * runs, as Node runs it, in a struct of its own.
 *
 * THE CLOSING PHASE. libuv runs a closed handle's close callback in the
 * loop's closing-handles phase, after the check phase; Node emits a
 * Socket's 'close' from that callback (closeSocketHandle), and a write or
 * shutdown still pending on the handle completes there first with
 * ECANCELED. The module keeps its own closing list and runs it from the
 * event loop (timers.ts, `closing`) at that point, the handle closed last
 * first (libuv's closing list is LIFO); the host's CLOSE needs no
 * completion.
 *
 * THE PENDING QUEUE. libuv completes a shutdown with an empty write queue
 * through uv__io_feed: the handle joins the loop's pending queue and
 * uv__drain runs in the next uv__run_pending pass — up to eight after the
 * poll phase, and one at the top of each iteration. The module keeps that
 * queue (`pending`) and the event loop runs its passes there, so 'finish'
 * lands before the check phase as in Node. It is the only pending-queue
 * user lib/net.js reaches on this tier ON LINUX: a write that finishes at
 * once is synchronous (Node's try-write), one that does not completes from
 * the poll phase (uv__stream_io runs the write callbacks itself), and a
 * non-blocking connect on Linux answers EINPROGRESS, so its outcome is a
 * poll-phase event too. A kernel that refuses a connect at once, and a
 * write uv_write2 finishes synchronously after a partial try-write, would
 * complete in a pending pass in Node and arrive here as poll-phase events
 * (abi.ts; SEMANTICS.md S087 (j)).
 *
 * SEMANTICS.md S087 registers where this tier and Node part. */
import { ModuleBuilder } from "./module.js";
import type { NetDeps } from "./netb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { netbPlumbingPart } from "./netb/plumbing.js";
import { netbTypeAccessorsPart } from "./netb/type-accessors.js";
import { netbTypesPart } from "./netb/types.js";
import { netbFieldsPart } from "./netb/fields.js";
import { netbRecordsPart } from "./netb/records.js";
import { netbListenersPart } from "./netb/listeners.js";
import { netbErrorsPart } from "./netb/errors.js";
import { netbIpPart } from "./netb/ip.js";
import { netbReadablePushPart } from "./netb/readable-push.js";
import { netbReadableReadPart } from "./netb/readable-read.js";
import { netbReadableFlowPart } from "./netb/readable-flow.js";
import { netbWritableWritePart } from "./netb/writable-write.js";
import { netbWritableOnwritePart } from "./netb/writable-onwrite.js";
import { netbHttpSocketPart } from "./netb/http-socket.js";
import { netbFinishPart } from "./netb/finish.js";
import { netbDestroyPart } from "./netb/destroy.js";
import { netbSocketPart } from "./netb/socket.js";
import { netbHostRequestsPart } from "./netb/host-requests.js";
import { netbServerPart } from "./netb/server.js";
import { netbConnectPart } from "./netb/connect.js";
import { netbLookupPart } from "./netb/lookup.js";
import { netbEventsPart } from "./netb/events.js";
import { netbLoopPart } from "./netb/loop.js";

export class NetBuilder {
  readonly fns = new Map<string, number>();
  sockTField: number | null = null;
  srvTField: number | null = null;
  entTField: number | null = null;
  entArrTField: number | null = null;
  chunkArrTField: number | null = null;
  wreqTField: number | null = null;
  wreqArrTField: number | null = null;
  ecArrTField: number | null = null;
  strArrTField: number | null = null;
  i32ArrTField: number | null = null;
  tickEnvTField: number | null = null;
  atiTField: number | null = null;
  multiCbEnvTField: number | null = null;
  tableTField: number | null = null;
  globalsField: {
    table: number;
    cap: number;
    closing: number;
    closingN: number;
    closingSrv: number;
    pend: number;
    pendN: number;
    resolving: number;
    autosel: number;
    emitArg: number;
    lastErr: number;
    stage: number;
  } | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: NetDeps,
  ) {}
}

/* NetBuilder's methods that live in part files (netb/, partial-class/install-part.ts). */
installPart(NetBuilder, netbPlumbingPart);
installPart(NetBuilder, netbTypeAccessorsPart);
installPart(NetBuilder, netbTypesPart);
installPart(NetBuilder, netbFieldsPart);
installPart(NetBuilder, netbRecordsPart);
installPart(NetBuilder, netbListenersPart);
installPart(NetBuilder, netbErrorsPart);
installPart(NetBuilder, netbIpPart);
installPart(NetBuilder, netbReadablePushPart);
installPart(NetBuilder, netbReadableReadPart);
installPart(NetBuilder, netbReadableFlowPart);
installPart(NetBuilder, netbWritableWritePart);
installPart(NetBuilder, netbWritableOnwritePart);
installPart(NetBuilder, netbHttpSocketPart);
installPart(NetBuilder, netbFinishPart);
installPart(NetBuilder, netbDestroyPart);
installPart(NetBuilder, netbSocketPart);
installPart(NetBuilder, netbHostRequestsPart);
installPart(NetBuilder, netbServerPart);
installPart(NetBuilder, netbConnectPart);
installPart(NetBuilder, netbLookupPart);
installPart(NetBuilder, netbEventsPart);
installPart(NetBuilder, netbLoopPart);
