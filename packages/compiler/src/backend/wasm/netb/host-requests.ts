/* NetBuilder part: the host requests: LISTEN, CONNECT and RESOLVE
 * through netCall.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { I32 } from "../module.js";
import { OP_LISTEN, OP_CONNECT, OP_RESOLVE } from "./abi.js";
import { EQ_REF, V_PORT, V_FAMILY, V_ADDR } from "./layout.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbHostRequestsPart = {
  /* ── host requests ─────────────────────────────────────────────────── */

  /** LISTEN(address, port, family, flags) -> handle or -errno; the stage
   * of a failure (1 bind, 2 listen) in the `stage` global, and on success
   * the bound port / family / address into the server. */
  listenOpHelper(): number {
    return this.fn("listenOp", [this.srvRef(), this.strRef, I32, I32, I32], [I32], (f) => {
      const c = f.c;
      const V = 0;
      const ADDR = 1;
      const P = 2;
      const FAM = 3;
      const FLAGS = 4;
      const BASE = f.local(I32);
      const END = f.local(I32);
      const R = f.local(I32);
      const g = this.g();
      this.deps.ensureCapacity(c, () => {
        c.i32Const(16 + 3);
        this.runSize(c, ADDR);
        c.i32Add();
        // The reply's run can be longer than the request's (the bound
        // address): reserve room for an IPv6 text.
        c.i32Const(4 + 2 * 64);
        c.i32Add();
      });
      this.base(c, BASE);
      this.storeU32(c, BASE, 0, () => c.localGet(P));
      this.storeU32(c, BASE, 4, () => c.localGet(FAM));
      this.storeU32(c, BASE, 8, () => c.localGet(FLAGS));
      this.storeU32(c, BASE, 12, () => c.i32Const(511));
      c.localGet(ADDR);
      c.localGet(BASE);
      c.i32Const(16);
      c.i32Add();
      c.i32Const(0);
      c.call(this.deps.stageRun());
      c.localSet(END);
      c.i32Const(OP_LISTEN);
      c.localGet(BASE);
      c.localGet(END);
      c.localGet(BASE);
      c.i32Sub();
      c.i32Const(0);
      c.i32Const(0);
      this.netCall(c);
      c.localTee(R);
      c.i32Eqz();
      c.ifVoid();
      this.trap(c);
      c.end();
      this.loadU32(c, BASE, 0);
      c.globalSet(g.stage);
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(0);
        c.i32GtS();
      }, () => {
        this.vset(c, V, V_PORT, () => this.loadU32(c, BASE, 4));
        this.vset(c, V, V_FAMILY, () => this.loadU32(c, BASE, 8));
        this.vset(c, V, V_ADDR, () => {
          c.localGet(BASE);
          c.i32Const(12);
          c.i32Add();
          c.call(this.readRunHelper());
        });
      });
      c.localGet(R);
    });
  },

  /** CONNECT(address, port, family) -> handle or -errno. */
  connectOpHelper(): number {
    return this.fn("connectOp", [this.strRef, I32, I32], [I32], (f) => {
      const c = f.c;
      const ADDR = 0;
      const BASE = f.local(I32);
      const END = f.local(I32);
      const R = f.local(I32);
      this.deps.ensureCapacity(c, () => {
        c.i32Const(8 + 3);
        this.runSize(c, ADDR);
        c.i32Add();
      });
      this.base(c, BASE);
      this.storeU32(c, BASE, 0, () => c.localGet(1));
      this.storeU32(c, BASE, 4, () => c.localGet(2));
      c.localGet(ADDR);
      c.localGet(BASE);
      c.i32Const(8);
      c.i32Add();
      c.i32Const(0);
      c.call(this.deps.stageRun());
      c.localSet(END);
      c.i32Const(OP_CONNECT);
      c.localGet(BASE);
      c.localGet(END);
      c.localGet(BASE);
      c.i32Sub();
      c.i32Const(0);
      c.i32Const(0);
      this.netCall(c);
      c.localTee(R);
      c.i32Eqz();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(R);
    });
  },

  /** RESOLVE(hostname, family, hints) -> request handle (>= 1); `owner` is
   * the socket or server the answer belongs to. */
  resolveOpHelper(): number {
    return this.fn("resolveOp", [EQ_REF, this.strRef, I32, I32], [I32], (f) => {
      const c = f.c;
      const NAME = 1;
      const BASE = f.local(I32);
      const END = f.local(I32);
      const R = f.local(I32);
      const g = this.g();
      this.deps.ensureCapacity(c, () => {
        c.i32Const(8 + 3);
        this.runSize(c, NAME);
        c.i32Add();
      });
      this.base(c, BASE);
      this.storeU32(c, BASE, 0, () => c.localGet(2));
      this.storeU32(c, BASE, 4, () => c.localGet(3));
      c.localGet(NAME);
      c.localGet(BASE);
      c.i32Const(8);
      c.i32Add();
      c.i32Const(0);
      c.call(this.deps.stageRun());
      c.localSet(END);
      c.i32Const(OP_RESOLVE);
      c.localGet(BASE);
      c.localGet(END);
      c.localGet(BASE);
      c.i32Sub();
      c.i32Const(0);
      c.i32Const(0);
      this.netCall(c);
      c.localTee(R);
      c.i32Const(1);
      c.i32LtS();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(R);
      c.localGet(0);
      c.call(this.tableSetHelper());
      c.globalGet(g.resolving);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(g.resolving);
      c.localGet(R);
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    listenOpHelper: (typeof netbHostRequestsPart)["listenOpHelper"];
    connectOpHelper: (typeof netbHostRequestsPart)["connectOpHelper"];
    resolveOpHelper: (typeof netbHostRequestsPart)["resolveOpHelper"];
  }
}
