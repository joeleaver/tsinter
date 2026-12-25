/* Assembler part: process.emitWarning (INC-26 P3): the warning built
 * and dispatched, the plain Error value it builds, and Node's default
 * report with its once-per-process trace-warnings hint.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { FD_STDERR, HOST_NUM_KIND_PID } from "../../abi.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const processEmitWarningPart = {
  /** "once per process" flag for the trace-warnings hint line — INC-26
   * P3, B-7 (measured, warnreport.mjs sha256 ca67b280b0dfce6567a0ccf2a27
   * b312622615cccff170786592120c6e86ffad6, this session): the hint
   * follows ONLY the FIRST default-reported warning, coded or not, and
   * never repeats. */
  warnHintPrintedG(): number {
    this.warnHintPrintedGlobal ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.warnHintPrintedGlobal;
  },

  /** `process.emitWarning`'s FULL arm — INC-26 P3 (design §3.2/§3D, R-10,
   * B-7). DISPATCH IS SYNCHRONOUS, A REPORTED FALLBACK FROM THE NODE-
   * EXACT nextTick DEFERRAL brief §3D/A-2 designed (STOP AND REPORT,
   * their own words, applied here): the eager `this.nextTick` touch
   * (`emitWarningReachable`, this file's own prescan) is BUILT and
   * WIRED, proven safe/inert by construction (E-1) — but ACTUALLY
   * enqueuing a deferred action needs a wasm CLOSURE VALUE
   * (`NextTickBuilder.enqueue`'s one parameter), and every existing
   * closure in this tier is either a FRONTEND-adapted user callback or a
   * null placeholder; nothing in this file already constructs an
   * emitter-INTERNAL closure with no user-level callback backing it, and
   * building that mechanism from zero (a fresh function ref + a captured
   * environment struct, verified against `closPairFor`'s own call
   * convention) was judged higher-risk than shipping a measured,
   * synchronous WRONG-ORDER fallback under S078's own escape hatch. 2215
   * cannot discriminate this axis (R-9: it prints from an 'exit'
   * listener with the emits last in the turn) — ONLY a forced-host order
   * row can, and none exists yet. FLAGGED FOR THE FREEZE/REVIEW, not
   * decided silently. */
  emitProcessEmitWarning(code: Code, argsExpr: IrExpr): void {
    const dynRefT = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const objRefT = this.dyn.objRef();
    // `argsExpr` is a `dynArrLit` — walking it produces a BOXED dyn ARR
    // value (emitter.ts's own "dynArrLit" case: `this.dyn.boxArr(code,
    // (c) => c.localGet(a))`), NEVER the raw vec struct directly. Unbox
    // via `arrPayload`, then read length/elements with `arrLen`/`arrOwn`
    // (the UNCHECKED reads — `vecs.get()` TRAPS out of range, which is
    // wrong here: an absent position is a NORMAL "undefined" case, not a
    // bug).
    const ARGSDYN = this.acquireScratch(dynRefT);
    this.walkExpr(argsExpr);
    code.localSet(ARGSDYN);
    const ARR = this.acquireScratch(this.dyn.arrRef());
    this.dyn.arrPayload(code, (c) => c.localGet(ARGSDYN));
    code.localSet(ARR);
    const LEN = this.acquireScratch(I32);
    this.dyn.arrLen(code, (c) => c.localGet(ARR));
    code.localSet(LEN);

    const getPos = (idx: number): void => {
      code.localGet(LEN);
      code.i32Const(idx);
      code.i32GtU();
      this.openIfResult(dynRefT);
      this.dyn.arrOwn(code, (c) => c.localGet(ARR), (c) => c.i32Const(idx), "nullable");
      code.else_();
      code.refNull(dynT);
      this.close();
    };
    const POS0 = this.acquireScratch(dynRefT);
    getPos(0);
    code.localSet(POS0);
    const POS1 = this.acquireScratch(dynRefT);
    getPos(1);
    code.localSet(POS1);
    const POS2 = this.acquireScratch(dynRefT);
    getPos(2);
    code.localSet(POS2);

    const dynKindIs = (local: number, kind: number): void => {
      code.localGet(local);
      code.refIsNull();
      code.i32Eqz();
      this.openIfResult(I32);
      code.localGet(local);
      code.structGet(dynT, DYN_KIND);
      code.i32Const(kind);
      code.i32Eq();
      code.else_();
      code.i32Const(0);
      this.close();
    };

    const truthy = (local: number): void => {
      code.localGet(local);
      code.refIsNull();
      this.openIfResult(I32);
      code.i32Const(0);
      code.else_();
      code.localGet(local);
      code.call(this.dyn.truthy());
      this.close();
    };

    // Node takes an explicit undefined as an argument not given, and a
    // function in the code's place as the constructor, which counts for
    // nothing here.
    const dropped = (local: number, kind: number): void => {
      dynKindIs(local, kind);
      this.openIf();
      code.refNull(dynT);
      code.localSet(local);
      this.close();
    };
    dropped(POS1, DK.UNDEF);
    dropped(POS2, DK.UNDEF);
    dropped(POS2, DK.FUNC);

    // Decode type/code/detail from POS1 (R-10): OBJECT = options bag;
    // STRING or absent = type (position 2 may then supply code); FUNCTION =
    // the ctor position, ignored; a primitive, null or an array throws; any
    // other object (bytes, a promise) is an options bag that holds none of
    // the three. Node checks the type, then the code, then the warning.
    const TYPE = this.acquireScratch(this.strRef);
    this.pushStrLit("Warning");
    code.localSet(TYPE);
    const CODE = this.acquireScratch(dynRefT);
    code.refNull(dynT);
    code.localSet(CODE);
    const DETAIL = this.acquireScratch(dynRefT);
    code.refNull(dynT);
    code.localSet(DETAIL);

    dynKindIs(POS1, DK.OBJ);
    const pos1IsObj = this.acquireScratch(I32);
    code.localSet(pos1IsObj);
    dynKindIs(POS1, DK.STR);
    const pos1IsStr = this.acquireScratch(I32);
    code.localSet(pos1IsStr);

    // Each of these is false for an absent argument.
    [DK.NULL, DK.BOOL, DK.NUM, DK.ARR, DK.BIGINT, DK.SYMBOL].forEach((kind, i) => {
      dynKindIs(POS1, kind);
      if (i > 0) code.i32Or();
    });
    this.openIf();
    this.emitSetCellError(
      code,
      "%TypeError",
      "TypeError",
      (c) => {
        this.pushStrLitInto(c, 'The "type" argument must be of type string. Received ');
        c.localGet(POS1);
        c.call(this.dyn.specificType());
        c.call(this.concatHelper());
      },
      "ERR_INVALID_ARG_TYPE",
    );
    this.emitUnwind();
    this.close();

    code.localGet(pos1IsObj);
    this.openIf();
    {
      const OBJPAY = this.acquireScratch(objRefT);
      this.dyn.objPayload(code, (c) => c.localGet(POS1));
      code.localSet(OBJPAY);
      const OTYPE = this.acquireScratch(dynRefT);
      code.localGet(OBJPAY);
      this.pushStrLit("type");
      code.call(this.dyn.objGet());
      code.localSet(OTYPE);
      truthy(OTYPE);
      this.openIf();
      code.localGet(OTYPE);
      code.structGet(dynT, DYN_REF);
      emitFlatCast(code, this.strType);
      code.localSet(TYPE);
      this.close();
      this.releaseScratch(dynRefT, OTYPE);
      code.localGet(OBJPAY);
      this.pushStrLit("code");
      code.call(this.dyn.objGet());
      code.localSet(CODE);
      dropped(CODE, DK.UNDEF);
      dropped(CODE, DK.FUNC);
      code.localGet(OBJPAY);
      this.pushStrLit("detail");
      code.call(this.dyn.objGet());
      code.localSet(DETAIL);
      // Node keeps a detail only when it is a string.
      dynKindIs(DETAIL, DK.STR);
      code.i32Eqz();
      this.openIf();
      code.refNull(dynT);
      code.localSet(DETAIL);
      this.close();
      this.releaseScratch(objRefT, OBJPAY);
    }
    this.close();

    code.localGet(pos1IsStr);
    this.openIf();
    code.localGet(POS1);
    code.structGet(dynT, DYN_REF);
    emitFlatCast(code, this.strType);
    code.localSet(TYPE);
    this.close();

    // An empty type is Node's default name.
    code.localGet(TYPE);
    code.arrayLen();
    code.i32Eqz();
    this.openIf();
    this.pushStrLit("Warning");
    code.localSet(TYPE);
    this.close();

    // The code position (POS2) only applies when POS1 was a plain type
    // string or absent; the options bag already read its own "code" field
    // above, and the ctor shape takes none.
    code.localGet(pos1IsStr);
    code.localGet(POS1);
    code.refIsNull();
    code.i32Or();
    code.localGet(POS2);
    code.refIsNull();
    code.i32Eqz();
    code.i32And();
    this.openIf();
    dynKindIs(POS2, DK.STR);
    code.i32Eqz();
    this.openIf();
    this.emitSetCellError(
      code,
      "%TypeError",
      "TypeError",
      (c) => {
        this.pushStrLitInto(c, 'The "code" argument must be of type string. Received ');
        c.localGet(POS2);
        c.call(this.dyn.specificType());
        c.call(this.concatHelper());
      },
      "ERR_INVALID_ARG_TYPE",
    );
    this.emitUnwind();
    this.close();
    code.localGet(POS2);
    code.localSet(CODE);
    this.close();

    // Position 0 ("warning"): string OR an Error instance.
    dynKindIs(POS0, DK.STR);
    const isPos0Str = this.acquireScratch(I32);
    code.localSet(isPos0Str);
    code.localGet(POS0);
    code.refIsNull();
    code.i32Eqz();
    this.openIfResult(I32);
    code.localGet(POS0);
    code.call(this.dyn.isError());
    code.else_();
    code.i32Const(0);
    this.close();
    const isPos0Err = this.acquireScratch(I32);
    code.localSet(isPos0Err);
    code.localGet(isPos0Str);
    code.localGet(isPos0Err);
    code.i32Or();
    code.i32Eqz();
    this.openIf();
    this.emitSetCellError(
      code,
      "%TypeError",
      "TypeError",
      (c) => {
        this.pushStrLitInto(c, 'The "warning" argument must be of type string or an instance of Error. Received ');
        c.localGet(POS0);
        c.call(this.dyn.specificType());
        c.call(this.concatHelper());
      },
      "ERR_INVALID_ARG_TYPE",
    );
    this.emitUnwind();
    this.close();

    // Build the warning's dyn value — L6 (DECISIONS.md 416a45a1): a REAL
    // %Error instance, `instanceof Error` true, `constructor === Error`,
    // through the tier's EXISTING dyn error encoding (dyn.ts's
    // `fromError()`, the SAME "%error"-marked OBJ `caughtToDyn` mints for
    // a caught exception — rev's pre-read location, the deleted
    // C runtime's shape). An Error warning (isPos0Err) IS ALREADY that
    // encoding (POS0 arrived boxed by `dcMessageArg`'s own error-rooted
    // `dynFrom`) — reused AS-IS, keeping its own identity and name,
    // TYPE ignored entirely (R-10), and so are code and detail. A string
    // warning builds a FRESH %Error instance (name = TYPE, message = POS0's
    // string) via
    // `emitBuildPlainError` (this file's own "construct, don't cell-
    // write" twin of `emitSetCellError`), then wraps it with
    // `fromError()` the same way a real `new Error()` would cross into
    // `unknown`. `code`/`detail`, when given, are ADDED onto that fresh
    // box — `fromError()`'s own cache keeps a fresh instance's
    // identity stable, so mutating its OBJ payload here is safe and
    // matches `caughtToDyn`'s "one error, one box" invariant.
    const WARNDYN = this.acquireScratch(dynRefT);
    code.localGet(isPos0Err);
    this.openIfResult(dynRefT);
    code.localGet(POS0);
    code.else_();
    {
      const errT = this.exc().errT;
      const errRefT: ValType = { kind: "ref", nullable: true, typeIndex: errT };
      const ERRVAL = this.acquireScratch(errRefT);
      this.emitBuildPlainError(
        code,
        (c) => c.localGet(TYPE),
        (c) => {
          c.localGet(POS0);
          c.structGet(dynT, DYN_REF);
          emitFlatCast(c, this.strType);
        },
        (c) => c.refNull(this.strType),
      );
      code.localSet(ERRVAL);
      code.localGet(ERRVAL);
      code.call(this.dyn.fromError());
      this.releaseScratch(errRefT, ERRVAL);
    }
    this.close();
    code.localSet(WARNDYN);

    code.localGet(CODE);
    code.refIsNull();
    code.i32Eqz();
    code.localGet(isPos0Str);
    code.i32And();
    this.openIf();
    this.dyn.objPayload(code, (c) => c.localGet(WARNDYN));
    this.pushStrLit("code");
    code.localGet(CODE);
    code.call(this.dyn.objPut());
    this.close();

    code.localGet(DETAIL);
    code.refIsNull();
    code.i32Eqz();
    code.localGet(isPos0Str);
    code.i32And();
    this.openIf();
    this.dyn.objPayload(code, (c) => c.localGet(WARNDYN));
    this.pushStrLit("detail");
    code.localGet(DETAIL);
    code.call(this.dyn.objPut());
    this.close();

    // DEFER via the tier's OWN nextTick queue (L5, DECISIONS.md
    // 416a45a1): `enqueueWarning` appends to `%w.proc`'s own pending
    // list and posts ONE raw marker (nexttick.ts's `enqueueRaw` seam,
    // streamb/tick.ts's `scheduleTick`/`dispatchOne` precedent) — the marker
    // drains FIFO, dispatching listeners THEN the default report for
    // each. The eager `this.nextTick` touch (`emitWarningReachable`,
    // this file's own prescan) already guarantees the queue exists by
    // the time any checkpoint is emitted.
    code.localGet(WARNDYN);
    code.call(this.proc.enqueueWarning());

    this.releaseScratch(dynRefT, WARNDYN);
    this.releaseScratch(dynRefT, DETAIL);
    this.releaseScratch(dynRefT, CODE);
    this.releaseScratch(this.strRef, TYPE);
    this.releaseScratch(I32, pos1IsStr);
    this.releaseScratch(I32, pos1IsObj);
    this.releaseScratch(I32, isPos0Err);
    this.releaseScratch(I32, isPos0Str);
    this.releaseScratch(dynRefT, POS2);
    this.releaseScratch(dynRefT, POS1);
    this.releaseScratch(dynRefT, POS0);
    this.releaseScratch(I32, LEN);
    this.releaseScratch(this.dyn.arrRef(), ARR);
    this.releaseScratch(dynRefT, ARGSDYN);
  },

  /** INC-26 P3 (design §2.7's own "construct, don't cell-write" shape,
   * L6): `emitSetCellError`'s FIRST HALF, verbatim, MINUS the pending-
   * exception cell writes — builds a %Error-class instance VALUE and
   * leaves it on the stack, for a caller that wants to PASS the error
   * around (to `dyn.fromError()`, here) rather than throw it. */
  emitBuildPlainError(
    code: Code,
    pushName: (c: Code) => void,
    pushMessage: (c: Code) => void,
    pushCode: (c: Code) => void,
  ): void {
    const exc = this.exc();
    code.globalGet(this.classes.vtGlobal("%Error"));
    pushName(code);
    pushMessage(code);
    pushCode(code);
    code.refNull(EQ_HEAP); // ERR_BOX (GH #146)
    code.structNew(exc.errT);
  },

  /** `%w.proc.defaultWarningReport(warning: dyn) -> void` (L5: the SECOND
   * half of what `process.emitWarning`'s deferred marker does, after
   * dispatching to listeners) — reads name/message/code/detail off the
   * warning value the SAME way a listener would (`objGet`, never
   * assuming how the box was built) and prints Node's own default report
   * shape (B-7, measured this session, warnreport.mjs sha256 ca67b280
   * b0dfce6567a0ccf2a27b312622615cccff170786592120c6e86ffad6): brackets
   * ONLY when a code was given, a string `detail` on its own line, and
   * the trace-warnings hint exactly once per process. A STANDALONE
   * function (own numbered locals, not `this.fn`/`acquireScratch`) since
   * `process.ts`'s `dispatchWarnings` calls it by index from ITS OWN
   * body, not inline at any one call site. */
  defaultWarningReportHelper(): number {
    if (this.defaultWarningReportFunc !== null) return this.defaultWarningReportFunc;
    const dynRefT = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const objRefT = this.dyn.objRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT], []), "%w.proc.defaultWarningReport");
    this.defaultWarningReportFunc = idx;
    const c = new Code();
    const W = 0;
    const PAYLOAD = 1;
    const NAMED = 2;
    const MSGD = 3;
    const CODED = 4;
    const DETAILD = 5;
    const REPORT = 6;
    this.dyn.objPayload(c, (x) => x.localGet(W));
    c.localSet(PAYLOAD);
    c.localGet(PAYLOAD);
    this.pushStrLitInto(c, "name");
    c.call(this.dyn.objGet());
    c.localSet(NAMED);
    c.localGet(PAYLOAD);
    this.pushStrLitInto(c, "message");
    c.call(this.dyn.objGet());
    c.localSet(MSGD);
    c.localGet(PAYLOAD);
    this.pushStrLitInto(c, "code");
    c.call(this.dyn.objGet());
    c.localSet(CODED);
    c.localGet(PAYLOAD);
    this.pushStrLitInto(c, "detail");
    c.call(this.dyn.objGet());
    c.localSet(DETAILD);

    this.pushStrLitInto(c, "(node:");
    c.i32Const(HOST_NUM_KIND_PID);
    c.i32Const(0);
    c.call(this.hostNumFuncOrThrow());
    c.call(this.f64ToStrHelper());
    c.call(this.concatHelper());
    this.pushStrLitInto(c, ") ");
    c.call(this.concatHelper());
    c.localSet(REPORT);

    // Node writes the brackets for a code that is not empty.
    c.localGet(CODED);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(CODED);
    c.call(this.dyn.truthy());
    c.end();
    c.ifVoid();
    c.localGet(REPORT);
    this.pushStrLitInto(c, "[");
    c.call(this.concatHelper());
    c.localGet(CODED);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.strType);
    c.call(this.concatHelper());
    this.pushStrLitInto(c, "] ");
    c.call(this.concatHelper());
    c.localSet(REPORT);
    c.end();

    c.localGet(REPORT);
    c.localGet(NAMED);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.strType);
    c.call(this.concatHelper());
    this.pushStrLitInto(c, ": ");
    c.call(this.concatHelper());
    c.localGet(MSGD);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.strType);
    c.call(this.concatHelper());
    this.pushStrLitInto(c, "\n");
    c.call(this.concatHelper());
    c.localSet(REPORT);

    c.localGet(DETAILD);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(DETAILD);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.ifVoid();
    c.localGet(REPORT);
    c.localGet(DETAILD);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.strType);
    c.call(this.concatHelper());
    this.pushStrLitInto(c, "\n");
    c.call(this.concatHelper());
    c.localSet(REPORT);
    c.end();
    c.end();

    c.globalGet(this.warnHintPrintedG());
    c.i32Eqz();
    c.ifVoid();
    c.localGet(REPORT);
    this.pushStrLitInto(c, "(Use `node --trace-warnings ...` to show where the warning was created)\n");
    c.call(this.concatHelper());
    c.localSet(REPORT);
    c.i32Const(1);
    c.globalSet(this.warnHintPrintedG());
    c.end();

    c.localGet(REPORT);
    c.call(this.ensureHelpers().stage);
    c.i32Const(FD_STDERR);
    c.call(this.ensureHelpers().flush);

    this.mb.setBody(idx, [objRefT, dynRefT, dynRefT, dynRefT, dynRefT, this.strRef], c.bytes());
    return this.defaultWarningReportFunc;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    warnHintPrintedG: (typeof processEmitWarningPart)["warnHintPrintedG"];
    emitProcessEmitWarning: (typeof processEmitWarningPart)["emitProcessEmitWarning"];
    emitBuildPlainError: (typeof processEmitWarningPart)["emitBuildPlainError"];
    defaultWarningReportHelper: (typeof processEmitWarningPart)["defaultWarningReportHelper"];
  }
}
