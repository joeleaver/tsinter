/* DynBuilder part: the ambient receiver stack (dyn.this), the interned
 * constants (undefined, null, booleans), scalar boxing, and the helper
 * cache every helper goes through.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { dynBufType, emitBufCopyOwn, emitBufOwn } from "../dyn-array.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32, type ValType } from "../module.js";
import { UNDEF_F64_BITS, UNDEF_F64_SIGN_AND_QUIET } from "../undef.js";
import { CANONICAL_NAN } from "../assembler/consts/layout.js";
import { DK, DYN_KIND, DYN_REF, FN_NAME, EQ_HEAP } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynReceiverConstsPart = {
  /* ── the ambient receiver (dyn.this) ─────────────────────────────────
   * the deleted C runtime's push/pop/get stack, ported: a strictly nested
   * stack of dyn values over the SAME buffer shape jsonb/circular.ts's `seen`
   * circular-check stack uses (nullable buffer global, doubling growth
   * from 8, a separate length global) — one array shorter, since the
   * stored value already IS the payload (no wrapper struct/entry type
   * needed the way a "seen" frame's identity+edge bookkeeping does).
   *
   * PUSH SITES (measured against the deleted C runtime's dyn invoke,
   * matched exactly below): the OBJ arm's own-member call (`invoke()`'s
   * DK.OBJ arm — C pushed `recv`) and FUNC's apply/call (the explicit
   * thisArg, `args[0]` or undefined). C's third FUNC-kind push site — an
   * own property on the FUNC box itself (the
   * defineProperties-expando case) — has no wasm arm to bracket: this
   * backend's `invoke()` has no FUNC-own-property fallback at all
   * (unrelated pre-existing gap, falls to the generic not-a-function
   * tail), so there is nothing to wire there.
   *
   * Every push/pop pair below sits around exactly one `callFn()` call,
   * unconditionally popped after it returns — C's shape too: the
   * pending-flag exception protocol (never a wasm try/catch unwind)
   * means `scr_dyn_this_pop()` already runs on the throw path in C
   * because there IS no separate unwind edge, only the one fall-through
   * after the call returns. The wasm port is bracket-for-bracket the
   * same: `callFn()` returns (possibly null, exception pending) exactly
   * like `scr_dyn_call` does, and the pop below runs on that single
   * fall-through path regardless.
   *
   * SUSPENSION HAZARD, FENCED (not ported — statemachine.ts's
   * `checkEligible()`, `libCall:dyn.this:suspending`): a dyn FUNC boxed
   * from an async source function can suspend INSIDE `callFn()`'s
   * `callRef` at its first await and return a pending Promise
   * synchronously (statemachine.ts's wrapper/resume split — calling a
   * resumable function runs only state 0, then returns) — the pop below
   * then runs immediately, before the async body logically finishes.
   * Resumption (promises.ts's `drain()`) calls the stored continuation
   * directly, never through `invoke()`/`callFn()`, so a `dyn.this` read
   * AFTER that first await would see whatever is on the stack when the
   * microtask pump happens to run it, not the receiver this call bound
   * — a silent wrong answer no exact-value pin on the synchronous case
   * would catch. C's fiber-based lane has no such gap: a fiber
   * suspend/resume switches the OS stack under the call rather than
   * returning through it, so the C push/pop bracket really does span
   * the whole async body, awaits included — there is nothing to port
   * for that lane. Because every `this` read refused outright before
   * this file existed, ANY suspendable body reaching a `dyn.this` read
   * is a NEWLY OPENED window, so statemachine.ts's `checkEligible()`
   * refuses the WHOLE body the moment one appears anywhere in it
   * (before/after a suspension point undistinguished — conservative
   * over clever), before any lowering transforms it. See that file for
   * the fence itself; the bracket below stays exactly the C-matching
   * shape for every body that clears it. */

  thisStackBufType(): number {
    // Exactly arrVec()'s "dyn" element array, reused rather than
    // re-declared: types intern BY SHAPE (module.ts), so a second
    // declaration of `(array (mut (ref null $dyn)))` would collide with
    // this one anyway — asking for it by name is just honest about that.
    return dynBufType(this);
  },

  thisStackBuf(): number {
    this.thisStackBufG ??= this.mb.addGlobal(
      { kind: "ref", nullable: true, typeIndex: this.thisStackBufType() },
      true,
      (w) => {
        w.u8(0xd0); // ref.null
        w.sleb(this.thisStackBufType());
      },
    );
    return this.thisStackBufG;
  },

  thisStackLen(): number {
    this.thisStackLenG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const
      w.sleb(0);
    });
    return this.thisStackLenG;
  },

  /** %w.dyn.thisPush(v) — `scr_dyn_this_push_dyn` ported: append v,
   * growing the backing buffer by doubling from 8 on overflow (jsonb/circular.ts's
   * `jbEnter` growth, one array shorter). */
  thisPush(): number {
    return this.cached("thisPush", [this.dynRef()], [], (idx) => {
      const bufT = this.thisStackBufType();
      const c = new Code();
      const V = 0;
      const N = 1;
      const NB = 2;
      c.globalGet(this.thisStackLen());
      c.localSet(N);
      c.globalGet(this.thisStackBuf());
      c.refIsNull();
      c.ifVoid();
      c.i32Const(8);
      c.arrayNewDefault(bufT);
      c.globalSet(this.thisStackBuf());
      c.end();
      c.globalGet(this.thisStackBuf());
      c.arrayLen();
      c.localGet(N);
      c.i32LeU();
      c.ifVoid();
      c.globalGet(this.thisStackBuf());
      c.arrayLen();
      c.i32Const(1);
      c.i32Shl();
      c.arrayNewDefault(bufT);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.globalGet(this.thisStackBuf());
      c.i32Const(0);
      c.localGet(N);
      emitBufCopyOwn(this, c);
      c.localGet(NB);
      c.globalSet(this.thisStackBuf());
      c.end();
      c.globalGet(this.thisStackBuf());
      c.localGet(N);
      c.localGet(V);
      c.arraySet(bufT);
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.thisStackLen());
      this.mb.setBody(idx, [I32, { kind: "ref", nullable: true, typeIndex: bufT }], c.bytes());
    });
  },

  /** %w.dyn.thisPop() — `scr_dyn_this_pop` ported. The vacated slot is
   * left in place (frames are reused across pushes, exactly the
   * "seen" stack's rule) — nothing to release: WasmGC owns the entry,
   * unlike C's manual retain/release pair around the same bracket. */
  thisPop(): number {
    return this.cached("thisPop", [], [], (idx) => {
      const c = new Code();
      c.globalGet(this.thisStackLen());
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(this.thisStackLen());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.thisGet() — `scr_dyn_this_get` ported: the top-of-stack dyn
   * value, or the interned undefined singleton on an empty stack (the
   * strict-mode plain-call constant lowering/exprs/expr-function-forms.ts's `dyn.this` comment
   * names). */
  thisGet(): number {
    return this.cached("thisGet", [], [this.dynRef()], (idx) => {
      const c = new Code();
      c.globalGet(this.thisStackLen());
      c.i32Eqz();
      c.ifResult(this.dynRef());
      c.globalGet(this.undefinedGlobal());
      c.else_();
      c.globalGet(this.thisStackBuf());
      c.refAsNonNull();
      c.globalGet(this.thisStackLen());
      c.i32Const(1);
      c.i32Sub();
      emitBufOwn(this, c, "internal");
      c.refAsNonNull();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /* ── the interned constants ─────────────────────────────────────────── */

  /** THE immortal `undefined` — one const-initialized global, the C
   * runtime's `scr_dyn_undefined()` singleton. */
  undefinedGlobal(): number {
    return this.constGlobal(DK.UNDEF, 0);
  },

  nullGlobal(): number {
    return this.constGlobal(DK.NULL, 0);
  },

  /** `true`/`false` — scalar identity is by VALUE (scr_dyn_strict_eq), so
   * one shared box per value is unobservable. */
  boolGlobal(value: boolean): number {
    return this.constGlobal(DK.BOOL, value ? 1 : 0);
  },

  constGlobal(kind: number, num: number): number {
    const key = `${kind}:${num}`;
    const existing = this.consts.get(key);
    if (existing !== undefined) return existing;
    const dynT = this.dynT();
    const index = this.mb.addGlobal({ kind: "ref", nullable: false, typeIndex: dynT }, false, (w) => {
      w.u8(0x41); // i32.const kind
      w.sleb(kind);
      w.u8(0x44); // f64.const num
      w.f64(num);
      w.u8(0xd0); // ref.null eq
      w.sleb(EQ_HEAP);
      w.u8(0xfb); // struct.new $dyn
      w.uleb(0x00);
      w.uleb(dynT);
    });
    this.consts.set(key, index);
    return index;
  },

  /* ── construction (the scalar arms of the C emitter's to-dyn walkers) ── */

  /** Box an f64 the caller pushes: `scr_dyn_new_num`. A slot's undefined
   * (SEMANTICS.md S119) becomes the dynamic undefined, and a NaN arithmetic
   * made of it the canonical NaN, so no box carries the slot's payload
   * (GH #939). */
  boxNum(c: Code, pushValue: (c: Code) => void): void {
    if (!this.deps.undefSlots) {
      this.boxSureNum(c, pushValue);
      return;
    }
    pushValue(c);
    c.call(this.boxSlotNumFn());
  },

  /** boxNum for a value that is surely a number (sure-numbers.ts), kept bit
   * for bit: one read from bytes, a length, an index, a parsed number, or
   * arithmetic on what boxes hold. Any other value goes through boxNum. */
  boxSureNum(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.NUM);
    pushValue(c);
    c.refNull(EQ_HEAP);
    c.structNew(this.dynT());
  },

  /** (f64) → $dyn: boxNum's box of what a number slot holds. */
  boxSlotNumFn(): number {
    return this.cached("boxSlotNum", [F64], [this.dynRef()], (idx) => {
      const c = new Code();
      const box = (): void => {
        this.boxSureNum(c, (x) => x.localGet(0));
        c.return_();
        c.end();
      };
      c.localGet(0);
      c.localGet(0);
      c.f64Eq();
      c.ifVoid();
      box();
      c.localGet(0);
      c.i64ReinterpretF64();
      c.i64Const(UNDEF_F64_BITS);
      c.i64Eq();
      c.ifVoid();
      c.globalGet(this.undefinedGlobal());
      c.return_();
      c.end();
      c.localGet(0);
      c.i64ReinterpretF64();
      c.i64Const(UNDEF_F64_SIGN_AND_QUIET);
      c.i64Or();
      c.i64Const(UNDEF_F64_BITS | UNDEF_F64_SIGN_AND_QUIET);
      c.i64Ne();
      c.ifVoid();
      box();
      this.boxSureNum(c, (x) => x.f64Const(CANONICAL_NAN));
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** Box an i32 boolean the caller pushes: `scr_dyn_new_bool`. The flag
   * widens into `num` — see the header's payload conventions. */
  boxBool(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.BOOL);
    pushValue(c);
    c.f64ConvertI32U();
    c.refNull(EQ_HEAP);
    c.structNew(this.dynT());
  },

  /** Box a string the caller pushes: `scr_dyn_new_str`. The tier's string
   * IS the payload — no copy, no wrapper (they are immutable). */
  boxStr(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.STR);
    c.f64Const(0);
    pushValue(c);
    c.structNew(this.dynT());
  },

  /** Declare-then-build, interned by NAME: the index is published before
   * the body runs, so a helper may call itself (pathRender recurses) and
   * may pull in the others without re-entering here. */
  /** Was helper `name` built (requested at least once)? */
  built(name: string): boolean {
    return this.fns.has(name);
  },

  /** A function's `name` as a property read sees it (Get(F, "name"): a
   * redefined own `name` first, then the box's), "" for a non-string —
   * where Node's own code reads `fn.name` (an error's "Received function
   * <name>"). */
  fnNameProp(): number {
    return this.cached("fnNameProp", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const P = 1;
      // A builder without the module's fence (a unit-test harness that
      // builds this helper alone) has no property reads to consult: the
      // box's own name.
      if (this.deps.fence === undefined) {
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_NAME);
        c.refIsNull();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "");
        c.else_();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_NAME);
        c.end();
        this.mb.setBody(idx, [], c.bytes());
        return;
      }
      c.localGet(0);
      this.deps.lit(c, "name");
      c.i32Const(0);
      c.call(this.keyGet());
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "");
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Ne();
      c.ifVoid();
      this.deps.lit(c, "");
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  },

  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.dyn.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  },

  /** Emits `if (kind == k) { arm(); return }` — the shape every helper
   * below is a list of, and C's switch arms one for one. */
  arm(c: Code, kindLocal: number, kinds: number[], arm: () => void): void {
    kinds.forEach((k, i) => {
      c.localGet(kindLocal);
      c.i32Const(k);
      c.i32Eq();
      if (i > 0) c.i32Or();
    });
    c.ifVoid();
    arm();
    c.return_();
    c.end();
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    thisStackBufType: (typeof dynReceiverConstsPart)["thisStackBufType"];
    thisStackBuf: (typeof dynReceiverConstsPart)["thisStackBuf"];
    thisStackLen: (typeof dynReceiverConstsPart)["thisStackLen"];
    thisPush: (typeof dynReceiverConstsPart)["thisPush"];
    thisPop: (typeof dynReceiverConstsPart)["thisPop"];
    thisGet: (typeof dynReceiverConstsPart)["thisGet"];
    undefinedGlobal: (typeof dynReceiverConstsPart)["undefinedGlobal"];
    nullGlobal: (typeof dynReceiverConstsPart)["nullGlobal"];
    boolGlobal: (typeof dynReceiverConstsPart)["boolGlobal"];
    constGlobal: (typeof dynReceiverConstsPart)["constGlobal"];
    boxNum: (typeof dynReceiverConstsPart)["boxNum"];
    boxSureNum: (typeof dynReceiverConstsPart)["boxSureNum"];
    boxSlotNumFn: (typeof dynReceiverConstsPart)["boxSlotNumFn"];
    boxBool: (typeof dynReceiverConstsPart)["boxBool"];
    boxStr: (typeof dynReceiverConstsPart)["boxStr"];
    built: (typeof dynReceiverConstsPart)["built"];
    fnNameProp: (typeof dynReceiverConstsPart)["fnNameProp"];
    cached: (typeof dynReceiverConstsPart)["cached"];
    arm: (typeof dynReceiverConstsPart)["arm"];
  }
}
