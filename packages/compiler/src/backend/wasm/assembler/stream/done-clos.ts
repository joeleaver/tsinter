/* Assembler part: the completion callback a Writable / Transform
 * override receives (`_write`, `_final`, `_transform`, `_flush`), typed
 * and in the DYN-ADAPTER PHASE's thisless form.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, typeKey } from "../../../../ir/nodes.js";
import { LEN } from "../../vec/layout.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32, type FieldType, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const streamDoneClosPart = {
  /** The `_write`/`_final`/`_transform`/`_flush` completion callback the
   * RUNTIME hands to a user override — the reverse of `readThunkFor`:
   * instead of adapting a user closure to a uniform runtime signature,
   * this builds a runtime-authored closure of the USER's own declared
   * signature (env-subtype of `closSigFor(cbType).clos`, `dynFnAdapter`'s
   * exact pattern reused for a non-dyn purpose), one per distinct
   * declared signature (cached by key — different override sites may
   * still agree, since Node's ambient types give this parameter one
   * canonical shape almost always). Supports: zero declared params
   * (every completion is treated as error-free — 1688/1689/1741/1811 all
   * call back with no arguments), one param mapping to a 2-arm union with
   * a nullish arm (`nullT`/`undefinedT`, TypeScript's `?` erasure —
   * S020) and an object arm (any Error-rooted class, since a user's own
   * error subclass is a legal `Error` value too) — read off the union's
   * tag (unions.ts: field 0), never assumed — and, for `kind` "transform"
   * /"flush" ONLY (STAGE C PASS 2, Transform), a SECOND param: THE BINDING
   * TYPE for a declared signature here is the PROJECT-LOCAL ambient
   * (`packages/compiler/ambient/scriptc-node-fallback.d.ts`), NOT
   * whatever @types/node ships — found the hard way, by execution: this
   * project's own `_transform`/`_flush` declare the completion callback
   * as `(error?: Error | null, data?: Buffer | string) => void`, a
   * CONCRETE 3-arm union (bytes + string + the `?` erasure's undefinedT),
   * never `dyn` — matching this backend's own "chunks are bytes-or-
   * string, never arbitrary any" typing stance everywhere else. Read off
   * the SAME union tag mechanism as the error param, generalized over
   * arm COUNT and KIND (dynFromHelper's own per-arm union-unboxing
   * pattern, emitter.ts's existing "union" case, reused here rather than
   * re-derived): a "bytes" arm's payload is already the right shape for
   * push(); a "string" arm's payload converts via `bytesFromStrUtf8`;
   * every other arm (nullT/undefinedT) means no data to push. Any other
   * declared shape (including a 2-param callback on a non-transform/
   * flush kind, or a data union with a concrete arm that is neither
   * bytes nor string) refuses by name rather than guessing at a shape no
   * claim this stage exercises. */
  doneClosFor(
    cbType: IrType & { kind: "func" },
    kind: "write" | "final" | "destroy" | "transform" | "flush",
    loc: SrcLoc | undefined,
  ): { struct: number; fn: number } | null {
    const key = `${kind}:${typeKey(cbType)}`;
    const hit = this.doneClosFns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(cbType, loc);
    if (pair === null) {
      this.doneClosFns.set(key, null);
      return null;
    }
    const rootInfo = this.classInfo("%Readable", loc);
    if (rootInfo === null) {
      this.doneClosFns.set(key, null);
      return null;
    }
    const rootRef = this.classes.ref(rootInfo);
    const ROOT_FIELD = 1;
    const fields: FieldType[] = [
      { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
      { storage: rootRef, mutable: false },
    ];
    // "transform" shares writeThunkFor's OWN structNew call site verbatim
    // (it always pushes [fn, THIS, WREQ] regardless of write-vs-transform
    // kind — the wReq identity is the SAME write-queue request either
    // way, doWriteCore's own FIFO invariant), so it needs the SAME third
    // field write does, not final/flush/destroy's two-field shape.
    if (kind === "write" || kind === "transform") fields.push({ storage: this.stream.wReqRef(), mutable: false });
    const struct = this.mb.subStructType(`doneclos:${key}`, fields, pair.clos);
    const idx = this.mb.declareFunc(pair.fn, `%w.ws.doneClos:${key}`);
    const made = { struct, fn: idx };
    this.doneClosFns.set(key, made);
    const c = new Code();
    const SELF = 0;
    const SELFT = cbType.params.length + 1;
    const extraLocals: ValType[] = [{ kind: "ref", nullable: true, typeIndex: struct }]; // SELFT
    c.localGet(SELF);
    c.refCast(struct);
    c.localSet(SELFT);
    c.localGet(SELFT);
    c.structGet(struct, ROOT_FIELD);
    // NOTE: `afterWriteCore`/`finalDoneCore`/`writeDoneLandingCore`/
    // `flushDoneCore` take (root, errRef[, dataRef]) only — WHICH request
    // just completed is `state.head` itself (the FIFO invariant: exactly
    // one write is ever in flight, always the queue's current head), so
    // the env's WREQ_FIELD (kept for a future need) is never pushed as a
    // call argument here.
    const errRefType: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const bytesRefType = this.bytesB.bytesRef();
    const isTransformish = kind === "transform" || kind === "flush";
    const diagBase = isTransformish ? "transform" : "writable";
    let dataPushed = false;
    if (cbType.params.length === 0) {
      c.refNull(this.exc().errT);
    } else if (cbType.params.length >= 1) {
      const pType = cbType.params[0]!;
      let ok = false;
      if (pType.kind === "union") {
        // Node's ambient error-first callback type is `(error?: Error |
        // null) => void` — the `?` erasure (S020) ADDS `undefined` on top
        // of the already-nullable `Error | null`, so this is a 3-arm
        // union in practice (measured: nullT + object(%Error) +
        // undefinedT). Generalized over arm COUNT: exactly one "object"
        // arm (the error) and every other arm nullish (nullT/undefinedT)
        // — anything else is an unmeasured shape this stage refuses by
        // name rather than guesses at.
        const def = this.unionDef(pType.unionId);
        const errIdx = def.arms.findIndex((a) => a.kind === "object");
        const allOthersNullish =
          errIdx >= 0 && def.arms.every((a, i) => i === errIdx || a.kind === "nullT" || a.kind === "undefinedT");
        if (errIdx >= 0 && allOthersNullish) {
          const errArmStruct = this.unionArmStruct(pType.unionId, errIdx, loc);
          if (errArmStruct !== null) {
            c.localGet(1);
            c.structGet(this.unions.base(), 0); // TAG
            c.i32Const(errIdx);
            c.i32Eq();
            c.ifResult(errRefType);
            c.localGet(1);
            c.refCast(errArmStruct);
            c.structGet(errArmStruct, 1); // PAYLOAD
            c.else_();
            c.refNull(this.exc().errT);
            c.end();
            ok = true;
          }
        }
      }
      if (!ok) {
        this.refuse(`libCall:${diagBase}.${kind}-callback:unsupported-shape`, loc);
        return this.doneClosDead(idx, made);
      }
      if (cbType.params.length === 2) {
        // The declared-PREFIX rule cuts both ways: a transform/flush
        // override MAY drop the data param (arity 1, handled above like
        // any other completion callback — the tail below supplies a null
        // data value for it) or declare it (arity 2, here). No OTHER kind
        // ever has two declared params.
        if (!isTransformish) {
          this.refuse(`libCall:writable.${kind}-callback:arity-2`, loc);
          return this.doneClosDead(idx, made);
        }
        const dType = cbType.params[1]!;
        let dataOk = false;
        if (dType.kind === "union") {
          const ddef = this.unionDef(dType.unionId);
          const bytesIdx = ddef.arms.findIndex((a) => a.kind === "bytes");
          const stringIdx = ddef.arms.findIndex((a) => a.kind === "string");
          const allOthersNullish = ddef.arms.every(
            (a, i) => i === bytesIdx || i === stringIdx || a.kind === "nullT" || a.kind === "undefinedT",
          );
          if ((bytesIdx >= 0 || stringIdx >= 0) && allOthersNullish) {
            const bytesArmStruct = bytesIdx >= 0 ? this.unionArmStruct(dType.unionId, bytesIdx, loc) : null;
            const stringArmStruct = stringIdx >= 0 ? this.unionArmStruct(dType.unionId, stringIdx, loc) : null;
            if ((bytesIdx < 0 || bytesArmStruct !== null) && (stringIdx < 0 || stringArmStruct !== null)) {
              const TAG = SELFT + extraLocals.length;
              extraLocals.push(I32);
              c.localGet(2);
              c.structGet(this.unions.base(), 0);
              c.localSet(TAG);
              // Nested if/else-chain, innermost-out: default null, then
              // wrap with the string arm's check (if present), then the
              // bytes arm's check (if present) — either or both may be
              // absent from a narrower override, `allOthersNullish`
              // above already guarantees nothing ELSE is concrete.
              const emitDefault = (): void => c.refNull(this.bytesB.bytesType());
              const emitString = (inner: () => void): void => {
                if (stringIdx < 0) return inner();
                c.localGet(TAG);
                c.i32Const(stringIdx);
                c.i32Eq();
                c.ifResult(bytesRefType);
                c.localGet(2);
                c.refCast(stringArmStruct!);
                c.structGet(stringArmStruct!, 1); // PAYLOAD: a string value
                this.emitFlat(c);
                c.call(this.bytesB.fromStrHelper("utf8", "Buffer"));
                c.else_();
                inner();
                c.end();
              };
              const emitBytes = (inner: () => void): void => {
                if (bytesIdx < 0) return inner();
                c.localGet(TAG);
                c.i32Const(bytesIdx);
                c.i32Eq();
                c.ifResult(bytesRefType);
                c.localGet(2);
                c.refCast(bytesArmStruct!);
                c.structGet(bytesArmStruct!, 1); // PAYLOAD: bytesRef, already the right shape
                c.else_();
                inner();
                c.end();
              };
              emitBytes(() => emitString(emitDefault));
              dataPushed = true;
              dataOk = true;
            }
          }
        }
        if (!dataOk) {
          this.refuse(`libCall:${diagBase}.${kind}-callback:unsupported-data-shape`, loc);
          return this.doneClosDead(idx, made);
        }
      } else if (cbType.params.length > 2) {
        this.refuse(`libCall:${diagBase}.${kind}-callback:arity-${cbType.params.length}`, loc);
        return this.doneClosDead(idx, made);
      }
    }
    if (isTransformish && !dataPushed) {
      // A transform/flush callback declared 0 or 1 params (no data slot
      // reachable through it at all) — the tail still needs a value.
      c.refNull(this.bytesB.bytesType());
    }
    if (kind === "write" || kind === "transform") {
      // FIX ROUND (P2-1, gate finding): `_write`/`_transform`'s own
      // completion lands through `writeDoneLandingCore` rather than
      // `afterWriteCore`/`afterTransformCore` directly — its own header
      // has the measured mechanism (Node's real `onwrite`'s `state.sync`
      // check: a callback invoked SYNCHRONOUSLY defers its continuation
      // by one tick; an already-async one continues immediately, this
      // file's existing behavior, unchanged). `kind === "write"` never
      // pushed a data value above (only transform/flush are
      // `isTransformish`), so it needs an explicit null here — the
      // shared landing's signature is uniform over both kinds.
      if (kind === "write") c.refNull(this.bytesB.bytesType());
      c.i32Const(kind === "transform" ? 1 : 0);
      c.call(this.stream.writeDoneLandingCore());
    } else {
      c.call(
        kind === "final"
          ? this.stream.finalDoneCore()
          : kind === "destroy"
            ? this.stream.destroyErrDefaultCore()
            : this.stream.flushDoneCore(),
      );
    }
    this.mb.setBody(idx, extraLocals, c.bytes());
    return made;
  },

  /** A `doneClosFor` refusal already recorded a diagnostic — the function
   * was DECLARED (its index is live, possibly already referenced by a
   * cached `struct`) so it still needs a valid (if dead) body: an
   * `unreachable` walker body, `walkerDead`'s own precedent. */
  doneClosDead(idx: number, made: { struct: number; fn: number }): { struct: number; fn: number } | null {
    this.walkerDead(idx);
    return made; // struct/fn indices stay valid wasm even though the body traps
  },

  /** DYN-ADAPTER PHASE: the completion-callback slot in a "thisless"
   * adapterT (write/final/destroy/transform/flush) is uniformly DYN too
   * — `doneClosFor`'s own typed-closure mint has no `cbType` to match
   * against here, so this mints a REAL dyn FUNC value instead (via
   * `dyn.boxFn` at the call site below), whose thunk matches
   * `dyn.thunkSig()` exactly: `(closEq, argsVec) -> dyn`. The env struct
   * carries (root[, wreq] — write/transform only, mirroring doneClosFor's
   * own WREQ_FIELD: kept for a future need, never read as a call
   * argument, same FIFO reasoning its header gives). Cached by KIND
   * alone (no signature variance to key on — every dyn callback of one
   * kind has the identical env/thunk shape, unlike doneClosFor's
   * per-cbType cache).
   *
   * The err argument's dispatch (MEASURED, m-cb-err-matrix.cjs against
   * real Node — 9 values, string/num0/num1/true/false/plainobj/
   * realError/undefined/null): Node's onwriteError path is PURE JS
   * TRUTHINESS on the raw callback argument, no type coercion — a
   * truthy string/number/bool/plain-object fires 'error' with that
   * EXACT value, unchanged. `RS_ERROR`/`destroyErrCore`/the whole
   * error-dispatch pipeline is typed to a real `%Error`-rooted class
   * ref, which has no representation for a non-Error truthy value — a
   * genuine, deliberate, expressible divergence (a `.cjs` program can
   * write `cb("oops")` today and it compiles): registered as
   * SEMANTICS.md S051 (reused — the number the withdrawn allowHalfOpen
   * trap vacated), a loud runtime trap, S050's own mold. `dyn.truthy()`
   * (pre-existing, ToBoolean over any dyn kind) decides falsy vs truthy;
   * `dyn.isError()` + the phase's own new `dyn.toError()` (dyn.ts, the
   * `fromError()` cache's reverse scan) decide Error vs the S051 trap. */
  dynDoneClosFor(
    kind: "write" | "final" | "destroy" | "transform" | "flush",
    loc: SrcLoc | undefined,
  ): { env: number; fn: number } | null {
    const hit = this.dynDoneClosFns.get(kind);
    if (hit !== undefined) return hit;
    const rootInfo = this.classInfo("%Readable", loc);
    if (rootInfo === null) {
      this.dynDoneClosFns.set(kind, null);
      return null;
    }
    const rootRef = this.classes.ref(rootInfo);
    const needsWreq = kind === "write" || kind === "transform";
    const isTransformish = kind === "transform" || kind === "flush";
    const ROOT_FIELD = 0;
    const fields: FieldType[] = [{ storage: rootRef, mutable: false }];
    if (needsWreq) fields.push({ storage: this.stream.wReqRef(), mutable: false });
    const env = this.mb.openStructType(`dynDoneEnv:${kind}`, fields);
    const idx = this.mb.declareFunc(this.dyn.thunkSig(), `%w.dyn.doneThunk:${kind}`);
    const made = { env, fn: idx };
    this.dynDoneClosFns.set(kind, made);
    const c = new Code();
    const CLOS = 0, ARGS = 1, ENVL = 2, N = 3, ARG0 = 4, ERR = 5, ARG1 = 6, DATA = 7;
    const envRef: ValType = { kind: "ref", nullable: true, typeIndex: env };
    const dynRef = this.dyn.dynRef();
    const errRefType: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const bytesRefType = this.bytesB.bytesRef();
    c.localGet(CLOS);
    c.refCast(env);
    c.localSet(ENVL);
    c.localGet(ARGS);
    c.structGet(this.dynVecInfo().struct, LEN);
    c.localSet(N);
    // ERR: absent (N < 1) or falsy -> null; truthy + isError() -> the
    // real errRef (toError()'s reverse lookup); truthy, not an Error ->
    // S051's own trap (named, registered — this method's own header).
    c.localGet(N);
    c.i32Const(1);
    c.i32GeS();
    c.ifResult(errRefType);
    c.localGet(ARGS);
    c.f64Const(0);
    c.call(this.vecs.get(this.dynVecInfo()));
    c.localSet(ARG0);
    c.localGet(ARG0);
    c.call(this.dyn.truthy());
    c.ifResult(errRefType);
    c.localGet(ARG0);
    c.call(this.dyn.isError());
    c.ifResult(errRefType);
    c.localGet(ARG0);
    c.call(this.dyn.toError());
    c.else_();
    // NOT emitSetCellErrorLit(): that writes to `this.fn.code` (the
    // NORMAL walker's own tracked current function) — found by
    // execution exactly like the design notes' §2 warned, but caught
    // here fresh: the trap fired from wherever `this.fn` happened to
    // point at BUILD time (this thunk being a hand-built Code buffer,
    // called from writeThunkFor's own hand-built body during
    // construction-time compilation), not from THIS thunk when actually
    // INVOKED — no reachability probe ever printed, because the
    // corrupted code landed in an unrelated function entirely.
    // `emitSetCellError(c, ...)` — the explicit-buffer variant — is the
    // correct call here, mirroring `emitSetCellErrorLit`'s own internal
    // delegation with MY `c` instead of `this.fn.code`.
    this.emitFenceFatal(c, (cc) => this.pushStrLitInto(cc, "a non-Error completion-callback argument is not supported yet (SEMANTICS.md S051)"), null);
    c.call(this.reportUncaughtHelper());
    c.unreachable(); // reportUncaughtHelper never returns; satisfies the ifResult's errRefType arm
    c.end();
    c.else_();
    c.refNull(this.exc().errT);
    c.end();
    c.else_();
    c.refNull(this.exc().errT);
    c.end();
    c.localSet(ERR);
    if (isTransformish) {
      // DATA: absent (N < 2) or not BYTES/STR -> null; BYTES -> the
      // payload directly; STR -> converted to bytes (utf8, matching
      // doneClosFor's OWN string-arm conversion for the typed path).
      c.localGet(N);
      c.i32Const(2);
      c.i32GeS();
      c.ifResult(bytesRefType);
      c.localGet(ARGS);
      c.f64Const(1);
      c.call(this.vecs.get(this.dynVecInfo()));
      c.localSet(ARG1);
      c.localGet(ARG1);
      c.structGet(this.dyn.dynT(), DYN_KIND);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.ifResult(bytesRefType);
      this.dyn.bytesPayloadBytes(c, (cc) => cc.localGet(ARG1));
      c.else_();
      c.localGet(ARG1);
      c.structGet(this.dyn.dynT(), DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifResult(bytesRefType);
      c.localGet(ARG1);
      c.structGet(this.dyn.dynT(), DYN_REF);
      emitFlatCast(c, this.strType);
      c.call(this.bytesB.fromStrHelper("utf8", "Buffer"));
      c.else_();
      c.refNull(this.bytesB.bytesType());
      c.end();
      c.end();
      c.else_();
      c.refNull(this.bytesB.bytesType());
      c.end();
      c.localSet(DATA);
    }
    if (kind === "transform" || kind === "write") {
      // FIX ROUND (P2-1) CONTINUATION: mirrors doneClosFor's OWN
      // already-fixed "write"/"transform" kinds (this function's typed
      // sibling, ~line 3467). "transform": afterTransformCore was
      // removed because it bundled a Transform's synchronous
      // readable-side push together with its (sometimes-deferred)
      // write-completion notification, which is NOT how Node behaves
      // (writeDoneLandingCore's own header has the measured mechanism).
      // Neither dyn-typed sibling was fixed when doneClosFor was — gaps
      // found only while removing afterTransformCore's last callers
      // (afterWriteCore itself is one, LAYER 5's own split — it no
      // longer does its own bookkeeping, so a bare 2-arg call here is
      // now a malformed-module bug, not just a missed-defer one) — not
      // new scope. "write" riding here too means a dyn-typed
      // `write(chunk, enc, cb)` override's completion is now ALSO
      // correctly deferred when synchronous, matching the typed path,
      // rather than being left calling afterWriteCore's bookkeeping-free
      // tail directly with no bookkeeping ever having run.
      c.localGet(ENVL);
      c.structGet(env, ROOT_FIELD);
      c.localGet(ERR);
      if (kind === "transform") c.localGet(DATA);
      else c.refNull(this.bytesB.bytesType()); // "write" has no data slot at all
      c.i32Const(kind === "transform" ? 1 : 0); // isTransform
      c.call(this.stream.writeDoneLandingCore());
    } else {
      c.localGet(ENVL);
      c.structGet(env, ROOT_FIELD);
      c.localGet(ERR);
      if (isTransformish) c.localGet(DATA); // "flush" still needs DATA; "final"/"destroy" don't
      c.call(kind === "final" ? this.stream.finalDoneCore() : kind === "destroy" ? this.stream.destroyErrDefaultCore() : this.stream.flushDoneCore());
    }
    c.globalGet(this.dyn.undefinedGlobal());
    const extraLocals: ValType[] = [envRef, I32, dynRef, errRefType];
    if (isTransformish) extraLocals.push(dynRef, bytesRefType);
    this.mb.setBody(idx, extraLocals, c.bytes());
    return made;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    doneClosFor: (typeof streamDoneClosPart)["doneClosFor"];
    doneClosDead: (typeof streamDoneClosPart)["doneClosDead"];
    dynDoneClosFor: (typeof streamDoneClosPart)["dynDoneClosFor"];
  }
}
