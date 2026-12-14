/* Assembler part: node:stream's libCalls (stream.ts). The reserved
 * eventNames() buckets a stream's construction creates, and the
 * dispatcher over emitStreamLibCall's segments (unit E5 cut its one
 * switch into them, in order). The construction segments stay in
 * emitter.ts: they read Assembler's *_RESERVED statics.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallStreamPart = {
  /** `(recv) -> void` (stack-neutral) — eagerly ensures every reserved
   * bucket in `list`'s canonical order, main-chain names via
   * bucketEnsure(reg, name, reserved=true), 'error' via errBucketEnsure
   * (root, reserved=true) directly. Called once from each stream class's
   * OWN construction site (readable.new/init, writable.new/init,
   * duplex.new/init) — `recv` is that constructor's already-`localSet`
   * receiver local. regEnsure() is idempotent, so no scratch local is
   * needed to cache `reg` across the main-chain calls — one extra
   * cheap null-check per name, construction-only. */
  emitReservedShapeCreate(code: Code, recv: number, list: ReadonlyArray<{ name: string; err: boolean }>): void {
    for (const { name, err } of list) {
      if (err) {
        code.localGet(recv);
        code.i32Const(1); // reserved
        code.call(this.events.errBucketEnsure());
        code.drop();
      } else {
        code.localGet(recv);
        code.call(this.events.regEnsure());
        this.pushStrLitInto(code, name);
        code.i32Const(1); // reserved
        code.call(this.events.bucketEnsure());
        code.drop();
      }
    }
  },

  /** node:stream's Readable (stream.ts) — PASS 1 SCOPE: readable.new/init
   * (STATIC literal-options form only — a dynamic `flags` operand or a
   * present `destroy` closure both refuse by name, the file's own
   * header), push/pushStr/pushNull/unshift/unshiftStr, read, pause/
   * resume/isPaused, destroy/destroyErr, stream.prop's pass-1 names,
   * readable.flowing, stream.errored. Every other `readable.*`/
   * `stream.*` name refuses by its own name in the `default` arm —
   * never silently mishandled. */
  emitStreamLibCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    return (
      this.emitStreamSimplexCtorCall(e) ||
      this.emitStreamDuplexCtorCall(e) ||
      this.emitStreamIoCall(e) ||
      this.emitStreamFlowCall(e)
    );
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitReservedShapeCreate: (typeof libcallStreamPart)["emitReservedShapeCreate"];
    emitStreamLibCall: (typeof libcallStreamPart)["emitStreamLibCall"];
  }
}
