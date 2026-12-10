/* The field indices of node:http's structs: $inc (IncomingMessage),
 * $out and the $res / $creq that extend it, $hsrv, $conn, $parser (its
 * llhttp fields included), $agent, $amap, $od, $hent and $hv, and the
 * eq heap type. */
import type { ValType } from "../module.js";
import type { LlFields } from "../llhttpb/deps.js";

export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/* ── $inc: IncomingMessage ─────────────────────────────────────────── */
export const I_RS = 0;
export const I_RLEN = 1;
export const I_RBUF = 2;
export const I_RHEAD = 3;
export const I_RN = 4;
export const I_RERR = 5;
export const I_SOCK = 6;
export const I_MAJOR = 7;
export const I_MINOR = 8;
export const I_COMPLETE = 9;
export const I_RAWH = 10; // string array (rawHeaders)
export const I_HCOUNT = 11; // kHeadersCount
export const I_RAWH_N = 12; // rawHeaders.length
export const I_RAWT = 13;
export const I_TCOUNT = 14;
export const I_RAWT_N = 15;
export const I_URL = 16;
export const I_METHOD = 17; // null = null
export const I_STATUS = 18; // i32, -1 = null
export const I_STATUSMSG = 19; // null = null
export const I_ABORTED = 20;
export const I_UPGRADE = 21;
export const I_CONSUMING = 22;
export const I_DUMPED = 23;
export const I_SKIP = 24; // kSkipPendingData
export const I_JOINDUP = 25;
export const I_REQ = 26; // eqref: res.req (the ClientRequest) on a client response
export const I_HEADERS = 27; // eqref: the dyn surface's cached headers object
export const I_SERVER = 28; // i32: a server request (1) or a client response (0)
export const I_LDATA = 29;
export const I_LDATA_N = 30;
export const I_LEND = 31;
export const I_LEND_N = 32;
export const I_LCLOSE = 33;
export const I_LCLOSE_N = 34;
export const I_LERROR = 35;
export const I_LERROR_N = 36;
export const I_LABORTED = 37;
export const I_LABORTED_N = 38;
export const I_PIPE = 39; // eqref: the one pipe destination ($out), null = none
export const I_AWAIT = 40; // i32: awaitDrainWriters is the destination
export const I_PIPEDATA = 41; // eqref: the pipe's ondata closure
export const I_PIPEEND = 42; // eqref: the pipe's endFn closure
export const I_PIPEUNPIPE = 43; // eqref: dest 'unpipe' (onunpipe)
export const I_PIPECLOSE = 44; // eqref: dest 'close' (onclose)
export const I_PIPEFINISH = 45; // eqref: dest 'finish' (onfinish)
export const I_PIPEERROR = 46; // eqref: dest 'error' (onerror)
export const I_PIPEDRAIN = 47; // eqref: dest 'drain' (ondrain), null until needed
export const I_PIPEUNPIPESRC = 48; // eqref: src 'unpipe'? (none) — reserved
export const I_RAWDYN = 49; // eqref: the dyn surface's cached rawHeaders array
export const I_RAWVEC = 50; // eqref: the typed surface's cached rawHeaders string[]

/* ── $out: OutgoingMessage (an open struct; $res and $creq extend it) ─ */
export const O_OD = 0; // array of $od (outputData)
export const O_OD_N = 1;
export const O_OUTSIZE = 2;
// O_WRITABLE = 3: not read in this file.
export const O_DESTROYED = 4;
export const O_LAST = 5;
export const O_CHUNKED = 6;
export const O_KEEPALIVE = 7;
export const O_MAXREQREACHED = 8;
export const O_DEFKEEPALIVE = 9;
export const O_CHUNKDEFAULT = 10;
export const O_SENDDATE = 11;
export const O_RMCONN = 12;
export const O_RMCLEN = 13;
export const O_RMTE = 14;
// O_STRICTCL = 15: not read in this file.
// O_BYTESWRITTEN = 16: not read in this file. (f64)
export const O_CONTLEN = 17; // f64
export const O_HASCONTLEN = 18; // i32: _contentLength !== null
export const O_HASBODY = 19;
export const O_TRAILER = 20; // string
export const O_NEEDDRAIN = 21;
export const O_FINISHED = 22;
export const O_HEADERSENT = 23;
export const O_CORKED = 24;
export const O_CB = 25; // array of $od (kChunkedBuffer)
export const O_CB_N = 26;
export const O_CBLEN = 27; // kChunkedLength
export const O_CLOSED = 28;
export const O_SOCKET = 29;
export const O_HEADER = 30; // string, null = null
export const O_HDRS = 31; // array of $hent (kOutHeaders), null = null
export const O_HDRS_N = 32;
export const O_KATIMEOUT = 33; // f64
export const O_ERRORED = 34; // err
export const O_HWM = 35;
// O_REJECTNONSTD = 36: not read in this file.
export const O_MAXREQPERSOCK = 37; // f64
export const O_LFINISH = 38;
export const O_LFINISH_N = 39;
export const O_LCLOSE = 40;
export const O_LCLOSE_N = 41;
export const O_LPREFINISH = 42;
export const O_LPREFINISH_N = 43;
export const O_LDRAIN = 44;
export const O_LDRAIN_N = 45;
export const O_LERROR = 46;
export const O_LERROR_N = 47;
export const O_LUNPIPE = 48;
export const O_LUNPIPE_N = 49;
export const O_LTIMEOUT = 50;
export const O_LTIMEOUT_N = 51;
// O_KIND = 52: not read in this file. (1 ServerResponse, 2 ClientRequest)
export const O_FIELDS = 53;

