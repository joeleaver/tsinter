/* HttpBuilder part: Readable.prototype.pipe(dest) from an
 * IncomingMessage into an OutgoingMessage: the pipe's listeners,
 * cleanup and unpipe.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { I32 } from "../module.js";
import { kFlowing, kEndEmitted, kDataListening, kMultiAwaitDrain } from "./bits.js";
import {
  EQ_HEAP,
  EQ_REF,
  I_PIPE,
  I_AWAIT,
  I_PIPEDATA,
  I_PIPEEND,
  I_PIPEUNPIPE,
  I_PIPECLOSE,
  I_PIPEFINISH,
  I_PIPEERROR,
  I_PIPEDRAIN,
} from "./layout.js";
import { ENC_NONE } from "./encodings.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbPipePart = {
  /* ── Readable.prototype.pipe(dest) for an OutgoingMessage dest ──── */

  /** src.pipe(dest) — one destination per source here (a second pipe is
   * the named fence in the emitter). */
  incPipeFn(): number {
    return this.fn("incPipe", [this.incRef(), this.outRef()], [], (f, $) => {
      const [S, D] = [0, 1];
      const IT = this.IT;
      const OT = this.outT();
      const s = $.l(S);
      const d = $.l(D);
      const L = f.local(EQ_REF);
      $.set(IT, I_PIPE, s, d);
      // endFn: onend (doEnd), once('end') or on a tick when already ended.
      $.put(L, this.clos($, this.pipeOnEndFn(), "void", { a: s, b: d }));
      $.set(IT, I_PIPEEND, s, $.l(L));
      $.if(this.rbit($, s, kEndEmitted), () => {
        $.c.localGet(L);
        $.c.refCast(this.deps.voidClos().clos);
        $.c.call(this.deps.nextTickEnqueue());
      }, () => this.on($, HL.INC_END, s, $.l(L), true));
      $.put(L, this.clos($, this.pipeOnUnpipeFn(), "void", { a: s, b: d }));
      $.set(IT, I_PIPEUNPIPE, s, $.l(L));
      this.on($, HL.OUT_UNPIPE, d, $.l(L));
      $.put(L, this.clos($, this.pipeOnDataFn(), "data", { a: s, b: d }));
      $.set(IT, I_PIPEDATA, s, $.l(L));
      this.on($, HL.INC_DATA, s, $.l(L));
      $.run(this.incDataAddedFn(), s);
      $.put(L, this.clos($, this.pipeOnErrorFn(), "err", { a: s, b: d }));
      $.set(IT, I_PIPEERROR, s, $.l(L));
      this.on($, HL.OUT_ERROR, d, $.l(L), false, true);
      $.put(L, this.clos($, this.pipeOnCloseFn(), "void", { a: s, b: d }));
      $.set(IT, I_PIPECLOSE, s, $.l(L));
      this.on($, HL.OUT_CLOSE, d, $.l(L), true);
      $.put(L, this.clos($, this.pipeOnFinishFn(), "void", { a: s, b: d }));
      $.set(IT, I_PIPEFINISH, s, $.l(L));
      this.on($, HL.OUT_FINISH, d, $.l(L), true);
      // dest.emit('pipe', src): no listener can exist on an OutgoingMessage here.
      $.if($.call(this.outNeedDrainGetterFn(), d), () => $.run(this.pipePauseFn(), s, d), () => {
        $.if($.not(this.rbit($, s, kFlowing)), () => $.run(this.incResumeFn(), s));
      });
      void OT;
    });
  },

  /** onend: dest.end() */
  pipeOnEndFn(): number {
    return this.tick("pipeOnEnd", ($, e) => {
      $.run(this.outEndFn(), $.cast(this.outT(), $.l(e.b)), $.nul(this.strT), $.nul(this.deps.bytesType()), $.i(ENC_NONE), $.nul(this.deps.voidClos().clos));
    });
  },

  /** ondata(chunk): dest.write(chunk) === false -> pause(). */
  pipeOnDataFn(): number {
    return this.closFn("pipeOnData", "data", ($, e, f, arg) => {
      const R = f.local(I32);
      $.put(R, $.call(this.outWriteFn(), $.cast(this.outT(), $.l(e.b)), $.nul(this.strT), $.l(arg), $.i(ENC_NONE), $.nul(this.deps.errClos().clos)));
      this.excReturn($);
      $.if($.eq($.l(R), $.i(0)), () => $.run(this.pipePauseFn(), this.as($, this.IT, e.a), $.cast(this.outT(), $.l(e.b))));
    });
  },

  /** The pipe's pause(): awaitDrainWriters = dest, src.pause(), and the
   * lazily-added 'drain' listener. */
  pipePauseFn(): number {
    return this.fn("pipePause", [this.incRef(), this.outRef()], [], (f, $) => {
      const [S, D] = [0, 1];
      const IT = this.IT;
      const L = f.local(EQ_REF);
      $.if($.notNull($.get(IT, I_PIPEDATA, $.l(S))), () => {
        $.set(IT, I_AWAIT, $.l(S), $.i(1));
        this.rclr($, $.l(S), kMultiAwaitDrain);
        $.run(this.incPauseFn(), $.l(S));
      });
      $.if($.isNull($.get(IT, I_PIPEDRAIN, $.l(S))), () => {
        $.put(L, this.clos($, this.pipeOnDrainFn(), "void", { a: $.l(S), b: $.l(D) }));
        $.set(IT, I_PIPEDRAIN, $.l(S), $.l(L));
        this.on($, HL.OUT_DRAIN, $.l(D), $.l(L));
      });
    });
  },

  /** pipeOnDrain(src, dest)'s function. */
  pipeOnDrainFn(): number {
    return this.tick("pipeOnDrain", ($, e) => {
      const s = this.as($, this.IT, e.a);
      $.set(this.IT, I_AWAIT, s, $.i(0));
      $.if(this.rbit($, s, kDataListening), () => $.run(this.incResumeFn(), s));
    });
  },

  pipeOnUnpipeFn(): number {
    return this.tick("pipeOnUnpipe", ($, e) => {
      // readable === src, unpipeInfo.hasUnpiped === false: cleanup().
      $.run(this.pipeCleanupFn(), this.as($, this.IT, e.a), $.cast(this.outT(), $.l(e.b)));
    });
  },

  /** cleanup() */
  pipeCleanupFn(): number {
    return this.fn("pipeCleanup", [this.incRef(), this.outRef()], [], (f, $) => {
      const [S, D] = [0, 1];
      const IT = this.IT;
      const s = $.l(S);
      const d = $.l(D);
      $.run(this.removeFn(HL.OUT_CLOSE), d, $.get(IT, I_PIPECLOSE, s));
      $.run(this.removeFn(HL.OUT_FINISH), d, $.get(IT, I_PIPEFINISH, s));
      $.if($.notNull($.get(IT, I_PIPEDRAIN, s)), () => $.run(this.removeFn(HL.OUT_DRAIN), d, $.get(IT, I_PIPEDRAIN, s)));
      $.run(this.removeFn(HL.OUT_ERROR), d, $.get(IT, I_PIPEERROR, s));
      $.run(this.removeFn(HL.OUT_UNPIPE), d, $.get(IT, I_PIPEUNPIPE, s));
      $.run(this.removeFn(HL.INC_END), s, $.get(IT, I_PIPEEND, s));
      $.run(this.removeFn(HL.INC_DATA), s, $.get(IT, I_PIPEDATA, s));
      $.run(this.incDataRemovedFn(), s);
      $.set(IT, I_PIPEDATA, s, $.nul(EQ_HEAP));
      // if (ondrain && state.awaitDrainWriters && dest needDrain) ondrain()
      $.if($.both($.notNull($.get(IT, I_PIPEDRAIN, s)), $.get(IT, I_AWAIT, s)), () => {
        $.set(IT, I_AWAIT, s, $.i(0));
        $.if(this.rbit($, s, kDataListening), () => $.run(this.incResumeFn(), s));
      });
    });
  },

  /** onerror(er): unpipe, then the dest's own error handling. */
  pipeOnErrorFn(): number {
    return this.closFn("pipeOnError", "err", ($, e, f, arg) => {
      const s = this.as($, this.IT, e.a);
      const d = $.cast(this.outT(), $.l(e.b));
      $.run(this.pipeUnpipeFn(), s, d);
      $.run(this.removeFn(HL.OUT_ERROR), d, $.get(this.IT, I_PIPEERROR, s));
      $.if($.eq($.call(this.countFn(HL.OUT_ERROR), d), $.i(0)), () => {
        // dest has no _writableState: dest.emit('error', er).
        this.emit($, HL.OUT_ERROR, d, $.l(arg));
      });
    });
  },

  pipeOnCloseFn(): number {
    return this.tick("pipeOnClose", ($, e) => {
      const s = this.as($, this.IT, e.a);
      const d = $.cast(this.outT(), $.l(e.b));
      $.run(this.removeFn(HL.OUT_FINISH), d, $.get(this.IT, I_PIPEFINISH, s));
      $.run(this.pipeUnpipeFn(), s, d);
    });
  },

  pipeOnFinishFn(): number {
    return this.tick("pipeOnFinish", ($, e) => {
      const s = this.as($, this.IT, e.a);
      const d = $.cast(this.outT(), $.l(e.b));
      $.run(this.removeFn(HL.OUT_CLOSE), d, $.get(this.IT, I_PIPECLOSE, s));
      $.run(this.pipeUnpipeFn(), s, d);
    });
  },

  /** src.unpipe(dest) */
  pipeUnpipeFn(): number {
    return this.fn("pipeUnpipe", [this.incRef(), this.outRef()], [], (f, $) => {
      const [S, D] = [0, 1];
      $.if($.not($.refEq($.get(this.IT, I_PIPE, $.l(S)), $.l(D))), () => $.ret());
      $.set(this.IT, I_PIPE, $.l(S), $.nul(EQ_HEAP));
      $.run(this.incPauseFn(), $.l(S));
      this.emit($, HL.OUT_UNPIPE, $.l(D));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    incPipeFn: (typeof httpbPipePart)["incPipeFn"];
    pipeOnEndFn: (typeof httpbPipePart)["pipeOnEndFn"];
    pipeOnDataFn: (typeof httpbPipePart)["pipeOnDataFn"];
    pipePauseFn: (typeof httpbPipePart)["pipePauseFn"];
    pipeOnDrainFn: (typeof httpbPipePart)["pipeOnDrainFn"];
    pipeOnUnpipeFn: (typeof httpbPipePart)["pipeOnUnpipeFn"];
    pipeCleanupFn: (typeof httpbPipePart)["pipeCleanupFn"];
    pipeOnErrorFn: (typeof httpbPipePart)["pipeOnErrorFn"];
    pipeOnCloseFn: (typeof httpbPipePart)["pipeOnCloseFn"];
    pipeOnFinishFn: (typeof httpbPipePart)["pipeOnFinishFn"];
    pipeUnpipeFn: (typeof httpbPipePart)["pipeUnpipeFn"];
  }
}
