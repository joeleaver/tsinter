/* EventsBuilder part: adding a listener to the general family: the meta
 * events ('newListener' / 'removeListener'), the dynamic-mode listener
 * env and its thunk, the leak warning's named stop and the append.
 *
 * Installed on EventsBuilder.prototype by installPart (events.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { EQ_REF, BUCKET_EHEAD, BUCKET_ETAIL, BUCKET_N, ENTRY_NEXT, LENV_FN, LENV_SELF } from "./layout.js";
import type { EventsBuilder } from "../events.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const evAddPart = {
  /* ── the meta events ('newListener' / 'removeListener') ────────────── */

  /** `(root, affectedName) -> void` — fires ONE meta event (scr_ee_emit_
   * meta): the affected event's NAME as the whole one-string tuple,
   * through the SAME general dispatch (`emitDispatch`) any other event
   * uses — meta events are ordinary string-tuple events, never
   * special-cased at the bucket/entry level. Unconditional: an empty or
   * absent meta bucket is exactly what `emitDispatch` already no-ops on,
   * so there is no separate "has listener" gate to keep in sync with it. */
  fireMetaHelper(metaLit: "newListener" | "removeListener"): number {
    return this.cached(`fireMeta:${metaLit}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.strRef(), EQ_REF], []), `%w.ee.fireMeta.${metaLit}`);
      const c = new Code();
      const ROOT = 0, NAME = 1, CLOS = 2, ARR = 3;
      const envT = this.listenerEnvT();
      // A dynamic-mode entry (its clos is a listener env) carries the
      // listener as a dyn value: Node's (eventName, listener) pair. Every
      // other entry is a typed/static registration whose meta listeners
      // take at most the name (lowering/events/listeners.ts's own fence).
      c.localGet(CLOS);
      c.refTest(envT);
      c.ifVoid();
      c.i32Const(2);
      this.deps.boxStr(c, (x) => x.localGet(NAME));
      c.localGet(CLOS);
      c.refCast(envT);
      c.structGet(envT, LENV_FN);
      c.arrayNewFixed(this.deps.dynArrBufType(), 2);
      c.structNew(this.deps.dynArrStructType());
      c.localSet(ARR);
      c.else_();
      c.i32Const(1);
      this.deps.boxStr(c, (x) => x.localGet(NAME));
      c.arrayNewFixed(this.deps.dynArrBufType(), 1);
      c.structNew(this.deps.dynArrStructType());
      c.localSet(ARR);
      c.end();
      c.localGet(ROOT);
      this.deps.lit(c, metaLit);
      c.localGet(ARR);
      c.call(this.emitDispatch());
      c.drop(); // hadListeners is not observed here
      this.mb.setBody(idx, [this.deps.dynArrRef()], c.bytes());
      return idx;
    });
  },

  /* ── dynamic-mode listeners (lowering/events/dynamic.ts's family rule) ────────── */

  /** `$eeLenv {fn: dyn, self: dyn}` — the closure a dynamic-mode
   * registration stores as its entry's `clos`: the listener as a dyn
   * value and the emitter as the dyn value `this` reads inside it (a
   * class view; boxed undefined when the receiver has no view). */
  listenerEnvT(): number {
    if (this.listenerEnvTField !== null) return this.listenerEnvTField;
    this.listenerEnvTField = this.mb.openStructType("%w.ee.lenv", [
      { storage: this.deps.dynRef(), mutable: false }, // LENV_FN
      { storage: this.deps.dynRef(), mutable: false }, // LENV_SELF
      { storage: I32, mutable: false }, // a distinct shape: the marker against other (dyn, dyn) structs
    ]);
    return this.listenerEnvTField;
  },

  /** The entry thunk of a dynamic-mode registration (thunkSig's shape):
   * `this` = the emitter for the call's duration, then the listener
   * through the checked-dynamic call with the emitted arguments as they
   * are — JS-exact arity, no tuple. A throw stays pending for the
   * dispatch loop (which stops the pass), and the pop runs on that path
   * too (dyn.this's own bracket contract). */
  listenerEnvThunk(): number {
    return this.cached("listenerEnvThunk", () => {
      const idx = this.mb.declareFunc(this.deps.thunkSig(), "%w.ee.lenvThunk");
      const envT = this.listenerEnvT();
      const c = new Code();
      const CLOS = 0, ARGS = 1, ENV = 2, R = 3;
      c.localGet(CLOS);
      c.refCast(envT);
      c.localSet(ENV);
      c.localGet(ENV);
      c.structGet(envT, LENV_SELF);
      c.call(this.deps.thisPush());
      c.localGet(ENV);
      c.structGet(envT, LENV_FN);
      c.localGet(ARGS);
      this.deps.lit(c, "listener");
      c.call(this.deps.callFn());
      c.localSet(R);
      c.call(this.deps.thisPop());
      c.localGet(R);
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: envT }, this.deps.dynRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, n) -> void` — GH #208's named stop for Node's
   * MaxListenersExceededWarning: an add that leaves `n` listeners on one
   * event past a positive getMaxListeners() ends the program by name
   * (Node prints a pid-stamped deferred warning — SEMANTICS.md S055). */
  leakStop(): number {
    return this.cached("leakStop", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), I32], []), "%w.ee.leakStop");
      const c = new Code();
      const ROOT = 0, N = 1, M = 2;
      c.localGet(ROOT);
      c.call(this.getMaxOf());
      c.localTee(M);
      c.f64Const(0);
      c.f64Gt();
      c.localGet(N);
      c.f64ConvertI32U();
      c.localGet(M);
      c.f64Gt();
      c.i32And();
      c.ifVoid();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "EventEmitter's MaxListenersExceededWarning (more listeners on one event than getMaxListeners() allows) is not built (GH #208)"));
      c.end();
      this.mb.setBody(idx, [F64], c.bytes());
      return idx;
    });
  },

  /* ── add (general family) ──────────────────────────────────────────── */

  /** `(root, name, clos, thunk, once, prepend) -> void` — registers a
   * listener (scr_ee_add's insert half). `newListener` fires BEFORE the
   * add (Node's order — the listener count it reads is still the OLD
   * one); leak-warning is NOT yet built — see the file header. `once`/
   * `prepend` are compile-time constants at the plain `emitter.on` call
   * site (boolLit) but genuine runtime values at the shared onDyn
   * helper's call site — accepted as plain i32 either way. */
  entryAppend(): number {
    return this.cached("entryAppend", () => {
      const thunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.thunkSig() };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.deps.rootRef(), this.deps.strRef(), EQ_REF, thunkRef, EQ_REF, I32, I32], []),
        "%w.ee.entryAppend",
      );
      const c = new Code();
      const ROOT = 0, NAME = 1, CLOS = 2, THUNK = 3, ORIG = 4, ONCE = 5, PREPEND = 6, REG = 7, B = 8, E = 9;
      c.localGet(ROOT);
      c.call(this.regEnsure());
      c.localSet(REG);
      // newListener BEFORE the add (Node's order — a listener reading
      // listenerCount(name) here still sees the OLD count). A throw
      // inside a newListener handler leaves the exception pending but
      // the add still happens (Node's addListener has no try around it).
      c.localGet(ROOT);
      c.localGet(NAME);
      c.localGet(CLOS);
      c.call(this.fireMetaHelper("newListener"));
      c.localGet(REG);
      c.localGet(NAME);
      c.i32Const(0); // reserved: ordinary registration never creates one
      c.call(this.bucketEnsure());
      c.localSet(B);
      c.localGet(CLOS);
      c.localGet(THUNK);
      c.localGet(ORIG);
      c.localGet(ONCE);
      c.i32Const(0);
      c.refNull(this.entryT());
      c.structNew(this.entryT());
      c.localSet(E);
      c.localGet(PREPEND);
      c.ifVoid();
      // Prepend: empty bucket makes E both ends; otherwise E.next = old
      // head, head = E.
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_EHEAD);
      c.refIsNull();
      c.ifVoid();
      c.localGet(B);
      c.localGet(E);
      c.structSet(this.bucketT(), BUCKET_ETAIL);
      c.else_();
      c.localGet(E);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_EHEAD);
      c.structSet(this.entryT(), ENTRY_NEXT);
      c.end();
      c.localGet(B);
      c.localGet(E);
      c.structSet(this.bucketT(), BUCKET_EHEAD);
      c.else_();
      // Append: bucket.eTail == null ⇒ empty bucket, E becomes both ends.
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_ETAIL);
      c.refIsNull();
      c.ifVoid();
      c.localGet(B);
      c.localGet(E);
      c.structSet(this.bucketT(), BUCKET_EHEAD);
      c.else_();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_ETAIL);
      c.localGet(E);
      c.structSet(this.entryT(), ENTRY_NEXT);
      c.end();
      c.localGet(B);
      c.localGet(E);
      c.structSet(this.bucketT(), BUCKET_ETAIL);
      c.end();
      c.localGet(B);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_N);
      c.i32Const(1);
      c.i32Add();
      c.structSet(this.bucketT(), BUCKET_N);
      c.localGet(ROOT);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_N);
      c.call(this.leakStop());
      this.mb.setBody(idx, [this.regRef(), this.bucketRef(), this.entryRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<EventsBuilder> & PartMethods;

declare module "../events.js" {
  interface EventsBuilder {
    fireMetaHelper: (typeof evAddPart)["fireMetaHelper"];
    listenerEnvT: (typeof evAddPart)["listenerEnvT"];
    listenerEnvThunk: (typeof evAddPart)["listenerEnvThunk"];
    leakStop: (typeof evAddPart)["leakStop"];
    entryAppend: (typeof evAddPart)["entryAppend"];
  }
}
