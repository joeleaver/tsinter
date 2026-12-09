/* RegexInterpreterBuilder part: the matcher itself (execAt, the lre_exec port proper).
 *
 * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */
import { I32 } from "../module.js";
import { Code } from "../code.js";
import {
  REOP,
  RE_HEADER_FLAGS,
  RE_HEADER_CAPTURE_COUNT,
  RE_HEADER_LEN,
  LRE_FLAG_STICKY,
  LRE_FLAG_UNICODE,
  LRE_FLAG_UNICODE_SETS,
} from "../regex-opcodes.js";
import { RE_EXEC_STATE_SPLIT, RE_EXEC_STATE_LOOKAHEAD, RE_EXEC_STATE_NEGATIVE_LOOKAHEAD } from "./exec-state.js";
import type { RegexInterpreterBuilder } from "../regex-interpreter.js";
import type { PartMethods } from "../assembler/install-part.js";

export const reInterpExecAtPart = {
  /** The lre_exec port proper (see exec() above for the entry point). */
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

      // Setup (lre_exec, libregexp.c:3346-3363, minus the capture[]=NULL
      // loop — that's the CALLER's job now: newCaptureArray() already
      // fills with -1, and captureOut is caller-owned).
      c.localGet(BYTECODE);
      c.i32Const(RE_HEADER_FLAGS);
      c.call(this.readU16());
      c.i32Const(LRE_FLAG_UNICODE | LRE_FLAG_UNICODE_SETS);
      c.i32And();
      c.i32Const(0);
      c.i32Ne();
      c.localSet(IS_UNICODE);

      // PRELUDE_PC: pc just past the non-sticky search prelude's `any`
      // (lre_compile emits split_goto_first(5 bytes) / any / goto at the
      // head of a non-sticky body), or -1 for a sticky body, which has no
      // prelude (its body may hold an ordinary `any` at that offset).
      c.localGet(BYTECODE);
      c.i32Const(RE_HEADER_FLAGS);
      c.call(this.readU16());
      c.i32Const(LRE_FLAG_STICKY);
      c.i32And();
      c.ifResult(I32);
      c.i32Const(-1);
      c.else_();
      c.i32Const(RE_HEADER_LEN + 6);
      c.end();
      c.localSet(PRELUDE_PC);

      // s->capture_count (libregexp.c:3348) — a NEW setup read this
      // slice needed: every earlier capture-touching opcode (save_
      // start/end/reset) takes the capture INDEX directly as its own
      // operand, never needing capture_count itself. The register
      // family below does: register N lives at captureOut[2*capture_
      // count + N] (past the real capture slots) — captureOut's own
      // SIZING to fit that is the CALLER's responsibility, same as
      // ever; exec() only reads capture_count to compute the offset.
      c.localGet(BYTECODE);
      c.i32Const(RE_HEADER_CAPTURE_COUNT);
      c.call(this.readU8());
      c.localSet(CAPTURE_COUNT);

      c.i32Const(RE_HEADER_LEN);
      c.localSet(PC);
      c.localGet(START_INDEX);
      c.localSet(CPTR);
      c.i32Const(0);
      c.localSet(SP);
      c.i32Const(0);
      c.localSet(BP);
      // Board #291: the initial backtrack stack (C's static_stack_buf[32])
      // and the fixed \s/\S tables (buildFixedRangeTable's own doc
      // comment) are allocated ONCE per module, lazily, into globals —
      // they used to be allocated fresh on every call, and a global
      // replace/split/matchAll calls this once per match, so those three
      // arrays were most of the per-match garbage. Sharing is sound:
      // execAt never re-enters itself (nothing it calls runs user code or
      // another match), every stack slot is written before it is read
      // (push before pop — sp starts at 0), the tables are never written,
      // and a stack that outgrows 32 is a NEW array (ensureStackSpace's
      // copy), so the shared one is never resized or retained beyond 32.
      const lazyGlobal = (g: number, make: () => void, local: number): void => {
        c.globalGet(g);
        c.refIsNull();
        c.ifVoid();
        make();
        c.globalSet(g);
        c.end();
        c.globalGet(g);
        c.localSet(local);
      };
      lazyGlobal(this.scratchGlobal("stack", this.capType), () => {
        c.i32Const(32);
        c.arrayNewDefault(this.capType);
      }, STACK);
      lazyGlobal(this.scratchGlobal("space", this.bcType), () => {
        c.i32Const(this.spaceTable.offset);
        c.i32Const(this.spaceTable.length);
        c.arrayNewData(this.bcType, 0);
      }, SPACE_TABLE);
      lazyGlobal(this.scratchGlobal("notSpace", this.bcType), () => {
        c.i32Const(this.notSpaceTable.offset);
        c.i32Const(this.notSpaceTable.length);
        c.arrayNewData(this.bcType, 0);
      }, NOT_SPACE_TABLE);

      // unwindToType(stopType): calls this.noMatch() with the given
      // compareType/continueOnEqual, unpacks its results into PC/CPTR/
      // BP/SP, and returns 0 immediately if shouldReturn0 fired —
      // WITHOUT branching anywhere afterward. The shared piece BOTH
      // gotoNoMatch (compareType=LOOKAHEAD, continueOnEqual=true: skip
      // past LOOKAHEAD markers, stop on everything else — then branches
      // to continue dispatch) and emitNegativeLookaheadMatch
      // (compareType=NEGATIVE_LOOKAHEAD, continueOnEqual=FALSE: skip
      // past EVERYTHING except its own marker, stop there specifically
      // — the OPPOSITE polarity, see noMatch's own doc comment for why
      // — then falls through into a SECOND call, this time via
      // gotoNoMatch itself, exactly mirroring the reference's own
      // "separate loop, then goto no_match" structure, libregexp.c:
      // 2917-2935) need.
      const unwindToType = (compareType: number, continueOnEqual: boolean): void => {
        c.localGet(STACK);
        c.localGet(SP);
        c.localGet(BP);
        c.localGet(CAPTURE_OUT);
        c.i32Const(compareType);
        c.i32Const(continueOnEqual ? 1 : 0);
        c.call(this.noMatch());
        // Results declared [shouldReturn0, newPc, newCptr, newBp, newSp]
        // — popped in REVERSE declaration order (this file's own
        // established convention, e.g. getChar's doc comment).
        c.localSet(SP);
        c.localSet(BP);
        c.localSet(CPTR);
        c.localSet(PC);
        c.localSet(SHOULD_RETURN0);
        c.localGet(SHOULD_RETURN0);
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
      };

      // gotoNoMatch: libregexp.c:2862-2883's generic backtrack-pop loop,
      // via unwindToType(LOOKAHEAD) — independently oracle-proven, see
      // noMatch's own doc comment. `continueLoopDepth` is the SAME depth
      // emitSwitch computes for THIS case's own trailing "continue the
      // dispatch loop" br — passed through from the case body's own
      // parameter so a failure branch reachable from mid-case (not just
      // its very end) can jump to the identical target. NOT called
      // directly by opcode handlers — see failIf below, which is: this
      // bug's own origin was calling gotoNoMatch's `br` from ONE level
      // DEEPER than continueLoopDepth accounts for (nested inside the
      // handler's OWN `ifVoid` condition check), a real off-by-one that
      // validated cleanly and only surfaced as a runtime "unreachable"
      // trap — exactly the F2-p3 risk class (a wrong depth is not a
      // validator error). failIf owns the +1 internally so no future
      // opcode handler has to re-derive it by hand.
      const gotoNoMatch = (continueLoopDepth: number): void => {
        unwindToType(RE_EXEC_STATE_LOOKAHEAD, true);
        c.br(continueLoopDepth); // pc/cptr/bp/sp already point at the restored retry target
      };

      // failIf(pushCondition, continueLoopDepth): pushCondition() must
      // leave an i32 boolean on the stack; if true, goes to no_match.
      // Wraps pushCondition+ifVoid+gotoNoMatch+end as ONE unit so the
      // "+1 nesting level" gotoNoMatch's own `br` needs (it executes
      // INSIDE the ifVoid THIS function opens) is computed HERE, once,
      // rather than left for every call site to get right by hand.
      const failIf = (pushCondition: () => void, continueLoopDepth: number): void => {
        pushCondition();
        c.ifVoid();
        gotoNoMatch(continueLoopDepth + 1);
        c.end();
      };

      // V8's /u character matchers never consume half of a surrogate
      // pair (isMidPair's own doc, #269): a read or a backward step
      // starting between the halves fails.
      // (Only a /u body pays the call.)
      const failIfMidPair = (continueLoopDepth: number): void => {
        c.localGet(IS_UNICODE);
        c.ifVoid();
        failIf(() => {
          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(IS_UNICODE);
          c.call(this.isMidPair());
        }, continueLoopDepth + 1);
        c.end();
      };

      // ignoreCase (REOP_char_i/char32_i, libregexp.c:2949-2951):
      // canonicalizes the character READ FROM THE SUBJECT before the
      // comparison — `val` (the bytecode operand) is ALREADY
      // canonicalized, at PARSE time, by the compiler — the retired regex-parser.ts's own
      // `st.ignoreCase ? canonicalize(c) : c` (see regexCanonicalize's
      // own doc comment). No isUnicode branch here: §6.3(a)'s fenced
      // scope guard means an ignoreCase char node is never produced
      // under /iu, so this port's assembler never emits char_i/
      // char32_i for a unicode-mode pattern in the first place.
      const emitTestChar = (is32: boolean, ignoreCase: boolean): ((continueLoopDepth: number) => void) => {
        return (continueLoopDepth: number) => {
          if (is32) {
            c.localGet(BYTECODE);
            c.localGet(PC);
            c.call(this.readU32());
            c.localSet(VAL);
            c.localGet(PC);
            c.i32Const(4);
            c.i32Add();
            c.localSet(PC);
          } else {
            c.localGet(BYTECODE);
            c.localGet(PC);
            c.call(this.readU16());
            c.localSet(VAL);
            c.localGet(PC);
            c.i32Const(2);
            c.i32Add();
            c.localSet(PC);
          }
          // if (cptr >= subject.length) goto no_match;
          failIf(() => {
            c.localGet(CPTR);
            this.emitEnd(c, SUBJECT);
            c.i32GeS();
          }, continueLoopDepth);
          failIfMidPair(continueLoopDepth);
          // GET_CHAR(c, cptr, ...): advances cptr, combines a surrogate
          // pair under isUnicode (getChar's own doc/tests).
          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(IS_UNICODE);
          c.call(this.getChar());
          c.localSet(NEW_CPTR);
          c.localSet(C_CHAR);
          c.localGet(NEW_CPTR);
          c.localSet(CPTR);
          if (ignoreCase) {
            c.localGet(C_CHAR);
            c.call(this.regexCanonicalize());
            c.localSet(C_CHAR);
          }
          // if (val != c) goto no_match;
          failIf(() => {
            c.localGet(VAL);
            c.localGet(C_CHAR);
            c.i32Ne();
          }, continueLoopDepth);
        };
      };

      const emitSaveCapture = (offsetBit: 0 | 1): (() => void) => {
        return () => {
          // val = *pc++ (the capture-slot NUMBER, not yet the array idx)
          c.localGet(BYTECODE);
          c.localGet(PC);
          c.call(this.readU8());
          c.localSet(VAL);
          c.localGet(PC);
          c.i32Const(1);
          c.i32Add();
          c.localSet(PC);
          // idx = 2*val + offsetBit (libregexp.c:3046's own formula;
          // the bytecode-error bounds check on `val` is skipped — this
          // port's OWN assembler is the only bytecode source and is
          // already byte-identical-verified, so a malformed index here
          // would be an assembler bug, not a reachable runtime input;
          // an out-of-range idx traps naturally via array OOB instead
          // of this port replicating C's numeric LRE_RET_BYTECODE_ERROR
          // convention).
          c.localGet(VAL);
          c.i32Const(2);
          c.i32Mul();
          if (offsetBit) {
            c.i32Const(1);
            c.i32Add();
          }
          c.localSet(IDX);
          // SAVE_CAPTURE(idx, cptr): ensure room, push (idx, OLD value),
          // then write the new value.
          c.localGet(STACK);
          c.localGet(SP);
          c.i32Const(2);
          c.call(this.ensureStackSpace());
          c.localSet(STACK);
          c.localGet(STACK);
          c.localGet(SP);
          c.localGet(IDX);
          c.arraySet(this.capType);
          c.localGet(STACK);
          c.localGet(SP);
          c.i32Const(1);
          c.i32Add();
          c.localGet(CAPTURE_OUT);
          c.localGet(IDX);
          c.arrayGet(this.capType);
          c.arraySet(this.capType);
          c.localGet(SP);
          c.i32Const(2);
          c.i32Add();
          c.localSet(SP);
          c.localGet(CAPTURE_OUT);
          c.localGet(IDX);
          c.localGet(CPTR);
          c.arraySet(this.capType);
        };
      };

      // REOP_save_reset (libregexp.c:3049-3066): resets BOTH capture
      // slots (start and end) of EVERY capture index in [val, val2]
      // (inclusive, TWO SEPARATE u8 bytecode operands — not one count)
      // back to "unset" (this port's -1 sentinel for C's NULL, see
      // this file's own header, translation 2). Each slot write goes
      // through the SAME undo-stack push emitSaveCapture uses (its OWN
      // (idx, oldValue) 2-slot SAVE_CAPTURE pattern, called separately
      // per slot — matching libregexp.c's own two distinct SAVE_CAPTURE
      // calls per loop iteration, not merged into one bigger push),
      // which is why noMatch's existing generic 2-slot-pop undo loop
      // restores a reset exactly like any other capture write with no
      // special-casing needed there. Only reachable once QUANTIFIED
      // capturing groups compile (`(a)*`, where a later loop iteration
      // must not see a STALE capture from an earlier iteration that
      // didn't run this time) — the assembler already emits it
      // (last_capture_count bookkeeping, the compiler); exec()
      // just has to interpret it. `val`/`val2`'s own bytecode-error
      // bounds check (libregexp.c:3055-3056) is skipped for the same
      // reason emitSaveCapture skips its own: this port's assembler is
      // the ONLY bytecode source and is already byte-verified, so an
      // out-of-range idx here would be an assembler bug, not a
      // reachable runtime input — it traps naturally via array OOB.
      const emitSaveReset = (): void => {
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.call(this.readU8());
        c.localSet(VAL);
        c.localGet(PC);
        c.i32Const(1);
        c.i32Add();
        c.localSet(PC);
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.call(this.readU8());
        c.localSet(RESET_END);
        c.localGet(PC);
        c.i32Const(1);
        c.i32Add();
        c.localSet(PC);
        const pushReset = (): void => {
          c.localGet(STACK);
          c.localGet(SP);
          c.i32Const(2);
          c.call(this.ensureStackSpace());
          c.localSet(STACK);
          c.localGet(STACK);
          c.localGet(SP);
          c.localGet(IDX);
          c.arraySet(this.capType);
          c.localGet(STACK);
          c.localGet(SP);
          c.i32Const(1);
          c.i32Add();
          c.localGet(CAPTURE_OUT);
          c.localGet(IDX);
          c.arrayGet(this.capType);
          c.arraySet(this.capType);
          c.localGet(SP);
          c.i32Const(2);
          c.i32Add();
          c.localSet(SP);
          c.localGet(CAPTURE_OUT);
          c.localGet(IDX);
          c.i32Const(-1);
          c.arraySet(this.capType);
        };
        // while (val <= val2) { pushReset(2*val); pushReset(2*val+1); val++; }
        // — same "continue while true, fall through to exit" idiom as
        // noMatch's own undo loop (this file's established style, not
        // a fresh invention here).
        c.loop();
        c.localGet(VAL);
        c.localGet(RESET_END);
        c.i32LeS();
        c.ifVoid();
        c.localGet(VAL);
        c.i32Const(2);
        c.i32Mul();
        c.localSet(IDX);
        pushReset();
        c.localGet(IDX);
        c.i32Const(1);
        c.i32Add();
        c.localSet(IDX);
        pushReset();
        c.localGet(VAL);
        c.i32Const(1);
        c.i32Add();
        c.localSet(VAL);
        c.br(1); // continue the reset loop
        c.end();
        c.end(); // reset loop closes, exiting when val > val2
      };

      // REOP_split_goto_first / REOP_split_next_first (libregexp.c:
      // 2955-2976): read a relative offset, choose which branch runs
      // immediately (pc) vs which becomes the backtrack target (pc1)
      // per isNextFirst, push a 4-slot backtrack-point entry (pc1,
      // cptr, bp, SPLIT — this port's unpacked equivalent of C's 3-slot
      // {ptr,ptr,bp-bitfield}, see this file's own header), then
      // bp = sp (the new backtrack base).
      // pushSplitEntry(isNextFirst): given VAL already holding the
      // relative offset and PC already pointing PAST that offset's own
      // operand bytes, computes pc1 (backtrack target) vs pc (runs
      // immediately) per isNextFirst, then pushes the 4-slot backtrack-
      // point entry (pc1, cptr, bp, SPLIT) and sets bp=sp — the shared
      // tail BOTH emitSplit (plain REOP_split_*, its own 4-byte operand
      // read immediately before this) and emitLoopSplit (the register
      // family's own conditional split, VAL populated from a DIFFERENT
      // multi-field operand layout) reuse, rather than duplicating this
      // push logic a second time.
      const pushSplitEntry = (isNextFirst: boolean): void => {
        if (isNextFirst) {
          // pc1 (backtrack target) = pc + val; pc (runs immediately) stays put.
          c.localGet(PC);
          c.localGet(VAL);
          c.i32Add();
          c.localSet(PC1);
        } else {
          // pc1 (backtrack target) = pc (unchanged); pc (runs immediately) = pc + val.
          c.localGet(PC);
          c.localSet(PC1);
          c.localGet(PC);
          c.localGet(VAL);
          c.i32Add();
          c.localSet(PC);
        }
        c.localGet(STACK);
        c.localGet(SP);
        c.i32Const(4);
        c.call(this.ensureStackSpace());
        c.localSet(STACK);
        c.localGet(STACK);
        c.localGet(SP);
        c.localGet(PC1);
        c.arraySet(this.capType);
        c.localGet(STACK);
        c.localGet(SP);
        c.i32Const(1);
        c.i32Add();
        c.localGet(CPTR);
        c.arraySet(this.capType);
        c.localGet(STACK);
        c.localGet(SP);
        c.i32Const(2);
        c.i32Add();
        c.localGet(BP);
        c.arraySet(this.capType);
        c.localGet(STACK);
        c.localGet(SP);
        c.i32Const(3);
        c.i32Add();
        c.i32Const(RE_EXEC_STATE_SPLIT);
        c.arraySet(this.capType);
        c.localGet(SP);
        c.i32Const(4);
        c.i32Add();
        c.localSet(SP);
        c.localGet(SP);
        c.localSet(BP);
      };

      const emitSplit = (isNextFirst: boolean): (() => void) => {
        return () => {
          c.localGet(BYTECODE);
          c.localGet(PC);
          c.call(this.readU32());
          c.localSet(VAL);
          c.localGet(PC);
          c.i32Const(4);
          c.i32Add();
          c.localSet(PC); // pc now points PAST the 4-byte relative-offset operand
          pushSplitEntry(isNextFirst);
        };
      };

      // REOP_goto (libregexp.c:2989-2994, minus the timeout poll — see
      // noMatch's own doc comment on why that's not ported): an
      // unconditional relative jump.
      const emitGoto = (): void => {
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.call(this.readU32());
        c.localSet(VAL);
        c.localGet(PC);
        c.i32Const(4);
        c.i32Add();
        c.localGet(VAL);
        c.i32Add();
        c.localSet(PC);
      };

      // isLineTerminator(cLocal): pushes an i32 boolean — libregexp.c:
      // 2626-2629's `c == '\n' || c == '\r' || c == CP_LS || c == CP_PS`.
      const emitIsLineTerminator = (cLocal: number): void => {
        c.localGet(cLocal);
        c.i32Const(0x0a);
        c.i32Eq();
        c.localGet(cLocal);
        c.i32Const(0x0d);
        c.i32Eq();
        c.i32Or();
        c.localGet(cLocal);
        c.i32Const(0x2028);
        c.i32Eq();
        c.i32Or();
        c.localGet(cLocal);
        c.i32Const(0x2029);
        c.i32Eq();
        c.i32Or();
      };

      // REOP_dot / REOP_any (libregexp.c:3015-3026): both GET_CHAR one
      // character (failing if none is available); dot additionally
      // fails when that character is a line terminator, any accepts
      // anything. No bytecode operand for either (REOP_SIZE=1).
      // The `any` of the non-sticky search prelude (split_goto_first /
      // any / goto at the head of the body, PRELUDE_PC) steps ONE CODE
      // UNIT, also under /u: V8's unanchored search loop is `.*?` over
      // any code unit (regexp-compiler-tonode.cc UnanchoredAdvance), so a
      // /u search tries the position between the halves of a pair too —
      // where only zero-width assertions can match (#269:
      // "a😀b".search(/\B/u) is 2). libregexp's own prelude steps a whole
      // code point.
      const emitDotOrAny = (isAny: boolean): ((continueLoopDepth: number) => void) => {
        const readOne = (depth: number): void => {
          failIfMidPair(depth);
          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(IS_UNICODE);
          c.call(this.getChar());
          c.localSet(NEW_CPTR);
          c.localSet(C_CHAR);
          c.localGet(NEW_CPTR);
          c.localSet(CPTR);
        };
        return (continueLoopDepth: number) => {
          failIf(() => {
            c.localGet(CPTR);
            this.emitEnd(c, SUBJECT);
            c.i32GeS();
          }, continueLoopDepth);
          if (isAny) {
            c.localGet(PC);
            c.localGet(PRELUDE_PC);
            c.i32Eq();
            c.ifVoid();
            c.localGet(CPTR);
            c.i32Const(1);
            c.i32Add();
            c.localSet(CPTR);
            c.else_();
            readOne(continueLoopDepth + 1);
            c.end();
          } else {
            readOne(continueLoopDepth);
            failIf(() => emitIsLineTerminator(C_CHAR), continueLoopDepth);
          }
        };
      };

      // REOP_prev (libregexp.c:3320-3325): "go to the previous char" —
      // fails at the very start of the subject (cptr == 0, this port's
      // index-based equivalent of `cptr == s->cbuf`); otherwise steps
      // cptr backward by one character via prevChar (independently
      // tested — combines a surrogate pair backward under isUnicode).
      const emitPrev = (continueLoopDepth: number): void => {
        failIf(() => {
          c.localGet(CPTR);
          this.emitIsBegin(c);
        }, continueLoopDepth);
        failIfMidPair(continueLoopDepth);
        c.localGet(SUBJECT);
        c.localGet(CPTR);
        c.localGet(IS_UNICODE);
        c.call(this.prevChar());
        c.localSet(CPTR);
      };

      // REOP_range/range32(_i) (libregexp.c:3241-3319): n = read u16
      // (ALWAYS u16, regardless of is32 — confirmed reading BOTH C case
      // blocks, not assumed symmetric), the range TABLE itself follows
      // immediately in the bytecode at the now-current pc. GET_CHAR,
      // canonicalize if ignoreCase, then rangeSearch() does the actual
      // membership test (its own doc comment). pc only advances PAST
      // the table on a MATCH — matching the reference's own structure
      // (pc += 4*n/8*n sits AFTER the `goto no_match`s, at the
      // range_match: label) — a failure branches away via failIf before
      // ever reaching that advance, so leaving pc stale there is fine
      // (noMatch's own restore overwrites it on backtrack).
      const emitRangeTest = (is32: boolean, ignoreCase: boolean): ((continueLoopDepth: number) => void) => {
        return (continueLoopDepth: number) => {
          c.localGet(BYTECODE);
          c.localGet(PC);
          c.call(this.readU16());
          c.localSet(N);
          c.localGet(PC);
          c.i32Const(2);
          c.i32Add();
          c.localSet(PC);
          c.localGet(PC);
          c.localSet(TABLE_POS);
          failIf(() => {
            c.localGet(CPTR);
            this.emitEnd(c, SUBJECT);
            c.i32GeS();
          }, continueLoopDepth);
          failIfMidPair(continueLoopDepth);
          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(IS_UNICODE);
          c.call(this.getChar());
          c.localSet(NEW_CPTR);
          c.localSet(C_CHAR);
          c.localGet(NEW_CPTR);
          c.localSet(CPTR);
          if (ignoreCase) {
            c.localGet(C_CHAR);
            c.call(this.regexCanonicalize());
            c.localSet(C_CHAR);
          }
          c.localGet(BYTECODE);
          c.localGet(TABLE_POS);
          c.localGet(N);
          c.i32Const(is32 ? 1 : 0);
          c.localGet(C_CHAR);
          c.call(this.rangeSearch());
          c.localSet(MATCHED);
          failIf(() => {
            c.localGet(MATCHED);
            c.i32Eqz();
          }, continueLoopDepth);
          c.localGet(TABLE_POS);
          c.localGet(N);
          c.i32Const(is32 ? 8 : 4);
          c.i32Mul();
          c.i32Add();
          c.localSet(PC);
        };
      };

      // REOP_space/REOP_not_space (libregexp.c:3027-3040): NO bytecode
      // operand (unlike range/range32) — GET_CHAR, then rangeSearch()
      // against a FIXED table materialized once at the top of this
      // function (SPACE_TABLE/NOT_SPACE_TABLE), never against anything
      // read from the bytecode array itself. NOT_SPACE_TABLE is \S's
      // OWN CharRange (crInvert of \s, buildFixedRangeTable's own
      // construction in the constructor) — NOT the \s table queried
      // with an inverted check. Because of that, `matched` ALREADY
      // means "c belongs to THIS opcode's own target set" for BOTH
      // opcodes (space: c is whitespace; not_space: c is NOT
      // whitespace) — so the fail condition is IDENTICAL for both:
      // fail iff !matched. (A first draft of this function queried the
      // correct per-opcode table but then ALSO conditionally skipped
      // the Eqz for not_space, as if it were still checking the SPACE
      // table with inverted polarity — two inversions stacked, which
      // canceled out wrong: /\S/ matched exactly backwards. Caught by
      // the CASES pins immediately below, both directions failing in
      // the exact inverted shape, not by inspection.)
      const emitSpaceTest = (isNotSpace: boolean): ((continueLoopDepth: number) => void) => {
        return (continueLoopDepth: number) => {
          failIf(() => {
            c.localGet(CPTR);
            this.emitEnd(c, SUBJECT);
            c.i32GeS();
          }, continueLoopDepth);
          failIfMidPair(continueLoopDepth);
          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(IS_UNICODE);
          c.call(this.getChar());
          c.localSet(NEW_CPTR);
          c.localSet(C_CHAR);
          c.localGet(NEW_CPTR);
          c.localSet(CPTR);
          const table = isNotSpace ? this.notSpaceTable : this.spaceTable;
          c.localGet(isNotSpace ? NOT_SPACE_TABLE : SPACE_TABLE);
          c.i32Const(0); // pos: these are their OWN dedicated arrays, not a slice of BYTECODE
          c.i32Const(table.n);
          c.i32Const(table.is32 ? 1 : 0);
          c.localGet(C_CHAR);
          c.call(this.rangeSearch());
          c.localSet(MATCHED);
          failIf(() => {
            c.localGet(MATCHED);
            c.i32Eqz(); // fail iff c is NOT in this opcode's own target set
          }, continueLoopDepth);
        };
      };

      // isWordByte(cLocal): libunicode.c:568-608's lre_ctype_bits[256]
      // table, verified ROW BY ROW (not assumed from the macro names)
      // to have NO U/L/D/_ bit set anywhere above 127 — so for c<256
      // "word byte" is exactly the plain ASCII test [A-Za-z0-9_], not
      // a 256-entry table port. A flat i32-op chain is SAFE here (no
      // memory access, cLocal is already a resolved value), matching
      // emitIsLineTerminator's own flat-OR-of-comparisons shape.
      const emitIsWordByte = (cLocal: number): void => {
        c.localGet(cLocal);
        c.i32Const(0x41);
        c.i32GeS();
        c.localGet(cLocal);
        c.i32Const(0x5a);
        c.i32LeS();
        c.i32And();
        c.localGet(cLocal);
        c.i32Const(0x61);
        c.i32GeS();
        c.localGet(cLocal);
        c.i32Const(0x7a);
        c.i32LeS();
        c.i32And();
        c.i32Or();
        c.localGet(cLocal);
        c.i32Const(0x30);
        c.i32GeS();
        c.localGet(cLocal);
        c.i32Const(0x39);
        c.i32LeS();
        c.i32And();
        c.i32Or();
        c.localGet(cLocal);
        c.i32Const(0x5f);
        c.i32Eq();
        c.i32Or();
      };

      // REOP_line_start(_m)/line_end(_m) (libregexp.c:2995-3014): the
      // DESIGN PAPER-TRACE (findings-p1-v1.txt, written BEFORE this
      // code) resolves the short-circuit need by computing a FLAT fail
      // flag FIRST, then ONE failIf at the outer level — the gotoNoMatch
      // call site never sits any deeper than failIf's own proven "+1",
      // no matter how much nested control flow it took to compute the
      // flag safely. isMultiline is TS-compile-time (line_start vs
      // line_start_m are separate REOP values, like emitDotOrAny's own
      // isAny split) — non-multiline reduces to a FLAT failIf directly,
      // no scratch local or nested control flow needed at all.
      const emitLineStart = (isMultiline: boolean): ((continueLoopDepth: number) => void) => {
        return (continueLoopDepth: number) => {
          if (!isMultiline) {
            failIf(() => {
              c.localGet(CPTR);
              this.emitBegin(c);
              c.i32Ne();
            }, continueLoopDepth);
            return;
          }
          c.i32Const(0);
          c.localSet(MATCHED); // reused as the FAIL flag here, not a rangeSearch result
          c.localGet(CPTR);
          this.emitBegin(c);
          c.i32Ne();
          c.ifVoid();
          // cptr != 0 here — PEEK_PREV_CHAR is provably safe.
          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(IS_UNICODE);
          c.call(this.peekPrevChar());
          c.localSet(C_CHAR);
          emitIsLineTerminator(C_CHAR);
          c.i32Eqz();
          c.localSet(MATCHED);
          c.end();
          failIf(() => c.localGet(MATCHED), continueLoopDepth);
        };
      };

      const emitLineEnd = (isMultiline: boolean): ((continueLoopDepth: number) => void) => {
        return (continueLoopDepth: number) => {
          if (!isMultiline) {
            failIf(() => {
              c.localGet(CPTR);
              this.emitEnd(c, SUBJECT);
              c.i32Ne();
            }, continueLoopDepth);
            return;
          }
          c.i32Const(0);
          c.localSet(MATCHED);
          c.localGet(CPTR);
          this.emitEnd(c, SUBJECT);
          c.i32Ne();
          c.ifVoid();
          // cptr != subject.length here — PEEK_CHAR is provably safe.
          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(IS_UNICODE);
          c.call(this.peekChar());
          c.localSet(C_CHAR);
          emitIsLineTerminator(C_CHAR);
          c.i32Eqz();
          c.localSet(MATCHED);
          c.end();
          failIf(() => c.localGet(MATCHED), continueLoopDepth);
        };
      };

      // REOP_word_boundary(_i)/not_word_boundary(_i) (libregexp.c:3150-
      // 3183): the SAME "compute flat locals first, one failIf at the
      // end" shape, applied to TWO independent side-results (V1: is
      // the char BEFORE cptr a word byte; V2: is the char AT cptr).
      // Both default to 0 (false — the reference's own `v1 = false`/
      // `v2 = false` at each side's respective subject boundary); a
      // guard ifVoid contains a peek followed by TWO SIBLING ifVoids
      // (c<256 / c>=256, mutually exclusive and jointly exhaustive —
      // NOT nested in each other, so neither adds depth the other
      // needs to account for) overriding V1/V2 with the ASCII
      // word-byte formula or the ignoreCase-gated KELVIN SIGN (0x212a)
      // / LATIN SMALL LETTER LONG S (0x17f) special case respectively.
      // `isBoundary` (also TS-compile-time) folds into the final check
      // ALGEBRAICALLY: `v1^v2^is_boundary` becomes a flat i32Xor, plus
      // one i32Eqz ONLY when isBoundary is compile-time true (X^1 =
      // !X) — still exactly one flat i32 boolean, no extra nesting.
      const emitWordBoundary = (isBoundary: boolean, ignoreCase: boolean): ((continueLoopDepth: number) => void) => {
        return (continueLoopDepth: number) => {
          c.i32Const(0);
          c.localSet(V1);
          c.localGet(CPTR);
          this.emitBegin(c);
          c.i32Ne();
          c.ifVoid();
          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(IS_UNICODE);
          c.call(this.peekPrevChar());
          c.localSet(C_CHAR);
          c.localGet(C_CHAR);
          c.i32Const(256);
          c.i32LtS();
          c.ifVoid();
          emitIsWordByte(C_CHAR);
          c.localSet(V1);
          c.end();
          c.localGet(C_CHAR);
          c.i32Const(256);
          c.i32GeS();
          c.ifVoid();
          c.i32Const(ignoreCase ? 1 : 0);
          c.localGet(C_CHAR);
          c.i32Const(0x017f);
          c.i32Eq();
          c.localGet(C_CHAR);
          c.i32Const(0x212a);
          c.i32Eq();
          c.i32Or();
          c.i32And();
          c.localSet(V1);
          c.end();
          c.end();

          c.i32Const(0);
          c.localSet(V2);
          c.localGet(CPTR);
          this.emitEnd(c, SUBJECT);
          c.i32LtS();
          c.ifVoid();
          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(IS_UNICODE);
          c.call(this.peekChar());
          c.localSet(C_CHAR);
          c.localGet(C_CHAR);
          c.i32Const(256);
          c.i32LtS();
          c.ifVoid();
          emitIsWordByte(C_CHAR);
          c.localSet(V2);
          c.end();
          c.localGet(C_CHAR);
          c.i32Const(256);
          c.i32GeS();
          c.ifVoid();
          c.i32Const(ignoreCase ? 1 : 0);
          c.localGet(C_CHAR);
          c.i32Const(0x017f);
          c.i32Eq();
          c.localGet(C_CHAR);
          c.i32Const(0x212a);
          c.i32Eq();
          c.i32Or();
          c.i32And();
          c.localSet(V2);
          c.end();
          c.end();

          failIf(() => {
            c.localGet(V1);
            c.localGet(V2);
            c.i32Xor();
            if (isBoundary) c.i32Eqz();
          }, continueLoopDepth);
        };
      };

      // computeRegIdx(): idx = 2*CAPTURE_COUNT + REG — the register
      // family's own shared address computation (libregexp.c's own
      // `idx = 2 * s->capture_count + pc[0]`, appearing at every one
      // of set_i32/loop/loop_split_*/set_char_pos/check_advance's own
      // case blocks). Leaves the computed idx on the stack; callers
      // localSet it into IDX.
      const computeRegIdx = (): void => {
        c.i32Const(2);
        c.localGet(CAPTURE_COUNT);
        c.i32Mul();
        c.localGet(REG);
        c.i32Add();
      };

      // saveRegister(idx, value): the register family's own shared
      // "read REG's undo-checked write" tail — call saveCaptureCheck
      // and store its two results back into STACK/SP, matching every
      // OTHER caller of a 2-result stack-mutating primitive in this
      // file (e.g. emitSaveCapture's own ensureStackSpace call).
      const saveRegister = (): void => {
        c.localGet(STACK);
        c.localGet(SP);
        c.localGet(BP);
        c.localGet(CAPTURE_OUT);
        c.localGet(IDX);
        c.localGet(NEW_COUNTER);
        c.call(this.saveCaptureCheck());
        c.localSet(SP);
        c.localSet(STACK);
      };

      // REOP_set_i32 (libregexp.c:3067-3072): idx = 2*captureCount+reg;
      // val = read u32; ONE saveCaptureCheck call. No fail path in the
      // reference at all.
      const emitSetI32 = (): void => {
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.call(this.readU8());
        c.localSet(REG);
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.i32Const(1);
        c.i32Add();
        c.call(this.readU32());
        c.localSet(NEW_COUNTER); // reused here as "the value to write", not a decremented counter
        c.localGet(PC);
        c.i32Const(5);
        c.i32Add();
        c.localSet(PC);
        computeRegIdx();
        c.localSet(IDX);
        saveRegister();
      };

      // REOP_loop (libregexp.c:3073-3088, minus the timeout poll — see
      // noMatch's own doc comment on why that's not ported): read
      // reg+offset (offset SIGNED, relative to the position AFTER the
      // operand — the SAME convention goto/split already use);
      // newCounter = captureOut[idx]-1; ONE saveCaptureCheck call; if
      // (newCounter!=0) pc += offset. No fail path.
      const emitLoop = (): void => {
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.call(this.readU8());
        c.localSet(REG);
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.i32Const(1);
        c.i32Add();
        c.call(this.readU32());
        c.localSet(VAL); // the relative offset
        c.localGet(PC);
        c.i32Const(5);
        c.i32Add();
        c.localSet(PC); // pc now points PAST the operand — base for the relative jump
        computeRegIdx();
        c.localSet(IDX);
        c.localGet(CAPTURE_OUT);
        c.localGet(IDX);
        c.arrayGet(this.capType);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(NEW_COUNTER);
        saveRegister();
        c.localGet(NEW_COUNTER);
        c.i32Const(0);
        c.i32Ne();
        c.ifVoid();
        c.localGet(PC);
        c.localGet(VAL);
        c.i32Add();
        c.localSet(PC);
        c.end();
      };

      // REOP_set_char_pos (libregexp.c:3139-3143): idx=2*captureCount+
      // reg; ONE saveCaptureCheck call writing CPTR itself (a POSITION
      // snapshot, not a counter). No fail path.
      const emitSetCharPos = (): void => {
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.call(this.readU8());
        c.localSet(REG);
        c.localGet(PC);
        c.i32Const(1);
        c.i32Add();
        c.localSet(PC);
        computeRegIdx();
        c.localSet(IDX);
        c.localGet(CPTR);
        c.localSet(NEW_COUNTER); // reused as "the value to write" — here a position, not a counter
        saveRegister();
      };

      // REOP_check_advance (libregexp.c:3144-3149): idx=2*captureCount
      // +reg; ONE flat failIf(() => captureOut[idx]==cptr) — exactly as
      // simple as non-multiline line_start's own single-condition
      // failIf (this file's own established shape for "no nested
      // control flow needed at all").
      const emitCheckAdvance = (continueLoopDepth: number): void => {
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.call(this.readU8());
        c.localSet(REG);
        c.localGet(PC);
        c.i32Const(1);
        c.i32Add();
        c.localSet(PC);
        computeRegIdx();
        c.localSet(IDX);
        failIf(() => {
          c.localGet(CAPTURE_OUT);
          c.localGet(IDX);
          c.arrayGet(this.capType);
          c.localGet(CPTR);
          c.i32Eq();
        }, continueLoopDepth);
      };

      // REOP_loop_split_{goto,next}_first / REOP_loop_check_adv_split_
      // {goto,next}_first (libregexp.c:3089-3138): the register
      // family's own conditional split. isNextFirst mirrors plain
      // split's own meaning; checkAdvance is TS-compile-time (4
      // separate REOP values). The reference's OWN branch structure —
      // `if (val2>limit) jump; else { if (checkAdvance-guard) fail; if
      // (val2!=0) conditional-split }` — collapses into ONE flat
      // failIf whose condition ALREADY encodes the reference's own
      // branch guard algebraically: `(newCounter<=limit) &&
      // checkAdvance && (captureOut[idx+1]==cptr) && (newCounter!=
      // limit)` — the `newCounter<=limit` conjunct makes the WHOLE
      // expression false whenever the reference would have taken the
      // "jump" branch instead (where the guard is never evaluated), so
      // no genuine short-circuit is needed: every conjunct is a SAFE
      // array read/comparison (idx+1 is always in-bounds by the
      // assembler's own construction, the same trust already extended
      // to save_start/end's own indexing) — one flat i32And chain
      // computes the IDENTICAL branch selection the reference's nested
      // if/else does. AFTER that one failIf (which contains no OTHER
      // control flow, needing nothing beyond failIf's own "+1"), the
      // STRUCTURAL choice (jump vs push-a-split vs fall through) is
      // genuine runtime if/else — safe to nest freely since NEITHER
      // branch calls gotoNoMatch (the only fail check already
      // happened, flatly, before this section) — reusing
      // pushSplitEntry, not re-deriving the split-push a second time.
      const emitLoopSplit = (isNextFirst: boolean, checkAdvance: boolean): ((continueLoopDepth: number) => void) => {
        return (continueLoopDepth: number) => {
          c.localGet(BYTECODE);
          c.localGet(PC);
          c.call(this.readU8());
          c.localSet(REG);
          c.localGet(BYTECODE);
          c.localGet(PC);
          c.i32Const(1);
          c.i32Add();
          c.call(this.readU32());
          c.localSet(LIMIT);
          c.localGet(BYTECODE);
          c.localGet(PC);
          c.i32Const(5);
          c.i32Add();
          c.call(this.readU32());
          c.localSet(VAL); // the relative offset, same local pushSplitEntry expects
          c.localGet(PC);
          c.i32Const(9);
          c.i32Add();
          c.localSet(PC); // pc now points PAST the whole 9-byte operand
          computeRegIdx();
          c.localSet(IDX);
          c.localGet(CAPTURE_OUT);
          c.localGet(IDX);
          c.arrayGet(this.capType);
          c.i32Const(1);
          c.i32Sub();
          c.localSet(NEW_COUNTER);
          saveRegister();

          if (checkAdvance) {
            failIf(() => {
              c.localGet(NEW_COUNTER);
              c.localGet(LIMIT);
              c.i32LeS();
              c.localGet(CAPTURE_OUT);
              c.localGet(IDX);
              c.i32Const(1);
              c.i32Add();
              c.arrayGet(this.capType);
              c.localGet(CPTR);
              c.i32Eq();
              c.i32And();
              c.localGet(NEW_COUNTER);
              c.localGet(LIMIT);
              c.i32Ne();
              c.i32And();
            }, continueLoopDepth);
          }

          c.localGet(NEW_COUNTER);
          c.localGet(LIMIT);
          c.i32GtS();
          c.ifVoid();
          // "normal loop": unconditional jump, same shape as emitLoop's own.
          c.localGet(PC);
          c.localGet(VAL);
          c.i32Add();
          c.localSet(PC);
          c.else_();
          c.localGet(NEW_COUNTER);
          c.i32Const(0);
          c.i32Ne();
          c.ifVoid();
          pushSplitEntry(isNextFirst);
          c.end();
          c.end();
        };
      };

      // REOP_lookahead/REOP_negative_lookahead (libregexp.c:2977-2988):
      // reads the CONTINUATION offset (reached once the matching
      // _match opcode fires — NOT a redirect of pc itself: dispatch
      // continues SEQUENTIALLY into the lookahead's own body, which the
      // assembler emits immediately following this instruction),
      // pushes (continuation-pc, cptr, bp, LOOKAHEAD+isNegative), bp=sp.
      // Deliberately NOT built on pushSplitEntry: that closure ALWAYS
      // redirects pc based on isNextFirst, which is exactly what a
      // lookahead must NOT do (pc stays pointing at the body).
      const emitLookaheadPush = (isNegative: boolean): (() => void) => {
        return () => {
          c.localGet(BYTECODE);
          c.localGet(PC);
          c.call(this.readU32());
          c.localSet(VAL);
          c.localGet(PC);
          c.i32Const(4);
          c.i32Add();
          c.localSet(PC); // pc now points PAST the operand, at the body — never redirected
          c.localGet(STACK);
          c.localGet(SP);
          c.i32Const(4);
          c.call(this.ensureStackSpace());
          c.localSet(STACK);
          c.localGet(STACK);
          c.localGet(SP);
          c.localGet(PC);
          c.localGet(VAL);
          c.i32Add(); // the continuation point: pc + val
          c.arraySet(this.capType);
          c.localGet(STACK);
          c.localGet(SP);
          c.i32Const(1);
          c.i32Add();
          c.localGet(CPTR);
          c.arraySet(this.capType);
          c.localGet(STACK);
          c.localGet(SP);
          c.i32Const(2);
          c.i32Add();
          c.localGet(BP);
          c.arraySet(this.capType);
          c.localGet(STACK);
          c.localGet(SP);
          c.i32Const(3);
          c.i32Add();
          c.i32Const(isNegative ? RE_EXEC_STATE_NEGATIVE_LOOKAHEAD : RE_EXEC_STATE_LOOKAHEAD);
          c.arraySet(this.capType);
          c.localGet(SP);
          c.i32Const(4);
          c.i32Add();
          c.localSet(SP);
          c.localGet(SP);
          c.localSet(BP);
        };
      };

      // REOP_lookahead_match (libregexp.c:2884-2916): the lookahead's
      // body just SUCCEEDED. lookaheadMatch() does the whole compaction
      // (findings-p1-v1.txt's own design-trace entry has the hand-
      // traced equivalence proof against the reference's own packed-
      // pointer version) — this handler just calls it and threads the
      // results back into the dispatch loop's own locals. No fail path.
      const emitLookaheadMatch = (): void => {
        c.localGet(STACK);
        c.localGet(SP);
        c.localGet(BP);
        c.call(this.lookaheadMatch());
        // Results declared [newStack, newPc, newCptr, newBp, newSp] —
        // popped in REVERSE declaration order, this file's own
        // established convention.
        c.localSet(SP);
        c.localSet(BP);
        c.localSet(CPTR);
        c.localSet(PC);
        c.localSet(STACK);
      };

      // REOP_negative_lookahead_match (libregexp.c:2917-2935): the
      // negative lookahead's body just SUCCEEDED, which means the
      // negative lookahead itself must FAIL. unwindToType(NEGATIVE_
      // LOOKAHEAD) does the first half (undo back through its own
      // marker, via the SAME parameterized noMatch gotoNoMatch itself
      // uses); the STANDARD gotoNoMatch does the second — TWO VISIBLE
      // calls in sequence, exactly mirroring the reference's own
      // "separate loop, then goto no_match" structure (findings-
      // p1-v1.txt's own design-trace entry — the lead's FINAL ruling,
      // reconsidering an earlier leaning toward a dedicated second
      // loop, since this loop and gotoNoMatch's own share their ENTIRE
      // per-iteration body and differ in exactly one constant, which is
      // parameterization's legitimate case, not the \S-style
      // conflation the earlier leaning was guarding against).
      const emitNegativeLookaheadMatch = (continueLoopDepth: number): void => {
        unwindToType(RE_EXEC_STATE_NEGATIVE_LOOKAHEAD, false);
        gotoNoMatch(continueLoopDepth);
      };

      // REOP_back_reference(_i)/backward_back_reference(_i) (libregexp.c:
      // 3184-3240): reads n (u8) candidate capture-group indices, finds
      // the FIRST one whose capture is actually SET (both slots != -1
      // — "test the first not empty capture", n genuinely exceeding 1
      // for ES2025's duplicate named capture groups across alternation,
      // confirmed reachable by probing this port's own assembler
      // directly), then calls backRefCompare() once with that
      // candidate's own bounds. The SEARCH loop has NO fail path at
      // all — it either overrides CAP_START/CAP_END or falls through
      // with the DEFAULT (both 0), which makes backRefCompare's own
      // loop run ZERO iterations and report success immediately,
      // exactly ECMA-262's own "an unset backreference matches empty"
      // rule via the default value itself rather than a special-cased
      // branch — so no br-depth arithmetic is needed for the search
      // loop either. This leaves emitBackReference with the SAME flat
      // shape as every other opcode handler: read operands, a
      // structural (non-failing) loop, ONE call to a standalone
      // primitive, ONE flat failIf on its boolean result.
      const emitBackReference = (isBackward: boolean, ignoreCase: boolean): ((continueLoopDepth: number) => void) => {
        return (continueLoopDepth: number) => {
          c.localGet(BYTECODE);
          c.localGet(PC);
          c.call(this.readU8());
          c.localSet(N);
          c.localGet(PC);
          c.i32Const(1);
          c.i32Add();
          c.localSet(PC);
          c.localGet(PC); // TABLE_POS: where the n index bytes begin
          c.localSet(TABLE_POS);
          c.localGet(PC);
          c.localGet(N);
          c.i32Add();
          c.localSet(PC); // pc now points PAST the n index bytes

          c.i32Const(0);
          c.localSet(CAP_START);
          c.i32Const(0);
          c.localSet(CAP_END);
          c.i32Const(0);
          c.localSet(I);
          c.i32Const(0);
          c.localSet(SELF_REF);
          c.loop();
          c.localGet(I);
          c.localGet(N);
          c.i32LtS();
          c.ifVoid();
          c.localGet(BYTECODE);
          c.localGet(TABLE_POS);
          c.localGet(I);
          c.i32Add();
          c.call(this.readU8());
          c.localSet(VAL); // the candidate's own capture-group index
          c.localGet(CAPTURE_OUT);
          c.localGet(VAL);
          c.i32Const(2);
          c.i32Mul();
          c.arrayGet(this.capType);
          c.localSet(S0);
          c.localGet(CAPTURE_OUT);
          c.localGet(VAL);
          c.i32Const(2);
          c.i32Mul();
          c.i32Const(1);
          c.i32Add();
          c.arrayGet(this.capType);
          c.localSet(S1);
          // SELF_REF |= exactly one end of the candidate set: the group is
          // OPEN, i.e. this reference sits inside the group it names
          // (forward: save_start done, save_end not yet; inside a
          // lookbehind the other way round). V8 parses such a reference
          // as EMPTY (regexp-parser.cc IsInsideCaptureGroup → AddEmpty),
          // so it is no BackReferenceNode at all and escapes the surrogate
          // check below (#269 review B2).
          c.localGet(SELF_REF);
          c.localGet(S0);
          c.i32Const(-1);
          c.i32Eq();
          c.localGet(S1);
          c.i32Const(-1);
          c.i32Eq();
          c.i32Xor();
          c.i32Or();
          c.localSet(SELF_REF);
          c.localGet(S0);
          c.i32Const(-1);
          c.i32Ne();
          c.localGet(S1);
          c.i32Const(-1);
          c.i32Ne();
          c.i32And();
          c.ifVoid();
          // FOUND: override CAP_START/CAP_END, do NOT continue the search.
          c.localGet(S0);
          c.localSet(CAP_START);
          c.localGet(S1);
          c.localSet(CAP_END);
          c.else_();
          // not found: I += 1, continue searching. TWO enclosing blocks
          // sit between here and the loop (this found/else ifVoid, then
          // the "I<N" ifVoid) — br(2), not br(1); hand-traced and
          // caught BEFORE running anything, not after a wrong result
          // (this port's search fixture below is specifically built to
          // scan PAST a non-matching first candidate, which a br(1)
          // mistake here would have exited on instead of continuing).
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(2); // continue the search loop
          c.end();
          c.end();
          c.end(); // search loop — reached ONLY via I>=N or FOUND, never by falling off mid-scan

          c.localGet(SUBJECT);
          c.localGet(CPTR);
          c.localGet(CAP_START);
          c.localGet(CAP_END);
          c.localGet(IS_UNICODE);
          c.i32Const(isBackward ? 1 : 0);
          c.i32Const(ignoreCase ? 1 : 0);
          c.call(this.backRefCompare());
          // Results declared [matches, newCptr] — popped in REVERSE
          // declaration order.
          c.localSet(NEW_CPTR);
          c.localSet(MATCHED);
          c.localGet(NEW_CPTR);
          c.localSet(CPTR);
          failIf(() => {
            c.localGet(MATCHED);
            c.i32Eqz();
          }, continueLoopDepth);
          // V8 (BackReferenceNode::Emit): under /u a back reference —
          // even an empty or unset one — must not END between the halves
          // of a surrogate pair (CheckNotInSurrogatePair), #269; except a
          // reference inside its own group, which V8 compiled as empty.
          c.localGet(SELF_REF);
          c.i32Eqz();
          c.ifVoid();
          failIfMidPair(continueLoopDepth + 1);
          c.end();
        };
      };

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
