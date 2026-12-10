/* The layout of dgram.ts's structs: eqref, the $udp socket's field
 * indices, its listener lists (UList, DGRAM_LISTS), and the closure
 * environment's fields (Env). */
import type { ValType } from "../module.js";

export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/* ── $udp fields ─────────────────────────────────────────────────────── */
export const U_H = 0; // i32: the host handle (0 = none: unbound, or closed)
export const U_BIND = 1; // i32: bindState (0 unbound, 1 binding, 2 bound)
export const U_CONN = 2; // i32: connectState (0 disconnected, 1 connecting, 2 connected)
export const U_REUSE = 3; // i32: reuseAddr
export const U_UNREF = 4; // i32
export const U_RECV = 5; // i32: receiving
export const U_CLOSED = 6; // i32: state.handle === null
export const U_LADDR = 7; // string: getsockname's address
export const U_LPORT = 8; // i32
export const U_QUEUE = 9; // eqref array: state.queue (void closures)
export const U_QN = 10; // i32
export const U_QSET = 11; // i32: state.queue !== undefined
export const U_LSUCC = 12; // eqref: onListenSuccess (a 'listening' listener)
export const U_LMSG = 13;
export const U_LERR = 15;
export const U_LLISTEN = 17;
export const U_LCLOSE = 19;
export const U_LCONNECT = 21;

/** A dgram listener list. */
export interface UList {
  arr: number;
  arg: "void" | "err" | "msg";
}

export const DGRAM_LISTS = {
  MESSAGE: { arr: U_LMSG, arg: "msg" } as UList,
  ERROR: { arr: U_LERR, arg: "err" } as UList,
  LISTENING: { arr: U_LLISTEN, arg: "void" } as UList,
  CLOSE: { arr: U_LCLOSE, arg: "void" } as UList,
  CONNECT: { arr: U_LCONNECT, arg: "void" } as UList,
};

/* closure environment fields */
export const E_A = 1;
export const E_B = 2;
export const E_C = 3;
export const E_N = 4;
export const E_X = 5;
export type Env = { a: number; b: number; cc: number; n: number; x: number };
