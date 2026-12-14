/* Assembler part: assert.throws / rejects. Their libCall segment and
 * the globals of the 3-slot expected-error shape it fills.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { RE_HEADER_FLAGS, LRE_FLAG_GLOBAL, LRE_FLAG_STICKY } from "../../regex-opcodes.js";
import { I32, type ValType } from "../../module.js";
import { ERR_NAME, ERR_MESSAGE } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** The run-time fence text of a value-path global/sticky regex in an
 * assert.throws / rejects shape key (SEMANTICS.md S003's regex
 * amendment); emitFenceFatal appends ` [SC1090]`. */
const SHAPE_RE_STATEFUL_FENCE =
  "assert.throws/rejects with a shape key holding a global or sticky regex value is not supported yet (SEMANTICS.md S003)";

export const assertThrowsPart = {
  /** assert.throws / rejects and their expected-error shape, a segment of
   * emitAssertLibCall: the missing and mismatched throw, the unwanted
   * rejection, and the 3-slot shape's begin, string and regex slots and
   * end. Returns false, emitting nothing, for any other libCall. */
  emitAssertThrowsCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      // (rejection, ename, hasEname, msg, hasMsg) -> void. The "Missing
      // expected exception|rejection" throw of assert.throws/rejects
      // whose callback returned/fulfilled normally (scr_assert_
      // throws_none ported verbatim). Inlined (single call-site pattern,
      // matches refEqBytes's own style) rather than a standalone
      // function — used at most once per synthesized %assert.throws.N
      // helper.
      case "assert.throwsNone": {
        const rejectionLocal = this.acquireScratch(I32);
        const enameLocal = this.acquireScratch(this.strRef);
        const hasEnameLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(rejectionLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(enameLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(hasEnameLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[4]!);
        code.localSet(hasMsgLocal);
        const markLocal = this.acquireScratch(I32);
        this.insp.pushMark(code);
        code.localSet(markLocal);
        code.localGet(rejectionLocal);
        this.openIfResult(this.strRef);
        this.pushStrLitInto(code, "Missing expected rejection");
        code.else_();
        this.pushStrLitInto(code, "Missing expected exception");
        this.close();
        code.call(this.insp.ibPuts());
        code.localGet(hasEnameLocal);
        this.openIf();
        this.pushStrLitInto(code, " (");
        code.call(this.insp.ibPuts());
        code.localGet(enameLocal);
        code.call(this.insp.ibPuts());
        code.i32Const(0x29); // ')'
        code.call(this.insp.ibPutc());
        this.close();
        code.localGet(hasMsgLocal);
        this.openIf();
        this.pushStrLitInto(code, ": ");
        code.call(this.insp.ibPuts());
        code.localGet(msgLocal);
        code.call(this.insp.ibPuts());
        code.else_();
        code.i32Const(0x2e); // '.'
        code.call(this.insp.ibPutc());
        this.close();
        const resultLocal = this.acquireScratch(this.strRef);
        code.localGet(markLocal);
        code.call(this.insp.ibTake());
        code.localSet(resultLocal);
        this.releaseScratch(I32, markLocal);
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(resultLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(this.strRef, resultLocal);
        this.releaseScratch(I32, rejectionLocal);
        this.releaseScratch(this.strRef, enameLocal);
        this.releaseScratch(I32, hasEnameLocal);
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      // (expectedName, err, msg, hasMsg) -> void. assert.throws(fn,
      // ErrorClass) where the thrown Error mismatches (scr_assert_
      // throws_mismatch ported verbatim). `err` is a caughtNarrow'd
      // %Error value, backed by exc().errT exactly like insp.error()/
      // errToStrHelper read it (structGet ERR_NAME/ERR_MESSAGE directly
      // — no cast needed). C reads the `name` SLOT where Node reads
      // `constructor.name` — board #66 close-out item (measured,
      // FINDINGS; P1 inherits this, does not introduce it; F-5 widened
      // its reach — an ordinary Error subclass with an empty message
      // and no `.name` override is enough, no adversarial shape
      // needed — recorded in FINDINGS' #66 section per the brief).
      case "assert.throwsMismatch": {
        const errT = this.exc().errT;
        const errRefT: ValType = { kind: "ref", nullable: true, typeIndex: errT };
        const expectedNameLocal = this.acquireScratch(this.strRef);
        const errLocal = this.acquireScratch(errRefT);
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(expectedNameLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(errLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(hasMsgLocal);
        const resultLocal = this.acquireScratch(this.strRef);
        code.localGet(hasMsgLocal);
        this.openIf();
        code.localGet(msgLocal);
        code.localSet(resultLocal);
        code.else_();
        const markLocal = this.acquireScratch(I32);
        this.insp.pushMark(code);
        code.localSet(markLocal);
        this.pushStrLitInto(code, 'The error is expected to be an instance of "');
        code.call(this.insp.ibPuts());
        code.localGet(expectedNameLocal);
        code.call(this.insp.ibPuts());
        this.pushStrLitInto(code, '". Received "');
        code.call(this.insp.ibPuts());
        code.localGet(errLocal);
        code.structGet(errT, ERR_NAME);
        code.call(this.insp.ibPuts());
        code.i32Const(0x22); // '"'
        code.call(this.insp.ibPutc());
        code.localGet(errLocal);
        code.structGet(errT, ERR_MESSAGE);
        code.arrayLen();
        this.openIf();
        this.pushStrLitInto(code, "\n\nError message:\n\n");
        code.call(this.insp.ibPuts());
        code.localGet(errLocal);
        code.structGet(errT, ERR_MESSAGE);
        code.call(this.insp.ibPuts());
        this.close();
        code.localGet(markLocal);
        code.call(this.insp.ibTake());
        code.localSet(resultLocal);
        this.releaseScratch(I32, markLocal);
        this.close();
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(resultLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(this.strRef, resultLocal);
        this.releaseScratch(this.strRef, expectedNameLocal);
        this.releaseScratch(errRefT, errLocal);
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      // (err, msg, hasMsg) -> void. doesNotReject's "Got unwanted
      // rejection" throw (scr_assert_unwanted_rejection ported
      // verbatim). No P1 corpus program reaches it (brief: build if
      // cheap) — cheap given the ib-buffer machinery above; force-pinned.
      case "assert.unwantedRejection": {
        const errT = this.exc().errT;
        const errRefT: ValType = { kind: "ref", nullable: true, typeIndex: errT };
        const errLocal = this.acquireScratch(errRefT);
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(errLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(hasMsgLocal);
        const markLocal = this.acquireScratch(I32);
        this.insp.pushMark(code);
        code.localSet(markLocal);
        this.pushStrLitInto(code, "Got unwanted rejection");
        code.call(this.insp.ibPuts());
        code.localGet(hasMsgLocal);
        this.openIf();
        this.pushStrLitInto(code, ": ");
        code.call(this.insp.ibPuts());
        code.localGet(msgLocal);
        code.call(this.insp.ibPuts());
        code.else_();
        code.i32Const(0x2e); // '.'
        code.call(this.insp.ibPutc());
        this.close();
        this.pushStrLitInto(code, '\nActual message: "');
        code.call(this.insp.ibPuts());
        code.localGet(errLocal);
        code.structGet(errT, ERR_MESSAGE);
        code.call(this.insp.ibPuts());
        code.i32Const(0x22); // '"'
        code.call(this.insp.ibPutc());
        const resultLocal = this.acquireScratch(this.strRef);
        code.localGet(markLocal);
        code.call(this.insp.ibTake());
        code.localSet(resultLocal);
        this.releaseScratch(I32, markLocal);
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(resultLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(this.strRef, resultLocal);
        this.releaseScratch(errRefT, errLocal);
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      // (err) -> void. The static shape accumulator's reset — 7 module
      // globals (an err ref + 3 present/val slot pairs), the direct
      // analogue of C's static `scr_shape` (scr_assert_shape_begin).
      case "assert.shapeBegin": {
        const errT = this.exc().errT;
        this.walkExpr(e.args[0]!);
        code.globalSet(this.shapeErrGlobal(errT));
        for (let slot = 0; slot < 3; slot++) {
          code.i32Const(0);
          code.globalSet(this.shapePresentGlobal(slot));
          code.refNull(this.strType);
          code.globalSet(this.shapeValGlobal(slot));
          code.i32Const(0);
          code.globalSet(this.shapeIsRegexGlobal(slot));
          code.refNull(this.regex.regexType);
          code.globalSet(this.shapeRegexValGlobal(slot));
        }
        return true;
      }
      // (keyId, value) -> void. One string-valued expected key
      // (scr_assert_shape_str). keyId is ALWAYS a compile-time literal
      // (assert/throws.ts's shapeSlotStmts constructs it as `num(k.id)`)
      // — the same "compile-time literal argument" contract
      // error.argTypeThrow's name/expected already require, so the
      // specific global is picked directly with NO runtime dispatch.
      case "assert.shapeStr": {
        const keyArg = e.args[0]!;
        if (keyArg.kind !== "numLit") {
          throw new Error(
            "wasm emitter bug: assert.shapeStr's keyId must be a compile-time literal (lowering/assert/throws.ts's own construction)",
          );
        }
        const slot = keyArg.value;
        this.walkExpr(e.args[1]!);
        code.globalSet(this.shapeValGlobal(slot));
        code.i32Const(1);
        code.globalSet(this.shapePresentGlobal(slot));
        return true;
      }
      // (keyId, regex) -> void. One regex-valued expected key
      // (`{ code/message/name: /pattern/ }` — MEASURED directly: Node
      // accepts a regex on ANY of the 3 keys, not just message; the
      // ACTUAL side always renders as a plain quoted string regardless
      // — only the EXPECTED side's rendering and comparator branch on
      // this). keyId is compile-time-literal exactly as shapeStr's own.
      //
      // F5-CONSISTENT VALUE-PATH TRAP: MEASURED directly — a value-bound
      // GLOBAL/STICKY regex reused across repeated assert.throws calls
      // in a shape key is stateful on the Node side too (2nd/3rd calls
      // diverge from the 1st), same S003-amendment class as assert.
      // match/throwsRegex above; literal-spelled regexes are excluded
      // exactly the same way (fresh RegExp per literal evaluation, no
      // lastIndex to carry).
      case "assert.shapeRe": {
        const keyArg = e.args[0]!;
        if (keyArg.kind !== "numLit") {
          throw new Error(
            "wasm emitter bug: assert.shapeRe's keyId must be a compile-time literal (lowering/assert/throws.ts's own construction)",
          );
        }
        const slot = keyArg.value;
        const regexRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
        const reLocal = this.acquireScratch(regexRefT);
        this.walkExpr(e.args[1]!);
        code.localSet(reLocal);
        // isLiteral (arg 2) is a RUNTIME i32 here, not a compile-time
        // regexLit check — this call sits inside a %assert.throws.N
        // helper the frontend DEDUPES/SHARES across every call site with
        // the same (mode, recvType, sig) key, so the wasm case can never
        // see the original call site's own expression kind (lower-
        // assert.ts's own ThrowsShapeKey/expectedArgs comments). A REAL
        // bug this pass's own F5 safe-controls unit pin caught directly
        // (a literal /boom/y traps regardless of the dead compile-time
        // check) before this fix.
        const isLiteralLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[2]!);
        code.localSet(isLiteralLocal);
        const bcRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.bcType };
        const bcLocal = this.acquireScratch(bcRefT);
        code.localGet(reLocal);
        code.structGet(this.regex.regexType, 2); // bytecode
        code.localSet(bcLocal);
        code.localGet(isLiteralLocal);
        this.releaseScratch(I32, isLiteralLocal);
        code.i32Eqz();
        this.openIf(); // !isLiteral -> value path, guard needed
        // Board #301 left THIS site's refusal in place (SEMANTICS.md
        // S003's regex amendment): on a failed comparison Node's
        // Comparison constructor runs every regex key a SECOND time, in
        // the expected object's key order, moving a global/sticky regex's
        // lastIndex again and changing the rendering — a value-path g/y
        // regex here ends the program at a named run-time fence (S122)
        // rather than answer one run's verdict. A value the frontend can
        // see is g/y (a const bound to such a literal) refuses the build
        // instead (lowering/assert/throws-expected.ts); this fence is for
        // the rest (a parameter, a property, a computed value). The
        // helper is shared across call sites, so the text names the
        // construct but no single place.
        code.localGet(bcLocal);
        code.i32Const(RE_HEADER_FLAGS);
        code.call(this.regexInterp.readU16());
        code.i32Const(LRE_FLAG_GLOBAL | LRE_FLAG_STICKY);
        code.i32And();
        code.ifVoid();
        this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, SHAPE_RE_STATEFUL_FENCE));
        code.end();
        this.close();
        this.releaseScratch(bcRefT, bcLocal);
        code.localGet(reLocal);
        code.globalSet(this.shapeRegexValGlobal(slot));
        this.releaseScratch(regexRefT, reLocal);
        code.i32Const(1);
        code.globalSet(this.shapeIsRegexGlobal(slot));
        code.i32Const(1);
        code.globalSet(this.shapePresentGlobal(slot));
        return true;
      }
      // (msg, hasMsg) -> void. Node's expectedException Comparison diff
      // over the 3-slot accumulator (scr_assert_shape_end/scr_shape_
      // matches/scr_shape_diff_fail, 1216-1394, ported as ONE standalone
      // function — genuinely generic over however many of the 3 slots
      // got a shapeStr call, which THIS call site cannot know at codegen
      // time: that information lives one level up, in whichever
      // %assert.throws.N helper happens to be calling it).
      case "assert.shapeEnd": {
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(hasMsgLocal);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.shapeEndHelper());
        this.emitPendingCheck();
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      default:
        return false;
    }
  },

  shapeErrGlobal(errT: number): number {
    if (this.shapeErrG === null) {
      this.shapeErrG = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: errT }, true, (w) => {
        w.u8(0xd0);
        w.sleb(errT);
      });
    }
    return this.shapeErrG;
  },

  shapeValGlobal(slot: number): number {
    const field = (["shapeVal0G", "shapeVal1G", "shapeVal2G"] as const)[slot]!;
    if (this[field] === null) {
      this[field] = this.mb.addGlobal(this.strRef, true, (w) => {
        w.u8(0xd0);
        w.sleb(this.strType);
      });
    }
    return this[field]!;
  },

  shapePresentGlobal(slot: number): number {
    const field = (["shapePresent0G", "shapePresent1G", "shapePresent2G"] as const)[slot]!;
    if (this[field] === null) {
      this[field] = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(0);
      });
    }
    return this[field]!;
  },

  shapeIsRegexGlobal(slot: number): number {
    const field = (["shapeIsRegex0G", "shapeIsRegex1G", "shapeIsRegex2G"] as const)[slot]!;
    if (this[field] === null) {
      this[field] = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(0);
      });
    }
    return this[field]!;
  },

  shapeRegexValGlobal(slot: number): number {
    const field = (["shapeRegexVal0G", "shapeRegexVal1G", "shapeRegexVal2G"] as const)[slot]!;
    if (this[field] === null) {
      this[field] = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: this.regex.regexType }, true, (w) => {
        w.u8(0xd0);
        w.sleb(this.regex.regexType);
      });
    }
    return this[field]!;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitAssertThrowsCall: (typeof assertThrowsPart)["emitAssertThrowsCall"];
    shapeErrGlobal: (typeof assertThrowsPart)["shapeErrGlobal"];
    shapeValGlobal: (typeof assertThrowsPart)["shapeValGlobal"];
    shapePresentGlobal: (typeof assertThrowsPart)["shapePresentGlobal"];
    shapeIsRegexGlobal: (typeof assertThrowsPart)["shapeIsRegexGlobal"];
    shapeRegexValGlobal: (typeof assertThrowsPart)["shapeRegexValGlobal"];
  }
}