/* $res: ServerResponse */
export const R_REQ = 53;
export const R_STATUS = 54; // f64 statusCode
export const R_STATUSMSG = 55; // string, null = undefined
export const R_SENT100 = 56;
export const R_EXPECTCONT = 57;
export const R_CONN = 58; // $conn: resOnFinish's bound state, and _onPendingData's
export const R_PENDCB = 59; // the lowered end(cb)'s callback, for the end call that follows
export const R_PENDREASON = 60; // the typed writeHead(status, reason, ...)'s reason, for the writeHead call that follows

/* $creq: ClientRequest */
export const C_AGENT = 53; // $agent, null = none
export const C_METHOD = 54;
export const C_PATH = 55;
export const C_HOST = 56;
export const C_PROTOCOL = 57;
export const C_ENDED = 58;
export const C_RES = 59; // $inc, null = null
export const C_ABORTED = 60;
export const C_TIMEOUTCB = 61; // i32: req.timeoutCb is set (emitRequestTimeout)
export const C_UPGRADEORCONNECT = 62;
export const C_PARSER = 63; // $parser
export const C_MAXHEADERS = 64; // i32, -1 = null
export const C_REUSED = 65;
export const C_TIMEOUT = 66; // f64, -1 = undefined
export const C_ERROR = 67; // err (kError)
export const C_PORT = 68; // f64: the options' port (for getName)
export const C_LRESPONSE = 69;
export const C_LRESPONSE_N = 70;
// C_RTMO = 71: not read in this file. (eqref: the socket 'timeout' listener emitRequestTimeout)
// C_RSPTMO = 72: not read in this file. (eqref: the socket 'timeout' listener responseOnTimeout)
export const C_TLSO = 73; // INC-29 U4 (TLS modules): the https request's $tlso, null for http

/* ── $hsrv: an http.Server's own state (net.Server's V_HTTP) ──────── */
export const H_LREQ = 0;
export const H_LREQ_N = 1;
export const H_TIMEOUT = 2; // f64 server.timeout
export const H_KATIMEOUT = 3; // f64
export const H_KABUFFER = 4; // f64
export const H_REQTIMEOUT = 5; // f64
export const H_HDRTIMEOUT = 6; // f64
export const H_CHECKINTERVAL = 7; // f64
export const H_CHECKID = 8; // f64 the connections-checking interval's id, 0 = none
export const H_REQUIREHOST = 9;
export const H_JOINDUP = 10; // -1 undefined, 0, 1
export const H_MAXHEADERS = 11; // i32, -1 = null
export const H_MAXREQPERSOCK = 12; // f64
export const H_HALFOPEN = 13; // httpAllowHalfOpen
export const H_CONNS = 14; // array of $parser (kConnections), null = none yet
export const H_CONNS_N = 15;

// H_REJECTNONSTD = 16: not read in this file.
// H_SRV = 17: not read in this file. (the net.Server)
// H_SEQ = 18: not read in this file. (i32: the next parser order (std::set's pointer order: SEMANTICS.md S088 (b)))

/* ── $conn: the per-connection `state` of connectionListenerInternal ─ */
export const K_SRV = 0;
export const K_SOCK = 1;
export const K_PARSER = 2;
export const K_ONDATA = 3;
export const K_ONEND = 4;
export const K_ONCLOSE = 5;
export const K_ONDRAIN = 6;
export const K_OUT = 7; // array of $res
export const K_OUT_N = 8;
export const K_IN = 9; // array of $inc
export const K_IN_N = 10;
export const K_OUTDATA = 11;
// K_REQCOUNT = 12: not read in this file.
export const K_KASET = 13;
export const K_ONERROR = 14; // socketOnError's closure (one per socket here)
export const K_ONTIMEOUT = 15;
export const K_ONRESUME = 16;
export const K_ONPAUSE = 17;
export const K_RESCLOSE = 18; // onServerResponseClose (one closure per socket: removeListener finds it)

