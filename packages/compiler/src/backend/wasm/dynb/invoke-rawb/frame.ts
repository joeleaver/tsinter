/* The frame of %w.dyn.invoke:<method>'s body (invokeRaw, dynb/invoke-raw.ts): the method name,
 * the type refs, its Code, its locals and the shared closures. invokeRaw builds it once and
 * hands it to each step in invoke-rawb/ in turn, then sets the body from its Code. Passed
 * explicitly, never a module-level singleton. */
import type { Code } from "../../code.js";
import type { DynBuilder } from "../../dyn.js";
import { F64, I32, type ValType } from "../../module.js";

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

/** The declared locals of a body that uses invokeFrame, in its index order. */
export function invokeLocals(b: DynBuilder): ValType[] {
  return [
    I32, // K
    b.arrRef(), // A
    I32, // N
    I32, // I
    I32, // ARGC
    b.arrRef(), // OUT
    b.dynRef(), // E
    b.dynRef(), // R
    b.dynRef(), // CB
    b.deps.strRef(), // MSG
    b.deps.strRef(), // S
    F64, // F0
    F64, // F1
    b.dynRef(), // M
    I32, // J
    I32, // B
    b.arrRef(), // A2
    b.deps.strRef(), // R2S
  ];
}

/** The frame over `c`, a body with parameters (recv, args, what) and
 * invokeLocals. */
export function invokeFrame(b: DynBuilder, method: string, c: Code): InvokeFrame {
  const dynT = b.dynT();
  const vecT = b.deps.arrVec().struct;
  const concat = b.deps.concat();
  // One local frame for every method, so the indices below read the
  // same whichever arms a given name grows. Unused slots cost a
  // zero in the locals declaration and nothing at runtime.
  const K = 3;
  const A = 4;
  const N = 5;
  const I = 6;
  const ARGC = 7;
  const OUT = 8;
  const E = 9;
  const R = 10;
  const CB = 11;
  const MSG = 12;
  const S = 13;
  const F0 = 14;
  const F1 = 15;
  const M = 16;
  const J = 17;
  const B = 18;
  const A2 = 19;
  const R2S = 20;

  /** Argument `i` as JS sees it: the value, or `undefined` past the
   * end — C's `argc > i ? args[i] : scr_dyn_undefined()`. */
  const argAt = (i: number): void => {
    c.i32Const(i);
    c.localGet(ARGC);
    c.i32LtU();
    c.ifResult(b.dynRef());
    b.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(i), "arg");
    c.else_();
    c.globalGet(b.undefinedGlobal());
    c.end();
  };
  /** Bail out of a sub-helper that may have thrown. */
  const bailIfPending = (): void => {
    c.globalGet(b.deps.excKind());
    c.ifVoid();
    c.refNull(dynT);
    c.return_();
    c.end();
  };
  /** Node's is-not-a-function, then the null result. */
  const throwNotFn = (): void => {
    c.localGet(2);
    c.call(b.notFn());
    c.refNull(dynT);
  };
  /** The LOUD fence for a name that IS on this prototype but has no
   * implementation here — `dyn_throw_unsupported`, a plain Error so
   * a `catch (e) { e instanceof TypeError }` handler does not
   * mistake a missing feature for a type error. */
  const throwUnsupported = (proto: string): void => {
    b.deps.fence(c, (x) =>
      b.deps.lit(x, `'${proto}.prototype.${method}' on a dynamic value is not supported yet`));
    c.refNull(dynT);
  };
  /** `local = payload vector`, then `N = its length`. */
  const loadArr = (): void => {
    b.arrPayload(c, (x) => x.localGet(0));
    c.localSet(A);
    b.arrLen(c, (x) => x.localGet(A));
    c.localSet(N);
  };
  /** A counted forward loop `for (I = from; I < limitPush(); I++)`. */
  const forLoop = (pushLimit: () => void, body: () => void): void => {
    c.block();
    c.loop();
    c.localGet(I);
    pushLimit();
    c.i32GeU();
    c.brIf(1);
    body();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
  };
  return {
    method, dynT, vecT, concat, c, K, A, N, I, ARGC, OUT, E, R, CB, MSG, S, F0, F1, M, J, B, A2, R2S, argAt,
    bailIfPending, throwNotFn, throwUnsupported, loadArr, forLoop,
  };
}
