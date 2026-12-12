/* RegexInterpreterBuilder part: the br_table opcode dispatch (emitSwitch)
 * and its test harness (testDispatchLoop).
 *
 * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */
import { I32 } from "../module.js";
import { Code } from "../code.js";
import type { RegexInterpreterBuilder } from "../regex-interpreter.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reInterpDispatchPart = {
  /** The br_table dispatch shape, hand-traced to this exact formula in
   * this file's own header comment BEFORE writing this function (the
   * F2-p3 lesson: never trust a `br` depth from memory). Emits, into
   * an ALREADY-OPEN `c` (this does NOT open its own function or its own
   * enclosing loop — the caller is expected to be inside a `loop` at
   * the point this is called, with nothing else open at that point):
   *   - opcodeCount+1 nested `block`s: default outermost, case[N-1]
   *     next, ..., case[0] innermost.
   *   - `selectorPush()` then a `brTable` with labels [0, 1, ..., N-1]
   *     and default label N (case[i]'s depth IS i by construction).
   *   - for k = 0..N-1, in order: `end()` (closes case[k]'s block,
   *     landing exactly where its body starts), the case's own body
   *     (from `cases.get(k)`, or `unreachableBody` if absent — an
   *     opcode this slice doesn't implement yet TRAPS rather than
   *     silently falling through to the default), then `br(N - k)` —
   *     the loop's own relative depth AT THAT POINT, per the header's
   *     hand-traced formula.
   *   - a final `end()` (closes the default block) then `defaultBody()`.
   * `opcodeCount` is the TOTAL number of dispatchable cases (0..
   * opcodeCount-1). Each case body receives its OWN continueLoopDepth
   * (= opcodeCount - k) as a PARAMETER — not just relied on implicitly
   * via the trailing `br` this function itself emits — so a case body
   * that wants to jump to "continue the dispatch loop" from a NESTED
   * position (e.g. a failure branch calling noMatch partway through its
   * own logic, not just at the very end) can reuse the SAME depth,
   * rather than every call site needing to re-derive or hand-count it.
   * testDispatchLoop's own case closures ignore this parameter (a
   * `() => void` closure is still assignable where `(d: number) =>
   * void` is expected — TS/JS both permit calling with an unused extra
   * argument) since that test predates split/no_match and never needs
   * an early "continue" from mid-body. */
  emitSwitch(c: Code, selectorPush: () => void, opcodeCount: number, cases: Map<number, (continueLoopDepth: number) => void>, defaultBody: () => void): void {
    for (let i = 0; i <= opcodeCount; i++) c.block(); // opens: default(outermost,written first)...case[N-1]...case[0](innermost,written last)
    // Wait: blocks must be opened OUTERMOST FIRST in TEXT order, i.e.
    // the FIRST c.block() call becomes the OUTERMOST block. To get
    // default outermost and case[0] innermost, the FIRST call here
    // must correspond to default, and the LAST call to case[0] — which
    // is exactly the loop above (i=0 first -> default's block; i=
    // opcodeCount last -> case[0]'s block), so no further reordering is
    // needed; the loop already opens them in the right order.
    selectorPush();
    const labels: number[] = [];
    for (let i = 0; i < opcodeCount; i++) labels.push(i); // case[i]'s depth is i, by the trace above
    c.brTable(labels, opcodeCount);
    for (let k = 0; k < opcodeCount; k++) {
      c.end(); // closes case[k]'s block
      const body = cases.get(k);
      const continueLoopDepth = opcodeCount - k; // hand-traced in the header
      if (body) body(continueLoopDepth);
      else c.unreachable(); // this slice doesn't implement opcode k yet — trap, never guess
      // A case body that itself already exited (return_/br to somewhere
      // else) makes this br UNREACHABLE code, which is fine — wasm
      // permits unreachable code after an unconditional exit within a
      // block (the validator type-checks it in "polymorphic" mode).
      c.br(continueLoopDepth);
    }
    c.end(); // closes the default block
    defaultBody();
  },

  /** TEST-ONLY, exported so a pin can verify emitSwitch's mechanics in
   * isolation before exec() is built on top of it: reads a sequence of
   * "opcodes" from a tiny (array (mut i8)) — 0/1/2 mean "add 10/20/30
   * to an accumulator and continue"; anything else means "stop, return
   * the accumulator". Exercises exactly what exec()'s real dispatch
   * loop will need: multiple cases in one switch, each falling through
   * to a genuine loop CONTINUE (not a return) without leaking into a
   * neighboring case's body, plus a default/terminal case that exits
   * the loop by RETURNING instead of continuing. */
  testDispatchLoop(): number {
    return this.cached("testDispatchLoop", () => {
      const BC = 0;
      const POS = 1;
      const SUM = 2;
      const OP = 3;
      const idx = this.mb.declareFunc(this.mb.funcType([this.bcRefType()], [I32]), "%w.re.testDispatchLoop");
      const c = new Code();
      c.i32Const(0);
      c.localSet(POS);
      c.i32Const(0);
      c.localSet(SUM);
      c.loop();
      c.localGet(BC);
      c.localGet(POS);
      c.arrayGetU(this.bcType);
      c.localSet(OP);
      c.localGet(POS);
      c.i32Const(1);
      c.i32Add();
      c.localSet(POS);
      this.emitSwitch(
        c,
        () => c.localGet(OP),
        3,
        new Map([
          [
            0,
            () => {
              c.localGet(SUM);
              c.i32Const(10);
              c.i32Add();
              c.localSet(SUM);
            },
          ],
          [
            1,
            () => {
              c.localGet(SUM);
              c.i32Const(20);
              c.i32Add();
              c.localSet(SUM);
            },
          ],
          [
            2,
            () => {
              c.localGet(SUM);
              c.i32Const(30);
              c.i32Add();
              c.localSet(SUM);
            },
          ],
        ]),
        () => {
          c.localGet(SUM);
          c.return_();
        },
      );
      c.end(); // loop
      c.localGet(SUM);
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<RegexInterpreterBuilder> & PartMethods;

declare module "../regex-interpreter.js" {
  interface RegexInterpreterBuilder {
    emitSwitch: (typeof reInterpDispatchPart)["emitSwitch"];
    testDispatchLoop: (typeof reInterpDispatchPart)["testDispatchLoop"];
  }
}
