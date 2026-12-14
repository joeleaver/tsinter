/* INC-29 U2 — node:http on the WasmGC tier: http.Server, ServerResponse,
 * IncomingMessage, ClientRequest and http.Agent, built in the module from
 * Node v24.18.1's own lib/_http_server.js, _http_outgoing.js,
 * _http_incoming.js, _http_client.js, _http_agent.js and _http_common.js,
 * over node:net's sockets and servers (net.ts) and llhttp (http-llhttp.ts).
 * No host import of its own: an http module is a net module, and the host
 * still performs only OS-level socket operations (abi.ts netCall).
 *
 * THE SHAPE. Each JS object is a GC struct and each JS function a wasm
 * function carrying Node's name, transcribed statement for statement in
 * Node's order: the validation ladders and their texts, every
 * process.nextTick, every emit and which listener runs first, the
 * 'finish' / 'close' timing, the Date / Connection / Keep-Alive /
 * Transfer-Encoding head lines, the Agent's sockets / freeSockets /
 * requests tables and its keep-alive pooling. Node's internal listeners
 * (the server's socketOnData / socketOnEnd / ..., the client's
 * socketCloseListener, the Agent's onFree / onClose / onTimeout /
 * onRemove, resOnFinish, responseOnEnd, ...) are closures on the same
 * listener lists the program's own listeners join, so their order against
 * the program's is Node's.
 *
 * THE PARSER. Node's HTTPParser is C++ (src/node_http_parser.cc) around
 * llhttp: the Parser glue below is that file's transcription — the header
 * accumulation and its 32-field flush, the max-header-size accounting,
 * Execute / Finish and their error objects, the consumed-stream reader of
 * a server socket — including where its callbacks run with or without the
 * task queues: on_headers_complete and on_message_complete skip them, but
 * on_body and the kOnExecute callback are full MakeCallbacks, so on a
 * server socket (whose handle the parser consumes) the nextTick queue and
 * the microtasks drain after each body chunk and after each read, exactly
 * where Node drains them.
 *
 * SEMANTICS.md S088 registers where this tier and Node part. */
import { ModuleBuilder } from "./module.js";
import { LlhttpBuilder } from "./http-llhttp.js";
import type { HttpDeps } from "./httpb/deps.js";
import {
  I_RAWH,
  I_HCOUNT,
  I_URL,
  I_METHOD,
  I_STATUS,
  I_STATUSMSG,
  I_REQ,
  I_HEADERS,
  I_RAWDYN,
  I_RAWVEC,
  R_REQ,
  R_STATUSMSG,
  C_METHOD,
  C_PATH,
  C_HOST,
  C_PROTOCOL,
  C_REUSED,
} from "./httpb/layout.js";
import { installPart } from "../../partial-class/install-part.js";
import { httpbPlumbingPart } from "./httpb/plumbing.js";
import { httpbTypeAccessorsPart } from "./httpb/type-accessors.js";
import { httpbTypesPart } from "./httpb/types.js";
import { httpbListenersPart } from "./httpb/listeners.js";
import { httpbStringsPart } from "./httpb/strings.js";
import { httpbParserCallbacksPart } from "./httpb/parser-callbacks.js";
import { httpbParserPart } from "./httpb/parser.js";
import { httpbCommonPart } from "./httpb/common.js";
import { httpbIncomingReadPart } from "./httpb/incoming-read.js";
import { httpbIncomingEndPart } from "./httpb/incoming-end.js";
import { httpbPipePart } from "./httpb/pipe.js";
import { httpbOutgoingHeadersPart } from "./httpb/outgoing-headers.js";
import { httpbOutgoingWritePart } from "./httpb/outgoing-write.js";
import { httpbOutgoingStoreHeaderPart } from "./httpb/outgoing-store-header.js";
import { httpbOutgoingEndPart } from "./httpb/outgoing-end.js";
import { httpbIncomingHeadersPart } from "./httpb/incoming-headers.js";
import { httpbServerResponsePart } from "./httpb/server-response.js";
import { httpbServerPart } from "./httpb/server.js";
import { httpbServerConnectionPart } from "./httpb/server-connection.js";
import { httpbClientRequestPart } from "./httpb/client-request.js";
import { httpbClientSocketPart } from "./httpb/client-socket.js";
import { httpbAgentPart } from "./httpb/agent.js";
import { httpbAgentSocketsPart } from "./httpb/agent-sockets.js";
import { httpbSurfacePart } from "./httpb/surface.js";

