/* DcBuilder part: tracing channels: their registry, tracingChannel (both
 * forms), a channel of one event, hasSubscribers, subscribe and
 * unsubscribe, traceSync, tracePromise, traceCallback and
 * Channel.runStores' apply.
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { Code } from "../code.js";
import { DK, DYN_KIND, DYN_REF } from "../dynb/layout.js";
import { F64, I32 } from "../module.js";
import {
  TRACE_EVENTS,
  EV_START,
  EV_ASYNC_START,
  EV_ERROR,
  OP_APPLY,
  OP_SYNC,
  OP_PROMISE,
  OP_CALLBACK,
  OP_WRAPPED,
} from "./layout.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcTracingPart = {
  /* ── tracing channels ─────────────────────────────────────────────── */

  tcArrT(): number {
    return this.mb.arrayType(this.tcRef(), true);
  },

  tcsG(): number {
    return this.nullGlobal("tcs", { kind: "ref", nullable: true, typeIndex: this.tcArrT() });
  },

  nTcsG(): number {
    return this.i32Global("ntcs");
  },

  /** %w.dc.tcNew(5 channel indices) → tracing index. */
  tcNew(): number {
    return this.def("tcNew", [I32, I32, I32, I32, I32], [I32], (c, local) => {
      const arrT = this.tcArrT();
      const NB = local({ kind: "ref", nullable: true, typeIndex: arrT });
      c.globalGet(this.tcsG());
      c.refIsNull();
      c.ifVoid();
      c.i32Const(8);
      c.arrayNewDefault(arrT);
      c.globalSet(this.tcsG());
      c.end();
      c.globalGet(this.nTcsG());
      c.globalGet(this.tcsG());
      c.arrayLen();
      c.i32GeU();
      c.ifVoid();
      c.globalGet(this.tcsG());
      c.arrayLen();
      c.i32Const(1);
      c.i32Shl();
      c.arrayNewDefault(arrT);
      c.localTee(NB);
      c.i32Const(0);
      c.globalGet(this.tcsG());
      c.i32Const(0);
      c.globalGet(this.nTcsG());
      c.arrayCopy(arrT, arrT);
      c.localGet(NB);
      c.globalSet(this.tcsG());
      c.end();
      c.globalGet(this.tcsG());
      c.globalGet(this.nTcsG());
      for (let i = 0; i < 5; i++) c.localGet(i);
      c.structNew(this.tcT());
      c.arraySet(arrT);
      c.globalGet(this.nTcsG());
      c.globalGet(this.nTcsG());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.nTcsG());
    });
  },

  /** %w.dc.tracingChannel(name) → tracing index — the string form: the
   * five `tracing:<name>:<event>` channels. */
  tracingChannel(): number {
    return this.def("tracingChannel", [this.strRef], [I32], (c) => {
      for (const ev of TRACE_EVENTS) {
        this.deps.lit(c, "tracing:");
        c.localGet(0);
        c.call(this.deps.concat());
        this.deps.lit(c, `:${ev}`);
        c.call(this.deps.concat());
        c.call(this.channelIdx());
      }
      c.call(this.tcNew());
    });
  },

  /** %w.dc.tracingChannelOf(5 channel indices) → tracing index. */
  tracingChannelOf(): number {
    return this.tcNew();
  },

  /** %w.dc.tcChannel(tc, ev) → channel index. */
  tcChannel(): number {
    return this.def("tcChannel", [I32, I32], [I32], (c) => {
      // ev is 0..4 (the frontend's literal): a branch per field.
      for (let ev = 0; ev < 5; ev++) {
        c.localGet(1);
        c.i32Const(ev);
        c.i32Eq();
        c.ifVoid();
        c.globalGet(this.tcsG());
        c.localGet(0);
        c.arrayGet(this.tcArrT());
        c.structGet(this.tcT(), ev);
        c.return_();
        c.end();
      }
      c.unreachable();
    });
  },

  /** %w.dc.tcHas(tc) → i32 — TracingChannel.hasSubscribers. */
  tcHas(): number {
    return this.def("tcHas", [I32], [I32], (c) => {
      for (let ev = 0; ev < 5; ev++) {
        this.tcCh(c, 0, ev);
        c.call(this.active());
        if (ev > 0) c.i32Or();
      }
    });
  },

  /** %w.dc.tcSubscribe(tc, handlers) — each truthy `handlers[name]`
   * subscribes to its channel. */
  tcSubscribe(): number {
    return this.def("tcSubscribe", [I32, this.dynRef], [], (c, local) => {
      const H = local(this.dynRef);
      TRACE_EVENTS.forEach((ev, i) => {
        c.localGet(1);
        this.deps.lit(c, ev);
        c.i32Const(0);
        c.call(this.dyn.keyGet());
        c.localSet(H);
        this.returnIfPending(c, null);
        c.localGet(H);
        c.call(this.dyn.truthy());
        c.ifVoid();
        this.tcCh(c, 0, i);
        c.localGet(H);
        c.call(this.subscribe());
        this.returnIfPending(c, null);
        c.end();
      });
    });
  },

  /** %w.dc.tcUnsubscribe(tc, handlers) → i32 — every truthy handler was
   * found. */
  tcUnsubscribe(): number {
    return this.def("tcUnsubscribe", [I32, this.dynRef], [I32], (c, local) => {
      const H = local(this.dynRef);
      const DONE = local(I32);
      c.i32Const(1);
      c.localSet(DONE);
      TRACE_EVENTS.forEach((ev, i) => {
        c.localGet(1);
        this.deps.lit(c, ev);
        c.i32Const(0);
        c.call(this.dyn.keyGet());
        c.localSet(H);
        this.returnIfPending(c, (x) => x.i32Const(0));
        c.localGet(H);
        c.call(this.dyn.truthy());
        c.ifVoid();
        this.tcCh(c, 0, i);
        c.localGet(H);
        c.call(this.unsubscribe());
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(0);
        c.localSet(DONE);
        c.end();
        c.end();
      });
      c.localGet(DONE);
    });
  },

  /** %w.dc.traceSync(tc, fn, ctx, thisArg, args) → dyn. */
  traceSync(): number {
    return this.def("traceSync", [I32, this.dynRef, this.dynRef, this.dynRef, this.vecRef], [this.dynRef], (c) => {
      c.localGet(0);
      c.call(this.tcHas());
      c.i32Eqz();
      c.ifVoid();
      c.localGet(1);
      c.localGet(3);
      c.localGet(4);
      c.call(this.apply());
      c.return_();
      c.end();
      this.defaultCtx(c, 2);
      this.tcCh(c, 0, EV_START);
      c.localGet(2);
      this.newBody(c, OP_SYNC, {
        tc: (x) => x.localGet(0),
        fn: (x) => x.localGet(1),
        ctx: (x) => x.localGet(2),
        self: (x) => x.localGet(3),
        args: (x) => x.localGet(4),
      });
      c.call(this.runStores());
    });
  },

  /** %w.dc.tracePromise(tc, fn, ctx, thisArg, args) → the promise. The
   * no-subscriber early exit answers the traced promise itself; a
   * non-promise there is a named fence (S092 (b)). */
  tracePromise(): number {
    return this.def(
      "tracePromise",
      [I32, this.dynRef, this.dynRef, this.dynRef, this.vecRef],
      [this.deps.promRef()],
      (c, local) => {
        const R = local(this.dynRef);
        const promT = this.deps.promT();
        const nullP = (x: Code): void => x.refNull(promT);
        c.localGet(0);
        c.call(this.tcHas());
        c.i32Eqz();
        c.ifVoid();
        c.localGet(1);
        c.localGet(3);
        c.localGet(4);
        c.call(this.apply());
        c.localSet(R);
        this.returnIfPending(c, nullP);
        this.kindOf(c, R);
        c.i32Const(DK.PROMISE);
        c.i32Ne();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "tracePromise without subscribers over a function returning a non-promise is not supported yet"));
        nullP(c);
        c.return_();
        c.end();
        c.localGet(R);
        c.structGet(this.dyn.dynT(), DYN_REF);
        c.refCast(promT);
        c.return_();
        c.end();
        this.defaultCtx(c, 2);
        this.tcCh(c, 0, EV_START);
        c.localGet(2);
        this.newBody(c, OP_PROMISE, {
          tc: (x) => x.localGet(0),
          fn: (x) => x.localGet(1),
          ctx: (x) => x.localGet(2),
          self: (x) => x.localGet(3),
          args: (x) => x.localGet(4),
        });
        c.call(this.runStores());
        c.localSet(R);
        this.returnIfPending(c, nullP);
        c.localGet(R);
        c.structGet(this.dyn.dynT(), DYN_REF);
        c.refCast(promT);
      },
    );
  },

  wrapEnv(): number {
    return this.thunkEnv("wrapped", [I32, this.dynRef, this.dynRef]);
  },

  /** traceCallback's wrappedCallback (a native FUNC thunk). */
  tcWrapped(): number {
    return this.defTyped("tcWrapped", this.dyn.thunkSig(), 2, (c, local) => {
      const env = this.wrapEnv();
      const TC = local(I32);
      const CTX = local(this.dynRef);
      const ERR = local(this.dynRef);
      const SELF = local(this.dynRef);
      c.call(this.dyn.thisGet());
      c.localSet(SELF);
      c.localGet(0);
      c.refCast(env);
      c.structGet(env, 0);
      c.localSet(TC);
      c.localGet(0);
      c.refCast(env);
      c.structGet(env, 1);
      c.localSet(CTX);
      this.argAt(c, 1, 0);
      c.localTee(ERR);
      c.call(this.dyn.truthy());
      c.ifVoid();
      c.localGet(CTX);
      this.deps.lit(c, "error");
      c.localGet(ERR);
      c.call(this.dyn.keySet());
      this.returnIfPending(c, (x) => this.nullDyn(x));
      this.tcCh(c, TC, EV_ERROR);
      c.localGet(CTX);
      c.call(this.publish());
      c.else_();
      c.localGet(CTX);
      this.deps.lit(c, "result");
      this.argAt(c, 1, 1);
      c.call(this.dyn.keySet());
      this.returnIfPending(c, (x) => this.nullDyn(x));
      c.end();
      this.tcCh(c, TC, EV_ASYNC_START);
      c.localGet(CTX);
      this.newBody(c, OP_WRAPPED, {
        tc: (x) => x.localGet(TC),
        fn: (x) => {
          x.localGet(0);
          x.refCast(env);
          x.structGet(env, 2);
        },
        ctx: (x) => x.localGet(CTX),
        self: (x) => x.localGet(SELF),
        args: (x) => x.localGet(1),
      });
      c.call(this.runStores());
      c.drop();
      this.returnIfPending(c, (x) => this.nullDyn(x));
      this.undef(c);
    });
  },

  /** %w.dc.traceCallback(tc, fn, position, ctx, thisArg, args) → dyn. */
  traceCallback(): number {
    return this.def(
      "traceCallback",
      [I32, this.dynRef, F64, this.dynRef, this.dynRef, this.vecRef],
      [this.dynRef],
      (c, local) => {
        const TC = 0, FN = 1, POS = 2, CTX = 3, THIS = 4, ARGS = 5;
        const N = local(F64);
        const P = local(F64);
        const K = local(I32);
        const CB = local(this.dynRef);
        c.localGet(TC);
        c.call(this.tcHas());
        c.i32Eqz();
        c.ifVoid();
        c.localGet(FN);
        c.localGet(THIS);
        c.localGet(ARGS);
        c.call(this.apply());
        c.return_();
        c.end();
        this.defaultCtx(c, CTX);
        // ArrayPrototypeAt(args, position): ToIntegerOrInfinity, a
        // negative index counts from the end.
        this.dyn.arrLen(c, (x) => x.localGet(ARGS));
        c.f64ConvertI32S();
        c.localSet(N);
        c.localGet(POS);
        c.localGet(POS);
        c.f64Eq();
        c.ifResult(F64);
        c.localGet(POS);
        c.f64Trunc();
        c.else_();
        c.f64Const(0);
        c.end();
        c.localTee(P);
        c.f64Const(0);
        c.f64Lt();
        c.ifVoid();
        c.localGet(P);
        c.localGet(N);
        c.f64Add();
        c.localSet(P);
        c.end();
        c.localGet(P);
        c.f64Const(0);
        c.f64Ge();
        c.localGet(P);
        c.localGet(N);
        c.f64Lt();
        c.i32And();
        c.ifResult(this.dynRef);
        c.localGet(P);
        c.i32TruncF64S();
        c.localSet(K);
        this.dyn.arrOwn(c, (x) => x.localGet(ARGS), (x) => x.localGet(K), "arg");
        c.else_();
        c.i32Const(-1);
        c.localSet(K);
        this.undef(c);
        c.end();
        c.localTee(CB);
        c.structGet(this.dyn.dynT(), DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.ifVoid();
        this.throwNotFunctionArg(c, "callback", CB);
        this.nullDyn(c);
        c.return_();
        c.end();
        // ArrayPrototypeSplice(args, position, 1, wrappedCallback)
        this.dyn.arrSet(
          c,
          (x) => x.localGet(ARGS),
          (x) => x.localGet(K),
          (x) =>
            this.dyn.boxFn(
              x,
              (y) => {
                y.localGet(TC);
                y.localGet(CTX);
                y.localGet(CB);
                y.structNew(this.wrapEnv());
              },
              (y) => y.refFunc(this.tcWrapped()),
              -1,
              (y) => this.deps.lit(y, "wrappedCallback"),
              2,
            ),
        );
        this.tcCh(c, TC, EV_START);
        c.localGet(CTX);
        this.newBody(c, OP_CALLBACK, {
          tc: (x) => x.localGet(TC),
          fn: (x) => x.localGet(FN),
          ctx: (x) => x.localGet(CTX),
          self: (x) => x.localGet(THIS),
          args: (x) => x.localGet(ARGS),
        });
        c.call(this.runStores());
      },
    );
  },

  /** %w.dc.runStoresApply(i, data, fn, thisArg, args) → dyn — the user's
   * `channel.runStores(data, fn, thisArg, ...args)`. */
  runStoresApply(): number {
    return this.def("runStoresApply", [I32, this.dynRef, this.dynRef, this.dynRef, this.vecRef], [this.dynRef], (c) => {
      c.localGet(0);
      c.localGet(1);
      this.newBody(c, OP_APPLY, {
        fn: (x) => x.localGet(2),
        self: (x) => x.localGet(3),
        args: (x) => x.localGet(4),
      });
      c.call(this.runStores());
    });
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    tcArrT: (typeof dcTracingPart)["tcArrT"];
    tcsG: (typeof dcTracingPart)["tcsG"];
    nTcsG: (typeof dcTracingPart)["nTcsG"];
    tcNew: (typeof dcTracingPart)["tcNew"];
    tracingChannel: (typeof dcTracingPart)["tracingChannel"];
    tracingChannelOf: (typeof dcTracingPart)["tracingChannelOf"];
    tcChannel: (typeof dcTracingPart)["tcChannel"];
    tcHas: (typeof dcTracingPart)["tcHas"];
    tcSubscribe: (typeof dcTracingPart)["tcSubscribe"];
    tcUnsubscribe: (typeof dcTracingPart)["tcUnsubscribe"];
    traceSync: (typeof dcTracingPart)["traceSync"];
    tracePromise: (typeof dcTracingPart)["tracePromise"];
    wrapEnv: (typeof dcTracingPart)["wrapEnv"];
    tcWrapped: (typeof dcTracingPart)["tcWrapped"];
    traceCallback: (typeof dcTracingPart)["traceCallback"];
    runStoresApply: (typeof dcTracingPart)["runStoresApply"];
  }
}
