/* Round L (void-retry.ts): what of the lowered program has to say, or ask,
 * whether a void function gave something (SEMANTICS.md S083).
 *
 * The program is lowered with void mode off, so a used void call's value is
 * undefined, whatever the function returned. A second register beside
 * void-results.ts's, one bool, says whether that is true:
 *
 *   a void function   writes `%gave` right before each of its returns
 *   a used call       reads it right after: the program stops by name where
 *                     the function gave something
 *
 * No call is checked whose value nothing reads (void-unread.ts), or whose
 * value a field, an element or a union with other members holds: void mode
 * reads undefined there too (void-kept.ts keptDrop, #806). A value cast to
 * `undefined` is checked there all the same: lost-void.ts cannot see that a
 * promise may adopt it. One in a variable a promise adopts from is checked
 * for what the promise does not adopt.
 *
 * This pass runs before void-results.ts, which moves the calls and returns,
 * and changes nothing a later pass judges: it marks nodes (void-marks.ts),
 * and adds statements that only write the bool. void-gave-checks.ts does the
 * rest, at the end. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrFunction, type IrStmt, type IrType, isUnitType, type SrcLoc, typeEquals } from "../../../ir/nodes.js";
import { givenType } from "./given-value.js";
import { assign, hasTasks, isNullMarker, isReturns, usedMark } from "./void-marks.js";
import { demandedCalls } from "./void-unread.js";
import { isDynamic, tails, voidReach } from "./void-results.js";
import { eachNode } from "./settle-points.js";

/** The register: whether the void function that returned last gave
 * something other than undefined. */
export const GAVE = "%g.%gave";

export const setGave = (value: boolean, loc: SrcLoc): IrStmt => ({ kind: "assign", localId: GAVE, value: { kind: "boolLit", value, type: BOOL, loc }, loc });
export const readGave = (loc: SrcLoc): IrExpr => ({ kind: "varRef", localId: GAVE, type: BOOL, loc });

/** Where a value goes, as far as a check asks:
 *
 *   read     whoever has it may look at it
 *   binding  a variable, a parameter or a result
 *   place    a field or an element, or a binding of a union with members
 *            besides undefined
 *   given    a union that holds what a promise adopts
 *   adopted  a promise, or the caller of a void function */
type Goes = "read" | "binding" | "place" | "given" | "adopted";

type Checked = { call: IrExpr; as: "value" | "adopted" };

/** The used void calls of `fn` that may have to be checked, into `found`. */
function usedCalls(L: Lowerer, fn: IrFunction, found: Map<IrExpr, Checked["as"]>): void {
  const seen = new Set<object>();
  const given = givenType(L);
  const passesOn = fn.returnType.kind === "void" && fn.generator === undefined;
  const other = (t: IrType): boolean => t.kind === "union" && !typeEquals(t, given) && (L.unions.get(t.unionId)?.arms ?? []).some((a) => !isUnitType(a));
  const expr = (e: IrExpr, goes: Goes): void => {
    if (seen.has(e)) return;
    seen.add(e);
    const used = usedMark(e);
    if (used !== undefined && goes !== "adopted" && (goes !== "place" || used.cast)) {
      tails(e, (call) => found.set(call, goes === "given" ? "adopted" : "value"));
    }
    switch (e.kind) {
      case "unionWrap": {
        const wide = other(e.type) && goes === "binding" ? "place" : goes;
        return expr(e.value, wide !== "place" && e.given === true ? "given" : wide);
      }
      case "seqExpr":
        // (A void call before a constant that stands for its value.)
        e.stmts.forEach((s, i) => {
          if (s.kind === "exprStmt" && s.expr.type.kind === "void") expr(s.expr, e.awaitsGiven === true && i === 0 ? "adopted" : goes);
          else stmt(s);
        });
        return expr(e.result, goes);
      case "ternary":
        expr(e.cond, "read");
        expr(e.then, goes);
        return expr(e.else_, goes);
      case "optChain":
        expr(e.receiver, "read");
        return expr(e.body, goes);
      case "recordLit":
        return e.fields.forEach((f) => expr(f.value, "place"));
      case "arrayLit":
        return e.elems.forEach((el, i) => expr(el, e.spreads?.includes(i) === true ? "read" : "place"));
      case "arrIntrinsic":
        expr(e.receiver, "read");
        return e.args.forEach((a) => expr(a, e.method === "push" ? "place" : "read"));
      case "assignExpr":
        return expr(e.value, "binding");
      case "call":
      case "new":
      case "virtualCall":
        return e.args.forEach((a) => expr(a, "binding"));
      case "callValue":
        expr(e.callee, "read");
        return e.args.forEach((a) => expr(a, "binding"));
      default:
        return children(e);
    }
  };
  const stmt = (s: IrStmt): void => {
    if (seen.has(s)) return;
    seen.add(s);
    switch (s.kind) {
      case "varDecl":
      case "assign":
        // (A variable of the compiler's own holds a value for an operator.)
        if ((s.kind === "varDecl" ? s.init : s.value) !== null) expr((s.kind === "varDecl" ? s.init : s.value)!, s.localId.startsWith("%") && !s.localId.startsWith("%g.") ? "read" : "binding");
        return;
      case "return":
        // (A void function hands it to its caller, which is checked.)
        if (s.value !== null) expr(s.value, passesOn ? "adopted" : "binding");
        return;
      case "exprStmt":
        return expr(s.expr, s.gives !== true ? "read" : passesOn ? "adopted" : "given");
      case "fieldSet":
      case "recordSet":
      case "arraySet":
        expr(s.kind === "arraySet" ? s.arr : s.obj, "read");
        if (s.kind === "arraySet") expr(s.index, "read");
        return expr(s.value, "place");
      default:
        return children(s);
    }
  };
  const children = (n: unknown): void => {
    for (const [key, child] of Object.entries(n as object)) if (key !== "type" && key !== "loc") any(child);
  };
  const any = (n: unknown): void => {
    if (typeof n !== "object" || n === null) return;
    if (Array.isArray(n)) return n.forEach(any);
    if (!("kind" in n)) return children(n);
    if ("type" in n) expr(n as IrExpr, "read");
    else stmt(n as IrStmt);
  };
  fn.body.forEach(stmt);
}

