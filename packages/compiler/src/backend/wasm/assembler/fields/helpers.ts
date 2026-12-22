/* The Assembler's state for the standalone runtime helpers it emits on
 * first use: increment 23's helpers, node:assert's deepStrictEqual memo
 * and throws shapes, library mode's globals, the scalar runtime and the
 * string-to-number caches. */
import { LibBudget } from "../../lib-budget.js";
import { Ieee754 } from "../../ieee754.js";
import { AssemblerPromiseState } from "./promises.js";

export class AssemblerHelperState extends AssemblerPromiseState {
  /* ── increment 23 P1's standalone helpers ───────────────────────────
   * Every function below builds a DIFFERENT wasm function's own body (a
   * fresh `Code` instance, own local numbering) — they use BARE
   * `c.ifVoid()/c.block()/c.loop()/c.end()`, NEVER `this.openIf()`/
   * `this.close()` (those track `this.fn`, the CURRENTLY-COMPILING
   * PROGRAM function's own depth — unrelated to a standalone helper's
   * structure), and never `this.acquireScratch`/`this.emitUnwind` for
   * the same reason (scratch pooling and the try-stack both live on
   * `this.fn`). `this.insp.*` (InspectBuilder), `this.strEqHelper()`,
   * `this.exc()`, `emitSetCellError` (explicit `c` param), and
   * `pushStrLitInto` (explicit `c` param) are all module-level and safe
   * to call from anywhere, exactly like inspb/circular.ts's own growEq/
   * circCheck/seenPush already do. */

  sameValueF64Func: number | null = null;
  eqFailFunc: number | null = null;
  neqFailFunc: number | null = null;
  dynEqFailFunc: number | null = null;
  dynNeqFailFunc: number | null = null;
  /* ── the deepStrictEqual cycle memo (assert.deqEnter/deqLeave) ───────
   * Node's REAL memo (lib/internal/util/comparisons.js, handleCycles —
   * SEMANTICS.md S056 has the full measured record and why the exact
   * gate is not portable) is not one rule but TWO, gated by which of
   * three phases the memo is in for the CURRENT top-level comparison:
   *   depth 1 (memos===undefined): record the pair (a,b) as top; WALK
   *     unconditionally — nothing to compare against yet.
   *   depth 2 (set===undefined, deep===false): PAIR rules against the
   *     top pair ONLY — a===top.a -> answer (b===top.b); b===top.b ->
   *     UNEQUAL; otherwise record (c,d) as "mid", deep=true, WALK.
   *   depth ≥3 (deep===true, set still undefined on the FIRST such
   *     call): promote — seed one Set with {a,b,c,d} — then and for
   *     EVERY later call in this comparison, regardless of nominal
   *     depth, apply the 3-way SET rule: both present -> EQUAL, exactly
   *     one -> UNEQUAL, neither -> push both and WALK.
   * detectCycles's stack-overflow gate (fresh Node runs NO memo at all
   * until a real overflow) is ported only for a program that compares a
   * type with getters, which can tell how often it was walked
   * (assert/compare-owner.ts); elsewhere S056, Joe's option A: this memo
   * runs on every comparison, deterministically.
   * State: a `depth` counter (counts open WALK frames only — a frame
   * opens exactly when a call returns WALK and its matching deqLeave
   * fires when that frame's own walk returns); the top pair (a,b) and
   * the mid pair (c,d), one slot each — Node's memos object holds
   * exactly one of each, never stacked, because the pair-rule phase is
   * reachable only until the FIRST promotion anywhere in the tree, and
   * a fresh mid slot is only opened after the previous one's frame has
   * fully closed; a `deep`/`setActive` flag pair mirroring memos.deep /
   * (memos.set !== undefined); and the promoted set itself, kept as the
   * two parallel growable eqref arrays below (modeled on inspb/circular.ts's
   * circCheck/seenPush precedent, doubled for pairs) — a flat scan of
   * both columns for a value is exactly Set-membership, since every
   * push adds both sides. deqLeave classifies its own cleanup by the
   * PRE-decrement depth value alone (1 -> full reset, matching a fresh
   * memos next call; 2 -> the mid-pair/deep cleanup; ≥3 -> pop one set
   * entry) — this is safe even for a later sibling that nominally lands
   * at depth 2 through the set rule (once promoted, setActive is
   * permanently true, so its "conditional pop" degenerates to exactly
   * the ordinary pop; see FINDINGS for the traced proof). Called only
   * from deepEqHelper's cycle wrapper (lower-assert-deep.ts), strictly LIFO,
   * never across a suspension. InspectBuilder's own growEq/eqArr/EQ_REF
   * are private to that class — EQ_REF/EQ_HEAP are already module-scope
   * consts in THIS file — so this is its own small copy of the array
   * shape rather than threading a public accessor through for one
   * caller. */

