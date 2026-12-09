/* The internal closures' environment: its field indices and the
 * shapes of its fields and values. */
import type { X } from "../asm.js";

/* The internal-closure environment's fields (one layout per closure
 * pair: the function, four refs and two numbers). */
export const T_A = 1;
export const T_B = 2;
export const T_C = 3;
export const T_D = 4;
export const T_N = 5;
export const T_X = 6;

export type Env = { a: number; b: number; c: number; d: number; n: number; x: number };
export type Parts = { a?: X; b?: X; c?: X; d?: X; n?: X; x?: X };
