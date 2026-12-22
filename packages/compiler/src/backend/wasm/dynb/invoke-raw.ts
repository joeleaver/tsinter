/* DynBuilder part: invokeRaw: %w.dyn.invoke:<method>, the per-name
 * prototype-method ladder.
 *
 * invokeRaw runs the ladder's rungs as ordered steps over the locals and the
 * shared closures of invoke-rawb/frame.ts; each step's emitter lives in invoke-rawb/
 * (prologue: the kind read, fences and the first rungs; obj-proto:
 * Object.prototype's call; obj, func, arr, str, num, bytes: the arms by
 * receiver kind; inherited: the last arms) and reads the shared state from
 * one InvokeFrame (invoke-rawb/frame.ts).
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { invokeFrame, invokeLocals, type InvokeProtoFrame } from "./invoke-rawb/frame.js";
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
        const c = new Code();
        const f = invokeFrame(this, method, c);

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
        f.throwNotFn();
        this.mb.setBody(idx, invokeLocals(this), c.bytes());
      },
    );
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    invokeRaw: (typeof dynInvokeRawPart)["invokeRaw"];
  }
}
