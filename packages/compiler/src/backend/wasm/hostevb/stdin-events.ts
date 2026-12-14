/* HostEvBuilder part: stdin's host events (G2): a DATA record's emission,
 * EOF's 'end' and the interfaces it closes, and one record's dispatch.
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { I32 } from "../module.js";
import { EV_HEADER_BYTES, STDIN_EV_DATA, STDIN_EV_EOF, STDIN_EV_ERROR, STDIN_READ_ERROR } from "./abi.js";
import { FLOW_ON, D_CB, D_RL, D_ONCE, D_FIRED } from "./layout.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const hevStdinEventsPart = {
  /** `%w.hev.stdinData(base, plen)` — a DATA record: flowing, the 'data'
   * emission over a copy of the list (a once entry leaves when reached; an
   * interface's entry is its ondata); not flowing, the parked chunk
   * promise. Then the read state, and one checkpoint. */
  stdinDataHelper(): number {
    return this.fn("stdinData", [I32, I32], [], (f) => {
      const c = f.c;
      const BASE = 0;
      const PLEN = 1;
      const ARR = f.local(this.ref(this.deps.bufType()));
      const I = f.local(I32);
      const CHUNK = f.local(this.bytesRef);
      const SNAP = f.local(this.ref(this.dArrT));
      const N = f.local(I32);
      const E = f.local(this.ref(this.dEntT));
      const CB = f.local(this.dataRef);
      const P = f.local(this.deps.promRef());
      const g = this.ig();
      const bufT = this.deps.bufType();
      this.if_(c, () => c.globalGet(g.ended), () => this.trap(c));
      // The chunk, read out of the record before anything runs.
      c.localGet(PLEN);
      c.arrayNewDefault(bufT);
      c.localSet(ARR);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(PLEN);
        c.i32LtU();
      }, () => {
        c.localGet(ARR);
        c.localGet(I);
        c.localGet(BASE);
        c.i32Const(EV_HEADER_BYTES);
        c.i32Add();
        c.localGet(I);
        c.i32Add();
        c.i32Load8U();
        c.arraySet(bufT);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.localGet(ARR);
      c.refAsNonNull();
      c.i32Const(0);
      c.localGet(PLEN);
      c.structNew(this.deps.bytesType());
      c.localSet(CHUNK);
      c.block();
      this.if_(c, () => {
        c.globalGet(g.flowing);
        c.i32Const(FLOW_ON);
        c.i32Eq();
      }, () => {
        c.globalGet(g.dn);
        c.localTee(N);
        c.arrayNewDefault(this.dArrT);
        c.localSet(SNAP);
        this.if_(c, () => c.localGet(N), () => {
          c.localGet(SNAP);
          c.i32Const(0);
          c.globalGet(g.dl);
          c.i32Const(0);
          c.localGet(N);
          c.arrayCopy(this.dArrT, this.dArrT);
        });
        c.i32Const(0);
        c.localSet(I);
        this.while_(c, () => {
          c.localGet(I);
          c.localGet(N);
          c.i32LtS();
        }, () => {
          c.localGet(SNAP);
          c.localGet(I);
          c.arrayGet(this.dArrT);
          c.localSet(E);
          c.block();
          this.if_(c, () => {
            c.localGet(E);
            c.structGet(this.dEntT, D_ONCE);
          }, () => {
            c.localGet(E);
            c.structGet(this.dEntT, D_FIRED);
            c.brIf(1);
            c.localGet(E);
            c.i32Const(1);
            c.structSet(this.dEntT, D_FIRED);
            this.emitRemoveEntry(c, f, this.dArrT, g.dl, g.dn, E, this.dRemoveAt());
          });
          this.if_(c, () => {
            c.localGet(E);
            c.structGet(this.dEntT, D_RL);
            c.refIsNull();
          }, () => {
            const pair = this.deps.dataClos();
            c.localGet(E);
            c.structGet(this.dEntT, D_CB);
            c.localTee(CB);
            c.localGet(CHUNK);
            c.localGet(CB);
            c.structGet(pair.clos, 0);
            c.callRef(pair.fn);
          }, () => {
            c.localGet(E);
            c.structGet(this.dEntT, D_RL);
            c.localGet(CHUNK);
            c.call(this.rlWriteHelper());
          });
          this.deathCheck(c);
          c.end();
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
        });
        c.br(1);
      });
      // Not flowing: the parked chunk promise takes it (the module reads
      // only for one; the host holds what it read after READ_STOP).
      c.globalGet(g.waiter);
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.refNull(this.promTypeIndex());
      c.globalSet(g.waiter);
      this.emitFulfil(c, P, () => c.localGet(CHUNK));
      c.end();
      c.call(this.stdinSyncHelper());
      this.deps.checkpoint(c);
    });
  },

  promTypeIndex(): number {
    const t = this.deps.promRef();
    if (t.kind !== "ref") throw new Error("emitter bug: the promise type is not a reference");
    return t.typeIndex;
  },

  /** `%w.hev.stdinEof()` — the EOF record: ended, the 'end' emission over a
   * copy of the list (an interface's entry is its onend: close), the parked
   * chunk promise done, every listener dropped, one checkpoint. */
  stdinEofHelper(): number {
    return this.fn("stdinEof", [], [], (f) => {
      const c = f.c;
      const SNAP = f.local(this.ref(this.eArrT));
      const N = f.local(I32);
      const I = f.local(I32);
      const E = f.local(this.ref(this.eEntT));
      const CB = f.local(this.voidRef);
      const P = f.local(this.deps.promRef());
      const g = this.ig();
      this.if_(c, () => c.globalGet(g.ended), () => this.trap(c));
      c.i32Const(1);
      c.globalSet(g.ended);
      c.i32Const(0);
      c.globalSet(g.reading);
      c.globalGet(g.en);
      c.localTee(N);
      c.arrayNewDefault(this.eArrT);
      c.localSet(SNAP);
      this.if_(c, () => c.localGet(N), () => {
        c.localGet(SNAP);
        c.i32Const(0);
        c.globalGet(g.el);
        c.i32Const(0);
        c.localGet(N);
        c.arrayCopy(this.eArrT, this.eArrT);
      });
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtS();
      }, () => {
        c.localGet(SNAP);
        c.localGet(I);
        c.arrayGet(this.eArrT);
        c.localSet(E);
        c.block();
        this.if_(c, () => {
          c.localGet(E);
          c.structGet(this.eEntT, D_ONCE);
        }, () => {
          c.localGet(E);
          c.structGet(this.eEntT, D_FIRED);
          c.brIf(1);
          c.localGet(E);
          c.i32Const(1);
          c.structSet(this.eEntT, D_FIRED);
          this.emitRemoveEntry(c, f, this.eArrT, g.el, g.en, E, this.eRemoveAt());
        });
        this.if_(c, () => {
          c.localGet(E);
          c.structGet(this.eEntT, D_RL);
          c.refIsNull();
        }, () => {
          c.localGet(E);
          c.structGet(this.eEntT, D_CB);
          c.localSet(CB);
          this.callVoid(c, CB);
        }, () => {
          // onend: the partial line is emitted as a 'line' nothing hears,
          // then close().
          c.localGet(E);
          c.structGet(this.eEntT, D_RL);
          c.call(this.rlCloseRlHelper());
        });
        this.deathCheck(c);
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      this.if_(c, () => {
        c.globalGet(g.waiter);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        c.globalGet(g.waiter);
        c.localSet(P);
        c.refNull(this.promTypeIndex());
        c.globalSet(g.waiter);
        this.emitFulfil(c, P, () => this.emitEmptyBytes(c));
      });
      c.refNull(this.dArrT);
      c.globalSet(g.dl);
      c.i32Const(0);
      c.globalSet(g.dn);
      c.refNull(this.eArrT);
      c.globalSet(g.el);
      c.i32Const(0);
      c.globalSet(g.en);
      this.deps.checkpoint(c);
    });
  },

  /** `%w.hev.stdinEvent(kind, base, plen)` — one source-5 record. */
  stdinEventHelper(): number {
    return this.fn("stdinEvent", [I32, I32, I32], [], (f) => {
      const c = f.c;
      const KIND = 0;
      const BASE = 1;
      const PLEN = 2;
      // handle 0 (fd 0's one stream), b = 0.
      this.if_(c, () => {
        this.loadU32(c, BASE, 4);
        this.loadU32(c, BASE, 20);
        c.i32Or();
      }, () => this.trap(c));
      c.block();
      this.if_(c, () => {
        c.localGet(KIND);
        c.i32Const(STDIN_EV_DATA);
        c.i32Eq();
      }, () => {
        c.localGet(BASE);
        c.localGet(PLEN);
        c.call(this.stdinDataHelper());
        c.br(1);
      });
      this.if_(c, () => {
        c.localGet(KIND);
        c.i32Const(STDIN_EV_EOF);
        c.i32Eq();
        c.localGet(PLEN);
        c.i32Eqz();
        c.i32And();
      }, () => {
        c.call(this.stdinEofHelper());
        c.br(1);
      });
      this.if_(c, () => {
        c.localGet(KIND);
        c.i32Const(STDIN_EV_ERROR);
        c.i32Eq();
      }, () => this.deps.namedTrap(c, STDIN_READ_ERROR));
      this.trap(c);
      c.end();
    });
  },
} satisfies ThisType<HostEvBuilder> & PartMethods;

declare module "../hostev.js" {
  interface HostEvBuilder {
    stdinDataHelper: (typeof hevStdinEventsPart)["stdinDataHelper"];
    promTypeIndex: (typeof hevStdinEventsPart)["promTypeIndex"];
    stdinEofHelper: (typeof hevStdinEventsPart)["stdinEofHelper"];
    stdinEventHelper: (typeof hevStdinEventsPart)["stdinEventHelper"];
  }
}
