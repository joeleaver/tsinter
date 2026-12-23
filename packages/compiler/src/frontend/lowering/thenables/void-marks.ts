/* The marks of round L (void-retry.ts, SEMANTICS.md S083): a lowering with
 * void mode off that a second pass over the finished program adds stops to,
 * where a void call may have given a value the program reads as undefined.
 *
 * With void mode off a program is lowered as it was before void mode, and
 * nothing that judges the lowered program may see a difference. So lowering
 * only marks nodes, under symbols no walk over the program meets
 * (Object.keys leaves them out) and that a pass which rebuilds a node by
 * spreading it keeps. void-gave.ts reads the marks, void-gave-checks.ts
 * writes the checks, after the last pass that judges anything. */
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";

/** On a void call whose value the program uses; `cast`: under a cast. */
const USED = Symbol("a used void call");
/** On a statement that evaluates what a void function returns, where
 * exprStmt's `gives` would change what a promise adopts. */
const RETURNS = Symbol("a void function's returned value");
/** On an empty block, in front of the return of a null. */
const NULL = Symbol("a void function's returned null");
/** On a node void-gave-checks.ts rewrites, and how. */
const TASK = Symbol("a register's work");

/** What void-gave-checks.ts does at a node:
 *
 *   value     a call: stop where it gave something
 *   adopted   a call a promise adopts from: stop where it gave something
 *             that no promise adopts
 *   pass      a call whose result is the function's own: the register is
 *             cleared before it, and keeps what it gave
 *   nothing   another void expression whose result is the function's own
 *   receiver  an optional chain, whose call may not run: the register is
 *             cleared after its receiver
 *   result    a value the function returns: the register says if it is
 *             something
 *   returns   a statement that evaluates one and leaves the function */
export type Task = "value" | "adopted" | "pass" | "nothing" | "receiver" | "result" | "returns";

const get = (n: object, key: symbol): unknown => (n as Record<symbol, unknown>)[key];
function set<T extends object>(n: T, key: symbol, value: unknown): T {
  (n as Record<symbol, unknown>)[key] = value;
  return n;
}

export const markUsed = (e: IrExpr, cast: boolean): IrExpr => set(e, USED, { cast });
export const usedMark = (e: object): { cast: boolean } | undefined => get(e, USED) as { cast: boolean } | undefined;

export const markReturns = (s: IrStmt): IrStmt => set(s, RETURNS, true);
export const isReturns = (s: object): boolean => get(s, RETURNS) === true;

export const nullMarker = (loc: SrcLoc): IrStmt => set<IrStmt>({ kind: "block", body: [], loc }, NULL, true);
export const isNullMarker = (s: object | undefined): boolean => s !== undefined && get(s, NULL) === true;

/** The tasks of one lowering that no node has done yet. */
const open = new WeakMap<Lowerer, Set<number>>();
let ids = 0;

export function assign(L: Lowerer, n: object, task: Task): void {
  let tasks = open.get(L);
  if (tasks === undefined) open.set(L, (tasks = new Set()));
  // (A node has one task: a call that is checked and also gives its caller's
  // result is cleared for by the check.)
  done(L, n);
  const id = ids++;
  tasks.add(id);
  set(n, TASK, { task, id });
}
export const taskOf = (n: object): Task | undefined => (get(n, TASK) as { task: Task } | undefined)?.task;

/** Notes that the task of `n` is done (a node a pass copied: each copy). */
export function done(L: Lowerer, n: object): void {
  const mark = get(n, TASK) as { id: number } | undefined;
  if (mark !== undefined) open.get(L)?.delete(mark.id);
}
/** Whether a task's node was lost on the way. */
export const tasksLeft = (L: Lowerer): boolean => (open.get(L)?.size ?? 0) > 0;
export const hasTasks = (L: Lowerer): boolean => open.has(L);

/** `value`, which a void function returns, in a node of its own that keeps
 * the "result" task whatever a pass makes of `value`. */
export function resultOf(L: Lowerer, value: IrExpr): IrExpr {
  const held: IrExpr = { kind: "seqExpr", stmts: [], result: value, type: value.type, loc: value.loc };
  assign(L, held, "result");
  return held;
}
