/* DateBuilder part: date.parseGetTime's entry point, which tries both
 * grammars, and the flag that tells its call site to fence.
 *
 * Installed on DateBuilder.prototype by installPart (date.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import type { DateBuilder } from "../date.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dateParsePart = {
  /** A mutable i32 global, 0/1: set to 1 by `%w.date.parseGetTime`'s own
   * body immediately before it returns the fence sentinel, and to 0 on
   * every OTHER return path (so a stale `1` from a previous call can never
   * leak). The call site (emitter.ts) reads this right after `call`,
   * before emitting anything that could itself call back into this
   * function (there is nothing that would, but the ordering is the
   * contract). */
  fencedFlag(): number {
    this.fencedGlobal ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    return this.fencedGlobal;
  },

  /** `%w.date.parseGetTime(s) -> f64` — the public entry point
   * (validate.ts's `[STRING]->F64`). Tries grammar 1, then grammar 2;
   * neither producing a disposition sets `fencedFlag()` to 1 and returns
   * a sentinel the caller must NOT use as a value — the call site reads
   * the flag immediately after `call` and, if set, emits the S069 fence
   * (`emitPendingCheck()`'s own shape does not apply here: this key is
   * not in nodes.ts's may-throw set, by design — see this file's header
   * and CP1 §(i)). On EVERY other path `fencedFlag()` is explicitly
   * cleared to 0, so a stale 1 from an earlier call can never leak. */
  parseGetTimeHelper(): number {
    return this.cached("parseGetTime", [this.strRef()], [F64], (idx) => {
      const c = new Code();
      const S = 0;
      const OK = 1, V = 2; // f64 V, i32 OK — declared below in that order
      const locals: ValType[] = [I32, F64];

      c.localGet(S);
      c.call(this.tryGrammar1Helper());
      c.localSet(V);
      c.localSet(OK);
      c.localGet(OK);
      c.ifVoid();
      c.i32Const(0);
      c.globalSet(this.fencedFlag());
      c.localGet(V);
      c.return_();
      c.end();

      c.localGet(S);
      c.call(this.tryGrammar2Helper());
      c.localSet(V);
      c.localSet(OK);
      c.localGet(OK);
      c.ifVoid();
      c.i32Const(0);
      c.globalSet(this.fencedFlag());
      c.localGet(V);
      c.return_();
      c.end();

      // No ASCII digit anywhere: Node's NaN (SEMANTICS.md S069). V8's
      // date parser makes a number token only from ASCII digits, and with
      // no number its DayComposer has no component and fails, so every
      // digit-free string is NaN; any string with a digit keeps the fence.
      const I = 3; // i32, declared below
      locals.push(I32);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(S);
      c.arrayLen();
      c.i32GeU();
      c.ifVoid();
      c.i32Const(0);
      c.globalSet(this.fencedFlag());
      c.f64Const(NaN);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType());
      c.i32Const(48);
      c.i32Sub();
      c.i32Const(10);
      c.i32LtU();
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.i32Const(1);
      c.globalSet(this.fencedFlag());
      c.f64Const(NaN);
      this.mb.setBody(idx, locals, c.bytes());
    });
  },
} satisfies ThisType<DateBuilder> & PartMethods;

declare module "../date.js" {
  interface DateBuilder {
    fencedFlag: (typeof dateParsePart)["fencedFlag"];
    parseGetTimeHelper: (typeof dateParsePart)["parseGetTimeHelper"];
  }
}
