/* Assembler part: Promise.all and Promise.allSettled. The reactions
 * each entry subscribes (the spec's resolveElement and its settled
 * twin), the interned combinator bodies, and island Promise.all.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrExpr, type IrType, JSVAL } from "../../../../ir/nodes.js";
import type { VecInfo } from "../../arrays.js";
import { ALL_REMAINING, ALL_RESULT, ALL_VALUES, ALLE_INDEX, ALLE_SRC, ALLE_STATE, PROM_F64, PROM_REF, PROM_STATE } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { EXC_REF, ANY_HEAP } from "../consts/layout.js";
import type { SettledPlan } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** The inner type of the entries `arg` may hold undefined among: those of
 * any array but a literal, whose elements given-promises.ts resolved. */
function unresolvedInner(arg: IrExpr): IrType | null {
  if (arg.kind === "arrayLit" || arg.type.kind !== "array" || arg.type.elem.kind !== "promise") return null;
  return arg.type.elem.inner;
}

export const promiseAllPart = {
  /** A reaction's closure VALUE: the resume signature's closure struct
   * holding nothing but the code pointer (reactions capture nothing — all
   * their state is in the entry node they are handed as a frame). */
  pushReactionClosure(c: Code, fnIndex: number): void {
    this.mb.declareFuncRef(fnIndex);
    c.refFunc(fnIndex);
    c.structNew(this.resumeClosPair().clos);
  },

  /** The payload a completed `all` fulfils with: the values array as a
   * REF payload, or the void shape when the entries were `Promise<void>`
   * and there is no array. Never an OBJECT, so the interval slot is
   * always absent. */
  pushAllFulfilment(c: Code, pushValues: (() => void) | null): void {
    if (pushValues === null) {
      c.i32Const(0);
      c.f64Const(0);
      c.refNull(ANY_HEAP);
      c.i32Const(-1);
      return;
    }
    c.i32Const(EXC_REF);
    c.f64Const(0);
    pushValues();
    c.i32Const(-1);
  },

  /** One Promise.all entry settling — the spec's `resolveElement`. A
   * fulfilment stores its payload at the entry's INPUT index (input
   * order, whatever order things actually settled in) and the LAST
   * missing one fulfils the result with the array; a rejection settles the
   * result outright, so the first rejection in SETTLEMENT order wins and
   * later ones are absorbed by settle's pending guard. Interned per values
   * REPRESENTATION — which is what decides the payload read and the store
   * — so one module needs at most one per element type. */
  allReactionFor(values: VecInfo | null): number {
    const key = values?.key ?? "void";
    const hit = this.allRxFns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.resumeClosPair();
    const idx = this.mb.declareFunc(pair.fn, `%w.async.allRx:${key}`);
    this.allRxFns.set(key, idx);
    const promT = this.proms.promT;
    const stateT = this.proms.allStateT;
    const entryT = this.proms.allEntryT;
    const c = new Code();
    // params: 0 = the reaction's own closure, 1 = the entry node.
    const E = 2, ST = 3, SRC = 4;
    c.localGet(1);
    c.refCast(entryT);
    c.localSet(E);
    c.localGet(E);
    c.structGet(entryT, ALLE_STATE);
    c.localSet(ST);
    c.localGet(E);
    c.structGet(entryT, ALLE_SRC);
    c.localSet(SRC);
    c.localGet(SRC);
    c.structGet(promT, PROM_STATE);
    c.i32Const(2);
    c.i32Eq();
    c.ifVoid();
    c.localGet(ST);
    c.structGet(stateT, ALL_RESULT);
    c.localGet(SRC);
    c.call(this.proms.settleFrom());
    c.return_();
    c.end();
    if (values !== null) {
      c.localGet(ST);
      c.structGet(stateT, ALL_VALUES);
      c.refCast(values.struct);
      c.localGet(E);
      c.structGet(entryT, ALLE_INDEX);
      c.localGet(SRC);
      // The payload by the ARRAY's element representation, which is the
      // one the fulfilling side wrote (the frontend fences Promise.all to
      // a single promise type, so entry inner and element agree).
      if (values.elemKind === "f64") {
        c.structGet(promT, PROM_F64);
      } else if (values.elemKind === "bool") {
        c.structGet(promT, PROM_F64);
        // the slot's undefined (2) survives the promise (S119)
        if (this.undefSlots) c.i32TruncF64S();
        else {
          c.f64Const(0);
          c.f64Ne();
        }
      } else if (values.key === "vec(dyn)") {
        // A dyn element (`Promise<any>` entries; array<jsval> keys as
        // `vec(dyn)`, vecKeyFor): the entry may be a typed
        // promise handed out by %w.dynprom.resolve's identity — boards
        // #176/#184, see promReadDynFn.
        c.call(this.promReadDynFn());
      } else {
        if (values.elemVal.kind !== "ref") throw new Error("ref-kind all element without a ref valtype");
        c.structGet(promT, PROM_REF);
        if (this.undefSlots) c.refCastNull(values.elemVal.typeIndex);
        else c.refCast(values.elemVal.typeIndex);
      }
      c.call(this.vecs.set(values));
    }
    c.localGet(ST);
    c.localGet(ST);
    c.structGet(stateT, ALL_REMAINING);
    c.i32Const(1);
    c.i32Sub();
    c.structSet(stateT, ALL_REMAINING);
    c.localGet(ST);
    c.structGet(stateT, ALL_REMAINING);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(ST);
    c.structGet(stateT, ALL_RESULT);
    this.pushAllFulfilment(
      c,
      values === null
        ? null
        : () => {
            c.localGet(ST);
            c.structGet(stateT, ALL_VALUES);
          },
    );
    c.i32Const(1);
    c.call(this.proms.settle());
    c.end();
    this.mb.setBody(
      idx,
      [
        { kind: "ref", nullable: true, typeIndex: entryT },
        this.proms.allStateRef(),
        this.proms.promRef(),
      ],
      c.bytes(),
    );
    return idx;
  },

  /** `Promise.all(ps)`'s body, interned per (entries, values) pair: mint,
   * pre-size the values array to the entry count, and subscribe one
   * reaction per entry in INPUT order (each carrying its index, which is
   * what makes the result input-ordered). `given`: the inner type of
   * entries that may be undefined, each resolved first (promiseGivenFn).
   *
   * Only an EMPTY all can be complete when the loop ends: reactions are
   * microtasks, so none has run yet, which is exactly why the spec's
   * "+1 for the iteration" needs no counterpart here. */
  promiseAllFor(entries: VecInfo, values: VecInfo | null, settled: SettledPlan | null = null, given: IrType | null = null): number {
    const key = `${settled === null ? "" : `settled:${settled.key}|`}${entries.key}|${values?.key ?? "void"}${given === null ? "" : "|given"}`;
    const hit = this.allFns.get(key);
    if (hit !== undefined) return hit;
    const promRef = this.proms.promRef();
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.vecs.vecRef(entries)], [promRef]),
      `%w.async.all:${key}`,
    );
    this.allFns.set(key, idx);
    const rx = settled === null ? this.allReactionFor(values) : this.allSettledReactionFor(values, settled);
    const stateT = this.proms.allStateT;
    const entryT = this.proms.allEntryT;
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.resumeClosPair().clos };
    const c = new Code();
    const PS = 0, RESULT = 1, N = 2, ST = 3, I = 4, CLOS = 5, P = 6;
    c.call(this.proms.mint());
    c.localSet(RESULT);
    c.localGet(PS);
    c.structGet(entries.struct, 0); // the vector's length field
    c.localSet(N);
    c.localGet(N);
    c.localGet(RESULT);
    if (values === null) {
      c.refNull(ANY_HEAP);
    } else {
      c.localGet(N);
      c.f64ConvertI32S();
      c.call(this.vecs.newLen(values));
    }
    c.structNew(stateT);
    c.localSet(ST);
    this.pushReactionClosure(c, rx);
    c.localSet(CLOS);
    c.i32Const(0);
    c.localSet(I);
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32LtS();
    c.ifVoid();
    c.localGet(PS);
    c.localGet(I);
    c.f64ConvertI32S();
    c.call(this.vecs.get(entries));
    if (given !== null) c.call(this.promiseGivenFn(given, undefined));
    c.localSet(P);
    c.localGet(P);
    c.localGet(CLOS);
    c.localGet(ST);
    c.localGet(I);
    c.f64ConvertI32S();
    c.localGet(P);
    c.structNew(entryT);
    c.call(this.proms.subscribeHandled());
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(1);
    c.end();
    c.end();
    c.localGet(N);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(RESULT);
    this.pushAllFulfilment(
      c,
      values === null
        ? null
        : () => {
            c.localGet(ST);
            c.structGet(stateT, ALL_VALUES);
          },
    );
    c.i32Const(1);
    c.call(this.proms.settle());
    c.end();
    c.localGet(RESULT);
    this.mb.setBody(idx, [promRef, I32, this.proms.allStateRef(), I32, closRef, promRef], c.bytes());
    return idx;
  },

  /** Island `Promise.all(x)` (unit P, corpus 2633): `x` is any island
   * value. GetIterator over it is `dyn.spreadPush`'s iterator-protocol
   * path (arrays element-wise, a hole as undefined, strings by code point,
   * whatever else spreadPush/iterSrc iterate), and a non-iterable's
   * TypeError — V8's own "<desc> is not iterable (cannot read property
   * Symbol(Symbol.iterator))" — becomes a REJECTED result, never a
   * synchronous throw (PerformPromiseAll's IfAbruptRejectPromise). Each
   * element goes through PromiseResolve (%w.dynprom.resolve: a promise
   * held in the value is itself, anything else a fresh fulfilled one, a
   * thenable object settle's named refusal), and the static combinator
   * (promiseAllFor over `Promise<any>` entries into an `any[]`) does the
   * rest with Node's turn count. The result crosses back as a dyn PROMISE
   * box (dynFromHelper's promise arm): a dyn reader sees its array through
   * the PROM_CONV view. Arguments past the first are evaluated and
   * ignored, as in JS. */
  emitIslandPromiseAll(e: Extract<IrExpr, { kind: "jsOp" }>): void {
    const code = this.fn.code;
    const valuesT: IrType = { kind: "array", elem: JSVAL };
    const entries = this.vecInfoFor({ kind: "array", elem: { kind: "promise", inner: JSVAL } }, e.loc);
    const values = this.vecInfoFor(valuesT, e.loc);
    const box = this.dynFromHelper({ kind: "promise", inner: valuesT }, e.loc);
    if (entries === null || values === null || box === null) {
      code.unreachable();
      return;
    }
    const all = this.promiseAllFor(entries, values);
    const exc = this.exc();
    const dynRef = this.dyn.dynRef();
    const promRef = this.proms.promRef();
    const psRef = this.vecs.vecRef(entries);
    const src = this.acquireScratch(dynRef);
    const flat = this.acquireScratch(this.dyn.arrRef());
    const ps = this.acquireScratch(psRef);
    const i = this.acquireScratch(I32);
    const n = this.acquireScratch(I32);
    const p = this.acquireScratch(promRef);
    if (e.args.length > 1) this.walkExpr(e.args[1]!);
    else code.globalGet(this.dyn.undefinedGlobal());
    code.localSet(src);
    for (const extra of e.args.slice(2)) {
      this.walkExpr(extra);
      code.drop();
    }
    this.dyn.pushNewArr(code);
    code.localSet(flat);
    code.localGet(flat);
    code.localGet(src);
    this.pushStrLitInto(code, "");
    code.i32Const(1);
    code.call(this.dyn.spreadPush());
    code.globalGet(exc.kindG);
    code.ifResult(promRef);
    // GetIterator threw: the combinator's capability rejects with it.
    code.call(this.proms.mint());
    code.localSet(p);
    code.localGet(p);
    code.globalGet(exc.kindG);
    code.globalGet(exc.f64G);
    code.globalGet(exc.refG);
    code.globalGet(exc.preG);
    code.i32Const(2);
    code.call(this.proms.settle());
    this.emitCellClearInto(code);
    code.localGet(p);
    code.else_();
    this.dyn.arrLen(code, (x) => x.localGet(flat));
    code.localTee(n);
    code.f64ConvertI32S();
    code.call(this.vecs.newLen(entries));
    code.localSet(ps);
    code.i32Const(0);
    code.localSet(i);
    code.block();
    code.loop();
    code.localGet(i);
    code.localGet(n);
    code.i32GeU();
    code.brIf(1);
    code.localGet(ps);
    code.localGet(i);
    code.f64ConvertI32S();
    this.dyn.arrOwn(code, (x) => x.localGet(flat), (x) => x.localGet(i), "nullable");
    code.call(this.dynPromResolveFn());
    code.call(this.vecs.set(entries));
    code.localGet(i);
    code.i32Const(1);
    code.i32Add();
    code.localSet(i);
    code.br(0);
    code.end();
    code.end();
    code.localGet(ps);
    code.call(all);
    code.end();
    code.call(box);
    this.releaseScratch(dynRef, src);
    this.releaseScratch(this.dyn.arrRef(), flat);
    this.releaseScratch(psRef, ps);
    this.releaseScratch(I32, i);
    this.releaseScratch(I32, n);
    this.releaseScratch(promRef, p);
  },

  /** One Promise.allSettled entry settling: the spec's onFulfilled /
   * onRejected pair of the allSettled resolve-element functions. Either
   * outcome stores a FRESH result record at the entry's input index:
   * `{ status: "fulfilled", value }` or `{ status: "rejected", reason }`
   * (the reason boxed into the dynamic value, the caughtToDyn walk), and
   * the last one to settle fulfils the result with the array. Nothing
   * rejects the result. A void plan (the result unused) stores nothing
   * and only counts. Interned per plan. */
  allSettledReactionFor(values: VecInfo | null, plan: SettledPlan): number {
    const key = `settled:${plan.key}|${values?.key ?? "void"}`;
    const hit = this.allRxFns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.resumeClosPair();
    const idx = this.mb.declareFunc(pair.fn, `%w.async.allSettledRx:${key}`);
    this.allRxFns.set(key, idx);
    const promT = this.proms.promT;
    const stateT = this.proms.allStateT;
    const entryT = this.proms.allEntryT;
    const c = new Code();
    const E = 2, ST = 3, SRC = 4, K = 5, RF = 6, RR = 7;
    c.localGet(1);
    c.refCast(entryT);
    c.localSet(E);
    c.localGet(E);
    c.structGet(entryT, ALLE_STATE);
    c.localSet(ST);
    c.localGet(E);
    c.structGet(entryT, ALLE_SRC);
    c.localSet(SRC);
    const recs = plan.recs;
    if (values !== null && recs !== null) {
      c.localGet(ST);
      c.structGet(stateT, ALL_VALUES);
      c.refCast(values.struct);
      c.localGet(E);
      c.structGet(entryT, ALLE_INDEX);
      c.localGet(SRC);
      c.structGet(promT, PROM_STATE);
      c.i32Const(2);
      c.i32Eq();
      c.ifResult(values.elemVal);
      // { status: "rejected", reason }
      this.emitNewRuntimeRecord(c, recs.rShape, RR, ["status", "reason"]);
      c.localGet(RR);
      this.pushStrLitInto(c, "rejected");
      c.structSet(recs.rStruct, recs.rStatus);
      c.localGet(RR);
      this.boxPromiseReasonToDyn(c, SRC, K);
      c.structSet(recs.rStruct, recs.rReason);
      c.i32Const(recs.rTag);
      c.localGet(RR);
      c.structNew(recs.rArm);
      c.else_();
      // { status: "fulfilled", value }
      this.emitNewRuntimeRecord(c, recs.fShape, RF, ["status", "value"]);
      c.localGet(RF);
      this.pushStrLitInto(c, "fulfilled");
      c.structSet(recs.fStruct, recs.fStatus);
      c.localGet(RF);
      if (!this.emitSettledPayload(c, recs.valueT, () => c.localGet(SRC), "intrinsic:promise.allSettled", undefined)) {
        c.unreachable();
      }
      c.structSet(recs.fStruct, recs.fValue);
      c.i32Const(recs.fTag);
      c.localGet(RF);
      c.structNew(recs.fArm);
      c.end();
      c.call(this.vecs.set(values));
    }
    c.localGet(ST);
    c.localGet(ST);
    c.structGet(stateT, ALL_REMAINING);
    c.i32Const(1);
    c.i32Sub();
    c.structSet(stateT, ALL_REMAINING);
    c.localGet(ST);
    c.structGet(stateT, ALL_REMAINING);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(ST);
    c.structGet(stateT, ALL_RESULT);
    this.pushAllFulfilment(
      c,
      values === null
        ? null
        : () => {
            c.localGet(ST);
            c.structGet(stateT, ALL_VALUES);
          },
    );
    c.i32Const(1);
    c.call(this.proms.settle());
    c.end();
    this.mb.setBody(
      idx,
      [
        { kind: "ref", nullable: true, typeIndex: entryT },
        this.proms.allStateRef(),
        this.proms.promRef(),
        I32,
        { kind: "ref", nullable: true, typeIndex: recs?.fStruct ?? entryT },
        { kind: "ref", nullable: true, typeIndex: recs?.rStruct ?? entryT },
      ],
      c.bytes(),
    );
    return idx;
  },

  /** `Promise.allSettled(ps)`: Promise.all's countdown with the settled
   * reaction (allSettledReactionFor). The result is either the array of
   * `PromiseSettledResult<T>` union records or, for a result the program
   * never reads, void. */
  emitPromiseAllSettled(e: Extract<IrExpr, { kind: "intrinsic" }>): void {
    const code = this.fn.code;
    const arg = e.args[0]!;
    if (arg.type.kind !== "array" || arg.type.elem.kind !== "promise" || e.type.kind !== "promise") {
      throw new Error("promise.allSettled outside its validated shape");
    }
    const entries = this.vecInfoFor(arg.type, e.loc);
    if (entries === null) {
      code.unreachable();
      return;
    }
    let values: VecInfo | null = null;
    let plan: SettledPlan = { key: "void", recs: null };
    if (e.type.inner.kind === "array") {
      const elem = e.type.inner.elem;
      values = this.vecInfoFor(e.type.inner, e.loc);
      if (values === null || elem.kind !== "union") {
        if (values !== null) this.refuse("intrinsic:promise.allSettled:element", e.loc);
        code.unreachable();
        return;
      }
      const def = this.unionDef(elem.unionId);
      const fTag = def.arms.findIndex((a) => a.kind === "record" && this.recordShapes.get(a.shapeId)?.fields.some((f) => f.name === "value"));
      const rTag = def.arms.findIndex((a) => a.kind === "record" && this.recordShapes.get(a.shapeId)?.fields.some((f) => f.name === "reason"));
      const fT = def.arms[fTag];
      const rT = def.arms[rTag];
      if (def.arms.length !== 2 || fT?.kind !== "record" || rT?.kind !== "record") {
        this.refuse("intrinsic:promise.allSettled:element", e.loc);
        code.unreachable();
        return;
      }
      const fInfo = this.plainRecordInfo(fT.shapeId, e.loc, false);
      const rInfo = this.plainRecordInfo(rT.shapeId, e.loc, false);
      const fArm = this.unionArmStruct(elem.unionId, fTag, e.loc);
      const rArm = this.unionArmStruct(elem.unionId, rTag, e.loc);
      const valueT = this.recordShapes.get(fT.shapeId)!.fields.find((f) => f.name === "value")!.type;
      if (fInfo === null || rInfo === null || fArm === null || rArm === null) {
        code.unreachable();
        return;
      }
      plan = {
        key: `${elem.unionId}`,
        recs: {
          fTag, rTag, fArm, rArm, valueT,
          fShape: fT.shapeId, rShape: rT.shapeId,
          fStruct: fInfo.struct, fStatus: fInfo.fieldIndex.get("status")!, fValue: fInfo.fieldIndex.get("value")!,
          rStruct: rInfo.struct, rStatus: rInfo.fieldIndex.get("status")!, rReason: rInfo.fieldIndex.get("reason")!,
        },
      };
    } else if (e.type.inner.kind !== "void") {
      this.refuse(`intrinsic:promise.allSettled:${e.type.inner.kind}`, e.loc);
      code.unreachable();
      return;
    }
    const fn = this.promiseAllFor(entries, values, plan, unresolvedInner(arg));
    this.walkExpr(arg);
    code.call(fn);
  },

  emitPromiseAll(e: Extract<IrExpr, { kind: "intrinsic" }>): void {
    const code = this.fn.code;
    const arg = e.args[0]!;
    if (arg.type.kind !== "array" || e.type.kind !== "promise") {
      throw new Error("promise.all outside its validated shape");
    }
    const entries = this.vecInfoFor(arg.type, e.loc);
    let values: VecInfo | null = null;
    if (e.type.inner.kind === "array") {
      values = this.vecInfoFor(e.type.inner, e.loc);
      if (values === null) {
        code.unreachable();
        return;
      }
    } else if (e.type.inner.kind !== "void") {
      this.refuse(`intrinsic:promise.all:${e.type.inner.kind}`, e.loc);
      code.unreachable();
      return;
    }
    if (entries === null) {
      code.unreachable();
      return;
    }
    const fn = this.promiseAllFor(entries, values, null, unresolvedInner(arg));
    this.walkExpr(arg);
    code.call(fn);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    pushReactionClosure: (typeof promiseAllPart)["pushReactionClosure"];
    pushAllFulfilment: (typeof promiseAllPart)["pushAllFulfilment"];
    allReactionFor: (typeof promiseAllPart)["allReactionFor"];
    promiseAllFor: (typeof promiseAllPart)["promiseAllFor"];
    emitIslandPromiseAll: (typeof promiseAllPart)["emitIslandPromiseAll"];
    allSettledReactionFor: (typeof promiseAllPart)["allSettledReactionFor"];
    emitPromiseAllSettled: (typeof promiseAllPart)["emitPromiseAllSettled"];
    emitPromiseAll: (typeof promiseAllPart)["emitPromiseAll"];
  }
}
