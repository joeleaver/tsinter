/* HttpBuilder part: the listener lists (lib/events.js's on / once /
 * emit / remove over an http object's lists, and the socket's through
 * net), the internal closures, process.nextTick and the callbacks.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, Fn, type X } from "../asm.js";
import { F64, I32, type ValType } from "../module.js";
import type { NetList } from "../netb/lists.js";
import { EQ_HEAP, EQ_REF } from "./layout.js";
import type { HList } from "./lists.js";
import { T_A, T_B, T_C, T_D, T_N, T_X, type Env, type Parts } from "./env.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbListenersPart = {
  /* ── listener lists (lib/events.js's on / once / emit / remove) ────── */

  ownerT(spec: HList): number {
    return spec.owner === "inc" ? this.incT() : spec.owner === "out" ? this.outT() : spec.owner === "creq" ? this.creqT() : this.hsrvT();
  },

  pairOf(arg: HList["arg"] | "sock"): { clos: number; fn: number } {
    switch (arg) {
      case "void":
        return this.deps.voidClos();
      case "data":
        return this.deps.dataClos();
      case "err":
        return this.deps.errClos();
      case "reqres":
        return this.deps.reqResClos();
      case "inc":
        return this.deps.incClos();
      case "sock":
        return this.deps.sockClos();
    }
  },

  argTypes(arg: HList["arg"]): ValType[] {
    switch (arg) {
      case "void":
        return [];
      case "data":
        return [this.bytesRef];
      case "err":
        return [this.errRef];
      case "reqres":
        return [this.incRef(), this.resRef()];
      case "inc":
        return [this.incRef()];
    }
  },

  listName(spec: HList): string {
    return `${spec.owner}${spec.arr}`;
  },

  /** `(owner, clos, once, prepend)` */
  addFn(spec: HList): number {
    const T = this.ownerT(spec);
    return this.fn(`add.${this.listName(spec)}`, [this.ref(T), EQ_REF, I32, I32], [], (f, $) => {
      const [O, CL, ONCE, PRE] = [0, 1, 2, 3];
      const NA = f.local(this.ref(this.entArrT));
      const arr = $.get(T, spec.arr, $.l(O));
      const n = $.get(T, spec.n, $.l(O));
      $.if($.isNull(arr), () => $.set(T, spec.arr, $.l(O), $.anew(this.entArrT, $.i(4))));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.entArrT, $.shl($.alen(arr), $.i(1))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.entArrT, this.entArrT);
        $.set(T, spec.arr, $.l(O), $.l(NA));
      });
      const ent = $.new_(this.entT, $.l(CL), $.l(ONCE), $.i(0));
      $.if($.l(PRE), () => {
        $.do(arr, $.i(1), arr, $.i(0), n);
        f.c.arrayCopy(this.entArrT, this.entArrT);
        $.aset(this.entArrT, arr, $.i(0), ent);
      }, () => $.aset(this.entArrT, arr, n, ent));
      $.set(T, spec.n, $.l(O), $.add(n, $.i(1)));
    });
  },

  /** `(owner, entOrClos)` — remove the LAST entry whose entry or closure is
   * the value (removeListener's search order). */
  removeFn(spec: HList): number {
    const T = this.ownerT(spec);
    return this.fn(`remove.${this.listName(spec)}`, [this.ref(T), EQ_REF], [], (f, $) => {
      const [O, V] = [0, 1];
      const I = f.local(I32);
      const E = f.local(this.ref(this.entT));
      const arr = $.get(T, spec.arr, $.l(O));
      const n = $.get(T, spec.n, $.l(O));
      $.put(I, n);
      $.while($.gt($.l(I), $.i(0)), () => {
        $.put(I, $.sub($.l(I), $.i(1)));
        $.put(E, $.aget(this.entArrT, arr, $.l(I)));
        $.if($.or($.refEq($.l(E), $.l(V)), $.refEq($.get(this.entT, 0, $.l(E)), $.l(V))), () => {
          $.do(arr, $.l(I), arr, $.add($.l(I), $.i(1)), $.sub($.sub(n, $.l(I)), $.i(1)));
          f.c.arrayCopy(this.entArrT, this.entArrT);
          $.set(T, spec.n, $.l(O), $.sub(n, $.i(1)));
          $.aset(this.entArrT, arr, n, $.nul(this.entT));
          $.ret();
        });
      });
    });
  },

  /** `(owner)` — removeAllListeners(event). */
  removeAllFn(spec: HList): number {
    const T = this.ownerT(spec);
    return this.fn(`removeAll.${this.listName(spec)}`, [this.ref(T)], [], (f, $) => {
      $.set(T, spec.arr, $.l(0), $.nul(this.entArrT));
      $.set(T, spec.n, $.l(0), $.i(0));
    });
  },

  /** `(owner) -> i32` — listenerCount(event). */
  countFn(spec: HList): number {
    const T = this.ownerT(spec);
    return this.fn(`count.${this.listName(spec)}`, [this.ref(T)], [I32], (f, $) => $.do($.get(T, spec.n, $.l(0))));
  },

  /** `(owner[, args]) -> i32` — emit: the listeners as registered when the
   * emission starts, a once listener removed before it runs and run at
   * most once, stopping at the first that leaves an exception pending;
   * answers whether any listener was registered. An 'error' list with no
   * listener throws the error (the pending cell is set). */
  emitFn(spec: HList): number {
    const T = this.ownerT(spec);
    const argT = this.argTypes(spec.arg);
    return this.fn(`emit.${this.listName(spec)}`, [this.ref(T), ...argT], [I32], (f, $) => {
      const O = 0;
      const N = f.local(I32);
      const I = f.local(I32);
      const SNAP = f.local(this.ref(this.entArrT));
      const E = f.local(this.ref(this.entT));
      const pair = this.pairOf(spec.arg);
      const c = f.c;
      $.put(N, $.get(T, spec.n, $.l(O)));
      $.if($.eq($.l(N), $.i(0)), () => {
        if (spec.arg === "err") {
          c.localGet(1);
          this.deps.throwStack(c);
        }
        $.ret($.i(0));
      });
      $.put(SNAP, $.anew(this.entArrT, $.l(N)));
      $.do($.l(SNAP), $.i(0), $.get(T, spec.arr, $.l(O)), $.i(0), $.l(N));
      c.arrayCopy(this.entArrT, this.entArrT);
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(E, $.aget(this.entArrT, $.l(SNAP), $.l(I)));
        $.put(I, $.add($.l(I), $.i(1)));
        c.block();
        $.if($.get(this.entT, 1, $.l(E)), () => {
          $.do($.get(this.entT, 2, $.l(E)));
          c.brIf(1);
          $.set(this.entT, 2, $.l(E), $.i(1));
          $.run(this.removeFn(spec), $.l(O), $.l(E));
        });
        $.do($.cast(pair.clos, $.get(this.entT, 0, $.l(E))));
        for (let a = 0; a < argT.length; a++) c.localGet(1 + a);
        $.do($.get(pair.clos, 0, $.cast(pair.clos, $.get(this.entT, 0, $.l(E)))));
        c.callRef(pair.fn);
        $.if($.g(this.deps.excKind()), () => $.ret($.i(1)));
        c.end();
      });
      $.do($.i(1));
    });
  },

  /** Statement: emit and drop the answer. */
  emit($: A, spec: HList, owner: X, ...args: X[]): void {
    $.drop($.call(this.emitFn(spec), owner, ...args));
  },

  /** Statement: owner.on(event, clos) / once / prependListener. */
  on($: A, spec: HList, owner: X, clos: X, once = false, prepend = false): void {
    $.run(this.addFn(spec), owner, clos, $.i(once ? 1 : 0), $.i(prepend ? 1 : 0));
  },

  /** The same on a net socket's or server's list. */
  son($: A, list: NetList, owner: X, clos: X, once = false, prepend = false): void {
    $.run(this.net.addHelper(list), owner, clos, $.i(once ? 1 : 0), $.i(prepend ? 1 : 0));
  },

  soff($: A, list: NetList, owner: X, clos: X): void {
    $.run(this.net.removeHelper(list), owner, clos);
  },

  semit($: A, list: NetList, owner: X, ...args: X[]): X {
    return $.call(this.net.emitHelper(list), owner, ...args);
  },

  /* ── internal closures ────────────────────────────────────────────── */

  /** Declare one internal listener / tick of the given closure pair; the
   * body reads the environment's fields through the locals it is handed
   * (`arg` is the listener's own argument local, -1 for none). */
  closFn(
    name: string,
    kind: "void" | "data" | "err" | "sock" | "reqres" | "inc",
    body: ($: A, env: Env, f: Fn, arg: number) => void,
  ): number {
    const key = `clos.${name}`;
    const hit = this.fns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.pairOf(kind);
    const idx = this.mb.declareFunc(pair.fn, `%w.http.${name}`);
    this.fns.set(key, idx);
    const env = this.envT(pair, kind);
    const nparams = kind === "void" ? 1 : kind === "reqres" ? 3 : 2;
    const f = new Fn(nparams);
    const $ = new A(f);
    const e: Env = {
      a: f.local(EQ_REF),
      b: f.local(EQ_REF),
      c: f.local(EQ_REF),
      d: f.local(EQ_REF),
      n: f.local(I32),
      x: f.local(F64),
    };
    const fieldsOf: [number, number][] = [[T_A, e.a], [T_B, e.b], [T_C, e.c], [T_D, e.d], [T_N, e.n], [T_X, e.x]];
    for (const [field, local] of fieldsOf) $.put(local, $.get(env, field, $.cast(env, $.l(0))));
    body($, e, f, nparams > 1 ? 1 : -1);
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  },

  /** Push a closure for `fn` of the given pair with its environment. */
  clos($: A, fn: number, kind: "void" | "data" | "err" | "sock" | "reqres" | "inc", parts: Parts): X {
    return () => {
      const pair = this.pairOf(kind);
      const env = this.envT(pair, kind);
      this.mb.declareFuncRef(fn);
      $.c.refFunc(fn);
      (parts.a ?? (() => $.c.refNull(EQ_HEAP)))();
      (parts.b ?? (() => $.c.refNull(EQ_HEAP)))();
      (parts.c ?? (() => $.c.refNull(EQ_HEAP)))();
      (parts.d ?? (() => $.c.refNull(EQ_HEAP)))();
      (parts.n ?? (() => $.c.i32Const(0)))();
      (parts.x ?? (() => $.c.f64Const(0)))();
      $.c.structNew(env);
    };
  },

  /** process.nextTick(fn, ...) with the void closure environment. */
  nextTick($: A, fn: number, parts: Parts): void {
    this.clos($, fn, "void", parts)();
    $.c.call(this.deps.nextTickEnqueue());
  },

  /** A void tick / listener. */
  tick(name: string, body: ($: A, env: Env, f: Fn) => void): number {
    return this.closFn(name, "void", ($, e, f) => body($, e, f));
  },

  /** Cast an environment slot to a struct type. */
  as($: A, T: number, local: number): X {
    return $.cast(T, $.l(local));
  },

  /** After a call that may run a listener: an exception pending means the
   * program is dying — stop, exactly where Node's stack unwinds. */
  excReturn($: A, v?: X): void {
    $.if($.g(this.deps.excKind()), () => $.ret(v));
  },

  /** Call an error callback (null = nop) with the error or null. */
  callEcb($: A, cb: X, err: X): void {
    const pair = this.deps.errClos();
    $.if($.notNull(cb), () => {
      $.do(cb, err, $.get(pair.clos, 0, cb));
      $.c.callRef(pair.fn);
    });
  },

  /** Call a void closure (null = nop). */
  callVcb($: A, cb: X): void {
    const pair = this.deps.voidClos();
    $.if($.notNull(cb), () => {
      $.do(cb, $.get(pair.clos, 0, cb));
      $.c.callRef(pair.fn);
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    ownerT: (typeof httpbListenersPart)["ownerT"];
    pairOf: (typeof httpbListenersPart)["pairOf"];
    argTypes: (typeof httpbListenersPart)["argTypes"];
    listName: (typeof httpbListenersPart)["listName"];
    addFn: (typeof httpbListenersPart)["addFn"];
    removeFn: (typeof httpbListenersPart)["removeFn"];
    removeAllFn: (typeof httpbListenersPart)["removeAllFn"];
    countFn: (typeof httpbListenersPart)["countFn"];
    emitFn: (typeof httpbListenersPart)["emitFn"];
    emit: (typeof httpbListenersPart)["emit"];
    on: (typeof httpbListenersPart)["on"];
    son: (typeof httpbListenersPart)["son"];
    soff: (typeof httpbListenersPart)["soff"];
    semit: (typeof httpbListenersPart)["semit"];
    closFn: (typeof httpbListenersPart)["closFn"];
    clos: (typeof httpbListenersPart)["clos"];
    nextTick: (typeof httpbListenersPart)["nextTick"];
    tick: (typeof httpbListenersPart)["tick"];
    as: (typeof httpbListenersPart)["as"];
    excReturn: (typeof httpbListenersPart)["excReturn"];
    callEcb: (typeof httpbListenersPart)["callEcb"];
    callVcb: (typeof httpbListenersPart)["callVcb"];
  }
}
