/* HttpBuilder part: the struct types: $inc (IncomingMessage), $out and
 * the $res / $creq that extend it, $hsrv, $conn, $parser, $agent and
 * the internal closures' environment.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { F64, I32, I64, type FieldType, type ValType } from "../module.js";
import { EQ_REF, O_FIELDS, LL, P_FIELDS_COUNT } from "./layout.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbTypesPart = {
  /* ── types ────────────────────────────────────────────────────────── */

  type(key: string, make: () => number): number {
    const hit = this.types.get(key);
    if (hit !== undefined) return hit;
    const t = make();
    this.types.set(key, t);
    return t;
  },

  /** $inc */
  incT(): number {
    return this.type("inc", () => {
      const ent = this.ref(this.entArrT);
      const fields: FieldType[] = [
        { storage: I32, mutable: true }, // I_RS
        { storage: I32, mutable: true }, // I_RLEN
        { storage: this.ref(this.chunkArrT), mutable: true }, // I_RBUF
        { storage: I32, mutable: true }, // I_RHEAD
        { storage: I32, mutable: true }, // I_RN
        { storage: this.errRef, mutable: true }, // I_RERR
        { storage: this.sockRef, mutable: true }, // I_SOCK
        { storage: I32, mutable: true }, // I_MAJOR
        { storage: I32, mutable: true }, // I_MINOR
        { storage: I32, mutable: true }, // I_COMPLETE
        { storage: this.ref(this.strArrT), mutable: true }, // I_RAWH
        { storage: I32, mutable: true }, // I_HCOUNT
        { storage: I32, mutable: true }, // I_RAWH_N
        { storage: this.ref(this.strArrT), mutable: true }, // I_RAWT
        { storage: I32, mutable: true }, // I_TCOUNT
        { storage: I32, mutable: true }, // I_RAWT_N
        { storage: this.strRef, mutable: true }, // I_URL
        { storage: this.strRef, mutable: true }, // I_METHOD
        { storage: I32, mutable: true }, // I_STATUS
        { storage: this.strRef, mutable: true }, // I_STATUSMSG
        { storage: I32, mutable: true }, // I_ABORTED
        { storage: I32, mutable: true }, // I_UPGRADE
        { storage: I32, mutable: true }, // I_CONSUMING
        { storage: I32, mutable: true }, // I_DUMPED
        { storage: I32, mutable: true }, // I_SKIP
        { storage: I32, mutable: true }, // I_JOINDUP
        { storage: EQ_REF, mutable: true }, // I_REQ
        { storage: EQ_REF, mutable: true }, // I_HEADERS
        { storage: I32, mutable: true }, // I_SERVER
      ];
      for (let i = 0; i < 5; i++) fields.push({ storage: ent, mutable: true }, { storage: I32, mutable: true });
      fields.push(
        { storage: EQ_REF, mutable: true }, // I_PIPE
        { storage: I32, mutable: true }, // I_AWAIT
        { storage: EQ_REF, mutable: true }, // I_PIPEDATA
        { storage: EQ_REF, mutable: true }, // I_PIPEEND
        { storage: EQ_REF, mutable: true }, // I_PIPEUNPIPE
        { storage: EQ_REF, mutable: true }, // I_PIPECLOSE
        { storage: EQ_REF, mutable: true }, // I_PIPEFINISH
        { storage: EQ_REF, mutable: true }, // I_PIPEERROR
        { storage: EQ_REF, mutable: true }, // I_PIPEDRAIN
        { storage: EQ_REF, mutable: true }, // I_PIPEUNPIPESRC
        { storage: EQ_REF, mutable: true }, // I_RAWDYN
        { storage: EQ_REF, mutable: true }, // I_RAWVEC
        { storage: F64, mutable: false }, // a distinct layout marker
      );
      return this.mb.structType(fields);
    });
  },

  incRef(): ValType {
    return this.ref(this.incT());
  },

  /** The OutgoingMessage fields, shared by $out, $res and $creq. */
  outFields(): FieldType[] {
    const ent = this.ref(this.entArrT);
    const fields: FieldType[] = [
      { storage: this.ref(this.odArrT), mutable: true }, // O_OD
      { storage: I32, mutable: true }, // O_OD_N
      { storage: I32, mutable: true }, // O_OUTSIZE
      { storage: I32, mutable: true }, // O_WRITABLE
      { storage: I32, mutable: true }, // O_DESTROYED
      { storage: I32, mutable: true }, // O_LAST
      { storage: I32, mutable: true }, // O_CHUNKED
      { storage: I32, mutable: true }, // O_KEEPALIVE
      { storage: I32, mutable: true }, // O_MAXREQREACHED
      { storage: I32, mutable: true }, // O_DEFKEEPALIVE
      { storage: I32, mutable: true }, // O_CHUNKDEFAULT
      { storage: I32, mutable: true }, // O_SENDDATE
      { storage: I32, mutable: true }, // O_RMCONN
      { storage: I32, mutable: true }, // O_RMCLEN
      { storage: I32, mutable: true }, // O_RMTE
      { storage: I32, mutable: true }, // O_STRICTCL
      { storage: F64, mutable: true }, // O_BYTESWRITTEN
      { storage: F64, mutable: true }, // O_CONTLEN
      { storage: I32, mutable: true }, // O_HASCONTLEN
      { storage: I32, mutable: true }, // O_HASBODY
      { storage: this.strRef, mutable: true }, // O_TRAILER
      { storage: I32, mutable: true }, // O_NEEDDRAIN
      { storage: I32, mutable: true }, // O_FINISHED
      { storage: I32, mutable: true }, // O_HEADERSENT
      { storage: I32, mutable: true }, // O_CORKED
      { storage: this.ref(this.odArrT), mutable: true }, // O_CB
      { storage: I32, mutable: true }, // O_CB_N
      { storage: I32, mutable: true }, // O_CBLEN
      { storage: I32, mutable: true }, // O_CLOSED
      { storage: this.sockRef, mutable: true }, // O_SOCKET
      { storage: this.strRef, mutable: true }, // O_HEADER
      { storage: this.ref(this.hentArrT), mutable: true }, // O_HDRS
      { storage: I32, mutable: true }, // O_HDRS_N
      { storage: F64, mutable: true }, // O_KATIMEOUT
      { storage: this.errRef, mutable: true }, // O_ERRORED
      { storage: I32, mutable: true }, // O_HWM
      { storage: I32, mutable: true }, // O_REJECTNONSTD
      { storage: F64, mutable: true }, // O_MAXREQPERSOCK
    ];
    for (let i = 0; i < 7; i++) fields.push({ storage: ent, mutable: true }, { storage: I32, mutable: true });
    fields.push({ storage: I32, mutable: false }); // O_KIND
    if (fields.length !== O_FIELDS) throw new Error("http: $out layout");
    return fields;
  },

  /** $out — the open OutgoingMessage struct. */
  outT(): number {
    return this.type("out", () => this.mb.openStructType("%w.http.out", this.outFields()));
  },

  outRef(): ValType {
    return this.ref(this.outT());
  },

  /** $res — ServerResponse, a subtype of $out. */
  resT(): number {
    return this.type("res", () => {
      const out = this.outT();
      return this.mb.subStructType(
        "%w.http.res",
        [
          ...this.outFields(),
          { storage: this.incRef(), mutable: true }, // R_REQ
          { storage: F64, mutable: true }, // R_STATUS
          { storage: this.strRef, mutable: true }, // R_STATUSMSG
          { storage: I32, mutable: true }, // R_SENT100
          { storage: I32, mutable: true }, // R_EXPECTCONT
          { storage: this.ref(this.connT()), mutable: true }, // R_CONN
          { storage: EQ_REF, mutable: true }, // R_PENDCB
          { storage: this.strRef, mutable: true }, // R_PENDREASON
        ],
        out,
      );
    });
  },

  resRef(): ValType {
    return this.ref(this.resT());
  },

  /** $creq — ClientRequest, a subtype of $out. */
  creqT(): number {
    return this.type("creq", () => {
      const out = this.outT();
      const ent = this.ref(this.entArrT);
      return this.mb.subStructType(
        "%w.http.creq",
        [
          ...this.outFields(),
          { storage: this.ref(this.agentT()), mutable: true }, // C_AGENT
          { storage: this.strRef, mutable: true }, // C_METHOD
          { storage: this.strRef, mutable: true }, // C_PATH
          { storage: this.strRef, mutable: true }, // C_HOST
          { storage: this.strRef, mutable: true }, // C_PROTOCOL
          { storage: I32, mutable: true }, // C_ENDED
          { storage: this.incRef(), mutable: true }, // C_RES
          { storage: I32, mutable: true }, // C_ABORTED
          { storage: I32, mutable: true }, // C_TIMEOUTCB
          { storage: I32, mutable: true }, // C_UPGRADEORCONNECT
          { storage: this.ref(this.parserT()), mutable: true }, // C_PARSER
          { storage: I32, mutable: true }, // C_MAXHEADERS
          { storage: I32, mutable: true }, // C_REUSED
          { storage: F64, mutable: true }, // C_TIMEOUT
          { storage: this.errRef, mutable: true }, // C_ERROR
          { storage: F64, mutable: true }, // C_PORT
          { storage: ent, mutable: true }, // C_LRESPONSE
          { storage: I32, mutable: true }, // C_LRESPONSE_N
          { storage: EQ_REF, mutable: true }, // C_RTMO
          { storage: EQ_REF, mutable: true }, // C_RSPTMO
          ...(this.deps.tls !== undefined ? [{ storage: EQ_REF, mutable: true }] : []), // C_TLSO
        ],
        out,
      );
    });
  },

  creqRef(): ValType {
    return this.ref(this.creqT());
  },

  /** $hsrv */
  hsrvT(): number {
    return this.type("hsrv", () => {
      const ent = this.ref(this.entArrT);
      return this.mb.structType([
        { storage: ent, mutable: true }, // H_LREQ
        { storage: I32, mutable: true }, // H_LREQ_N
        { storage: F64, mutable: true }, // H_TIMEOUT
        { storage: F64, mutable: true }, // H_KATIMEOUT
        { storage: F64, mutable: true }, // H_KABUFFER
        { storage: F64, mutable: true }, // H_REQTIMEOUT
        { storage: F64, mutable: true }, // H_HDRTIMEOUT
        { storage: F64, mutable: true }, // H_CHECKINTERVAL
        { storage: F64, mutable: true }, // H_CHECKID
        { storage: I32, mutable: true }, // H_REQUIREHOST
        { storage: I32, mutable: true }, // H_JOINDUP
        { storage: I32, mutable: true }, // H_MAXHEADERS
        { storage: F64, mutable: true }, // H_MAXREQPERSOCK
        { storage: I32, mutable: true }, // H_HALFOPEN
        { storage: this.ref(this.eqArrT), mutable: true }, // H_CONNS
        { storage: I32, mutable: true }, // H_CONNS_N
        { storage: I32, mutable: true }, // H_REJECTNONSTD
        { storage: this.srvRef, mutable: true }, // H_SRV
        { storage: I32, mutable: true }, // H_SEQ
      ]);
    });
  },

  hsrvRef(): ValType {
    return this.ref(this.hsrvT());
  },

  /** $conn */
  connT(): number {
    return this.type("conn", () =>
      this.mb.structType([
        { storage: this.srvRef, mutable: true }, // K_SRV
        { storage: this.sockRef, mutable: true }, // K_SOCK
        { storage: this.ref(this.parserT()), mutable: true }, // K_PARSER
        { storage: EQ_REF, mutable: true }, // K_ONDATA
        { storage: EQ_REF, mutable: true }, // K_ONEND
        { storage: EQ_REF, mutable: true }, // K_ONCLOSE
        { storage: EQ_REF, mutable: true }, // K_ONDRAIN
        { storage: this.ref(this.eqArrT), mutable: true }, // K_OUT
        { storage: I32, mutable: true }, // K_OUT_N
        { storage: this.ref(this.eqArrT), mutable: true }, // K_IN
        { storage: I32, mutable: true }, // K_IN_N
        { storage: I32, mutable: true }, // K_OUTDATA
        { storage: I32, mutable: true }, // K_REQCOUNT
        { storage: I32, mutable: true }, // K_KASET
        { storage: EQ_REF, mutable: true }, // K_ONERROR
        { storage: EQ_REF, mutable: true }, // K_ONTIMEOUT
        { storage: EQ_REF, mutable: true }, // K_ONRESUME
        { storage: EQ_REF, mutable: true }, // K_ONPAUSE
        { storage: EQ_REF, mutable: true }, // K_RESCLOSE
        { storage: F64, mutable: false }, // a distinct layout marker
      ]),
    );
  },

  /** $parser */
  parserT(): number {
    return this.type("parser", () => {
      const fields: FieldType[] = [];
      const ll: [string, ValType][] = [
        ["_index", I32], ["_span_pos0", I32], ["_span_cb0", I32], ["error", I32], ["reason", this.strRef],
        ["error_pos", I32], ["_current", I32], ["content_length", I64], ["type", I32], ["method", I32],
        ["http_major", I32], ["http_minor", I32], ["header_state", I32], ["lenient_flags", I32], ["upgrade", I32],
        ["finish", I32], ["flags", I32], ["status_code", I32], ["initial_message_completed", I32],
      ];
      for (const [name, t] of ll) {
        if ((LL as unknown as Record<string, number>)[name] !== fields.length) throw new Error("http: $parser layout");
        fields.push({ storage: t, mutable: true });
      }
      fields.push(
        { storage: this.strRef, mutable: true }, // P_URL
        { storage: this.strRef, mutable: true }, // P_STATUSMSG
        { storage: this.ref(this.strArrT), mutable: true }, // P_FIELDS
        { storage: this.ref(this.strArrT), mutable: true }, // P_VALUES
        { storage: I32, mutable: true }, // P_NFIELDS
        { storage: I32, mutable: true }, // P_NVALUES
        { storage: I32, mutable: true }, // P_HNREAD
        { storage: I32, mutable: true }, // P_HPAIRS
        { storage: I32, mutable: true }, // P_MAXHDR
        { storage: I32, mutable: true }, // P_HDRSDONE
        { storage: I32, mutable: true }, // P_FLUSHED
        { storage: F64, mutable: true }, // P_LASTSTART
        { storage: I32, mutable: true }, // P_GOTEXC
        { storage: I32, mutable: true }, // P_CHUNKEXT
        { storage: EQ_REF, mutable: true }, // P_CONNS
        { storage: I32, mutable: true }, // P_INALL
        { storage: I32, mutable: true }, // P_INACTIVE
        { storage: this.ref(this.strArrT), mutable: true }, // P_JSHDRS
        { storage: I32, mutable: true }, // P_JSHDRS_N
        { storage: this.strRef, mutable: true }, // P_JSURL
        { storage: this.sockRef, mutable: true }, // P_SOCK
        { storage: this.incRef(), mutable: true }, // P_INCOMING
        { storage: EQ_REF, mutable: true }, // P_OUTGOING
        { storage: I32, mutable: true }, // P_MAXPAIRS
        { storage: I32, mutable: true }, // P_CONSUMED
        { storage: EQ_REF, mutable: true }, // P_CONN
        { storage: I32, mutable: true }, // P_JOINDUP
        { storage: I32, mutable: true }, // P_FREED
        { storage: I32, mutable: true }, // P_SEQ
        { storage: this.bytesRef, mutable: true }, // P_CURBUF
        { storage: I32, mutable: true }, // P_ONEXECUTE
        { storage: I32, mutable: true }, // P_DRAINS
      );
      if (fields.length !== P_FIELDS_COUNT) throw new Error("http: $parser fields");
      return this.mb.structType(fields);
    });
  },

  parserRef(): ValType {
    return this.ref(this.parserT());
  },

  /** $agent */
  agentT(): number {
    return this.type("agent", () =>
      this.mb.structType([
        { storage: I32, mutable: true }, // A_KEEPALIVE
        { storage: F64, mutable: true }, // A_KAMSECS
        { storage: F64, mutable: true }, // A_MAXSOCKETS
        { storage: F64, mutable: true }, // A_MAXFREE
        { storage: F64, mutable: true }, // A_MAXTOTAL
        { storage: F64, mutable: true }, // A_TOTAL
        { storage: I32, mutable: true }, // A_FIFO
        { storage: F64, mutable: true }, // A_TIMEOUT
        { storage: F64, mutable: true }, // A_DEFPORT
        { storage: this.strRef, mutable: true }, // A_PROTOCOL
        { storage: I32, mutable: true }, // A_NODELAY
        { storage: F64, mutable: true }, // A_KABUFFER
        { storage: this.ref(this.amapArrT), mutable: true }, // A_REQUESTS
        { storage: I32, mutable: true },
        { storage: this.ref(this.amapArrT), mutable: true }, // A_SOCKETS
        { storage: I32, mutable: true },
        { storage: this.ref(this.amapArrT), mutable: true }, // A_FREE
        { storage: I32, mutable: true },
        { storage: F64, mutable: true }, // A_OPTPORT
        { storage: I32, mutable: true }, // A_SECURE
        { storage: I32, mutable: true }, // A_HASOPTPORT
      ]),
    );
  },

  agentRef(): ValType {
    return this.ref(this.agentT());
  },

  /** The internal-closure environment for one closure pair. */
  envT(pair: { clos: number; fn: number }, key: string): number {
    return this.type(`env:${key}`, () =>
      this.mb.subStructType(
        `%w.http.env.${key}`,
        [
          { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: I32, mutable: false },
          { storage: F64, mutable: false },
        ],
        pair.clos,
      ),
    );
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    type: (typeof httpbTypesPart)["type"];
    incT: (typeof httpbTypesPart)["incT"];
    incRef: (typeof httpbTypesPart)["incRef"];
    outFields: (typeof httpbTypesPart)["outFields"];
    outT: (typeof httpbTypesPart)["outT"];
    outRef: (typeof httpbTypesPart)["outRef"];
    resT: (typeof httpbTypesPart)["resT"];
    resRef: (typeof httpbTypesPart)["resRef"];
    creqT: (typeof httpbTypesPart)["creqT"];
    creqRef: (typeof httpbTypesPart)["creqRef"];
    hsrvT: (typeof httpbTypesPart)["hsrvT"];
    hsrvRef: (typeof httpbTypesPart)["hsrvRef"];
    connT: (typeof httpbTypesPart)["connT"];
    parserT: (typeof httpbTypesPart)["parserT"];
    parserRef: (typeof httpbTypesPart)["parserRef"];
    agentT: (typeof httpbTypesPart)["agentT"];
    agentRef: (typeof httpbTypesPart)["agentRef"];
    envT: (typeof httpbTypesPart)["envT"];
  }
}
