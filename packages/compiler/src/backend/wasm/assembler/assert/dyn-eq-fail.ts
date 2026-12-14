/* Assembler part: dyn equality's failures (increment 23 P2b), the
 * interned functions that build Node's createErrDiff message for a
 * failed assert.eqDyn.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND, DYN_NUM } from "../../dynb/layout.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const assertDynEqFailPart = {
  /** %w.assert.dynEqFail(a, b, ia, ib, deep, msg, hasMsg) → str —
   * increment 23 P2b, design-p2.txt D.1-D.2/D.5: `createErrDiff`'s
   * decision tree for `assert.eqDyn`'s FAILURE side (strictEqual/
   * deepStrictEqual only — the caller has already confirmed the
   * comparison failed). `ia`/`ib` are `cfInspect(a)`/`cfInspect(b)`,
   * computed ONCE by the caller (both branches below need `ia`; only
   * the simple/myers branches need `ib`, but the caller always has it
   * cheaply available since P1's `eqF64` shares the identical shape).
   *
   * showSimpleDiff (D.1: la.n<=1 && lb.n<=1 && (!isObject(a) ||
   * !isObject(b))) delegates WHOLESALE to P1's `eqFailHelper` — D.5's
   * own finding that it already implements the readable-header-or-msg
   * wrap AND the short/stacked+caret body, so nothing else is built
   * for that arm. The other two branches (D.3 notIdentical, D.1's
   * myers branch) have NO scalar equivalent and are assembled here
   * directly, reproducing `createErrDiff`'s own OUTER wrap
   * (`getErrorMessage + "\n" + header + skippedMarker + "\n" +
   * message + "\n"`) by hand for each of their own fixed `header`
   * values ("" for notIdentical, "+ actual - expected" for myers). */
  dynEqFailHelper(): number {
    if (this.dynEqFailFunc !== null) return this.dynEqFailFunc;
    const strRefT = this.strRef;
    const i32ArrRefT = this.insp.i32ArrRef();
    const traceArrRefT = this.insp.traceArrRef();
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.dyn.dynRef(), this.dyn.dynRef(), strRefT, strRefT, I32, strRefT, I32], [strRefT]),
      "%w.assert.dynEqFail",
    );
    this.dynEqFailFunc = idx;
    const c = new Code();
    const A = 0;
    const B = 1;
    const IA = 2;
    const IB = 3;
    const DEEP = 4;
    const MSG = 5;
    const HASMSG = 6;
    const LA_OFF = 7;
    const LA_N = 8;
    const LB_OFF = 9;
    const LB_N = 10;
    const MORPH = 11;
    const QUOTES = 12;
    const BOTHZERO = 13;
    const MARK = 14;
    const COMMA = 15;
    const TRACE = 16;
    const TRACELEN = 17;
    const MAXV = 18;
    const OPS = 19;
    const SIDES = 20;
    const IDXS = 21;
    const RESLEN = 22;
    const SKIPPED = 23;
    const RESULT = 24;
    const dynT = this.dyn.dynT();

    // Node's readable-operator text, given `deep`/`morph` — B.5's own
    // morph text only applies when !deep (deep never morphs, D.5).
    const pushReadableHeader = (): void => {
      c.localGet(DEEP);
      c.ifResult(strRefT);
      this.pushStrLitInto(c, "Expected values to be strictly deep-equal:");
      c.else_();
      c.localGet(MORPH);
      c.ifResult(strRefT);
      this.pushStrLitInto(c, 'Expected "actual" to be reference-equal to "expected":');
      c.else_();
      this.pushStrLitInto(c, "Expected values to be strictly equal:");
      c.end();
      c.end();
    };
    // `hasMsg && msg.len>0 ? msg : pushHeader()` — the SAME selection
    // eqFailHelper does internally, needed here for the two branches
    // that do NOT go through eqFailHelper.
    const writeMsgOrHeader = (pushHeader: () => void): void => {
      c.localGet(HASMSG);
      c.ifVoid();
      c.localGet(MSG);
      c.arrayLen();
      c.ifVoid();
      c.localGet(MSG);
      c.call(this.insp.ibPuts());
      c.else_();
      pushHeader();
      c.call(this.insp.ibPuts());
      c.end();
      c.else_();
      pushHeader();
      c.call(this.insp.ibPuts());
      c.end();
    };

    c.localGet(IA);
    c.call(this.insp.splitLines());
    c.localSet(LA_N);
    c.localSet(LA_OFF);
    c.localGet(IB);
    c.call(this.insp.splitLines());
    c.localSet(LB_N);
    c.localSet(LB_OFF);
    c.localGet(A);
    c.localGet(B);
    c.localGet(DEEP);
    c.call(this.dyn.checkOperatorMorph());
    c.localSet(MORPH);

    // showSimpleDiff = la.n<=1 && lb.n<=1 && (!isObject(a)||!isObject(b))
    c.localGet(LA_N);
    c.i32Const(1);
    c.i32LeS();
    c.localGet(LB_N);
    c.i32Const(1);
    c.i32LeS();
    c.i32And();
    c.localGet(A);
    c.call(this.dyn.isObject());
    c.i32Eqz();
    c.localGet(B);
    c.call(this.dyn.isObject());
    c.i32Eqz();
    c.i32Or();
    c.i32And(); // safe: every operand above is a pure compare/call with no shared hazard
    c.ifVoid();
    c.localGet(A);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.localGet(B);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.i32Add(); // QUOTES = isStrA + isStrB (0, 1, or 2 — D.2's own
    // per-side rule; eqFailHelper's `QUOTES` param, subtracted TWICE
    // as `stringsLen -= QUOTES; stringsLen -= QUOTES`, ends up
    // subtracting exactly 2*isStrA + 2*isStrB either way).
    c.localSet(QUOTES);
    c.localGet(A);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.NUM);
    c.i32Eq();
    c.localGet(B);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.NUM);
    c.i32Eq();
    c.i32And();
    c.localGet(A);
    c.structGet(dynT, DYN_NUM);
    c.f64Const(0);
    c.f64Eq();
    c.localGet(B);
    c.structGet(dynT, DYN_NUM);
    c.f64Const(0);
    c.f64Eq();
    c.i32And();
    c.i32And(); // safe: kind==NUM gates nothing that traps — f64Eq on a
    // non-NUM's own DYN_NUM slot is still a valid f64 read (a shared
    // union-like struct slot, never uninitialized memory).
    c.localSet(BOTHZERO);
    c.localGet(IA);
    c.localGet(IB);
    c.localGet(QUOTES);
    c.localGet(BOTHZERO);
    pushReadableHeader();
    c.localGet(MSG);
    c.localGet(HASMSG);
    c.call(this.eqFailHelper());
    c.return_();
    c.end();

    // D.3: the two renderings are byte-equal but a/b are not the same
    // reference (checkCommaDisparity does not apply — that flag lives
    // only inside the myers branch below).
    c.localGet(IA);
    c.localGet(IB);
    c.call(this.strEqHelper());
    c.ifVoid();
    this.insp.pushMark(c);
    c.localSet(MARK);
    writeMsgOrHeader(() =>
      this.pushStrLitInto(c, "Values have same structure but are not reference-equal:"),
    );
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc()); // header="" contributes exactly this \n
    c.localGet(LA_N);
    c.i32Const(50);
    c.i32GtS();
    c.localSet(SKIPPED);
    c.localGet(SKIPPED);
    c.ifVoid();
    this.pushStrLitInto(c, "\n... Skipped lines");
    c.call(this.insp.ibPuts());
    c.end();
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc());
    c.localGet(SKIPPED);
    c.ifVoid();
    // join(lines[0..49], "\n") + "\n...}" — lines 0..49 are the
    // CONTIGUOUS substring [0, LA_OFF[50]-1) of `ia` (splitLines' own
    // offsets already include the joining newlines between them).
    c.localGet(IA);
    c.i32Const(0);
    c.localGet(LA_OFF);
    c.i32Const(50);
    c.arrayGet(this.insp.i32Arr());
    c.i32Const(1);
    c.i32Sub();
    c.call(this.insp.ibPutRange());
    this.pushStrLitInto(c, "\n...}");
    c.call(this.insp.ibPuts());
    c.else_();
    c.localGet(IA);
    c.call(this.insp.ibPuts());
    c.end();
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc());
    c.localGet(MARK);
    c.call(this.insp.ibTake());
    c.return_();
    c.end();

    // The myers branch (D.1's own default header, "+ actual - expected").
    c.localGet(A);
    c.call(this.dyn.isObject());
    c.localSet(COMMA);
    c.localGet(IA);
    c.localGet(LA_OFF);
    c.localGet(LA_N);
    c.localGet(IB);
    c.localGet(LB_OFF);
    c.localGet(LB_N);
    c.localGet(COMMA);
    c.call(this.insp.myersForward());
    c.localSet(MAXV);
    c.localSet(TRACELEN);
    c.localSet(TRACE);
    c.localGet(IA);
    c.localGet(LA_OFF);
    c.localGet(LA_N);
    c.localGet(IB);
    c.localGet(LB_OFF);
    c.localGet(LB_N);
    c.localGet(COMMA);
    c.localGet(TRACE);
    c.localGet(TRACELEN);
    c.localGet(MAXV);
    c.call(this.insp.myersBacktrack());
    c.localSet(RESLEN);
    c.localSet(IDXS);
    c.localSet(SIDES);
    c.localSet(OPS);
    c.localGet(IA);
    c.localGet(LA_OFF);
    c.localGet(IB);
    c.localGet(LB_OFF);
    c.localGet(OPS);
    c.localGet(SIDES);
    c.localGet(IDXS);
    c.localGet(RESLEN);
    c.call(this.insp.printMyersDiff());
    c.localSet(SKIPPED);
    c.localSet(RESULT);

    this.insp.pushMark(c);
    c.localSet(MARK);
    writeMsgOrHeader(pushReadableHeader);
    this.pushStrLitInto(c, "\n+ actual - expected");
    c.call(this.insp.ibPuts());
    c.localGet(SKIPPED);
    c.ifVoid();
    this.pushStrLitInto(c, "\n... Skipped lines");
    c.call(this.insp.ibPuts());
    c.end();
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc());
    c.localGet(RESULT);
    c.call(this.insp.ibPuts());
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc());
    c.localGet(MARK);
    c.call(this.insp.ibTake());
    this.mb.setBody(
      idx,
      [
        i32ArrRefT /* LA_OFF=7 */,
        I32 /* LA_N=8 */,
        i32ArrRefT /* LB_OFF=9 */,
        I32 /* LB_N=10 */,
        I32 /* MORPH=11 */,
        I32 /* QUOTES=12 */,
        I32 /* BOTHZERO=13 */,
        I32 /* MARK=14 */,
        I32 /* COMMA=15 */,
        traceArrRefT /* TRACE=16 */,
        I32 /* TRACELEN=17 */,
        I32 /* MAXV=18 */,
        i32ArrRefT /* OPS=19 */,
        i32ArrRefT /* SIDES=20 */,
        i32ArrRefT /* IDXS=21 */,
        I32 /* RESLEN=22 */,
        I32 /* SKIPPED=23 */,
        strRefT /* RESULT=24 */,
      ],
      c.bytes(),
    );
    return idx;
  },

  /** %w.assert.dynNeqFail(a, ia, deep, msg, hasMsg) → str — increment
   * 23 P2b, design-p2.txt D.4/D.5: the AssertionError constructor's
   * `notStrictEqual`/`notDeepStrictEqual` branch for `assert.eqDyn`'s
   * FAILURE side (the caller has already confirmed a "equals" b under
   * the relevant notion, which is exactly the case Node's own neq
   * family renders). The `notStrictEqualObject` morph tests ONLY `a`
   * (not `b`, unlike B.5's own strictEqual morph) and ONLY when
   * `!deep` (real Node source, assertion_error.js:301-305 — re-lifted
   * and read this pass, not re-derived from the design doc alone).
   * P1's `neqFailHelper` is reused ONLY for the single-line
   * (`res.n===1`) case (its own documented scope); the multi-line and
   * `>50`-collapse forms (D.5's own "the dyn side owns... the neq >50
   * collapse") are assembled here directly. */
  dynNeqFailHelper(): number {
    if (this.dynNeqFailFunc !== null) return this.dynNeqFailFunc;
    const strRefT = this.strRef;
    const i32ArrRefT = this.insp.i32ArrRef();
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.dyn.dynRef(), strRefT, I32, strRefT, I32], [strRefT]),
      "%w.assert.dynNeqFail",
    );
    this.dynNeqFailFunc = idx;
    const c = new Code();
    const A = 0;
    const IA = 1;
    const DEEP = 2;
    const MSG = 3;
    const HASMSG = 4;
    const RES_OFF = 5;
    const RES_N = 6;
    const MORPH = 7;
    const MARK = 8;
    const dynT = this.dyn.dynT();

    const pushBaseHeader = (): void => {
      c.localGet(DEEP);
      c.ifResult(strRefT);
      this.pushStrLitInto(c, 'Expected "actual" not to be strictly deep-equal to:');
      c.else_();
      c.localGet(MORPH);
      c.ifResult(strRefT);
      this.pushStrLitInto(c, 'Expected "actual" not to be reference-equal to "expected":');
      c.else_();
      this.pushStrLitInto(c, 'Expected "actual" to be strictly unequal to:');
      c.end();
      c.end();
    };

    // BUG FOUND BY THE DIFFERENTIAL (1771's own "custom ndse" line, not
    // caught by review): unlike the EQ family (`kMethodsWithCustomMessageDiff`
    // includes strictEqual/deepStrictEqual, so createErrDiff ALWAYS runs
    // and only its LEADING LABEL is msg-or-readable), the NEQ family
    // (notStrictEqual/notDeepStrictEqual) is NOT in that set — real
    // Node's own AssertionError constructor (assertion_error.js:269-274)
    // takes `super(String(message))` WHOLESALE whenever `message != null`,
    // bypassing `res`/the morph/the >50 collapse/the inline-vs-block
    // choice ENTIRELY, not just replacing a header line. So `hasMsg`
    // alone (regardless of length, D.0/D.4's own "neq family uses hasMsg
    // alone") must short-circuit the WHOLE function, before even
    // `splitLines` runs.
    c.localGet(HASMSG);
    c.ifVoid();
    c.localGet(MSG);
    c.return_();
    c.end();

    c.localGet(IA);
    c.call(this.insp.splitLines());
    c.localSet(RES_N);
    c.localSet(RES_OFF);
    // notStrictEqualObject: !deep && (isObject(a) || a.kind==FUNC) —
    // ONLY `a`, unlike checkOperator's own strictEqual morph.
    c.localGet(DEEP);
    c.i32Eqz();
    c.localGet(A);
    c.call(this.dyn.isObject());
    c.localGet(A);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.i32Or();
    c.i32And(); // safe: every operand is a pure compare/call
    c.localSet(MORPH);

    c.localGet(RES_N);
    c.i32Const(1);
    c.i32Eq();
    c.ifVoid();
    pushBaseHeader();
    c.localGet(IA);
    c.localGet(MSG);
    c.localGet(HASMSG);
    c.call(this.neqFailHelper());
    c.return_();
    c.end();

    this.insp.pushMark(c);
    c.localSet(MARK);
    c.localGet(HASMSG);
    c.ifVoid();
    c.localGet(MSG);
    c.call(this.insp.ibPuts());
    c.else_();
    pushBaseHeader();
    c.call(this.insp.ibPuts());
    c.end();
    this.pushStrLitInto(c, "\n\n");
    c.call(this.insp.ibPuts());
    c.localGet(RES_N);
    c.i32Const(50);
    c.i32GtS();
    c.ifVoid();
    // lines[0..45] (46 lines) + "...", 47 total — `res[46]:="...";
    // truncate to 47`. Lines 0..45 are `ia`'s own contiguous substring
    // [0, RES_OFF[46]-1).
    c.localGet(IA);
    c.i32Const(0);
    c.localGet(RES_OFF);
    c.i32Const(46);
    c.arrayGet(this.insp.i32Arr());
    c.i32Const(1);
    c.i32Sub();
    c.call(this.insp.ibPutRange());
    this.pushStrLitInto(c, "\n...");
    c.call(this.insp.ibPuts());
    c.else_();
    c.localGet(IA);
    c.call(this.insp.ibPuts());
    c.end();
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc());
    c.localGet(MARK);
    c.call(this.insp.ibTake());
    this.mb.setBody(
      idx,
      [
        i32ArrRefT /* RES_OFF=5 */,
        I32 /* RES_N=6 */,
        I32 /* MORPH=7 */,
        I32 /* MARK=8 */,
      ],
      c.bytes(),
    );
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    dynEqFailHelper: (typeof assertDynEqFailPart)["dynEqFailHelper"];
    dynNeqFailHelper: (typeof assertDynEqFailPart)["dynNeqFailHelper"];
  }
}