  deqArrT: number | null = null;
  deqAG: number | null = null;
  deqBG: number | null = null;
  deqLenG: number | null = null;
  deqTopAG: number | null = null;
  deqTopBG: number | null = null;
  deqMidAG: number | null = null;
  deqMidBG: number | null = null;
  deqDeepG: number | null = null;
  deqSetActiveG: number | null = null;
  deqDepthG: number | null = null;
  pathG: number | null = null;
  pathLenG: number | null = null;
  pathBaseG: number | null = null;
  growPathFunc: number | null = null;
  pathEnterFunc: number | null = null;
  pathLeaveFunc: number | null = null;
  pathOpenFunc: number | null = null;
  pathCloseFunc: number | null = null;
  /* What an owned comparison adds (assert/compare-owner.ts). */
  readonly comparesOwned!: boolean;
  readonly compareGlobals = new Map<string, number>();
  compareFrameT: number | null = null;
  compareFrameG: number | null = null;
  compareOpenFunc: number | null = null;
  compareRetryFunc: number | null = null;
  compareCloseFunc: number | null = null;
  compareDynFunc: number | null = null;
  growDeqAFunc: number | null = null;
  growDeqBFunc: number | null = null;
  pushDeqPairFunc: number | null = null;
  deqEnterFunc: number | null = null;
  deqLeaveFunc: number | null = null;
  /* ── assert.throws(fn, {name/code/message}) — the 3-slot shape
   * accumulator ────────────────────────────────────────────────────── */

  shapeErrG: number | null = null;
  shapeVal0G: number | null = null;
  shapeVal1G: number | null = null;
  shapeVal2G: number | null = null;
  shapePresent0G: number | null = null;
  shapePresent1G: number | null = null;
  shapePresent2G: number | null = null;
  // INC-24 P6: a shape key's expected value can be a regex, per-key
  // (assert/throws.ts's own `k.kind === "str" ? shapeStr : shapeRe`
  // dispatch — measured directly, ALL THREE of code/message/name accept
  // a regex on the Node side, not just message). isRegexNG discriminates
  // which val the slot actually holds; regexVal0/1/2G is the PARALLEL
  // regex-typed storage (shapeValNG stays string-typed and unused for a
  // regex-carrying slot).
  shapeIsRegex0G: number | null = null;
  shapeIsRegex1G: number | null = null;
  shapeIsRegex2G: number | null = null;
  shapeRegexVal0G: number | null = null;
  shapeRegexVal1G: number | null = null;
  shapeRegexVal2G: number | null = null;
  shapeEndFunc: number | null = null;
  /* ── library mode (docs/design/wasm-library-mode.md) ────────────────────
   * The module's exports are the entry's exported functions; module
   * evaluation runs at the start of the FIRST export call (whichever it
   * is), then a drain; every call runs its body, then a drain. A failure —
   * an uncaught exception, an unhandled rejection, a fence, the depth limit
   * — writes its text into the error buffer, hands it to the profile's
   * report import, and traps; the instance is then stopped for good
   * (SEMANTICS.md S140): every later call reports code 4 and traps. A call
   * that finds the state still IN_CALL knows the previous call trapped
   * without reporting (an engine trap), so the rule covers every trap. */

