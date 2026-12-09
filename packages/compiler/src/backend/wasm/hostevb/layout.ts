/* The field indices of the host-event structs: a signal listener entry
 * and a signal's state, an FSWatcher, stdin's flowing tri-state, a
 * 'data' / 'end' list entry and a readline Interface, and the eq
 * heap type. */
import type { ValType } from "../module.js";

/* A signal listener entry. */
export const E_CB = 0; // the listener closure (identity for off)
export const E_ONCE = 1; // i32
export const E_FIRED = 2; // i32, mutable: onceWrapper's fired flag

/* A signal's state. */
export const SG_HANDLE = 0; // i32: the host subscription, 0 = none
export const SG_N = 1; // i32: live listener count
export const SG_LIST = 2; // the listener array (grown by copy)

/* An FSWatcher. */
export const W_HANDLE = 0; // i32: the host watch, 0 once closed
export const W_CB = 1; // the listener (eq: either shape), null without one
export const W_SHAPE = 2; // i32: 0 none, 1 () => void, 2 (eventType: string) => void

/* flowing's tri-state (Readable's readableFlowing). */
export const FLOW_NULL = 0;
export const FLOW_ON = 1;
export const FLOW_OFF = 2;

/* A stdin 'data' / 'end' list entry: the program's listener (cb) or an
 * interface's own (rl), never both. */
export const D_CB = 0;
export const D_RL = 1;
export const D_ONCE = 2;
export const D_FIRED = 3;

/* A readline Interface. */
export const R_CLOSED = 0; // i32
export const R_PAUSED = 1; // i32: the interface paused its input (close)
export const R_PROMPT = 2; // string
export const R_OLD = 3; // string: kOldPrompt
export const R_QCB = 4; // eq: the pending question's callback, null when none
export const R_QSHAPE = 5; // i32: 1 () => void, 2 (answer: string) => void
export const R_LINE = 6; // string | null: kLine_buffer
export const R_SAWCR = 7; // i32: kSawReturnAt != 0
export const R_DEC = 8; // f64: the utf8 StringDecoder's packed pending bytes
export const R_CLOSEL = 9; // the 'close' listeners
export const R_CLOSEN = 10; // i32
export const R_HASOUT = 11; // i32: createInterface named an output stream
export const R_DELAY = 12; // f64: the effective crlfDelay, ms
export const R_SAWAT = 13; // f64: kSawReturnAt's time (meaningful while R_SAWCR)

/** The abstract `eq` heap type (process.ts's REF_EQ). */
export const EQ_HEAP = -0x13;
export const REF_EQ: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };
