/* NetBuilder part: the poll phase's net events: one host event's
 * dispatch to its socket or server.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  OP_READ_STOP,
  EV_ACCEPT,
  EV_CONNECT,
  EV_DATA,
  EV_EOF,
  EV_READ_ERROR,
  EV_WRITE_DONE,
  EV_RESOLVE_DONE,
  EV_ACCEPT_ERROR,
  EV_SECURE,
  EV_TLS_ERROR,
} from "./abi.js";
import { kEndEmitted } from "./bits.js";
import {
  EQ_HEAP,
  EQ_REF,
  S_H,
  S_RS,
  S_CONNECTING,
  S_READING,
  S_PORT,
  S_ATT_ADDR,
  S_WPEND,
  S_MULTI,
  S_LOOKUP,
  S_CONSUMED,
  S_FREEGUARD,
  V_LOOKUP,
} from "./layout.js";
import { LV_ERROR } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbEventsPart = {
  /* ── the poll phase ────────────────────────────────────────────────── */

  /** push 1 when the eqref in `local` is a socket */
  isSock(c: Code, local: number): void {
    c.localGet(local);
    c.refTest(this.sockType());
  },

  isSrv(c: Code, local: number): void {
    c.localGet(local);
    c.refTest(this.srvType());
  },

  /** `%w.net.event(kind, h, a, b, ptr, len)` — one host event. */
  eventHelper(): number {
    return this.fn("event", [I32, I32, I32, I32, I32, I32], [], (f) => {
      const c = f.c;
      const KIND = 0;
      const H = 1;
      const A = 2;
      const PTR = 4;
      const LEN = 5;
      const O = f.local(EQ_REF);
      const S = f.local(this.sockRef());
      const V = f.local(this.srvRef());
      const R = f.local(I32);
      const g = this.g();
      c.localGet(H);
      c.call(this.tableGetHelper());
      c.localSet(O);
      // INC-29 U4: a UDP socket's event (dgram.ts).
      if (this.deps.dgram !== undefined) {
        const dg = this.deps.dgram;
        this.if_(c, () => {
          c.localGet(O);
          c.refTest(dg.type());
        }, () => {
          c.localGet(O);
          c.refCast(dg.type());
          c.localGet(KIND);
          c.localGet(A);
          c.localGet(PTR);
          c.localGet(LEN);
          c.call(dg.event());
          c.return_();
        });
      }
      const asSock = (): void => {
        this.if_(c, () => {
          this.isSock(c, O);
          c.i32Eqz();
        }, () => this.trap(c));
        c.localGet(O);
        c.refCast(this.sockType());
        c.localSet(S);
      };
      const asSrv = (): void => {
        this.if_(c, () => {
          this.isSrv(c, O);
          c.i32Eqz();
        }, () => this.trap(c));
        c.localGet(O);
        c.refCast(this.srvType());
        c.localSet(V);
      };
      const kind = (k: number, body: () => void): void => {
        this.if_(c, () => {
          c.localGet(KIND);
          c.i32Const(k);
          c.i32Eq();
        }, () => {
          body();
          c.return_();
        });
      };
      kind(EV_ACCEPT, () => {
        asSrv();
        c.localGet(V);
        c.localGet(A);
        c.localGet(PTR);
        c.call(this.acceptHelper());
      });
      kind(EV_ACCEPT_ERROR, () => {
        asSrv();
        c.localGet(V);
        c.localGet(A);
        this.lit(c, "accept");
        c.call(this.errnoExHelper());
        c.call(this.emitHelper(LV_ERROR));
        c.drop();
      });
      kind(EV_RESOLVE_DONE, () => {
        c.globalGet(g.resolving);
        c.i32Const(1);
        c.i32Sub();
        c.globalSet(g.resolving);
        c.localGet(H);
        c.refNull(EQ_HEAP);
        c.call(this.tableSetHelper());
        this.if_(c, () => this.isSock(c, O), () => {
          asSock();
          this.sset(c, S, S_LOOKUP, () => c.i32Const(0));
          c.localGet(S);
          c.localGet(A);
          c.localGet(PTR);
          c.call(this.connectLookupDoneHelper());
        }, () => {
          asSrv();
          this.vset(c, V, V_LOOKUP, () => c.i32Const(0));
          c.localGet(V);
          c.localGet(A);
          c.localGet(PTR);
          c.call(this.listenLookupAnswerHelper());
        });
      });
      asSock();
      // INC-29 U4: the handshake's outcome and TLS failures (tls.ts).
      if (this.deps.tls !== undefined) {
        const t = this.deps.tls;
        for (const k of [EV_SECURE, EV_TLS_ERROR]) {
          kind(k, () => {
            c.localGet(S);
            c.localGet(KIND);
            c.localGet(A);
            c.localGet(PTR);
            c.localGet(LEN);
            c.call(t.event());
          });
        }
      }
      kind(EV_CONNECT, () => {
        // afterConnectMultiple's failure branch, else afterConnect.
        this.if_(c, () => {
          this.sget(c, S, S_MULTI);
          c.localGet(A);
          c.i32Const(0);
          c.i32Ne();
          c.i32And();
        }, () => {
          this.pushAttemptErr(c, S, () => {
            c.localGet(A);
            this.lit(c, "connect");
            this.sget(c, S, S_ATT_ADDR);
            this.sget(c, S, S_PORT);
            c.call(this.hostPortExHelper());
          });
          this.if_(c, () => this.sget(c, S, S_CONNECTING), () => {
            c.localGet(S);
            c.call(this.internalConnectMultipleHelper());
          });
        }, () => {
          c.localGet(S);
          c.localGet(A);
          c.localGet(PTR);
          c.call(this.afterConnectHelper());
        });
      });
      // INC-29 U2: the Agent's freeSocketOnReadGuard as the handle's onread:
      // any read (data, EOF or an error) destroys the pooled socket.
      const freeGuard = (): void => {
        if (this.deps.http === undefined) return;
        this.if_(c, () => this.sget(c, S, S_FREEGUARD), () => {
          c.localGet(S);
          c.refNull(this.deps.errType());
          c.call(this.destroyHelper());
          c.return_();
        });
      };
      kind(EV_DATA, () => {
        freeGuard();
        if (this.deps.http !== undefined) {
          // INC-29 U2: a handle an http parser consumed reads into the
          // parser (Parser::OnStreamRead), not into the socket.
          this.if_(c, () => this.sget(c, S, S_CONSUMED), () => {
            this.if_(c, () => {
              c.localGet(S);
              c.call(this.destroyedHelper());
              c.i32Eqz();
            }, () => {
              c.localGet(S);
              c.localGet(PTR);
              c.localGet(LEN);
              c.call(this.bytesAtHelper());
              c.call(this.deps.http!.consumedRead());
            });
            c.return_();
          });
          // onStreamRead: stream[kUpdateTimer]()
          c.localGet(S);
          c.call(this.unrefTimerHelper());
        }
        // onStreamRead, nread > 0.
        this.if_(c, () => {
          c.localGet(S);
          c.call(this.destroyedHelper());
          c.i32Eqz();
        }, () => {
          c.localGet(S);
          c.localGet(PTR);
          c.localGet(LEN);
          c.call(this.bytesAtHelper());
          c.call(this.pushHelper());
          this.excReturn(c);
          c.i32Eqz();
          c.ifVoid();
          this.sset(c, S, S_READING, () => c.i32Const(0));
          this.if_(c, () => {
            c.localGet(S);
            c.call(this.destroyedHelper());
            c.i32Eqz();
          }, () => {
            c.i32Const(OP_READ_STOP);
            c.i32Const(0);
            c.i32Const(0);
            this.sget(c, S, S_H);
            c.i32Const(0);
            this.netCall(c);
            c.localSet(R);
            this.if_(c, () => {
              c.localGet(R);
              c.i32Const(0);
              c.i32GtS();
            }, () => this.trap(c));
            this.if_(c, () => {
              c.localGet(R);
              c.i32Const(0);
              c.i32LtS();
            }, () => {
              c.localGet(S);
              c.localGet(R);
              this.lit(c, "read");
              c.call(this.errnoExHelper());
              c.call(this.destroyHelper());
            });
          });
          c.end();
        });
      });
      kind(EV_EOF, () => {
        // onStreamRead, UV_EOF: push(null) then read(0).
        this.sset(c, S, S_READING, () => c.i32Const(0));
        freeGuard();
        // INC-29 U2: stream[kUpdateTimer]() (a consumed handle passes its
        // read errors to this listener too).
        if (this.deps.http !== undefined) {
          c.localGet(S);
          c.call(this.unrefTimerHelper());
        }
        this.if_(c, () => {
          this.sbits(c, S, S_RS, kEndEmitted);
          c.i32Eqz();
        }, () => {
          c.localGet(S);
          c.call(this.pushNullHelper());
          this.excReturn(c);
          c.localGet(S);
          c.f64Const(0);
          c.call(this.readHelper());
          c.drop();
        });
      });
      kind(EV_READ_ERROR, () => {
        this.sset(c, S, S_READING, () => c.i32Const(0));
        freeGuard();
        if (this.deps.http !== undefined) {
          c.localGet(S);
          c.call(this.unrefTimerHelper());
        }
        c.localGet(S);
        c.localGet(A);
        this.lit(c, "read");
        c.call(this.errnoExHelper());
        c.call(this.destroyHelper());
      });
      kind(EV_WRITE_DONE, () => {
        // onWriteComplete(status)
        this.if_(c, () => {
          this.sget(c, S, S_WPEND);
          c.i32Eqz();
        }, () => this.trap(c));
        this.sset(c, S, S_WPEND, () => c.i32Const(0));
        c.localGet(S);
        c.localGet(A);
        c.i32Const(0);
        c.i32LtS();
        c.ifResult(this.errRef);
        c.localGet(A);
        this.lit(c, "write");
        c.call(this.errnoExHelper());
        c.else_();
        c.refNull(this.deps.errType());
        c.end();
        c.call(this.onwriteHelper());
      });
      this.trap(c);
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    isSock: (typeof netbEventsPart)["isSock"];
    isSrv: (typeof netbEventsPart)["isSrv"];
    eventHelper: (typeof netbEventsPart)["eventHelper"];
  }
}
