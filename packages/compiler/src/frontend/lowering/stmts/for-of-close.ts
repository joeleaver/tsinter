/* IteratorClose for a for-of driven by the generator protocol
 * (lowerForOfGenerator), on every way out of the loop but exhaustion:
 *
 *   { let %gdone = false; let %forexit = 0;
 *     try { %for: while (true) { <next, done test, head, body> } }
 *     catch (e) { try { <close> } catch {}  throw e; }
 *     if (!%gdone) <close>
 *     if (%forexit === 1) continue outer;       // a labeled jump past the loop
 *     if (%forexit === 2) return %forret;       // a return in the body
 *   }
 *
 * The body notes a jump or a return in `%forexit` and breaks the loop, so
 * the close runs in one place, after the value of a `return` is computed.
 * A close that throws there replaces the jump or the return; the one in the
 * catch is quiet, as the thrown value wins. A next() that throws lands in
 * the catch too: its generator is finished (or running), so the close there
 * does nothing.
 *
 * A return stays in the body, and the close moves into the region's
 * `finally`, where a break cannot stand for it: inside a `finally`-bearing
 * try of the body; when it resolves an async function's promise with
 * another one; and in a generator whose body yields, as a `.return(v)`
 * arriving there runs `finally` blocks only.
 *
 * An async function or a generator is split into states around what
 * suspends, and around what a jump or a return crossing a `finally` leaves;
 * the rest runs as plain code, a third faster. So a loop that does not
 * suspend holds no such return or jump: the return leaves the inner loop
 * by a break, and what follows that loop goes on from there. */
import type { Lowerer } from "../lowerer.js";
import type { FnCtx } from "../fn-ctx.js";
import { BOOL, CAUGHT, F64, type IrExpr, type IrStmt, type SrcLoc, isUnitType } from "../../../ir/nodes.js";
import { anyNode, hasSuspension } from "../../../ir/suspension.js";
import { exitJumps, onExit } from "./dynamic-walk.js";

type Return = IrStmt & { kind: "return" };
type Exits = NonNullable<FnCtx["ctl"][number]["exits"]>;

const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });

/** A list of statements, and the one of them that is meant. */
interface Place {
  at: IrStmt[];
  stmt: IrStmt;
}

/** A return of the loop's body that can move past the loop. */
interface Found extends Place {
  stmt: Return;
  /** The outermost loop around it in the body that does not suspend. */
  inner: Place | null;
}

const LOOPS = new Set(["while", "doWhile", "for", "forOf"]);

/** The returns of `body` that can move, and whether one has to stay. */
function findReturns(body: IrStmt[]): { found: Found[]; stays: boolean } {
  const found: Found[] = [];
  const held = new Set<IrStmt | null>();
  const visit = (node: unknown, movable: boolean, inner: Place | null): void => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((el: unknown, i) => {
        const stmt = el as IrStmt | null;
        const at = node as IrStmt[];
        if (stmt?.kind !== "return") return visit(el, movable, inner ?? (stmt !== null && LOOPS.has(stmt.kind) && !hasSuspension(stmt) ? { at, stmt } : null));
        const before = at[i - 1];
        // (What a void call gave belongs to the return after it: void-results.ts.)
        const gave = before?.kind === "exprStmt" && before.gives === true && before.expr.type.kind === "void";
        if (movable && !gave && carries(stmt.value)) found.push({ stmt, at, inner });
        else held.add(inner?.stmt ?? null);
      });
      return;
    }
    const rec = node as Record<string, unknown>;
    const inside = movable && !("type" in rec) && !(rec["kind"] === "tryCatch" && rec["finallyBody"] !== null);
    for (const key of Object.keys(rec)) if (key !== "loc" && key !== "type") visit(rec[key], inside, inner);
  };
  visit(body, true, null);
  return { found: found.filter((f) => f.inner === null || !held.has(f.inner.stmt)), stays: held.size > 0 };
}

/** Can a local carry the returned `value` past the close? */
function carries(value: IrExpr | null): boolean {
  if (value === null || value.kind === "unitLit") return true;
  return value.type.kind !== "void" && !isUnitType(value.type) && !hasSuspension(value);
}

/** Has the function's code states (an async function's, a generator's)? */
const resumes = (L: Lowerer): boolean => L.ctx.isAsync === true || (L.ctx.generator ?? null) !== null;

const LITERALS = new Set(["unitLit", "numLit", "strLit", "boolLit"]);

/** Replaces the return by a break to `label` with the code `code`: its value
 * goes to a local, and the statement itself is then the one that returns it
 * (a return whose type is still being inferred is known by identity:
 * FnCtx.inferReturn). */
