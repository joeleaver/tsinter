/* DgramBuilder part: the socket and its bind: createSocket, the health
 * check, bind's state machine (the lookup, 'listening', the queue of
 * work deferred until it) and port validation.
 *
 * Installed on DgramBuilder.prototype by installPart (dgram.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { OP_UDP_BIND, OP_UDP_RECV_START } from "./codes.js";
import {
  EQ_REF,
  U_H,
  U_BIND,
  U_REUSE,
  U_RECV,
  U_CLOSED,
  U_QUEUE,
  U_QN,
  U_QSET,
  U_LSUCC,
  DGRAM_LISTS,
} from "./layout.js";
import type { DgramBuilder } from "../dgram.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dgramBindPart = {
  /* ── the socket ───────────────────────────────────────────────────── */

  /** dgram.createSocket('udp4' | { type: 'udp4', reuseAddr }) */
  newFn(): number {
    return this.fn("new", [I32], [this.udpRef()], (f, $) => {
      const U = f.local(this.udpRef());
      $.put(U, $.raw((c) => c.structNewDefault(this.udpT())));
      $.set(this.udpT(), U_REUSE, $.l(U), $.l(0));
      $.do($.l(U));
    });
  },

  /** healthCheck: 1, or 0 with ERR_SOCKET_DGRAM_NOT_RUNNING pending. */
  healthFn(): number {
    return this.fn("health", [this.udpRef()], [I32], (f, $) => {
      $.if($.get(this.udpT(), U_CLOSED, $.l(0)), () => {
        this.throwErr($, "%Error", this.lit($, "Not running"), "ERR_SOCKET_DGRAM_NOT_RUNNING");
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },

  /** The address an IPv4 lookup answers for an IP literal, or the fence
   * for a host name (dns.lookup has no lowering under dgram here). 1 / 0. */
  lookupCheckFn(): number {
    return this.fn("lookupCheck", [this.strRef], [I32], (f, $) => {
      $.if($.ne($.call(this.net.isIPHelper(), $.l(0)), $.i(4)), () => {
        this.fence($, "a dgram address other than an IPv4 literal (a dns.lookup)");
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },

  /** Socket.prototype.bind(port, address[, cb]) — `cb` null is none.
   * 1, or 0 with the error pending. */
  bindFn(): number {
    return this.fn("bind", [this.udpRef(), F64, this.strRef, this.ref(this.deps.voidClos().clos)], [I32], (f, $) => {
      const [U, PORT, ADDR0, CB] = [0, 1, 2, 3];
      const ADDR = f.local(this.strRef);
      const W = f.local(EQ_REF);
      $.if($.not($.call(this.healthFn(), $.l(U))), () => $.ret($.i(0)));
      $.if($.ne($.get(this.udpT(), U_BIND, $.l(U)), $.i(0)), () => {
        this.throwErr($, "%Error", this.lit($, "Socket is already bound"), "ERR_SOCKET_ALREADY_BOUND");
        $.ret($.i(0));
      });
      $.set(this.udpT(), U_BIND, $.l(U), $.i(1));
      $.if($.notNull($.l(CB)), () => {
        // removeListeners on 'error', onListening on 'listening': each
        // removes both, so both closures share one cell holding them.
        $.put(W, $.raw((c) => c.structNewDefault(this.pairT())));
        $.set(this.pairT(), 0, $.cast(this.pairT(), $.l(W)), this.clos($, this.onListeningFn(), { a: $.l(U), b: $.l(CB), c: $.l(W) }));
        $.set(this.pairT(), 1, $.cast(this.pairT(), $.l(W)), this.clos($, this.removeListenersFn(), { a: $.l(U), c: $.l(W) }, "err"));
        this.on($, DGRAM_LISTS.ERROR, $.l(U), $.get(this.pairT(), 1, $.cast(this.pairT(), $.l(W))));
        this.on($, DGRAM_LISTS.LISTENING, $.l(U), $.get(this.pairT(), 0, $.cast(this.pairT(), $.l(W))));
      });
      // port || 0 through the handle's uint conversion: this tier binds
      // integer ports in 0..65535 only.
      $.if($.either($.dne($.raw((c) => {
        c.localGet(PORT);
        c.f64Trunc();
      }), $.l(PORT)), $.either($.dlt($.l(PORT), $.d(0)), $.dgt($.l(PORT), $.d(65535)))), () => {
        $.if($.deq($.l(PORT), $.l(PORT)), () => {
          this.fence($, "a dgram bind port outside 0..65535");
          $.ret($.i(0));
        });
        $.put(PORT, $.d(0));
      });
      // Defaulting address for bind to all interfaces
      $.put(ADDR, $.sel(this.strRef, $.gt($.alen($.l(ADDR0)), $.i(0)), $.l(ADDR0), this.lit($, "0.0.0.0")));
      $.if($.not($.call(this.lookupCheckFn(), $.l(ADDR))), () => $.ret($.i(0)));
      // the lookup's nextTick for an IP literal
      this.nextTick($, this.afterBindLookupFn(), { a: $.l(U), b: $.l(ADDR), x: $.l(PORT) });
      $.do($.i(1));
    });
  },

  /** The cell bind's two listeners share: (onListening, removeListeners). */
  pairT(): number {
    return this.type("pair", () =>
      this.mb.openStructType("dgram:pair", [
        { storage: EQ_REF, mutable: true },
        { storage: EQ_REF, mutable: true },
      ]),
    );
  },

  /** removeListeners(): both of bind's listeners off (c = the cell). */
  removeBoth($: A, u: X, cell: X): void {
    $.run(this.removeFn(DGRAM_LISTS.ERROR), u, $.get(this.pairT(), 1, $.cast(this.pairT(), cell)));
    $.run(this.removeFn(DGRAM_LISTS.LISTENING), u, $.get(this.pairT(), 0, $.cast(this.pairT(), cell)));
  },

  /** bind's onListening (env a = socket, b = cb, c = the cell) */
  onListeningFn(): number {
    return this.tick("onListening", ($, e, f) => {
      const U = f.local(this.udpRef());
      $.put(U, $.cast(this.udpT(), $.l(e.a)));
      this.removeBoth($, $.l(U), $.l(e.cc));
      this.callVoid($, $.l(e.b));
    });
  },

  /** bind's removeListeners on 'error' (env a = socket, c = the cell) */
  removeListenersFn(): number {
    return this.tick("removeListeners", ($, e, f) => {
      const U = f.local(this.udpRef());
      $.put(U, $.cast(this.udpT(), $.l(e.a)));
      this.removeBoth($, $.l(U), $.l(e.cc));
    }, "err");
  },

  /** The bind lookup's callback (env a = socket, b = ip, x = port). */
  afterBindLookupFn(): number {
    return this.tick("afterBindLookup", ($, e, f) => {
      const U = f.local(this.udpRef());
      const BASE = f.local(I32);
      const R = f.local(I32);
      const P = f.local(I32);
      $.put(U, $.cast(this.udpT(), $.l(e.a)));
      // Handle has been closed in the mean time
      $.if($.get(this.udpT(), U_CLOSED, $.l(U)), () => $.ret());
      this.deps.ensureCapacity(f.c, () => $.do($.add($.shl($.alen($.flatCast(this.S, $.l(e.b))), $.i(1)), $.i(64))));
      this.base($, BASE);
      $.put(P, $.call(this.stageAddrFn(), $.l(BASE), $.d2i($.l(e.x)), $.flatCast(this.S, $.l(e.b))));
      // flags: bit 0 reuseAddr
      this.storeU32($, $.l(P), $.get(this.udpT(), U_REUSE, $.l(U)));
      $.put(R, $.call(this.deps.netCallFunc(), $.i(OP_UDP_BIND), $.l(BASE), $.add($.sub($.l(P), $.l(BASE)), $.i(4)), $.i(0), $.i(0)));
      $.if($.lt($.l(R), $.i(0)), () => {
        $.set(this.udpT(), U_BIND, $.l(U), $.i(0));
        $.run(this.emitErrorFn(), $.l(U), $.call(this.net.hostPortExHelper(), $.l(R), this.lit($, "bind"), $.flatCast(this.S, $.l(e.b)), $.d2i($.l(e.x))));
        $.ret();
      });
      $.if($.eq($.l(R), $.i(0)), () => this.trap($));
      $.set(this.udpT(), U_H, $.l(U), $.l(R));
      $.run(this.net.tableSetHelper(), $.l(R), $.l(U));
      $.run(this.readLocalFn(), $.l(U), $.l(BASE));
      // startListening: recvStart, receiving, BOUND, emit('listening')
      $.if($.ne($.call(this.deps.netCallFunc(), $.i(OP_UDP_RECV_START), $.i(0), $.i(0), $.l(R), $.i(0)), $.i(0)), () => this.trap($));
      $.set(this.udpT(), U_RECV, $.l(U), $.i(1));
      $.set(this.udpT(), U_BIND, $.l(U), $.i(2));
      $.drop($.call(this.emitFn(DGRAM_LISTS.LISTENING), $.l(U)));
    });
  },

  /** enqueue(self, fn) */
  enqueueFn(): number {
    return this.fn("enqueue", [this.udpRef(), EQ_REF], [], (f, $) => {
      const [U, CL] = [0, 1];
      const NA = f.local(this.ref(this.eqArrT));
      const T = this.udpT();
      $.if($.not($.get(T, U_QSET, $.l(U))), () => {
        $.set(T, U_QSET, $.l(U), $.i(1));
        $.set(T, U_QUEUE, $.l(U), $.anew(this.eqArrT, $.i(4)));
        $.set(T, U_QN, $.l(U), $.i(0));
        $.set(T, U_LSUCC, $.l(U), this.clos($, this.onListenSuccessFn(), { a: $.l(U) }));
        this.on($, DGRAM_LISTS.LISTENING, $.l(U), $.get(T, U_LSUCC, $.l(U)), true);
      });
      const arr = $.get(T, U_QUEUE, $.l(U));
      const n = $.get(T, U_QN, $.l(U));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.eqArrT, $.shl($.alen(arr), $.i(1))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.eqArrT, this.eqArrT);
        $.set(T, U_QUEUE, $.l(U), $.l(NA));
      });
      $.aset(this.eqArrT, arr, n, $.l(CL));
      $.set(T, U_QN, $.l(U), $.add(n, $.i(1)));
    });
  },

  /** onListenSuccess -> clearQueue */
  onListenSuccessFn(): number {
    return this.tick("onListenSuccess", ($, e, f) => {
      const U = f.local(this.udpRef());
      const Q = f.local(this.ref(this.eqArrT));
      const N = f.local(I32);
      const I = f.local(I32);
      const T = this.udpT();
      $.put(U, $.cast(T, $.l(e.a)));
      $.put(Q, $.get(T, U_QUEUE, $.l(U)));
      $.put(N, $.get(T, U_QN, $.l(U)));
      $.set(T, U_QSET, $.l(U), $.i(0));
      $.set(T, U_QUEUE, $.l(U), $.nul(this.eqArrT));
      $.set(T, U_QN, $.l(U), $.i(0));
      $.for(I, $.i(0), $.l(N), () => {
        this.callVoid($, $.aget(this.eqArrT, $.l(Q), $.l(I)));
        this.excReturn($);
      });
    });
  },

  /** validatePort(port, 'Port', false) over a number: 1, or 0 with
   * ERR_SOCKET_BAD_PORT pending. */
  portFn(): number {
    return this.fn("port", [F64], [I32], (f, $) => {
      const P = 0;
      $.if($.either($.either($.dne($.raw((c) => {
        c.localGet(P);
        c.f64Trunc();
      }), $.l(P)), $.dle($.l(P), $.d(0))), $.dgt($.l(P), $.d(65535))), () => {
        this.throwErr($, "%RangeError", this.cat($, this.lit($, "Port should be > 0 and < 65536. Received type number ("), $.call(this.deps.f64ToStr(), $.l(P)), this.lit($, ").")), "ERR_SOCKET_BAD_PORT");
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },
} satisfies ThisType<DgramBuilder> & PartMethods;

declare module "../dgram.js" {
  interface DgramBuilder {
    newFn: (typeof dgramBindPart)["newFn"];
    healthFn: (typeof dgramBindPart)["healthFn"];
    lookupCheckFn: (typeof dgramBindPart)["lookupCheckFn"];
    bindFn: (typeof dgramBindPart)["bindFn"];
    pairT: (typeof dgramBindPart)["pairT"];
    removeBoth: (typeof dgramBindPart)["removeBoth"];
    onListeningFn: (typeof dgramBindPart)["onListeningFn"];
    removeListenersFn: (typeof dgramBindPart)["removeListenersFn"];
    afterBindLookupFn: (typeof dgramBindPart)["afterBindLookupFn"];
    enqueueFn: (typeof dgramBindPart)["enqueueFn"];
    onListenSuccessFn: (typeof dgramBindPart)["onListenSuccessFn"];
    portFn: (typeof dgramBindPart)["portFn"];
  }
}
