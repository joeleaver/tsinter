/* DgramBuilder part: linear memory: the staging base, u32 loads and
 * stores, staging an address for the host and reading back the
 * bound address.
 *
 * Installed on DgramBuilder.prototype by installPart (dgram.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { U_LADDR, U_LPORT } from "./layout.js";
import type { DgramBuilder } from "../dgram.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dgramMemoryPart = {
  /* ── linear memory ────────────────────────────────────────────────── */

  base($: A, local: number): void {
    $.put(local, $.and($.add($.g(this.deps.stageCursor()), $.i(3)), $.i(-4)));
  },

  loadU32($: A, addr: X): X {
    return () => {
      addr();
      $.c.i32Load16U();
      addr();
      $.c.i32Const(2);
      $.c.i32Add();
      $.c.i32Load16U();
      $.c.i32Const(16);
      $.c.i32Shl();
      $.c.i32Or();
    };
  },

  storeU32($: A, addr: X, v: X): void {
    $.do(addr, v);
    $.c.i32Store();
  },

  /** Stage (u32 port, u32 family, the address run) at ptr -> the next ptr. */
  stageAddrFn(): number {
    return this.fn("stageAddr", [I32, I32, this.strRef], [I32], (f, $) => {
      const [P, PORT, S] = [0, 1, 2];
      const I = f.local(I32);
      const N = f.local(I32);
      this.storeU32($, $.l(P), $.l(PORT));
      this.storeU32($, $.add($.l(P), $.i(4)), $.i(4));
      $.put(N, $.alen($.l(S)));
      this.storeU32($, $.add($.l(P), $.i(8)), $.l(N));
      $.for(I, $.i(0), $.l(N), () => {
        $.do($.add($.add($.l(P), $.i(12)), $.shl($.l(I), $.i(1))), $.agetU(this.S, $.l(S), $.l(I)));
        f.c.i32Store8();
        $.do($.add($.add($.l(P), $.i(13)), $.shl($.l(I), $.i(1))), $.shrU($.agetU(this.S, $.l(S), $.l(I)), $.i(8)));
        f.c.i32Store8();
      });
      $.do($.add($.add($.l(P), $.i(12)), $.and($.add($.shl($.l(N), $.i(1)), $.i(3)), $.i(-4))));
    });
  },

  /** The reply's (u32 port, u32 family, address run) at ptr into the socket. */
  readLocalFn(): number {
    return this.fn("readLocal", [this.udpRef(), I32], [], (f, $) => {
      const [U, P] = [0, 1];
      $.set(this.udpT(), U_LPORT, $.l(U), this.loadU32($, $.l(P)));
      $.set(this.udpT(), U_LADDR, $.l(U), $.call(this.net.readRunHelper(), $.add($.l(P), $.i(8))));
    });
  },
} satisfies ThisType<DgramBuilder> & PartMethods;

declare module "../dgram.js" {
  interface DgramBuilder {
    base: (typeof dgramMemoryPart)["base"];
    loadU32: (typeof dgramMemoryPart)["loadU32"];
    storeU32: (typeof dgramMemoryPart)["storeU32"];
    stageAddrFn: (typeof dgramMemoryPart)["stageAddrFn"];
    readLocalFn: (typeof dgramMemoryPart)["readLocalFn"];
  }
}
