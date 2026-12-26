/* Assembler part: `new Promise(executor)` and `Promise.withResolvers()`.
 * The settler closures over a minted promise, and the executor's call,
 * whose throw rejects the promise.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr, IrType, SrcLoc } from "../../../../ir/nodes.js";
import { CI_PRE, CLASS_VT } from "../../classes.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { PROM_KIND, PROM_STATE } from "../../promisesb/fields.js";
import { valKey } from "../code-helpers.js";
import type { WExpr } from "../../smb/wir.js";
import { EXC_F64, EXC_BOOL, EXC_STR, EXC_REF, EXC_OBJ, ANY_HEAP, ANY_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseConstructorPart = {
  /** A settler's environment: a subtype of the `(v) => void` closure
   * struct for payload representation `val` holding the promise it
   * settles — one per (state, representation), interned by name. `apart`:
   * a struct type of its own, which `voidResolve` does not take for a
   * `resolve` (void-resolve.ts). */
  settlerEnvFor(val: ValType | null, state: 1 | 2, apart = false): { key: string; env: number; pair: { clos: number; fn: number } } {
    const pair = this.closPairFor(val === null ? [] : [val], []);
    const key = `${state}:${valKey({ kind: "ref", nullable: true, typeIndex: pair.fn })}${apart ? ":apart" : ""}`;
    const env = this.mb.subStructType(
      `settlerEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
        { storage: this.proms.promRef(), mutable: false },
        ...(apart ? [{ storage: I32, mutable: false }] : []),
      ],
      pair.clos,
    );
    return { key, env, pair };
  },

  /** The settler for one payload shape: `(v: T) => void` fulfilling (or
   * `(e) => void` rejecting) the promise in its environment. One that
   * `lifts` belongs to what the promise was resolved with (void-resolve.ts):
   * it takes the ADOPTING mark off first. */
  settlerFor(param: IrType | null, state: 1 | 2, loc: SrcLoc | undefined, lifts = false): number | null {
    const val = param === null ? null : this.mapType(param, loc);
    if (param !== null && val === null) return null;
    // `new Promise((r) => r(x))` with a dyn `x`: settle's prologue adopts.
    if (state === 1 && param !== null && (param.kind === "jsval" || param.kind === "dyn")) this.needSettleAdopt();
    const { key: shape, env, pair } = this.settlerEnvFor(val, state, this.liftsApart(param, state, lifts));
    // Types of one representation share a settler, but not one that asks
    // its value for a `then` (promise/settle-check.ts).
    const check = state === 1 && param !== null ? this.settleCheckOf(param, loc) : null;
    const key = `${shape}${check === null ? "" : `:${check}`}${lifts ? ":lifts" : ""}`;
    const cached = this.settlerFns.get(key);
    if (cached !== undefined) return cached;
    const idx = this.mb.declareFunc(pair.fn, `%w.async.${state === 1 ? "resolve" : "reject"}.${this.settlerFns.size}`);
    this.settlerFns.set(key, idx);
    const c = new Code();
    const pushPromise = (): void => {
      c.localGet(0);
      c.refCast(env);
      c.structGet(env, 1);
    };
    if (state === 1 && param === null && this.mod.checksVoid === true) this.emitVouchedOnly(c, pushPromise, lifts);
    if (lifts) {
      pushPromise();
      c.structGet(this.proms.promT, PROM_STATE);
      c.i32Eqz();
      c.ifVoid();
      pushPromise();
      c.i32Const(0);
      c.structSet(this.proms.promT, PROM_KIND);
      c.end();
    }
    pushPromise();
    const locals: ValType[] = [];
    if (check !== null) {
      this.pushSettled(c, param!, () => c.localGet(1), loc);
      c.localSet(1);
    }
    // The payload triple, from the settler's PARAM type — the same static
    // dispatch emitPayload does, over an argument instead of an expression.
    if (param === null || param.kind === "void") {
      c.i32Const(0);
      c.f64Const(0);
      c.refNull(ANY_HEAP);
      c.i32Const(-1);
    } else if (param.kind === "f64") {
      c.i32Const(EXC_F64);
      c.localGet(1);
      c.refNull(ANY_HEAP);
      c.i32Const(-1);
    } else if (param.kind === "bool") {
      c.i32Const(EXC_BOOL);
      c.localGet(1);
      c.f64ConvertI32U();
      c.refNull(ANY_HEAP);
      c.i32Const(-1);
    } else if (param.kind === "string") {
      c.i32Const(EXC_STR);
      c.f64Const(0);
      c.localGet(1);
      c.i32Const(-1);
    } else if (param.kind === "object") {
      const settlerInfo = this.classes.info(param.className, undefined, true);
      c.i32Const(EXC_OBJ);
      c.f64Const(0);
      c.localGet(1);
      // The settler's param type is its STATIC class; a hierarchy member
      // carries the dynamic one in its vt.
      if (settlerInfo === null) c.i32Const(-1);
      else if (!settlerInfo.meta.hierarchy) c.i32Const(settlerInfo.meta.pre);
      else {
        // A value holding undefined has no class to read (S119).
        const undef = this.undefSlots && state === 1;
        if (undef) {
          c.localGet(1);
          c.refIsNull();
          c.ifResult(I32);
          c.i32Const(-1);
          c.else_();
        }
        c.localGet(1);
        c.structGet(settlerInfo.struct, CLASS_VT);
        c.structGet(this.classes.ci(), CI_PRE);
        if (undef) c.end();
      }
    } else if (state === 2 && (param.kind === "dyn" || param.kind === "jsval")) {
      // A dynamic reason holding an Error rejects with that Error, as
      // `throw` of the same value does (emitThrowValue).
      const exc = this.exc();
      const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
      const errInfo = this.classInfo("%Error", loc);
      if (errInfo === null) return null;
      const er = 2;
      locals.push(errRef);
      c.localGet(1);
      c.call(this.dyn.toError());
      c.localTee(er);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(EXC_REF);
      c.else_();
      c.i32Const(EXC_OBJ);
      c.end();
      c.f64Const(0);
      c.localGet(er);
      c.refIsNull();
      c.ifResult(ANY_REF);
      c.localGet(1);
      c.else_();
      c.localGet(er);
      c.end();
      c.localGet(er);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(-1);
      c.else_();
      c.localGet(er);
      c.structGet(errInfo.struct, CLASS_VT);
      c.structGet(this.classes.ci(), CI_PRE);
      c.end();
    } else {
      c.i32Const(EXC_REF);
      c.f64Const(0);
      c.localGet(1);
      c.i32Const(-1);
    }
    c.i32Const(state);
    c.call(this.proms.settle());
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },

  /** The settler CLOSURE value: ref.func + the promise, in its env. */
  pushSettler(fnIndex: number, param: IrType | null, state: 1 | 2, promLocal: number, lifts = false): void {
    const code = this.fn.code;
    const val = param === null ? null : this.mapTypeSoft(param);
    const apart = this.liftsApart(param, state, lifts);
    const { env } = this.settlerEnvFor(val, state, apart);
    this.mb.declareFuncRef(fnIndex);
    code.refFunc(fnIndex);
    code.localGet(promLocal);
    if (apart) code.i32Const(0);
    code.structNew(env);
  },

  emitNewPromise(e: Extract<IrExpr, { kind: "newPromise" }>): void {
    const code = this.fn.code;
    const pr = this.acquireScratch(this.proms.promRef());
    code.call(this.proms.mint());
    code.localSet(pr);
    if (this.emitExecutorCall(pr, e.executor, "expr:newPromise", e.loc)) code.localGet(pr);
    this.releaseScratch(this.proms.promRef(), pr);
  },

  /** Calls `executor` with the settlers of the promise in local `pr`; its
   * throw rejects that promise. False (code unreachable) when a shape
   * refused, under `what`'s name. `lifts`: settlerFor's. */
  emitExecutorCall(pr: number, executor: WExpr, what: string, loc: SrcLoc, lifts = false): boolean {
    const code = this.fn.code;
    const ex = executor.type;
    if (ex.kind !== "func") throw new Error(`${what}: the executor is not a function`);
    if (ex.params.length > 2) {
      this.refuse(`${what}:arity`, loc);
      code.unreachable();
      return false;
    }
    // resolve(p) where p is a promise is ADOPTION — the payload would have
    // to be subscribed to (promises.ts's header), not stored.
    if (ex.params.some((p) => p.kind === "func" && p.params.some((q) => q.kind === "promise"))) {
      this.refuse(`${what}:adopt`, loc);
      code.unreachable();
      return false;
    }
    const settlers: { fn: number; param: IrType | null; state: 1 | 2 }[] = [];
    for (const [i, p] of ex.params.entries()) {
      if (p.kind !== "func" || p.params.length > 1) {
        this.refuse(`${what}:settler`, loc);
        code.unreachable();
        return false;
      }
      const state = i === 0 ? 1 : 2;
      const param = p.params[0] ?? null;
      const fn = this.settlerFor(param, state, loc, lifts);
      if (fn === null) {
        // The settler's payload representation refused by name already.
        code.unreachable();
        return false;
      }
      settlers.push({ fn, param, state });
    }
    const exc = this.exc();
    const closPair = this.closSigFor(ex, loc);
    if (closPair === null) {
      code.unreachable();
      return false;
    }
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: closPair.clos };
    const ec = this.acquireScratch(closRef);
    this.walkExpr(executor);
    code.localSet(ec);
    code.localGet(ec); // arg0: the executor closure itself
    for (const s of settlers) this.pushSettler(s.fn, s.param, s.state, pr, lifts);
    code.localGet(ec);
    code.structGet(closPair.clos, 0);
    code.callRef(closPair.fn);
    // `new Promise` throws away what the executor gives. (Only a module with
    // the void check: in any other, one that gives something makes a module
    // that does not load, and that is for a change of its own.)
    if (this.mod.checksVoid === true && ex.ret.kind !== "void") code.drop();
    this.releaseScratch(closRef, ec);

    // The executor's own exception: it rejects the promise and STOPS
    // THERE. Node runs the rest of the creating function normally, so the
    // cell is drained here rather than unwound.
    code.globalGet(exc.kindG);
    this.openIf();
    code.localGet(pr);
    code.globalGet(exc.kindG);
    code.globalGet(exc.f64G);
    code.globalGet(exc.refG);
    code.globalGet(exc.preG);
    code.i32Const(2);
    code.call(this.proms.settle());
    this.emitCellClear();
    this.close();
    return true;
  },

  /** `Promise.withResolvers<T>()` — the record assembly. The settler
   * FUNCTIONS and their env shape come straight from newPromise's pair
   * (settlerFor/pushSettler), so a module using both interns one of each;
   * the only new thing here is the record the frontend's type mapper
   * shaped, whose field types are what pick the settler signatures. */
  emitWithResolvers(e: Extract<IrExpr, { kind: "promiseWithResolvers" }>): void {
    const code = this.fn.code;
    if (e.type.kind !== "record") throw new Error("promiseWithResolvers with a non-record type");
    const shape = this.recordShapes.get(e.type.shapeId);
    if (shape === undefined) throw new Error(`unknown record shape ${e.type.shapeId}`);
    const fieldT = (name: string): IrType | undefined => shape.fields.find((f) => f.name === name)?.type;
    const promiseT = fieldT("promise");
    const resolveT = fieldT("resolve");
    const rejectT = fieldT("reject");
    if (promiseT?.kind !== "promise" || resolveT?.kind !== "func" || rejectT?.kind !== "func") {
      throw new Error("promiseWithResolvers record is not { promise, resolve, reject }");
    }
    // Settling WITH a promise is adoption, exactly as in newPromise.
    if (resolveT.params.some((p) => p.kind === "promise")) {
      this.refuse("expr:promiseWithResolvers:adopt", e.loc);
      code.unreachable();
      return;
    }
    if (resolveT.params.length > 1 || rejectT.params.length !== 1) {
      this.refuse("expr:promiseWithResolvers:settler", e.loc);
      code.unreachable();
      return;
    }
    const info = this.plainRecordInfo(e.type.shapeId, e.loc, false);
    const resolveParam = resolveT.params[0] ?? null;
    const rejectParam = rejectT.params[0]!;
    const resolveFn = this.settlerFor(resolveParam, 1, e.loc);
    const rejectFn = this.settlerFor(rejectParam, 2, e.loc);
    if (info === null || resolveFn === null || rejectFn === null) {
      code.unreachable();
      return;
    }
    const slot = (name: string): number => {
      const i = info.fieldIndex.get(name);
      if (i === undefined) throw new Error(`promiseWithResolvers shape lacks ${name}`);
      return i;
    };

    const pr = this.acquireScratch(this.proms.promRef());
    code.call(this.proms.mint());
    code.localSet(pr);
    const recRef: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
    const rec = this.acquireScratch(recRef);
    code.structNewDefault(info.struct);
    code.localSet(rec);
    code.localGet(rec);
    code.localGet(pr);
    code.structSet(info.struct, slot("promise"));
    code.localGet(rec);
    this.pushSettler(resolveFn, resolveParam, 1, pr);
    code.structSet(info.struct, slot("resolve"));
    code.localGet(rec);
    this.pushSettler(rejectFn, rejectParam, 2, pr);
    code.structSet(info.struct, slot("reject"));
    code.localGet(rec);
    this.releaseScratch(recRef, rec);
    this.releaseScratch(this.proms.promRef(), pr);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    settlerEnvFor: (typeof promiseConstructorPart)["settlerEnvFor"];
    settlerFor: (typeof promiseConstructorPart)["settlerFor"];
    pushSettler: (typeof promiseConstructorPart)["pushSettler"];
    emitNewPromise: (typeof promiseConstructorPart)["emitNewPromise"];
    emitExecutorCall: (typeof promiseConstructorPart)["emitExecutorCall"];
    emitWithResolvers: (typeof promiseConstructorPart)["emitWithResolvers"];
  }
}
