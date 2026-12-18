/* Assembler part: the adapters for a Writable's `_write`, `_final` and
 * `_destroy`: each builds the done-closure and calls the user's typed
 * override through it.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, typeKey } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import type { ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const streamWriteThunksPart = {
  /** `_write`'s adapter (mirrors `readThunkFor`): builds the done-closure
   * for the DECLARED prefix's trailing callback slot (when present) and
   * calls the user's lifted `_write` closure with whatever prefix it
   * declared. `t` is the LIFTED type (`this` first, per
   * `streamMethodWrapper`'s own shape — the readThunkFor precedent). */
  /** `kind` (STAGE C PASS 2, Transform): "write" (default, every existing
   * call site) builds the ordinary `_write` bridge; "transform" builds
   * the IDENTICAL bridge shape over the user's `_transform` instead —
   * SAME `writeThunkSig()` slot (WS_WRITE_THUNK), same param layout
   * (chunk/encoding are `_transform`'s own first two, matching `_write`'s
   * exactly), the only difference is which `doneClosFor` kind gets built
   * for the completion callback. Cached (and diagnosed) separately per
   * kind — `${kind}:${typeKey}` — so a `_write` and a same-shaped
   * `_transform` never collide and silently share the wrong completion
   * semantics. */
  writeThunkFor(t: IrType & { kind: "func" }, loc: SrcLoc | undefined, kind: "write" | "transform" = "write"): number | null {
    const key = `${kind}:${typeKey(t)}`;
    const diagBase = kind === "write" ? "writable.write" : "transform.transform";
    const hit = this.writeThunkFns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(t, loc);
    if (pair === null) return null;
    const thisParam = t.params[0];
    if (thisParam === undefined) throw new Error("wasm emitter bug: a _write closure's lifted type has no `this` parameter");
    // DYN-ADAPTER PHASE (1811/2313): a checked-dynamic VALUE (`write:
    // wrap(fn)`, lowerStreamCallbackValue's "thisless" adapterT — every
    // position dyn-boxed, no leading `this` param) — readThunkFor's own
    // header has the full corrected-design story (`pair` is already the
    // dynCheck-FUNC-arm-minted adapter closure; call it like any other
    // closure, no separate dyn.callFn() dispatch of my own). Chunk/
    // encoding box via the SAME `dyn.boxBytes`/`dyn.boxStr` the
    // "transform" kind already uses below (chunkIsDyn/encIsDyn) — a
    // "thisless" callback value ALWAYS wants both boxed (adapterT's own
    // params are uniformly DYN, kind-independent), so this branch does
    // not consult chunkIsDyn/encIsDyn at all, it boxes unconditionally.
    // The completion callback is `dynDoneClosFor(kind, loc)`'s own mint
    // (that method's header has the DK-dispatch/S051 story) —
    // `dyn.boxFn` wraps it as a real dyn FUNC value the user's `cb(...)`
    // call can invoke like any other.
    if (thisParam.kind === "dyn") {
      const dc = this.dynDoneClosFor(kind, loc);
      if (dc === null) {
        this.refuse(`libCall:${diagBase}:dyn-callback-value`, loc);
        return null;
      }
      this.mb.declareFuncRef(dc.fn);
      const idx = this.mb.declareFunc(this.stream.writeThunkSig(), `%w.ws.dyn${kind === "write" ? "Write" : "Transform"}Thunk:${key}`);
      this.writeThunkFns.set(key, idx);
      const c = new Code();
      const CLOS = 0, THIS = 1, CHUNK = 2, ENC = 3, WREQ = 4, CL = 5;
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
      c.localGet(CLOS);
      c.refCast(pair.clos);
      c.localSet(CL);
      c.localGet(CL); // arg0: the closure itself
      this.dyn.boxBytes(c, (cc) => this.dyn.pushNewBytesPayload(cc, (ccc) => ccc.localGet(CHUNK), (ccc) => ccc.i32Const(1)));
      this.dyn.boxStr(c, (cc) => cc.localGet(ENC));
      this.dyn.boxFn(
        c,
        (cc) => {
          cc.localGet(THIS);
          if (kind === "write" || kind === "transform") cc.localGet(WREQ);
          cc.structNew(dc.env);
        },
        (cc) => cc.refFunc(dc.fn),
        this.dynFnSigId(`%w.dyn.doneCb:${kind}`),
        (cc) => cc.refNull(this.strType),
        1,
      );
      c.localGet(CL);
      c.structGet(pair.clos, 0);
      c.callRef(pair.fn);
      // adapterT's own return is VOID — nothing to drop.
      this.mb.setBody(idx, [closRef], c.bytes());
      return idx;
    }
    // GATE FIX (chunk:unknown invalid-wasm, C1's class — found writing
    // stage C's own test coverage, NOT reachable by any claim): stream.
    // ts's writeThunkSig is a FIXED generic dispatch signature — chunk is
    // always `bytes`, encoding is always the literal "buffer" string (its
    // own doc comment) — so a `_write` override that declares chunk or
    // encoding as `unknown` (dyn) lifts to a per-instance closure type
    // (`pair.fn`, built from the OVERRIDE's own declared signature) whose
    // matching slot expects a dyn box, while the values this thunk
    // actually has on hand are the fixed bytes/string locals. Pushing one
    // into a call_ref built for the other is a genuine operand-type
    // mismatch — WebAssembly.validate false, not a soft coercion (found
    // via execution: compiled ok:true, instantiate threw "call_ref[2]
    // expected type ... found local.get of type ..."). Real dyn-chunk/
    // dyn-encoding support needs the override's own value dyn-boxed
    // before the call.
    //
    // STAGE C PASS 2, Transform (CORRECTION ruling B, revised): for kind
    // "transform", a dyn-typed chunk is NOT refused — it's the ORDINARY
    // case (the project ambient's `_transform(chunk: any, ...)` —
    // ungrounded in any Buffer-narrowing precedent, verified directly,
    // real Node's own ambient matches). The direction is BOX, not unbox:
    // doWriteCore's own contract hands this bridge real bytes (the SAME
    // CHUNK local every other kind already uses), and the user's dyn-
    // typed override parameter expects a dyn value, so this boxes bytes→
    // dyn (`dyn.boxBytes`/`pushNewBytesPayload`, stage B's own primitive,
    // isBuffer=true — every stream chunk this file ever boxes is a real
    // Buffer) before the call, mirroring emitDataFrom's identical box for
    // the 'data' event's own tuple. `dyn.toString(enc?)`'s BYTES-kind arm
    // (this file, "a stream chunk's common consumption") was ALREADY
    // built anticipating exactly this receiver shape — verified by
    // reading its body, not assumed. ENCODING: an unannotated `.cjs`
    // override (1747's own `_transform` shape — no JSDoc types at all)
    // lands BOTH params checked-dynamic, not just chunk — the
    // established stance for JS sources this tier already has (the
    // dyn-callback-value family, onDataDyn, every other *Dyn variant the
    // cjs lane produces). `encoding` is boxed the same way, `dyn.boxStr`
    // over the FIXED "buffer" literal ENC already carries (writeThunkSig's
    // own contract — encoding never varies on this tier).
    //
    // DYN-ADAPTER PHASE (1812): extended to kind "write" too — MyWriter's
    // own `_write(chunk, enc, cb)` (unannotated .cjs, riding
    // `.initDyn`'s fallback-closure path, `thisParam` is REAL/typed
    // here, only chunk/encoding are dyn) hits the exact same shape
    // "transform" already solved; the boxing machinery is kind-
    // independent (doWriteCore hands EVERY kind the same real
    // bytes/"buffer" locals), so the restriction was never load-bearing
    // — it was scoped to "transform" only because that was the only
    // claim that needed it at the time, not because "write" is
    // structurally different. `final`/`destroy` still refuse: their own
    // tuples have no chunk/encoding position to box at all.
    const chunkIsDyn = t.params[1]?.kind === "dyn";
    if (chunkIsDyn && kind !== "transform" && kind !== "write") {
      this.refuse(`libCall:${diagBase}:dyn-chunk-override`, loc);
      return null;
    }
    const encIsDyn = t.params[2]?.kind === "dyn";
    if (encIsDyn && kind !== "transform" && kind !== "write") {
      this.refuse(`libCall:${diagBase}:dyn-encoding-override`, loc);
      return null;
    }
    const thisT = this.mapType(thisParam, loc);
    if (thisT === null || thisT.kind !== "ref") return null;
    const idx = this.mb.declareFunc(this.stream.writeThunkSig(), `%w.ws.${kind}Thunk:${typeKey(t)}`);
    this.writeThunkFns.set(key, idx);
    const c = new Code();
    const CLOS = 0, THIS = 1, CHUNK = 2, ENC = 3, WREQ = 4, CL = 5;
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
    c.localGet(CLOS);
    c.refCast(pair.clos);
    c.localSet(CL);
    c.localGet(CL); // arg0: the closure itself
    c.localGet(THIS);
    c.refCast(thisT.typeIndex); // arg1: `this`, downcast to the declaring class
    if (t.params.length >= 2) {
      if (chunkIsDyn) {
        this.dyn.boxBytes(c, (cc) => this.dyn.pushNewBytesPayload(cc, (ccc) => ccc.localGet(CHUNK), (ccc) => ccc.i32Const(1)));
      } else {
        c.localGet(CHUNK);
      }
    }
    if (t.params.length >= 3) {
      if (encIsDyn) {
        this.dyn.boxStr(c, (cc) => cc.localGet(ENC));
      } else {
        c.localGet(ENC);
      }
    }
    if (t.params.length >= 4) {
      const cbType = t.params[3];
      // DYN-ADAPTER PHASE (1747): an unannotated `.cjs` override (no
      // JSDoc at all) infers ALL its params checked-dynamic, including
      // the callback specifically — a DIFFERENT shape than the
      // "thisless" branch above (chunk/encoding/callback all dyn, no
      // receiver at all): here `this` IS real and typed (thisParam.kind
      // !== "dyn", this whole branch's own precondition), only the
      // callback position is dyn. `dynDoneClosFor(kind, loc)` mints the
      // SAME boxFn-wrapped done-callback the thisless branch uses — its
      // env's root field takes `THIS` RAW (writeThunkSig's own rootRef
      // param, BEFORE the refCast a few lines up narrows the local
      // COPY pushed as pair.fn's arg1 — the local itself is untouched,
      // still rootRef-typed, exactly what dc.env's field expects).
      if (cbType !== undefined && cbType.kind === "dyn") {
        const dc = this.dynDoneClosFor(kind, loc);
        if (dc === null) {
          this.refuse(`libCall:${diagBase}:non-func-callback`, loc);
          c.unreachable();
          this.mb.setBody(idx, [closRef], c.bytes());
          return idx;
        }
        this.mb.declareFuncRef(dc.fn);
        this.dyn.boxFn(
          c,
          (cc) => {
            cc.localGet(THIS);
            if (kind === "write" || kind === "transform") cc.localGet(WREQ);
            cc.structNew(dc.env);
          },
          (cc) => cc.refFunc(dc.fn),
          this.dynFnSigId(`%w.dyn.doneCb:${kind}`),
          (cc) => cc.refNull(this.strType),
          1,
        );
      } else if (cbType === undefined || cbType.kind !== "func") {
        this.refuse(`libCall:${diagBase}:non-func-callback`, loc);
        c.unreachable();
        this.mb.setBody(idx, [closRef], c.bytes());
        return idx;
      } else {
        const dc = this.doneClosFor(cbType, kind, loc);
        if (dc === null) {
          c.unreachable();
          this.mb.setBody(idx, [closRef], c.bytes());
          return idx;
        }
        this.mb.declareFuncRef(dc.fn);
        c.refFunc(dc.fn);
        c.localGet(THIS);
        c.localGet(WREQ);
        c.structNew(dc.struct);
      }
    }
    c.localGet(CL);
    c.structGet(pair.clos, 0);
    c.callRef(pair.fn);
    if (t.ret.kind !== "void") c.drop();
    this.mb.setBody(idx, [closRef], c.bytes());
    return idx;
  },

  /** `_final`'s adapter — `writeThunkFor`'s exact shape, one parameter
   * narrower (no chunk/encoding, only the declared-prefix axis over the
   * completion callback itself). `kind` (STAGE C PASS 2, Transform):
   * "final" (default) or "flush" — SAME `finalThunkSig()` slot
   * (WS_FINAL_THUNK), "flush" builds the bridge to the user's `_flush`
   * instead of `_final` (your confirmed wiring: `_flush` interposes
   * through the FINAL slot, not a 'prefinish' listener). Cached/
   * diagnosed per kind, `writeThunkFor`'s own collision reasoning. */
  finalThunkFor(t: IrType & { kind: "func" }, loc: SrcLoc | undefined, kind: "final" | "flush" = "final"): number | null {
    const key = `${kind}:${typeKey(t)}`;
    const diagBase = kind === "final" ? "writable.final" : "transform.flush";
    const hit = this.finalThunkFns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(t, loc);
    if (pair === null) return null;
    const thisParam = t.params[0];
    if (thisParam === undefined) throw new Error("wasm emitter bug: a _final closure's lifted type has no `this` parameter");
    // DYN-ADAPTER PHASE: `final`/`flush`'s own tuple arity is 1 (just
    // the callback — cbTuples' own table), so adapterT = funcOf([DYN],
    // VOID) — the SAME "thisless" shape readThunkFor's own corrected
    // design already covers (that header has the full story), one
    // position narrower than write/transform's three. No chunk/encoding
    // to box, just the completion callback.
    if (thisParam.kind === "dyn") {
      const dc = this.dynDoneClosFor(kind, loc);
      if (dc === null) {
        this.refuse(`libCall:${diagBase}:dyn-callback-value`, loc);
        return null;
      }
      this.mb.declareFuncRef(dc.fn);
      const idx = this.mb.declareFunc(this.stream.finalThunkSig(), `%w.ws.dyn${kind === "final" ? "Final" : "Flush"}Thunk:${key}`);
      this.finalThunkFns.set(key, idx);
      const c = new Code();
      const CLOS = 0, THIS = 1, CL = 2;
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
      c.localGet(CLOS);
      c.refCast(pair.clos);
      c.localSet(CL);
      c.localGet(CL); // arg0: the closure itself
      this.dyn.boxFn(
        c,
        (cc) => {
          cc.localGet(THIS);
          cc.structNew(dc.env);
        },
        (cc) => cc.refFunc(dc.fn),
        this.dynFnSigId(`%w.dyn.doneCb:${kind}`),
        (cc) => cc.refNull(this.strType),
        1,
      );
      c.localGet(CL);
      c.structGet(pair.clos, 0);
      c.callRef(pair.fn);
      // adapterT's own return is VOID — nothing to drop.
      this.mb.setBody(idx, [closRef], c.bytes());
      return idx;
    }
    const thisT = this.mapType(thisParam, loc);
    if (thisT === null || thisT.kind !== "ref") return null;
    const idx = this.mb.declareFunc(this.stream.finalThunkSig(), `%w.ws.${kind}Thunk:${typeKey(t)}`);
    this.finalThunkFns.set(key, idx);
    const c = new Code();
    const CLOS = 0, THIS = 1, CL = 2;
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
    c.localGet(CLOS);
    c.refCast(pair.clos);
    c.localSet(CL);
    c.localGet(CL);
    c.localGet(THIS);
    c.refCast(thisT.typeIndex);
    if (t.params.length >= 2) {
      const cbType = t.params[1];
      if (cbType === undefined || cbType.kind !== "func") {
        this.refuse(`libCall:${diagBase}:non-func-callback`, loc);
        c.unreachable();
        this.mb.setBody(idx, [closRef], c.bytes());
        return idx;
      }
      const dc = this.doneClosFor(cbType, kind, loc);
      if (dc === null) {
        c.unreachable();
        this.mb.setBody(idx, [closRef], c.bytes());
        return idx;
      }
      this.mb.declareFuncRef(dc.fn);
      c.refFunc(dc.fn);
      c.localGet(THIS);
      c.structNew(dc.struct);
    }
    c.localGet(CL);
    c.structGet(pair.clos, 0);
    c.callRef(pair.fn);
    if (t.ret.kind !== "void") c.drop();
    this.mb.setBody(idx, [closRef], c.bytes());
    return idx;
  },

  /** `_destroy`'s adapter — `writeThunkFor`'s shape with `err` where
   * chunk/encoding sit (the declared prefix is `(this, err?, cb?)`,
   * `cbTuples`'s own `destroy: [errorOrNull(L), "fn"]` tuple). */
  destroyThunkFor(t: IrType & { kind: "func" }, loc: SrcLoc | undefined): number | null {
    const key = typeKey(t);
    const hit = this.destroyThunkFns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(t, loc);
    if (pair === null) return null;
    const thisParam = t.params[0];
    if (thisParam === undefined) throw new Error("wasm emitter bug: a _destroy closure's lifted type has no `this` parameter");
    // DYN-ADAPTER PHASE: `destroy`'s own tuple is `[errorOrNull(L),
    // "fn"]` (cbTuples) — TWO dyn positions, unlike final/flush's one.
    // Position 0 is the INCOMING err this thunk's OWN signature already
    // has as a real (nullable) errRef (destroyThunkSig's ERR param) —
    // box it null->`dyn.nullGlobal()`, non-null->`dyn.fromError()`
    // (dynFromHelper's own "object" case, reused directly: an errRef IS
    // exactly what that case expects). Position 1 is the completion
    // callback, `dynDoneClosFor("destroy", loc)`'s own mint.
    if (thisParam.kind === "dyn") {
      const dc = this.dynDoneClosFor("destroy", loc);
      if (dc === null) {
        this.refuse("libCall:stream.destroy:dyn-callback-value", loc);
        return null;
      }
      this.mb.declareFuncRef(dc.fn);
      const idx = this.mb.declareFunc(this.stream.destroyThunkSig(), `%w.rs.dynDestroyThunk:${key}`);
      this.destroyThunkFns.set(key, idx);
      const c = new Code();
      const CLOS = 0, THIS = 1, ERR = 2, CL = 3;
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
      c.localGet(CLOS);
      c.refCast(pair.clos);
      c.localSet(CL);
      c.localGet(CL); // arg0: the closure itself
      c.localGet(ERR);
      c.refIsNull();
      c.ifResult(this.dyn.dynRef());
      c.globalGet(this.dyn.nullGlobal());
      c.else_();
      c.localGet(ERR);
      c.call(this.dyn.fromError());
      c.end();
      this.dyn.boxFn(
        c,
        (cc) => {
          cc.localGet(THIS);
          cc.structNew(dc.env);
        },
        (cc) => cc.refFunc(dc.fn),
        this.dynFnSigId("%w.dyn.doneCb:destroy"),
        (cc) => cc.refNull(this.strType),
        1,
      );
      c.localGet(CL);
      c.structGet(pair.clos, 0);
      c.callRef(pair.fn);
      // adapterT's own return is VOID — nothing to drop.
      this.mb.setBody(idx, [closRef], c.bytes());
      return idx;
    }
    const thisT = this.mapType(thisParam, loc);
    if (thisT === null || thisT.kind !== "ref") return null;
    const idx = this.mb.declareFunc(this.stream.destroyThunkSig(), `%w.rs.destroyThunk:${key}`);
    this.destroyThunkFns.set(key, idx);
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
      // The lifted `_destroy(err, cb)`'s `err` parameter is `errorOrNull`
      // (lowering/stream/callbacks.ts's `cbTuples`) — a real 2-arm TAGGED union
      // (Error-rooted object | nullT), not a bare nullable ref, so the
      // runtime's plain `errRef` (destroyThunkSig's own param) must be
      // BOXED into that shape before this call — the readable.read()
      // union-construction precedent (raw nullable value -> tagged
      // union), one arm wide.
      const errParamType = t.params[1];
      if (errParamType === undefined || errParamType.kind !== "union") {
        this.refuse("libCall:stream.destroy:unsupported-err-param", loc);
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
        this.refuse("libCall:stream.destroy:unsupported-err-param", loc);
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
    if (t.params.length >= 3) {
      const cbType = t.params[2];
      if (cbType === undefined || cbType.kind !== "func") {
        this.refuse("libCall:stream.destroy:non-func-callback", loc);
        c.unreachable();
        this.mb.setBody(idx, [closRef], c.bytes());
        return idx;
      }
      const dc = this.doneClosFor(cbType, "destroy", loc);
      if (dc === null) {
        c.unreachable();
        this.mb.setBody(idx, [closRef], c.bytes());
        return idx;
      }
      this.mb.declareFuncRef(dc.fn);
      c.refFunc(dc.fn);
      c.localGet(THIS);
      c.structNew(dc.struct);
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
    writeThunkFor: (typeof streamWriteThunksPart)["writeThunkFor"];
    finalThunkFor: (typeof streamWriteThunksPart)["finalThunkFor"];
    destroyThunkFor: (typeof streamWriteThunksPart)["destroyThunkFor"];
  }
}
