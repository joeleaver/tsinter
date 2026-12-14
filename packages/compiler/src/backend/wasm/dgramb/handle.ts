/* DgramBuilder part: the rest of a socket handle's life: close,
 * address(), ref/unref, and netb/'s alive and event hooks.
 *
 * Installed on DgramBuilder.prototype by installPart (dgram.ts). */
import { F64, I32 } from "../module.js";
import { OP_CLOSE, EV_UDP_MESSAGE, EV_UDP_ERROR } from "./codes.js";
import { EQ_HEAP, U_H, U_UNREF, U_RECV, U_CLOSED, U_LADDR, U_LPORT, U_QSET, DGRAM_LISTS } from "./layout.js";
import type { DgramBuilder } from "../dgram.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dgramHandlePart = {
  /** Socket.prototype.close([cb]) */
  closeFn(): number {
    return this.fn("close", [this.udpRef(), this.ref(this.deps.voidClos().clos)], [I32], (f, $) => {
      const [U, CB] = [0, 1];
      const T = this.udpT();
      $.if($.notNull($.l(CB)), () => this.on($, DGRAM_LISTS.CLOSE, $.l(U), $.l(CB)));
      $.if($.get(T, U_QSET, $.l(U)), () => {
        $.run(this.enqueueFn(), $.l(U), this.clos($, this.closeLaterFn(), { a: $.l(U) }));
        $.ret($.i(1));
      });
      $.if($.not($.call(this.healthFn(), $.l(U))), () => $.ret($.i(0)));
      // stopReceiving; handle.close(); state.handle = null
      $.set(T, U_RECV, $.l(U), $.i(0));
      $.if($.ne($.get(T, U_H, $.l(U)), $.i(0)), () => {
        $.if($.ne($.call(this.deps.netCallFunc(), $.i(OP_CLOSE), $.i(0), $.i(0), $.get(T, U_H, $.l(U)), $.i(0)), $.i(0)), () => this.trap($));
        $.run(this.net.tableSetHelper(), $.get(T, U_H, $.l(U)), $.nul(EQ_HEAP));
        $.set(T, U_H, $.l(U), $.i(0));
      });
      $.set(T, U_CLOSED, $.l(U), $.i(1));
      this.nextTick($, this.closeTickFn(), { a: $.l(U) });
      $.do($.i(1));
    });
  },

  closeLaterFn(): number {
    return this.tick("closeLater", ($, e) => {
      $.drop($.call(this.closeFn(), $.cast(this.udpT(), $.l(e.a)), $.nul(this.deps.voidClos().clos)));
    });
  },

  closeTickFn(): number {
    return this.tick("socketCloseNT", ($, e) => {
      $.drop($.call(this.emitFn(DGRAM_LISTS.CLOSE), $.cast(this.udpT(), $.l(e.a))));
    });
  },

  /** socket.address(): the parts (address, port); 0 with the error pending. */
  addressCheckFn(): number {
    return this.fn("addressCheck", [this.udpRef()], [I32], (f, $) => {
      $.if($.not($.call(this.healthFn(), $.l(0))), () => $.ret($.i(0)));
      $.if($.eq($.get(this.udpT(), U_H, $.l(0)), $.i(0)), () => {
        // getsockname on a socket with no fd: EBADF
        $.do($.call(this.net.errnoExHelper(), $.raw((c) => this.net.emitErrnoNum(c, "EBADF")), this.lit($, "getsockname")));
        this.deps.throwStack(f.c);
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },

  addrStrFn(): number {
    return this.fn("addrStr", [this.udpRef()], [this.strRef], (f, $) => $.do($.get(this.udpT(), U_LADDR, $.l(0))));
  },

  addrPortFn(): number {
    return this.fn("addrPort", [this.udpRef()], [F64], (f, $) => $.do($.i2d($.get(this.udpT(), U_LPORT, $.l(0)))));
  },

  refFn(on: boolean): number {
    return this.fn(on ? "ref" : "unref", [this.udpRef()], [], (f, $) => $.set(this.udpT(), U_UNREF, $.l(0), $.i(on ? 0 : 1)));
  },

  /** netb/deps.ts's alive hook: the handle is open, receiving and ref'd. */
  aliveFn(): number {
    return this.fn("alive", [this.udpRef()], [I32], (f, $) => {
      const T = this.udpT();
      $.do($.both($.both($.ne($.get(T, U_H, $.l(0)), $.i(0)), $.get(T, U_RECV, $.l(0))), $.not($.get(T, U_UNREF, $.l(0)))));
    });
  },

  /** netb/deps.ts's event hook: `(udp, kind, a, ptr, len)`. */
  eventFn(): number {
    return this.fn("event", [this.udpRef(), I32, I32, I32, I32], [], (f, $) => {
      const [U, KIND, A_, PTR, LEN] = [0, 1, 2, 3, 4];
      const ADDR = f.local(this.strRef);
      const PORT = f.local(I32);
      const OFF = f.local(I32);
      const B = f.local(this.bytesRef);
      $.if($.eq($.l(KIND), $.i(EV_UDP_MESSAGE)), () => {
        $.put(PORT, this.loadU32($, $.add($.l(PTR), $.i(4))));
        $.put(ADDR, $.call(this.net.readRunHelper(), $.add($.l(PTR), $.i(8))));
        $.put(OFF, $.add($.i(12), $.and($.add($.shl(this.loadU32($, $.add($.l(PTR), $.i(8))), $.i(1)), $.i(3)), $.i(-4))));
        $.if($.gt($.l(OFF), $.l(LEN)), () => this.trap($));
        $.put(B, $.call(this.net.bytesAtHelper(), $.add($.l(PTR), $.l(OFF)), $.sub($.l(LEN), $.l(OFF))));
        $.drop($.call(this.emitFn(DGRAM_LISTS.MESSAGE), $.l(U), $.l(B), $.l(ADDR), this.lit($, "IPv4"), $.i2d($.l(PORT)), $.i2d($.get(this.BT, 2, $.l(B)))));
        $.ret();
      });
      $.if($.eq($.l(KIND), $.i(EV_UDP_ERROR)), () => {
        $.run(this.emitErrorFn(), $.l(U), $.call(this.net.errnoExHelper(), $.l(A_), this.lit($, "recvmsg")));
        $.ret();
      });
      this.trap($);
    });
  },
} satisfies ThisType<DgramBuilder> & PartMethods;

declare module "../dgram.js" {
  interface DgramBuilder {
    closeFn: (typeof dgramHandlePart)["closeFn"];
    closeLaterFn: (typeof dgramHandlePart)["closeLaterFn"];
    closeTickFn: (typeof dgramHandlePart)["closeTickFn"];
    addressCheckFn: (typeof dgramHandlePart)["addressCheckFn"];
    addrStrFn: (typeof dgramHandlePart)["addrStrFn"];
    addrPortFn: (typeof dgramHandlePart)["addrPortFn"];
    refFn: (typeof dgramHandlePart)["refFn"];
    aliveFn: (typeof dgramHandlePart)["aliveFn"];
    eventFn: (typeof dgramHandlePart)["eventFn"];
  }
}