/* ── $parser: an HTTPParser (llhttp state, then the C++ Parser's, then
 * the JS object's own fields) ─────────────────────────────────────── */
export const LL: LlFields = {
  _index: 0,
  _span_pos0: 1,
  _span_cb0: 2,
  error: 3,
  reason: 4,
  error_pos: 5,
  _current: 6,
  content_length: 7,
  type: 8,
  method: 9,
  http_major: 10,
  http_minor: 11,
  header_state: 12,
  lenient_flags: 13,
  upgrade: 14,
  finish: 15,
  flags: 16,
  status_code: 17,
  initial_message_completed: 18,
};
export const P_URL = 19; // url_ (latin1 string)
export const P_STATUSMSG = 20; // status_message_
export const P_FIELDS = 21; // string array [32]
export const P_VALUES = 22;
export const P_NFIELDS = 23;
export const P_NVALUES = 24;
export const P_HNREAD = 25; // header_nread_
export const P_HPAIRS = 26; // header_pairs_
export const P_MAXHDR = 27; // max_http_header_size_
export const P_HDRSDONE = 28; // headers_completed_
export const P_FLUSHED = 29; // have_flushed_
export const P_LASTSTART = 30; // f64 last_message_start_ (ms; 0 = idle)
export const P_GOTEXC = 31; // got_exception_
export const P_CHUNKEXT = 32; // chunk_extensions_nread_
export const P_CONNS = 33; // eqref: connectionsList_ ($hsrv), null = none
export const P_INALL = 34;
export const P_INACTIVE = 35;
export const P_JSHDRS = 36; // string array (parser._headers)
export const P_JSHDRS_N = 37;
export const P_JSURL = 38; // parser._url
export const P_SOCK = 39; // parser.socket
export const P_INCOMING = 40; // $inc, null = null
export const P_OUTGOING = 41; // $creq, null = null
export const P_MAXPAIRS = 42; // maxHeaderPairs
export const P_CONSUMED = 43; // _consumed
export const P_CONN = 44; // $conn: parser.onIncoming = parserOnIncoming.bind(server, socket, state); null = the client's
export const P_JOINDUP = 45; // joinDuplicateHeaders: -1 null, 0, 1
export const P_FREED = 46; // is_being_freed_
export const P_SEQ = 47; // the order key for idle connections
export const P_CURBUF = 48; // the bytes being parsed (getCurrentBuffer), null outside an execute
export const P_ONEXECUTE = 49; // kOnExecute is set (a server parser)
export const P_DRAINS = 50; // MakeCallback drains the queues (the consumed reader's depth)
export const P_FIELDS_COUNT = 51;

/* ── $agent ─────────────────────────────────────────────────────────── */
export const A_KEEPALIVE = 0;
export const A_KAMSECS = 1; // f64
export const A_MAXSOCKETS = 2; // f64
export const A_MAXFREE = 3; // f64
export const A_MAXTOTAL = 4; // f64
export const A_TOTAL = 5; // f64 totalSocketCount
export const A_FIFO = 6; // scheduling === 'fifo'
export const A_TIMEOUT = 7; // f64 `options.timeout || 0` (0 = none; a negative number is kept)
export const A_DEFPORT = 8; // f64 defaultPort
export const A_PROTOCOL = 9; // string
export const A_NODELAY = 10; // options.noDelay
export const A_KABUFFER = 11; // f64 agentKeepAliveTimeoutBuffer
export const A_REQUESTS = 12; // array of $amap
export const A_REQUESTS_N = 13;
export const A_SOCKETS = 14;
// A_SOCKETS_N = 15: not read in this file.
export const A_FREE = 16;
export const A_FREE_N = 17;
export const A_OPTPORT = 18; // f64 this.options.port (when A_HASOPTPORT)
export const A_SECURE = 19;
export const A_HASOPTPORT = 20; // this.options has a port key

/* $amap: one key of a requests / sockets / freeSockets object. */
export const M_NAME = 0;
export const M_ARR = 1; // eqref array
export const M_N = 2;

/* $od: one outputData / kChunkedBuffer entry. */
export const D_STR = 0; // string data, or null
export const D_BYTES = 1; // bytes data, or null
export const D_ENC = 2; // i32 encoding id
export const D_CB = 3; // the callback (errClos), null = none

/* $hent: one kOutHeaders entry: [name, value] under its lowercased key. */
export const E_KEY = 0;
export const E_NAME = 1;
export const E_VAL = 2; // $hv

/* $hv: a header value as set: a string, a number, or an array of them. */
export const V_KIND = 0; // 0 string, 1 number, 2 array
export const V_STR = 1;
export const V_NUM = 2;
export const V_ARR = 3; // array of $hv
export const V_ARR_N = 4;
