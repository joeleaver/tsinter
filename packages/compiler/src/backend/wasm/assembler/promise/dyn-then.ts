/* Assembler part: then/catch/finally on a PROMISE box (%w.dynthen.*).
 * The derived promise, the reaction, its resolve function and
 * adoption job, and `.finally`'s wait on its handler's result.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { SrcLoc } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { PROM_STATE, RACEE_SRC } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { EXC_REF, DYNTHEN_CATCH, DYNTHEN_FINALLY } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseDynThenPart = {
  /** `%w.dynthen.entry` — one trio reaction's frame. */
  dynThenEntryType(): number {
    this.dynThenEntryField ??= this.mb.subStructType(
      "%w.dynthen.entry",
      [
        { storage: this.proms.promRef(), mutable: false }, // derived promise
        { storage: this.proms.promRef(), mutable: false }, // receiver
        { storage: this.dyn.dynRef(), mutable: false }, // onFulfilled / onFinally
        { storage: this.dyn.dynRef(), mutable: false }, // onRejected
        { storage: I32, mutable: false }, // mode
      ],
      this.frameBaseType(),
    );
    return this.dynThenEntryField;
  },

  /** `%w.dynthen.finEntry` — a `.finally` handler's wait: the promise the
   * derived one adopts, the receiver, the handler's result promise. */
  dynThenFinEntryType(): number {
    this.dynThenFinEntryField ??= this.mb.subStructType(
      "%w.dynthen.finEntry",
      [
        { storage: this.proms.promRef(), mutable: false },
        { storage: this.proms.promRef(), mutable: false },
        { storage: this.proms.promRef(), mutable: false },
      ],
      this.frameBaseType(),
    );
    return this.dynThenFinEntryField;
  },

  /** %w.dynthen.go(recv, args, mode) → the derived promise, boxed. `recv`
   * is a PROMISE box (the call site tested it); `args` the evaluated
   * argument vector (missing handlers are undefined, extras ignored). */
  dynThenGoFn(loc: SrcLoc): number {
    if (this.dynThenGoField !== null) return this.dynThenGoField;
    const dynT = this.dyn.dynT();
    const dynRef = this.dyn.dynRef();
    const arrRef = this.dyn.arrRef();
    const promT = this.proms.promT;
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef, arrRef, I32], [dynRef]), "%w.dynthen.go");
    this.dynThenGoField = idx;
    // `.finally`'s handler result fulfils a fresh promise (rx's
    // PromiseResolve) — a thenable object there meets settle's refusal.
    this.needSettleAdopt();
    const entryT = this.dynThenEntryType();
    const rx = this.dynThenRxFn(loc);
    const c = new Code();
    const RECV = 0, ARGS = 1, MODE = 2, SRC = 3, DST = 4, N = 5, A0 = 6, A1 = 7;
    c.localGet(RECV);
    c.structGet(dynT, DYN_REF);
    c.refCast(promT);
    c.localSet(SRC);
    this.dyn.arrLen(c, (x) => x.localGet(ARGS));
    c.localSet(N);
    for (const [i, local] of [A0, A1].entries()) {
      c.localGet(N);
      c.i32Const(i);
      c.i32GtS();
      c.ifResult(dynRef);
      this.dyn.arrOwn(c, (x) => x.localGet(ARGS), (x) => x.i32Const(i), "arg");
      c.else_();
      c.globalGet(this.dyn.undefinedGlobal());
      c.end();
      c.localSet(local);
    }
    // `.catch(onR)` is `.then(undefined, onR)`.
    c.localGet(MODE);
    c.i32Const(DYNTHEN_CATCH);
    c.i32Eq();
    c.ifVoid();
    c.localGet(A0);
    c.localSet(A1);
    c.globalGet(this.dyn.undefinedGlobal());
    c.localSet(A0);
    c.end();
    c.call(this.proms.mint());
    c.localSet(DST);
    c.localGet(SRC);
    this.pushReactionClosure(c, rx);
    c.localGet(DST);
    c.localGet(SRC);
    c.localGet(A0);
    c.localGet(A1);
    c.localGet(MODE);
    c.structNew(entryT);
    c.call(this.proms.subscribeHandled());
    this.pushBoxedPromise(c, () => c.localGet(DST));
    this.mb.setBody(idx, [this.proms.promRef(), this.proms.promRef(), I32, dynRef, dynRef], c.bytes());
    return idx;
  },

  /** %w.dynthen.rx — the trio's reaction (see this section's header). */
  dynThenRxFn(loc: SrcLoc): number {
    if (this.dynThenRxField !== null) return this.dynThenRxField;
    const pair = this.resumeClosPair();
    const idx = this.mb.declareFunc(pair.fn, "%w.dynthen.rx");
    this.dynThenRxField = idx;
    const entryT = this.dynThenEntryType();
    const finEntryT = this.dynThenFinEntryType();
    const promT = this.proms.promT;
    const dynT = this.dyn.dynT();
    const dynRef = this.dyn.dynRef();
    const arrRef = this.dyn.arrRef();
    const view = this.dynPromViewFn();
    const resolve = this.dynThenResolveFn(loc);
    const fin = this.dynThenFinFn();
    const c = new Code();
    const E = 2, DST = 3, SRC = 4, F = 5, R = 6, MODE = 7, H = 8, ARGS = 9, RESULT = 10, Q = 11, T = 12;
    c.localGet(1);
    c.refCast(entryT);
    c.localSet(E);
    for (const [field, local] of [[0, DST], [1, SRC], [2, F], [3, R], [4, MODE]] as const) {
      c.localGet(E);
      c.structGet(entryT, field);
      c.localSet(local);
    }
    const isFunc = (local: number): void => {
      c.localGet(local);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
    };
    const newArgs = (): void => {
      c.f64Const(0);
      c.call(this.vecs.newLen(this.dynVecInfo()));
      c.localSet(ARGS);
    };
    // `.finally(onF)`: call it with no arguments, then wait for its result.
    c.localGet(MODE);
    c.i32Const(DYNTHEN_FINALLY);
    c.i32Eq();
    c.ifVoid();
    {
      isFunc(F);
      c.ifVoid();
      newArgs();
      c.localGet(F);
      c.localGet(ARGS);
      this.pushStrLitInto(c, "onFinally");
      c.call(this.dyn.callFn());
      c.localSet(RESULT);
      this.emitRejectFromCellAndReturn(c, DST);
      // PromiseResolve(result): a promise box is itself, any other value a
      // fresh fulfilled promise.
      c.localGet(RESULT);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.PROMISE);
      c.i32Eq();
      c.ifVoid();
      c.localGet(RESULT);
      c.structGet(dynT, DYN_REF);
      c.refCast(promT);
      c.localSet(Q);
      c.else_();
      c.call(this.proms.mint());
      c.localSet(Q);
      c.localGet(Q);
      c.i32Const(EXC_REF);
      c.f64Const(0);
      c.localGet(RESULT);
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.proms.settle());
      c.end();
      c.call(this.proms.mint());
      c.localSet(T);
      c.localGet(Q);
      this.pushReactionClosure(c, fin);
      c.localGet(T);
      c.localGet(SRC);
      c.localGet(Q);
      c.structNew(finEntryT);
      c.call(this.proms.subscribeHandled());
      c.localGet(DST);
      this.pushBoxedPromise(c, () => c.localGet(T));
      c.call(resolve);
      c.return_();
      c.end();
      this.emitSettleFromView(c, DST, SRC);
      c.return_();
    }
    c.end();
    // then / catch: the handler for the receiver's outcome.
    c.localGet(SRC);
    c.structGet(promT, PROM_STATE);
    c.i32Const(1);
    c.i32Eq();
    c.ifResult(dynRef);
    c.localGet(F);
    c.else_();
    c.localGet(R);
    c.end();
    c.localSet(H);
    isFunc(H);
    c.ifVoid();
    newArgs();
    c.localGet(ARGS);
    c.localGet(SRC);
    c.call(view);
    c.call(this.dyn.arrPush());
    c.localGet(H);
    c.localGet(ARGS);
    this.pushStrLitInto(c, "value");
    c.call(this.dyn.callFn());
    c.localSet(RESULT);
    this.emitRejectFromCellAndReturn(c, DST);
    c.localGet(DST);
    c.localGet(RESULT);
    c.call(resolve);
    c.return_();
    c.end();
    // No callable handler: the outcome passes through.
    this.emitSettleFromView(c, DST, SRC);
    this.mb.setBody(
      idx,
      [
        { kind: "ref", nullable: true, typeIndex: entryT },
        this.proms.promRef(),
        this.proms.promRef(),
        dynRef,
        dynRef,
        I32,
        dynRef,
        arrRef,
        dynRef,
        this.proms.promRef(),
        this.proms.promRef(),
      ],
      c.bytes(),
    );
    return idx;
  },

  /** %w.dynthen.resolve(dst, r) — the derived promise's resolve function. */
  dynThenResolveFn(loc: SrcLoc): number {
    if (this.dynThenResolveField !== null) return this.dynThenResolveField;
    const dynT = this.dyn.dynT();
    const dynRef = this.dyn.dynRef();
    const promT = this.proms.promT;
    const idx = this.mb.declareFunc(this.mb.funcType([this.proms.promRef(), dynRef], []), "%w.dynthen.resolve");
    this.dynThenResolveField = idx;
    const adopt = this.dynThenAdoptFn(loc);
    const c = new Code();
    const DST = 0, RV = 1, INNER = 2, M = 3;
    c.localGet(RV);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.PROMISE);
    c.i32Eq();
    c.ifVoid();
    c.localGet(RV);
    c.structGet(dynT, DYN_REF);
    c.refCast(promT);
    c.localSet(INNER);
    // Resolving a promise with itself: Node's TypeError.
    c.localGet(INNER);
    c.call(this.bridgeRootFn()); // unit P: a bridged promise IS its source
    c.localGet(DST);
    c.refEq();
    c.ifVoid();
    this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, "Chaining cycle detected for promise #<Promise>"), null);
    this.emitRejectFromCellAndReturn(c, DST);
    c.end();
    // Adoption: NewPromiseResolveThenableJob (this hop), whose `then`
    // reaction (the copy) settles DST — Node's two extra jobs.
    this.pushReactionClosure(c, adopt);
    c.localGet(DST);
    c.localGet(INNER);
    c.structNew(this.proms.raceEntryT);
    c.call(this.proms.hop());
    c.return_();
    c.end();
    // An object with its own callable `then`: not a promise this tier can
    // adopt — a named run-time refusal, never a silent fulfilment.
    c.localGet(RV);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    this.dyn.objPayload(c, (x) => x.localGet(RV));
    this.pushStrLitInto(c, "then");
    c.call(this.dyn.objGet());
    c.localSet(M);
    c.localGet(M);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(M);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "adopting a non-promise thenable returned from a promise reaction is not supported yet"), "SC1090");
    this.emitRejectFromCellAndReturn(c, DST);
    c.end();
    c.end();
    c.end();
    c.localGet(DST);
    c.i32Const(EXC_REF);
    c.f64Const(0);
    c.localGet(RV);
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.proms.settle());
    this.mb.setBody(idx, [this.proms.promRef(), dynRef], c.bytes());
    return idx;
  },

  /** %w.dynthen.adopt — the adoption job: subscribe the adopted promise,
   * whose copy reaction settles the derived one. */
  dynThenAdoptFn(loc: SrcLoc): number {
    if (this.dynThenAdoptField !== null) return this.dynThenAdoptField;
    const pair = this.resumeClosPair();
    const idx = this.mb.declareFunc(pair.fn, "%w.dynthen.adopt");
    this.dynThenAdoptField = idx;
    const entryT = this.proms.raceEntryT;
    // Boards #177/#182: the trio's own copy reaction, not the shared race
    // "copy" — so a module running the trio (an island then/catch/finally
    // now included) can still hold a typed same-type Promise.race.
    void loc;
    const copy = this.dynCopyRxFn();
    const c = new Code();
    const E = 2;
    c.localGet(1);
    c.refCast(entryT);
    c.localSet(E);
    c.localGet(E);
    c.structGet(entryT, RACEE_SRC);
    this.pushReactionClosure(c, copy);
    c.localGet(E);
    c.call(this.proms.subscribeHandled());
    this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: entryT }], c.bytes());
    return idx;
  },

  /** %w.dynthen.fin — a `.finally` handler's result settled: T takes that
   * result's rejection, or else the receiver's own outcome. */
  dynThenFinFn(): number {
    if (this.dynThenFinField !== null) return this.dynThenFinField;
    const pair = this.resumeClosPair();
    const idx = this.mb.declareFunc(pair.fn, "%w.dynthen.fin");
    this.dynThenFinField = idx;
    const entryT = this.dynThenFinEntryType();
    const promT = this.proms.promT;
    const c = new Code();
    const E = 2, T = 3, SRC = 4, Q = 5;
    c.localGet(1);
    c.refCast(entryT);
    c.localSet(E);
    for (const [field, local] of [[0, T], [1, SRC], [2, Q]] as const) {
      c.localGet(E);
      c.structGet(entryT, field);
      c.localSet(local);
    }
    c.localGet(Q);
    c.structGet(promT, PROM_STATE);
    c.i32Const(2);
    c.i32Eq();
    c.ifVoid();
    c.localGet(T);
    c.localGet(Q);
    c.call(this.proms.settleFrom());
    c.return_();
    c.end();
    this.emitSettleFromView(c, T, SRC);
    this.mb.setBody(
      idx,
      [{ kind: "ref", nullable: true, typeIndex: entryT }, this.proms.promRef(), this.proms.promRef(), this.proms.promRef()],
      c.bytes(),
    );
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    dynThenEntryType: (typeof promiseDynThenPart)["dynThenEntryType"];
    dynThenFinEntryType: (typeof promiseDynThenPart)["dynThenFinEntryType"];
    dynThenGoFn: (typeof promiseDynThenPart)["dynThenGoFn"];
    dynThenRxFn: (typeof promiseDynThenPart)["dynThenRxFn"];
    dynThenResolveFn: (typeof promiseDynThenPart)["dynThenResolveFn"];
    dynThenAdoptFn: (typeof promiseDynThenPart)["dynThenAdoptFn"];
    dynThenFinFn: (typeof promiseDynThenPart)["dynThenFinFn"];
  }
}
