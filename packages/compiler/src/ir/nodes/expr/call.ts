/* Calls, closures, generators, await and promises: the IrExpr members from
 * "call" to "promiseWithResolvers". One family of the IrExpr union
 * (../expr.ts), which is the union of its families, each a contiguous run of
 * the members in their original order. Internal: the ir barrel does not
 * re-export this module, so the family's name is not part of the public `ir`
 * namespace. */
import type { IrType, SrcLoc } from "../types.js";
import type { IrExpr } from "../expr.js";

export type IrExprCall =
  /** Call of a user function declared in this module, by name. */
  /** `keepThis`: callValue's flag of that name (an async body's start). */
  | { kind: "call"; callee: string; args: IrExpr[]; type: IrType; keepThis?: true; loc: SrcLoc }
  /** Library mode (WasmGC): a call of a host import, `module`.`name`, one
   * of IrModule.wasmLib.imports. The arguments are TS values in the IR
   * types of the import's classes (wasmLibClassType); the backend applies
   * the boundary conversions (checked where SEMANTICS.md S143 says). */
  | { kind: "hostCall"; module: string; name: string; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** Closure creation: a function value over `fnName` (a module function),
   * capturing the listed boxed locals of the CREATING function (localIds,
   * in the callee's captures[] order). The result is owned (+1); the closure
   * itself retains each captured box. A reference to a top-level declared
   * function lowers to a zero-capture closure — backends must intern that
   * case so `f === f` is true (JS function identity).
   *
   * BOARD #89: `identityOriginal`, when present, names ONE entry of
   * `captures` (func-typed) whose VALUE is what this closure's reference
   * identity should transparently answer as at every func-identity site
   * (bin ===/!==, assert.refEqFn, deepStrictEqual's func case, and the
   * EventEmitter off()/listenerCount() family) — funcCoerceAdapter's own
   * wrapper (lowerer.ts's `funcCoerceAdapter`) sets this to its sole
   * capture unconditionally, since every one of its dispositions
   * (param coercion, return coercion, stranded/trap-only) closes over
   * EXACTLY the wrapped original and nothing else. CALLING is completely
   * unaffected — this field changes NOTHING about how the closure is
   * built or invoked (see each backend's own consumer for why: wasm
   * REGISTERS the already-built env struct into the universal-unwrap
   * cascade rather than minting a different struct; C/LLVM populate a
   * new field alongside, never replacing, the ordinary construction). */
  | { kind: "closure"; fnName: string; captures: string[]; identityOriginal?: string; type: IrType; loc: SrcLoc }
  /** Indirect call of a func-typed value. Args follow `call`'s convention
   * (callee owns its params, callers pass +1). The callee expression is an
   * ordinary owned temp, released at statement end. */
  /** `keepThis`: a lowering-internal call (an async body's resume kick) that
   * runs inside its caller's receiver bracket, so the emitter does not run
   * it with `this` undefined as it does every other call through a value. */
  | { kind: "callValue"; callee: IrExpr; args: IrExpr[]; type: IrType; keepThis?: true; loc: SrcLoc }
  /** The currently-executing closure, as a value (+1). Valid only inside a
   * lifted function. Exists so a named nested function can recurse on itself
   * WITHOUT capturing its own binding — a box holding its own closure would
   * be a reference cycle, which naive RC can never free. */
  | { kind: "selfRef"; type: IrType; loc: SrcLoc }
  /** `yield e` — only inside generator functions (validated). Stores the
   * operand in the generator's out-slot (moved in, typed `yieldT`; null =
   * `yield;`, the undefined arm — the frontend guarantees yieldT admits
   * it) and switches back to the resumer; the expression's value is the
   * NEXT `.next(v)` argument (typed `nextT`, +1 for refcounted kinds).
   * MAY-THROW SEED: a consumer `.throw(e)` surfaces here as the pending
   * exception (catchable by the body's own try/catch), and `.return(v)`
   * as the GENRET sentinel — pending like an exception, it unwinds
   * through finally blocks but must NOT be taken by catch handlers
   * (backends emit a sentinel re-unwind prologue at catch entry inside
   * generator bodies; scr_exc_genret_pending answers it). */
  | { kind: "yieldExpr"; value: IrExpr | null; type: IrType; loc: SrcLoc }
  /** One consumer resume of a generator: `g.next(arg)`, `g.return(arg)`,
   * `g.throw(arg)`, and the for-of/yield* desugars. `gen` is a borrowed
   * generator-typed temp. `arg` is the sent value (moves in): next's
   * TNext (null = valueless resume — only when nextT is the undefined
   * unit or dyn), return's TReturn (null = `.return()`, the undefined
   * done-value), throw's payload (any throwable type — the throw
   * statement's operand contract). Result is the interned IteratorResult
   * record `{ done: bool, value: V }` (+1) where V is the canonical union
   * of yieldT, retT (when it carries a value), and undefined — collapsed
   * when one member survives. Semantics per mode on an UNSTARTED /
   * SUSPENDED / DONE generator: next runs the body to its next
   * suspension or completion / return completes without running the body
   * unless suspended (then the GENRET unwind runs finallys; a finally
   * yield answers done:false and parks the return value) / throw on a
   * non-suspended generator marks it done and re-throws at the call site.
   * MAY-THROW SEED: a body exception (or the injected throw) propagates
   * into the caller synchronously. */
  /** `lift`: a throw-mode argument's lifter, as on the `throw` statement. */
  | { kind: "genResume"; mode: "next" | "return" | "throw"; gen: IrExpr; arg: IrExpr | null; lift?: string; type: IrType; loc: SrcLoc }
  /** Await a promise: parks the current fiber until it settles; a rejected
   * promise re-throws into the awaiter (may-throw seed). Result is the
   * promise's inner value (+1 for refcounted kinds). Only inside async fns. */
  | { kind: "awaitExpr"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Await of a promise-or-absent union (`Promise<T> | undefined`, the
   * mapped `Promise<T> | void`): `value` is a union whose arm `promiseTag`
   * is a promise and whose other arms are all units. The promise arm awaits
   * like awaitExpr (parks, re-throws rejections — may-throw seed); a unit
   * arm takes exactly ONE microtask hop (JS: await of a non-thenable) and
   * yields itself. `type` is void when the promise's inner is void and the
   * only unit arm is undefined; otherwise the interned union of the inner
   * type and the unit arms (+1). Only inside async fns. */
  | { kind: "awaitUnionExpr"; value: IrExpr; promiseTag: number; type: IrType; loc: SrcLoc }
  /** `new Promise<T>((resolve) => ...)`: creates a pending promise and runs
   * the executor synchronously with a resolve closure; an executor throw
   * rejects the promise (JS-exact). Result +1. */
  | { kind: "newPromise"; executor: IrExpr; type: IrType; loc: SrcLoc }
  /** The value of a `return` in an async function whose own promise is
   * RESOLVED WITH something only a `then` call can settle (a hand-written
   * thenable): the executor gets the resolve and reject closures of the
   * function's own promise, newPromise's contract over a promise that
   * already exists, and the function ends without settling it. Only as a
   * `return`'s whole value; the finally blocks around it run first, and one
   * that throws replaces it. `type` is the function's return
   * type; no value is ever produced. */
  | { kind: "asyncDelegate"; executor: IrExpr; type: IrType; loc: SrcLoc }
  /** `Promise.withResolvers<T>()`: a pending promise plus its runtime
   * resolve/reject closures (the newPromise pieces without an executor),
   * assembled into the record `{ promise, resolve, reject }` — `type` is
   * that record; the shape's promise field carries T, resolve is
   * (T) => void (() => void for void T), reject is (%Error) => void.
   * Result +1; never throws. */
  | { kind: "promiseWithResolvers"; type: IrType; loc: SrcLoc };
