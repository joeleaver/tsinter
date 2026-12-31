/* Calls, closures, generators, await and promises: the IrExpr members from
 * "call" to "promiseWithResolvers". One family of the IrExpr union
 * (../expr.ts), which is the union of its families, each a contiguous run of
 * the members in their original order. Internal: the ir barrel does not
 * re-export this module, so the family's name is not part of the public `ir`
 * namespace. */
import type { IrType, SrcLoc } from "../types.js";
import type { IrExpr } from "../expr.js";
import type { IrStmt } from "../stmts.js";

export type IrExprCall =
  /** Call of a user function declared in this module, by name. */
  /** `keepThis`: callValue's flag of that name (an async body's start).
   * `known`: a varRef's flag of that name, on a deferred field's read and on
   * the call of a generator function, which always answers a generator.
   * `phantom`: the call answers the read of a phantom field (GH #1166,
   * frontend/lowering/exprs/phantom-read.ts), which is declared as these
   * types, or as one that has no representation; or it gives the left side of
   * an `&&` with such a read in it the type named here. No emitter looks at
   * it. */
  | { kind: "call"; callee: string; args: IrExpr[]; type: IrType; keepThis?: true; known?: true; phantom?: { declared: readonly IrType[] | "no type" }; loc: SrcLoc }
  /** Library mode (WasmGC): a call of a host import, `module`.`name`, one
   * of IrModule.wasmLib.imports. The arguments are TS values in the IR
   * types of the import's classes (wasmLibClassType); the backend applies
   * the boundary conversions (checked where SEMANTICS.md S143 says).
   * `bytesKind`: the import's list<u8> result is declared a Buffer. */
  | { kind: "hostCall"; module: string; name: string; args: IrExpr[]; bytesKind?: "Buffer"; type: IrType; loc: SrcLoc }
  /** Closure creation: a function value over `fnName` (a module function),
   * capturing the listed boxed locals of the CREATING function (localIds,
   * in the callee's captures[] order). The result is owned (+1); the closure
   * itself retains each captured box. A reference to a top-level declared
   * function lowers to a zero-capture closure — backends must intern that
   * case so `f === f` is true (JS function identity).
   * A closure over a compiler adapter (the target's `adapterOf`) has the
   * identity of the function it wraps. */
  | { kind: "closure"; fnName: string; captures: string[]; type: IrType; loc: SrcLoc }
  /** The captured variable `index` of `closure`, read from outside. The
   * closure's type is a closed slot's (`sole`), so it was made over the one
   * function with that mark, `fnName`. A kept member's closure holds its
   * instances this way (frontend/lowering/calls/kept-member.ts). */
  | { kind: "closureCapture"; closure: IrExpr; fnName: string; index: number; type: IrType; loc: SrcLoc }
  /** Indirect call of a func-typed value. Args follow `call`'s convention
   * (callee owns its params, callers pass +1). The callee expression is an
   * ordinary owned temp, released at statement end. */
  /** `keepThis`: a lowering-internal call (an async body's resume kick) that
   * runs inside its caller's receiver bracket, so the emitter does not run
   * it with `this` undefined as it does every other call through a value.
   * `complete`: JavaScript passes the function nothing beyond `args`. Set on
   * the calls the program writes (one with an argument the function's type
   * has no place for is refused) and on the lowering's own where that holds.
   * Without it an argument may have been left out, as `forEach` leaves one
   * out for a function without parameters. Read only in a module with
   * IrModule.checksVoid: there an unmarked call of a `Promise<void>`'s
   * `resolve` ends the program (SEMANTICS.md S172), so forgetting the mark
   * is loud, and setting it wrongly is a silent wrong answer. */
  | { kind: "callValue"; callee: IrExpr; args: IrExpr[]; complete?: true; type: IrType; keepThis?: true; loc: SrcLoc }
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
  /** `lift`: a throw-mode argument's lifter, as on the `throw` statement.
   * `dropRead`: a `.next()`/`.return()`/`.throw()` the program wrote on a
   * generator whose return channel is VOID while some body of its type
   * returns a value anyway (GH #677: `Generator<number>` defaults TReturn
   * to any). Such a body parks the value on its own generator object
   * (the `return` statement's `park`); a resume that finishes the
   * generator answers with it — `valueT` is the result record's value
   * type, a dynamic value is checked into it (S009), and `fence` is the
   * named stop for a value no arm of `valueT` carries. `gen` is then a
   * plain local read, so the backend may read it twice. The internal
   * drivers (for-of, spread, `yield*`) leave this unset: they never read
   * a done result's value, as Node's do not. */
  | { kind: "genResume"; mode: "next" | "return" | "throw"; gen: IrExpr; arg: IrExpr | null; lift?: string; dropRead?: { valueT: IrType; fence: IrStmt & { kind: "runtimeFence" } }; type: IrType; loc: SrcLoc }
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