function moveReturn(L: Lowerer, { stmt, at }: Found, code: number, codeId: string, label: string, decls: IrStmt[]): void {
  const { loc } = stmt;
  const leave: IrStmt[] = [
    { kind: "assign", localId: codeId, value: num(code, loc), loc },
    { kind: "break", label, loc },
  ];
  const carry = (value: IrExpr): IrExpr => {
    const local = L.declareHiddenLocal("%forret", value.type);
    local.mutable = true;
    decls.push({ kind: "varDecl", localId: local.id, init: null, loc });
    leave.unshift({ kind: "assign", localId: local.id, value, loc });
    return { kind: "varRef", localId: local.id, type: value.type, loc };
  };
  at[at.indexOf(stmt)] = { kind: "block", body: leave, loc };
  const { value } = stmt;
  if (value === null || LITERALS.has(value.kind)) return;
  // An async function resolves its promise with a thenable or a dynamic
  // value by the form of what it returns: the form stays on the return.
  if (value.kind === "asyncDelegate") stmt.value = { ...value, executor: carry(value.executor) };
  else if (L.ctx.isAsync && (value.kind === "dynCheck" || value.kind === "jsExit")) stmt.value = { ...value, value: carry(value.value) };
  else stmt.value = carry(value);
}

/** After an inner loop: out of the closing one too when a return left it. */
function leaves(exits: Exits, loc: SrcLoc): IrStmt {
  const code: IrExpr = { kind: "varRef", localId: exits.codeId, type: F64, loc };
  return { kind: "if", cond: { kind: "bin", op: "!==", left: code, right: num(0, loc), type: BOOL, loc }, then: [{ kind: "break", label: exits.label, loc }], else_: null, loc };
}

/** Lowers a loop whose iterator `close` closes. `lowerLoop` gives the loop
 * over `body`, under the labels it gets; it sets `doneId` before its own
 * break at the end of the iteration. `binds` is what it runs before the body
 * to bind the loop's variables. `stepsDone`: `doneId` is also true while
 * next() runs, and a throw closes only when it is not. */
export function closingLoop(
  L: Lowerer,
  lowerBody: () => IrStmt[],
  labels: string[] | undefined,
  doneId: string,
  close: () => IrStmt,
  lowerLoop: (body: IrStmt[], labels: string[] | undefined) => IrStmt,
  binds: IrStmt[],
  loc: SrcLoc,
  stepsDone = false,
): IrStmt[] {
  const code = L.declareHiddenLocal("%forexit", F64);
  code.mutable = true;
  const exits: Exits = { codeId: code.id, label: `%for:${code.id}`, jumps: [] };
  L.ctx.ctl.push({ kind: "walk", exits });
  let body: IrStmt[];
  try {
    body = L.inCtl("loop", lowerBody, labels);
  } finally {
    L.ctx.ctl.pop();
  }
  const decls: IrStmt[] = [];
  const { found, stays } = findReturns(body);
  // `.return(v)` reaches a generator at its yields.
  const inFinally = stays || ((L.ctx.generator ?? null) !== null && anyNode([binds, body], (n) => n["kind"] === "yieldExpr"));
  const split = resumes(L) && (inFinally || hasSuspension([binds, body]));
  const after = exitJumps(L, exits, loc);
  let codes = after.length;
  const inners = new Map<IrStmt, { label: string; at: IrStmt[]; next: IrStmt[] }>();
  for (const f of found) {
    let inner = split && f.inner !== null ? inners.get(f.inner.stmt) : undefined;
    if (split && f.inner !== null && inner === undefined) {
      inner = { label: `${exits.label}.${inners.size}`, at: f.inner.at, next: [] };
      inners.set(f.inner.stmt, inner);
    }
    if (inFinally && inner === undefined) continue;
    const n = ++codes;
    moveReturn(L, f, n, exits.codeId, inner?.label ?? exits.label, decls);
    const leave = onExit(exits, n, [f.stmt], loc);
    if (inFinally) inner!.next.push(leave);
    else {
      after.push(leave);
      if (inner !== undefined) inner.next = [leaves(exits, loc)];
    }
  }
  for (const [stmt, { label, at, next }] of inners) at.splice(at.indexOf(stmt), 1, { kind: "block", labels: [label], body: [stmt], loc: stmt.loc }, ...next);
  if (codes > 0) decls.push({ kind: "varDecl", localId: code.id, init: num(0, loc), loc });
  const loop = lowerLoop(body, after.length > 0 ? [...(labels ?? []), exits.label] : labels);
  const done = (): IrExpr => ({ kind: "varRef", localId: doneId, type: BOOL, loc });
  const closeOpen = (): IrStmt => ({ kind: "if", cond: { kind: "unary", op: "!", operand: done(), type: BOOL, loc }, then: [close()], else_: null, loc });
  const caught = L.declareHiddenLocal("%forerr", CAUGHT);
  const region: IrStmt = {
    kind: "tryCatch",
    tryBody: [loop],
    catchBody: [
      { kind: "tryCatch", tryBody: [stepsDone ? closeOpen() : close()], catchBody: [], catchLocalId: null, finallyBody: null, loc },
      ...(inFinally ? [{ kind: "assign", localId: doneId, value: { kind: "boolLit", value: true, type: BOOL, loc }, loc } satisfies IrStmt] : []),
      { kind: "rethrow", localId: caught.id, loc },
    ],
    catchLocalId: caught.id,
    finallyBody: inFinally ? [closeOpen()] : null,
    loc,
  };
  return [...decls, region, ...(inFinally ? [] : [closeOpen()]), ...after];
}
