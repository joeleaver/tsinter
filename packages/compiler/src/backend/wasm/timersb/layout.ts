/* The field indices of %w.timer (timerT) and %w.immediate (immT),
 * Node's TIMEOUT_MAX, and the constant initializers of the timer
 * runtime's globals. */
import type { ByteWriter } from "../bytes.js";

/* timerT's fields. Deadline, seq and reffed are MUTABLE: a re-armed
 * interval and a refreshed one-shot are the SAME entry re-entering the
 * heap with a new deadline and a new seq (the C runtime copies a value
 * struct; here the identity is free and the closure never moves). */
export const T_DEADLINE = 0;
export const T_SEQ = 1;
export const T_CB = 2;
export const T_REPEAT = 3; // 0 = one-shot
export const T_ID = 4; // 0 = not clearable (statement-position setTimeout)
export const T_REFFED = 5;
export const T_DELAY = 6; // the original delay — refresh() re-arms to now + this

/* immT's fields: an intrusive FIFO node. `cb` is nulled by
 * clearImmediate, which is how a cleared entry stays in the list (ids and
 * order unchanged mid-phase) yet never fires and never answers a find. */
export const I_CB = 0;
export const I_ID = 1;
export const I_REFFED = 2;
export const I_NEXT = 3;

/** Node's TIMEOUT_MAX. */
export const TIMEOUT_MAX = 2147483647;

export function initI32(v: number): (w: ByteWriter) => void {
  return (w) => {
    w.u8(0x41);
    w.sleb(v);
  };
}

export function initF64(v: number): (w: ByteWriter) => void {
  return (w) => {
    w.u8(0x44);
    w.f64(v);
  };
}

export function initNull(typeIndex: number): (w: ByteWriter) => void {
  return (w) => {
    w.u8(0xd0);
    w.sleb(typeIndex);
  };
}
