/* Assembler part: node:assert's scalar equality family (increment 23
 * P1). Its libCall segment, the eq/deep header choice, and
 * %w.assert's Object.is (sameValueF64).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const assertScalarEqPart = {
  /** node:assert's scalar equality family (number, string, boolean,
   * symbol), a segment of emitAssertLibCall. Returns false, emitting
   * nothing, for any other libCall. */
  emitAssertScalarEqCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    const DEEP_EQUAL_HEADER = "Expected values to be strictly deep-equal:";
    const NOT_DEEP_EQUAL_HEADER = 'Expected "actual" not to be strictly deep-equal to:';
    // Increment 23 P1 (node:assert static core, board #37's continuation):
    // the scalar equality family's own headers — Node's
    // assertion_error.js createErrDiff/notDeepEqual wording, distinct
    // from the object-reference family's four headers above (measured,
    // own probe; scr_assert_eq_header(false)/scr_assert_neq_header(false)
    // port verbatim). The deep=true headers reuse DEEP_EQUAL_HEADER/
    // NOT_DEEP_EQUAL_HEADER already declared above — byte-identical to
    // scr_assert_eq_header(true)/scr_assert_neq_header(true).
    const EQ_HEADER_STRICT = "Expected values to be strictly equal:";
    const NEQ_HEADER_STRICT = 'Expected "actual" to be strictly unequal to:';
    switch (e.fn) {
      // (a, b, negated, deep, msg, hasMsg) -> void. strictEqual/
      // notStrictEqual/deepStrictEqual/notDeepStrictEqual over numbers —
      // Object.is (sameValueF64Helper, shared with assert.sameValue
      // above), Node's exact scalar message forms (eqFailHelper/
      // neqFailHelper below, porting scr_assert_eq_fail/neq_fail; own
      // Node measurements, plan.txt §1a, confirm numbers take the SAME
      // caret/stacked machinery strings do — every scalar caller passes
      // what C calls `strings` as true, so the ported helpers below have
      // no such parameter). Same eager-argument-evaluation discipline as
      // refEqBytes/deepResult above.
      case "assert.eqF64": {
        const aLocal = this.acquireScratch(F64);
        const bLocal = this.acquireScratch(F64);
        const negatedLocal = this.acquireScratch(I32);
        const deepLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(aLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(bLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(negatedLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(deepLocal);
        this.walkExpr(e.args[4]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[5]!);
        code.localSet(hasMsgLocal);
        code.localGet(aLocal);
        code.localGet(bLocal);
        code.call(this.sameValueF64Helper());
        code.localGet(negatedLocal);
        code.i32Xor(); // holds
        code.i32Eqz(); // !holds
        this.openIf();
        const iaLocal = this.acquireScratch(this.strRef);
        code.localGet(aLocal);
        code.call(this.inspF64Helper());
        code.localSet(iaLocal);
        const msgResultLocal = this.acquireScratch(this.strRef);
        code.localGet(negatedLocal);
        this.openIf();
        this.pushHeaderFor(code, deepLocal, NEQ_HEADER_STRICT, NOT_DEEP_EQUAL_HEADER);
        code.localGet(iaLocal);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.neqFailHelper());
        code.localSet(msgResultLocal);
        code.else_();
        const ibLocal = this.acquireScratch(this.strRef);
        code.localGet(bLocal);
        code.call(this.inspF64Helper());
        code.localSet(ibLocal);
        code.localGet(iaLocal);
        code.localGet(ibLocal);
        code.i32Const(0); // quotes
        code.localGet(aLocal);
        code.f64Const(0);
        code.f64Eq();
        code.localGet(bLocal);
        code.f64Const(0);
        code.f64Eq();
        code.i32And(); // bothZero — safe: both sides are cheap pure f64Eq compares
        this.pushHeaderFor(code, deepLocal, EQ_HEADER_STRICT, DEEP_EQUAL_HEADER);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.eqFailHelper());
        code.localSet(msgResultLocal);
        this.releaseScratch(this.strRef, ibLocal);
        this.close();
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(msgResultLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(this.strRef, msgResultLocal);
        this.releaseScratch(this.strRef, iaLocal);
        this.close();
        this.releaseScratch(F64, aLocal);
        this.releaseScratch(F64, bLocal);
        this.releaseScratch(I32, negatedLocal);
        this.releaseScratch(I32, deepLocal);
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      // Same shape as eqF64 above; `same` is byte equality (strEqHelper
      // — the SAME helper the IR's `strEq` node compiles through),
      // inspection is Node's real strEscape ladder via %w.insp.str (NOT
      // scr_assert_inspect_str's ASCII-only escaper — measured, plan.txt
      // §1a's backtick-quoting case). UNIQUE to eqStr among the scalar
      // family: a string's inspection can SPAN LINES (des-23 D.9 / the
      // lead's own measurement — eqF64/eqBool cannot: inspF64's output
      // alphabet has no newline, neither does "true"/"false", pinned
      // explicitly below), which moves createErrDiff onto Node's real
      // myers-diff assembler entirely for that case — NOT the
      // simple/stacked machinery eqFail ports alone.
      //
      // Increment 23 P2b (D.9's own "boxing shim" recommendation,
      // adopted UNCONDITIONALLY rather than gated on a multi-line
      // check): box `a` into dyn and call `dynNeqFail`/`dynEqFail`
      // directly for BOTH the single-line and multi-line case — never
      // re-enter `eqDyn`, since the byte compare above has ALREADY
      // decided the result. This is behavior-preserving even in the
      // single-line case (D.9's own "WHY IT IS BEHAVIOUR-PRESERVING,
      // arm by arm" proof): `dynNeqFail`'s own `res.n===1` branch calls
      // `neqFailHelper(base, ia, msg, hasMsg)` — the EXACT call the old
      // direct path made; `dynEqFail`'s own `showSimpleDiff` branch
      // calls `eqFailHelper(ia, ib, quotes, bothZero, header, msg,
      // hasMsg)` with `quotes` = isStrA+isStrB (=2 for two STR sides,
      // matching the old hard-coded `2`), `bothZero` always false for
      // STR (matching the old hard-coded `0`), and the plain STRICT/
      // DEEP header (STR is never `isDynObject`, so `checkOperatorMorph`
      // never fires) — the SAME three arguments the old direct call
      // passed. `ia`/`ib` are computed ONCE via `%w.insp.str` (the
      // scalar path's own inspector, BYTE-IDENTICAL to `cfInspect` on a
      // boxed STR per D.9's own "rendering" arm) and passed straight
      // into the dyn assemblers rather than recomputed — no double
      // inspection. This DELETES both multi-line sentinel traps AND
      // their trap-predicate helper, `emitStrHasNewline` (no P1 corpus
      // program ever reached either trap; the increment-23-P1 comment
      // that used to sit above this case describes history now, not
      // live code).
      case "assert.eqStr": {
        const strRefT = this.strRef;
        const aLocal = this.acquireScratch(strRefT);
        const bLocal = this.acquireScratch(strRefT);
        const negatedLocal = this.acquireScratch(I32);
        const deepLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(strRefT);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(aLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(bLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(negatedLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(deepLocal);
        this.walkExpr(e.args[4]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[5]!);
        code.localSet(hasMsgLocal);
        code.localGet(aLocal);
        code.localGet(bLocal);
        code.call(this.strEqHelper());
        code.localGet(negatedLocal);
        code.i32Xor();
        code.i32Eqz();
        this.openIf();
        // ia via %w.insp.str (Node's REAL string formatPrimitive: the
        // quote ladder AND the 10000-unit cap AND the multi-line split —
        // superset of the old hand-rolled quoteInto mark/take, byte-
        // identical to it in the single-line case since str() calls
        // quoteInto internally for an unsplit chunk).
        const iaLocal = this.acquireScratch(strRefT);
        code.localGet(aLocal);
        code.call(this.insp.str());
        code.localSet(iaLocal);
        const daLocal = this.acquireScratch(this.dyn.dynRef());
        this.dyn.boxStr(code, () => code.localGet(aLocal));
        code.localSet(daLocal);
        const msgResultLocal = this.acquireScratch(strRefT);
        code.localGet(negatedLocal);
        this.openIf();
        code.localGet(daLocal);
        code.localGet(iaLocal);
        code.localGet(deepLocal);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.dynNeqFailHelper());
        code.localSet(msgResultLocal);
        code.else_();
        const ibLocal = this.acquireScratch(strRefT);
        code.localGet(bLocal);
        code.call(this.insp.str());
        code.localSet(ibLocal);
        const dbLocal = this.acquireScratch(this.dyn.dynRef());
        this.dyn.boxStr(code, () => code.localGet(bLocal));
        code.localSet(dbLocal);
        code.localGet(daLocal);
        code.localGet(dbLocal);
        code.localGet(iaLocal);
        code.localGet(ibLocal);
        code.localGet(deepLocal);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.dynEqFailHelper());
        code.localSet(msgResultLocal);
        this.releaseScratch(this.dyn.dynRef(), dbLocal);
        this.releaseScratch(strRefT, ibLocal);
        this.close();
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(msgResultLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(strRefT, msgResultLocal);
        this.releaseScratch(this.dyn.dynRef(), daLocal);
        this.releaseScratch(strRefT, iaLocal);
        this.close();
        this.releaseScratch(strRefT, aLocal);
        this.releaseScratch(strRefT, bLocal);
        this.releaseScratch(I32, negatedLocal);
        this.releaseScratch(I32, deepLocal);
        this.releaseScratch(strRefT, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      // Same shape again; `same` is i32 ===, inspection is a STATIC
      // "true"/"false" literal (never escaped — booleans need no
      // quoting), quotes=0, bothZero=false. The short form ALWAYS
      // applies here (max combined length 4+5=10<=12 — measured, no
      // bool pair can reach eqFailHelper's stacked/caret branch); still
      // routed through the shared helper for architectural uniformity
      // with the C reference, and that unreachability is a recorded fact
      // (FINDINGS), not a special case coded around.
      case "assert.eqBool": {
        const aLocal = this.acquireScratch(I32);
        const bLocal = this.acquireScratch(I32);
        const negatedLocal = this.acquireScratch(I32);
        const deepLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(aLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(bLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(negatedLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(deepLocal);
        this.walkExpr(e.args[4]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[5]!);
        code.localSet(hasMsgLocal);
        code.localGet(aLocal);
        code.localGet(bLocal);
        code.i32Eq();
        code.localGet(negatedLocal);
        code.i32Xor();
        code.i32Eqz();
        this.openIf();
        const boolStr = (local: number): void => {
          code.localGet(local);
          this.openIfResult(this.strRef);
          this.pushStrLitInto(code, "true");
          code.else_();
          this.pushStrLitInto(code, "false");
          this.close();
        };
        const iaLocal = this.acquireScratch(this.strRef);
        boolStr(aLocal);
        code.localSet(iaLocal);
        const msgResultLocal = this.acquireScratch(this.strRef);
        code.localGet(negatedLocal);
        this.openIf();
        this.pushHeaderFor(code, deepLocal, NEQ_HEADER_STRICT, NOT_DEEP_EQUAL_HEADER);
        code.localGet(iaLocal);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.neqFailHelper());
        code.localSet(msgResultLocal);
        code.else_();
        const ibLocal = this.acquireScratch(this.strRef);
        boolStr(bLocal);
        code.localSet(ibLocal);
        code.localGet(iaLocal);
        code.localGet(ibLocal);
        code.i32Const(0);
        code.i32Const(0);
        this.pushHeaderFor(code, deepLocal, EQ_HEADER_STRICT, DEEP_EQUAL_HEADER);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.eqFailHelper());
        code.localSet(msgResultLocal);
        this.releaseScratch(this.strRef, ibLocal);
        this.close();
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(msgResultLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(this.strRef, msgResultLocal);
        this.releaseScratch(this.strRef, iaLocal);
        this.close();
        this.releaseScratch(I32, aLocal);
        this.releaseScratch(I32, bLocal);
        this.releaseScratch(I32, negatedLocal);
        this.releaseScratch(I32, deepLocal);
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      // INC-27 U1 (assert.eqSym): symbols are primitives under SameValue —
      // strictEqual IS deepStrictEqual, pointer identity either way
      // (assert/equal.ts's own comment on why this dispatches here, not
      // through assert.eqDyn) — so `deep` never changes the COMPARISON,
      // only the header wording, exactly like assert.eqBool just above,
      // whose whole shape this case mirrors: render both operands via
      // sym.toString, compare by ref.eq, and let the shared
      // eqFailHelper/neqFailHelper machinery build the message. QUOTES
      // is always 0 (a symbol's rendering is never quoted) and BOTHZERO
      // is always 0 (there is no empty-symbol-rendering degenerate
      // case). The `^` indicator therefore falls out of eqFailHelper's
      // OWN shared-prefix walk over the rendered text with no extra
      // code: two distinct symbols with IDENTICAL renderings walk to
      // i==la and suppress the caret by the SAME "i>=la" guard every
      // other scalar case already relies on (1725's row B).
      case "assert.eqSym": {
        const symRefT = this.syms.symRef();
        const aLocal = this.acquireScratch(symRefT);
        const bLocal = this.acquireScratch(symRefT);
        const negatedLocal = this.acquireScratch(I32);
        const deepLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(aLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(bLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(negatedLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(deepLocal);
        this.walkExpr(e.args[4]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[5]!);
        code.localSet(hasMsgLocal);
        code.localGet(aLocal);
        code.localGet(bLocal);
        code.refEq();
        code.localGet(negatedLocal);
        code.i32Xor();
        code.i32Eqz();
        this.openIf();
        const symStr = (local: number): void => {
          code.localGet(local);
          code.call(this.syms.toStringHelper());
        };
        const iaLocal = this.acquireScratch(this.strRef);
        symStr(aLocal);
        code.localSet(iaLocal);
        const msgResultLocal = this.acquireScratch(this.strRef);
        code.localGet(negatedLocal);
        this.openIf();
        this.pushHeaderFor(code, deepLocal, NEQ_HEADER_STRICT, NOT_DEEP_EQUAL_HEADER);
        code.localGet(iaLocal);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.neqFailHelper());
        code.localSet(msgResultLocal);
        code.else_();
        const ibLocal = this.acquireScratch(this.strRef);
        symStr(bLocal);
        code.localSet(ibLocal);
        code.localGet(iaLocal);
        code.localGet(ibLocal);
        code.i32Const(0);
        code.i32Const(0);
        this.pushHeaderFor(code, deepLocal, EQ_HEADER_STRICT, DEEP_EQUAL_HEADER);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.eqFailHelper());
        code.localSet(msgResultLocal);
        this.releaseScratch(this.strRef, ibLocal);
        this.close();
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(msgResultLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(this.strRef, msgResultLocal);
        this.releaseScratch(this.strRef, iaLocal);
        this.close();
        this.releaseScratch(symRefT, aLocal);
        this.releaseScratch(symRefT, bLocal);
        this.releaseScratch(I32, negatedLocal);
        this.releaseScratch(I32, deepLocal);
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      default:
        return false;
    }
  },

  /** %w.assert.sameValueF64(a, b) → i32 — Object.is over doubles
   * (scr_assert_same_value_f64 ported): `assert.sameValue`'s own body
   * AND eqF64's `same` computation share this. The ±0 case compares BIT
   * PATTERNS rather than extracting signbits separately — the same
   * i64ReinterpretF64 trick inspF64Helper already uses to detect -0,
   * which is equivalent (the only bit difference between two
   * EQUAL-BY-VALUE zeros is the sign bit). */
  sameValueF64Helper(): number {
    if (this.sameValueF64Func !== null) return this.sameValueF64Func;
    const idx = this.mb.declareFunc(this.mb.funcType([F64, F64], [I32]), "%w.assert.sameValueF64");
    this.sameValueF64Func = idx;
    const c = new Code();
    const A = 0;
    const B = 1;
    c.localGet(A);
    c.localGet(B);
    c.f64Eq();
    c.ifResult(I32);
    c.localGet(A);
    c.f64Const(0);
    c.f64Ne();
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    c.localGet(A);
    c.i64ReinterpretF64();
    c.localGet(B);
    c.i64ReinterpretF64();
    c.i64Eq();
    c.end();
    c.else_();
    c.localGet(A);
    c.localGet(A);
    c.f64Ne();
    c.localGet(B);
    c.localGet(B);
    c.f64Ne();
    c.i32And();
    c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** Pushes ONE str: `deepLocal ? deepText : strictText` — the eq/deep
   * header selection eqFail/neqFail's callers make now that both take
   * the header as a STRING (des-23 D.5 / the lead's instruction).
   * Inline-pushing (not a local) since it is consumed immediately as
   * the next call argument at every site. */
  pushHeaderFor(code: Code, deepLocal: number, strictText: string, deepText: string): void {
    code.localGet(deepLocal);
    this.openIfResult(this.strRef);
    this.pushStrLitInto(code, deepText);
    code.else_();
    this.pushStrLitInto(code, strictText);
    this.close();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitAssertScalarEqCall: (typeof assertScalarEqPart)["emitAssertScalarEqCall"];
    sameValueF64Helper: (typeof assertScalarEqPart)["sameValueF64Helper"];
    pushHeaderFor: (typeof assertScalarEqPart)["pushHeaderFor"];
  }
}
