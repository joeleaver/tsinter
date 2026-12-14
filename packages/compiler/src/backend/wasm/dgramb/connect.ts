/* DgramBuilder part: Socket.prototype.connect: its state machine, the
 * implicit bind before it, 'connect' and its errors.
 *
 * Installed on DgramBuilder.prototype by installPart (dgram.ts). */
import { F64, I32 } from "../module.js";
import { OP_UDP_CONNECT } from "./codes.js";
import { U_H, U_BIND, U_CONN, U_CLOSED, DGRAM_LISTS } from "./layout.js";
import type { DgramBuilder } from "../dgram.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dgramConnectPart = {
  /** Socket.prototype.connect(port, address[, cb]) -> 1 / 0 (error pending). */
  connectFn(): number {
    return this.fn("connect", [this.udpRef(), F64, this.strRef, this.ref(this.deps.voidClos().clos)], [I32], (f, $) => {
      const [U, PORT, ADDR, CB] = [0, 1, 2, 3];
      $.if($.not($.call(this.portFn(), $.l(PORT))), () => $.ret($.i(0)));
      $.if($.ne($.get(this.udpT(), U_CONN, $.l(U)), $.i(0)), () => {
        this.throwErr($, "%Error", this.lit($, "Already connected"), "ERR_SOCKET_DGRAM_IS_CONNECTED");
        $.ret($.i(0));
      });
      $.set(this.udpT(), U_CONN, $.l(U), $.i(1));
      $.if($.eq($.get(this.udpT(), U_BIND, $.l(U)), $.i(0)), () => {
        $.if($.not($.call(this.bindFn(), $.l(U), $.d(0), this.lit($, ""), $.nul(this.deps.voidClos().clos))), () => $.ret($.i(0)));
      });
      $.if($.ne($.get(this.udpT(), U_BIND, $.l(U)), $.i(2)), () => {
        $.run(this.enqueueFn(), $.l(U), this.clos($, this.connectNowFn(), { a: $.l(U), b: $.l(ADDR), c: $.l(CB), x: $.l(PORT) }));
        $.ret($.i(1));
      });
      $.drop($.call(this.connectInnerFn(), $.l(U), $.l(PORT), $.l(ADDR), $.l(CB)));
      $.do($.i(1));
    });
  },

  /** The queued _connect (env a = socket, b = address, c = cb, x = port). */
  connectNowFn(): number {
    return this.tick("connectNow", ($, e) => {
      $.drop($.call(this.connectInnerFn(), $.cast(this.udpT(), $.l(e.a)), $.l(e.x), $.flatCast(this.S, $.l(e.b)), $.cast(this.deps.voidClos().clos, $.l(e.cc))));
    });
  },

  /** _connect(port, address, callback) -> i32 */
  connectInnerFn(): number {
    return this.fn("connectInner", [this.udpRef(), F64, this.strRef, this.ref(this.deps.voidClos().clos)], [I32], (f, $) => {
      const [U, PORT, ADDR0, CB] = [0, 1, 2, 3];
      const ADDR = f.local(this.strRef);
      $.if($.notNull($.l(CB)), () => this.on($, DGRAM_LISTS.CONNECT, $.l(U), $.l(CB), true));
      // lookup4: address || '127.0.0.1'
      $.put(ADDR, $.sel(this.strRef, $.gt($.alen($.l(ADDR0)), $.i(0)), $.l(ADDR0), this.lit($, "127.0.0.1")));
      $.if($.not($.call(this.lookupCheckFn(), $.l(ADDR))), () => $.ret($.i(0)));
      this.nextTick($, this.doConnectFn(), { a: $.l(U), b: $.l(ADDR), c: $.l(CB), x: $.l(PORT) });
      $.do($.i(1));
    });
  },

  /** doConnect(ex, self, ip, address, port, callback) (env a = socket,
   * b = ip (the address, an IP literal), c = cb, x = port) */
  doConnectFn(): number {
    return this.tick("doConnect", ($, e, f) => {
      const U = f.local(this.udpRef());
      const BASE = f.local(I32);
      const P = f.local(I32);
      const R = f.local(I32);
      const T = this.udpT();
      $.put(U, $.cast(T, $.l(e.a)));
      $.if($.get(T, U_CLOSED, $.l(U)), () => $.ret());
      this.deps.ensureCapacity(f.c, () => $.do($.add($.shl($.alen($.flatCast(this.S, $.l(e.b))), $.i(1)), $.i(64))));
      this.base($, BASE);
      $.put(P, $.call(this.stageAddrFn(), $.l(BASE), $.d2i($.l(e.x)), $.flatCast(this.S, $.l(e.b))));
      $.put(R, $.call(this.deps.netCallFunc(), $.i(OP_UDP_CONNECT), $.l(BASE), $.sub($.l(P), $.l(BASE)), $.get(T, U_H, $.l(U)), $.i(0)));
      $.if($.lt($.l(R), $.i(0)), () => {
        $.set(T, U_CONN, $.l(U), $.i(0));
        this.nextTick($, this.connectErrorFn(), { a: $.l(U), b: $.call(this.net.hostPortExHelper(), $.l(R), this.lit($, "connect"), $.flatCast(this.S, $.l(e.b)), $.d2i($.l(e.x))), c: $.l(e.cc) });
        $.ret();
      });
      $.if($.ne($.l(R), $.i(0)), () => this.trap($));
      $.run(this.readLocalFn(), $.l(U), $.l(BASE));
      $.set(T, U_CONN, $.l(U), $.i(2));
      this.nextTick($, this.emitConnectFn(), { a: $.l(U) });
    });
  },

  emitConnectFn(): number {
    return this.tick("emitConnect", ($, e) => {
      $.drop($.call(this.emitFn(DGRAM_LISTS.CONNECT), $.cast(this.udpT(), $.l(e.a))));
    });
  },

  /** doConnect's failure tick (env a = socket, b = err, c = cb) */
  connectErrorFn(): number {
    return this.tick("connectError", ($, e, f) => {
      const U = f.local(this.udpRef());
      $.put(U, $.cast(this.udpT(), $.l(e.a)));
      $.if($.notNull($.l(e.cc)), () => {
        // removeListener('connect', callback); callback(ex) — the lowered
        // callback takes no argument
        $.run(this.removeFn(DGRAM_LISTS.CONNECT), $.l(U), $.l(e.cc));
        this.callVoid($, $.l(e.cc));
      }, () => $.run(this.emitErrorFn(), $.l(U), $.cast(this.deps.errType(), $.l(e.b))));
    });
  },
} satisfies ThisType<DgramBuilder> & PartMethods;

declare module "../dgram.js" {
  interface DgramBuilder {
    connectFn: (typeof dgramConnectPart)["connectFn"];
    connectNowFn: (typeof dgramConnectPart)["connectNowFn"];
    connectInnerFn: (typeof dgramConnectPart)["connectInnerFn"];
    doConnectFn: (typeof dgramConnectPart)["doConnectFn"];
    emitConnectFn: (typeof dgramConnectPart)["emitConnectFn"];
    connectErrorFn: (typeof dgramConnectPart)["connectErrorFn"];
  }
}
