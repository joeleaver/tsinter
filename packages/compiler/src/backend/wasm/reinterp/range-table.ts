/* The fixed range table RegexInterpreterBuilder embeds for REOP_space /
 * REOP_not_space. */

/** A FIXED, compile-time-embedded range table — this port's own answer
 * to REOP_space/REOP_not_space carrying no per-instance bytecode
 * operand (see buildFixedRangeTable's own doc comment). */
export interface FixedRangeTable {
  readonly offset: number; // data-segment byte offset (mb.internData)
  readonly length: number; // byte length of the raw (low,high) pairs, no opcode/len prefix
  readonly n: number; // pair count
  readonly is32: boolean; // which width emitRange chose for this CharRange
}
