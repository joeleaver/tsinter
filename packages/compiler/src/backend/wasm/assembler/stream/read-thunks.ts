/* Assembler part: the arity-adapting thunks for a Readable's `_read`, the
 * 'error' bucket's listener, and stream.finished's callback.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, typeKey } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import type { ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const streamReadThunksPart = {
  /** The 'error' bucket's own arity-adapting thunk (events.ts's
   * errThunkSig: `(clos: eq, err: errRef) -> void`) for a listener whose
   * declared type is `()->void` or `(Error)->void` (the only two arities
   * the forced one-position tuple admits — lowerListenerArg's own prefix
   * rule). Interned per listener signature, mirroring dynFnThunk: many
   * registrations of the same shape share one thunk. No dyn box anywhere
   * — the listener-abi decision's one exception (events.ts's header). */
  errThunkFor(t: IrType & { kind: "func" }, loc: SrcLoc | undefined): number | null {
    const key = typeKey(t);
    const hit = this.errThunkFns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(t, loc);
    if (pair === null) return null;
    const idx = this.mb.declareFunc(this.events.errThunkSig(), `%w.ee.errThunk:${key}`);
    this.errThunkFns.set(key, idx);
    const c = new Code();
    const CLOS = 0, ERR = 1, CL = 2;
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
    c.localGet(CLOS);
    c.refCast(pair.clos);
    c.localSet(CL);
    c.localGet(CL); // arg0: the closure itself (selfRef, env)
    if (t.params.length === 1) {
      c.localGet(ERR);
    }
    c.localGet(CL);
    c.structGet(pair.clos, 0);
    c.callRef(pair.fn);
    if (t.ret.kind !== "void") c.drop(); // Node ignores listener return values
    this.mb.setBody(idx, [closRef], c.bytes());
    return idx;
  },

  /** The underscore `_read`'s own arity-adapting thunk (streamb/types.ts's
   * readThunkSig: `(clos: eq, size: f64) -> void`) — errThunkFor's exact
   * pattern, for a `_read` declared `()` or `(size: number)` (the
   * "declares any prefix of the Node signature" rule). */
  readThunkFor(t: IrType & { kind: "func" }, loc: SrcLoc | undefined): number | null {
    const key = typeKey(t);
    const hit = this.readThunkFns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(t, loc);
    if (pair === null) return null;
    // streamMethodWrapper's own shape: `(this, ...prefix) => ret` — the
    // receiver is params[0], a REAL declared parameter (not captured in
    // the closure's environment), so the thunk must carry it across
    // explicitly and downcast it from the generic %Readable root to the
    // DECLARING class (this signature's own `this` type — a strict
    // ancestor-or-self of every instance whose vtable/construction ever
    // stores this exact thunk, so the cast never traps).
    const thisParam = t.params[0];
    if (thisParam === undefined) {
      throw new Error("wasm emitter bug: a _read closure's lifted type has no `this` parameter");
    }
    // DYN-ADAPTER PHASE (1811): a checked-dynamic VALUE (`read: wrap(fn)`,
    // lowerStreamCallbackValue's "thisless" adapterT — every position
    // dyn-boxed, no leading `this` param at all) is a DIFFERENT lifted
    // shape than a typed override — `thisParam.kind === "dyn"` marks it.
    // Node calls option-callbacks with `this` UNDEFINED (2313's own
    // comment: "the lexical binding reaches the stream", not a bound
    // receiver), so this thunk carries no receiver downcast at all,
    // unlike the typed branch below.
    //
    // `readCbExpr` (what construction walks into RS_READ_CLOS) is NOT a
    // raw `$dyn` value, despite crossing a checked-dynamic boundary —
    // found by execution (d1-read-only.cjs's first cut traced a raw
    // `dyn.callFn()` dispatch here, wasm exit 1 with EMPTY stderr — a
    // bare trap, no "wrapped:" log ever printing, meaning the failure
    // was BEFORE the JS-level closure ever ran). `lowerStreamCallbackValue`
    // (lowering/stream/callbacks.ts) wraps the raw dyn value in a `dynCheck` targeting
    // `adapterT = funcOf([DYN], VOID)` (a FUNC-kind type — `read`'s own
    // tuple arity is 1, cbTuples' own table). `dynCheck`'s FUNC arm
    // (emitDynCheckBody, `case "func"`) MINTS A REAL CLOSURE via
    // `dynFnAdapter` — env holds the raw dyn value, `pair.fn`'s own body
    // already bridges to `dyn.callFn()` internally. So `t` (this
    // function's own parameter) IS a func-kind type whose params are
    // uniformly DYN, and `pair` (already computed above via
    // `closSigFor(t, loc)`, the SAME line the static branch below
    // reuses) is the identical closSigFor pair a static override would
    // get for this same `t` — refCasting CLOS to `pair.clos` and
    // `callRef`-ing `pair.fn` is EXACTLY the static branch's own call
    // shape, just with every position (INCLUDING position 0) treated as
    // a plain dyn-boxed ARGUMENT rather than [this, ...prefix] — no
    // separate `dyn.callFn()` dispatch of my own needed at all, the
    // minted adapter already owns that.
    //
    // NO inline pending-check needed either: `callRead()` (streamb/read.ts)
    // already wraps ITS OWN `callRef(readThunkSig())` in `tryCatchAsError`
    // (D2's fix, pre-existing, generic — it does not care what kind of
    // thunk sat in the slot), so an Error-shaped throw from the
    // dyn-adapted body is caught there exactly like a static `_read`'s
    // own synchronous throw already is — verified, not assumed (see the
    // phase's own dyn-callback probes).
    if (thisParam.kind === "dyn") {
      const idx = this.mb.declareFunc(this.stream.readThunkSig(), `%w.rs.dynReadThunk:${key}`);
      this.readThunkFns.set(key, idx);
      const c = new Code();
      const CLOS = 0, SIZE = 2, CL = 3;
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
      c.localGet(CLOS);
      c.refCast(pair.clos);
      c.localSet(CL);
      c.localGet(CL); // arg0: the closure itself (selfRef, env)
      this.dyn.boxNum(c, (cc) => cc.localGet(SIZE)); // arg1: size, boxed dyn (adapterT's ONE param)
      c.localGet(CL);
      c.structGet(pair.clos, 0);
      c.callRef(pair.fn);
      // adapterT's own return is VOID — nothing to drop.
      this.mb.setBody(idx, [closRef], c.bytes());
      return idx;
    }
    const thisT = this.mapType(thisParam, loc);
    if (thisT === null || thisT.kind !== "ref") return null;
    const idx = this.mb.declareFunc(this.stream.readThunkSig(), `%w.rs.readThunk:${key}`);
    this.readThunkFns.set(key, idx);
    const c = new Code();
    const CLOS = 0, THIS = 1, SIZE = 2, CL = 3;
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
    c.localGet(CLOS);
    c.refCast(pair.clos);
    c.localSet(CL);
    c.localGet(CL); // arg0: the closure itself (selfRef, env)
    c.localGet(THIS);
    c.refCast(thisT.typeIndex); // arg1: `this`, downcast to the declaring class
    if (t.params.length === 2) {
      // GATE FIX (1812, found by execution: "call_ref[2] expected type
      // (ref null dyn), found local.get of type f64" — a wasm compile
      // error, not a runtime trap, so caught before any claim could
      // silently miscompile): an untyped `_read(n)` override (1812's own
      // MyReader shape, no JSDoc at all) lifts `n` to DYN, same as
      // writeThunkFor's own chunk/encoding gap this pass already fixed
      // (chunkIsDyn/encIsDyn) — pushing the raw F64 SIZE local directly
      // only worked because no PRE-1812 claim ever declared `_read`
      // with an untyped size param (every prior one either omitted it
      // or typed it `number`). Box, don't push raw, when the lifted
      // param says dyn.
      if (t.params[1]?.kind === "dyn") {
        this.dyn.boxNum(c, (cc) => cc.localGet(SIZE));
      } else {
        c.localGet(SIZE); // arg2: the optional `size` param
      }
    }
    c.localGet(CL);
    c.structGet(pair.clos, 0);
    c.callRef(pair.fn);
    if (t.ret.kind !== "void") c.drop();
    this.mb.setBody(idx, [closRef], c.bytes());
    return idx;
  },

  /** STAGE D — `stream.finished`'s adapter: `destroyThunkFor`'s exact
   * shape (same `destroyThunkSig()` ABI, same "box the raw errRef into
   * the lifted closure's `errorOrNull` union" step), one param position
   * narrower — finished()'s own tuple (lowerEosCallback/`lowerStream
   * Callback`) is `[errorOrNull(L)]` alone, no second completion-callback
   * position `_destroy`'s tuple carries. The dyn-`this` branch
   * `destroyThunkFor` needs is NOT mirrored here: finished()'s receiver
   * has already passed `lowerStreamArg`'s own isNodeStream fence by the
   * time a callback reaches this point (`streamSidesOf` non-null), so
   * `thisParam` is never dyn in practice — refuses by name rather than
   * assume, if that ever proves wrong. */
  finThunkFor(t: IrType & { kind: "func" }, loc: SrcLoc | undefined): number | null {
    const key = typeKey(t);
    const hit = this.finThunkFns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(t, loc);
    if (pair === null) return null;
    const thisParam = t.params[0];
    if (thisParam === undefined) throw new Error("wasm emitter bug: a finished() closure's lifted type has no `this` parameter");
    if (thisParam.kind === "dyn") {
      this.refuse("libCall:stream.finished:dyn-this", loc);
      return null;
    }
    const thisT = this.mapType(thisParam, loc);
    if (thisT === null || thisT.kind !== "ref") return null;
    const idx = this.mb.declareFunc(this.stream.destroyThunkSig(), `%w.rs.finThunk:${key}`);
    this.finThunkFns.set(key, idx);
    const c = new Code();
    const CLOS = 0, THIS = 1, ERR = 2, CL = 3;
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
    c.localGet(CLOS);
    c.refCast(pair.clos);
    c.localSet(CL);
    c.localGet(CL);
    c.localGet(THIS);
    c.refCast(thisT.typeIndex);
    if (t.params.length >= 2) {
      const errParamType = t.params[1];
      if (errParamType?.kind === "dyn") {
        // STAGE D P2 — MEASURED, not assumed (`node -e` + isolated
        // tsinter smoke compiles, both re-run right before this
        // branch landed): @types/node's `pipeline()` overload set (2
        // through 7+ stream arities, generic Duplex/Transform
        // combinations) does not thread a clean contextual type
        // through an IMPLICITLY-TYPED JS callback parameter the way
        // `finished()`'s single, simple overload does. A bare `(err)
        // => {...}` in a .cjs file (1814's own first pipeline()
        // callback, no annotation) resolves `err`'s contextual type to
        // `any` for `pipeline()` — while the IDENTICAL untyped shape
        // passed to `finished()` was tested ABSENT this branch (an
        // isolated `finished(r, (err) => {...})` .cjs compile) and
        // resolved CLEANLY to the `ErrnoException | null | undefined`
        // union instead, taking the branch below. This is a live
        // TypeScript overload-resolution behavior this pass measured
        // for THESE two call shapes, not a permanent guarantee about
        // either function's typings — if some future finished() claim
        // ever hits the same shape, this branch already covers it,
        // since it dispatches on the closure's own lowered param kind,
        // not on `which`. Reachable ONLY through `finThunkFor`'s
        // pipeline() call site today (finThunkFor's own header still
        // holds for finished()'s receiver/this side; this is the ERR
        // param, a separate axis).
        //
        // `lowerStreamCallback`'s own per-param dyn skip (lower-
        // stream.ts, the SAME machinery option callbacks already use
        // for their own implicitly-any params) is what lets an
        // untyped param reach here typed `dyn` at all — nothing new on
        // the frontend side, just a backend consumer that never
        // existed for it before.
        //
        // Boxes ERR the SAME way `firePipelineFinal`'s own FIN_KIND_
        // DYN branch boxes it for this identical callback (null → dyn
        // undefined, which is what Node's OWN measured success arg is
        // — `undefined`, never a dyn-boxed null; else → dyn.fromError)
        // — one boxed value, then the SAME shared callRef tail below.
        c.localGet(ERR);
        c.refIsNull();
        c.ifResult(this.dyn.dynRef());
        c.globalGet(this.dyn.undefinedGlobal());
        c.else_();
        c.localGet(ERR);
        c.call(this.dyn.fromError());
        c.end();
      } else {
        // errorOrNull(L)'s own 2-arm tagged union (Error-rooted object |
        // nullT) — destroyThunkFor's identical box, ported verbatim.
        if (errParamType === undefined || errParamType.kind !== "union") {
          this.refuse("libCall:stream.finished:unsupported-err-param", loc);
          c.unreachable();
          this.mb.setBody(idx, [closRef], c.bytes());
          return idx;
        }
        const def = this.unionDef(errParamType.unionId);
        const nullTag = def.arms.findIndex((a) => a.kind === "nullT");
        const errTag = def.arms.findIndex((a) => a.kind === "object");
        const errArmSt = errTag >= 0 ? this.unionArmStruct(errParamType.unionId, errTag, loc) : null;
        const unionVal = this.mapType(errParamType, loc);
        if (nullTag < 0 || errTag < 0 || errArmSt === null || unionVal === null) {
          this.refuse("libCall:stream.finished:unsupported-err-param", loc);
          c.unreachable();
          this.mb.setBody(idx, [closRef], c.bytes());
          return idx;
        }
        c.localGet(ERR);
        c.refIsNull();
        c.ifResult(unionVal);
        c.globalGet(this.unions.unitGlobal(def.arms, nullTag));
        c.else_();
        c.i32Const(errTag);
        c.localGet(ERR);
        c.structNew(errArmSt);
        c.end();
      }
    }
    c.localGet(CL);
    c.structGet(pair.clos, 0);
    c.callRef(pair.fn);
    if (t.ret.kind !== "void") c.drop();
    this.mb.setBody(idx, [closRef], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    errThunkFor: (typeof streamReadThunksPart)["errThunkFor"];
    readThunkFor: (typeof streamReadThunksPart)["readThunkFor"];
    finThunkFor: (typeof streamReadThunksPart)["finThunkFor"];
  }
}
