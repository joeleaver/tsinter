/* HostEvBuilder part: the readline Interface (G2): lookup, createInterface,
 * question, 'close' listeners and close().
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { F64, I32 } from "../module.js";
import {
  FLOW_ON,
  FLOW_OFF,
  D_RL,
  R_CLOSED,
  R_PAUSED,
  R_PROMPT,
  R_OLD,
  R_QCB,
  R_QSHAPE,
  R_CLOSEL,
  R_CLOSEN,
  R_HASOUT,
  EQ_HEAP,
  REF_EQ,
} from "./layout.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const hevReadlinePart = {
  /** `%w.hev.rlGet(id) -> rl` */
  rlGetHelper(): number {
    return this.fn("rlGet", [F64], [this.rlRef], (f) => {
      const c = f.c;
      const ID = 0;
      const I = f.local(I32);
      const R = f.local(this.rlRef);
      const g = this.ig();
      c.localGet(ID);
      c.i32TruncF64S();
      c.localSet(I);
      // Interface handles come from rl.create alone.
      this.if_(c, () => {
        c.globalGet(g.rlTab);
        c.refIsNull();
        c.localGet(I);
        c.i32Const(1);
        c.i32LtS();
        c.i32Or();
      }, () => c.unreachable());
      this.if_(c, () => {
        c.localGet(I);
        c.globalGet(g.rlTab);
        c.arrayLen();
        c.i32GeU();
      }, () => c.unreachable());
      c.globalGet(g.rlTab);
      c.localGet(I);
      c.arrayGet(this.rlTabT);
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      c.unreachable();
      c.end();
      c.localGet(R);
    });
  },

  /** `%w.hev.rlCreate() -> id` — readline.createInterface({ input:
   * process.stdin, output: process.stdout }): the interface's own 'data'
   * and 'end' listeners (none once stdin has ended — nothing would ever
   * call them), then input.resume(). */
  rlCreateHelper(): number {
    return this.fn("rlCreate", [I32, F64], [F64], (f) => {
      const c = f.c;
      const HASOUT = 0;
      const DELAY = 1;
      const R = f.local(this.rlRef);
      const ID = f.local(I32);
      const NT = f.local(this.ref(this.rlTabT));
      const g = this.ig();
      c.i32Const(0);
      c.i32Const(0);
      this.deps.pushStrLit(c, "> ");
      this.deps.pushStrLit(c, "> ");
      c.refNull(EQ_HEAP);
      c.i32Const(0);
      c.refNull(this.deps.strType());
      c.i32Const(0);
      c.f64Const(0);
      c.refNull(this.voidArrT);
      c.i32Const(0);
      c.localGet(HASOUT);
      // crlfDelay ? max(kMincrlfDelay, crlfDelay) : kMincrlfDelay (100);
      // 0 and NaN are falsy.
      c.localGet(DELAY);
      c.f64Const(0);
      c.f64Ne();
      c.localGet(DELAY);
      c.localGet(DELAY);
      c.f64Eq();
      c.i32And();
      c.ifResult(F64);
      c.localGet(DELAY);
      c.f64Const(100);
      c.f64Max();
      c.else_();
      c.f64Const(100);
      c.end();
      c.f64Const(0);
      c.structNew(this.rlT);
      c.localSet(R);
      c.globalGet(g.rlNext);
      c.localTee(ID);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(g.rlNext);
      this.if_(c, () => {
        c.globalGet(g.rlTab);
        c.refIsNull();
      }, () => {
        c.i32Const(4);
        c.arrayNewDefault(this.rlTabT);
        c.globalSet(g.rlTab);
      });
      this.while_(c, () => {
        c.localGet(ID);
        c.globalGet(g.rlTab);
        c.arrayLen();
        c.i32GeU();
      }, () => {
        c.globalGet(g.rlTab);
        c.arrayLen();
        c.i32Const(1);
        c.i32Shl();
        c.arrayNewDefault(this.rlTabT);
        c.localSet(NT);
        c.localGet(NT);
        c.i32Const(0);
        c.globalGet(g.rlTab);
        c.i32Const(0);
        c.globalGet(g.rlTab);
        c.arrayLen();
        c.arrayCopy(this.rlTabT, this.rlTabT);
        c.localGet(NT);
        c.globalSet(g.rlTab);
      });
      c.globalGet(g.rlTab);
      c.localGet(ID);
      c.localGet(R);
      c.arraySet(this.rlTabT);
      this.if_(c, () => {
        c.globalGet(g.ended);
        c.i32Eqz();
      }, () => {
        this.emitAppendG(c, f, this.dArrT, g.dl, g.dn, () => {
          c.refNull(this.deps.dataClos().clos);
          c.localGet(R);
          c.i32Const(0);
          c.i32Const(0);
          c.structNew(this.dEntT);
        });
        this.emitAppendG(c, f, this.eArrT, g.el, g.en, () => {
          c.refNull(this.deps.voidClos().clos);
          c.localGet(R);
          c.i32Const(0);
          c.i32Const(0);
          c.structNew(this.eEntT);
        });
      });
      // input.resume(): flowing whatever it was.
      c.i32Const(FLOW_ON);
      c.globalSet(g.flowing);
      c.call(this.stdinSyncHelper());
      c.localGet(ID);
      c.f64ConvertI32S();
    });
  },

  /** `%w.hev.rlQuestion(id, query, cb: eq, shape)` — Interface.question:
   * after close it throws (pending cell set); with a question pending it
   * re-writes the current prompt and drops `cb`; else the query becomes the
   * prompt (the old one kept) and is written. */
  rlQuestionHelper(): number {
    return this.fn("rlQuestion", [F64, this.strRef, REF_EQ, I32], [], (f) => {
      const c = f.c;
      const ID = 0;
      const Q = 1;
      const CB = 2;
      const SHAPE = 3;
      const R = f.local(this.rlRef);
      c.localGet(ID);
      c.call(this.rlGetHelper());
      c.localSet(R);
      this.if_(c, () => {
        c.localGet(R);
        c.structGet(this.rlT, R_CLOSED);
      }, () => {
        this.deps.throwCoded(
          c,
          "%Error",
          "Error",
          (cc) => this.deps.pushStrLit(cc, "readline was closed"),
          (cc) => this.deps.pushStrLit(cc, "ERR_USE_AFTER_CLOSE"),
        );
        c.return_();
      });
      this.if_(c, () => {
        c.localGet(R);
        c.structGet(this.rlT, R_QCB);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        // prompt(): kWriteToOutput writes only to an output stream.
        this.if_(c, () => {
          c.localGet(R);
          c.structGet(this.rlT, R_HASOUT);
        }, () => {
          c.localGet(R);
          c.structGet(this.rlT, R_PROMPT);
          this.deps.writeStdout(c);
        });
        c.return_();
      });
      c.localGet(R);
      c.localGet(R);
      c.structGet(this.rlT, R_PROMPT);
      c.structSet(this.rlT, R_OLD);
      c.localGet(R);
      c.localGet(Q);
      c.structSet(this.rlT, R_PROMPT);
      c.localGet(R);
      c.localGet(CB);
      c.structSet(this.rlT, R_QCB);
      c.localGet(R);
      c.localGet(SHAPE);
      c.structSet(this.rlT, R_QSHAPE);
      this.if_(c, () => {
        c.localGet(R);
        c.structGet(this.rlT, R_HASOUT);
      }, () => {
        c.localGet(Q);
        this.deps.writeStdout(c);
      });
    });
  },

  /** `%w.hev.rlOnClose(id, cb)` — a 'close' listener; once the interface
   * has closed it never runs. */
  rlOnCloseHelper(): number {
    return this.fn("rlOnClose", [F64, this.voidRef], [], (f) => {
      const c = f.c;
      const ID = 0;
      const CB = 1;
      const R = f.local(this.rlRef);
      const L = f.local(this.ref(this.voidArrT));
      const N = f.local(I32);
      const NL = f.local(this.ref(this.voidArrT));
      c.localGet(ID);
      c.call(this.rlGetHelper());
      c.localTee(R);
      c.structGet(this.rlT, R_CLOSED);
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(R);
      c.structGet(this.rlT, R_CLOSEL);
      c.localSet(L);
      c.localGet(R);
      c.structGet(this.rlT, R_CLOSEN);
      c.localSet(N);
      this.if_(c, () => {
        c.localGet(L);
        c.refIsNull();
      }, () => {
        c.i32Const(2);
        c.arrayNewDefault(this.voidArrT);
        c.localSet(L);
      });
      this.if_(c, () => {
        c.localGet(N);
        c.localGet(L);
        c.arrayLen();
        c.i32GeU();
      }, () => {
        c.localGet(N);
        c.i32Const(1);
        c.i32Shl();
        c.arrayNewDefault(this.voidArrT);
        c.localSet(NL);
        c.localGet(NL);
        c.i32Const(0);
        c.localGet(L);
        c.i32Const(0);
        c.localGet(N);
        c.arrayCopy(this.voidArrT, this.voidArrT);
        c.localGet(NL);
        c.localSet(L);
      });
      c.localGet(L);
      c.localGet(N);
      c.localGet(CB);
      c.arraySet(this.voidArrT);
      c.localGet(R);
      c.localGet(L);
      c.structSet(this.rlT, R_CLOSEL);
      c.localGet(R);
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.structSet(this.rlT, R_CLOSEN);
    });
  },

  /** `%w.hev.rlCloseRl(rl)` — Interface.close: input.pause() (once), the
   * closed flag, then 'close': the interface's own listener removes its
   * 'data' / 'end' entries, then the program's listeners in order. A
   * listener's throw stops the emission with the pending cell set. */
  rlCloseRlHelper(): number {
    return this.fn("rlCloseRl", [this.rlRef], [], (f) => {
      const c = f.c;
      const R = 0;
      const I = f.local(I32);
      const L = f.local(this.ref(this.voidArrT));
      const N = f.local(I32);
      const CB = f.local(this.voidRef);
      const g = this.ig();
      c.localGet(R);
      c.structGet(this.rlT, R_CLOSED);
      c.ifVoid();
      c.return_();
      c.end();
      this.if_(c, () => {
        c.localGet(R);
        c.structGet(this.rlT, R_PAUSED);
        c.i32Eqz();
      }, () => {
        c.i32Const(FLOW_OFF);
        c.globalSet(g.flowing);
        c.localGet(R);
        c.i32Const(1);
        c.structSet(this.rlT, R_PAUSED);
        c.call(this.stdinSyncHelper());
      });
      c.localGet(R);
      c.i32Const(1);
      c.structSet(this.rlT, R_CLOSED);
      // onSelfCloseWithoutTerminal: the input's 'data' and 'end' entries go.
      for (const [listG, nG, arrT, entT, field, removeAt] of [
        [g.dl, g.dn, this.dArrT, this.dEntT, D_RL, this.dRemoveAt()],
        [g.el, g.en, this.eArrT, this.eEntT, D_RL, this.eRemoveAt()],
      ] as const) {
        c.globalGet(nG);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(I);
        this.while_(c, () => {
          c.localGet(I);
          c.i32Const(0);
          c.i32GeS();
        }, () => {
          this.if_(c, () => {
            c.globalGet(listG);
            c.localGet(I);
            c.arrayGet(arrT);
            c.structGet(entT, field);
            c.localGet(R);
            c.refEq();
          }, () => {
            c.localGet(I);
            c.call(removeAt);
          });
          c.localGet(I);
          c.i32Const(1);
          c.i32Sub();
          c.localSet(I);
        });
      }
      // The program's 'close' listeners, as registered when it starts; they
      // never run again, so the list goes.
      c.localGet(R);
      c.structGet(this.rlT, R_CLOSEL);
      c.localSet(L);
      c.localGet(R);
      c.structGet(this.rlT, R_CLOSEN);
      c.localSet(N);
      c.localGet(R);
      c.refNull(this.voidArrT);
      c.structSet(this.rlT, R_CLOSEL);
      c.localGet(R);
      c.i32Const(0);
      c.structSet(this.rlT, R_CLOSEN);
      c.i32Const(0);
      c.localSet(I);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtS();
      }, () => {
        c.localGet(L);
        c.localGet(I);
        c.arrayGet(this.voidArrT);
        c.localSet(CB);
        this.callVoid(c, CB);
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
    });
  },

  /** `%w.hev.rlClose(id)` — the program's close(); the caller runs the
   * pending check (a 'close' listener's throw reaches it). */
  rlCloseHelper(): number {
    return this.fn("rlClose", [F64], [], (f) => {
      const c = f.c;
      c.localGet(0);
      c.call(this.rlGetHelper());
      c.call(this.rlCloseRlHelper());
    });
  },
} satisfies ThisType<HostEvBuilder> & PartMethods;

declare module "../hostev.js" {
  interface HostEvBuilder {
    rlGetHelper: (typeof hevReadlinePart)["rlGetHelper"];
    rlCreateHelper: (typeof hevReadlinePart)["rlCreateHelper"];
    rlQuestionHelper: (typeof hevReadlinePart)["rlQuestionHelper"];
    rlOnCloseHelper: (typeof hevReadlinePart)["rlOnCloseHelper"];
    rlCloseRlHelper: (typeof hevReadlinePart)["rlCloseRlHelper"];
    rlCloseHelper: (typeof hevReadlinePart)["rlCloseHelper"];
  }
}