export class HttpBuilder {
  readonly fns = new Map<string, number>();
  readonly types = new Map<string, number>();
  globalsField: {
    utc: number;
    utcTimer: number;
    parserSeq: number;
    globalAgent: number;
    drain: number;
    connSeq: number;
  } | null = null;
  llField: LlhttpBuilder | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: HttpDeps,
  ) {}

  /** `%w.http.drain()` — the task queues of an InternalCallbackScope's
   * close: ticks, then microtasks (processTicksAndRejections). Its body is
   * built LATE (the emitter's registerLate) so the checkpoint it emits
   * sees every queue the module ends up with. */
  drainField: number | null = null;

  /** The value an Execute / Finish answers: >= 0 the bytes parsed, -1 an
   * exception (pending), -2 a parse error (the error in parseErr). */
  parseErrG: number | null = null;

  /** The module's one `nop` (lib/_http_outgoing.js's): a real function,
   * so a socket write carrying it is not Writable's own nop. */
  nopG: number | null = null;

  /** The noop error listener socketOnError leaves behind. */
  srvNoopG: number | null = null;

  /** INC-29 U4: https.globalAgent — new https.Agent({ keepAlive: true,
   * scheduling: 'lifo', timeout: 5000 }). */
  httpsAgentGlobal: number | null = null;

  /* ── field access for the emitter's checked-dynamic surface ──────── */

  readonly incHeadersField = I_HEADERS;
  readonly incRawDynField = I_RAWDYN;
  readonly incRawVecField = I_RAWVEC;
  readonly incMethodField = I_METHOD;
  readonly incStatusField = I_STATUS;
  readonly incStatusMsgField = I_STATUSMSG;
  readonly incReqField = I_REQ;
  readonly incUrlField = I_URL;
  readonly incRawField = I_RAWH;
  readonly incHCountField = I_HCOUNT;
  readonly resReqField = R_REQ;
  readonly resStatusMsgField = R_STATUSMSG;
  readonly creqMethodField = C_METHOD;
  readonly creqPathField = C_PATH;
  readonly creqHostField = C_HOST;
  readonly creqProtocolField = C_PROTOCOL;
  readonly creqReusedField = C_REUSED;

  /* @@CONTINUE@@ */
}

/* HttpBuilder's methods that live in part files (httpb/, partial-class/install-part.ts). */
installPart(HttpBuilder, httpbPlumbingPart);
installPart(HttpBuilder, httpbTypeAccessorsPart);
installPart(HttpBuilder, httpbTypesPart);
installPart(HttpBuilder, httpbListenersPart);
installPart(HttpBuilder, httpbStringsPart);
installPart(HttpBuilder, httpbParserCallbacksPart);
installPart(HttpBuilder, httpbParserPart);
installPart(HttpBuilder, httpbCommonPart);
installPart(HttpBuilder, httpbIncomingReadPart);
installPart(HttpBuilder, httpbIncomingEndPart);
installPart(HttpBuilder, httpbPipePart);
installPart(HttpBuilder, httpbOutgoingHeadersPart);
installPart(HttpBuilder, httpbOutgoingWritePart);
installPart(HttpBuilder, httpbOutgoingStoreHeaderPart);
installPart(HttpBuilder, httpbOutgoingEndPart);
installPart(HttpBuilder, httpbIncomingHeadersPart);
installPart(HttpBuilder, httpbServerResponsePart);
installPart(HttpBuilder, httpbServerPart);
installPart(HttpBuilder, httpbServerConnectionPart);
installPart(HttpBuilder, httpbClientRequestPart);
installPart(HttpBuilder, httpbClientSocketPart);
installPart(HttpBuilder, httpbAgentPart);
installPart(HttpBuilder, httpbAgentSocketsPart);
installPart(HttpBuilder, httpbSurfacePart);
