/* NetBuilder part: the $srv and $sock struct types (Node's Server and
 * Socket state, the http and TLS modules' extra fields included) and
 * the TLS module's field indices on them.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { F64, I32, type ValType } from "../module.js";
import { EQ_REF, S_LOOKUP, S_FREEGUARD, V_FLAGS, V_NODELAY } from "./layout.js";
import type { NetList } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbTypesPart = {
  /** type:netServer. */
  srvType(): number {
    if (this.srvTField === null) {
      const ent = this.ref(this.entArrT);
      this.srvTField = this.mb.structType([
        { storage: I32, mutable: true }, // V_H
        { storage: I32, mutable: true }, // V_CONNS
        { storage: I32, mutable: true }, // V_LID
        { storage: I32, mutable: true }, // V_PORT
        { storage: I32, mutable: true }, // V_FAMILY
        { storage: this.strRef, mutable: true }, // V_ADDR
        { storage: EQ_REF, mutable: true }, // V_OVERRIDE
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true }, // V_LOOKUP_PORT
        { storage: I32, mutable: true }, // V_LOOKUP_LID
        { storage: I32, mutable: true }, // V_LOOKUP
        { storage: I32, mutable: true }, // V_FLAGS
        ...(this.deps.http !== undefined
          ? [
              { storage: EQ_REF, mutable: true }, // V_HTTP
              { storage: I32, mutable: true }, // V_HALFOPEN
              { storage: I32, mutable: true }, // V_NODELAY
            ]
          : []),
        ...(this.deps.tls !== undefined
          ? [
              { storage: EQ_REF, mutable: true }, // V_TLS (tls.ts)
              { storage: ent, mutable: true }, // 'secureConnection'
              { storage: I32, mutable: true },
            ]
          : []),
      ]);
    }
    return this.srvTField;
  },

  srvRef(): ValType {
    return this.ref(this.srvType());
  },

  /** type:netSocket. */
  sockType(): number {
    if (this.sockTField === null) {
      const ent = this.ref(this.entArrT);
      const srv = this.srvRef();
      this.sockTField = this.mb.structType([
        { storage: I32, mutable: true }, // S_H
        { storage: I32, mutable: true }, // S_RS
        { storage: I32, mutable: true }, // S_WS
        { storage: I32, mutable: true }, // S_RLEN
        { storage: this.ref(this.chunkArrT), mutable: true }, // S_RBUF
        { storage: I32, mutable: true }, // S_RHEAD
        { storage: I32, mutable: true }, // S_RN
        { storage: I32, mutable: true }, // S_WLEN
        { storage: I32, mutable: true }, // S_WRITELEN
        { storage: this.eclosRef(), mutable: true }, // S_WRITECB
        { storage: I32, mutable: true }, // S_PENDINGCB
        { storage: this.ref(this.wreqArrT), mutable: true }, // S_WBUF
        { storage: I32, mutable: true }, // S_WBUFIDX
        { storage: I32, mutable: true }, // S_WBUFN
        { storage: this.ref(this.atiT), mutable: true }, // S_ATI
        { storage: this.ref(this.ecArrT), mutable: true }, // S_ONFIN
        { storage: I32, mutable: true }, // S_ONFIN_N
        { storage: this.errRef, mutable: true }, // S_RERR
        { storage: this.errRef, mutable: true }, // S_WERR
        { storage: I32, mutable: true }, // S_CONNECTING
        { storage: srv, mutable: true }, // S_SERVER
        { storage: I32, mutable: true }, // S_WAF
        { storage: this.bytesRef, mutable: true }, // S_PEND
        { storage: F64, mutable: true }, // S_DISPATCHED
        { storage: I32, mutable: true }, // S_NODELAY
        { storage: this.strRef, mutable: true }, // S_PEER_ADDR
        { storage: I32, mutable: true }, // S_PEER_PORT
        { storage: I32, mutable: true }, // S_PEER_FAMILY
        { storage: I32, mutable: true }, // S_PEER_CACHED
        { storage: I32, mutable: true }, // S_READING
        { storage: this.strRef, mutable: true }, // S_HOST
        { storage: I32, mutable: true }, // S_PORT
        { storage: this.ref(this.strArrT), mutable: true }, // S_ADDRS
        { storage: this.ref(this.i32ArrT), mutable: true }, // S_FAMS
        { storage: I32, mutable: true }, // S_ADDR_N
        { storage: I32, mutable: true }, // S_ADDR_CUR
        { storage: this.errRef, mutable: true }, // S_ERR_FIRST
        { storage: I32, mutable: true }, // S_ERR_N
        { storage: this.strRef, mutable: true }, // S_ATT_ADDR
        { storage: I32, mutable: true }, // S_ATT_FAMILY
        { storage: I32, mutable: true }, // S_WPEND
        { storage: I32, mutable: true }, // S_SPEND
        { storage: I32, mutable: true }, // S_HAS_HANDLE
        { storage: I32, mutable: true }, // S_MULTI
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: ent, mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true }, // S_LOOKUP
        ...(this.deps.http !== undefined
          ? [
              { storage: I32, mutable: true }, // S_CORKED
              { storage: I32, mutable: true }, // S_UNREF
              { storage: F64, mutable: true }, // S_TMO
              { storage: F64, mutable: true }, // S_TIMEOUT
              { storage: EQ_REF, mutable: true }, // S_HTTPMSG
              { storage: EQ_REF, mutable: true }, // S_PARSER
              { storage: I32, mutable: true }, // S_CONSUMED
              { storage: I32, mutable: true }, // S_HPAUSED
              { storage: I32, mutable: true }, // S_HADERR
              { storage: I32, mutable: true }, // S_HALFOPEN
              { storage: I32, mutable: true }, // S_KEEPALIVE
              { storage: I32, mutable: true }, // S_LWQS
              ...Array.from({ length: 6 }, () => [
                { storage: ent, mutable: true },
                { storage: I32, mutable: true },
              ]).flat(),
              { storage: EQ_REF, mutable: true }, // S_HCLI
              { storage: I32, mutable: true }, // S_FREEGUARD
            ]
          : []),
        ...(this.deps.tls !== undefined
          ? [
              { storage: EQ_REF, mutable: true }, // S_TLS (tls.ts)
              { storage: ent, mutable: true }, // 'secureConnect'
              { storage: I32, mutable: true },
            ]
          : []),
      ]);
    }
    return this.sockTField;
  },

  sockRef(): ValType {
    return this.ref(this.sockType());
  },

  /** INC-29 U4: the TLS fields of $sock and $srv (tls.ts), after U2's
   * http fields when the module has them. */
  tlsFields(): { S_TLS: number; L_SECURE: NetList; V_TLS: number; LV_SECCONN: NetList } {
    if (this.deps.tls === undefined) throw new Error("net.ts: tlsFields in a module without TLS");
    const s = this.deps.http !== undefined ? S_FREEGUARD + 1 : S_LOOKUP + 1;
    const v = this.deps.http !== undefined ? V_NODELAY + 1 : V_FLAGS + 1;
    return {
      S_TLS: s,
      L_SECURE: { owner: "sock", arr: s + 1, n: s + 2, arg: "void" },
      V_TLS: v,
      LV_SECCONN: { owner: "srv", arr: v + 1, n: v + 2, arg: "sock" },
    };
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    srvType: (typeof netbTypesPart)["srvType"];
    srvRef: (typeof netbTypesPart)["srvRef"];
    sockType: (typeof netbTypesPart)["sockType"];
    sockRef: (typeof netbTypesPart)["sockRef"];
    tlsFields: (typeof netbTypesPart)["tlsFields"];
  }
}
