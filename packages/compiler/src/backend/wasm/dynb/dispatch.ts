/* DynBuilder part: prototype-method dispatch's shared pieces: the HANDLE
 * kind's names and fences, not-a-function, the callback gate and call,
 * index arguments, and the nullish receiver.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { VEC_LEN } from "../dyn-array.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, DYN_NUM } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynDispatchPart = {
  /* ── prototype-method DISPATCH (scr_dyn_invoke) ───────────────────────
   *
   * `recv.m(args)` where `m` is a name more than one dyn-representable
   * prototype declares, so a stored-member read would silently mis-answer
   * real methods. C's honesty ladder, per (kind, name):
   *
   *   - implemented: JS-exact semantics;
   *   - the name IS on that kind's JS prototype but has no implementation
   *     here: a LOUD "not supported yet" Error, never a wrong answer
   *     (SEMANTICS.md S023 names every pair that takes this rung, and the
   *     non-number index argument that takes it from any receiver);
   *   - the name is not on that kind's prototype: Node's own
   *     "<spelling> is not a function", because that IS the JS answer;
   *   - OBJ: the own member calls (own properties shadow prototypes in JS
   *     too), otherwise the same is-not-a-function;
   *   - undefined/null: Node's "Cannot read properties of ...".
   *
   * ONE HELPER PER METHOD NAME, not one cascade. C compares `method`
   * against every name with `strcmp` because a shared runtime function
   * cannot know its caller; here the name is a COMPILE-TIME constant at
   * every dynInvoke site, so the cascade collapses into a per-name helper
   * that dispatches on the receiver's KIND alone — and the ladder's third
   * rung falls out statically, because a name no other prototype declares
   * simply has no arm but ARR's (or STR's, or OBJ's own-member one) and
   * lands on the shared is-not-a-function tail. That is also why the
   * HANDLE-only names (`on`, `write`, `end`, `listen`, ...) need no
   * refusal: their helpers are complete and JS-exact on every kind this
   * tier can build. The two texts the ladder needs per name — the nullish
   * read and the unsupported fence — become interned LITERALS rather than
   * runtime concatenations, for the same reason.
   *
   * `args` is the ordinary dyn vector `dynCall` builds; `what` is the
   * callee's compile-time source spelling (SEMANTICS.md S018's string).
   * A null answer means an exception is pending, exactly C's contract. */

  /** INC-29 U1: does this module box node:net handles? */
  handleLive(): boolean {
    return this.deps.handle !== undefined;
  },

  /** #227: the fences' name for a handle ("net handle", "fetch value"). */
  handleNoun(): string {
    return this.deps.handle?.noun ?? "net handle";
  },

  /** INC-29 U1: the loud fence for an operation the handle surface does
   * not model (a plain Error, the invoke ladder's own stance). */
  handleFence(c: Code, what: string): void {
    this.deps.fence(c, (x) => this.deps.lit(x, `${what} on a ${this.handleNoun()} is not supported yet`));
  },

  /** INC-29 U1: push the handle's class name from its tag in DYN_NUM. */
  handleClassName(c: Code, d: () => void, prefix: string): void {
    const more = this.deps.handle?.classNames;
    if (more !== undefined) {
      // INC-29 U2: http's handles (tags 3..6) name their classes too.
      for (const [tag, name] of more) {
        d();
        c.structGet(this.dynT(), DYN_NUM);
        c.f64Const(tag);
        c.f64Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, `${prefix}${name}`);
        c.else_();
      }
      d();
      c.structGet(this.dynT(), DYN_NUM);
      c.f64Const(1);
      c.f64Eq();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, `${prefix}Socket`);
      c.else_();
      this.deps.lit(c, `${prefix}Server`);
      c.end();
      for (let i = 0; i < more.length; i++) c.end();
      return;
    }
    d();
    c.structGet(this.dynT(), DYN_NUM);
    c.f64Const(1);
    c.f64Eq();
    c.ifResult(this.deps.strRef());
    this.deps.lit(c, `${prefix}Socket`);
    c.else_();
    this.deps.lit(c, `${prefix}Server`);
    c.end();
  },

  /** %w.dyn.notFn(what) — Node's catchable "<what> is not a function",
   * `dyn_throw_not_fn`. The CALLER pushes the null result and returns. */
  notFn(): number {
    return this.cached("notFn", [this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const MSG = 1;
      c.localGet(0);
      this.deps.lit(c, " is not a function");
      c.call(this.deps.concat());
      c.localSet(MSG);
      this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      this.mb.setBody(idx, [this.deps.strRef()], c.bytes());
    });
  },

  /** %w.dyn.cbGate(args) → i32 — the callable-callback test every
   * callback-taking array method opens with (`dyn_cb_check`): argument 0
   * must be a FUNC, and anything else throws JS's own
   * "<desc> is not a function" with V8's TYPED rendering of the operand
   * (see `v8Desc` — the C runtime renders its ToString image instead).
   * Answers 0 with the exception pending.
   *
   * `short` is `%TypedArray%.prototype.map`'s: alone among them it names
   * the operand by v8Str ("5 is not a function", not "number 5"). */
  cbGate(short = false): number {
    return this.cached(short ? "cbGateShort" : "cbGate", [this.arrRef()], [I32], (idx) => {
      const c = new Code();
      const CB = 1;
      const MSG = 2;
      c.localGet(0);
      c.structGet(this.deps.arrVec().struct, VEC_LEN);
      c.i32Eqz();
      c.ifResult(this.dynRef());
      c.globalGet(this.undefinedGlobal());
      c.else_();
      this.arrOwn(c, (x) => x.localGet(0), (x) => x.i32Const(0), "arg");
      c.end();
      c.localTee(CB);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(CB);
      c.call(short ? this.v8Str() : this.v8Desc());
      this.deps.lit(c, " is not a function");
      c.call(this.deps.concat());
      c.localSet(MSG);
      this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      c.i32Const(0);
      this.mb.setBody(idx, [this.dynRef(), this.deps.strRef()], c.bytes());
    });
  },

  /** %w.dyn.callCb(cb, item, i, recv) — `dyn_call_cb`: the three
   * arguments JS hands an array callback, in a fresh vector. Null means
   * the callback threw. */
  callCb(): number {
    return this.cached(
      "callCb",
      [this.dynRef(), this.dynRef(), I32, this.dynRef()],
      [this.dynRef()],
      (idx) => {
        const c = new Code();
        const V = 4;
        this.pushNewArr(c);
        c.localSet(V);
        c.localGet(V);
        c.localGet(1);
        c.call(this.arrPush());
        c.localGet(V);
        this.boxSureNum(c, (x) => {
          x.localGet(2);
          x.f64ConvertI32U();
        });
        c.call(this.arrPush());
        c.localGet(V);
        c.localGet(3);
        c.call(this.arrPush());
        c.localGet(0);
        c.localGet(V);
        // C's `what` for a callback frame, verbatim: a throw from inside
        // the callback carries its own message, so this only surfaces
        // when the callback slot holds a non-function — which the gate
        // above already rejected.
        this.deps.lit(c, "callback");
        c.call(this.callFn());
        this.mb.setBody(idx, [this.arrRef()], c.bytes());
      },
    );
  },

  /** %w.dyn.idxArg(args, i, dflt, undefTo, nanTo, what) → f64 —
   * `dyn_index_arg`: ToIntegerOrInfinity over an OPTIONAL index
   * argument. A number truncates toward zero; ANY OTHER KIND throws the
   * loud fence rather than guessing, because Node would ToNumber-coerce
   * it and this tier has no coercion. The caller tests the pending flag.
   *
   * THE THREE f64s ARE THREE SPEC BRANCHES, and they are declared in the
   * order the tests below fire, so a call site reads top to bottom:
   * `dflt` for an ABSENT argument, `undefTo` for one PRESENT and
   * `undefined`, `nanTo` for a number that is NaN. Most methods answer
   * all three with the same value and pass it three times; the two that
   * do not are the reason this is not one parameter.
   *
   * `Array.prototype.lastIndexOf` separates dflt from undefTo. ECMA-262
   * branches on argument PRESENCE — "if fromIndex is present, let n be
   * ToIntegerOrInfinity(fromIndex), else let n be len - 1" — so an
   * explicit `undefined` is present and coerces to 0, searching index 0
   * alone: `[1,2,3,1,2,3].lastIndexOf(2, undefined)` is -1 where the
   * absent form answers 4. Every other index argument in this file
   * spells its default AS the undefined case ("if end is undefined, let
   * relativeEnd be len"), so the two coincide and cannot be told apart.
   *
   * `String.prototype.lastIndexOf` separates nanTo. It runs ToNumber
   * and then maps NaN to +∞ (`"abcabc".lastIndexOf("a", NaN)` is 3, the
   * whole string) where everything else takes ToIntegerOrInfinity's
   * NaN → 0. Both spellings are JS-exact for their own method; passing
   * the values in keeps each split visible at the call site instead of
   * hidden here. */
  idxArg(): number {
    return this.cached(
      "idxArg",
      [this.arrRef(), I32, F64, F64, F64, this.deps.strRef()],
      [F64],
      (idx) => {
        const c = new Code();
        const A = 6;
        const MSG = 7;
        const N = 8;
        c.localGet(1);
        c.localGet(0);
        c.structGet(this.deps.arrVec().struct, VEC_LEN);
        c.i32GeU();
        c.ifVoid();
        c.localGet(2);
        c.return_();
        c.end();
        this.arrOwn(c, (x) => x.localGet(0), (x) => x.localGet(1), "arg");
        c.localSet(A);
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.ifVoid();
        // PRESENT and undefined — not the same question as absent, for
        // the one method whose spec branches on presence.
        c.localGet(3);
        c.return_();
        c.end();
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.NUM);
        c.i32Eq();
        c.ifVoid();
        // NaN is the only double that fails `n == n`.
        c.localGet(A);
        c.structGet(this.dynT(), DYN_NUM);
        c.localGet(A);
        c.structGet(this.dynT(), DYN_NUM);
        c.f64Ne();
        c.ifResult(F64);
        c.localGet(4);
        c.else_();
        c.localGet(A);
        c.structGet(this.dynT(), DYN_NUM);
        c.f64Trunc();
        c.end();
        c.return_();
        c.end();
        // A string, boolean or null index: ToNumber as JS runs it (no user
        // code can run for a primitive), then the same NaN/truncate rule —
        // `xs.splice("2", "1")` is `xs.splice(2, 1)` in Node (unit H).
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.STR);
        c.i32Eq();
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.BOOL);
        c.i32Eq();
        c.i32Or();
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.localGet(A);
        c.call(this.deps.jsToNumber());
        c.localSet(N);
        c.localGet(N);
        c.localGet(N);
        c.f64Ne();
        c.ifResult(F64);
        c.localGet(4);
        c.else_();
        c.localGet(N);
        c.f64Trunc();
        c.end();
        c.return_();
        c.end();
        c.localGet(5);
        this.deps.lit(c, ": non-number index arguments on a dynamic receiver are not supported yet");
        c.call(this.deps.concat());
        c.localSet(MSG);
        this.deps.fence(c, (x) => x.localGet(MSG));
        c.f64Const(0);
        this.mb.setBody(idx, [this.dynRef(), this.deps.strRef(), F64], c.bytes());
      },
    );
  },

  /** %w.dyn.relIdx(rel, len) → i32 — JS's relative-index normalization,
   * `dyn_rel_index`: negatives count from the end and clamp at 0,
   * positives clamp at `len`. Both clamps happen BEFORE the truncation,
   * so the `i32.trunc_f64_s` below can never see an out-of-range double. */
  relIdx(): number {
    return this.cached("relIdx", [F64, I32], [I32], (idx) => {
      const c = new Code();
      const R = 2;
      c.localGet(0);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.localGet(1);
      c.f64ConvertI32U();
      c.localGet(0);
      c.f64Add();
      c.localTee(R);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(R);
      c.i32TruncF64S();
      c.end();
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.f64ConvertI32U();
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(1);
      c.else_();
      c.localGet(0);
      c.i32TruncF64S();
      c.end();
      this.mb.setBody(idx, [F64], c.bytes());
    });
  },

  /** %w.dyn.strLastIdx(s, needle, from) → f64 —
   * String.prototype.lastIndexOf's backward scan. The tier's string
   * surface has no lastIndexOf of its own (strings.ts stops at
   * `indexOf`), so this is the one place it exists: `matchAt` from the
   * start position down, which answers that position for the empty
   * needle exactly as JS does.
   *
   * `from` takes the spec's clamp to [0, len] — NOT the relative-index
   * treatment `Array.prototype.lastIndexOf` gives its own argument. A
   * string position never counts from the end (`"abcabc"
   * .lastIndexOf("a", -1)` is 0, not 3), which is the whole reason the
   * clamp lives here rather than at the shared `relIdx`. It mirrors
   * `%w.str.indexOf`, which clamps its `from` the same way. */
  strLastIdx(): number {
    return this.cached(
      "strLastIdx",
      [this.deps.strRef(), this.deps.strRef(), F64],
      [F64],
      (idx) => {
        const c = new Code();
        const I = 3;
        const L = 4;
        c.localGet(0);
        c.arrayLen();
        c.localSet(L);
        c.localGet(2);
        c.f64Const(0);
        c.f64Le();
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        c.localGet(2);
        c.localGet(L);
        c.f64ConvertI32U();
        c.f64Ge();
        c.ifResult(I32);
        c.localGet(L);
        c.else_();
        c.localGet(2);
        c.i32TruncF64S();
        c.end();
        c.end();
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(0);
        c.localGet(1);
        c.localGet(I);
        c.call(this.deps.strMatchAt());
        c.ifVoid();
        c.localGet(I);
        c.f64ConvertI32U();
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Eqz();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.f64Const(-1);
        this.mb.setBody(idx, [I32, I32], c.bytes());
      },
    );
  },

  /** %w.dyn.nullishRecv:&lt;method&gt;(recv) — the TypeError a NULLISH
   * receiver earns, with the member name folded in at COMPILE time (the
   * helper is per-name, like `invoke` below). Throws and returns; the
   * caller tests the pending flag.
   *
   * It is a helper of its own because the throw has to happen at the
   * MEMBER GET, which in `u.m(f())` is before `f()` runs — so the emitter
   * calls this the moment the receiver is evaluated and `invoke`'s
   * arguments are never built. `invoke` opens with the same call, which
   * keeps one spelling of the message and leaves the ladder's first rung
   * real for any future caller that has its arguments already. */
  nullishRecv(method: string): number {
    return this.cached(`nullishRecv:${method}`, [this.dynRef()], [], (idx) => {
      const c = new Code();
      const K = 1;
      const MSG = 2;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, `Cannot read properties of undefined (reading '${method}')`);
      c.else_();
      this.deps.lit(c, `Cannot read properties of null (reading '${method}')`);
      c.end();
      c.localSet(MSG);
      this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      c.end();
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    handleLive: (typeof dynDispatchPart)["handleLive"];
    handleNoun: (typeof dynDispatchPart)["handleNoun"];
    handleFence: (typeof dynDispatchPart)["handleFence"];
    handleClassName: (typeof dynDispatchPart)["handleClassName"];
    notFn: (typeof dynDispatchPart)["notFn"];
    cbGate: (typeof dynDispatchPart)["cbGate"];
    callCb: (typeof dynDispatchPart)["callCb"];
    idxArg: (typeof dynDispatchPart)["idxArg"];
    relIdx: (typeof dynDispatchPart)["relIdx"];
    strLastIdx: (typeof dynDispatchPart)["strLastIdx"];
    nullishRecv: (typeof dynDispatchPart)["nullishRecv"];
  }
}
