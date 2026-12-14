/* HttpBuilder part: IncomingMessage's end and teardown: endReadable,
 * resume and pause, the 'data' listener's start and stop, _dump,
 * the readable / destroyed / ended getters, destroy and its
 * 'error' / 'close' ticks, and eos.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import { NET_LISTS } from "../netb/lists.js";
import {
  kFlowing,
  kHasFlowing,
  kPaused,
  kHasPaused,
  kReading,
  kEnded,
  kEndEmitted,
  kResumeScheduled,
  kDataListening,
  kDestroyed,
  kErrored,
  kErrorEmitted,
  kCloseEmitted,
  kClosed,
} from "./bits.js";
import { EQ_HEAP, I_RLEN, I_RERR, I_SOCK, I_COMPLETE, I_ABORTED, I_DUMPED, I_PIPEUNPIPESRC } from "./layout.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbIncomingEndPart = {
  /** endReadable(stream) */
  incEndReadableFn(): number {
    return this.fn("incEndReadable", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      $.if($.not(this.rbit($, s, kEndEmitted)), () => {
        this.rset($, s, kEnded);
        this.nextTick($, this.incEndReadableTick(), { a: s });
      });
    });
  },

  /** endReadableNT(state, stream): 'end', then autoDestroy (a Readable
   * has no writable side). */
  incEndReadableTick(): number {
    return this.tick("incEndReadableNT", ($, e, f) => {
      const S = f.local(this.incRef());
      $.put(S, this.as($, this.IT, e.a));
      const s = $.l(S);
      $.if($.both($.not(this.rbit($, s, kErrored | kCloseEmitted | kEndEmitted)), $.eq($.get(this.IT, I_RLEN, s), $.i(0))), () => {
        this.rset($, s, kEndEmitted);
        this.emit($, HL.INC_END, s);
        this.excReturn($);
        $.run(this.incDestroyFn(), s, $.nul(this.deps.errType()));
      });
    });
  },

  /** Readable.prototype.resume */
  incResumeFn(): number {
    return this.fn("incResume", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      $.if($.not(this.rbit($, s, kFlowing)), () => {
        this.rset($, s, kHasFlowing | kFlowing);
        $.if($.not(this.rbit($, s, kResumeScheduled)), () => {
          this.rset($, s, kResumeScheduled);
          this.nextTick($, this.incResumeTick(), { a: s });
        });
      });
      this.rset($, s, kHasPaused);
      this.rclr($, s, kPaused);
    });
  },

  /** resume_(stream, state) ('resume' has no listener here). */
  incResumeTick(): number {
    return this.tick("incResume_", ($, e, f) => {
      const S = f.local(this.incRef());
      $.put(S, this.as($, this.IT, e.a));
      const s = $.l(S);
      $.if($.not(this.rbit($, s, kReading)), () => {
        $.drop($.call(this.incReadFn(), s, $.d(0)));
        this.excReturn($);
      });
      this.rclr($, s, kResumeScheduled);
      $.run(this.incFlowFn(), s);
      this.excReturn($);
      $.if(this.rbitsEq($, s, kFlowing | kReading, kFlowing), () => $.drop($.call(this.incReadFn(), s, $.d(0))));
    });
  },

  /** Readable.prototype.pause ('pause' has no listener here). */
  incPauseFn(): number {
    return this.fn("incPause", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      $.if($.not(this.rbitsEq($, s, kHasFlowing | kFlowing, kHasFlowing)), () => {
        this.rset($, s, kHasFlowing);
        this.rclr($, s, kFlowing);
      });
      this.rset($, s, kHasPaused | kPaused);
    });
  },

  /** Readable.prototype.on('data', ...)'s own side, after the listener is
   * added: kDataListening, and resume() unless explicitly paused. */
  incDataAddedFn(): number {
    return this.fn("incDataAdded", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      this.rset($, s, kDataListening);
      $.if($.not(this.rbitsEq($, s, kHasFlowing | kFlowing, kHasFlowing)), () => $.run(this.incResumeFn(), s));
    });
  },

  /** Readable.prototype.removeListener('data', ...)'s own side. */
  incDataRemovedFn(): number {
    return this.fn("incDataRemoved", [this.incRef()], [], (f, $) => {
      $.if($.eq($.call(this.countFn(HL.INC_DATA), $.l(0)), $.i(0)), () => this.rclr($, $.l(0), kDataListening));
    });
  },

  /** IncomingMessage.prototype._dump */
  incDumpFn(): number {
    return this.fn("_dump", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      $.if($.not($.get(this.IT, I_DUMPED, s)), () => {
        $.set(this.IT, I_DUMPED, s, $.i(1));
        $.run(this.removeAllFn(HL.INC_DATA), s);
        $.run(this.incResumeFn(), s);
      });
    });
  },

  /** Readable readable getter: !destroyed && !errorEmitted && !endEmitted. */
  incReadableFn(): number {
    return this.fn("incReadable", [this.incRef()], [I32], (f, $) => {
      $.do($.not(this.rbit($, $.l(0), kDestroyed | kErrorEmitted | kEndEmitted)));
    });
  },

  incDestroyedFn(): number {
    return this.fn("incDestroyed", [this.incRef()], [I32], (f, $) => $.do(this.rbit($, $.l(0), kDestroyed)));
  },

  /** readableEnded */
  incEndedFn(): number {
    return this.fn("incEnded", [this.incRef()], [I32], (f, $) => $.do(this.rbit($, $.l(0), kEndEmitted)));
  },

  /** errorOrDestroy(stream, err): autoDestroy is on. */
  incErrorOrDestroyFn(): number {
    return this.fn("incErrorOrDestroy", [this.incRef(), this.errRef], [], (f, $) => {
      $.if(this.rbit($, $.l(0), kDestroyed), () => $.ret());
      $.run(this.incDestroyFn(), $.l(0), $.l(1));
    });
  },

  /** destroy(err) (lib/internal/streams/destroy.js) */
  incDestroyFn(): number {
    return this.fn("incDestroy", [this.incRef(), this.errRef], [], (f, $) => {
      const [S, ERR] = [0, 1];
      const s = $.l(S);
      $.if(this.rbit($, s, kDestroyed), () => $.ret());
      $.if($.both($.notNull($.l(ERR)), $.not(this.rbit($, s, kErrored))), () => {
        $.set(this.IT, I_RERR, s, $.l(ERR));
        this.rset($, s, kErrored);
      });
      this.rset($, s, kDestroyed);
      $.run(this.incDestroyImplFn(), s, $.l(ERR));
    });
  },

  /** IncomingMessage.prototype._destroy(err, onDestroy) */
  incDestroyImplFn(): number {
    return this.fn("inc_destroy", [this.incRef(), this.errRef], [], (f, $) => {
      const [S, ERR] = [0, 1];
      const IT = this.IT;
      const SOCK = f.local(this.sockRef);
      const s = $.l(S);
      $.if($.or($.not(this.rbit($, s, kEndEmitted)), $.not($.get(IT, I_COMPLETE, s))), () => {
        $.set(IT, I_ABORTED, s, $.i(1));
        this.emit($, HL.INC_ABORTED, s);
        this.excReturn($);
      });
      $.put(SOCK, $.get(IT, I_SOCK, s));
      $.if(
        $.andThen($.notNull($.l(SOCK)), $.both($.not($.call(this.net.destroyedHelper(), $.l(SOCK))), $.get(IT, I_ABORTED, s))),
        () => {
          $.run(this.net.destroyHelper(), $.l(SOCK), $.l(ERR));
          // finished(this.socket, cb): the socket's 'error' or 'close',
          // whichever comes first, then onError on a tick.
          const once = this.clos($, this.incEosFn(), "void", { a: s, b: $.l(ERR) as X });
          const L = f.local(this.vclosRef);
          $.put(L, $.cast(this.deps.voidClos().clos, once));
          $.set(IT, I_PIPEUNPIPESRC, s, $.l(L));
          this.son($, NET_LISTS.L_CLOSE, $.l(SOCK), $.l(L), true);
          this.son($, NET_LISTS.L_ERROR, $.l(SOCK), $.raw(() => {
            this.clos($, this.incEosErrFn(), "err", { a: s, b: $.l(L) })();
          }), true);
        },
        () => this.nextTick($, this.incOnErrorTick(), { a: s, b: $.l(ERR) }),
      );
    });
  },

  /** The eos callback of _destroy (a once listener on the socket's
   * 'close'): process.nextTick(onError, this, e || err, cb). */
  incEosFn(): number {
    return this.tick("incEos", ($, e) => {
      const IT = this.IT;
      const s = this.as($, IT, e.a);
      // Called once: the 'error' twin clears the marker.
      $.if($.isNull($.get(IT, I_PIPEUNPIPESRC, s)), () => $.ret());
      $.set(IT, I_PIPEUNPIPESRC, s, $.nul(EQ_HEAP));
      this.nextTick($, this.incOnErrorTick(), { a: s, b: $.l(e.b) });
    });
  },

  incEosErrFn(): number {
    return this.closFn("incEosErr", "err", ($, e, f, arg) => {
      const IT = this.IT;
      const s = this.as($, IT, e.a);
      $.if($.isNull($.get(IT, I_PIPEUNPIPESRC, s)), () => $.ret());
      $.set(IT, I_PIPEUNPIPESRC, s, $.nul(EQ_HEAP));
      this.nextTick($, this.incOnErrorTick(), { a: s, b: $.l(arg) });
    });
  },

  /** onError(self, error, cb) with cb = destroy.js's onDestroy. */
  incOnErrorTick(): number {
    return this.tick("incOnError", ($, e, f) => {
      const S = f.local(this.incRef());
      const ERR = f.local(this.errRef);
      $.put(S, this.as($, this.IT, e.a));
      $.put(ERR, $.sel(this.errRef, $.isNull($.l(e.b)), $.nul(this.deps.errType()), $.cast(this.deps.errType(), $.l(e.b))));
      $.if($.eq($.call(this.countFn(HL.INC_ERROR), $.l(S)), $.i(0)), () => $.put(ERR, $.nul(this.deps.errType())));
      $.run(this.incOnDestroyFn(), $.l(S), $.l(ERR));
    });
  },

  /** destroy.js's onDestroy(err) */
  incOnDestroyFn(): number {
    return this.fn("incOnDestroy", [this.incRef(), this.errRef], [], (f, $) => {
      const [S, ERR] = [0, 1];
      const s = $.l(S);
      $.if($.both($.notNull($.l(ERR)), $.not(this.rbit($, s, kErrored))), () => {
        $.set(this.IT, I_RERR, s, $.l(ERR));
        this.rset($, s, kErrored);
      });
      this.rset($, s, kClosed);
      $.if($.notNull($.l(ERR)), () => this.nextTick($, this.incEmitErrorCloseTick(), { a: s, b: $.l(ERR) }), () =>
        this.nextTick($, this.incEmitCloseTick(), { a: s }),
      );
    });
  },

  incEmitErrorCloseTick(): number {
    return this.tick("incEmitErrorCloseNT", ($, e, f) => {
      const S = f.local(this.incRef());
      $.put(S, this.as($, this.IT, e.a));
      $.if($.not(this.rbit($, $.l(S), kErrorEmitted)), () => {
        this.rset($, $.l(S), kErrorEmitted);
        this.emit($, HL.INC_ERROR, $.l(S), $.cast(this.deps.errType(), $.l(e.b)));
        this.excReturn($);
      });
      this.rset($, $.l(S), kCloseEmitted);
      this.emit($, HL.INC_CLOSE, $.l(S));
    });
  },

  incEmitCloseTick(): number {
    return this.tick("incEmitCloseNT", ($, e, f) => {
      const S = f.local(this.incRef());
      $.put(S, this.as($, this.IT, e.a));
      this.rset($, $.l(S), kCloseEmitted);
      this.emit($, HL.INC_CLOSE, $.l(S));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    incEndReadableFn: (typeof httpbIncomingEndPart)["incEndReadableFn"];
    incEndReadableTick: (typeof httpbIncomingEndPart)["incEndReadableTick"];
    incResumeFn: (typeof httpbIncomingEndPart)["incResumeFn"];
    incResumeTick: (typeof httpbIncomingEndPart)["incResumeTick"];
    incPauseFn: (typeof httpbIncomingEndPart)["incPauseFn"];
    incDataAddedFn: (typeof httpbIncomingEndPart)["incDataAddedFn"];
    incDataRemovedFn: (typeof httpbIncomingEndPart)["incDataRemovedFn"];
    incDumpFn: (typeof httpbIncomingEndPart)["incDumpFn"];
    incReadableFn: (typeof httpbIncomingEndPart)["incReadableFn"];
    incDestroyedFn: (typeof httpbIncomingEndPart)["incDestroyedFn"];
    incEndedFn: (typeof httpbIncomingEndPart)["incEndedFn"];
    incErrorOrDestroyFn: (typeof httpbIncomingEndPart)["incErrorOrDestroyFn"];
    incDestroyFn: (typeof httpbIncomingEndPart)["incDestroyFn"];
    incDestroyImplFn: (typeof httpbIncomingEndPart)["incDestroyImplFn"];
    incEosFn: (typeof httpbIncomingEndPart)["incEosFn"];
    incEosErrFn: (typeof httpbIncomingEndPart)["incEosErrFn"];
    incOnErrorTick: (typeof httpbIncomingEndPart)["incOnErrorTick"];
    incOnDestroyFn: (typeof httpbIncomingEndPart)["incOnDestroyFn"];
    incEmitErrorCloseTick: (typeof httpbIncomingEndPart)["incEmitErrorCloseTick"];
    incEmitCloseTick: (typeof httpbIncomingEndPart)["incEmitCloseTick"];
  }
}
