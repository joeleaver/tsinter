/* Assembler part: the Function-constructor evaluator's thunk (fn-eval)
 * and its destructuring walk: the entry check, the recursive pattern,
 * array rest and object patterns.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { SrcLoc } from "../../../../ir/nodes.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { I32 } from "../../module.js";
import type { FnEvalSub, FnEvalValue, FnEvalPattern, FnEvalPlan } from "./parser.js";
import type { FnEvalCtx, WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** Does evaluating this default run a function? */
function callsFunction(v: FnEvalValue): boolean {
  if (v.kind === "arrayLit") return v.items.some((item) => item !== null && callsFunction(item));
  if (v.kind === "objectLit") return v.props.some((p) => callsFunction(p.value));
  return v.kind === "call";
}

export const fnEvalPatternsPart = {
  fnEvalClosMarkerType(): number {
    this.fnEvalClosMarkerT ??= this.mb.openStructType("fnEval:clos", []);
    return this.fnEvalClosMarkerT;
  },

  /** Builds one synthetic thunk for a recognized plan. Returns the
   * thunk's function index, or null (a named refusal already fired;
   * the function is left as a published `unreachable` stub via
   * `walkerDead`, per this file's established mid-build-failure
   * convention — the caller must not reference the index further). */
  emitFnEvalThunk(plan: FnEvalPlan, loc: SrcLoc | undefined): number | null {
    const idx = this.mb.declareFunc(this.dyn.thunkSig(), `%w.fnEval:${this.fnEvalSeq++}`);
    const w = this.newWalker(2);
    if (!this.emitFnEvalThunkBody(w, plan, loc)) return this.walkerDead(idx);
    this.mb.setBody(idx, w.locals, w.c.bytes());
    return idx;
  },

  /** Param 0 (the boxed closure, `eq`) is unused — this thunk captures
   * nothing, everything it needs rides the args vector. Param 1 is the
   * args vector itself: `[v, extra0, extra1, ...]`, exactly the
   * parameter list `parseFnEvalConstruct` already validated. */
  emitFnEvalThunkBody(w: WalkerCtx, plan: FnEvalPlan, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    if (plan.kind === "trap") {
      // islandTrapFnValue's shape: unconditionally throw the compiler's
      // own message (an abstract-class construction attempt, etc.) —
      // the caller's `dyn.callFn()`/`invoke()` checks pending and never
      // reads this value.
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, plan.message), null);
      c.refNull(dyn.dynT());
      return true;
    }
    const ARGS = 1;
    const v = this.wlocal(w, dynRef);
    dyn.arrOwn(c, (x) => x.localGet(ARGS), (x) => x.i32Const(0), "arg");
    c.localSet(v);
    const extraLocals: number[] = [];
    if (plan.numExtras > 0) {
      const n = this.wlocal(w, I32);
      dyn.arrLen(c, (x) => x.localGet(ARGS));
      c.localSet(n);
      for (let i = 0; i < plan.numExtras; i++) {
        const slot = this.wlocal(w, dynRef);
        c.i32Const(1 + i);
        c.localGet(n);
        c.i32LtU();
        c.ifResult(dynRef);
        dyn.arrOwn(c, (x) => x.localGet(ARGS), (x) => x.i32Const(1 + i), "arg");
        c.else_();
        c.globalGet(dyn.undefinedGlobal());
        c.end();
        c.localSet(slot);
        extraLocals.push(slot);
      }
    }
    const tempLocals: number[] = [];
    for (let i = 0; i < plan.numTemps; i++) tempLocals.push(this.wlocal(w, dynRef));
    const ctx: FnEvalCtx = { w, extraLocals, tempLocals };
    if (!this.emitFnEvalTopLevel(ctx, plan.pattern, v, loc)) return false;
    // `return [__0, __1, ...]` — the temps, in bind order.
    const out = this.wlocal(w, dyn.arrRef());
    dyn.pushNewArr(c);
    c.localSet(out);
    for (const t of tempLocals) {
      c.localGet(out);
      c.localGet(t);
      c.call(dyn.arrPush());
    }
    dyn.boxArr(c, (x) => x.localGet(out));
    return true;
  },

  /** The top-level pattern gets its OWN entry check ahead of
   * `emitFnEvalPattern`'s (shared, recursive) walk: an object pattern's
   * RequireObjectCoercible carries V8's exact destructuring wording —
   * oracle-measured (`new Function("v", body)(null/undefined)` against
   * every observed body shape): ALWAYS `"Cannot destructure 'v' as it is
   * null/undefined."`, the bare form, regardless of whether the pattern
   * has properties (the "property 'x' of" variant dynDestrCheck's
   * generic case carries never appears here — 'v' is always a bare
   * parameter reference, never a member-expression RHS). An array
   * pattern's iterability check has NO such special-casing (`dyn.iterN`
   * throws the identical "not iterable" wording at any nesting depth,
   * confirmed against Node), so array patterns route straight through
   * to the shared walk with no separate top-level step. */
  emitFnEvalTopLevel(ctx: FnEvalCtx, pattern: FnEvalPattern, srcLocal: number, loc: SrcLoc | undefined): boolean {
    if (pattern.kind === "object") {
      const { w } = ctx;
      const c = w.c;
      const dyn = this.dyn;
      const k = this.wlocal(w, I32);
      c.localGet(srcLocal);
      c.structGet(dyn.dynT(), DYN_KIND);
      c.localTee(k);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(k);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(k);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifResult(this.strRef);
      this.pushStrLitInto(c, "Cannot destructure 'v' as it is undefined.");
      c.else_();
      this.pushStrLitInto(c, "Cannot destructure 'v' as it is null.");
      c.end();
      const msg = this.wlocal(w, this.strRef);
      c.localSet(msg);
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => x.localGet(msg), null);
      c.refNull(dyn.dynT());
      c.return_();
      c.end();
    }
    return this.emitFnEvalPattern(ctx, pattern, srcLocal, loc);
  },

  /** The shared, recursive pattern walk — every NESTED sub-pattern
   * re-enters here directly (no RequireObjectCoercible re-check: a
   * nested object sub-pattern reading from a null/undefined value gets
   * whatever `keyGet`'s own nullish-receiver TypeError says, which IS
   * Node's real answer for a non-empty nested pattern — oracle-measured
   * — and an array sub-pattern gets `dyn.iterN`'s uniform wording either
   * way). Rest (object or array) refuses named — unimplemented this
   * gate. */
  emitFnEvalPattern(ctx: FnEvalCtx, pattern: FnEvalPattern, srcLocal: number, loc: SrcLoc | undefined): boolean {
    if (pattern.kind === "object") return this.emitFnEvalObjectPattern(ctx, pattern, srcLocal, loc);
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    // JS's own grammar admits a rest element only in the LAST position
    // (a syntax error anywhere else) — the frontend's synthesis never
    // produces anything else, so the leading (non-rest) count is simply
    // "all of them" unless the LAST slot is rest.
    const lastElem = pattern.elems[pattern.elems.length - 1];
    const hasRest = lastElem !== undefined && lastElem !== null && lastElem.rest;
    const leadingCount = hasRest ? pattern.elems.length - 1 : pattern.elems.length;
    if (this.iterCursorsLive) srcLocal = this.emitFnEvalCursorSource(ctx, pattern, srcLocal, hasRest, loc);
    // dyn.iterN(v, n): GetIterator plus n steps, ARRAY-DESTRUCTURING
    // semantics (index/codepoint stepping, past-the-end undefined, the
    // engine's own not-iterable wording) — no hand-rolled iterator
    // protocol needed, this primitive already IS it.
    const boxed = this.wlocal(w, dyn.dynRef());
    c.localGet(srcLocal);
    c.i32Const(leadingCount);
    c.call(dyn.iterN());
    this.emitWalkerPending(c, dyn.dynRef());
    c.localSet(boxed);
    const payload = this.wlocal(w, dyn.arrRef());
    dyn.arrPayload(c, (x) => x.localGet(boxed));
    c.localSet(payload);
    if (!this.emitFnEvalArrayElems(ctx, pattern.elems.slice(0, leadingCount), payload, loc)) return false;
    if (hasRest) return this.emitFnEvalArrayRest(ctx, lastElem!.sub, srcLocal, leadingCount, loc);
    return true;
  },

  /** GH #655: an array pattern whose source may be an instance of an
   * iterable class, which iterates once. With a rest element the whole
   * iterator drains into the array both reads below take. A default that
   * calls a function, or a nested pattern, runs between two steps of the
   * iterator, where iterN takes every step first: over an instance that
   * stops by name. Answers the local holding the source to read. */
  emitFnEvalCursorSource(
    ctx: FnEvalCtx,
    pattern: FnEvalPattern & { kind: "array" },
    srcLocal: number,
    hasRest: boolean,
    loc: SrcLoc | undefined,
  ): number {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    const interleaves = pattern.elems.some((el) => el !== null && !el.rest && ((el.default !== null && callsFunction(el.default)) || el.sub.kind === "nested"));
    if (!interleaves && !hasRest) return srcLocal;
    const cur = this.wlocal(w, dyn.dynRef());
    const src = this.wlocal(w, dyn.dynRef());
    c.localGet(srcLocal);
    c.localSet(src);
    c.localGet(srcLocal);
    c.call(dyn.iterCursor());
    c.localSet(cur);
    this.emitWalkerPending(c, dyn.dynRef());
    c.localGet(cur);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    if (interleaves) {
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, `destructuring an instance of an iterable class held in a dynamic value inside an object pattern, with nested patterns or defaults that call functions, is not supported yet (destructure it on its own) [SC1031${this.fenceSiteTag(loc)}]`), "");
    } else {
      const vec = this.wlocal(w, dyn.arrRef());
      dyn.pushNewArr(c);
      c.localSet(vec);
      c.localGet(cur);
      c.localGet(vec);
      c.i32Const(-1);
      c.call(dyn.cursorPush());
      this.emitWalkerPending(c, dyn.dynRef());
      dyn.boxArr(c, (x) => x.localGet(vec));
      c.localSet(src);
    }
    c.end();
    return src;
  },

  /** `[..., ...rest] = v`: `dyn.iterPack` is the SAME per-kind (ARR
   * index / STR code point) drain `iterN` uses, unbounded — it answers
   * the WHOLE source as a fresh array. The preceding `iterN` call (in
   * `emitFnEvalPattern`, always run first) already proved `v` iterable
   * (ARR or STR — the only two kinds either primitive supports), so
   * `iterPack`'s own not-iterable check can never actually fire here;
   * the empty message matches `iterN`'s own generic "not iterable"
   * wording, consistent with the fact this recognizer's `v` never
   * carries a distinguishable source spelling (the top-level check's
   * own oracle-measured finding). `leadingCount` is where the rest
   * slice starts — the elements ALREADY bound above are simply skipped
   * here, no double-read (arrays/strings are index-stable, not one-shot
   * iterators, so re-draining the same source twice is idempotent). */
  emitFnEvalArrayRest(
    ctx: FnEvalCtx,
    sub: FnEvalSub,
    srcLocal: number,
    leadingCount: number,
    loc: SrcLoc | undefined,
  ): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    const full = this.wlocal(w, dynRef);
    c.localGet(srcLocal);
    this.pushStrLitInto(c, "");
    c.call(dyn.iterPack());
    this.emitWalkerPending(c, dynRef);
    c.localSet(full);
    const fullPayload = this.wlocal(w, dyn.arrRef());
    dyn.arrPayload(c, (x) => x.localGet(full));
    c.localSet(fullPayload);
    const n = this.wlocal(w, I32);
    dyn.arrLen(c, (x) => x.localGet(fullPayload));
    c.localSet(n);
    const restArr = this.wlocal(w, dyn.arrRef());
    dyn.pushNewArr(c);
    c.localSet(restArr);
    const i = this.wlocal(w, I32);
    c.i32Const(leadingCount);
    c.localSet(i);
    c.block();
    c.loop();
    c.localGet(i);
    c.localGet(n);
    c.i32GeU();
    c.brIf(1);
    c.localGet(restArr);
    dyn.arrOwn(c, (x) => x.localGet(fullPayload), (x) => x.localGet(i), "built");
    c.call(dyn.arrPush());
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(i);
    c.br(0);
    c.end();
    c.end();
    dyn.boxArr(c, (x) => x.localGet(restArr));
    const restVal = this.wlocal(w, dynRef);
    c.localSet(restVal);
    return this.emitFnEvalBindSub(ctx, sub, restVal, loc);
  },

  emitFnEvalObjectPattern(
    ctx: FnEvalCtx,
    pattern: FnEvalPattern & { kind: "object" },
    srcLocal: number,
    loc: SrcLoc | undefined,
  ): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    // Every NON-rest key this prop reads — literal AND computed alike —
    // is recorded as a strRef local so a trailing rest (JS's grammar:
    // only the LAST prop may be rest) can exclude exactly these from
    // its own-keys walk, whether the key's actual runtime string was
    // known at compile time or not.
    const consumedKeys: number[] = [];
    let restSub: FnEvalSub | null = null;
    for (const prop of pattern.props) {
      if (prop.rest) {
        restSub = prop.sub;
        continue;
      }
      const val = this.wlocal(w, dynRef);
      const keyLocal = this.wlocal(w, this.strRef);
      if (prop.key.kind === "lit") {
        this.pushStrLitInto(c, prop.key.value);
        c.localSet(keyLocal);
        consumedKeys.push(keyLocal);
        c.localGet(srcLocal);
        // A LITERAL key keeps the getProp proto-fence dispatch (the same
        // one jsOp:getProp itself uses) — a real prototype method (e.g.
        // `const {toString} = v`) must read the real function, not
        // `keyGet`'s own-properties-only undefined.
        this.emitDynGetProp(c, prop.key.value, this.ctorKeepsUndefined(loc), loc, { get: (t) => this.wlocal(w, t) });
      } else {
        // A COMPUTED key (extra or call-shaped): ToPropertyKey reduces
        // to ToString here — this representation has no Symbol kind, so
        // `dyn.toStr()` (String(v)) is exactly it. Known, narrow gap:
        // this path does NOT route through the proto-fence tables (they
        // are keyed by a COMPILE-TIME name, not a runtime string), so a
        // computed key that happens to equal an unmodeled prototype
        // member name on a receiver missing an OWN property of that
        // name reads `keyGet`'s own-properties-only undefined rather
        // than the real prototype function — not observed in any
        // measured corpus shape (documented, not registered as an
        // S-entry: a scoped limitation, not a deliberate divergence).
        if (!this.emitFnEvalKeyString(ctx, prop.key, loc)) return false;
        c.localSet(keyLocal);
        consumedKeys.push(keyLocal);
        c.localGet(srcLocal);
        c.localGet(keyLocal);
        c.i32Const(0); // opt=false
        c.call(dyn.keyGet());
      }
      this.emitWalkerPending(c, dynRef);
      c.localSet(val);
      if (!this.emitFnEvalApplyDefault(ctx, val, prop.default, loc)) return false;
      if (!this.emitFnEvalBindSub(ctx, prop.sub, val, loc)) return false;
    }
    if (restSub !== null) return this.emitFnEvalObjectRest(ctx, restSub, srcLocal, consumedKeys, loc);
    return true;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    fnEvalClosMarkerType: (typeof fnEvalPatternsPart)["fnEvalClosMarkerType"];
    emitFnEvalThunk: (typeof fnEvalPatternsPart)["emitFnEvalThunk"];
    emitFnEvalThunkBody: (typeof fnEvalPatternsPart)["emitFnEvalThunkBody"];
    emitFnEvalTopLevel: (typeof fnEvalPatternsPart)["emitFnEvalTopLevel"];
    emitFnEvalPattern: (typeof fnEvalPatternsPart)["emitFnEvalPattern"];
    emitFnEvalCursorSource: (typeof fnEvalPatternsPart)["emitFnEvalCursorSource"];
    emitFnEvalArrayRest: (typeof fnEvalPatternsPart)["emitFnEvalArrayRest"];
    emitFnEvalObjectPattern: (typeof fnEvalPatternsPart)["emitFnEvalObjectPattern"];
  }
}
