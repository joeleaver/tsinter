/* INC-24 P1, CP4: the wasm-emitted backtracking regex interpreter — a
 * transcription of lre_exec_backtrack (libregexp.c:2784-3333) and its
 * lre_exec wrapper (libregexp.c:3338-3376). Per design §2.1: one
 * function, %w.re.exec(bytecodeArray, subject, startIndex, captureOut)
 * -> i32, emitted lazily per module (this file's RegexInterpreterBuilder,
 * sibling to CasingBuilder/InspectBuilder). Per §7.1 the P1 gate is
 * "unit tests only" — this is NOT wired into any libCall/emitter path
 * yet; it is tested standalone (wasm-regex-interpreter.test.ts), the
 * same way casing.ts's own Stage-A was.
 *
 * DATA MODEL — the four translations from C's pointer/bitfield world to
 * wasm's GC-array world, each a DELIBERATE choice, recorded so a later
 * reader doesn't mistake them for missing transcription:
 *
 *   (1) cptr (C: a raw byte/halfword POINTER into the subject buffer) ->
 *       an i32 ELEMENT INDEX into the subject array. S002 fixes the
 *       subject representation to (array (mut i16)) — one array slot
 *       per UTF-16 code unit, ALWAYS (no cbuf_type==0 8-bit path is
 *       needed or built: this port's strings are never byte-packed).
 *       So `cptr == cbuf_end` becomes `idx == subject.length`, and the
 *       only remaining cbuf_type distinction is 1 (non-unicode: never
 *       combine surrogates) vs 2 (unicode: GET_CHAR/PREV_CHAR combine an
 *       adjacent surrogate pair into one astral code point) — which
 *       collapses to a single `isUnicode: i32` boolean local, read once
 *       from the bytecode header's flags word at the top of exec().
 *
 *   (2) capture[2*i]/capture[2*i+1] (C: POINTERS, NULL = unset) -> an
 *       (array (mut i32)) of length 2*captureCount, caller-allocated
 *       (newCaptureArray()) and caller-owned, exactly matching lre_exec's
 *       own `uint8_t **capture` being the CALLER's buffer. -1 is the
 *       "unset" sentinel (0 is a valid subject index, so it cannot serve
 *       double duty as NULL the way a C pointer can).
 *
 *   (3) StackElem (C: a tagged union — either a raw `ptr`, a plain
 *       `intptr_t val`, or the packed bp bitfield {val, type}, ALL
 *       sized to fit one machine word) -> every backtrack-stack SLOT is
 *       a plain i32, and the bp bitfield is NOT bit-packed — it becomes
 *       TWO separate i32 slots (bpVal, bpType) instead of one packed
 *       word. This is a pure C memory-layout optimization with no
 *       semantic content (bit-packing two small integers into one word
 *       to save space in a native heap allocation), so unpacking it
 *       does not violate the 1:1 transcription mandate (which binds
 *       SEMANTIC decisions, not this kind of C-specific storage
 *       trick) — the same judgment call RegexByteWriter already made
 *       for DynBuf's capacity bookkeeping in CP3. Consequence: a
 *       "capture save" entry is 2 slots (idx, oldValue) UNCHANGED from
 *       the C shape; a "backtrack point" entry (split/lookahead) is 4
 *       slots (pc, cptr, bpVal, bpType) instead of C's 3 (pc, cptr,
 *       bp-packed) — every `sp -= 3` / `sp[2].bp...` / `CHECK_STACK_
 *       SPACE(3)` site in the reference becomes `sp -= 4` / two
 *       separate slot reads / `ensureStackSpace(4)` in this port.
 *
 *   (4) stack_realloc (C: grow-by-1.5x + memcpy into a NEW malloc'd
 *       buffer, keeping `sp`/`bp` valid via saved-and-restored offsets)
 *       -> a GC array cannot be resized in place, so the SAME grow-by-
 *       1.5x discipline is done as: allocate a NEW (array (mut i32))
 *       of the larger size, array.copy the old contents in, rebind the
 *       `stack` local to the new array. `sp`/`bp` are already plain i32
 *       OFFSETS (not raw pointers) in this port, so — unlike the C
 *       version, which must explicitly save/restore them relative to a
 *       moving base pointer — they need no adjustment at all across a
 *       grow: an index into "the stack" stays correct regardless of
 *       which physical array backs it.
 *
 * BR_TABLE DISPATCH — the switch-lowering shape, verified by hand
 * before writing emitSwitch (not trusted from memory, per the F2-p3
 * lesson: "every hand-typed br depth is a bug waiting to happen — a
 * wrong one produces an infinite loop, not a validator error, and
 * vitest's own timeout cannot interrupt a synchronous wasm loop").
 * N opcode cases + 1 default = N+1 nested `block`s, opened OUTERMOST
 * FIRST: default, case[N-1], case[N-2], ..., case[1], case[0] — so
 * case[0] ends up innermost (depth 0 at the br_table site), case[i] is
 * depth i, default is depth N. Cases are then closed and their bodies
 * emitted in order 0..N-1 (case k's body sits immediately after
 * case[k]'s own `end`, exactly where the br_table's jump to depth k
 * lands); a case body that wants to "continue the dispatch loop" calls
 * `br(N - k)` AT THAT POINT (after k+1 blocks have been closed: k
 * case-blocks below it plus its own), which the trace below confirms is
 * always the enclosing `loop`'s current relative depth. This is
 * COMPUTED by emitSwitch's own loop counter, never hand-typed per case.
 *
 * OPCODE COVERAGE, THIS PASS: char/char_i/char32/char32_i, dot, any,
 * space, not_space, line_start(_m), line_end(_m), word_boundary(_i),
 * not_word_boundary(_i), save_start, save_end, save_reset, range(_i),
 * range32(_i), split_goto_first, split_next_first, goto, match, prev —
 * enough for the majority of real patterns (literals, classes, `a*`/
 * `a+`/`a?`-shaped quantifiers which compile via split+goto per CP3's
 * own emitQuantifier, alternation, capturing groups, anchors, word
 * boundaries). DEFERRED to the next slice, and TRAPPING (unreachable)
 * rather than silently miscompiling if reached: lookahead/negative_
 * lookahead + their _match counterparts, set_i32/set_char_pos/
 * check_advance, the loop family (loop, loop_split_goto_first,
 * loop_split_next_first, loop_check_adv_split_goto_first,
 * loop_check_adv_split_next_first — bounded-count quantifiers such as
 * an exact-N or an M-to-N repeat), and the back_reference family
 * (back_reference, back_reference_i, backward_back_reference,
 * backward_back_reference_i).
 *
 * STANDING STYLE, RATIFIED (lead, this increment): every opcode handler
 * in this file is written as a LINEAR default-then-conditionally-
 * override sequence — compute the "nothing special happened" answer
 * first, THEN one or more `ifVoid` blocks OVERWRITE specific locals if
 * a condition holds — never as nested `ifResult` expression trees. This
 * is deliberate, not a style preference some handlers happened to
 * follow: getChar's own doc comment records the first (nested-
 * expression) draft as a genuinely broken, hard-to-verify mess, thrown
 * away and rewritten in this linear shape before ever being tested. The
 * NEXT reader (including a review gate reading this file cold) should
 * take the linear shape as the intended contract, not an accident one
 * function happened to land in. */
