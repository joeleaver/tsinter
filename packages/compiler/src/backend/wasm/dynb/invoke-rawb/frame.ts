/* The frame of %w.dyn.invoke:<method>'s body (invokeRaw, dynb/invoke-raw.ts): the method name,
 * the type refs, its Code, its locals and the shared closures. invokeRaw builds it once and
 * hands it to each step in invoke-rawb/ in turn, then sets the body from its Code. Passed
 * explicitly, never a module-level singleton. */
import type { Code } from "../../code.js";

/** The shared state of invokeRaw's step emitters. Parameters: recv = 0, args = 1, what = 2;
 * the declared locals follow in setBody's order. */
export interface InvokeFrame {
  /** The method NAME this body serves (one body per name). */
  readonly method: string;
  /** The dyn box's struct type index. */
  readonly dynT: number;
  /** The array payload vector's struct type index. */
  readonly vecT: number;
  /** The string concat function's index. */
  readonly concat: number;
  /** The body under construction. */
  readonly c: Code;
  /** i32 local 3: the receiver's kind. */
  readonly K: number;
  /** arr local 4: the receiver's payload vector. */
  readonly A: number;
  /** i32 local 5: its length. */
  readonly N: number;
  /** i32 local 6: the loop index. */
  readonly I: number;
  /** i32 local 7: the argument count. */
  readonly ARGC: number;
  /** arr local 8: a result vector. */
  readonly OUT: number;
  /** dyn local 9: one element. */
  readonly E: number;
  /** dyn local 10: a result. */
  readonly R: number;
  /** dyn local 11: a callback argument. */
  readonly CB: number;
  /** str local 12: a message. */
  readonly MSG: number;
  /** str local 13: a string operand. */
  readonly S: number;
  /** f64 local 14. */
  readonly F0: number;
  /** f64 local 15. */
  readonly F1: number;
  /** dyn local 16: a member found. */
  readonly M: number;
  /** i32 local 17: a second index. */
  readonly J: number;
  /** i32 local 18: a flag. */
  readonly B: number;
  /** arr local 19: a second vector. */
  readonly A2: number;
  /** str local 20: a second string. */
  readonly R2S: number;
  /** Argument `i` as JS sees it: the value, or `undefined` past the end. */
  readonly argAt: (i: number) => void;
  /** Returns null when a sub-helper left an exception pending. */
  readonly bailIfPending: () => void;
  /** Node's is-not-a-function, then the null result. */
  readonly throwNotFn: () => void;
  /** The loud fence for a name on `proto` with no implementation here. */
  readonly throwUnsupported: (proto: string) => void;
  /** A := the receiver's payload vector, then N := its length. */
  readonly loadArr: () => void;
  /** A counted forward loop over I. */
  readonly forLoop: (pushLimit: () => void, body: () => void) => void;
}

/** Object.prototype's call and its names (obj-proto.ts). */
export interface ObjProtoForms {
  /** Board #191: Object.prototype's `method` over receiver 0, leaving the dyn result. */
  readonly objProtoCall: () => void;
  /** Whether `method` is an Object.prototype name (OBJPROTO_METHODS). */
  readonly objProto: boolean;
}

/** The frame of the steps after objProtoForms that read it. */
export interface InvokeProtoFrame extends InvokeFrame, ObjProtoForms {}
