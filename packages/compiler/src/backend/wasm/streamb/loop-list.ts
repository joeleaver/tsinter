/* StreamBuilder part: the records of the for-await loops over a stream
 * (`$w.rs.loop`, LP_* in layout.ts), their list on the stream state
 * (RS_LOOPS), and the loops' 'error' listeners as the emitter's functions
 * see them. What a loop does is in for-await.ts.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import {
  STREAM_STATE,
  RS_LOOPS,
  RS_LOOP_LISTENERS,
} from "./state.js";
import {
  LP_NEXT,
  LP_ID,
  LP_BITS,
  LOOP_LISTENS,
} from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbLoopListPart = {
  loopT(): number {
    if (this.loopTField !== null) return this.loopTField;
    // Resolved before the call (chunkT's header has selfStructType's rule).
    const promRef = this.deps.promRef();
    const errRef = this.deps.errRef();
    this.loopTField = this.mb.selfStructType("%w.rs.loop", (self) => [
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // LP_NEXT
      { storage: I32, mutable: false }, // LP_ID
      { storage: I32, mutable: true }, // LP_BITS
      { storage: promRef, mutable: true }, // LP_WAITER
      { storage: errRef, mutable: true }, // LP_ERROR
    ]);
    return this.loopTField;
  },

  loopRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.loopT() };
  },

  /* ── emit helpers ──────────────────────────────────────────────────── */

  /** Runs `body` for each loop of the stream state in local `st`, from the
   * first one, with the record in local `lp`. In `body`, at its top level,
   * `br(0)` goes on to the next record and `br(2)` leaves the walk. A record
   * `body` appends is visited too. */
  emitEachLoop(c: Code, st: number, lp: number, body: () => void): void {
    c.localGet(st);
    c.structGet(this.stateT(), RS_LOOPS);
    c.localSet(lp);
    c.block();
    c.loop();
    c.localGet(lp);
    c.refIsNull();
    c.brIf(1);
    c.block();
    body();
    c.end();
    c.localGet(lp);
    c.structGet(this.loopT(), LP_NEXT);
    c.localSet(lp);
    c.br(0);
    c.end();
    c.end();
  },

  /** `[] -> [i32]` — not 0 if one of `bits` is set on the loop. */
  emitLoopHas(c: Code, lp: number, bits: number): void {
    c.localGet(lp);
    c.structGet(this.loopT(), LP_BITS);
    c.i32Const(bits);
    c.i32And();
  },

  /** Clears the loop's `clear` bits, then sets its `set` bits. */
  emitLoopBits(c: Code, lp: number, clear: number, set: number): void {
    c.localGet(lp);
    c.localGet(lp);
    c.structGet(this.loopT(), LP_BITS);
    c.i32Const(~clear);
    c.i32And();
    c.i32Const(set);
    c.i32Or();
    c.structSet(this.loopT(), LP_BITS);
  },

  /* ── the list ──────────────────────────────────────────────────────── */

  /** `(root) -> loop | null` — the loop that started last. An event's tick
   * asks before it calls the listeners (loopsDoneCore's `upto`). */
  loopLastCore(): number {
    return this.cached("loopLastCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], [this.loopRef()]), "%w.rs.loopLast");
      const c = new Code();
      const ROOT = 0, ST = 1, LP = 2, LAST = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      this.emitEachLoop(c, ST, LP, () => {
        c.localGet(LP);
        c.localSet(LAST);
      });
      c.localGet(LAST);
      this.mb.setBody(idx, [this.stateRef(), this.loopRef(), this.loopRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, id: f64) -> loop` — the running loop with that handle. */
  loopFindCore(): number {
    return this.cached("loopFindCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), F64], [this.loopRef()]), "%w.rs.loopFind");
      const c = new Code();
      const ROOT = 0, ID = 1, ST = 2, LP = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      this.emitEachLoop(c, ST, LP, () => {
        c.localGet(LP);
        c.structGet(this.loopT(), LP_ID);
        c.f64ConvertI32S();
        c.localGet(ID);
        c.f64Eq();
        c.ifVoid();
        c.localGet(LP);
        c.return_();
        c.end();
      });
      c.unreachable();
      this.mb.setBody(idx, [this.stateRef(), this.loopRef()], c.bytes());
      return idx;
    });
  },

  /** `(state, loop) -> void` — takes a loop's record off the list. */
  loopUnlinkCore(): number {
    return this.cached("loopUnlinkCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef(), this.loopRef()], []), "%w.rs.loopUnlink");
      const c = new Code();
      const ST = 0, GONE = 1, LP = 2;
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LOOPS);
      c.localGet(GONE);
      c.refEq();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(GONE);
      c.structGet(this.loopT(), LP_NEXT);
      c.structSet(this.stateT(), RS_LOOPS);
      c.return_();
      c.end();
      this.emitEachLoop(c, ST, LP, () => {
        c.localGet(LP);
        c.structGet(this.loopT(), LP_NEXT);
        c.localGet(GONE);
        c.refEq();
        c.ifVoid();
        c.localGet(LP);
        c.localGet(GONE);
        c.structGet(this.loopT(), LP_NEXT);
        c.structSet(this.loopT(), LP_NEXT);
        c.return_();
        c.end();
      });
      this.mb.setBody(idx, [this.loopRef()], c.bytes());
      return idx;
    });
  },

  /* ── the loops' 'error' listeners, seen from the emitter ───────────── */

  /** `(root) -> void` — removeAllListeners() or removeAllListeners('error')
   * on a stream also takes the 'error' listeners of its loops, so an error
   * is unhandled again until another loop starts. */
  loopsDropErrorListeners(): number {
    return this.cached("loopsDropErrorListeners", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.loopsDropErrorListeners");
      const c = new Code();
      const ROOT = 0, ST = 1, LP = 2;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), STREAM_STATE);
      c.localTee(ST);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_LOOP_LISTENERS);
      this.emitEachLoop(c, ST, LP, () => {
        this.emitLoopBits(c, LP, LOOP_LISTENS, 0);
      });
      this.mb.setBody(idx, [this.stateRef(), this.loopRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> f64` — the loops' share of listenerCount('error'). */
  loopErrorListeners(): number {
    return this.cached("loopErrorListeners", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], [F64]), "%w.rs.loopErrorListeners");
      const c = new Code();
      c.localGet(0);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), RS_LOOP_LISTENERS);
      c.f64ConvertI32S();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    loopT: (typeof sbLoopListPart)["loopT"];
    loopRef: (typeof sbLoopListPart)["loopRef"];
    emitEachLoop: (typeof sbLoopListPart)["emitEachLoop"];
    emitLoopHas: (typeof sbLoopListPart)["emitLoopHas"];
    emitLoopBits: (typeof sbLoopListPart)["emitLoopBits"];
    loopLastCore: (typeof sbLoopListPart)["loopLastCore"];
    loopFindCore: (typeof sbLoopListPart)["loopFindCore"];
    loopUnlinkCore: (typeof sbLoopListPart)["loopUnlinkCore"];
    loopsDropErrorListeners: (typeof sbLoopListPart)["loopsDropErrorListeners"];
    loopErrorListeners: (typeof sbLoopListPart)["loopErrorListeners"];
  }
}