/** The void calls inside a function that hands a void function to dynamic
 * code (`const g: () => unknown = f`): the result is read there. */
function intoDynamic(fn: IrFunction, found: Map<IrExpr, Checked["as"]>): void {
  if (fn.async === true || !isDynamic(fn.returnType)) return;
  eachNode(fn.body, (n) => {
    const s = n as unknown as IrStmt;
    if (s.kind === "exprStmt" && s.gives === true && s.expr.type.kind === "void") tails(s.expr, (call) => found.set(call, "adopted"));
  });
}

/** Marks what the void expression `e`, the result of a void function,
 * needs for the register to say what it gave. */
function passes(L: Lowerer, e: IrExpr): void {
  switch (e.kind) {
    case "call":
    case "callValue":
    case "virtualCall":
      return assign(L, e, "pass");
    case "ternary":
      passes(L, e.then);
      return passes(L, e.else_);
    case "optChain":
      assign(L, e, "receiver");
      return passes(L, e.body);
    case "seqExpr":
      return passes(L, e.result);
    default:
      return assign(L, e, "nothing");
  }
}

const leaves = (s: IrStmt | undefined): boolean =>
  s !== undefined && (s.kind === "return" || s.kind === "throw" || s.kind === "runtimeFence" || isReturns(s) || (s.kind === "exprStmt" && s.gives === true));

/** Makes the void function `fn` write the register at each of its returns. */
function writes(L: Lowerer, fn: IrFunction): void {
  let saves = 0;
  const list = (stmts: IrStmt[]): void => {
    for (let i = 0; i < stmts.length; i++) {
      const s = stmts[i]!;
      if (isNullMarker(s)) {
        const next = stmts[i + 1];
        const ends = next?.kind === "return" ? [] : [{ kind: "return", value: null, loc: s.loc } satisfies IrStmt];
        stmts.splice(i, 1, setGave(true, s.loc), ...ends);
        i++;
        continue;
      }
      if (isReturns(s) || (s.kind === "exprStmt" && s.gives === true)) {
        const value = (s as IrStmt & { kind: "exprStmt" }).expr;
        if (value.type.kind === "void") passes(L, value);
        assign(L, s, "returns");
        // (The return that ends the statement's work.)
        if (stmts[i + 1]?.kind === "return") i++;
        continue;
      }
      if (s.kind === "return") {
        if (s.value !== null) passes(L, s.value);
        else stmts.splice(i++, 0, setGave(false, s.loc));
        continue;
      }
      if (s.kind === "tryCatch" && s.finallyBody !== null) {
        // The finally runs after a return wrote the register.
        const id = `%gave.saved${saves++}`;
        fn.locals.push({ id, name: id, type: BOOL, mutable: true });
        inside(s);
        s.finallyBody = [
          { kind: "varDecl", localId: id, init: readGave(s.loc), loc: s.loc },
          ...s.finallyBody,
          { kind: "assign", localId: GAVE, value: { kind: "varRef", localId: id, type: BOOL, loc: s.loc }, loc: s.loc },
        ];
        continue;
      }
      inside(s);
    }
  };
  /** The statement lists in the statement `s` (no expression returns). */
  const inside = (n: object): void => {
    for (const [key, child] of Object.entries(n)) {
      if (key === "loc" || key === "type" || typeof child !== "object" || child === null) continue;
      if (Array.isArray(child) && child.length > 0 && child.every(isStmt)) list(child as IrStmt[]);
      else if (Array.isArray(child)) child.forEach((c) => typeof c === "object" && c !== null && !("type" in c) && inside(c));
      else if (!("type" in child)) inside(child);
    }
  };
  const last = fn.body.at(-1);
  const falls = !leaves(last) && !isNullMarker(last);
  list(fn.body);
  if (falls) fn.body.push(setGave(false, fn.loc));
}

const isStmt = (n: unknown): boolean => typeof n === "object" && n !== null && "kind" in n && !("type" in n) && "loc" in n;

/** Marks `functions`, the whole program lowered with void mode off, for the
 * checks. Nothing is marked where no call that is checked can reach a
 * function that gives something. */
export function noteGave(L: Lowerer, functions: readonly IrFunction[]): void {
  if (!L.voidMarks) return;
  const used = new Map<IrExpr, Checked["as"]>();
  for (const fn of functions) {
    usedCalls(L, fn, used);
    intoDynamic(fn, used);
  }
  if (used.size === 0) return;
  const calls = demandedCalls(L, functions, used);
  if (calls.length === 0) return;
  const { reached, gives } = voidReach(L, functions, true).reach(calls);
  if (!gives) return;
  L.globalsList.push({ id: GAVE, name: GAVE.slice(3), type: BOOL, mutable: true });
  for (const fn of reached) writes(L, fn);
  // (A call can be both: a checked one is cleared for all the same.)
  for (const call of calls) assign(L, call, used.get(call)!);
}

/** Whether `noteGave` found something to check. */
export const checksGave = (L: Lowerer): boolean => L.voidMarks && hasTasks(L);
