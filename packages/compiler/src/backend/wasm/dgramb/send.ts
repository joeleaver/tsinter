/* DgramBuilder part: Socket.prototype.send once its arguments are
 * checked: deferred until bound, then one datagram to the host.
 *
 * Installed on DgramBuilder.prototype by installPart (dgram.ts). */
import { F64, I32 } from "../module.js";
import { OP_UDP_SEND } from "./codes.js";
import { U_H, U_BIND, U_CONN } from "./layout.js";
import type { DgramBuilder } from "../dgram.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dgramSendPart = {
  /** send(bytes, port, address) after the ladder: the healthCheck, the
   * implicit bind, the queue, the lookup, doSend. `port` 0 = connected. */
  sendFn(): number {
    return this.fn("send", [this.udpRef(), this.bytesRef, F64, this.strRef], [I32], (f, $) => {
      const [U, B, PORT, ADDR] = [0, 1, 2, 3];
      const T = this.udpT();
      $.if($.not($.call(this.healthFn(), $.l(U))), () => $.ret($.i(0)));
      $.if($.eq($.get(T, U_BIND, $.l(U)), $.i(0)), () => {
        $.if($.not($.call(this.bindFn(), $.l(U), $.d(0), this.lit($, ""), $.nul(this.deps.voidClos().clos))), () => $.ret($.i(0)));
      });
      $.if($.ne($.get(T, U_BIND, $.l(U)), $.i(2)), () => {
        $.run(this.enqueueFn(), $.l(U), this.clos($, this.sendLaterFn(), { a: $.l(U), b: $.l(B), c: $.l(ADDR), x: $.l(PORT) }));
        $.ret($.i(1));
      });
      $.do($.call(this.sendBoundFn(), $.l(U), $.l(B), $.l(PORT), $.l(ADDR)));
    });
  },

  /** send(msg, port, address) with a string or Buffer datagram: an
   * unconnected socket validates the port first. 1 / 0. */
  sendTypedFn(): number {
    return this.fn("sendTyped", [this.udpRef(), this.bytesRef, F64, this.strRef], [I32], (f, $) => {
      const [U, B, PORT, ADDR] = [0, 1, 2, 3];
      const CONN = f.local(I32);
      $.put(CONN, $.eq($.get(this.udpT(), U_CONN, $.l(U)), $.i(2)));
      $.if($.not($.l(CONN)), () => {
        $.if($.not($.call(this.portFn(), $.l(PORT))), () => $.ret($.i(0)));
      });
      $.do($.call(this.sendFn(), $.l(U), $.l(B), $.sel(F64, $.l(CONN), $.d(0), $.l(PORT)), $.l(ADDR)));
    });
  },

  /** The queued send (env a = socket, b = bytes, c = address, x = port):
   * Node re-runs send(list, port, address), its port check included (a
   * string "0" that passed the first check fails this one). */
  sendLaterFn(): number {
    return this.tick("sendLater", ($, e) => {
      $.drop($.call(this.sendTypedFn(), $.cast(this.udpT(), $.l(e.a)), $.cast(this.BT, $.l(e.b)), $.l(e.x), $.flatCast(this.S, $.l(e.cc))));
    });
  },

  /** A bound socket's send: the lookup (unconnected), then doSend. */
  sendBoundFn(): number {
    return this.fn("sendBound", [this.udpRef(), this.bytesRef, F64, this.strRef], [I32], (f, $) => {
      const [U, B, PORT, ADDR0] = [0, 1, 2, 3];
      const ADDR = f.local(this.strRef);
      $.if($.eq($.get(this.udpT(), U_CONN, $.l(U)), $.i(2)), () => {
        $.run(this.doSendFn(), $.l(U), $.l(B), $.d(0), $.nul(this.S));
        $.ret($.i(1));
      });
      $.put(ADDR, $.sel(this.strRef, $.andThen($.notNull($.l(ADDR0)), $.gt($.alen($.l(ADDR0)), $.i(0))), $.l(ADDR0), this.lit($, "127.0.0.1")));
      $.if($.not($.call(this.lookupCheckFn(), $.l(ADDR))), () => $.ret($.i(0)));
      this.nextTick($, this.doSendTickFn(), { a: $.l(U), b: $.l(B), c: $.l(ADDR), x: $.l(PORT) });
      $.do($.i(1));
    });
  },

  doSendTickFn(): number {
    return this.tick("doSendTick", ($, e) => {
      $.run(this.doSendFn(), $.cast(this.udpT(), $.l(e.a)), $.cast(this.BT, $.l(e.b)), $.l(e.x), $.flatCast(this.S, $.l(e.cc)));
    });
  },

  /** doSend: the host's SEND (an error with no callback is dropped, as
   * Node's doSend drops it). */
  doSendFn(): number {
    return this.fn("doSend", [this.udpRef(), this.bytesRef, F64, this.strRef], [], (f, $) => {
      const [U, B, PORT, ADDR] = [0, 1, 2, 3];
      const BASE = f.local(I32);
      const P = f.local(I32);
      const I = f.local(I32);
      const N = f.local(I32);
      const BUF = f.local(this.ref(this.deps.bufType()));
      const OFF = f.local(I32);
      const T = this.udpT();
      // closed in the mean time
      $.if($.eq($.get(T, U_H, $.l(U)), $.i(0)), () => $.ret());
      $.put(N, $.get(this.BT, 2, $.l(B)));
      $.put(BUF, $.get(this.BT, 0, $.l(B)));
      $.put(OFF, $.get(this.BT, 1, $.l(B)));
      this.deps.ensureCapacity(f.c, () => $.do($.add($.l(N), $.add($.sel(I32, $.isNull($.l(ADDR)), $.i(0), $.shl($.alen($.l(ADDR)), $.i(1))), $.i(64)))));
      this.base($, BASE);
      $.put(P, $.call(this.stageAddrFn(), $.l(BASE), $.d2i($.l(PORT)), $.sel(this.strRef, $.isNull($.l(ADDR)), this.lit($, ""), $.l(ADDR))));
      this.storeU32($, $.l(P), $.l(N));
      $.for(I, $.i(0), $.l(N), () => {
        $.do($.add($.add($.l(P), $.i(4)), $.l(I)), $.agetU(this.deps.bufType(), $.l(BUF), $.add($.l(OFF), $.l(I))));
        f.c.i32Store8();
      });
      $.put(P, $.add($.add($.l(P), $.i(4)), $.and($.add($.l(N), $.i(3)), $.i(-4))));
      $.drop($.call(this.deps.netCallFunc(), $.i(OP_UDP_SEND), $.l(BASE), $.sub($.l(P), $.l(BASE)), $.get(T, U_H, $.l(U)), $.i(0)));
    });
  },
} satisfies ThisType<DgramBuilder> & PartMethods;

declare module "../dgram.js" {
  interface DgramBuilder {
    sendFn: (typeof dgramSendPart)["sendFn"];
    sendTypedFn: (typeof dgramSendPart)["sendTypedFn"];
    sendLaterFn: (typeof dgramSendPart)["sendLaterFn"];
    sendBoundFn: (typeof dgramSendPart)["sendBoundFn"];
    doSendTickFn: (typeof dgramSendPart)["doSendTickFn"];
    doSendFn: (typeof dgramSendPart)["doSendFn"];
  }
}
