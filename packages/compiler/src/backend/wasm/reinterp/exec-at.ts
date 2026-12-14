/* RegexInterpreterBuilder part: the matcher itself (execAt, the lre_exec port proper).
 *
 * execAt holds the locals, the Code and the dispatch loop; its setup and its opcode handlers
 * live in exec-atb/ as ordered steps (setup: the setup reads; fail: the failure path; char,
 * captures, split, match, assertions, registers, lookahead, back-reference: the handler
 * closures by opcode family) that read the shared state from one ExecFrame
 * (exec-atb/frame.ts).
 *
 * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */
import { I32 } from "../module.js";
import { Code } from "../code.js";
import { REOP } from "../regex-opcodes.js";
import type { ExecFrame, ExecFailFrame, ExecSharedFrame } from "./exec-atb/frame.js";
import { emitSetup } from "./exec-atb/setup.js";
import { failForms } from "./exec-atb/fail.js";
import { charForms } from "./exec-atb/char.js";
import { captureForms } from "./exec-atb/captures.js";
import { splitForms } from "./exec-atb/split.js";
import { matchForms } from "./exec-atb/match.js";
import { assertionForms } from "./exec-atb/assertions.js";
import { registerForms } from "./exec-atb/registers.js";
import { lookaheadForms } from "./exec-atb/lookahead.js";
import { backReferenceForms } from "./exec-atb/back-reference.js";
import type { RegexInterpreterBuilder } from "../regex-interpreter.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reInterpExecAtPart = {
  /** The lre_exec port proper (see exec() in exec.ts for the entry point). */
  execAt(): number {
    return this.cached("execAt", () => {
      const BYTECODE = 0;
      const SUBJECT = 1;
      const START_INDEX = 2;
      const CAPTURE_OUT = 3;
      const PC = 4;
      const CPTR = 5;
      const SP = 6;
      const BP = 7;
      const STACK = 8;
      const IS_UNICODE = 9;
      const OPCODE = 10;
      const VAL = 11;
      const C_CHAR = 12;
      const NEW_CPTR = 13;
      const IDX = 14;
      const PC1 = 15;
      const SHOULD_RETURN0 = 16;
      const RESET_END = 17;
      const N = 18;
      const TABLE_POS = 19;
      const MATCHED = 20;
      const SPACE_TABLE = 21;
      const NOT_SPACE_TABLE = 22;
      const V1 = 23;
      const V2 = 24;
      const CAPTURE_COUNT = 25;
      const REG = 26;
      const LIMIT = 27;
      const NEW_COUNTER = 28;
      const I = 29;
      const CAP_START = 30;
      const CAP_END = 31;
      const S0 = 32;
      const S1 = 33;
      const PRELUDE_PC = 34;
      const SELF_REF = 35;

      const idx = this.mb.declareFunc(this.mb.funcType([this.bcRefType(), this.strRefType(), I32, this.capRefType()], [I32]), "%w.re.execAt");
      const c = new Code();
      // A windowed matcher reads the window once, into two locals.
      const WIN_BEGIN = 36;
      const WIN_END = 37;
      if (this.windowed) {
        c.globalGet(this.windowGlobal("begin"));
        c.localSet(WIN_BEGIN);
        c.globalGet(this.windowGlobal("end"));
        c.localSet(WIN_END);
        this.windowLocals = { code: c, begin: WIN_BEGIN, end: WIN_END };
      }

      const f: ExecFrame = {
        BYTECODE, SUBJECT, START_INDEX, CAPTURE_OUT, PC, CPTR, SP, BP, STACK, IS_UNICODE, OPCODE, VAL, C_CHAR,
        NEW_CPTR, IDX, PC1, SHOULD_RETURN0, RESET_END, N, TABLE_POS, MATCHED, SPACE_TABLE, NOT_SPACE_TABLE, V1, V2,
        CAPTURE_COUNT, REG, LIMIT, NEW_COUNTER, I, CAP_START, CAP_END, S0, S1, PRELUDE_PC, SELF_REF, c, WIN_BEGIN,
        WIN_END,
      };
      emitSetup.call(this, f);
      const g: ExecFailFrame = { ...f, ...failForms.call(this, f) };
      const { emitTestChar } = charForms.call(this, g);
      const { emitSaveCapture, emitSaveReset } = captureForms.call(this, g);
      const { pushSplitEntry, emitSplit, emitGoto } = splitForms.call(this, g);
      const { emitIsLineTerminator, emitDotOrAny, emitPrev, emitRangeTest, emitSpaceTest } = matchForms.call(this, g);
      const h: ExecSharedFrame = { ...g, pushSplitEntry, emitIsLineTerminator };
      const { emitLineStart, emitLineEnd, emitWordBoundary } = assertionForms.call(this, h);
      const { emitSetI32, emitLoop, emitSetCharPos, emitCheckAdvance, emitLoopSplit } = registerForms.call(this, h);
      const { emitLookaheadPush, emitLookaheadMatch, emitNegativeLookaheadMatch } = lookaheadForms.call(this, g);
      const { emitBackReference } = backReferenceForms.call(this, g);

      c.loop();
      c.localGet(BYTECODE);
      c.localGet(PC);
      c.call(this.readU8());
      c.localSet(OPCODE);
      c.localGet(PC);
      c.i32Const(1);
      c.i32Add();
      c.localSet(PC);
      this.emitSwitch(
        c,
        () => c.localGet(OPCODE),
        45,
        new Map([
          [REOP.char, emitTestChar(false, false)],
          [REOP.char32, emitTestChar(true, false)],
          [REOP.char_i, emitTestChar(false, true)],
          [REOP.char32_i, emitTestChar(true, true)],
          [REOP.dot, emitDotOrAny(false)],
          [REOP.any, emitDotOrAny(true)],
          [REOP.save_start, emitSaveCapture(0)],
          [REOP.save_end, emitSaveCapture(1)],
          [REOP.save_reset, emitSaveReset],
          [REOP.split_goto_first, emitSplit(false)],
          [REOP.split_next_first, emitSplit(true)],
          [REOP.goto, emitGoto],
          [REOP.prev, emitPrev],
          [REOP.range, emitRangeTest(false, false)],
          [REOP.range_i, emitRangeTest(false, true)],
          [REOP.range32, emitRangeTest(true, false)],
          [REOP.range32_i, emitRangeTest(true, true)],
          [REOP.space, emitSpaceTest(false)],
          [REOP.not_space, emitSpaceTest(true)],
          [REOP.line_start, emitLineStart(false)],
          [REOP.line_start_m, emitLineStart(true)],
          [REOP.line_end, emitLineEnd(false)],
          [REOP.line_end_m, emitLineEnd(true)],
          [REOP.word_boundary, emitWordBoundary(true, false)],
          [REOP.word_boundary_i, emitWordBoundary(true, true)],
          [REOP.not_word_boundary, emitWordBoundary(false, false)],
          [REOP.not_word_boundary_i, emitWordBoundary(false, true)],
          [REOP.set_i32, emitSetI32],
          [REOP.loop, emitLoop],
          [REOP.set_char_pos, emitSetCharPos],
          [REOP.check_advance, emitCheckAdvance],
          [REOP.loop_split_goto_first, emitLoopSplit(false, false)],
          [REOP.loop_split_next_first, emitLoopSplit(true, false)],
          [REOP.loop_check_adv_split_goto_first, emitLoopSplit(false, true)],
          [REOP.loop_check_adv_split_next_first, emitLoopSplit(true, true)],
          [REOP.lookahead, emitLookaheadPush(false)],
          [REOP.negative_lookahead, emitLookaheadPush(true)],
          [REOP.lookahead_match, emitLookaheadMatch],
          [REOP.negative_lookahead_match, emitNegativeLookaheadMatch],
          [REOP.back_reference, emitBackReference(false, false)],
          [REOP.back_reference_i, emitBackReference(false, true)],
          [REOP.backward_back_reference, emitBackReference(true, false)],
          [REOP.backward_back_reference_i, emitBackReference(true, true)],
          [
            REOP.match,
            () => {
              c.i32Const(1);
              c.return_();
            },
          ],
        ]),
        () => c.unreachable(), // opcode this slice doesn't implement yet — never guess
      );
      c.end(); // loop
      c.unreachable(); // every case either returns or continues the loop; falling off is a bug

      this.mb.setBody(
        idx,
        [
          I32,
          I32,
          I32,
          I32,
          this.capRefType(),
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          this.bcRefType(),
          this.bcRefType(),
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32, // PRELUDE_PC
          I32, // SELF_REF
          ...(this.windowed ? [I32, I32] : []), // WIN_BEGIN, WIN_END
        ],
        c.bytes(),
      );
      this.windowLocals = null;
      return idx;
    });
  },
} satisfies ThisType<RegexInterpreterBuilder> & PartMethods;

declare module "../regex-interpreter.js" {
  interface RegexInterpreterBuilder {
    execAt: (typeof reInterpExecAtPart)["execAt"];
  }
}
