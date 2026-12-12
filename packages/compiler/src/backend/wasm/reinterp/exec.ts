/* RegexInterpreterBuilder part: the matcher's entry points (exec, execW,
 * emitExecBody), its scratch globals and the subject window
 * (scratchGlobal, windowGlobal, emitBegin, emitIsBegin, emitEnd).
 *
 * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */
import { I32 } from "../module.js";
import { Code } from "../code.js";
import {
  RE_HEADER_FLAGS,
  LRE_FLAG_GLOBAL,
  LRE_FLAG_STICKY,
  LRE_FLAG_UNICODE,
  LRE_FLAG_UNICODE_SETS,
} from "../regex-opcodes.js";
import type { RegexInterpreterBuilder } from "../regex-interpreter.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reInterpExecPart = {
  /** A module-level nullable ref global (null-initialized), one per name —
   * execAt's lazily-allocated shared arrays (board #291). */
  scratchGlobal(name: string, typeIndex: number): number {
    const hit = this.scratchGlobals.get(name);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex }, true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(typeIndex);
    });
    this.scratchGlobals.set(name, g);
    return g;
  },

  /* ── the subject WINDOW (strings unit S3) ──────────────────────────
   * A windowed matcher (built for a module that holds slice views,
   * slices.ts) matches the code units subject[begin, end) of its subject
   * array: the start of the subject (^, \b, lookbehind, a backward
   * step) is `begin`, its end `end`, and every position — the start
   * index, the captures — is an ABSOLUTE index into the array. exec sets
   * the window to the whole array; execW (regex-stateb/views.ts's view
   * entry points) to a view's span, so a view is matched in place and never
   * copied. The window lives in two module globals (the matcher never
   * re-enters: nothing it calls runs user code or another match — the
   * shared backtrack stack's own invariant). An unwindowed matcher (the
   * native engine module, a module without views) reads 0 and
   * subject.length exactly as before: byte-identical. */
  windowGlobal(name: "begin" | "end"): number {
    const hit = this.scratchGlobals.get(name);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    this.scratchGlobals.set(name, g);
    return g;
  },

  /** The subject's first index onto the stack. */
  emitBegin(c: Code): void {
    if (!this.windowed) c.i32Const(0);
    else if (this.windowLocals?.code === c) c.localGet(this.windowLocals.begin);
    else c.globalGet(this.windowGlobal("begin"));
  },

  /** `x == begin` for the i32 on the stack. */
  emitIsBegin(c: Code): void {
    if (!this.windowed) {
      c.i32Eqz();
      return;
    }
    this.emitBegin(c);
    c.i32Eq();
  },

  /** The subject's end index (one past its last unit) onto the stack. */
  emitEnd(c: Code, subject: number): void {
    if (!this.windowed) {
      c.localGet(subject);
      c.arrayLen();
    } else if (this.windowLocals?.code === c) {
      c.localGet(this.windowLocals.end);
    } else {
      c.globalGet(this.windowGlobal("end"));
    }
  },

  /** exec(bytecode, subject, startIndex, captureOut) -> i32 — design
   * §2.1's own signature, this file's central deliverable. THIS SLICE
   * covers REOP_char, REOP_char32, REOP_char_i, REOP_char32_i (the
   * ignore-case pair reuses regexCanonicalize() — see its own doc
   * comment for why only the subject-read character, never the
   * bytecode operand, needs a RUNTIME canonicalize call), REOP_dot, REOP_any,
   * REOP_save_start, REOP_save_end, REOP_save_reset (needed for
   * QUANTIFIED capturing groups like `(a)*` — the assembler already
   * emits it, this slice just interprets it; see emitSaveReset's own
   * doc comment), REOP_split_goto_first, REOP_split_
   * next_first, REOP_goto, REOP_prev, REOP_range/range32/range_i/
   * range32_i (rangeSearch()'s own doc comment), REOP_space/not_space
   * (the SAME rangeSearch() against a FIXED, embedded \s/\S table —
   * buildFixedRangeTable's own doc comment), REOP_line_start(_m)/
   * line_end(_m) and REOP_word_boundary(_i)/not_word_boundary(_i)
   * (emitLineStart/emitLineEnd/emitWordBoundary's own doc comments —
   * a fail flag is computed into a flat scratch local FIRST, safely,
   * THEN one failIf consumes it at the outer level, so the short-
   * circuit those opcodes need never requires gotoNoMatch itself to
   * sit any deeper than failIf's own proven "+1"), REOP_set_i32/loop/
   * loop_split_{goto,next}_first/loop_check_adv_split_{goto,next}_
   * first/set_char_pos/check_advance (the REGISTER family — bounded-
   * count quantifiers like `a{3}`; saveCaptureCheck()/computeRegIdx/
   * saveRegister's own doc comments — registers live PAST the real
   * capture slots in the SAME captureOut array, captureOut's own
   * sizing to fit them is the CALLER's responsibility), REOP_lookahead/
   * negative_lookahead (emitLookaheadPush's own doc comment — pushes a
   * marker, never redirects pc), REOP_lookahead_match (lookaheadMatch()
   * — a DELIBERATE re-derivation of the reference's own packed-pointer
   * compaction trick, not a transcription of it; see that function's
   * own doc comment and findings-p1-v1.txt's own design-trace entry for
   * the hand-traced equivalence proof and the CONTRACT it preserves),
   * REOP_negative_lookahead_match (unwindToType(NEGATIVE_LOOKAHEAD) +
   * the STANDARD gotoNoMatch — TWO calls to the SAME parameterized
   * noMatch, mirroring the reference's own "separate loop, then goto
   * no_match" structure; see noMatch's own doc comment for the full
   * history of this decision), REOP_back_reference/back_reference_i/
   * backward_back_reference/backward_back_reference_i (backRefCompare()
   * — its own standalone character-comparison walk, plus a structural
   * search loop finding the first SET candidate among n possible
   * capture-group indices, needed for ES2025's duplicate named capture
   * groups; see backRefCompare's own doc comment and findings-p1-
   * v1.txt's own design-trace entry), and REOP_match. `no_match`
   * (libregexp.c:2862-2883) is the FULL general form (this.noMatch(),
   * oracle-proven against synthetic stacks BEFORE being wired in here —
   * see its own doc comment) — real backtracking works. Every other
   * opcode TRAPS (emitSwitch's own default-to-unreachable for a case
   * absent from the map) rather than silently doing nothing. This is
   * the FULL opcode set this port's own interpreter implements — the
   * last opcode family (back_reference) closed with this pass.
   *
   * The entry point wraps execAt (the lre_exec port, below) with V8's
   * OptionallyStepBackToLeadSurrogate (regexp-compiler.cc, applied to a
   * /u regex that is global or sticky): when the start index falls
   * between the halves of a surrogate pair, the match is first tried
   * from the lead (index - 1) and, only if that fails, from the start
   * index itself. `/./uy` from lastIndex 2 of "a😀b" matches the pair at
   * 1; `/\B/uy` from 2 matches at 2 (#269). The capture slots are reset
   * between the two attempts. */
  exec(): number {
    return this.cached("exec", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bcRefType(), this.strRefType(), I32, this.capRefType()], [I32]), "%w.re.exec");
      const c = new Code();
      if (this.windowed) {
        // The whole subject is the window.
        c.i32Const(0);
        c.globalSet(this.windowGlobal("begin"));
        c.localGet(1);
        c.arrayLen();
        c.globalSet(this.windowGlobal("end"));
      }
      this.emitExecBody(c, 0, 1, 2, 3, 4);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** execW(bytecode, subject, begin, end, startIndex, captureOut) -> i32
   * — exec over the WINDOW subject[begin, end) of a windowed matcher
   * (windowGlobal): startIndex and the captures are absolute indices
   * into the subject array, begin <= startIndex <= end. */
  execW(): number {
    return this.cached("execW", () => {
      if (!this.windowed) throw new Error("wasm emitter bug: execW on an unwindowed regex matcher");
      const idx = this.mb.declareFunc(this.mb.funcType([this.bcRefType(), this.strRefType(), I32, I32, I32, this.capRefType()], [I32]), "%w.re.execW");
      const c = new Code();
      c.localGet(2);
      c.globalSet(this.windowGlobal("begin"));
      c.localGet(3);
      c.globalSet(this.windowGlobal("end"));
      this.emitExecBody(c, 0, 1, 4, 5, 6);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** exec's body over its parameter/local indices (one scratch i32, I). */
  emitExecBody(c: Code, BYTECODE: number, SUBJECT: number, START_INDEX: number, CAPTURE_OUT: number, I: number): void {
    {
      const tryAt = (start: () => void): void => {
        c.localGet(BYTECODE);
        c.localGet(SUBJECT);
        start();
        c.localGet(CAPTURE_OUT);
        c.call(this.execAt());
      };
      // global or sticky ...
      c.localGet(BYTECODE);
      c.i32Const(RE_HEADER_FLAGS);
      c.call(this.readU16());
      c.i32Const(LRE_FLAG_GLOBAL | LRE_FLAG_STICKY);
      c.i32And();
      c.ifVoid();
      // ... and the start index between the halves of a pair under /u
      c.localGet(SUBJECT);
      c.localGet(START_INDEX);
      c.localGet(BYTECODE);
      c.i32Const(RE_HEADER_FLAGS);
      c.call(this.readU16());
      c.i32Const(LRE_FLAG_UNICODE | LRE_FLAG_UNICODE_SETS);
      c.i32And();
      c.i32Const(0);
      c.i32Ne();
      c.call(this.isMidPair());
      c.ifVoid();
      tryAt(() => {
        c.localGet(START_INDEX);
        c.i32Const(1);
        c.i32Sub();
      });
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      // reset every slot to -1 (newCaptureArray's own initial state)
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(CAPTURE_OUT);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(CAPTURE_OUT);
      c.localGet(I);
      c.i32Const(-1);
      c.arraySet(this.capType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      c.end();
      tryAt(() => c.localGet(START_INDEX));
    }
  },
} satisfies ThisType<RegexInterpreterBuilder> & PartMethods;

declare module "../regex-interpreter.js" {
  interface RegexInterpreterBuilder {
    scratchGlobal: (typeof reInterpExecPart)["scratchGlobal"];
    windowGlobal: (typeof reInterpExecPart)["windowGlobal"];
    emitBegin: (typeof reInterpExecPart)["emitBegin"];
    emitIsBegin: (typeof reInterpExecPart)["emitIsBegin"];
    emitEnd: (typeof reInterpExecPart)["emitEnd"];
    exec: (typeof reInterpExecPart)["exec"];
    execW: (typeof reInterpExecPart)["execW"];
    emitExecBody: (typeof reInterpExecPart)["emitExecBody"];
  }
}
