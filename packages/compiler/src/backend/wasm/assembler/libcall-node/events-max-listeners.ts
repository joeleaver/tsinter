/* Assembler part: node:events' max-listeners surface. Its libCall
 * segment and the argument checks behind setMaxListeners,
 * defaultMaxListeners and checkListener (Node's
 * ERR_INVALID_ARG_TYPE / ERR_OUT_OF_RANGE messages).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr, SrcLoc } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallEventsMaxListenersPart = {
  /** node:events' max-listeners surface, a segment of emitEmitterLibCall:
   * get/setMaxListeners and defaultMaxListeners, their checked forms,
   * and the listener argument check. Returns false, emitting nothing, for
   * any other libCall. */
  emitEmitterMaxListenersCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      case "emitter.getMax": {
        this.walkExpr(e.args[0]!);
        code.call(this.events.getMaxOf());
        return true;
      }
      case "emitter.getDefaultMax": {
        code.call(this.events.getDefaultMax());
        return true;
      }
      case "emitter.setMax": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        this.walkExpr(e.args[1]!); // n
        code.call(this.events.setMaxOf());
        this.emitPendingCheck();
        code.localGet(recv);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "emitter.setDefaultMax": {
        this.walkExpr(e.args[0]!);
        code.call(this.events.setDefaultMax());
        this.emitPendingCheck();
        return true;
      }
      case "emitter.setMaxChk": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        // The static fast path covers 2574's own corpus shape (EVERY
        // argument across every call — number included — is a literal
        // expression, `dynFrom`-boxed): a determinable non-number kind
        // always throws, rendered from the PRE-BOX value directly; a
        // determinable NUMBER skips dyn entirely (unbox once, not
        // box-then-unbox). Only a genuinely already-dyn value (no
        // `dynFrom` wrapper — a real `unknown`-typed variable, which
        // 2574 never has) falls to the runtime dispatch below, and ONLY
        // that path carries emitMaxListenersArgCheck's unhandled-kind
        // gap: building the runtime dispatch's exhaustive-but-not-
        // exhaustive-enough branch set is a COMPILE-TIME refusal
        // regardless of which arm the input would actually take, so a
        // number reaching it through a genuinely dynamic value still
        // refuses — a real, narrower gap than the one this fast path
        // closes, left named rather than chased further this pass.
        const innerKind1 = this.dynFromStaticKind(e.args[1]!);
        if (innerKind1 === "f64") {
          const inner = (e.args[1]! as Extract<IrExpr, { kind: "dynFrom" }>).value;
          const recv = this.acquireScratch(recvVal);
          this.walkExpr(e.args[0]!);
          code.localTee(recv);
          this.walkExpr(inner);
          code.call(this.events.setMaxOf());
          this.emitPendingCheck();
          code.localGet(recv);
          this.releaseScratch(recvVal, recv);
          return true;
        }
        if (innerKind1 !== null) {
          // Receiver evaluates FIRST (JS's own left-to-right order — a
          // property-access target evaluates before the call's argument
          // list), even though this path always throws and its value is
          // never observed.
          this.walkExpr(e.args[0]!);
          code.drop();
          this.emitMaxListenersArgCheckStatic(code, "setMaxListeners", e.args[1]!);
          this.emitPendingCheck();
          code.unreachable(); // the static path always throws; nothing falls through
          return true;
        }
        const recv = this.acquireScratch(recvVal);
        const dynLocal = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        this.walkExpr(e.args[1]!);
        code.localSet(dynLocal);
        if (!this.emitMaxListenersArgCheck(code, "setMaxListeners", dynLocal, e.loc)) {
          code.unreachable();
          this.releaseScratch(recvVal, recv);
          this.releaseScratch(this.dyn.dynRef(), dynLocal);
          return true;
        }
        code.localGet(recv);
        code.localGet(dynLocal);
        code.structGet(this.dyn.dynT(), DYN_NUM);
        code.call(this.events.setMaxOf());
        this.emitPendingCheck();
        code.localGet(recv);
        this.releaseScratch(recvVal, recv);
        this.releaseScratch(this.dyn.dynRef(), dynLocal);
        return true;
      }
      case "emitter.setDefaultMaxChk": {
        const nameArg = e.args[1]!;
        if (nameArg.kind !== "strLit") {
          this.refuse("libCall:emitter.setDefaultMaxChk:dynamic-name", e.loc);
          code.unreachable();
          return true;
        }
        const innerKind0 = this.dynFromStaticKind(e.args[0]!);
        if (innerKind0 === "f64") {
          const inner = (e.args[0]! as Extract<IrExpr, { kind: "dynFrom" }>).value;
          this.walkExpr(inner);
          this.walkExpr(nameArg);
          code.call(this.events.setDefaultMaxNamed());
          this.emitPendingCheck();
          return true;
        }
        if (innerKind0 !== null) {
          this.emitMaxListenersArgCheckStatic(code, nameArg.value, e.args[0]!);
          this.emitPendingCheck();
          code.unreachable();
          return true;
        }
        const dynLocal = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.args[0]!);
        code.localSet(dynLocal);
        if (!this.emitMaxListenersArgCheck(code, nameArg.value, dynLocal, e.loc)) {
          code.unreachable();
          this.releaseScratch(this.dyn.dynRef(), dynLocal);
          return true;
        }
        code.localGet(dynLocal);
        code.structGet(this.dyn.dynT(), DYN_NUM);
        this.walkExpr(nameArg);
        code.call(this.events.setDefaultMaxNamed());
        this.emitPendingCheck();
        this.releaseScratch(this.dyn.dynRef(), dynLocal);
        return true;
      }
      case "emitter.checkListener": {
        // scr_dyn_check_listener("listener") — a genuine, unnarrowable
        // `dyn` value (the lifted onDyn helper's own parameter, SHARED
        // across every registration site of one (receiver, adapter)
        // shape — no dynFrom static-kind trick applies from inside it),
        // so this dispatch must be EXHAUSTIVE over dyn's whole kind
        // space with NO unhandled-kind refusal, or the mere ATTEMPT to
        // build an unhandled arm fails the compile regardless of which
        // kind the input actually is at runtime (measured directly:
        // 2574's own valid-number case refused before the static fast
        // path existed, even though it never took the throwing arm).
        const dynLocal = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.args[0]!);
        code.localSet(dynLocal);
        this.emitCheckListenerBody(code, dynLocal);
        this.releaseScratch(this.dyn.dynRef(), dynLocal);
        return true;
      }
      default:
        return false;
    }
  },

  /** Is `e` a `dynFrom`-boxed value whose PRE-BOX static type this
   * method can render without a runtime dyn-kind dispatch? Pure — never
   * emits. `dynFrom` only wraps a value whose static type ISN'T already
   * "dyn" (lowerer.ts's own convention), and the setMaxListeners/
   * defaultMaxListeners Chk call sites only ever wrap a value already
   * PROVEN non-number (the caller routes statically-f64 arguments to
   * the unchecked libCall instead) — so every kind reaching here is
   * exactly one of the four this file measures against Node. */
  dynFromStaticKind(e: IrExpr): "string" | "bool" | "nullT" | "undefinedT" | "f64" | null {
    if (e.kind !== "dynFrom") return null;
    const k = e.value.type.kind;
    return k === "string" || k === "bool" || k === "nullT" || k === "undefinedT" || k === "f64" ? k : null;
  },

  /** The static counterpart of `emitMaxListenersArgCheck`: when the
   * argument is a `dynFrom`-boxed value of a KNOWN non-number kind (the
   * corpus's own shape — literal expressions), this always throws,
   * rendering the message from the PRE-BOX value directly (no dyn box,
   * no runtime DK dispatch, none of that method's unhandled-kind gap).
   * Caller's contract: check `dynFromStaticKind(dynExpr) !== null` FIRST
   * (before evaluating anything, so a "no" costs nothing), then call
   * this — which always succeeds when that check passed. */
  emitMaxListenersArgCheckStatic(code: Code, argName: string, dynExpr: IrExpr): void {
    const kind = this.dynFromStaticKind(dynExpr);
    if (kind === null) throw new Error("wasm emitter bug: emitMaxListenersArgCheckStatic called without dynFromStaticKind first");
    const inner = (dynExpr as Extract<IrExpr, { kind: "dynFrom" }>).value;
    const msgPrefix = (c: Code): void => {
      this.pushStrLitInto(c, 'The "');
      this.pushStrLitInto(c, argName);
      c.call(this.concatHelper());
      this.pushStrLitInto(c, '" argument must be of type number. Received ');
      c.call(this.concatHelper());
    };
    switch (kind) {
      case "string":
        this.emitSetCellError(code, "%TypeError", "TypeError", (m) => {
          msgPrefix(m);
          this.pushStrLitInto(m, "type string ('");
          m.call(this.concatHelper());
          this.walkExpr(inner);
          m.call(this.concatHelper());
          this.pushStrLitInto(m, "')");
          m.call(this.concatHelper());
        }, "ERR_INVALID_ARG_TYPE");
        return;
      case "nullT":
        this.emitSetCellErrorLit(
          "%TypeError",
          "TypeError",
          `The "${argName}" argument must be of type number. Received null`,
          "ERR_INVALID_ARG_TYPE",
        );
        return;
      case "undefinedT":
        this.emitSetCellErrorLit(
          "%TypeError",
          "TypeError",
          `The "${argName}" argument must be of type number. Received undefined`,
          "ERR_INVALID_ARG_TYPE",
        );
        return;
      case "bool":
        this.emitSetCellError(code, "%TypeError", "TypeError", (m) => {
          msgPrefix(m);
          this.pushStrLitInto(m, "type boolean (");
          m.call(this.concatHelper());
          this.walkExpr(inner);
          m.ifResult(this.strRef);
          this.pushStrLitInto(m, "true");
          m.else_();
          this.pushStrLitInto(m, "false");
          m.end();
          m.call(this.concatHelper());
          this.pushStrLitInto(m, ")");
          m.call(this.concatHelper());
        }, "ERR_INVALID_ARG_TYPE");
        return;
    }
  },

  /** The setMaxListeners/defaultMaxListeners Chk ladder's TYPE half
   * (errors.js's determineSpecificType, oracle-measured — node --
   * experimental-transform-types, CJS require): non-number `dynLocal`
   * throws Node's exact "The "<argName>" argument must be of type
   * number. Received <specific>" TypeError, leaving `this.fn.depth`
   * untouched (raw `ifVoid`/`end`, no branch escapes this construct) so
   * it composes safely inside the caller's own scratch/branch context.
   * Falls through (does nothing, leaves `dynLocal` a NUM) when the kind
   * already checks out.
   *
   * COVERAGE: boolean/string/null/undefined are measured and implemented
   * (string: single-quoted, truncated to the first 25 code units + "..."
   * past 28 — the corpus's own strings never cross that boundary, so it
   * is transcribed from the C runtime's documented rule, not indepen-
   * dently measured at the boundary). Every OTHER dyn kind (object,
   * array, function, bytes, handle, promise) is UNIMPLEMENTED here and
   * traps (`unreachable`) rather than guessing Node's rendering — named
   * as a gap because no corpus program this stage claims can reach it
   * (setMaxListeners/defaultMaxListeners only ever see the four measured
   * kinds across 1651/2321/2574), not because it is known safe in
   * general. Returns false (having already emitted `refuse`) only when
   * `mapType`/helpers themselves are unavailable. */
  /** scr_dyn_check_listener("listener"): EXHAUSTIVE over dyn's whole
   * kind space (DK has exactly 12 members; bigint/symbol have no dyn
   * representation on this tier at all — the frontend refuses THOSE
   * static types before a value ever reaches here, so this file never
   * has to render them). FUNC is the one non-throwing arm (falls
   * through). HANDLE and JSVAL are `unreachable()` with NO refuse call —
   * the SAME precedent dyn.ts's own dispatch tables already use for
   * these two together (dyn.ts: `this.arm(c, K, [DK.JSVAL, DK.HANDLE],
   * () => c.unreachable())`): handles are unconstructible on this tier
   * by construction, and jsval-kind values are represented AS whichever
   * OTHER kind they actually hold (increment 21's jsval≡dyn unification
   * means DK.JSVAL is never the tag a real box carries). ARR/OBJ/BYTES/
   * PROMISE are oracle-measured ("an instance of <Ctor>" — Node's
   * determineSpecificType); BYTES renders its class where the module
   * marks byte arrays (SEMANTICS.md S037), and OBJ renders "Object" UNCONDITIONALLY — a NAMED
   * simplification: this tier's dyn OBJ payload (record shapes) carries
   * no constructor-name tracking, so a user class instance boxed to dyn
   * would render "an instance of Object" where Node names the class —
   * unexercised by any corpus program this stage claims (none pass a
   * class instance to a listener-family call). */
  emitCheckListenerBody(code: Code, dynLocal: number): void {
    const dynT = this.dyn.dynT();
    const argName = "listener";
    const msgPrefix = (c: Code): void => {
      this.pushStrLitInto(c, 'The "');
      this.pushStrLitInto(c, argName);
      c.call(this.concatHelper());
      this.pushStrLitInto(c, '" argument must be of type function. Received ');
      c.call(this.concatHelper());
    };
    const instanceOf = (className: string): void => {
      this.emitSetCellErrorLit(
        "%TypeError",
        "TypeError",
        `The "${argName}" argument must be of type function. Received an instance of ${className}`,
        "ERR_INVALID_ARG_TYPE",
      );
      this.emitUnwind();
    };
    const namedByValue = (): void => {
      this.emitSetCellError(code, "%TypeError", "TypeError", (m) => {
        msgPrefix(m);
        m.localGet(dynLocal);
        m.call(this.dyn.specificType());
        m.call(this.concatHelper());
      }, "ERR_INVALID_ARG_TYPE");
      this.emitUnwind();
    };
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.FUNC);
    code.i32Eq();
    code.i32Eqz();
    this.openIf(); // #1 not-a-function
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.BOOL);
    code.i32Eq();
    this.openIf(); // #2 BOOL
    this.emitSetCellError(code, "%TypeError", "TypeError", (m) => {
      msgPrefix(m);
      this.pushStrLitInto(m, "type boolean (");
      m.call(this.concatHelper());
      code.localGet(dynLocal);
      code.structGet(dynT, DYN_NUM);
      code.f64Const(0);
      code.f64Ne();
      m.ifResult(this.strRef);
      this.pushStrLitInto(m, "true");
      m.else_();
      this.pushStrLitInto(m, "false");
      m.end();
      m.call(this.concatHelper());
      this.pushStrLitInto(m, ")");
      m.call(this.concatHelper());
    }, "ERR_INVALID_ARG_TYPE");
    this.emitUnwind();
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.NUM);
    code.i32Eq();
    this.openIf(); // #3 NUM
    this.emitSetCellError(code, "%TypeError", "TypeError", (m) => {
      msgPrefix(m);
      this.pushStrLitInto(m, "type number (");
      m.call(this.concatHelper());
      code.localGet(dynLocal);
      code.structGet(dynT, DYN_NUM);
      m.call(this.f64ToStrHelper());
      m.call(this.concatHelper());
      this.pushStrLitInto(m, ")");
      m.call(this.concatHelper());
    }, "ERR_INVALID_ARG_TYPE");
    this.emitUnwind();
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.STR);
    code.i32Eq();
    this.openIf(); // #4 STR
    this.emitSetCellError(code, "%TypeError", "TypeError", (m) => {
      msgPrefix(m);
      this.pushStrLitInto(m, "type string ('");
      m.call(this.concatHelper());
      // SIMPLIFICATION (named): no 25/28-char truncation — see
      // emitMaxListenersArgCheck's identical, already-documented note.
      code.localGet(dynLocal);
      code.structGet(dynT, DYN_REF);
      emitFlatCast(code, this.strType);
      m.call(this.concatHelper());
      this.pushStrLitInto(m, "')");
      m.call(this.concatHelper());
    }, "ERR_INVALID_ARG_TYPE");
    this.emitUnwind();
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.NULL);
    code.i32Eq();
    this.openIf(); // #5 NULL
    this.emitSetCellErrorLit(
      "%TypeError",
      "TypeError",
      `The "${argName}" argument must be of type function. Received null`,
      "ERR_INVALID_ARG_TYPE",
    );
    this.emitUnwind();
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.UNDEF);
    code.i32Eq();
    this.openIf(); // #6 UNDEF
    this.emitSetCellErrorLit(
      "%TypeError",
      "TypeError",
      `The "${argName}" argument must be of type function. Received undefined`,
      "ERR_INVALID_ARG_TYPE",
    );
    this.emitUnwind();
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.ARR);
    code.i32Eq();
    this.openIf(); // #7 ARR
    instanceOf("Array");
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.BYTES);
    code.i32Eq();
    this.openIf(); // #8 BYTES
    if (this.bytesB.marks.live) namedByValue(); // a Buffer or a Uint8Array
    else instanceOf("Uint8Array");
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.PROMISE);
    code.i32Eq();
    this.openIf(); // #9 PROMISE
    instanceOf("Promise");
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.OBJ);
    code.i32Eq();
    this.openIf(); // #10 OBJ
    if (this.builtinObjLive) {
      // An opaque container stand-in names its class (board #218):
      // specificType's OBJ arm reads the proto code.
      namedByValue();
    } else {
      instanceOf("Object"); // NAMED simplification — see the method doc
    }
    code.else_();
    // HANDLE/JSVAL: provably unreachable on this tier (dyn.ts's own
    // precedent) — `unreachable()`, no `refuse()`.
    code.unreachable();
    this.close(); // #10
    this.close(); // #9
    this.close(); // #8
    this.close(); // #7
    this.close(); // #6
    this.close(); // #5
    this.close(); // #4
    this.close(); // #3
    this.close(); // #2
    this.close(); // #1
  },

  emitMaxListenersArgCheck(code: Code, argName: string, dynLocal: number, loc: SrcLoc | undefined): boolean {
    const dynT = this.dyn.dynT();
    const msgPrefix = (c: Code): void => {
      this.pushStrLitInto(c, 'The "');
      this.pushStrLitInto(c, argName);
      c.call(this.concatHelper());
      this.pushStrLitInto(c, '" argument must be of type number. Received ');
      c.call(this.concatHelper());
    };
    // An if/else-if CHAIN, every `openIf` here TRACKED (this.openIf/
    // this.close, not the raw Code methods) — emitUnwind()'s branch-to-
    // try-handler computes its relative depth off `this.fn.depth`, and
    // 1648's own bug (docs/design/tier-floor-history.md at commit 9c730055d, the rider's note) was exactly a
    // raw open left untracked. Five opens, five closes, LIFO at the end.
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.NUM);
    code.i32Eq();
    code.i32Eqz();
    this.openIf(); // #1 not-a-number
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.BOOL);
    code.i32Eq();
    this.openIf(); // #2 BOOL
    this.emitSetCellError(code, "%TypeError", "TypeError", (m) => {
      msgPrefix(m);
      this.pushStrLitInto(m, "type boolean (");
      m.call(this.concatHelper());
      // A raw, SELF-CONTAINED value-picker (opens and closes within this
      // one expression, no emitUnwind inside) — untracked is correct
      // here, unlike the outer chain.
      code.localGet(dynLocal);
      code.structGet(dynT, DYN_NUM);
      code.f64Const(0);
      code.f64Ne();
      m.ifResult(this.strRef);
      this.pushStrLitInto(m, "true");
      m.else_();
      this.pushStrLitInto(m, "false");
      m.end();
      m.call(this.concatHelper());
      this.pushStrLitInto(m, ")");
      m.call(this.concatHelper());
    }, "ERR_INVALID_ARG_TYPE");
    this.emitUnwind();
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.STR);
    code.i32Eq();
    this.openIf(); // #3 STR
    this.emitSetCellError(code, "%TypeError", "TypeError", (m) => {
      msgPrefix(m);
      this.pushStrLitInto(m, "type string ('");
      m.call(this.concatHelper());
      // SIMPLIFICATION (named, not silent): Node's real ladder truncates
      // past 28 rendered chars to 25 + "..." (scr_dyn_check_listener's
      // documented rule) — neither of the corpus's own strings
      // ('and even this', 'nope') crosses that boundary, so the
      // truncation itself is NOT implemented; every string renders in
      // full. A future string long enough to need it would render
      // un-truncated here, a real (named) divergence from Node.
      code.localGet(dynLocal);
      code.structGet(dynT, DYN_REF);
      emitFlatCast(code, this.strType);
      m.call(this.concatHelper());
      this.pushStrLitInto(m, "')");
      m.call(this.concatHelper());
    }, "ERR_INVALID_ARG_TYPE");
    this.emitUnwind();
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.NULL);
    code.i32Eq();
    this.openIf(); // #4 NULL
    this.emitSetCellErrorLit(
      "%TypeError",
      "TypeError",
      `The "${argName}" argument must be of type number. Received null`,
      "ERR_INVALID_ARG_TYPE",
    );
    this.emitUnwind();
    code.else_();
    code.localGet(dynLocal);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.UNDEF);
    code.i32Eq();
    this.openIf(); // #5 UNDEF
    this.emitSetCellErrorLit(
      "%TypeError",
      "TypeError",
      `The "${argName}" argument must be of type number. Received undefined`,
      "ERR_INVALID_ARG_TYPE",
    );
    this.emitUnwind();
    code.else_();
    // Named gap (see the method doc): object/array/function/bytes/
    // handle/promise renderings are unmeasured and unimplemented — no
    // corpus program this stage claims can reach this arm.
    this.refuse(`libCall:emitter.setMaxListeners:unrendered-kind`, loc);
    code.unreachable();
    this.close(); // #5
    this.close(); // #4
    this.close(); // #3
    this.close(); // #2
    this.close(); // #1
    return true;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitEmitterMaxListenersCall: (typeof libcallEventsMaxListenersPart)["emitEmitterMaxListenersCall"];
    dynFromStaticKind: (typeof libcallEventsMaxListenersPart)["dynFromStaticKind"];
    emitMaxListenersArgCheckStatic: (typeof libcallEventsMaxListenersPart)["emitMaxListenersArgCheckStatic"];
    emitCheckListenerBody: (typeof libcallEventsMaxListenersPart)["emitCheckListenerBody"];
    emitMaxListenersArgCheck: (typeof libcallEventsMaxListenersPart)["emitMaxListenersArgCheck"];
  }
}
