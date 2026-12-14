/* DynBuilder part: invokeRaw: %w.dyn.invoke:<method>, the per-name
 * prototype-method ladder.
 *
 * invokeRaw holds the locals and the shared closures and runs the ladder's
 * rungs as ordered steps; each step's emitter lives in invoke-rawb/
 * (prologue: the kind read, fences and the first rungs; obj-proto:
 * Object.prototype's call; obj, func, arr, str, num, bytes: the arms by
 * receiver kind; inherited: the last arms) and reads the shared state from
 * one InvokeFrame (invoke-rawb/frame.ts).
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import type { InvokeFrame, InvokeProtoFrame } from "./invoke-rawb/frame.js";
import { emitKindFences, emitNameGuards } from "./invoke-rawb/prologue.js";
import { objProtoForms } from "./invoke-rawb/obj-proto.js";
import { emitObjArm } from "./invoke-rawb/obj.js";
import { emitFnOwnCall, emitFnToString, emitFnMethods } from "./invoke-rawb/func.js";
import { emitArrArms } from "./invoke-rawb/arr.js";
import { emitStrArm } from "./invoke-rawb/str.js";
import { emitNumArm } from "./invoke-rawb/num.js";
import { emitBytesAndHandleArms } from "./invoke-rawb/bytes.js";
import { emitInheritedArms } from "./invoke-rawb/inherited.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynInvokeRawPart = {
  /** %w.dyn.invoke:&lt;method&gt;(recv, args, what) → the call's result, or
   * null with an exception pending. See the section header in
   * dynb/dispatch.ts for the ladder and for why there is one of these per method NAME. */
  invokeRaw(method: string): number {
    return this.cached(
      `invoke:${method}`,
      [this.dynRef(), this.arrRef(), this.deps.strRef()],
      [this.dynRef()],
      (idx) => {
        const dynT = this.dynT();
        const vecT = this.deps.arrVec().struct;
        const concat = this.deps.concat();
        const c = new Code();
        // One local frame for every method, so the indices below read the
        // same whichever arms a given name grows. Unused slots cost a
        // zero in the locals declaration and nothing at runtime.
        const K = 3;
        const A = 4;
        const N = 5;
        const I = 6;
        const ARGC = 7;
        const OUT = 8;
        const E = 9;
        const R = 10;
        const CB = 11;
        const MSG = 12;
        const S = 13;
        const F0 = 14;
        const F1 = 15;
        const M = 16;
        const J = 17;
        const B = 18;
        const A2 = 19;
        const R2S = 20;

        /** Argument `i` as JS sees it: the value, or `undefined` past the
         * end — C's `argc > i ? args[i] : scr_dyn_undefined()`. */
        const argAt = (i: number): void => {
          c.i32Const(i);
          c.localGet(ARGC);
          c.i32LtU();
          c.ifResult(this.dynRef());
          this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(i), "arg");
          c.else_();
          c.globalGet(this.undefinedGlobal());
          c.end();
        };
        /** Bail out of a sub-helper that may have thrown. */
        const bailIfPending = (): void => {
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
        };
        /** Node's is-not-a-function, then the null result. */
        const throwNotFn = (): void => {
          c.localGet(2);
          c.call(this.notFn());
          c.refNull(dynT);
        };
        /** The LOUD fence for a name that IS on this prototype but has no
         * implementation here — `dyn_throw_unsupported`, a plain Error so
         * a `catch (e) { e instanceof TypeError }` handler does not
         * mistake a missing feature for a type error. */
        const throwUnsupported = (proto: string): void => {
          this.deps.fence(c, (x) =>
            this.deps.lit(x, `'${proto}.prototype.${method}' on a dynamic value is not supported yet`));
          c.refNull(dynT);
        };
        /** `local = payload vector`, then `N = its length`. */
        const loadArr = (): void => {
          this.arrPayload(c, (x) => x.localGet(0));
          c.localSet(A);
          this.arrLen(c, (x) => x.localGet(A));
          c.localSet(N);
        };
        /** A counted forward loop `for (I = from; I < limitPush(); I++)`. */
        const forLoop = (pushLimit: () => void, body: () => void): void => {
          c.block();
          c.loop();
          c.localGet(I);
          pushLimit();
          c.i32GeU();
          c.brIf(1);
          body();
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(0);
          c.end();
          c.end();
        };
        const f: InvokeFrame = {
          method, dynT, vecT, concat, c, K, A, N, I, ARGC, OUT, E, R, CB, MSG, S, F0, F1, M, J, B, A2, R2S, argAt,
          bailIfPending, throwNotFn, throwUnsupported, loadArr, forLoop,
        };

        emitKindFences.call(this, f);
        emitNameGuards.call(this, f);
        const o: InvokeProtoFrame = { ...f, ...objProtoForms.call(this, f) };
        emitObjArm.call(this, o);
        emitFnOwnCall.call(this, f);
        emitFnToString.call(this, f);
        emitFnMethods.call(this, f);
        emitArrArms.call(this, f);
        emitStrArm.call(this, f);
        emitNumArm.call(this, f);
        emitBytesAndHandleArms.call(this, f);
        emitInheritedArms.call(this, o);

        // NUM, BOOL, PROMISE, and FUNC/ARR/STR for the names their own
        // prototypes do not declare: JS's own answer.
        throwNotFn();
        this.mb.setBody(
          idx,
          [
            I32, // K
            this.arrRef(), // A
            I32, // N
            I32, // I
            I32, // ARGC
            this.arrRef(), // OUT
            this.dynRef(), // E
            this.dynRef(), // R
            this.dynRef(), // CB
            this.deps.strRef(), // MSG
            this.deps.strRef(), // S
            F64, // F0
            F64, // F1
            this.dynRef(), // M
            I32, // J
            I32, // B
            this.arrRef(), // A2
            this.deps.strRef(), // R2S
          ],
          c.bytes(),
        );
      },
    );
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    invokeRaw: (typeof dynInvokeRawPart)["invokeRaw"];
  }
}
