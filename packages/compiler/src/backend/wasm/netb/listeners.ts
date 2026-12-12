/* NetBuilder part: the listener lists (lib/events.js's on / once /
 * emit over a socket's or server's lists), the ticks (process.nextTick
 * on the program's queue) and the internal listeners' closures.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { EQ_HEAP, EQ_REF, T_SOCK, T_SRV, T_ERR, T_X, T_N } from "./layout.js";
import type { ListSpec } from "./lists.js";
import { Fn } from "./fn.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbListenersPart = {
  /* ── listeners (lib/events.js's on / once / emit, for these lists) ─── */

  ownerType(spec: ListSpec): number {
    return spec.owner === "sock" ? this.sockType() : this.srvType();
  },

  ownerRef(spec: ListSpec): ValType {
    return spec.owner === "sock" ? this.sockRef() : this.srvRef();
  },

  listName(spec: ListSpec): string {
    return `${spec.owner}${spec.arr}`;
  },

  /** `%w.net.add<list>(owner, clos, once, prepend)` — append (or prepend)
   * one listener; the list grows by copy. */
  addHelper(spec: ListSpec): number {
    return this.fn(`add.${this.listName(spec)}`, [this.ownerRef(spec), EQ_REF, I32, I32], [], (f) => {
      const c = f.c;
      const O = 0;
      const CL = 1;
      const ONCE = 2;
      const PRE = 3;
      const NA = f.local(this.ref(this.entArrT));
      const T = this.ownerType(spec);
      const get = (field: number): void => {
        c.localGet(O);
        c.structGet(T, field);
      };
      this.if_(c, () => {
        get(spec.arr);
        c.refIsNull();
      }, () => {
        c.localGet(O);
        c.i32Const(4);
        c.arrayNewDefault(this.entArrT);
        c.structSet(T, spec.arr);
      });
      this.if_(c, () => {
        get(spec.n);
        get(spec.arr);
        c.arrayLen();
        c.i32GeU();
      }, () => {
        get(spec.arr);
        c.arrayLen();
        c.i32Const(1);
        c.i32Shl();
        c.arrayNewDefault(this.entArrT);
        c.localSet(NA);
        c.localGet(NA);
        c.i32Const(0);
        get(spec.arr);
        c.i32Const(0);
        get(spec.n);
        c.arrayCopy(this.entArrT, this.entArrT);
        c.localGet(O);
        c.localGet(NA);
        c.structSet(T, spec.arr);
      });
      this.if_(c, () => c.localGet(PRE), () => {
        // Shift every entry up one, then store at 0.
        get(spec.arr);
        c.i32Const(1);
        get(spec.arr);
        c.i32Const(0);
        get(spec.n);
        c.arrayCopy(this.entArrT, this.entArrT);
        get(spec.arr);
        c.i32Const(0);
        c.localGet(CL);
        c.localGet(ONCE);
        c.i32Const(0);
        c.structNew(this.entT);
        c.arraySet(this.entArrT);
      }, () => {
        get(spec.arr);
        get(spec.n);
        c.localGet(CL);
        c.localGet(ONCE);
        c.i32Const(0);
        c.structNew(this.entT);
        c.arraySet(this.entArrT);
      });
      c.localGet(O);
      get(spec.n);
      c.i32Const(1);
      c.i32Add();
      c.structSet(T, spec.n);
    });
  },

  /** `%w.net.remove<list>(owner, entOrClos)` — remove the LAST entry
   * whose entry (or whose closure) is `x` (removeListener's own search
   * order). */
  removeHelper(spec: ListSpec): number {
    return this.fn(`remove.${this.listName(spec)}`, [this.ownerRef(spec), EQ_REF], [], (f) => {
      const c = f.c;
      const O = 0;
      const X = 1;
      const I = f.local(I32);
      const E = f.local(this.ref(this.entT));
      const T = this.ownerType(spec);
      const get = (field: number): void => {
        c.localGet(O);
        c.structGet(T, field);
      };
      get(spec.n);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      get(spec.arr);
      c.localGet(I);
      c.arrayGet(this.entArrT);
      c.localTee(E);
      c.localGet(X);
      c.refEq();
      c.localGet(E);
      c.structGet(this.entT, 0);
      c.localGet(X);
      c.refEq();
      c.i32Or();
      c.ifVoid();
      // Shift the tail down over slot I.
      get(spec.arr);
      c.localGet(I);
      get(spec.arr);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      get(spec.n);
      c.localGet(I);
      c.i32Sub();
      c.i32Const(1);
      c.i32Sub();
      c.arrayCopy(this.entArrT, this.entArrT);
      c.localGet(O);
      get(spec.n);
      c.i32Const(1);
      c.i32Sub();
      c.structSet(T, spec.n);
      get(spec.arr);
      get(spec.n);
      c.refNull(this.entT);
      c.arraySet(this.entArrT);
      c.br(2);
      c.end();
      c.br(0);
      c.end();
      c.end();
    });
  },

  /** `%w.net.emit<list>(owner[, arg]) -> i32` — Node's emit: the listeners
   * as registered when the emission starts (a snapshot), a once listener
   * removed before it runs and run at most once, stopping at the first
   * that leaves an exception pending; answers whether any listener was
   * registered. An 'error' list with no listener THROWS the error (the
   * pending cell is set; the caller's check unwinds). */
  emitHelper(spec: ListSpec): number {
    const argT: ValType[] =
      spec.arg === "void" ? [] : spec.arg === "data" ? [this.bytesRef] : spec.arg === "err" ? [this.errRef] : [this.sockRef()];
    return this.fn(`emit.${this.listName(spec)}`, [this.ownerRef(spec), ...argT], [I32], (f) => {
      const c = f.c;
      const O = 0;
      const A = 1;
      const N = f.local(I32);
      const I = f.local(I32);
      const SNAP = f.local(this.ref(this.entArrT));
      const E = f.local(this.ref(this.entT));
      const T = this.ownerType(spec);
      const pair =
        spec.arg === "void" ? this.deps.voidClos() : spec.arg === "data" ? this.deps.dataClos() : spec.arg === "err" ? this.deps.errClos() : this.deps.sockClos();
      c.localGet(O);
      c.structGet(T, spec.n);
      c.localTee(N);
      c.i32Eqz();
      c.ifVoid();
      if (spec.arg === "err") {
        c.localGet(A);
        this.deps.throwStack(c);
        c.i32Const(0);
        c.return_();
      } else {
        c.i32Const(0);
        c.return_();
      }
      c.end();
      c.localGet(N);
      c.arrayNewDefault(this.entArrT);
      c.localSet(SNAP);
      c.localGet(SNAP);
      c.i32Const(0);
      c.localGet(O);
      c.structGet(T, spec.arr);
      c.i32Const(0);
      c.localGet(N);
      c.arrayCopy(this.entArrT, this.entArrT);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtU();
      }, () => {
        c.localGet(SNAP);
        c.localGet(I);
        c.arrayGet(this.entArrT);
        c.localSet(E);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        // A once listener: taken at most once, and removed before it runs.
        c.block();
        c.localGet(E);
        c.structGet(this.entT, 1);
        c.ifVoid();
        c.localGet(E);
        c.structGet(this.entT, 2);
        c.brIf(1);
        c.localGet(E);
        c.i32Const(1);
        c.structSet(this.entT, 2);
        c.localGet(O);
        c.localGet(E);
        c.call(this.removeHelper(spec));
        c.end();
        c.localGet(E);
        c.structGet(this.entT, 0);
        c.refCast(pair.clos);
        if (spec.arg !== "void") c.localGet(A);
        c.localGet(E);
        c.structGet(this.entT, 0);
        c.refCast(pair.clos);
        c.structGet(pair.clos, 0);
        c.callRef(pair.fn);
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        c.end();
      });
      c.i32Const(1);
    });
  },

  /** `%w.net.count<list>(owner) -> i32` */
  /** INC-29 U2: `%w.net.count<list>(owner) -> i32` — listenerCount. */
  countHelper(spec: ListSpec): number {
    return this.fn(`count.${this.listName(spec)}`, [this.ownerRef(spec)], [I32], (f) => this.countOf(f.c, spec, 0));
  },

  countOf(c: Code, spec: ListSpec, o: number): void {
    c.localGet(o);
    c.structGet(this.ownerType(spec), spec.n);
  },

  /* ── ticks and internal listeners ──────────────────────────────────── */

  /** Declare one tick function of the void closure type; `body` reads the
   * environment's fields through the locals it is handed. */
  tickFn(name: string, body: (f: Fn, env: { sock: number; srv: number; err: number; x: number; n: number }) => void): number {
    const hit = this.fns.get(`tick.${name}`);
    if (hit !== undefined) return hit;
    const pair = this.deps.voidClos();
    const idx = this.mb.declareFunc(pair.fn, `%w.net.tick.${name}`);
    this.fns.set(`tick.${name}`, idx);
    const env = this.tickEnvT;
    const f = new Fn(1);
    const c = f.c;
    const SOCK = f.local(this.sockRef());
    const SRV = f.local(this.srvRef());
    const ERR = f.local(this.errRef);
    const X = f.local(EQ_REF);
    const N = f.local(I32);
    const fields: [number, number][] = [[T_SOCK, SOCK], [T_SRV, SRV], [T_ERR, ERR], [T_X, X], [T_N, N]];
    for (const [field, local] of fields) {
      c.localGet(0);
      c.refCast(env);
      c.structGet(env, field);
      c.localSet(local);
    }
    body(f, { sock: SOCK, srv: SRV, err: ERR, x: X, n: N });
    this.mb.setBody(idx, f.locals, c.bytes());
    return idx;
  },

  /** Push a tick-environment closure for `fn`: sock, srv, err, x, n. */
  closure(c: Code, fn: number, parts: { sock?: () => void; srv?: () => void; err?: () => void; x?: () => void; n?: () => void }): void {
    this.mb.declareFuncRef(fn);
    c.refFunc(fn);
    if (parts.sock) parts.sock();
    else c.refNull(this.sockType());
    if (parts.srv) parts.srv();
    else c.refNull(this.srvType());
    if (parts.err) parts.err();
    else c.refNull(this.deps.errType());
    if (parts.x) parts.x();
    else c.refNull(EQ_HEAP);
    if (parts.n) parts.n();
    else c.i32Const(0);
    c.structNew(this.tickEnvT);
  },

  /** process.nextTick(fn, ...) with the tick environment. */
  nextTick(c: Code, fn: number, parts: { sock?: () => void; srv?: () => void; err?: () => void; x?: () => void; n?: () => void }): void {
    this.closure(c, fn, parts);
    c.call(this.deps.nextTickEnqueue());
  },

  /** Call an error callback (null = nop) with `pushErr`'s error or null. */
  callCb(c: Code, pushCb: () => void, pushErr: () => void): void {
    const pair = this.deps.errClos();
    pushCb();
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    pushCb();
    pushErr();
    pushCb();
    c.structGet(pair.clos, 0);
    c.callRef(pair.fn);
    c.end();
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    ownerType: (typeof netbListenersPart)["ownerType"];
    ownerRef: (typeof netbListenersPart)["ownerRef"];
    listName: (typeof netbListenersPart)["listName"];
    addHelper: (typeof netbListenersPart)["addHelper"];
    removeHelper: (typeof netbListenersPart)["removeHelper"];
    emitHelper: (typeof netbListenersPart)["emitHelper"];
    countHelper: (typeof netbListenersPart)["countHelper"];
    countOf: (typeof netbListenersPart)["countOf"];
    tickFn: (typeof netbListenersPart)["tickFn"];
    closure: (typeof netbListenersPart)["closure"];
    nextTick: (typeof netbListenersPart)["nextTick"];
    callCb: (typeof netbListenersPart)["callCb"];
  }
}