  libStateG = -1;
  libCodeG = -1;
  libErrLenG = -1;
  libDepthG = -1;
  libReportingG = -1;
  /** The scratch arena's base (the persistent heap sits below it and
   * moves it up as it grows), the heap's top, the free list's head. */
  libStageBaseG = -1;
  libHeapTopG = -1;
  libFreeHeadG = -1;
  libTrapFunc = -1;
  /** SEMANTICS.md S153: the execution budget (the profile's `budget`). */
  libBudget: LibBudget | null = null;
  libDepthFailFunc: number | null = null;
  libFenceFunc: number | null = null;
  libToI32Func: number | null = null;
  libToI64S: number | null = null;
  libToI64U: number | null = null;
  libMemFenceFunc: number | null = null;
  libCheckRangeFunc: number | null = null;
  libMemToBytesFunc: number | null = null;
  libStageStrFunc: number | null = null;
  readonly libStageListFns = new Map<number, number>();
  libAllocFunc: number | null = null;
  libFreeFunc: number | null = null;
  libGrowFunc: number | null = null;
  libCorruptFunc: number | null = null;
  libBytesToMemFunc: number | null = null;
  libScratchFunc: number | null = null;
  stageBytesFunc: number | null = null;
  stageStrUtf16Func: number | null = null;
  /* ── the scalar runtime, emitted on first use ───────────────────────────
   *
   * Self-contained bodies over their own Code (hand-counted br depths —
   * they never touch fn state). Each is the bit-exact port of the
   * semantics the native lanes get from C: toInt32 is ECMA ToInt32 via
   * exponent/mantissa surgery (i64.trunc_sat saturates instead of
   * wrapping, so it cannot be used), fmod is musl's shift-subtract
   * fmod (JS % IS C fmod), and the string trio works over the UTF-16
   * unit arrays (S002) — equality unit-wise, ordering per S005's
   * code-point stance or the utf16 flag's raw unit order. */

  f64ToStrFunc: number | null = null;
  d2dFunc: number | null = null;
  ensureRyuTablesFunc: number | null = null;
  toExponentialFunc: number | null = null;
  intlNumFormatEnUsFunc: number | null = null;
  toRadixFunc: number | null = null;
  inspF64Func: number | null = null;
  toInt32Func: number | null = null;
  fmodFunc: number | null = null;
  /* ── increment 21 stage B: the caches of the string-to-number coercion
   * helpers, whose methods are the assembler/coerce/ parts (radix-int,
   * radix-scan, decimal-scan, to-number). */

  digitValFunc: number | null = null;
  radixIntPow2Func: number | null = null;
  radixIntGenericFunc: number | null = null;
  radixScanWholeFunc: number | null = null;
  radixScanPrefixFunc: number | null = null;
  log2Pow2RadixFunc: number | null = null;
  decimalWholeFunc: number | null = null;
  decimalPrefixFunc: number | null = null;
  matchInfinityWholeFunc: number | null = null;
  matchInfinityPrefixFunc: number | null = null;
  parseFloatFunc: number | null = null;
  parseIntFunc: number | null = null;
  strToNumFunc: number | null = null;
  jsToNumberFunc: number | null = null;
  jsIsStrLikeFunc: number | null = null;
  ieee754: Ieee754 | null = null;
  f16roundFunc: number | null = null;
  jsPowFunc: number | null = null;
  powCoreFunc: number | null = null;
  strEqFunc: number | null = null;
  strCmpFunc: number | null = null;
  strCmpU16Func: number | null = null;
  errToStrFunc: number | null = null;
  concatFunc: number | null = null;
  strTooLongFunc: number | null = null;
}
