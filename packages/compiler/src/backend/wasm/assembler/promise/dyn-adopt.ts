/* Assembler part: adopting a promise held in dyn (boards #176 #177 #182
 * #184). Settle's adoption prologue, the import spine it holds fixed,
 * the dyn copy reaction, %w.dynprom.resolve (PromiseResolve) and
 * %w.prom.readDyn.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { bytesProtoLive, pushHasBytesLink } from "../../dynb/bytes-proto.js";
import type { IrExpr } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { PROM_KIND, PROM_REF, PROM_STATE, RACEE_DST, RACEE_SRC } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { EXC_REF, PROM_KIND_ADOPTING, ANY_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseDynAdoptPart = {
  needSettleAdopt(): void {
    if (this.dynPromGateSampled) {
      throw new Error("wasm emitter bug: a dyn fulfilment site was walked after the module's dyn promise gate was sampled");
    }
    this.settleAdoptNeeded = true;
  },

  /** The import spine's `then` (see this section's header): `jsOp
   * callMethod then` over `jsOp callMethod resolve(globalGet "Promise")`
   * with exactly one handler. User code never produces that receiver — a
   * user-visible `Promise.resolve(...)` lowers to the static intrinsic
   * (lowering/calls/call-method.ts), which is what makes the shape match exact. Keep in
   * step with lowering/island/dynamic-import.ts's lowerOwnModuleImport. */
  isImportSpineThen(e: IrExpr): boolean {
    if (e.kind !== "jsOp" || e.op !== "callMethod" || e.name !== "then" || e.args.length !== 2) return false;
    return this.isImportSpineResolve(e.args[0]!);
  },

  isImportSpineResolve(e: IrExpr): boolean {
    if (e.kind !== "jsOp" || e.op !== "callMethod" || e.name !== "resolve" || e.args.length !== 1) return false;
    const recv = e.args[0]!;
    return recv.kind === "jsOp" && recv.op === "globalGet" && recv.name === "Promise";
  },

  /** Settle's adoption prologue (see this section's header, path 1). Set
   * at finalizeDynProm, after every function has been walked, in a module
   * where some site can fulfil a promise with a dyn value. The prologue
   * runs on a FULFILMENT (state 1) whose payload is a ref (EXC_REF) of a
   * promise still PENDING — a resolve JS ignores (`res(1); res(p)`, a
   * resolve after a reject) stores nothing and adopts nothing — and hands
   * the payload to %w.dynprom.settleAdopt, returning early when it took
   * the settle over. Every tier site that holds a PROMISE box adopts it
   * before calling settle (thenRx, the trio), so the prologue never meets
   * a fulfilment that should legitimately store a box: JS cannot fulfil a
   * promise with a thenable. */
  adoptInSettle(gated: boolean): void {
    if (!this.proms.settleBuilt()) return;
    const dynT = this.dyn.dynT();
    const promT = this.proms.promT;
    const entryT = this.proms.raceEntryT;
    const entryLocal: ValType = { kind: "ref", nullable: true, typeIndex: entryT };
    const pair = this.resumeClosPair();
    // %w.dynprom.adoptRx — the adopted promise settled: DST takes its
    // outcome. In a gated module the adopted promise may be a typed one,
    // so a fulfilment crosses as its dyn view (DST is dyn-shaped: it was
    // being fulfilled with a dyn value); a rejection always copies raw.
    const adoptRx = this.mb.declareFunc(pair.fn, "%w.dynprom.adoptRx");
    {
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
      // The adoption's own settle: lift DST's already-resolved mark (see
      // PROM_KIND_ADOPTING) so settle takes it.
      c.localGet(DST);
      c.i32Const(0);
      c.structSet(promT, PROM_KIND);
      if (gated) {
        this.emitSettleFromView(c, DST, SRC);
      } else {
        c.localGet(DST);
        c.localGet(SRC);
        c.call(this.proms.settleFrom());
      }
      this.mb.setBody(adoptRx, [entryLocal, this.proms.promRef(), this.proms.promRef()], c.bytes());
    }
    // %w.dynprom.adoptJob — NewPromiseResolveThenableJob: the adopted
    // promise's `then` (a handled subscription — adopting observes a
    // rejection, as `then` does in JS).
    const adoptJob = this.mb.declareFunc(pair.fn, "%w.dynprom.adoptJob");
    {
      const c = new Code();
      const E = 2;
      c.localGet(1);
      c.refCast(entryT);
      c.localSet(E);
      c.localGet(E);
      c.structGet(entryT, RACEE_SRC);
      this.pushReactionClosure(c, adoptRx);
      c.localGet(E);
      c.call(this.proms.subscribeHandled());
      this.mb.setBody(adoptJob, [entryLocal], c.bytes());
    }
    // %w.dynprom.settleAdopt(p, ref) → 1 when it took the settle over.
    const settleAdopt = this.mb.declareFunc(this.mb.funcType([this.proms.promRef(), ANY_REF], [I32]), "%w.dynprom.settleAdopt");
    {
      const c = new Code();
      const P = 0, REF = 1, V = 2, INNER = 3, M = 4;
      c.localGet(REF);
      c.refTest(dynT);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(REF);
      c.refCast(dynT);
      c.localSet(V);
      // A PROMISE box: adopt it.
      c.localGet(V);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.PROMISE);
      c.i32Eq();
      c.ifVoid();
      c.localGet(V);
      c.structGet(dynT, DYN_REF);
      c.refCast(promT);
      c.localSet(INNER);
      // Resolving a promise with itself: Node's TypeError, as a rejection.
      c.localGet(INNER);
      if (this.bridgeSettledField !== null) c.call(this.bridgeRootFn()); // unit P: a bridged promise IS its source
      c.localGet(P);
      c.refEq();
      c.ifVoid();
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, "Chaining cycle detected for promise #<Promise>"), null);
      c.localGet(P);
      c.globalGet(this.exc().kindG);
      c.globalGet(this.exc().f64G);
      c.globalGet(this.exc().refG);
      c.globalGet(this.exc().preG);
      c.i32Const(2);
      c.call(this.proms.settle());
      this.emitCellClearInto(c);
      c.i32Const(1);
      c.return_();
      c.end();
      // ECMA-262's [[AlreadyResolved]]: from here on P is resolved (to
      // INNER) though still pending — every later resolve or reject of P
      // is ignored (settle's prologue tests the mark), and only adoptRx's
      // settle lands. The mark rides PROM_KIND, unread while P is pending.
      c.localGet(P);
      c.i32Const(PROM_KIND_ADOPTING);
      c.structSet(promT, PROM_KIND);
      this.pushReactionClosure(c, adoptJob);
      c.localGet(P);
      c.localGet(INNER);
      c.structNew(entryT);
      c.call(this.proms.hop());
      c.i32Const(1);
      c.return_();
      c.end();
      // Any other object-kind value (an object, a function, an array, a
      // byte array) whose `then` is callable: a thenable this tier does
      // not adopt — a named run-time refusal, never a silent fulfilment.
      // Primitives are never thenables (IsObject fails). A HANDLE (a net /
      // http / tls / dgram / child-process object) is never asked: none of
      // Node's has a `then`, and a handle's keyed get fences unmodeled
      // names by setting the exception cell.
      for (const [i, k] of [DK.OBJ, DK.FUNC, DK.ARR, DK.BYTES].entries()) {
        c.localGet(V);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(k);
        c.i32Eq();
        if (i > 0) c.i32Or();
      }
      if (bytesProtoLive(this.dyn)) {
        // A typed array has a `then` only from a replaced prototype (GH #914).
        pushHasBytesLink(this.dyn, c, V);
        c.i32Or();
      }
      c.ifVoid();
      c.localGet(V);
      this.pushStrLitInto(c, "then");
      c.i32Const(0);
      c.call(this.dyn.keyGet());
      c.localSet(M);
      // Reading `then` threw (never expected for these kinds; kept so the
      // probe can never leave the exception cell set): ECMA-262 rejects
      // the promise with the thrown value — and P is resolved.
      c.globalGet(this.exc().kindG);
      c.ifVoid();
      c.localGet(P);
      c.globalGet(this.exc().kindG);
      c.globalGet(this.exc().f64G);
      c.globalGet(this.exc().refG);
      c.globalGet(this.exc().preG);
      c.i32Const(2);
      c.call(this.proms.settle());
      this.emitCellClearInto(c);
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "resolving a promise with a non-promise thenable is not supported yet"), "SC1090");
      c.call(this.reportUncaughtHelper());
      c.end();
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(settleAdopt, [this.dyn.dynRef(), this.proms.promRef(), this.dyn.dynRef()], c.bytes());
    }
    // settle(p, kind, f64, ref, pre, state)'s prologue, over its own
    // parameters (no locals).
    const prolog = new Code();
    // A pending promise already resolved to an adopted one: ignore every
    // later resolve and reject (adoptRx lifts the mark for its own).
    prolog.localGet(0);
    prolog.structGet(promT, PROM_STATE);
    prolog.i32Eqz();
    prolog.localGet(0);
    prolog.structGet(promT, PROM_KIND);
    prolog.i32Const(PROM_KIND_ADOPTING);
    prolog.i32Eq();
    prolog.i32And();
    prolog.ifVoid();
    prolog.return_();
    prolog.end();
    prolog.localGet(5);
    prolog.i32Const(1);
    prolog.i32Eq();
    prolog.localGet(1);
    prolog.i32Const(EXC_REF);
    prolog.i32Eq();
    prolog.i32And();
    prolog.localGet(0);
    prolog.structGet(promT, PROM_STATE);
    prolog.i32Eqz();
    prolog.i32And();
    prolog.ifVoid();
    prolog.localGet(0);
    prolog.localGet(3);
    prolog.call(settleAdopt);
    prolog.ifVoid();
    prolog.return_();
    prolog.end();
    prolog.end();
    this.proms.prependSettleProlog(prolog.bytes());
  },

  /** %w.dynprom.copyRx — a reaction (race entry frame) settling DST from
   * SRC where DST is dyn-shaped: the trio's adoption and a dyn
   * Promise.race. Its body is chosen at finalizeDynProm: a raw copy in an
   * ungated module (every promise there is dyn-shaped), the dyn view of a
   * fulfilment in a gated one (SRC may be a typed promise). */
  dynCopyRxFn(): number {
    if (this.dynCopyRxField !== null) return this.dynCopyRxField;
    const pair = this.resumeClosPair();
    const idx = this.mb.declareFunc(pair.fn, "%w.dynprom.copyRx");
    this.dynCopyRxField = idx;
    const entryT = this.proms.raceEntryT;
    const locals: ValType[] = [{ kind: "ref", nullable: true, typeIndex: entryT }, this.proms.promRef(), this.proms.promRef()];
    const E = 2, DST = 3, SRC = 4;
    const body = (gated: boolean): Uint8Array => {
      const c = new Code();
      c.localGet(1);
      c.refCast(entryT);
      c.localSet(E);
      c.localGet(E);
      c.structGet(entryT, RACEE_DST);
      c.localSet(DST);
      c.localGet(E);
      c.structGet(entryT, RACEE_SRC);
      c.localSet(SRC);
      if (gated) {
        this.emitSettleFromView(c, DST, SRC);
      } else {
        c.localGet(DST);
        c.localGet(SRC);
        c.call(this.proms.settleFrom());
      }
      return c.bytes();
    };
    this.deferDynPromBody(idx, locals, body(false), () => ({ locals, bytes: body(true) }));
    return idx;
  },

  /** %w.dynprom.resolve(v) → a promise: ECMA-262 PromiseResolve(%Promise%,
   * v) over a dyn value (path 2). A PROMISE box answers its own promise,
   * unchanged — which may, in a gated module, be a typed one (see
   * %w.prom.readDyn); any other value a fresh promise fulfilled with it
   * through settle (so its adoption prologue sees a thenable object). */
  dynPromResolveFn(): number {
    this.needSettleAdopt();
    if (this.dynPromResolveField !== null) return this.dynPromResolveField;
    const dynT = this.dyn.dynT();
    const promT = this.proms.promT;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], [this.proms.promRef()]), "%w.dynprom.resolve");
    this.dynPromResolveField = idx;
    const c = new Code();
    const V = 0, P = 1;
    c.localGet(V);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.PROMISE);
    c.i32Eq();
    c.ifVoid();
    c.localGet(V);
    c.structGet(dynT, DYN_REF);
    c.refCast(promT);
    c.return_();
    c.end();
    c.call(this.proms.mint());
    c.localSet(P);
    c.localGet(P);
    c.i32Const(EXC_REF);
    c.f64Const(0);
    c.localGet(V);
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.proms.settle());
    c.localGet(P);
    this.mb.setBody(idx, [this.proms.promRef()], c.bytes());
    return idx;
  },

  /** %w.prom.readDyn(p) → p's fulfilment as a dyn value, for a promise
   * read at a jsval/dyn static type (emitSettledPayload). Ungated: the
   * payload IS the dyn ref. Gated: a `Promise<any>` may be a typed promise
   * handed out by %w.dynprom.resolve's identity, so a payload that is not
   * a dyn box converts through %w.dynprom.view. */
  promReadDynFn(): number {
    if (this.promReadDynField !== null) return this.promReadDynField;
    const dynT = this.dyn.dynT();
    const dynRef = this.dyn.dynRef();
    const promT = this.proms.promT;
    const idx = this.mb.declareFunc(this.mb.funcType([this.proms.promRef()], [dynRef]), "%w.prom.readDyn");
    this.promReadDynField = idx;
    const c = new Code();
    c.localGet(0);
    c.structGet(promT, PROM_REF);
    c.refCast(dynT);
    this.deferDynPromBody(idx, [], c.bytes(), () => {
      const g = new Code();
      const P = 0, R = 1;
      g.localGet(P);
      g.structGet(promT, PROM_REF);
      g.localSet(R);
      g.localGet(R);
      g.refTest(dynT);
      g.ifResult(dynRef);
      g.localGet(R);
      g.refCast(dynT);
      g.else_();
      g.localGet(P);
      g.call(this.dynPromViewFn());
      g.end();
      return { locals: [ANY_REF], bytes: g.bytes() };
    });
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    needSettleAdopt: (typeof promiseDynAdoptPart)["needSettleAdopt"];
    isImportSpineThen: (typeof promiseDynAdoptPart)["isImportSpineThen"];
    isImportSpineResolve: (typeof promiseDynAdoptPart)["isImportSpineResolve"];
    adoptInSettle: (typeof promiseDynAdoptPart)["adoptInSettle"];
    dynCopyRxFn: (typeof promiseDynAdoptPart)["dynCopyRxFn"];
    dynPromResolveFn: (typeof promiseDynAdoptPart)["dynPromResolveFn"];
    promReadDynFn: (typeof promiseDynAdoptPart)["promReadDynFn"];
  }
}
