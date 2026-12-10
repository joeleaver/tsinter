/* The frame of %w.dyn.keyGet's body: its Code, the DYN struct type and its
 * locals. dynb/key-get.ts's keyGetRaw builds it once and hands it to each
 * step's emitter in key-getb/ (prelude, obj-arm, indexed-arms, func-arm) in
 * turn, then sets the body from its Code. Passed explicitly, never a
 * module-level singleton. */
import type { Code } from "../../code.js";

/** The shared state of %w.dyn.keyGet's body emitters. Parameters: d = 0,
 * k = 1, opt = 2; the declared locals follow in setBody's order. */
export interface KeyGetFrame {
  /** The body under construction. */
  readonly c: Code;
  /** The DYN struct type index. */
  readonly dynT: number;
  /** i32: the receiver's kind. */
  readonly K: number;
  /** i32: a canonical array index. */
  readonly IDX: number;
  /** dyn: a member found. */
  readonly M: number;
  /** str: a message, a symbol's description, a function's name or a fresh string. */
  readonly MSG: number;
  /** A function's own-property table. */
  readonly FP: number;
  /** dyn: a member read from that table. */
  readonly RESULT: number;
}
