/* The field indices of node:net's structs: $sock (a net.Socket, the
 * http module's extra fields included), $srv (a net.Server) and the
 * tick environment, the subsets http.ts reads, and the eq heap type. */
import type { ValType } from "../module.js";

export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/* ── $sock's fields ───────────────────────────────────────────────── */
export const S_H = 0; // i32: the host handle, 0 = none
export const S_RS = 1; // i32: Readable bits
export const S_WS = 2; // i32: Writable bits
export const S_RLEN = 3; // i32: readable length (bytes)
export const S_RBUF = 4; // chunk array
export const S_RHEAD = 5; // i32: bufferIndex
export const S_RN = 6; // i32: buffer.length
export const S_WLEN = 7; // i32: writable length (Node's units: a string's length, a Buffer's bytes)
export const S_WRITELEN = 8; // i32
export const S_WRITECB = 9; // eclos (null = nop)
export const S_PENDINGCB = 10; // i32
export const S_WBUF = 11; // wreq array (buffered writes)
export const S_WBUFIDX = 12; // i32: bufferedIndex
export const S_WBUFN = 13; // i32: buffered.length
export const S_ATI = 14; // $ati, the afterWriteTickInfo object (null)
export const S_ONFIN = 15; // eclos array
export const S_ONFIN_N = 16; // i32
export const S_RERR = 17; // err: readable errored
export const S_WERR = 18; // err: writable errored
export const S_CONNECTING = 19; // i32
export const S_SERVER = 20; // $srv (null)
export const S_WAF = 21; // i32: write is writeAfterFIN
export const S_PEND = 22; // bytes: _pendingData (null)
export const S_DISPATCHED = 23; // f64: the handle's bytesWritten (kBytesWritten once destroyed)
export const S_NODELAY = 24; // i32: kSetNoDelay
export const S_PEER_ADDR = 25; // string: the handle's getpeername address (null = none)
export const S_PEER_PORT = 26; // i32
export const S_PEER_FAMILY = 27; // i32
export const S_PEER_CACHED = 28; // i32: this._peername was taken
export const S_READING = 29; // i32: handle.reading
export const S_HOST = 30; // string: the host connect() was asked for
export const S_PORT = 31; // i32
export const S_ADDRS = 32; // string array: addresses still to attempt
export const S_FAMS = 33; // i32 array
export const S_ADDR_N = 34; // i32
export const S_ADDR_CUR = 35; // i32: context.current
export const S_ERR_FIRST = 36; // err: context.errors[0]
export const S_ERR_N = 37; // i32: context.errors.length
export const S_ATT_ADDR = 38; // string: the attempt in flight
export const S_ATT_FAMILY = 39; // i32
export const S_WPEND = 40; // i32: an asynchronous write is outstanding on the handle
export const S_SPEND = 41; // i32: a shutdown is outstanding on the handle
export const S_HAS_HANDLE = 42; // i32: this._handle is non-null (from connect / accept until _destroy)
export const S_MULTI = 43; // i32: internalConnectMultiple's context is live
export const S_LDATA = 44;
export const S_LDATA_N = 45;
export const S_LEND = 46;
export const S_LEND_N = 47;
export const S_LCLOSE = 48;
export const S_LCLOSE_N = 49;
export const S_LERROR = 50;
export const S_LERROR_N = 51;
export const S_LCONNECT = 52;
export const S_LCONNECT_N = 53;
export const S_LFINISH = 54;
export const S_LFINISH_N = 55;
export const S_LOOKUP = 56; // i32: a RESOLVE is outstanding for this socket
/* INC-29 U2: the http module's extra $sock fields (absent elsewhere). */
export const S_CORKED = 57; // i32: the Writable's corked counter
export const S_UNREF = 58; // i32: the handle is unref'd
export const S_TMO = 59; // f64: this[kTimeout]'s timer id (0 = none)
export const S_TIMEOUT = 60; // f64: socket.timeout (-1 = undefined)
export const S_HTTPMSG = 61; // eqref: socket._httpMessage
export const S_PARSER = 62; // eqref: socket.parser
export const S_CONSUMED = 63; // i32: the handle is consumed by socket.parser
export const S_HPAUSED = 64; // i32: socket._paused (the http server's flag)
export const S_HADERR = 65; // i32: socket._hadError
export const S_HALFOPEN = 66; // i32: allowHalfOpen
export const S_KEEPALIVE = 67; // i32: setKeepAlive's flag (recorded only: SEMANTICS.md S088 (c))
export const S_LWQS = 68; // i32: kLastWriteQueueSize
export const S_LDRAIN = 69;
export const S_LDRAIN_N = 70;
export const S_LTIMEOUT = 71;
export const S_LTIMEOUT_N = 72;
export const S_LPAUSE = 73;
export const S_LPAUSE_N = 74;
export const S_LRESUME = 75;
export const S_LRESUME_N = 76;
export const S_LFREE = 77;
export const S_LFREE_N = 78;
export const S_LAGENTRM = 79;
export const S_LAGENTRM_N = 80;
export const S_HCLI = 81; // eqref: http.ts's per-socket client listeners
export const S_FREEGUARD = 82; // i32: the Agent's free-socket read guard is the handle's onread
/** INC-29 U2: the $sock field indices http.ts reads and writes. */
export const NET_SOCK_HTTP = {
  S_HTTPMSG, S_PARSER, S_CONSUMED, S_HPAUSED, S_HADERR, S_TIMEOUT, S_UNREF, S_CORKED, S_KEEPALIVE, S_HCLI, S_FREEGUARD,
  S_SERVER: 20, S_WLEN: 7, S_HAS_HANDLE: 42, S_CONNECTING: 19, S_RS: 1, S_WS: 2, S_RLEN: 3, S_H: 0, S_READING: 29,
};

/* ── $srv's fields ────────────────────────────────────────────────── */
export const V_H = 0; // i32: the listening handle, 0 = none (Node's _handle)
export const V_CONNS = 1; // i32: _connections
export const V_LID = 2; // i32: _listeningId
export const V_PORT = 3; // i32: the bound port
export const V_FAMILY = 4; // i32
export const V_ADDR = 5; // string: the bound address
export const V_OVERRIDE = 6; // eqref: the `server.close = fn` override (a closure)
export const V_LCONN = 7;
export const V_LCONN_N = 8;
export const V_LLISTENING = 9;
export const V_LLISTENING_N = 10;
export const V_LCLOSE = 11;
export const V_LCLOSE_N = 12;
export const V_LERROR = 13;
export const V_LERROR_N = 14;
export const V_LOOKUP_PORT = 15; // i32: lookupAndListen's port
export const V_LOOKUP_LID = 16; // i32: lookupAndListen's captured listeningId
export const V_LOOKUP = 17; // i32: a RESOLVE is outstanding for this server
export const V_FLAGS = 18; // i32: listen flags (bit 0 = ipv6Only)
/* INC-29 U2: the http module's extra $srv fields. */
export const V_HTTP = 19; // eqref: the http server's own state (http.ts), null for a net.Server
export const V_HALFOPEN = 20; // i32: allowHalfOpen
export const V_NODELAY = 21; // i32: noDelay
/** INC-29 U2: the $srv field indices http.ts reads and writes. */
export const NET_SRV_HTTP = { V_HTTP, V_HALFOPEN, V_NODELAY, V_H: 0, V_CONNS: 1 };

/* ── the tick / internal-listener environment ─────────────────────── */
export const T_SOCK = 1;
export const T_SRV = 2;
export const T_ERR = 3;
export const T_X = 4;
export const T_N = 5;
