/* The regex compiler's constants: the code-unit helper C, the per-opcode
 * classes (OPC_*, opcodeClasses), the quantifier check's atom kinds
 * (K_*), the nesting limit, the flags-string mask (FM) and the cr_op
 * codes RegexCompilerBuilder's parts use (CR_SUB, CR_UNION). */
import { REOP, REOP_SIZE } from "../regex-opcodes.js";

export const C = (s: string): number => s.charCodeAt(0);

/** The per-opcode class re_need_check_adv_and_capture_init and
 * compute_register_count switch on, as one embedded table. */
export const OPC_UNKNOWN = 0;
export const OPC_RANGE16 = 1;
export const OPC_RANGE32 = 2;
export const OPC_CONSUME = 3;
export const OPC_NEUTRAL = 4;
export const OPC_BACKREF = 5;
export function opcodeClasses(): Uint8Array {
  const t = new Uint8Array(REOP_SIZE.length);
  for (const k of [REOP.range, REOP.range_i]) t[k] = OPC_RANGE16;
  for (const k of [REOP.range32, REOP.range32_i]) t[k] = OPC_RANGE32;
  for (const k of [REOP.char, REOP.char_i, REOP.char32, REOP.char32_i, REOP.dot, REOP.any, REOP.space, REOP.not_space]) t[k] = OPC_CONSUME;
  for (const k of [
    REOP.line_start,
    REOP.line_start_m,
    REOP.line_end,
    REOP.line_end_m,
    REOP.set_i32,
    REOP.set_char_pos,
    REOP.word_boundary,
    REOP.word_boundary_i,
    REOP.not_word_boundary,
    REOP.not_word_boundary_i,
    REOP.prev,
    REOP.save_start,
    REOP.save_end,
    REOP.save_reset,
  ])
    t[k] = OPC_NEUTRAL;
  for (const k of [REOP.back_reference, REOP.back_reference_i, REOP.backward_back_reference, REOP.backward_back_reference_i]) t[k] = OPC_BACKREF;
  return t;
}

/** Atom kinds for the quantifier check (libregexp.c re_parse_term's quantifier arm, :2206). */
export const K_ATOM = 0;
export const K_ASSERT = 1; // ^ $ \b \B — "Nothing to repeat"
export const K_LOOK_Q = 2; // forward lookahead, non-unicode: quantifiable (Annex B)
export const K_LOOK_NQ = 3; // lookbehind, or lookahead under /u — "Invalid quantifier"

export const MAX_NESTING = 256;
/** The flags-string mask bits (one per legal flag letter). */
export const FM = { d: 1, g: 2, i: 4, m: 8, s: 16, u: 32, v: 64, y: 128 } as const;
export const CR_SUB = 3;
export const CR_UNION = 0;
