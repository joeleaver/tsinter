/* Assembler part: process.emitWarning (INC-26 P3): the warning built
 * and dispatched, and the plain Error value it builds. The default report:
 * warning-report.ts.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { WARN_NO_DEPRECATION } from "../../processb/warn-settings.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const processEmitWarningPart = {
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

    /** Throws Node's TypeError for the argument `name`, whose value is in
     * `local`. */
    const refuse = (name: string, local: number, expected = "of type string"): void => {
      this.emitSetCellError(
        code,
        "%TypeError",
        "TypeError",
        (c) => {
          this.pushStrLitInto(c, `The "${name}" argument must be ${expected}. Received `);
          c.localGet(local);
          c.call(this.dyn.specificType());
          c.call(this.concatHelper());
        },
        "ERR_INVALID_ARG_TYPE",
      );
      this.emitUnwind();
    };
    /** Without the shared checks a caller further out doesn't notice the
     * error: it stays pending, and comes out of some later call. So such a
     * module refuses only what was refused before the checks existed, namely
     * a bad warning and, where `always` is given and holds, this argument.
     * A bad type then traps in its cast, and a bad code in the options is
     * `codeRefused`. */
    const mustBeString = (name: string, local: number, always?: () => void): void => {
      dynKindIs(local, DK.STR);
      code.i32Eqz();
      if (!this.checksCalls) {
        code.localGet(isPos0Str);
        code.localGet(isPos0Err);
        code.i32Or();
        code.i32Eqz();
        if (always !== undefined) {
          always();
          code.i32Or();
        }
        code.i32And();
      }
      this.openIf();
      refuse(name, local);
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
    const typeUndefined = this.acquireScratch(I32);
    dynKindIs(POS1, DK.UNDEF);
    code.localSet(typeUndefined);
    dropped(POS1, DK.UNDEF);
    dropped(POS2, DK.UNDEF);
    dropped(POS2, DK.FUNC);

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

    // Node ignores a code and detail given beside an Error. Here they are
    // written onto it as they came, whatever their kind and before they are
    // checked: a value that Node shows for the Error may be one this tier
    // doesn't see, or sees wrongly, and then the argument stands in for it
    // (S174, GH #1082).
    const ontoError = (key: "code" | "detail", given: number): void => {
      code.localGet(given);
      code.refIsNull();
      code.i32Eqz();
      this.openIf();
      this.dyn.objPayload(code, (c) => c.localGet(POS0));
      this.pushStrLit(key);
      code.localGet(given);
      code.call(this.dyn.objPut());
      this.close();
    };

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
    // Unchecked: do the options hold a code that Node refuses? The report
    // then ends the program, as it did before the checks (refusedCodeCasts).
    const codeRefused = this.checksCalls ? null : this.acquireScratch(I32);
    if (codeRefused !== null) {
      code.i32Const(0);
      code.localSet(codeRefused);
    }
    code.localGet(isPos0Err);
    code.localGet(pos1IsStr);
    code.i32And();
    dynKindIs(POS2, DK.STR);
    code.i32And();
    this.openIf();
    ontoError("code", POS2);
    this.close();

    // With --no-deprecation Node returns here, before it checks anything.
    const noDeprecation = (): void => {
      code.call(this.proc.warnFlags());
      code.i32Const(WARN_NO_DEPRECATION);
      code.i32And();
      code.i32Const(0);
      code.i32Ne();
    };
    code.localGet(pos1IsStr);
    this.openIfResult(I32);
    code.localGet(POS1);
    code.structGet(dynT, DYN_REF);
    emitFlatCast(code, this.strType);
    this.pushStrLit("DeprecationWarning");
    code.call(this.strEqHelper());
    code.else_();
    code.i32Const(0);
    this.close();
    noDeprecation();
    code.i32And();
    code.i32Eqz();
    this.openIf();

    // Each of these is false for an absent argument.
    [DK.NULL, DK.BOOL, DK.NUM, DK.ARR, DK.BIGINT, DK.SYMBOL].forEach((kind, i) => {
      dynKindIs(POS1, kind);
      if (i > 0) code.i32Or();
    });
    this.openIf();
    refuse("type", POS1);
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
      // Is each written as it came? Only where the type is absent or a
      // string: with any other the call does as in Node.
      const AS_GIVEN = this.acquireScratch(I32);
      code.localGet(OTYPE);
      code.refIsNull();
      dynKindIs(OTYPE, DK.STR);
      code.i32Or();
      code.localSet(AS_GIVEN);
      // A type that is falsy counts as "Warning", whatever its kind.
      truthy(OTYPE);
      this.openIf();
      mustBeString("type", OTYPE);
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
      code.localGet(OBJPAY);
      this.pushStrLit("detail");
      code.call(this.dyn.objGet());
      code.localSet(DETAIL);
      code.localGet(AS_GIVEN);
      code.localGet(isPos0Err);
      code.i32And();
      this.openIf();
      ontoError("code", CODE);
      ontoError("detail", DETAIL);
      this.close();
      dropped(CODE, DK.UNDEF);
      dropped(CODE, DK.FUNC);
      // Node keeps a detail only when it is a string. Any other is written
      // onto the warning here, where Node may show an equal one that it
      // inherits from Object.prototype (S174); the report shows neither.
      dynKindIs(DETAIL, DK.STR);
      code.localGet(AS_GIVEN);
      code.i32Or();
      code.i32Eqz();
      this.openIf();
      code.refNull(dynT);
      code.localSet(DETAIL);
      this.close();
      this.releaseScratch(I32, AS_GIVEN);
      code.localGet(CODE);
      code.refIsNull();
      code.i32Eqz();
      this.openIf();
      mustBeString("code", CODE);
      if (codeRefused !== null) {
        dynKindIs(CODE, DK.STR);
        code.i32Eqz();
        code.localTee(codeRefused);
        this.openIf();
        // Any type was cast here, a falsy one too.
        code.localGet(OTYPE);
        code.refIsNull();
        code.i32Eqz();
        this.openIf();
        code.localGet(OTYPE);
        code.structGet(dynT, DYN_REF);
        emitFlatCast(code, this.strType);
        code.drop();
        this.close();
        this.close();
      }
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
    // A code that isn't given behind a type string was not looked at.
    mustBeString("code", POS2, () => {
      code.localGet(pos1IsStr);
      code.localGet(typeUndefined);
      code.i32Or();
    });
    // Unchecked, one that isn't a string gets here unrefused: it was ignored.
    if (!this.checksCalls) {
      dynKindIs(POS2, DK.STR);
      this.openIf();
    }
    code.localGet(POS2);
    code.localSet(CODE);
    if (!this.checksCalls) this.close();
    this.close();

    code.localGet(isPos0Str);
    code.localGet(isPos0Err);
    code.i32Or();
    code.i32Eqz();
    this.openIf();
    refuse("warning", POS0, "of type string or an instance of Error");
    this.close();

    // Build the warning's dyn value — L6 (DECISIONS.md 416a45a1): a REAL
    // %Error instance, `instanceof Error` true, `constructor === Error`,
    // through the tier's EXISTING dyn error encoding (dyn.ts's
    // `fromError()`, the SAME "%error"-marked OBJ `caughtToDyn` mints for
    // a caught exception — rev's pre-read location, the deleted
    // C runtime's shape). An Error warning (isPos0Err) IS ALREADY that
    // encoding (POS0 arrived boxed by `dcMessageArg`'s own error-rooted
    // `dynFrom`) — reused AS-IS, keeping its own identity and name,
    // TYPE ignored entirely (R-10); code and detail are on it already
    // (ontoError). A string warning builds a FRESH %Error instance
    // (name = TYPE, message = POS0's string) via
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

    code.localGet(isPos0Str);
    this.openIf();
    for (const [key, given] of [["code", CODE], ["detail", DETAIL]] as const) {
      code.localGet(given);
      code.refIsNull();
      code.i32Eqz();
      this.openIf();
      this.dyn.objPayload(code, (c) => c.localGet(WARNDYN));
      this.pushStrLit(key);
      code.localGet(given);
      code.call(this.dyn.objPut());
      this.close();
    }
    this.close();

    // DEFER via the tier's OWN nextTick queue (L5, DECISIONS.md
    // 416a45a1): `enqueueWarning` appends to `%w.proc`'s own pending
    // list and posts ONE raw marker (nexttick.ts's `enqueueRaw` seam,
    // streamb/tick.ts's `scheduleTick`/`dispatchOne` precedent) — the marker
    // drains FIFO, dispatching listeners THEN the default report for
    // each. The eager `this.nextTick` touch (`emitWarningReachable`,
    // this file's own prescan) already guarantees the queue exists by
    // the time any checkpoint is emitted.
    // With --no-deprecation a DeprecationWarning is not emitted at all.
    code.localGet(WARNDYN);
    code.call(this.warnIsDeprecation());
    noDeprecation();
    code.i32And();
    code.i32Eqz();
    if (codeRefused !== null) {
      code.localGet(codeRefused);
      code.i32Or();
    }
    this.openIf();
    code.localGet(WARNDYN);
    if (codeRefused !== null) code.localGet(codeRefused);
    code.call(this.proc.enqueueWarning());
    this.close();
    this.close();

    this.releaseScratch(dynRefT, WARNDYN);
    this.releaseScratch(dynRefT, DETAIL);
    this.releaseScratch(dynRefT, CODE);
    this.releaseScratch(this.strRef, TYPE);
    if (codeRefused !== null) this.releaseScratch(I32, codeRefused);
    this.releaseScratch(I32, pos1IsStr);
    this.releaseScratch(I32, pos1IsObj);
    this.releaseScratch(I32, isPos0Err);
    this.releaseScratch(I32, isPos0Str);
    this.releaseScratch(I32, typeUndefined);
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
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitProcessEmitWarning: (typeof processEmitWarningPart)["emitProcessEmitWarning"];
    emitBuildPlainError: (typeof processEmitWarningPart)["emitBuildPlainError"];
  }
}
