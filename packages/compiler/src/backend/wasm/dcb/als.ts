/* DcBuilder part: AsyncLocalStorage: the current AsyncContextFrame, a
 * store's id, getStore, enterWith, disable, run, and the void-callback
 * wrapper that carries the frame into a job.
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { ANY_HEAP, ANY_REF, FR_IDS, FR_VALS } from "./layout.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcAlsPart = {
  /* ── AsyncLocalStorage ────────────────────────────────────────────── */

  /** The current AsyncContextFrame (anyref: promises.ts's waiter slot
   * stores it untyped). Null = no frame. */
  alsCurGlobal(): number {
    return this.global("alsCur", ANY_REF, (w) => {
      w.u8(0xd0);
      w.sleb(ANY_HEAP);
    });
  },

  alsCountG(): number {
    return this.i32Global("alsCount");
  },

  /** %w.als.new() → a fresh store id. */
  alsNew(): number {
    return this.def("alsNew", [], [F64], (c) => {
      c.globalGet(this.alsCountG());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.alsCountG());
      c.globalGet(this.alsCountG());
      c.f64ConvertI32S();
    });
  },

  /** The current frame, cast, or null — leaves (ref null frameT). */
  curFrame(c: Code): void {
    c.globalGet(this.alsCurGlobal());
    c.refIsNull();
    c.ifResult(this.frameRef());
    c.refNull(this.frameT());
    c.else_();
    c.globalGet(this.alsCurGlobal());
    c.refCast(this.frameT());
    c.end();
  },

  /** %w.als.get(id) → dyn — getStore(): the frame's value, or undefined
   * (no defaultValue: the options form has no lowering). */
  alsGetI(): number {
    return this.def("alsGet", [I32], [this.dynRef], (c, local) => {
      const F = local(this.frameRef());
      const K = local(I32);
      this.curFrame(c);
      c.localTee(F);
      c.refIsNull();
      c.ifVoid();
      this.undef(c);
      c.return_();
      c.end();
      c.localGet(F);
      c.structGet(this.frameT(), FR_IDS);
      c.localGet(0);
      c.call(this.storeIndex());
      c.localTee(K);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      this.undef(c);
      c.return_();
      c.end();
      c.localGet(F);
      c.structGet(this.frameT(), FR_VALS);
      c.localGet(K);
      c.arrayGet(this.dynBufT());
      c.refAsNonNull();
    });
  },

  /** %w.als.enterWith(id, value) — `new AsyncContextFrame(store, data)`
   * (a copy of the current frame with the store set) becomes current. */
  alsEnterWithI(): number {
    return this.def("alsEnterWith", [I32, this.dynRef], [], (c, local) => {
      const frameT = this.frameT();
      const idsT = this.i32ArrT();
      const bufT = this.dynBufT();
      const F = local(this.frameRef());
      const IDS = local(this.i32ArrRef());
      const VALS = local(this.dynBufRef());
      const NIDS = local(this.i32ArrRef());
      const NVALS = local(this.dynBufRef());
      const K = local(I32);
      this.curFrame(c);
      c.localTee(F);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(idsT);
      c.localSet(IDS);
      c.i32Const(0);
      c.arrayNewDefault(bufT);
      c.localSet(VALS);
      c.else_();
      c.localGet(F);
      c.structGet(frameT, FR_IDS);
      c.localSet(IDS);
      c.localGet(F);
      c.structGet(frameT, FR_VALS);
      c.localSet(VALS);
      c.end();
      c.localGet(IDS);
      c.localGet(0);
      c.call(this.storeIndex());
      c.localTee(K);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      // Same key set: copy, then replace the value.
      c.localGet(IDS);
      c.arrayLen();
      c.arrayNewDefault(idsT);
      c.localTee(NIDS);
      c.i32Const(0);
      c.localGet(IDS);
      c.i32Const(0);
      c.localGet(IDS);
      c.arrayLen();
      c.arrayCopy(idsT, idsT);
      c.localGet(VALS);
      c.arrayLen();
      c.arrayNewDefault(bufT);
      c.localTee(NVALS);
      c.i32Const(0);
      c.localGet(VALS);
      c.i32Const(0);
      c.localGet(VALS);
      c.arrayLen();
      c.arrayCopy(bufT, bufT);
      c.localGet(NVALS);
      c.localGet(K);
      c.localGet(1);
      c.arraySet(bufT);
      c.else_();
      this.appendCopy(c, idsT, IDS, NIDS, (x) => x.localGet(0));
      this.appendCopy(c, bufT, VALS, NVALS, (x) => x.localGet(1));
      c.end();
      c.localGet(NIDS);
      c.localGet(NVALS);
      c.structNew(frameT);
      c.globalSet(this.alsCurGlobal());
    });
  },

  /** %w.als.disable(id) — `frame?.delete(store)` on the CURRENT frame,
   * in place (continuations sharing the frame see it too, as in Node). */
  alsDisableI(): number {
    return this.def("alsDisable", [I32], [], (c, local) => {
      const frameT = this.frameT();
      const F = local(this.frameRef());
      const A = local(this.i32ArrRef());
      const B = local(this.dynBufRef());
      const NA = local(this.i32ArrRef());
      const NB = local(this.dynBufRef());
      const K = local(I32);
      this.curFrame(c);
      c.localTee(F);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(F);
      c.structGet(frameT, FR_IDS);
      c.localTee(A);
      c.localGet(0);
      c.call(this.storeIndex());
      c.localTee(K);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(F);
      c.structGet(frameT, FR_VALS);
      c.localSet(B);
      this.removeCopy(c, this.i32ArrT(), A, K, NA);
      this.removeCopy(c, this.dynBufT(), B, K, NB);
      c.localGet(F);
      c.localGet(NA);
      c.structSet(frameT, FR_IDS);
      c.localGet(F);
      c.localGet(NB);
      c.structSet(frameT, FR_VALS);
    });
  },

  /** %w.als.run(id, value, fn, args) → dyn — AsyncLocalStorage.run:
   * ObjectIs(prior, data) calls straight through; otherwise enterWith,
   * ReflectApply(fn, null, args), finally enterWith(prior). */
  alsRunI(): number {
    return this.def("alsRun", [I32, this.dynRef, this.dynRef, this.vecRef], [this.dynRef], (c, local) => {
      const PRIOR = local(this.dynRef);
      const R = local(this.dynRef);
      const callFn = (x: Code): void => {
        x.localGet(2);
        x.globalGet(this.dyn.nullGlobal());
        x.localGet(3);
        x.call(this.apply());
      };
      c.localGet(0);
      c.call(this.alsGetI());
      c.localTee(PRIOR);
      c.localGet(1);
      c.call(this.dyn.sameValueDyn());
      c.ifVoid();
      callFn(c);
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(this.alsEnterWithI());
      callFn(c);
      c.localSet(R);
      c.localGet(0);
      c.localGet(PRIOR);
      c.call(this.alsEnterWithI());
      c.localGet(R);
    });
  },

  /** %w.als.wrapVoid(clos) → clos — a void callback that runs with the
   * frame current NOW (the timer/immediate/nextTick capture). */
  wrapVoid(): number {
    return this.def(
      "wrapVoid",
      [{ kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }],
      [{ kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }],
      (c) => {
        const pair = this.deps.voidClos();
        const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
        const env = this.voidEnv("als", [closRef, ANY_REF]);
        const run = this.defTyped("alsRunVoid", pair.fn, 1, (x, l2) => {
          const SAVE = l2(ANY_REF);
          const INNER = l2(closRef);
          x.globalGet(this.alsCurGlobal());
          x.localSet(SAVE);
          x.localGet(0);
          x.refCast(env);
          x.structGet(env, 2);
          x.globalSet(this.alsCurGlobal());
          x.localGet(0);
          x.refCast(env);
          x.structGet(env, 1);
          x.localTee(INNER);
          x.localGet(INNER);
          x.structGet(pair.clos, 0);
          x.callRef(pair.fn);
          x.localGet(SAVE);
          x.globalSet(this.alsCurGlobal());
        });
        c.refFunc(run);
        c.localGet(0);
        c.globalGet(this.alsCurGlobal());
        c.structNew(env);
      },
    );
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    alsCurGlobal: (typeof dcAlsPart)["alsCurGlobal"];
    alsCountG: (typeof dcAlsPart)["alsCountG"];
    alsNew: (typeof dcAlsPart)["alsNew"];
    curFrame: (typeof dcAlsPart)["curFrame"];
    alsGetI: (typeof dcAlsPart)["alsGetI"];
    alsEnterWithI: (typeof dcAlsPart)["alsEnterWithI"];
    alsDisableI: (typeof dcAlsPart)["alsDisableI"];
    alsRunI: (typeof dcAlsPart)["alsRunI"];
    wrapVoid: (typeof dcAlsPart)["wrapVoid"];
  }
}