import { I32, type ModuleBuilder } from "./module.js";
import { Code } from "./code.js";
import { CasingBuilder } from "./casing.js";
import { classRangeDSW } from "./regex-compiler-tables.js";
import type { FixedRangeTable } from "./reinterp/range-table.js";
import { installPart } from "../../partial-class/install-part.js";
import { reInterpSupportPart } from "./reinterp/support.js";
import { reInterpCapturesPart } from "./reinterp/captures.js";
import { reInterpCharsPart } from "./reinterp/chars.js";
import { reInterpBacktrackPart } from "./reinterp/backtrack.js";
import { reInterpBackrefClassesPart } from "./reinterp/backref-classes.js";
import { reInterpDispatchPart } from "./reinterp/dispatch.js";
import { reInterpExecPart } from "./reinterp/exec.js";
import { reInterpExecAtPart } from "./reinterp/exec-at.js";

/* emitSwitch's own dispatch mechanism is now PROVEN correct through
 * actual WebAssembly execution (wasm-regex-interpreter-core.test.ts's
 * testDispatchLoop suite — 7 pins, all under an external timeout,
 * covering: each case individually, all three in sequence, a repeated
 * case, terminator-first, and reversed order as a control against a
 * hidden case-index-dependent bug) — not just the hand-traced formula
 * in this file's own header. exec() below builds on top of it with
 * that confidence. STILL NOT YET IMPORTED/BUILT (the CP_LF/CP_CR/CP_LS/
 * CP_PS line-terminator constants and an emitIsWordByte helper) because
 * this slice's opcode set (below) doesn't reach line_start/line_end/
 * word_boundary yet — same "nothing untested sits here" discipline. */

