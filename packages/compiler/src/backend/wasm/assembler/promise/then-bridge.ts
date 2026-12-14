/* Assembler part: the import bridge's promise machinery (increment 21,
 * stage C). The `then` reaction's frame and function (run a handler,
 * then settle a destination promise with its result), and the forced
 * "copy" race reaction it reuses.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type SrcLoc, JSVAL } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { PROM_REF, PROM_STATE } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import type { ValType } from "../../module.js";
import { EXC_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseThenBridgePart = {
  /** `%w.then.entry` — a `then` reaction's frame: the destination promise
   * `.then()` itself minted, the SOURCE promise being awaited (the same
   * shape as raceEntryT's pair, but a `then` reaction ALSO needs the
   * handler closure the race/all reactions never carry — no user code
   * runs inside THEIR reactions). */
  thenEntryType(): number {
    this.thenEntryField ??= this.mb.subStructType(
      "%w.then.entry",
      [
        { storage: this.proms.promRef(), mutable: false },
        { storage: this.proms.promRef(), mutable: false },
        { storage: this.dyn.dynRef(), mutable: false },
      ],
      this.frameBaseType(),
    );
    return this.thenEntryField;
  },

  /** The `then` reaction (see the header above): on a REJECTED source,
   * pass the rejection through unchanged (our modeled shape is always
   * `.then(onFulfilled)` — one handler, fulfillment only, exactly what
   * the import bridge's `Promise.resolve().then(builder)` is). On
   * FULFILLED, call the handler with the settled value (JS arity: extra
   * arguments a shorter-signature closure declares ride the vector and
   * are simply never read — dyn.callFn()'s own contract) and either
   * settle the destination directly (a plain value) or ADOPT (the
   * handler itself returned a thenable — the async import builder's own
   * shape when it awaits its module's %init: calling it always returns a
   * jsval-boxed `promise<jsval>`, per its FUNC thunk's dynFromHelper
   * return-conversion, increment 21 stage C). A handler throw is caught
   * here (never propagated through the microtask drain loop, which has
   * no enclosing try of its own) and rejects the destination instead —
   * the same "reject my own promise" shape `%async.reject` gives an
   * async function's implicit top-level catch. */
  thenReactionFn(loc: SrcLoc): number {
    if (this.thenReactionField !== null) return this.thenReactionField;
    const pair = this.resumeClosPair();
    const idx = this.mb.declareFunc(pair.fn, "%w.async.thenRx");
    this.thenReactionField = idx;
    // The spine's handler result (an imported module's namespace object)
    // fulfils DST through settle: a namespace exporting a callable `then`
    // is a thenable Node adopts, so settle's prologue must see it and
    // refuse by name rather than fulfil with the namespace.
    this.needSettleAdopt();
    // INC-27 U4: built HERE, where it is requested (so every helper it
    // needs is interned in the order it always was), but SET at
    // finalizeDynProm: a module that boxes a typed promise into dyn gets
    // the converting body (the settled value read through its dyn view,
    // a rejected source passed through), every other module this body.
    const ungated = this.buildThenRxBody(loc, false);
    this.deferDynPromBody(idx, ungated.locals, ungated.bytes, () => this.buildThenRxBody(loc, true));
    return idx;
  },

  /** thenReactionFn's body. `gated` is the module-level fact
   * finalizeDynProm samples: when true, SRC may be a promise whose payload
   * is NOT dyn-shaped (a typed promise boxed into dyn and handed to an
   * island `.then`), so the value is read through %w.dynprom.view, and a
   * REJECTED source is passed through to DST (its payload is the
   * exception encoding whatever the inner type) instead of trapping. */
  buildThenRxBody(loc: SrcLoc, gated: boolean): { locals: ValType[]; bytes: Uint8Array } {
    const entryT = this.thenEntryType();
    const promT = this.proms.promT;
    const dynT = this.dyn.dynT();
    const dynRef = this.dyn.dynRef();
    const c = new Code();
    const E = 2, DST = 3, SRC = 4, HANDLER = 5, VAL = 6, ARGS = 7, RESULT = 8, INNER = 9;
    c.localGet(1);
    c.refCast(entryT);
    c.localSet(E);
    c.localGet(E);
    c.structGet(entryT, 0);
    c.localSet(DST);
    c.localGet(E);
    c.structGet(entryT, 1);
    c.localSet(SRC);
    c.localGet(E);
    c.structGet(entryT, 2);
    c.localSet(HANDLER);
    // SRC is ALWAYS fulfilled here, by construction, not merely in
    // practice: the ONLY producer that ever reaches a `then` reaction's
    // SRC slot is `jsOp:callMethod("resolve")` (this file's own arm,
    // above), which unconditionally settles FULFILLED with undefined —
    // there is no rejection handler in the modeled shape (one handler,
    // fulfillment only, exactly `Promise.resolve().then(builder)`) for
    // the same reason: nothing here can ever produce one. Loud trap
    // instead of an untested `settleFrom` pass-through — verified dead
    // by disabling it and re-running the full ten-program differential
    // (unchanged) rather than assumed; a future producer that CAN
    // reject here must re-add the branch under a program that actually
    // exercises it, not restore this comment's old code unverified.
    // (INC-27 U4: in a module that boxes typed promises into dyn, a user's
    // rejected promise CAN reach here — the gated body passes it through.)
    c.localGet(SRC);
    c.structGet(promT, PROM_STATE);
    c.i32Const(1);
    c.i32Ne();
    c.ifVoid();
    if (gated) {
      c.localGet(DST);
      c.localGet(SRC);
      c.call(this.proms.settleFrom());
      c.return_();
    } else {
      c.unreachable();
    }
    c.end();
    // Fulfilled: the payload is ALWAYS a dyn ref (jsval-shaped promises
    // only — the only kind this arm ever subscribes to) unless the module
    // boxes typed promises into dyn, when the dyn view converts it.
    c.localGet(SRC);
    if (gated) {
      c.call(this.dynPromViewFn());
    } else {
      c.structGet(promT, PROM_REF);
      c.refCast(dynT);
    }
    c.localSet(VAL);
    c.f64Const(0);
    c.call(this.vecs.newLen(this.dynVecInfo()));
    c.localSet(ARGS);
    c.localGet(ARGS);
    c.localGet(VAL);
    c.call(this.dyn.arrPush());
    c.localGet(HANDLER);
    c.localGet(ARGS);
    this.pushStrLitInto(c, "value");
    c.call(this.dyn.callFn());
    c.localSet(RESULT);
    // The handler threw: absorb it as DST's rejection (never propagate —
    // there is no enclosing try inside the microtask drain loop) and
    // clear the cell so nothing downstream re-observes it. Exercised by
    // 2685 (a SYNCHRONOUS imported module's %init throwing at the
    // builder call itself — verified load-bearing by disabling this
    // branch and watching 2685 stop mid-output and trap instead of
    // printing Node's "caught Error: boom").
    c.globalGet(this.exc().kindG);
    c.ifVoid();
    c.localGet(DST);
    c.globalGet(this.exc().kindG);
    c.globalGet(this.exc().f64G);
    c.globalGet(this.exc().refG);
    c.globalGet(this.exc().preG);
    c.i32Const(2);
    c.call(this.proms.settle());
    this.emitCellClearInto(c);
    c.return_();
    c.end();
    // The handler's return is itself a thenable (DK.PROMISE): adopt —
    // subscribe DST to settle when it does, rather than nesting it.
    // Strongly load-bearing (verified by disabling it: five of the ten
    // TLA/import claims below immediately diverge from Node) — every
    // ASYNC builder (any imported module reached through a TLA-bearing
    // chain) returns a jsval-boxed `promise<jsval>` from its OWN await
    // on %init, per the dynFromHelper "promise" arm's jsval case above.
    c.localGet(RESULT);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.PROMISE);
    c.i32Eq();
    c.ifVoid();
    c.localGet(RESULT);
    c.structGet(dynT, DYN_REF);
    c.refCast(promT);
    c.localSet(INNER);
    c.localGet(INNER);
    this.pushReactionClosure(c, this.raceReactionForCopy(loc));
    c.localGet(DST);
    c.localGet(INNER);
    c.structNew(this.proms.raceEntryT);
    c.call(this.proms.subscribeHandled());
    c.return_();
    c.end();
    // A plain value: fulfill DST with it directly.
    c.localGet(DST);
    c.i32Const(EXC_REF);
    c.f64Const(0);
    c.localGet(RESULT);
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.proms.settle());
    return {
      locals: [
        { kind: "ref", nullable: true, typeIndex: entryT },
        this.proms.promRef(),
        this.proms.promRef(),
        dynRef,
        dynRef,
        this.dyn.arrRef(),
        dynRef,
        this.proms.promRef(),
      ],
      bytes: c.bytes(),
    };
  },

  /** `raceReactionFor(JSVAL, JSVAL, loc)`, forced onto the "copy" key —
   * see this section's header. `loc` only matters on the adapter path,
   * which `typeEquals(JSVAL, JSVAL)` never takes, so the call site's own
   * loc (threaded through, never invented) is safe to pass unread. */
  raceReactionForCopy(loc: SrcLoc): number {
    const rx = this.raceReactionFor(JSVAL, JSVAL, loc, true);
    if (rx === null) throw new Error("emitter bug: the 'copy' race reaction path refused");
    return rx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    thenEntryType: (typeof promiseThenBridgePart)["thenEntryType"];
    thenReactionFn: (typeof promiseThenBridgePart)["thenReactionFn"];
    buildThenRxBody: (typeof promiseThenBridgePart)["buildThenRxBody"];
    raceReactionForCopy: (typeof promiseThenBridgePart)["raceReactionForCopy"];
  }
}
