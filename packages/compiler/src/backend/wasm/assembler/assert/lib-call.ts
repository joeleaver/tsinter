/* Assembler part: node:assert's libCalls (lower-assert.ts). The
 * dispatcher over emitAssertLibCall's segments (unit E4 cut its one
 * switch into them, in order), and the object-equality and core
 * segments.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrBytesElem, IrExpr } from "../../../../ir/nodes.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** The element kind of a bytes-typed assert operand (refEqBytes /
 * bytesDeepEq take two operands of one static bytes type). */
function bytesElemOf(operand: IrExpr): IrBytesElem {
  if (operand.type.kind !== "bytes") throw new Error("emitter bug: a bytes assert operand is not bytes-typed");
  return operand.type.elem;
}

export const assertLibCallPart = {
  /** node:assert (lower-assert.ts) — four cases. Buffer/Uint8Array
   * strict+deep equality (assert.refEqBytes / assert.bytesDeepEq);
   * bare-function strict equality (assert.refEqFn — the 1681 stretch,
   * simpler than refEqBytes since no "same structure" branch is ever
   * possible for functions, deep-equality over functions being
   * reference identity by construction); and the generic pass/throw
   * wrapper (assert.deepResult) that ALSO serves the frontend's
   * synthesized per-type deep-equality helpers (deepEqHelper's
   * `%assert.deq.N` functions are ordinary `call` IR, not a libCall of
   * their own — their bodies use plain `bin "==="` and
   * `arrIntrinsic:length`, already built, so a func-element array's deep
   * equality reaches wasm-side support through THIS one wrapper alone).
   *
   * MESSAGE SCOPE (deliberate, registered — SEMANTICS.md S054): this
   * pass's three named claims (1677/1680/1681) only ever read
   * `e.message.split("\n")[0]` — never Node's later diff lines. The
   * thrown AssertionError's `.message` therefore carries ONLY the header
   * string (or the verbatim custom message) — never Node's full
   * multi-line `util.inspect` diff block. `.name`/`.code` are byte-exact
   * ("AssertionError"/"ERR_ASSERTION") regardless.
   *
   * Every header string below is a STATIC string, measured directly
   * against the Node v24.18.1 oracle (own probes, stage D P3's design
   * note) — never interpolated data. The primitive single-line inline
   * form Node also has ("Expected \"actual\" to be strictly unequal to:
   * 1") is UNREACHABLE from any of these four libCalls: primitives get
   * their own dedicated eqF64/eqStr/eqBool/eqSym libCalls upstream in
   * assert/equal.ts, unbuilt and out of this pass's scope — deepResult's
   * callers (the bytes-deep path and the generic composite path) are
   * always "object-shaped" operands, refEqBytes/refEqFn are bytes/func-
   * typed by construction, and none of the four can ever see a
   * primitive operand. */
  emitAssertLibCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    return (
      this.emitAssertObjectEqCall(e) ||
      this.emitAssertCoreCall(e) ||
      this.emitAssertScalarEqCall(e) ||
      this.emitAssertThrowsCall(e) ||
      this.emitAssertIfErrorCall(e) ||
      this.emitAssertDynCall(e) ||
      this.emitAssertRegexCall(e)
    );
  },

  /** node:assert over object-shaped operands, a segment of emitAssertLibCall:
   * Buffer/Uint8Array deep and strict equality, the generic deep-equality
   * pass/throw wrapper, and bare-function strict equality. Returns false,
   * emitting nothing, for any other libCall. */
  emitAssertObjectEqCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    const REF_EQ_HEADER = 'Expected "actual" to be reference-equal to "expected":';
    const NOT_REF_EQ_HEADER = 'Expected "actual" not to be reference-equal to "expected":';
    const SAME_STRUCTURE_HEADER = "Values have same structure but are not reference-equal:";
    const DEEP_EQUAL_HEADER = "Expected values to be strictly deep-equal:";
    const NOT_DEEP_EQUAL_HEADER = 'Expected "actual" not to be strictly deep-equal to:';
    switch (e.fn) {
      // (a, b, brandsEq) -> bool. Brand-first (Node compares prototypes
      // before content — a Buffer is never deep-equal to a plain
      // Uint8Array even at zero length, measured): brandsEq is a STATIC
      // fact from the checker types (assert/equal.ts), so content only
      // needs checking once it already agrees. Content is Node's strict
      // typed-array rule: the same element count and identical
      // `len × esize` bytes (typed-equals.ts) — so -0 is not 0 and NaNs
      // match only bit for bit. Both operands are one static kind (the
      // frontend's gate, re-checked by ir/validate.ts).
      case "assert.bytesDeepEq": {
        this.walkExpr(e.args[0]!); // a
        this.walkExpr(e.args[1]!); // b
        code.call(this.bytesB.equalsHelper(bytesElemOf(e.args[0]!)));
        this.walkExpr(e.args[2]!); // brandsEq
        code.i32And();
        return true;
      }
      // (a, b, negated, brandsEq, msg, hasMsg) -> void. strictEqual /
      // notStrictEqual over same-bytes-typed operands: reference
      // identity (`ref.eq`, JS-exact for objects), with Node's
      // "same structure" vs "reference-equal" header choice keyed on
      // brand+content equality (measured: brand alone can suppress
      // "same structure" even when content matches, e.g. Buffer vs
      // same-content Uint8Array). Every argument is evaluated EAGERLY
      // into a scratch local in IR order before any branch runs — Node
      // evaluates every call argument (msg included) before its own
      // logic, regardless of whether the assertion later throws; a
      // side-effecting message expression must still run exactly once,
      // unconditionally (this diverges from an earlier draft that
      // deferred msg's evaluation into the failure branch only — fixed
      // before this landed).
      case "assert.refEqBytes": {
        const bytesRefType = this.bytesB.bytesRef();
        const aLocal = this.acquireScratch(bytesRefType);
        const bLocal = this.acquireScratch(bytesRefType);
        const negatedLocal = this.acquireScratch(I32);
        const brandsEqLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(aLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(bLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(negatedLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(brandsEqLocal);
        this.walkExpr(e.args[4]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[5]!);
        code.localSet(hasMsgLocal);
        code.localGet(aLocal);
        code.localGet(bLocal);
        code.refEq(); // sameRef
        code.localGet(negatedLocal);
        code.i32Xor(); // holds = sameRef XOR negated
        code.i32Eqz(); // !holds
        // EVERY structural if/end below goes through openIf()/close(),
        // never raw code.ifVoid()/code.end() — those bypass fn.depth,
        // which brTo (inside emitUnwind, below) needs exact to compute
        // its relative br immediate. A raw ifVoid here silently produces
        // a WRONG branch target: the module still validates (any depth
        // is a legal target) but unwinds to the wrong block, so the
        // pending exception survives past the intended catch and
        // surfaces at the top-level uncaught handler instead — caught by
        // this pass's own pin suite (a direct top-level try/catch around
        // an assert call), not by typechecking or WebAssembly.validate.
        this.openIf();
        code.localGet(hasMsgLocal);
        this.openIf();
        this.emitSetCellError(this.fn.code, "%Error", "AssertionError", () => code.localGet(msgLocal), "ERR_ASSERTION");
        code.else_();
        code.localGet(negatedLocal);
        this.openIf();
        this.emitSetCellErrorLit("%Error", "AssertionError", NOT_REF_EQ_HEADER, "ERR_ASSERTION");
        code.else_();
        code.localGet(brandsEqLocal);
        this.openIf();
        code.localGet(aLocal);
        code.localGet(bLocal);
        code.call(this.bytesB.equalsHelper(bytesElemOf(e.args[0]!)));
        this.openIf();
        this.emitSetCellErrorLit("%Error", "AssertionError", SAME_STRUCTURE_HEADER, "ERR_ASSERTION");
        code.else_();
        this.emitSetCellErrorLit("%Error", "AssertionError", REF_EQ_HEADER, "ERR_ASSERTION");
        this.close();
        code.else_();
        this.emitSetCellErrorLit("%Error", "AssertionError", REF_EQ_HEADER, "ERR_ASSERTION");
        this.close();
        this.close();
        this.close();
        this.emitUnwind();
        this.close();
        this.releaseScratch(bytesRefType, aLocal);
        this.releaseScratch(bytesRefType, bLocal);
        this.releaseScratch(I32, negatedLocal);
        this.releaseScratch(I32, brandsEqLocal);
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      // (verdict, negated, msg, hasMsg) -> void. The generic pass/throw
      // wrapper: verdict is EITHER assert.bytesDeepEq's own call (the
      // bytes-deep path) or an ordinary `call` to a synthesized
      // `%assert.deq.N` helper (the composite path: arrays/records/
      // maps/sets/unions/unit types with byte-identical static types on
      // both sides) — `walkExpr` handles both uniformly, this case
      // never needs to know which. Same eager-evaluation discipline as
      // refEqBytes above.
      case "assert.deepResult": {
        const verdictLocal = this.acquireScratch(I32);
        const negatedLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(verdictLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(negatedLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(hasMsgLocal);
        code.localGet(verdictLocal);
        code.localGet(negatedLocal);
        code.i32Xor(); // holds
        code.i32Eqz(); // !holds
        // openIf()/close(), not raw ifVoid()/end() — see refEqBytes's own
        // comment above (fn.depth must stay exact for emitUnwind's brTo).
        this.openIf();
        code.localGet(hasMsgLocal);
        this.openIf();
        this.emitSetCellError(this.fn.code, "%Error", "AssertionError", () => code.localGet(msgLocal), "ERR_ASSERTION");
        code.else_();
        code.localGet(negatedLocal);
        this.openIf();
        this.emitSetCellErrorLit("%Error", "AssertionError", NOT_DEEP_EQUAL_HEADER, "ERR_ASSERTION");
        code.else_();
        this.emitSetCellErrorLit("%Error", "AssertionError", DEEP_EQUAL_HEADER, "ERR_ASSERTION");
        this.close();
        this.close();
        this.emitUnwind();
        this.close();
        this.releaseScratch(I32, verdictLocal);
        this.releaseScratch(I32, negatedLocal);
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      // (a, b, negated, msg, hasMsg) -> void. Bare-function strictEqual/
      // notStrictEqual (assert/equal.ts: `!deep && a.type.kind ===
      // "func" && b.type.kind === "func"` — array-of-function DEEP
      // comparisons route through the generic deepResult/deepEqHelper
      // path above instead, already built for board #75's own needs).
      // SIMPLER than refEqBytes: no "same structure" branch is possible
      // — deep-equality over functions IS reference identity
      // (deepEqHelper's own `case "func"`), so a strictEqual FAILURE
      // (meaning not-reference-equal) can never ALSO be deep-equal.
      // Measured directly (node v24.18.1, own probe, fresh — not
      // inherited from this pass's earlier design-note prediction):
      // strictEqual(f,g) failing -> 'Expected "actual" to be reference-
      // equal to "expected":' always; notStrictEqual(f,alias) failing ->
      // 'Expected "actual" not to be reference-equal to "expected":'
      // always; both custom-message forms pass the message through
      // verbatim, identical shape to refEqBytes. Unwraps BOTH operands
      // through the universal unwrap (board #75) before comparing — the
      // uniform-usage invariant applies here too, even though neither
      // 1681 nor any other claim reaches a listener-snapshot value
      // through this specific libCall today.
      case "assert.refEqFn": {
        if (this.mapType(e.args[0]!.type, e.loc) === null || this.mapType(e.args[1]!.type, e.loc) === null) {
          code.unreachable();
          return true;
        }
        const negatedLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(this.strRef);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.call(this.universalUnwrapFn());
        this.walkExpr(e.args[1]!);
        code.call(this.universalUnwrapFn());
        code.refEq(); // sameRef
        this.walkExpr(e.args[2]!);
        code.localTee(negatedLocal);
        code.i32Xor(); // holds = sameRef XOR negated
        this.walkExpr(e.args[3]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[4]!);
        code.localSet(hasMsgLocal);
        code.i32Eqz(); // !holds
        this.openIf();
        code.localGet(hasMsgLocal);
        this.openIf();
        this.emitSetCellError(this.fn.code, "%Error", "AssertionError", () => code.localGet(msgLocal), "ERR_ASSERTION");
        code.else_();
        code.localGet(negatedLocal);
        this.openIf();
        this.emitSetCellErrorLit("%Error", "AssertionError", NOT_REF_EQ_HEADER, "ERR_ASSERTION");
        code.else_();
        this.emitSetCellErrorLit("%Error", "AssertionError", REF_EQ_HEADER, "ERR_ASSERTION");
        this.close();
        this.close();
        this.emitUnwind();
        this.close();
        this.releaseScratch(I32, negatedLocal);
        this.releaseScratch(this.strRef, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      default:
        return false;
    }
  },

  /** node:assert's core, a segment of emitAssertLibCall: assert.ok,
   * Object.is (sameValue) and the deepStrictEqual cycle memo's enter and
   * leave. Returns false, emitting nothing, for any other libCall. */
  emitAssertCoreCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      // Increment 23 P1 (node:assert static core) begins here — the
      // Group A build (board #37's scoping package): ok/eqF64/eqStr/
      // eqBool/sameValue/deqEnter+Leave/throwsNone/throwsMismatch/
      // unwantedRejection/shapeBegin+Str+End/ifErrorErr+F64+Str+Bool+Dyn.
      // Every case below follows the SAME discipline as the four P3
      // cases above: eager argument evaluation into scratch locals in IR
      // order, openIf()/close() only for structural ifs (never raw
      // ifVoid()/end() — the fn.depth hazard documented on refEqBytes
      // above applies identically here), emitUnwind() called once inside
      // the failing branch. Shared message-assembly logic (eqFail/
      // neqFail/sameValueF64/the deq pair-memo/shapeEnd) lives in
      // standalone interned wasm helper functions below emitAssertLibCall
      // — those use BARE Code methods (c.ifVoid()/c.block()/c.loop()/
      // c.end()), never this.openIf()/this.close(), since they build a
      // DIFFERENT function's body with its own local numbering and depth
      // tracking, unrelated to `this.fn`.
      //
      // (pass, msg) -> void. assert(value)/assert.ok(value[, message])/
      // assert.fail([message]) — the frontend ALWAYS supplies the WHOLE
      // message (source-text form, user string, or "Failed"); nothing to
      // compute beyond the throw itself (scr_assert_ok ported verbatim —
      // no header, no hasMsg, unlike every other assert.* entry point).
      case "assert.ok": {
        const passLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(this.strRef);
        this.walkExpr(e.args[0]!);
        code.localSet(passLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(msgLocal);
        code.localGet(passLocal);
        code.i32Eqz();
        this.openIf();
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(msgLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.close();
        this.releaseScratch(I32, passLocal);
        this.releaseScratch(this.strRef, msgLocal);
        return true;
      }
      // (a, b) -> bool. Object.is over doubles — deepEqHelper's "f64"
      // leaf AND 1604's own direct array/record uses. NEVER throws (not
      // in the may-throw seed set). The shared %w.assert.sameValueF64
      // helper below also backs eqF64's own `same` computation.
      case "assert.sameValue": {
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(this.sameValueF64Helper());
        return true;
      }
      // (a, b) -> F64 (3-way verdict) / () -> void. deepStrictEqual's
      // cycle-safe memo (deepEqHelper's own wrapper, lower-assert-deep.ts) —
      // Neither throws itself (not in the may-throw seed set). A getter
      // read mid-compare can, past the open frames' deqLeave: such a
      // comparison owns its memo (compare-owner.ts), and its owner puts
      // the previous one back.
      // Modeled on inspb/circular.ts's circCheck/seenPush eqref-stack
      // machinery, doubled into a two-column stack (%w.assert.deqEnter/
      // deqLeave below): concrete record/array/map struct refs are
      // subtypes of `eq` in WasmGC by construction, so no cast is
      // needed at the call site (the SAME fact inspb/circular.ts's own
      // circular quartet already relies on). deqEnter's result is
      // Node's REAL set-of-values memo verdict, not a bool — see
      // ir/nodes.ts's own doc comment on "assert.deqEnter".
      case "assert.deqEnter": {
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(this.deqEnterHelper());
        return true;
      }
      case "assert.pathEnter": {
        this.walkExpr(e.args[0]!);
        code.call(this.pathEnterHelper());
        return true;
      }
      case "assert.pathLeave": {
        code.call(this.pathLeaveHelper());
        return true;
      }
      case "assert.pathOpen": {
        code.call(this.pathOpenHelper());
        return true;
      }
      case "assert.pathClose": {
        this.walkExpr(e.args[0]!);
        code.call(this.pathCloseHelper());
        return true;
      }
      case "assert.compareOpen": {
        this.walkExpr(e.args[0]!);
        code.call(this.compareOpenHelper());
        return true;
      }
      case "assert.compareOverflowed": {
        code.globalGet(this.compareI32Global("overflowed"));
        return true;
      }
      case "assert.compareRetry": {
        code.call(this.compareRetryHelper());
        return true;
      }
      case "assert.compareClose": {
        code.call(this.compareCloseHelper());
        return true;
      }
      case "assert.deqLeave": {
        code.call(this.deqLeaveHelper());
        return true;
      }
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitAssertLibCall: (typeof assertLibCallPart)["emitAssertLibCall"];
    emitAssertObjectEqCall: (typeof assertLibCallPart)["emitAssertObjectEqCall"];
    emitAssertCoreCall: (typeof assertLibCallPart)["emitAssertCoreCall"];
  }
}
