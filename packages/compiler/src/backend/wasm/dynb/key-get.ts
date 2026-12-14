/* DynBuilder part: keyGetRaw: the keyed read %w.dyn.keyGet, one build
 * over shared locals.
 *
 * keyGetRaw holds the locals and runs the body's steps in order; each step's
 * emitter lives in key-getb/ (prelude: the receiver's kind, nullish receiver
 * and promise boxes; obj-arm; indexed-arms: ARR, BYTES, STR; func-arm) and
 * reads the shared state from one KeyGetFrame (key-getb/frame.ts).
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { DK } from "./layout.js";
import type { KeyGetFrame } from "./key-getb/frame.js";
import { emitReceiverPrelude, emitNullishReceiver, emitPromiseMembers } from "./key-getb/prelude.js";
import { emitObjArm } from "./key-getb/obj-arm.js";
import { emitArrArm, emitBytesArm, emitStrArm } from "./key-getb/indexed-arms.js";
import { emitFuncArm } from "./key-getb/func-arm.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynKeyGetPart = {
  /** %w.dyn.keyGet(d, k, opt) → `d[k]`, the type-independent keyed read
   * (`scr_dyn_key_get`). A missing member is THE undefined immortal, which
   * is JS's own-property answer — prototype members like `toString` read
   * undefined too. An undefined or null RECEIVER throws Node's catchable
   * TypeError naming the key, unless `opt` (a `?.` step) short-circuits to
   * undefined instead. */
  keyGetRaw(): number {
    return this.cached(
      "keyGet",
      [this.dynRef(), this.deps.strRef(), I32],
      [this.dynRef()],
      (idx) => {
        const dynT = this.dynT();
        const c = new Code();
        const K = 3;
        const IDX = 4;
        const M = 5;
        const MSG = 6;
        const FP = 7;
        const RESULT = 8;
        const f: KeyGetFrame = { c, dynT, K, IDX, M, MSG, FP, RESULT };
        emitReceiverPrelude.call(this, f);
        emitNullishReceiver.call(this, f);
        emitPromiseMembers.call(this, f);
        emitObjArm.call(this, f);
        emitArrArm.call(this, f);
        emitBytesArm.call(this, f);
        emitStrArm.call(this, f);
        emitFuncArm.call(this, f);
        // BYTES has its OWN arm (key-getb/indexed-arms.ts) now; HANDLE and JSVAL are still
        // unconstructible on this tier.
        const handle = this.deps.handle;
        if (handle !== undefined) {
          // INC-29 U1: the handle's own properties (net.ts).
          this.arm(c, K, [DK.HANDLE], () => {
            c.localGet(0);
            c.localGet(1);
            c.call(handle.keyGet());
          });
          this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
        } else {
          this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
        }
        // NUM and BOOL have no own properties: JS reads undefined.
        c.globalGet(this.undefinedGlobal());
        this.mb.setBody(
          idx,
          [
            I32 /* K=3 */,
            I32 /* IDX=4 */,
            this.dynRef() /* M=5 */,
            this.deps.strRef() /* MSG=6 */,
            { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=7 */,
            this.dynRef() /* RESULT=8 */,
          ],
          c.bytes(),
        );
      },
    );
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    keyGetRaw: (typeof dynKeyGetPart)["keyGetRaw"];
  }
}
