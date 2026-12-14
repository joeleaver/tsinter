/* DcBuilder part: setImmediate as a value, and new Promise(setImmediate).
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { DK, DYN_KIND } from "../dynb/layout.js";
import { I32 } from "../module.js";
import { ANY_HEAP, ANY_REF } from "./layout.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcImmediatePart = {
  /* ── setImmediate as a value, new Promise(setImmediate) ───────────── */

  /** %w.dc.setImmediateValue() → the interned FUNC (one function object,
   * `setImmediate === setImmediate`). Calling it validates the callback
   * (Node's validateFunction) and schedules callback(...rest) on the
   * immediate queue; it answers undefined (S092 (c)). */
  setImmediateValue(): number {
    return this.def("setImmediateValue", [], [this.dynRef], (c) => {
      const g = this.nullGlobal("setImmFn", { kind: "ref", nullable: true, typeIndex: this.dyn.dynT() });
      const env = this.thunkEnv("marker", [I32]);
      c.globalGet(g);
      c.refIsNull();
      c.ifVoid();
      this.dyn.boxFn(
        c,
        (x) => {
          x.i32Const(0);
          x.structNew(env);
        },
        (x) => x.refFunc(this.setImmThunk()),
        -1,
        (x) => this.deps.lit(x, "setImmediate"),
        1,
      );
      c.globalSet(g);
      c.end();
      c.globalGet(g);
    });
  },

  setImmThunk(): number {
    return this.defTyped("setImmThunk", this.dyn.thunkSig(), 2, (c, local) => {
      const CB = local(this.dynRef);
      const REST = local(this.vecRef);
      const I = local(I32);
      const pair = this.deps.voidClos();
      const env = this.voidEnv("imm", [this.dynRef, this.vecRef, ANY_REF]);
      const run = this.defTyped("immRun", pair.fn, 1, (x, l2) => {
        const SAVE = l2(ANY_REF);
        const E = l2({ kind: "ref", nullable: true, typeIndex: env });
        const CBL = l2(this.dynRef);
        const RL = l2(this.vecRef);
        x.localGet(0);
        x.refCast(env);
        x.localSet(E);
        if (this.deps.alsLive) {
          x.globalGet(this.alsCurGlobal());
          x.localSet(SAVE);
          x.localGet(E);
          x.structGet(env, 3);
          x.globalSet(this.alsCurGlobal());
        }
        x.localGet(E);
        x.structGet(env, 1);
        x.localSet(CBL);
        x.localGet(E);
        x.structGet(env, 2);
        x.localSet(RL);
        this.callPlain(x, CBL, RL, "callback");
        x.drop();
        if (this.deps.alsLive) {
          x.localGet(SAVE);
          x.globalSet(this.alsCurGlobal());
        }
      });
      this.argAt(c, 1, 0);
      c.localTee(CB);
      c.structGet(this.dyn.dynT(), DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      this.throwNotFunctionArg(c, "callback", CB);
      this.nullDyn(c);
      c.return_();
      c.end();
      this.newVec(c);
      c.localSet(REST);
      c.i32Const(1);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      this.dyn.arrLen(c, (x) => x.localGet(1));
      c.i32GeS();
      c.brIf(1);
      c.localGet(REST);
      this.dyn.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
      c.call(this.deps.vecPush());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.refFunc(run);
      c.localGet(CB);
      c.localGet(REST);
      if (this.deps.alsLive) c.globalGet(this.alsCurGlobal());
      else c.refNull(ANY_HEAP);
      c.structNew(env);
      c.call(this.deps.setImmediate());
      c.drop();
      this.undef(c);
    });
  },

  /** %w.dc.immediatePromise() → a pending promise an immediate fulfils —
   * `new Promise(setImmediate)`: setImmediate(resolve, reject) runs
   * resolve(reject), so the value is the executor's reject function (an
   * anonymous native function; it is a no-op by the time anyone holds
   * it, the promise being settled). */
  immediatePromise(): number {
    return this.def("immediatePromise", [], [this.deps.promRef()], (c, local) => {
      const P = local(this.deps.promRef());
      const pair = this.deps.voidClos();
      const env = this.voidEnv("immProm", [this.deps.promRef()]);
      const marker = this.thunkEnv("marker", [I32]);
      const noop = this.defTyped("immReject", this.dyn.thunkSig(), 2, (x) => this.undef(x));
      const run = this.defTyped("immResolve", pair.fn, 1, (x) => {
        x.localGet(0);
        x.refCast(env);
        x.structGet(env, 1);
        x.i32Const(this.deps.excRef);
        x.f64Const(0);
        this.dyn.boxFn(
          x,
          (y) => {
            y.i32Const(0);
            y.structNew(marker);
          },
          (y) => y.refFunc(noop),
          -1,
          (y) => y.refNull(this.deps.strType()),
          1,
        );
        x.i32Const(-1);
        x.i32Const(1);
        x.call(this.deps.settle());
      });
      c.call(this.deps.mint());
      c.localSet(P);
      c.refFunc(run);
      c.localGet(P);
      c.structNew(env);
      c.call(this.deps.setImmediate());
      c.drop();
      c.localGet(P);
    });
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    setImmediateValue: (typeof dcImmediatePart)["setImmediateValue"];
    setImmThunk: (typeof dcImmediatePart)["setImmThunk"];
    immediatePromise: (typeof dcImmediatePart)["immediatePromise"];
  }
}
