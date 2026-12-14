/* DynBuilder part: the FUNC payload: the thunk signature, the function
 * box, the placeholder fences, and callFn.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { FN_PROTO_STUB } from "../../../ir/nodes.js";
import { VEC_LEN } from "../dyn-array.js";
import { I32, type FieldType, type ValType } from "../module.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, FN_CLOS, FN_THUNK, FN_SIG, FN_NAME, FN_PROTO, EQ_HEAP } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynFuncPart = {
  /* ── the FUNC payload ───────────────────────────────────────────────── */

  /** The uniform call-glue signature every emitted thunk has: the boxed
   * closure (as `eq`, cast back inside), the argument vector, answering an
   * owned dyn. C's `ScrDynThunk` with the (args, argc) pair collapsed into
   * the vector that already carries its own length. A mismatch leaves the
   * catchable path-annotated TypeError pending and answers null, exactly
   * C's contract. */
  thunkSig(): number {
    this.thunkSigType ??= this.mb.funcType(
      [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }, this.arrRef()],
      [this.dynRef()],
    );
    return this.thunkSigType;
  },

  /** `$dynFn` — the FUNC payload. Keyed by MEANING like `$dyn` itself:
   * a later `ref.cast` has to be able to name this struct alone. */
  fnT(): number {
    this.fnType ??= this.mb.openStructType("dyn:fn", this.fnFields());
    return this.fnType;
  },

  /** `$dynFn`'s fields (FN_CLOS .. FN_PROTO), which its subtypes repeat
   * first (U8e ic-call.ts `$dynFnDirect<N>`). */
  fnFields(): FieldType[] {
    return [
      { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: this.thunkSig() }, mutable: false },
      { storage: I32, mutable: false },
      { storage: this.deps.strRef(), mutable: false },
      { storage: I32, mutable: false },
      { storage: this.deps.strRef(), mutable: false },
      { storage: I32, mutable: false },
    ];
  },

  fnRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.fnT() };
  },

  /** Wrap a `$dynFn` payload the caller pushes into a FUNC box. */
  boxFunc(c: Code, pushFn: (c: Code) => void): void {
    c.i32Const(DK.FUNC);
    c.f64Const(0);
    pushFn(c);
    c.structNew(this.dynT());
  },

  /** From a `$dyn` the caller pushes, its FUNC payload. */
  fnPayload(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.fnT());
  },

  /** In a keyGet over the FUNC box in local 0: a call-time fence stub
   * with no visible definition (FN_PROTO_STUB) stops by name rather than
   * answer its stand-in `what`. */
  stubFence(c: Code, what: string, pushFn: (c: Code) => void = (x) => x.localGet(0)): void {
    this.fnPayload(c, pushFn);
    c.structGet(this.fnT(), FN_PROTO);
    c.i32Const(FN_PROTO_STUB);
    c.i32And();
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, `a function that cannot run in this build (a call through it stops by name) whose definition this build cannot see: its ${what} is not supported yet`));
    c.unreachable();
    c.end();
  },

  /** Build the whole FUNC box from its five operands —
   * `scr_dyn_new_func`. The CLOSURE the caller pushes must be the boxed
   * value's OWN closure (the interned per-function global, or the
   * capturing env's `struct.new`), never the calling ABI's dead
   * `ref.null` argument: FN_CLOS is `eq`, `ref.eq(null, null)` is TRUE,
   * and two functions boxed with a null closure would answer `f === g`
   * true. C is immune because a ScrClosure is always a real pointer; here
   * the discipline is the caller's. `pushName` pushes NULL for an
   * anonymous value — never the empty string, which keyGet's `name` arm
   * substitutes at READ time (C's `d->v.fn.name ? : ""`). `direct`
   * (U8e, ic-call.ts) makes the box a `$dynFnDirect<N>` carrying that
   * direct thunk. */
  boxFn(
    c: Code,
    pushClos: (c: Code) => void,
    pushThunk: (c: Code) => void,
    sig: number,
    pushName: (c: Code) => void,
    arity: number | ((c: Code) => void),
    pushSrc?: (c: Code) => void,
    pushProto?: (c: Code) => void,
    direct?: { type: number; push: (c: Code) => void },
  ): void {
    this.boxFunc(c, (x) => {
      pushClos(x);
      pushThunk(x);
      x.i32Const(sig);
      pushName(x);
      if (typeof arity === "number") x.i32Const(arity);
      else arity(x);
      if (pushSrc !== undefined) pushSrc(x);
      else x.refNull(this.deps.strType());
      if (pushProto !== undefined) pushProto(x);
      else x.i32Const(0);
      // U8e: a box with a direct entry is the `$dynFnDirect<N>` subtype,
      // its direct thunk after the `$dynFn` fields (ic-call.ts).
      if (direct !== undefined) {
        direct.push(x);
        x.structNew(direct.type);
      } else {
        x.structNew(this.fnT());
      }
    });
  },

  /** %w.dyn.call(d, args, what) → the call's result — `scr_dyn_call`
   * ported. A non-FUNC callee throws Node's catchable
   * "<what> is not a function" (SEMANTICS.md S018: `what` is the source
   * spelling the lowering threaded through, which V8 re-renders from its
   * own AST for a few shapes); a FUNC callee dispatches through its boxed
   * thunk, which owns the per-argument validation because it is the piece
   * compiled per SIGNATURE. Args ride the vector the caller built; a null
   * answer means the thunk left an exception pending, exactly C's
   * contract.
   *
   * PLACEHOLDER RESCUE (increment 21 stage B review watch item): a FUNC
   * value CAN be a `nativeMethodPlaceholderHelper` placeholder — one of
   * the six Number.prototype names extracted via destructuring
   * (`const { toFixed } = 5;`), which is a real FUNC box with a NULL
   * thunk (its whole reason to be a placeholder rather than a real
   * closure). Calling it via the ORIGINAL `callRef` path unconditionally
   * would `call_ref` a null reference — a bare wasm trap where Node
   * either produces real output (`.call`/`.apply` with a Number `this`,
   * 2084's own corpus need) or throws a real, catchable, EXACT-message
   * TypeError (a bare/mismatched-receiver call — oracle-measured,
   * scratchpad/oracle2/watch-item.mjs + placeholder-six.mjs: uniformly
   * "Number.prototype.<name> requires that 'this' be a Number" for all
   * six names). getProp's OWN dispatch helper already fences every OTHER
   * prototype's members at the READ, before a placeholder could ever be
   * minted (F1/F2's own doc) — so a null-thunk FUNC reaching here is
   * ALWAYS one of exactly these six names; the dispatch below does not
   * need to handle any other prototype. */
  callFn(): number {
    return this.cached(
      "call",
      [this.dynRef(), this.arrRef(), this.deps.strRef()],
      [this.dynRef()],
      (idx) => {
        const dynT = this.dynT();
        const fnT = this.fnT();
        const dynRef = this.dynRef();
        const strRef = this.deps.strRef();
        const thunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.thunkSig() };
        const c = new Code();
        const MSG = 3;
        const THUNK = 4;
        const NAME = 5;
        const RECV = 6;
        const ARG0 = 7;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.ifVoid();
        c.localGet(2);
        this.deps.lit(c, " is not a function");
        c.call(this.deps.concat());
        c.localSet(MSG);
        this.deps.throwTypeError(c, (x) => x.localGet(MSG));
        c.refNull(dynT);
        c.return_();
        c.end();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_THUNK);
        c.localTee(THUNK);
        c.refIsNull();
        c.ifResult(dynRef);
        {
          // A constructor read off a dynamic value (SIG -2, the emitter's
          // ctorGetHelper — an error's class, Number, String, Boolean,
          // Array): a name-carrying stand-in, not callable here.
          // SIG -3: the same stand-in for a class Node defines in JavaScript.
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(fnT, FN_SIG);
          c.i32Const(-2);
          c.i32Eq();
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(fnT, FN_SIG);
          c.i32Const(-3);
          c.i32Eq();
          c.i32Or();
          c.ifVoid();
          this.deps.fence(c, (x) =>
            this.deps.lit(x, "calling a constructor read from a dynamic value (`x.constructor`) is not supported yet on the wasm lane"));
          c.refNull(dynT);
          c.return_();
          c.end();
          // A placeholder (nativeMethodPlaceholderHelper's null-thunk
          // FUNC): FN_NAME carries the extracted Number.prototype name
          // directly (a plain strRef field, set to the same value as
          // FN_CLOS for exactly this reason). getProp's own dispatch
          // fences every OTHER prototype's members before a placeholder
          // could ever be minted, so this is always one of the six.
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(fnT, FN_NAME);
          c.localSet(NAME);
          c.call(this.thisGet());
          c.localSet(RECV);
          // arg 0 (the ONLY argument any modeled name here reads),
          // undefined past the end.
          c.localGet(1);
          c.structGet(this.deps.arrVec().struct, VEC_LEN);
          c.i32Eqz();
          c.ifResult(dynRef);
          c.globalGet(this.undefinedGlobal());
          c.else_();
          this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
          c.end();
          c.localSet(ARG0);
          c.localGet(RECV);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.NUM);
          c.i32Eq();
          c.ifResult(dynRef);
          {
            c.localGet(NAME);
            this.deps.lit(c, "toFixed");
            c.call(this.deps.strEq());
            c.ifResult(dynRef);
            this.boxStr(c, (x) => {
              x.localGet(RECV);
              x.structGet(dynT, DYN_NUM);
              x.localGet(ARG0);
              // Full ToNumber (review round 1, SB4) — the SAME coercion
              // the invoke() ladder's own toFixed call site now applies,
              // for the SAME reason: a non-NUM argument (a string digits
              // count, `undefined` past the end) is a real shape, not
              // just an unmeasured one.
              x.call(this.deps.jsToNumber());
              x.call(this.deps.toFixed());
            });
            c.else_();
            {
              c.localGet(NAME);
              this.deps.lit(c, "toString");
              c.call(this.deps.strEq());
              c.ifResult(dynRef);
              this.boxStr(c, (x) => {
                x.localGet(RECV);
                x.structGet(dynT, DYN_NUM);
                x.call(this.deps.f64ToStr());
              });
              c.else_();
              {
                c.localGet(NAME);
                this.deps.lit(c, "valueOf");
                c.call(this.deps.strEq());
                c.ifResult(dynRef);
                c.localGet(RECV);
                c.else_();
                {
                  // toPrecision (INC-25 P4, CP1 ack R11): ROUTED, closing
                  // what WAS S043 (c)'s own example (`toPrecision.call(5,
                  // 3)`) before this pass narrowed that bullet's clause to
                  // {toLocaleString, toExponential} — toPrecision no
                  // longer belongs there. ARG0 undefined -> f64ToStr(x)
                  // (`toPrecision.call(5)`
                  // = "5"), the SAME rule the invoke ladder's own
                  // undefined-p check applies; else ToNumber(ARG0) then
                  // the shared helper.
                  c.localGet(NAME);
                  this.deps.lit(c, "toPrecision");
                  c.call(this.deps.strEq());
                  c.ifResult(dynRef);
                  this.boxStr(c, (x) => {
                    x.localGet(ARG0);
                    x.structGet(dynT, DYN_KIND);
                    x.i32Const(DK.UNDEF);
                    x.i32Eq();
                    x.ifResult(strRef);
                    x.localGet(RECV);
                    x.structGet(dynT, DYN_NUM);
                    x.call(this.deps.f64ToStr());
                    x.else_();
                    x.localGet(RECV);
                    x.structGet(dynT, DYN_NUM);
                    x.localGet(ARG0);
                    x.call(this.deps.jsToNumber());
                    x.call(this.deps.toPrecision());
                    x.end();
                  });
                  c.else_();
                  // Unmodeled NAME (toLocaleString/toExponential — R11:
                  // BOTH toExponential spellings stay fenced this pass,
                  // "not built this pass", not "the path always passes
                  // digits" — the zero-arg spelling IS the digit-free
                  // form P4 builds for the static key and COULD be
                  // routed; not done because no corpus program reaches
                  // either spelling here), but `this` genuinely IS a
                  // Number here (review round 1, SB10 — sbF1b): Node
                  // does NOT throw for `Number.prototype.toPrecision.
                  // call(5)` — that case is handled above now — so the
                  // "requires that 'this' be a Number" text would be a
                  // FALSE CLAIM about a receiver that is exactly right
                  // for whatever remains unmodeled. An honest "not
                  // supported yet" instead — this file's own S023-style
                  // wording, matching `throwUnsupported`'s pattern in
                  // the `invoke` ladder above.
                  this.pushUnmodeledNumberMethodFence(c, NAME, MSG);
                  c.end();
                }
                c.end();
              }
              c.end();
            }
            c.end();
          }
          c.else_();
          // `this` is NOT a Number (the bare/mismatched-receiver call) —
          // Node's own exact, uniform text for all six placeholder names.
          this.pushPlaceholderFence(c, NAME, MSG);
          c.end();
        }
        c.else_();
        {
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(fnT, FN_CLOS);
          c.localGet(1);
          c.localGet(THUNK);
          c.callRef(this.thunkSig());
        }
        c.end();
        this.mb.setBody(idx, [strRef, thunkRef, strRef, dynRef, dynRef], c.bytes());
      },
    );
  },

  /** The runtime fence for a placeholder called with a non-Number `this`
   * (the bare/mismatched-receiver call) — Node's own uniform, CORRECT
   * message: oracle-measured, ALL SIX names share the identical
   * "Number.prototype.<name> requires that 'this' be a Number" shape
   * (scratchpad/oracle2/placeholder-six.mjs) — built from the RUNTIME
   * name rather than six per-name compile-time strings. `msgLocal` is
   * the CALLER's own scratch local (this function has no locals of its
   * own — it only emits into whichever body is currently being built).
   * Review round 1, SB10: this text is ONLY correct for a genuinely
   * wrong receiver — see `pushUnmodeledNumberMethodFence` for the
   * SIBLING case (right receiver, unimplemented name) this used to
   * conflate with it. */
  pushPlaceholderFence(c: Code, nameLocal: number, msgLocal: number): void {
    this.deps.lit(c, "Number.prototype.");
    c.localGet(nameLocal);
    c.call(this.deps.concat());
    this.deps.lit(c, " requires that 'this' be a Number");
    c.call(this.deps.concat());
    c.localSet(msgLocal);
    this.deps.throwTypeError(c, (x) => x.localGet(msgLocal));
    c.refNull(this.dynT());
  },

  /** The "not supported yet" fence for an UNMODELED placeholder name
   * (toLocaleString/toExponential/toPrecision — no measured need) called
   * with a `this` that genuinely IS a Number (review round 1, SB10,
   * sbF1b) — oracle-measured: `Number.prototype.toPrecision.call(5)`
   * does NOT throw in Node (it answers "5"), so `pushPlaceholderFence`'s
   * "requires that 'this' be a Number" text was a FALSE CLAIM about a
   * receiver this tier simply has no implementation for yet. This is
   * this file's own S023-style wording (the `invoke` ladder's
   * `throwUnsupported`, same shape, a plain catchable Error rather than
   * a TypeError so a `catch (e) { e instanceof TypeError }` handler does
   * not mistake a missing feature for the real thing). */
  pushUnmodeledNumberMethodFence(c: Code, nameLocal: number, msgLocal: number): void {
    this.deps.lit(c, "'Number.prototype.");
    c.localGet(nameLocal);
    c.call(this.deps.concat());
    this.deps.lit(c, "' on a dynamic value is not supported yet");
    c.call(this.deps.concat());
    c.localSet(msgLocal);
    this.deps.fence(c, (x) => x.localGet(msgLocal));
    c.refNull(this.dynT());
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    thunkSig: (typeof dynFuncPart)["thunkSig"];
    fnT: (typeof dynFuncPart)["fnT"];
    fnFields: (typeof dynFuncPart)["fnFields"];
    fnRef: (typeof dynFuncPart)["fnRef"];
    boxFunc: (typeof dynFuncPart)["boxFunc"];
    fnPayload: (typeof dynFuncPart)["fnPayload"];
    stubFence: (typeof dynFuncPart)["stubFence"];
    boxFn: (typeof dynFuncPart)["boxFn"];
    callFn: (typeof dynFuncPart)["callFn"];
    pushPlaceholderFence: (typeof dynFuncPart)["pushPlaceholderFence"];
    pushUnmodeledNumberMethodFence: (typeof dynFuncPart)["pushUnmodeledNumberMethodFence"];
  }
}
