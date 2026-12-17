/* Assembler part: the dyn promise side (INC-27 U4). The gate sampled
 * once after every function is walked (finalizeDynProm), a typed
 * promise's payload converted to dyn once and cached
 * (%w.dynprom.view), and the readers and copy reaction built over it.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, typeKey } from "../../../../ir/nodes.js";
import { DK } from "../../dynb/layout.js";
import { PROM_CONV, PROM_DYNVIEW, PROM_F64, PROM_KIND, PROM_PRE, PROM_REF, PROM_STATE, RACEE_DST, RACEE_SRC } from "../../promisesb/fields.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { EXC_F64, EXC_BOOL, EXC_STR, EXC_REF, EXC_OBJ, ANY_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseDynViewPart = {
  markDynPromGate(): void {
    if (this.dynPromGateSampled && !this.dynPromGateValue) {
      throw new Error("wasm emitter bug: a typed promise was boxed into dyn after the module's dyn promise gate was sampled");
    }
    this.dynPromGate = true;
  },

  /** Register a reader whose body finalizeDynProm chooses: `bytes` (built
   * at the request, today's instructions) unless the module is gated and
   * `gated()` returns a replacement. */
  deferDynPromBody(
    idx: number,
    locals: ValType[],
    bytes: Uint8Array,
    gated: () => { locals: ValType[]; bytes: Uint8Array } | null,
  ): void {
    if (this.dynPromGateSampled) {
      throw new Error("wasm emitter bug: a dyn promise reader was requested after finalizeDynProm");
    }
    this.dynPromDeferred.push({ idx, locals, bytes, gated });
  },

  /** How a typed promise's fulfilment converts: 0 for the payload's own
   * tag (numbers, booleans, strings, void), k >= 1 for a registered
   * composite converter (array, record, union — whose payload is a typed
   * struct the tag cannot read). Null refuses: every other inner type. */
  dynPromConvFor(inner: IrType, loc: SrcLoc | undefined): number | null {
    switch (inner.kind) {
      case "f64":
      case "bool":
      case "string":
      case "void":
        return 0;
      case "array":
      case "record":
      case "union": {
        const key = typeKey(inner);
        const hit = this.dynPromConvByKey.get(key);
        if (hit !== undefined) return hit;
        if (this.mapType(inner, loc) === null) return null;
        if (this.dynFromHelper(inner, loc) === null) return null;
        this.dynPromConvTypes.push(inner);
        const k = this.dynPromConvTypes.length;
        this.dynPromConvByKey.set(key, k);
        return k;
      }
      default:
        return null;
    }
  },

  /** Samples the gate and sets every deferred reader's body (see this
   * section's header). Runs once, after every function has been walked. */
  finalizeDynProm(): void {
    this.dynPromGateSampled = true;
    this.dynPromGateValue = this.dynPromGate;
    const gated = this.dynPromGateValue;
    if (gated) this.proms.appendDynPromFields();
    // Boards #176/#177/#182/#184: settle adopts a PROMISE box (and refuses
    // a thenable object by name) wherever a dyn value can be a fulfilment.
    if (gated || this.settleAdoptNeeded) this.adoptInSettle(gated);
    // Unit P: a module with a `Promise<any[]>` bridge settles its static
    // promises from settle's epilogue and routes attaches to a bridged
    // promise through subscribe's prologue (bridgeSettledFn, bridgeAttachFn).
    if (this.bridgeSettledField !== null) {
      const ep = new Code();
      ep.localGet(0);
      ep.call(this.bridgeSettledField);
      if (!this.proms.appendSettleEpilog(ep.bytes())) {
        throw new Error("wasm emitter bug: a Promise<any[]> bridge was emitted but settle was never built");
      }
      const sp = new Code();
      sp.localGet(0);
      sp.call(this.bridgeAttachFn());
      sp.localSet(0);
      // A module may bridge without ever subscribing to anything (nothing
      // then attaches to a bridged promise, so there is nothing to route).
      if (this.proms.subscribeBuilt()) {
        if (!this.proms.prependSubscribeProlog(sp.bytes())) throw new Error("wasm emitter bug: subscribe prologue refused");
      }
    }
    this.finalizeBridgeRoot();
    for (const d of this.dynPromDeferred) {
      const g = gated ? d.gated() : null;
      if (g !== null) this.mb.setBody(d.idx, g.locals, g.bytes);
      else this.mb.setBody(d.idx, d.locals, d.bytes);
    }
    if (this.dynPromViewField !== null) {
      if (!gated) throw new Error("wasm emitter bug: the dyn promise view was requested in an ungated module");
      this.buildDynPromView();
    }
  },

  /** %w.dynprom.view(p) → the settled value of `p` as ONE dyn value (its
   * body is built at finalizeDynProm, when every converter is known). */
  dynPromViewFn(): number {
    if (this.dynPromViewField !== null) return this.dynPromViewField;
    this.markDynPromGate();
    this.dynPromViewField = this.mb.declareFunc(
      this.mb.funcType([this.proms.promRef()], [this.dyn.dynRef()]),
      "%w.dynprom.view",
    );
    return this.dynPromViewField;
  },

  /** The runtime-tag route: a promise payload (kind, f64, ref, pre) as a
   * dyn value — caughtToDyn's ladder, plus void (no payload) as
   * undefined. Leaves one dyn ref on the stack. */
  emitPromPayloadToDyn(c: Code, P: number, K: number, R: number): void {
    const exc = this.exc();
    const promT = this.proms.promT;
    const dynRef = this.dyn.dynRef();
    const kindIs = (tag: number): void => {
      c.localGet(K);
      c.i32Const(tag);
      c.i32Eq();
    };
    kindIs(EXC_F64);
    c.ifResult(dynRef);
    this.dyn.boxNum(c, (x) => {
      x.localGet(P);
      x.structGet(promT, PROM_F64);
    });
    c.else_();
    kindIs(EXC_BOOL);
    c.ifResult(dynRef);
    this.dyn.boxBool(c, (x) => {
      x.localGet(P);
      x.structGet(promT, PROM_F64);
      x.f64Const(0);
      x.f64Ne();
    });
    c.else_();
    kindIs(EXC_STR);
    c.ifResult(dynRef);
    this.dyn.boxStr(c, (x) => {
      x.localGet(R);
      emitFlatCast(x, this.strType);
    });
    c.else_();
    kindIs(EXC_OBJ);
    c.ifResult(I32);
    c.localGet(P);
    c.structGet(promT, PROM_PRE);
    this.emitErrIntervalTest(c);
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifResult(dynRef);
    c.localGet(R);
    c.refCast(exc.errT);
    c.call(this.dyn.fromError());
    c.else_();
    // No payload (a void fulfilment) answers undefined.
    c.localGet(R);
    c.refIsNull();
    c.ifResult(dynRef);
    c.globalGet(this.dyn.undefinedGlobal());
    c.else_();
    // Already dyn (a dyn or island promise, the trio's own promises).
    c.localGet(R);
    c.refTest(this.dyn.dynT());
    c.ifResult(dynRef);
    c.localGet(R);
    c.refCast(this.dyn.dynT());
    c.else_();
    // A thrown typed value: its dynamic form, made now (thrown-lift.ts).
    this.emitThrownLift(c, (x) => x.localGet(K), (x) => x.localGet(R), (x) => {
      x.localGet(P);
      x.structGet(promT, PROM_PRE);
    });
    c.end();
    c.end();
    c.end();
    c.end();
    c.end();
    c.end();
  },

  buildDynPromView(): void {
    const idx = this.dynPromViewField!;
    const promT = this.proms.promT;
    const dynT = this.dyn.dynT();
    const dynRef = this.dyn.dynRef();
    const c = new Code();
    const P = 0, V = 1, K = 2, R = 3;
    c.localGet(P);
    c.structGet(promT, PROM_DYNVIEW);
    c.localSet(R);
    c.localGet(R);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(R);
    c.refCast(dynT);
    c.return_();
    c.end();
    c.localGet(P);
    c.structGet(promT, PROM_KIND);
    c.localSet(K);
    c.localGet(P);
    c.structGet(promT, PROM_REF);
    c.localSet(R);
    if (this.dynPromConvTypes.length > 0) {
      // A FULFILLED composite converts by its registered converter; a
      // rejection is always the exception encoding (the tag route).
      c.localGet(P);
      c.structGet(promT, PROM_STATE);
      c.i32Const(1);
      c.i32Eq();
      c.localGet(P);
      c.structGet(promT, PROM_CONV);
      c.i32Const(0);
      c.i32Ne();
      c.i32And();
      c.ifResult(dynRef);
      c.localGet(P);
      c.structGet(promT, PROM_CONV);
      c.localGet(P);
      c.call(this.dynPromConvFn());
      c.else_();
      this.emitPromPayloadToDyn(c, P, K, R);
      c.end();
    } else {
      this.emitPromPayloadToDyn(c, P, K, R);
    }
    c.localSet(V);
    c.localGet(P);
    c.localGet(V);
    c.structSet(promT, PROM_DYNVIEW);
    c.localGet(V);
    this.mb.setBody(idx, [dynRef, I32, ANY_REF], c.bytes());
  },

  /** %w.dynprom.conv(k, p) → converter k applied to p's fulfilment: the
   * static payload read (emitSettledPayload) then the static→dyn walker
   * (dynFromHelper) for the k-th registered composite type. */
  dynPromConvFn(): number {
    if (this.dynPromConvField !== null) return this.dynPromConvField;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([I32, this.proms.promRef()], [dynRef]), "%w.dynprom.conv");
    this.dynPromConvField = idx;
    const c = new Code();
    const K = 0, P = 1;
    let open = 0;
    for (const [i, t] of this.dynPromConvTypes.entries()) {
      c.localGet(K);
      c.i32Const(i + 1);
      c.i32Eq();
      c.ifResult(dynRef);
      const walker = this.dynFromHelper(t, undefined);
      if (walker === null || !this.emitSettledPayload(c, t, () => c.localGet(P), "dynFrom:promise:adapt", undefined)) {
        throw new Error("wasm emitter bug: a registered dyn promise converter lost its representation");
      }
      c.call(walker);
      c.else_();
      open++;
    }
    // A converter id nothing registered: a corrupted promise, loud.
    c.unreachable();
    for (let i = 0; i < open; i++) c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** The shared "copy" reaction's gated body: a module that boxes typed
   * promises into dyn has the import spine's bridge copies convert the
   * fulfilment to its dyn view (the trio and a dyn race use their own
   * %w.dynprom.copyRx since boards #177/#182) — the destination is
   * always a dyn-shaped promise there. A typed same-type Promise.race
   * ALSO sharing that reaction in such a module would need the raw copy;
   * the two cannot share one body, so that module refuses by name.
   * Null keeps the raw copy (race-only use). */
  buildCopyRxGated(): { locals: ValType[]; bytes: Uint8Array } | null {
    if (!this.copyBridgeUsed) return null;
    if (this.copyRaceLoc !== null) {
      this.refuse("dynFrom:promise:race-copy", this.copyRaceLoc);
      return null;
    }
    // The read is kept for its side effect: the promT getter registers the promise
    // struct type on first use, and dropping it could reorder the module's type indices.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const promT = this.proms.promT;
    const entryT = this.proms.raceEntryT;
    const c = new Code();
    const E = 2, DST = 3, SRC = 4;
    c.localGet(1);
    c.refCast(entryT);
    c.localSet(E);
    c.localGet(E);
    c.structGet(entryT, RACEE_DST);
    c.localSet(DST);
    c.localGet(E);
    c.structGet(entryT, RACEE_SRC);
    c.localSet(SRC);
    this.emitSettleFromView(c, DST, SRC);
    return {
      locals: [{ kind: "ref", nullable: true, typeIndex: entryT }, this.proms.promRef(), this.proms.promRef()],
      bytes: c.bytes(),
    };
  },

  /** Settle DST with SRC's outcome, a fulfilment as SRC's dyn view (so the
   * destination always holds a dyn-shaped payload), a rejection raw. */
  emitSettleFromView(c: Code, DST: number, SRC: number): void {
    const promT = this.proms.promT;
    c.localGet(SRC);
    c.structGet(promT, PROM_STATE);
    c.i32Const(1);
    c.i32Eq();
    c.ifVoid();
    c.localGet(DST);
    c.i32Const(EXC_REF);
    c.f64Const(0);
    c.localGet(SRC);
    c.call(this.dynPromViewFn());
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.proms.settle());
    c.else_();
    c.localGet(DST);
    c.localGet(SRC);
    c.call(this.proms.settleFrom());
    c.end();
  },

  /** The handler threw: DST takes the exception cell as its rejection and
   * the cell is cleared (a reaction has no enclosing try). Returns. */
  emitRejectFromCellAndReturn(c: Code, DST: number): void {
    const exc = this.exc();
    c.globalGet(exc.kindG);
    c.ifVoid();
    c.localGet(DST);
    c.globalGet(exc.kindG);
    c.globalGet(exc.f64G);
    c.globalGet(exc.refG);
    c.globalGet(exc.preG);
    c.i32Const(2);
    c.call(this.proms.settle());
    this.emitCellClearInto(c);
    c.return_();
    c.end();
  },

  pushBoxedPromise(c: Code, push: () => void): void {
    c.i32Const(DK.PROMISE);
    c.f64Const(0);
    push();
    c.structNew(this.dyn.dynT());
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    markDynPromGate: (typeof promiseDynViewPart)["markDynPromGate"];
    deferDynPromBody: (typeof promiseDynViewPart)["deferDynPromBody"];
    dynPromConvFor: (typeof promiseDynViewPart)["dynPromConvFor"];
    finalizeDynProm: (typeof promiseDynViewPart)["finalizeDynProm"];
    dynPromViewFn: (typeof promiseDynViewPart)["dynPromViewFn"];
    emitPromPayloadToDyn: (typeof promiseDynViewPart)["emitPromPayloadToDyn"];
    buildDynPromView: (typeof promiseDynViewPart)["buildDynPromView"];
    dynPromConvFn: (typeof promiseDynViewPart)["dynPromConvFn"];
    buildCopyRxGated: (typeof promiseDynViewPart)["buildCopyRxGated"];
    emitSettleFromView: (typeof promiseDynViewPart)["emitSettleFromView"];
    emitRejectFromCellAndReturn: (typeof promiseDynViewPart)["emitRejectFromCellAndReturn"];
    pushBoxedPromise: (typeof promiseDynViewPart)["pushBoxedPromise"];
  }
}
