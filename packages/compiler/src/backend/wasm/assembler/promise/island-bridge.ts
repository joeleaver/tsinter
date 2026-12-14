/* Assembler part: island promises bridged to static ones. The
 * `Promise<any[]>` bridge (its settle, attach, root and settled
 * epilogue), the `any[]` exit's refusal, and `jsBridgePromise`.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { PROM_CONV, PROM_OBSERVED, PROM_STATE } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import type { ValType } from "../../module.js";
import { EXC_REF, ANY_HEAP, ANY_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseIslandBridgePart = {
  /** The island → static `any[]` exit's refusal, shared by jsExit's
   * array arm and the `Promise<any[]>` bridge's reaction: the catchable
   * TypeError "expected an array, got <typeof>" (the former
   * C runtime's island-exit text, S009's footing — Node has no boundary
   * here) set into the exception cell from the dyn value in local `d`. The
   * caller unwinds or settles. */
  emitArrExitFail(c: Code, d: number): void {
    // GH #86 review (SEMANTICS.md S122): Node has no boundary here, so the
    // check is tsinter's own — it ENDS the program.
    this.emitFenceFatal(c, (x) => {
      this.pushStrLitInto(x, "expected an array, got ");
      x.localGet(d);
      x.call(this.dyn.typeOf());
      x.call(this.concatHelper());
    }, "SC1100");
  },

  /** %w.jsval.bridgeArrSettle(dst, src) — settle the `Promise<any[]>`
   * bridge's static promise DST from the SETTLED island promise SRC. A
   * rejection copies raw; a fulfilment is read as a dyn value
   * (%w.prom.readDyn — SRC may be a typed promise handed out by
   * %w.dynprom.resolve's identity) and must be an island array, whose
   * vector DST takes BY REFERENCE (S044); any other value rejects DST with
   * emitArrExitFail's TypeError. Called the moment SRC is settled (at the
   * bridge, or from settle's epilogue), so DST's waiters reach the queue
   * when SRC's own reactions do — Node's position (see bridgeSettledFn). */
  bridgeArrSettleFn(): number {
    if (this.bridgeArrSettleField !== null) return this.bridgeArrSettleField;
    const promRef = this.proms.promRef();
    const idx = this.mb.declareFunc(this.mb.funcType([promRef, promRef], []), "%w.jsval.bridgeArrSettle");
    this.bridgeArrSettleField = idx;
    const promT = this.proms.promT;
    const dynT = this.dyn.dynT();
    const exc = this.exc();
    const settle = this.proms.settle();
    const c = new Code();
    const DST = 0, SRC = 1, V = 2;
    c.localGet(SRC);
    c.structGet(promT, PROM_STATE);
    c.i32Const(2);
    c.i32Eq();
    c.ifVoid();
    c.localGet(DST);
    c.localGet(SRC);
    c.call(this.proms.settleFrom());
    // The source's rejection, not a new one: in Node the static promise IS
    // the source, so only the source's own unhandled report may fire (the
    // caller keeps the pair linked so a later attach here handles it).
    c.localGet(DST);
    c.i32Const(1);
    c.structSet(promT, PROM_OBSERVED);
    c.return_();
    c.end();
    c.localGet(SRC);
    c.call(this.promReadDynFn());
    c.localSet(V);
    c.localGet(V);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.ARR);
    c.i32Eq();
    c.ifVoid();
    c.localGet(DST);
    c.i32Const(EXC_REF);
    c.f64Const(0);
    this.dyn.arrPayload(c, (x) => x.localGet(V));
    c.i32Const(-1);
    c.i32Const(1);
    c.call(settle);
    c.return_();
    c.end();
    this.emitArrExitFail(c, V);
    c.localGet(DST);
    c.globalGet(exc.kindG);
    c.globalGet(exc.f64G);
    c.globalGet(exc.refG);
    c.globalGet(exc.preG);
    c.i32Const(2);
    c.call(settle);
    this.emitCellClearInto(c);
    this.mb.setBody(idx, [this.dyn.dynRef()], c.bytes());
    return idx;
  },

  /** The bridge links: a module-global list of (src, dst, next) nodes,
   * one per `Promise<any[]>` bridge whose static promise is still pending,
   * or was rejected with its source's own reason (kept so a later attach
   * to it marks the source handled). `next` is anyref (the node type
   * cannot name itself outside a rec group); readers cast it back. */
  bridgeList(): { t: number; g: number } {
    if (this.bridgeListT === null || this.bridgeListG === null) {
      const promRef = this.proms.promRef();
      this.bridgeListT = this.mb.structType([
        { storage: promRef, mutable: false },
        { storage: promRef, mutable: false },
        { storage: ANY_REF, mutable: true },
      ]);
      this.bridgeListG = this.mb.addGlobal(ANY_REF, true, (w) => {
        w.u8(0xd0);
        w.sleb(ANY_HEAP);
      });
    }
    return { t: this.bridgeListT, g: this.bridgeListG };
  },

  /** %w.jsval.bridgeAttach(p) → the promise a waiter on `p` parks on —
   * subscribe's prologue in a module with a `Promise<any[]>` bridge
   * (finalizeDynProm prepends it). In Node the bridged static promise IS
   * its island source, so attaching to it is attaching to the source:
   * the source becomes handled (V8 marks a promise handled when a
   * reaction is attached), and a waiter on a PENDING bridged promise is
   * parked on the source itself (repeatedly, for a source that is itself
   * a bridged promise), so static and island waiters share ONE list in
   * attach order; settle's epilogue (bridgeSettledFn) has settled the
   * static promise before any of them runs. Any other promise answers
   * itself. */
  bridgeAttachFn(): number {
    if (this.bridgeAttachField !== null) return this.bridgeAttachField;
    const { t, g } = this.bridgeList();
    const promRef = this.proms.promRef();
    const promT = this.proms.promT;
    const idx = this.mb.declareFunc(this.mb.funcType([promRef], [promRef]), "%w.jsval.bridgeAttach");
    this.bridgeAttachField = idx;
    const nodeRef: ValType = { kind: "ref", nullable: true, typeIndex: t };
    const c = new Code();
    const P = 0, N = 1;
    c.block();
    c.loop();
    c.globalGet(g);
    c.refCastNull(t);
    c.localSet(N);
    c.block();
    c.loop();
    c.localGet(N);
    c.refIsNull();
    c.brIf(3); // no node names P: done
    c.localGet(N);
    c.structGet(t, 1);
    c.localGet(P);
    c.refEq();
    c.ifVoid();
    c.localGet(N);
    c.structGet(t, 0);
    c.i32Const(1);
    c.structSet(promT, PROM_OBSERVED);
    c.localGet(P);
    c.structGet(promT, PROM_STATE);
    c.brIf(4); // a settled bridged promise keeps its waiter
    c.localGet(N);
    c.structGet(t, 0);
    c.localSet(P);
    c.br(3); // rescan for the new P
    c.end();
    c.localGet(N);
    c.structGet(t, 2);
    c.refCastNull(t);
    c.localSet(N);
    c.br(0);
    c.end();
    c.end();
    c.br(0);
    c.end();
    c.end();
    c.localGet(P);
    this.mb.setBody(idx, [nodeRef], c.bytes());
    return idx;
  },

  /** %w.jsval.bridgeRoot(p) → the island promise a bridged static promise
   * stands for (followed through bridges of bridges), else `p` — what the
   * resolve functions' self-resolution check compares, since in Node the
   * bridged promise IS its source: resolving a source with its own bridge
   * is Node's "Chaining cycle detected" TypeError, never two promises
   * waiting on each other forever. Its body is set at finalizeDynProm
   * (finalizeBridgeRoot): the identity in a module with no bridge. */
  bridgeRootFn(): number {
    if (this.bridgeRootField !== null) return this.bridgeRootField;
    const promRef = this.proms.promRef();
    this.bridgeRootField = this.mb.declareFunc(this.mb.funcType([promRef], [promRef]), "%w.jsval.bridgeRoot");
    return this.bridgeRootField;
  },

  finalizeBridgeRoot(): void {
    const idx = this.bridgeRootField;
    if (idx === null) return;
    const c = new Code();
    if (this.bridgeListT === null || this.bridgeListG === null) {
      c.localGet(0);
      this.mb.setBody(idx, [], c.bytes());
      return;
    }
    const t = this.bridgeListT, g = this.bridgeListG;
    const P = 0, N = 1;
    c.block();
    c.loop();
    c.globalGet(g);
    c.refCastNull(t);
    c.localSet(N);
    c.block();
    c.loop();
    c.localGet(N);
    c.refIsNull();
    c.brIf(3);
    c.localGet(N);
    c.structGet(t, 1);
    c.localGet(P);
    c.refEq();
    c.ifVoid();
    c.localGet(N);
    c.structGet(t, 0);
    c.localSet(P);
    c.br(3);
    c.end();
    c.localGet(N);
    c.structGet(t, 2);
    c.refCastNull(t);
    c.localSet(N);
    c.br(0);
    c.end();
    c.end();
    c.br(0);
    c.end();
    c.end();
    c.localGet(P);
    this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: t }], c.bytes());
  },

  /** %w.jsval.bridgeSettled(p) — settle's epilogue in a module with a
   * pending `Promise<any[]>` bridge (finalizeDynProm appends it): `p` was
   * pending and is now settled, so every bridge whose source is `p`
   * settles its static promise NOW, before any microtask runs, and leaves
   * the list unless the source rejected (that link stays, see bridgeList). The static promise's waiters were parked on `p` itself
   * (bridgeRedirectFn), so settle has just queued them with `p`'s island
   * waiters in one attach order — Node's. A waiter attached after this
   * point meets a settled promise and lands at the tail when it attaches,
   * as in Node. */
  bridgeSettledFn(): number {
    if (this.bridgeSettledField !== null) return this.bridgeSettledField;
    const { t, g } = this.bridgeList();
    const idx = this.mb.declareFunc(this.mb.funcType([this.proms.promRef()], []), "%w.jsval.bridgeSettled");
    this.bridgeSettledField = idx;
    const nodeRef: ValType = { kind: "ref", nullable: true, typeIndex: t };
    const c = new Code();
    const P = 0, N = 1, PREV = 2, NEXT = 3;
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    c.return_();
    c.end();
    c.globalGet(g);
    c.refCast(t);
    c.localSet(N);
    c.block();
    c.loop();
    c.localGet(N);
    c.refIsNull();
    c.brIf(1);
    c.localGet(N);
    c.structGet(t, 2);
    c.refCastNull(t);
    c.localSet(NEXT);
    c.localGet(N);
    c.structGet(t, 0);
    c.localGet(P);
    c.refEq();
    c.localGet(N);
    c.structGet(t, 1);
    c.structGet(this.proms.promT, PROM_STATE);
    c.i32Eqz();
    c.i32And();
    c.ifVoid();
    // Settle N's static promise from P.
    c.localGet(N);
    c.structGet(t, 1);
    c.localGet(P);
    c.call(this.bridgeArrSettleFn());
    c.end();
    // A static promise rejected with the source's own reason keeps its
    // node (its later attaches mark the source handled, bridgeAttachFn)
    // and is itself never reported: in Node it IS the source, whose own
    // report stands for both. Every other settled node is unlinked.
    c.localGet(N);
    c.structGet(t, 1);
    c.structGet(this.proms.promT, PROM_STATE);
    c.i32Eqz();
    c.localGet(N);
    c.structGet(t, 0);
    c.structGet(this.proms.promT, PROM_STATE);
    c.i32Const(2);
    c.i32Eq();
    c.i32Or();
    c.ifVoid();
    c.localGet(N);
    c.localSet(PREV);
    c.else_();
    c.localGet(PREV);
    c.refIsNull();
    c.ifVoid();
    c.localGet(NEXT);
    c.globalSet(g);
    c.else_();
    c.localGet(PREV);
    c.localGet(NEXT);
    c.structSet(t, 2);
    c.end();
    c.end();
    c.localGet(NEXT);
    c.localSet(N);
    c.br(0);
    c.end();
    c.end();
    this.mb.setBody(idx, [nodeRef, nodeRef, nodeRef], c.bytes());
    return idx;
  },

  /** Island → static PROMISE bridge.
   *
   * Boards #176/#184: every bridge but the import spine's is ECMA-262
   * PromiseResolve over the dyn value (%w.dynprom.resolve — `await x` of an
   * `any` awaits a promise held in `x` ITSELF, Node's one job; any other
   * value, `await 5` included, awaits a fresh fulfilled promise; a thenable
   * object meets settle's named refusal). Only the import spine
   * (isImportSpineThen) still takes the copying re-wrap the rest of this
   * comment describes — held fixed for board #181.
   *
   * (increment 21 stage C — the design
   * doc's own §6: "close to a re-wrap"). `e.value` is a dyn PROMISE
   * payload (by construction: the ONLY producers reaching this operand —
   * `jsOp:callMethod("resolve"/"then")` and the (out-of-tier)
   * `island.importDyn` libCall — always tag it DK.PROMISE); the result IS
   * `this.proms.promRef()` directly, no dyn box (mapType(promise) is the
   * ONE promise struct regardless of inner type). Only the `jsval`/`dyn`
   * inner arm lands: it re-wraps via `raceReactionFor`'s "copy" path
   * (typeEquals(JSVAL,JSVAL) forces the same-type key) — a promise-of-
   * jsval settling from another promise-of-jsval is a plain field-wise
   * copy of the (kind, f64, ref, pre, state) triple, fulfilment AND
   * rejection alike (a thrown reason is never checked against the
   * fulfilment type). This is the ONLY inner shape the ten TLA/import
   * claims below need — the whole spine hardcodes `inner: JSVAL`
   * (lowering/island/fetch.ts lowerFetchCall, lowering/island/dynamic-import.ts).
   *
   * `array<jsval>` (2633's `Promise<any[]>` shape) landed in unit P: the
   * port of the former C runtime's island-bridge settle, jsval-array arm —
   * Array.isArray-gated, the vector BY REFERENCE (S044), a non-array
   * fulfilment rejecting with the island exit's "expected an array, got
   * <typeof>" (S009's footing) — through %w.jsval.bridgeArrSettle, run
   * the moment the source settles (at the bridge, or from settle's
   * epilogue, %w.jsval.bridgeSettled), so Node's queue order holds. `void` (a `Promise<void>`-typed
   * await through a jsval boundary) stays pulled: no corpus program
   * reaches it (add it back under one: settle the destination with a
   * void payload on fulfilment, copy unread on rejection).
   * Refuses under the stable `expr:jsBridgePromise` aggregate (bucket
   * names are census currency; a fragmented per-shape name would sit
   * where the aggregate should — F12/SB11's precedent). */
  emitJsBridgePromise(e: Extract<IrExpr, { kind: "jsBridgePromise" }>): void {
    const code = this.fn.code;
    if (e.type.kind !== "promise") throw new Error("jsBridgePromise result must be a promise (validator's contract)");
    const inner = e.type.inner;
    if (inner.kind === "array" && inner.elem.kind === "jsval") {
      // Unit P (corpus 2633): a `Promise<any[]>` slot. PromiseResolve
      // over the value (the jsval arm's own first step), then a fresh
      // static promise a reaction settles: a rejection copies, a
      // fulfilment that is an island array hands its vector over BY
      // REFERENCE (S044: the spine aliases, as in Node), anything else
      // rejects with the jsExit array arm's own TypeError (the same
      // emitArrExitFail text). The static promise settles exactly when the
      // source does — at once when it already has, else from settle's
      // epilogue — so no microtask turn is added (SEMANTICS.md S044's
      // unit-P amendment).
      if (this.vecInfoFor(inner, e.loc) === null) {
        code.unreachable();
        return;
      }
      // A static `Promise<any[]>` that crossed into the island (its
      // PROM_CONV is array<jsval>'s converter: island Promise.all's result,
      // a jsMarshal'd promise, a bridge that crossed back) already holds
      // its fulfilment as the vector this slot wants: the bridge answers
      // the promise itself, Node's identity.
      const conv = this.dynPromConvFor(inner, e.loc);
      if (conv === null) {
        code.unreachable();
        return;
      }
      this.markDynPromGate();
      const promRef = this.proms.promRef();
      const promT = this.proms.promT;
      const srcP = this.acquireScratch(promRef);
      const dst = this.acquireScratch(promRef);
      this.walkExpr(e.value);
      code.call(this.dynPromResolveFn());
      code.localSet(srcP);
      code.localGet(srcP);
      code.structGet(promT, PROM_CONV);
      code.i32Const(conv);
      code.i32Eq();
      code.ifResult(promRef);
      code.localGet(srcP);
      code.else_();
      code.call(this.proms.mint());
      code.localSet(dst);
      const { t: listT, g: listG } = this.bridgeList();
      this.bridgeSettledFn();
      const link = (): void => {
        code.localGet(srcP);
        code.localGet(dst);
        code.globalGet(listG);
        code.structNew(listT);
        code.globalSet(listG);
      };
      code.localGet(srcP);
      code.structGet(promT, PROM_STATE);
      code.ifVoid();
      // Already settled: the static promise settles now, so a waiter
      // attached later lands at the tail when it attaches — Node's place.
      // A copied rejection stays linked (bridgeSettledFn's reasoning).
      code.localGet(dst);
      code.localGet(srcP);
      code.call(this.bridgeArrSettleFn());
      code.localGet(srcP);
      code.structGet(promT, PROM_STATE);
      code.i32Const(2);
      code.i32Eq();
      code.ifVoid();
      link();
      code.end();
      code.else_();
      // Pending: settle's epilogue settles it the moment the source does,
      // and subscribe's prologue parks its waiters on the source.
      link();
      code.end();
      code.localGet(dst);
      code.end();
      this.releaseScratch(this.proms.promRef(), srcP);
      this.releaseScratch(this.proms.promRef(), dst);
      return;
    }
    if (inner.kind !== "jsval" && inner.kind !== "dyn") {
      this.refuse(`expr:${e.kind}`, e.loc);
      code.unreachable();
      return;
    }
    // Board #184: every bridge but the import spine's is PromiseResolve
    // (`await x` with `x` an `any`): a promise held in `x` is awaited
    // itself — Node's one job — and any other value through a fresh
    // promise (%w.dynprom.resolve). The import spine (isImportSpineThen)
    // keeps the copying bridge below: its timing is board #181's.
    if (!this.isImportSpineThen(e.value)) {
      this.walkExpr(e.value);
      code.call(this.dynPromResolveFn());
      return;
    }
    const rx = this.raceReactionForCopy(e.loc);
    const dynRef = this.dyn.dynRef();
    const src = this.acquireScratch(dynRef);
    this.walkExpr(e.value);
    code.localSet(src);
    const srcP = this.acquireScratch(this.proms.promRef());
    code.localGet(src);
    code.structGet(this.dyn.dynT(), DYN_REF);
    code.refCast(this.proms.promT);
    code.localSet(srcP);
    this.releaseScratch(dynRef, src);
    const dst = this.acquireScratch(this.proms.promRef());
    code.call(this.proms.mint());
    code.localSet(dst);
    code.localGet(srcP);
    this.pushReactionClosure(code, rx);
    code.localGet(dst);
    code.localGet(srcP);
    code.structNew(this.proms.raceEntryT);
    code.call(this.proms.subscribeHandled());
    code.localGet(dst);
    this.releaseScratch(this.proms.promRef(), srcP);
    this.releaseScratch(this.proms.promRef(), dst);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitArrExitFail: (typeof promiseIslandBridgePart)["emitArrExitFail"];
    bridgeArrSettleFn: (typeof promiseIslandBridgePart)["bridgeArrSettleFn"];
    bridgeList: (typeof promiseIslandBridgePart)["bridgeList"];
    bridgeAttachFn: (typeof promiseIslandBridgePart)["bridgeAttachFn"];
    bridgeRootFn: (typeof promiseIslandBridgePart)["bridgeRootFn"];
    finalizeBridgeRoot: (typeof promiseIslandBridgePart)["finalizeBridgeRoot"];
    bridgeSettledFn: (typeof promiseIslandBridgePart)["bridgeSettledFn"];
    emitJsBridgePromise: (typeof promiseIslandBridgePart)["emitJsBridgePromise"];
  }
}