export class RegexInterpreterBuilder {
  readonly bcType: number; // (array (mut i8)) — the bytecode
  // Public, mirroring RegexBuilder.bcType's own P2 precedent (a visibility-
  // only change, no new wasm behavior): callers that already have a
  // captureOut ref (from newCaptureArray()/exec()) need the concrete type
  // index to arrayGet a slot directly — search's own match-start read
  // (P3) is the first such caller.
  readonly capType: number; // (array (mut i32)) — capture[] and the backtrack stack (same element shape, different arrays)
  readonly fns = new Map<string, number>();
  // CASINGBUILDER DEDUP RULING (CP4 back half, measured at embedding):
  // an INJECTED CasingBuilder, when the caller already has one (as
  // assembler/builders/text.ts's own `get casing()` does — this is the intended
  // production path once a `get regex()` accessor wires this class up
  // there), else lazily self-constructed (every existing test harness's
  // own `new RegexInterpreterBuilder(mb, strType)`, two-arg, unaffected
  // — this parameter is additive). MEASURED, not assumed: a SECOND,
  // independent CasingBuilder instance in the same module costs 978
  // bytes of DUPLICATED CODE (its own 7 null-init globals + the
  // %w.str.caseInit guard + caseConvCp's own function body) — the
  // underlying TABLE DATA itself already dedupes via internData's
  // exact-match dedup regardless of instance count, so this 978 is
  // the FULL, exact cost sharing avoids, not an estimate. RULED:
  // share. A module compiling both ordinary string case conversion
  // (String.prototype.toUpperCase/toLowerCase) and an ignoreCase regex
  // — a common combination — pays this cost needlessly on every build
  // otherwise, for zero functional difference either way.
  casingField: CasingBuilder | null;
  readonly spaceTable: FixedRangeTable;
  readonly notSpaceTable: FixedRangeTable;

  constructor(
    readonly mb: ModuleBuilder,
    readonly strType: number, // (array (mut i16)), S002's shared subject-string type
    injectedCasing?: CasingBuilder,
    // Same shape as injectedCasing just above: every existing (2- or
    // 3-arg) test-harness call site builds its own standalone bytecode
    // array and is unaffected. The production path (emitter.ts's own
    // `get regexInterp()`) injects RegexBuilder's OWN bcType here — a
    // bytecode ref read off a %w.re.Regex struct's `bytecode` field is
    // otherwise a DIFFERENT nominal type than this class's self-built
    // one, despite the identical (array (mut i8)) shape, and fails
    // WasmGC validation the moment the two meet in the same module
    // (never silent — but only surfaces once something actually wires
    // both builders together, which nothing did before P2).
    injectedBcType?: number,
    /** Strings unit S3: match a WINDOW of the subject array (see
     * windowGlobal) — the output module's matcher when it holds slice
     * views. */
    readonly windowed = false,
  ) {
    this.casingField = injectedCasing ?? null;
    this.bcType = injectedBcType ?? mb.arrayType("i8", false);
    this.capType = mb.arrayType(I32, true);
    // classRangeDSW("s")/("S") is the SAME \s/\S CharRange the regex
    // compiler embeds for a BRACKETED \s (e.g. `[\s\d]`) — reusing it
    // here means REOP_space/not_space's fixed table is never a second,
    // independently-derived whitespace set that could quietly drift.
    this.spaceTable = this.buildFixedRangeTable(classRangeDSW("s"));
    this.notSpaceTable = this.buildFixedRangeTable(classRangeDSW("S"));
  }

  /** ECMA Default Case Conversion (casing.ts) — the constructor's own
   * injectedCasing param (see its doc comment: the CasingBuilder dedup
   * ruling) is preferred when present; otherwise lazily self-
   * instantiated here, mirroring assembler/builders/text.ts's own `get casing()`
   * exactly. Only regexCanonicalize() below reaches for it, so a
   * module whose regex corpus never uses /i never pays for
   * materializing the case tables at runtime (ensureInit()'s own lazy
   * guard) — though the wasm CODE for canonicalize() itself is always
   * compiled in, since exec() is one monolithic dispatch function
   * covering every opcode this slice supports, not a per-construct-
   * selected build. */
  get casing(): CasingBuilder {
    this.casingField ??= new CasingBuilder(this.mb, this.strType);
    return this.casingField;
  }

  readonly scratchGlobals = new Map<string, number>();

  /** execAt's own copies of the window (two i32 locals read once on
   * entry), for the body being built into `code` — its per-character
   * checks then read a local, not a global; the helpers it calls read
   * the globals. */
  windowLocals: { code: Code; begin: number; end: number } | null = null;
}

/* RegexInterpreterBuilder's methods that live in part files (reinterp/, partial-class/install-part.ts). */
installPart(RegexInterpreterBuilder, reInterpSupportPart);
installPart(RegexInterpreterBuilder, reInterpCapturesPart);
installPart(RegexInterpreterBuilder, reInterpCharsPart);
installPart(RegexInterpreterBuilder, reInterpBacktrackPart);
installPart(RegexInterpreterBuilder, reInterpBackrefClassesPart);
installPart(RegexInterpreterBuilder, reInterpDispatchPart);
installPart(RegexInterpreterBuilder, reInterpExecPart);
installPart(RegexInterpreterBuilder, reInterpExecAtPart);
