/* Assembler part: the exception protocol's helpers. The exception types,
 * the pending-flag unwind and check, the caught value and its class
 * test, the cell clears, fetch's cause type, two Node TypeErrors (a bad
 * highWaterMark, an unknown encoding), and the named traps and refusals.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { ClassMeta } from "../../../shared/class-graph.js";
import { CI_PRE, CLASS_VT, type ClassInfo } from "../../classes.js";
import { Code } from "../../code.js";
import { addZeroTailType } from "../../codeb/state.js";
import { VIEW_TOKEN } from "../../dynb/layout.js";
import { F64, I32, type FieldType, type ValType } from "../../module.js";
import { EXC_STR, EXC_REF, EXC_OBJ, ANY_HEAP, ANY_REF, EQ_REF } from "../consts/layout.js";
import type { SrcLoc } from "../../../../ir/nodes.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsExceptionsPart = {
  exc(): NonNullable<typeof this.excField> {
    if (this.excField === null) {
      const strRef: ValType = { kind: "ref", nullable: true, typeIndex: this.strType };
      // The snapshot a catch TAKES from the cell: the kind tag, the two
      // payload slots, and the thrown class's preorder position — copied
      // in because the cell is cleared on entry and a later throw inside
      // the handler would otherwise move the answer under a class test.
      const caughtT = this.mb.structType([
        { storage: I32, mutable: false },
        { storage: F64, mutable: false },
        { storage: ANY_REF, mutable: false },
        { storage: I32, mutable: false },
      ]);
      // The builtin error instance: vt, name, message, and the %code slot
      // (null = absent). Slot 0 used to be a class ID out of
      // RUNTIME_ERROR_CLASSES — it is now the same `vt` every hierarchy
      // class carries, so a builtin error and a user class answer
      // instanceof through ONE mechanism and a user `extends Error` class
      // can simply SUBTYPE this struct (its IR field prefix is exactly
      // name/message/%code). Hence OPEN rather than final. `name` and
      // `message` are MUTABLE — Node's are plain writable fields and the
      // IR's class def declares them so; vt and %code are stamped once.
      // GH #146: then the encoding slot (ERR_BOX), written once by the
      // error's first crossing into a dynamic value.
      const errFields: FieldType[] = [
        { storage: this.classes.ciRef(), mutable: false },
        { storage: strRef, mutable: true },
        { storage: strRef, mutable: true },
        { storage: strRef, mutable: false },
        { storage: EQ_REF, mutable: true },
        // Object keys: the identity-hash slot (ERR_IDH), 0 until the error
        // is first used as a Map/Set key — in a module with identity keys.
        ...(this.idKeys ? [{ storage: I32, mutable: true } as FieldType] : []),
      ];
      const errT = this.mb.openStructType("class:err", errFields);
      // Object keys: every struct.new of errT itself zeroes ERR_IDH (codeb/gc.ts
      // zero tail); its subtypes (domex, fetchCause, user error classes)
      // spell the zero after ERR_BOX.
      if (this.idKeys) addZeroTailType(errT);
      const kindG = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(0);
      });
      const f64G = this.mb.addGlobal(F64, true, (w) => {
        w.u8(0x44);
        w.f64(0);
      });
      const refG = this.mb.addGlobal(ANY_REF, true, (w) => {
        w.u8(0xd0);
        w.sleb(ANY_HEAP);
      });
      const preG = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(-1); // no object pending
      });
      this.excField = { kindG, f64G, refG, preG, caughtT, errT, errFields };
    }
    return this.excField;
  },

  /** An already-evaluated instance's DYNAMIC preorder position, from
   * local `slot`, pushed as an i32. A hierarchy class reads it off the
   * vt — an Error-typed binding really can hold a subclass — while a
   * standalone class has exactly one possible runtime class and no vt to
   * read, so its position is a compile-time constant. */
  emitDynamicPre(slot: number, info: ClassInfo): void {
    const code = this.fn.code;
    if (!info.meta.hierarchy) {
      code.i32Const(info.meta.pre);
      return;
    }
    code.localGet(slot);
    code.structGet(info.struct, CLASS_VT);
    code.structGet(this.classes.ci(), CI_PRE);
  },

  /** The unwind at a point where an exception is pending: branch to the
   * innermost handler of THIS function, or return a dummy value the
   * caller never reads (its pending check fires before any use). The
   * caller owns the surrounding condition; `throw` unwinds directly.
   * `keepUnwound`: `%w.unwound` already says whether the function's callers
   * are to learn of it that way (errors/unwound.ts); else they are not. */
  emitUnwind(keepUnwound = false): void {
    if (!keepUnwound) this.emitUnwound(this.fn.code, 0);
    const target = this.fn.tryStack[this.fn.tryStack.length - 1];
    if (target !== undefined) {
      this.brTo(target, false);
      return;
    }
    const code = this.fn.code;
    const rt = this.fn.fn.returnType;
    if (rt.kind !== "void") {
      const soft = this.mapTypeSoft(rt);
      if (soft.kind === "f64") code.f64Const(0);
      else if (soft.kind === "ref") code.refNull(soft.typeIndex);
      else if (soft.kind === "i64") code.i64Const(0n);
      else code.i32Const(0);
    }
    this.fn.unwinding = true;
    code.return_();
    this.fn.unwinding = false;
  },

  /** The emitter contract for exceptions (the native backends' rule,
   * ported): after EVERY call that can throw, test the pending tag and
   * unwind. Values already on the stack are simply abandoned by the
   * branch — wasm truncates the operand stack at a br. */
  emitPendingCheck(): void {
    const { name } = this.fn.fn;
    this.pendingChecks.set(name, (this.pendingChecks.get(name) ?? 0) + 1);
    const code = this.fn.code;
    code.globalGet(this.exc().kindG);
    this.openIf();
    this.emitUnwind();
    this.close();
    // Checked: the node's calls so far are no longer open (runtime-calls.ts).
    if (code.openCalls.length > code.nodeFrom) code.openCalls.length = code.nodeFrom;
  },

  caughtRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.exc().caughtT };
  },

  /** `caught instanceof C` on a snapshot already in local `c`: the kind
   * is OBJ and the recorded interval position falls inside C's range.
   * The payload is never touched — which is the point. A cast-based test
   * would have to name a struct, and the thrown object may be a class
   * with no relation to C at all (an ordinary user class thrown into a
   * handler asking about Error); the interval simply answers false.
   * Leaves an i32. Shared by caughtTest's instanceof and caughtCheck. */
  emitCaughtIsClass(meta: ClassMeta, c: number, className: string, loc: SrcLoc | undefined): void {
    const exc = this.exc();
    const code = this.fn.code;
    if (this.caughtMayBeView(className)) {
      // GH #683: an instance of a class that is no Error is thrown as its
      // view; the instance behind it answers.
      this.emitCaughtIsView(c);
      this.openIfResult(I32);
      const dynRef = this.dyn.dynRef();
      const d = this.acquireScratch(dynRef);
      code.localGet(c);
      code.structGet(exc.caughtT, 2);
      code.refCast(this.dyn.dynT());
      code.localSet(d);
      if (!this.emitViewOfClassTest(code, d, className, loc)) code.unreachable();
      this.releaseScratch(dynRef, d);
      code.else_();
      this.emitCaughtInInterval(meta, c);
      this.close();
      return;
    }
    this.emitCaughtInInterval(meta, c);
  },

  /** Can a thrown instance of `className` sit in the cell as a view: the
   * module makes views, and the class is no Error (those keep their own
   * kind)? */
  caughtMayBeView(className: string): boolean {
    return this.viewsLive && !this.isErrorClass(className);
  },

  /** Is the snapshot in local `c` a thrown view? Leaves an i32. */
  emitCaughtIsView(c: number): void {
    const exc = this.exc();
    const code = this.fn.code;
    code.localGet(c);
    code.structGet(exc.caughtT, 0);
    code.i32Const(EXC_REF);
    code.i32Eq();
    this.openIfResult(I32);
    code.localGet(c);
    code.structGet(exc.caughtT, 2);
    code.refTest(this.dyn.dynT());
    this.openIfResult(I32);
    this.dyn.isView(code, (x) => {
      x.localGet(c);
      x.structGet(exc.caughtT, 2);
      x.refCast(this.dyn.dynT());
    });
    code.else_();
    code.i32Const(0);
    this.close();
    code.else_();
    code.i32Const(0);
    this.close();
  },

  /** The payload of the snapshot in local `c`, proven to be a `className`
   * (emitCaughtIsClass), as that class's struct. */
  emitCaughtInstance(c: number, className: string, struct: number): void {
    const exc = this.exc();
    const code = this.fn.code;
    if (this.caughtMayBeView(className)) {
      this.emitCaughtIsView(c);
      this.openIfResult({ kind: "ref", nullable: true, typeIndex: struct });
      this.dyn.viewField(code, (x) => {
        x.localGet(c);
        x.structGet(exc.caughtT, 2);
        x.refCast(this.dyn.dynT());
      }, VIEW_TOKEN);
      code.refCast(struct);
      code.else_();
      code.localGet(c);
      code.structGet(exc.caughtT, 2);
      code.refCast(struct);
      this.close();
      return;
    }
    code.localGet(c);
    code.structGet(exc.caughtT, 2);
    code.refCast(struct);
  },

  /** emitCaughtIsClass over a payload the cell holds by its own class. */
  emitCaughtInInterval(meta: ClassMeta, c: number): void {
    const exc = this.exc();
    const code = this.fn.code;
    code.localGet(c);
    code.structGet(exc.caughtT, 0);
    code.i32Const(EXC_OBJ);
    code.i32Eq();
    // A root with no base spans every class in its own hierarchy, but
    // NOT other hierarchies, so the range test is still needed — unlike
    // the closed builtin table this replaces, where "any OBJ" was sound.
    this.openIfResult(I32);
    const pre = this.acquireScratch(I32);
    code.localGet(c);
    code.structGet(exc.caughtT, 3);
    code.localTee(pre);
    code.i32Const(meta.pre);
    code.i32GeS();
    code.localGet(pre);
    code.i32Const(meta.post);
    code.i32LeS();
    code.i32And();
    this.releaseScratch(I32, pre);
    code.else_();
    code.i32Const(0);
    this.close();
  },

  /** Clear the cell: no kind pending, and the payload ref dropped so the
   * GC can collect it. */
  emitCellClear(): void {
    this.emitCellClearInto(this.fn.code);
  },

  /** The same clear into ANY `Code` — the runtime builders that CATCH
   * rather than propagate need it (jsonb/dyn-entry.ts's `%j`, which turns the
   * circular TypeError into the text "[Circular]"). */
  emitCellClearInto(c: Code): void {
    const exc = this.exc();
    c.refNull(ANY_HEAP);
    c.globalSet(exc.refG);
    c.i32Const(-1);
    c.globalSet(exc.preG);
    c.i32Const(0);
    c.globalSet(exc.kindG);
  },

  /** `class:fetchCause` (#227) — errT's five fields, then the host's
   * `cause` (an error, field 5 (6 with ERR_IDH): FETCH_CAUSE): fetch's "fetch failed" TypeError and the
   * request-construction errors that carry one. */
  fetchCauseT(): number {
    if (this.fetchCauseType !== null) return this.fetchCauseType;
    const exc = this.exc();
    this.fetchCauseType = this.mb.subStructType(
      "class:fetchCause",
      [...exc.errFields, { storage: { kind: "ref", nullable: true, typeIndex: exc.errT }, mutable: false }],
      exc.errT,
    );
    return this.fetchCauseType;
  },

  /** Node's getHighWaterMark TypeError over the rendering `pushRecv`
   * leaves (GH #86 review): fills the cell; the caller checks it. */
  emitHwmInvalid(code: Code, pushRecv: (c: Code) => void): void {
    this.emitSetCellError(code, "%TypeError", "TypeError", (cc) => {
      this.pushStrLitInto(cc, "The property 'options.highWaterMark' is invalid. Received ");
      pushRecv(cc);
      cc.call(this.concatHelper());
    }, "ERR_INVALID_ARG_VALUE");
  },

  /** Node's ERR_UNKNOWN_ENCODING TypeError naming the string `pushName`
   * leaves; fills the cell. */
  emitUnknownEncoding(code: Code, pushName: (c: Code) => void): void {
    this.emitSetCellError(code, "%TypeError", "TypeError", (cc) => {
      this.pushStrLitInto(cc, "Unknown encoding: ");
      pushName(cc);
      cc.call(this.concatHelper());
    }, "ERR_UNKNOWN_ENCODING");
  },

  /** Print `message` as the uncaught report and stop (the builders'
   * `namedTrap`). */
  emitNamedTrap(c: Code, message: string): void {
    const exc = this.exc();
    this.pushStrLitInto(c, message);
    c.globalSet(exc.refG);
    c.i32Const(EXC_STR);
    c.globalSet(exc.kindG);
    c.call(this.reportUncaughtHelper());
  },

  /** SEMANTICS.md S118: a surface whose Node behaviour on OS `id` the tier
   * does not model yet stops there by name, never silently differs. */
  emitUnsupportedOn(c: Code, id: number, what: string): void {
    this.os.emitUnsupportedOn(c, id, what, (cc, m) => this.emitNamedTrap(cc, m));
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    exc: (typeof errorsExceptionsPart)["exc"];
    emitDynamicPre: (typeof errorsExceptionsPart)["emitDynamicPre"];
    emitUnwind: (typeof errorsExceptionsPart)["emitUnwind"];
    emitPendingCheck: (typeof errorsExceptionsPart)["emitPendingCheck"];
    caughtRef: (typeof errorsExceptionsPart)["caughtRef"];
    emitCaughtIsClass: (typeof errorsExceptionsPart)["emitCaughtIsClass"];
    caughtMayBeView: (typeof errorsExceptionsPart)["caughtMayBeView"];
    emitCaughtIsView: (typeof errorsExceptionsPart)["emitCaughtIsView"];
    emitCaughtInstance: (typeof errorsExceptionsPart)["emitCaughtInstance"];
    emitCaughtInInterval: (typeof errorsExceptionsPart)["emitCaughtInInterval"];
    emitCellClear: (typeof errorsExceptionsPart)["emitCellClear"];
    emitCellClearInto: (typeof errorsExceptionsPart)["emitCellClearInto"];
    fetchCauseT: (typeof errorsExceptionsPart)["fetchCauseT"];
    emitHwmInvalid: (typeof errorsExceptionsPart)["emitHwmInvalid"];
    emitUnknownEncoding: (typeof errorsExceptionsPart)["emitUnknownEncoding"];
    emitNamedTrap: (typeof errorsExceptionsPart)["emitNamedTrap"];
    emitUnsupportedOn: (typeof errorsExceptionsPart)["emitUnsupportedOn"];
  }
}
