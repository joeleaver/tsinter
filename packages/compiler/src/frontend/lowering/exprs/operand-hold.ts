/* Which operand a lowering may read LATER than Node evaluates it, and the
 * hidden local that holds any other. Node evaluates a call's receiver and
 * arguments once each, in order, and only then calls. A lowering that puts
 * a check, or anything else, between an operand's place and its use reads
 * the operand again after the later ones ran, and one of those may have
 * written it: `k.emit(n, ((n = 'a'), 1))` emits the name `n` held before
 * the assignment (GH #839).
 *
 * droppableStatic is not that test. It says an evaluation is unobservable,
 * so it may be dropped; `n` is droppable whatever writes it next. Ask
 * readableLater here instead, or let holdOperands do the whole list.
 *
 * A tuple's length is one of the values that may change: whether an array
 * can resize the tuple is not known yet (tuple-length.ts). readableLater
 * refuses it, and readLater holds it in a local that goes away again
 * where the length turns out to be a constant. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { bindingNeverReassigned } from "../calls/nullish-bindings.js";
import { THIS_BINDING } from "../fn-ctx.js";
import { holdLengths, readsLength } from "../tuple-length.js";
import { droppableStatic, mayRunCode, pureReemittable } from "./operands.js";
import { afterStmts, testedNow } from "./carried-tests.js";

/** May `e`, already lowered, be read after Node's place for it, with no
 * hidden local? Only where evaluating it has no effect (droppableStatic)
 * and nothing can change its value in between:
 *   - it reads only constants and bindings that keep one value
 *     (fixedValue); or
 *   - `later`, everything the program evaluates between the two places,
 *     has no effect. Pass it only when that list is complete; without it
 *     anything may run in between.
 * An operand this refuses goes into a hidden local at its own place. */
export function readableLater(L: Lowerer, e: IrExpr, later?: readonly IrExpr[]): boolean {
  return droppableStatic(e) && ((later !== undefined && later.every(droppableStatic)) || (!readsLength(e) && fixedValue(L, e)));
}

/** What to read in place of `e` after the later operands: `e` itself where
 * readableLater allows it, or `e` with its tuple lengths held (in `stmts`,
 * at this place) where only they stand in the way. Its tests run at this
 * place too. Null for any other,
 * which the caller holds in a local of its own. */
export function readLater(L: Lowerer, e: IrExpr, stmts: IrStmt[], loc: SrcLoc, later?: readonly IrExpr[]): IrExpr | null {
  if (readableLater(L, e, later)) return testedNow(e, stmts);
  return droppableStatic(e) && fixedValue(L, e) ? holdLengths(L, e, stmts, loc) : null;
}

/** The operands of one call, lowered, in Node's order: the statements that
 * hold those readableLater refuses, each at its place, and the operands to
 * use after them. */
export function holdOperands(L: Lowerer, operands: readonly IrExpr[], label: string, loc: SrcLoc): { stmts: IrStmt[]; values: IrExpr[] } {
  const stmts: IrStmt[] = [];
  const values = operands.map((e, i): IrExpr => {
    const now = readLater(L, e, stmts, loc, operands.slice(i + 1));
    if (now !== null) return now;
    const t = L.declareHiddenLocal(label, e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  });
  return { stmts, values };
}

/** `f` over `e`, which is evaluated first and once: held in a local where
 * something evaluated in `f`'s answer before `e` is read may change it
 * (`later`, or unknown where omitted). */
export function heldFirst(L: Lowerer, e: IrExpr, later: readonly IrExpr[] | undefined, label: string, loc: SrcLoc, f: (e: IrExpr) => IrExpr): IrExpr {
  if (readableLater(L, e, later)) {
    const tests: IrStmt[] = [];
    const now = testedNow(e, tests);
    return afterStmts(tests, f(now), loc);
  }
  const t = L.declareHiddenLocal(label, e.type);
  const result = f({ kind: "varRef", localId: t.id, type: e.type, loc });
  return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: e, loc }], result, type: result.type, loc };
}

/** The operands of one WRITE (receiver, key, value), lowered, in Node's
 * order, for a rewrite that reads each more than once or after a check:
 * `stmts` takes the locals that hold them. One that is not a pure read
 * is held; so is a pure read whose value code a later operand runs may
 * change: `r[k()] = v` writes the record `r` held before `k` ran. (Code the
 * right-hand side runs has the receiver and the key bound before the write
 * lowers: GH #194, bindAssignTargetParts.) A binding that keeps its value
 * stays unheld: S125 counts a local as one more holder of the record
 * (readableAfter, literal-key.ts). */
export function holdWriteOperands(L: Lowerer, operands: readonly IrExpr[], label: string, loc: SrcLoc, stmts: IrStmt[]): IrExpr[] {
  return operands.map((e, i): IrExpr => {
    if (staysInWrite(L, e, operands.slice(i + 1))) return testedNow(e, stmts);
    const t = L.declareHiddenLocal(label, e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  });
}

/** Is `e`, an operand of a write, the same read after `later`, the operands
 * that follow it? */
export function staysInWrite(L: Lowerer, e: IrExpr, later: readonly IrExpr[]): boolean {
  return pureReemittable(e) && (!later.some(mayRunCode) || fixedValue(L, e));
}

/** Does the droppable `e` give one value whenever it is read, its tuple
 * lengths apart (readLater holds those)? Its leaves decide: a literal
 * does, a variable where its binding does
 * (fixedBindingRead), a closure does (it captures variables, not their
 * values), and a field or property never (`o.n` changes with no write to
 * `o`, `this.n` too, and `readonly` binds only the alias that says so). */
function fixedValue(L: Lowerer, e: IrExpr): boolean {
  switch (e.kind) {
    case "numLit":
    case "strLit":
    case "boolLit":
    case "unitLit":
    case "closure":
    case "tupleLength":
    case "lengthHeld":
      return true;
    case "varRef":
      return fixedBindingRead(L, e);
    case "bin":
    case "logical":
    case "strConcat":
      return fixedValue(L, e.left) && fixedValue(L, e.right);
    case "unary":
    case "toBool":
    case "toString":
      return fixedValue(L, e.operand);
    case "ternary":
      return fixedValue(L, e.cond) && fixedValue(L, e.then) && fixedValue(L, e.else_);
    case "unionIsTag":
    case "unionWrap":
    case "unionNarrow":
    case "downcast":
      return fixedValue(L, e.value);
    case "arrayLit":
      return e.elems.every((x) => fixedValue(L, x));
    case "recordLit":
      return e.fields.every((f) => fixedValue(L, f.value));
    default:
      return false;
  }
}

/** Does the variable `e` reads keep the value it holds here? `this`, a
 * hidden local the lowering writes once, and a binding that keepsValue;
 * not a read that may come before the initializer ran: Node throws at the
 * operand's place, before the later operands' effects. */
function fixedBindingRead(L: Lowerer, e: IrExpr & { kind: "varRef" }): boolean {
  const local = L.ctx.locals.find((l) => l.id === e.localId);
  if (local?.tdz) return false;
  const sym = symbolOfSlot(L, e.localId);
  if (sym === null) return local !== undefined && !local.mutable;
  if (sym === THIS_BINDING) return true;
  const tdz = L.moduleTdz?.bindingOfSymbol(L.checker, sym);
  if (tdz !== undefined && L.moduleTdz!.needsCheck(tdz, e.loc.file, e.loc.start)) return false;
  return keepsValue(L, sym);
}

/** Does the binding `sym`, once initialized, hold one value for ever, so
 * that a later read gives what an earlier one gave? A `const`, and a `let`,
 * parameter, destructured name or function declaration nothing in its file
 * writes by its name (bindingNeverReassigned: closures and functions that
 * run in between included, whatever scope they write from; no other file
 * can write one by its name, an import being read-only).
 * Not:
 *   - a `var`: its own initializer is a write, which may run later (across
 *     an `await`, in the next iteration, below the read);
 *   - a `let` of a namespace: where it is exported, `N.x = v` writes it,
 *     through any name the namespace has and from any file;
 *   - a name declared twice, a catch clause's, or any other kind.
 * Only looks, as bindingNeverReassigned does: a scan of code that may
 * never run asks this too (stream/option-capture.ts). */
export function keepsValue(L: Lowerer, sym: ts.Symbol): boolean {
  const decls = L.checker.declarationsOf(sym);
  const decl = decls.length === 1 ? decls[0]! : null;
  if (decl === null) return false;
  if (ts.isFunctionDeclaration(decl)) return bindingNeverReassigned(L, sym, decl);
  let root: ts.Node = decl;
  while (ts.isBindingElement(root)) root = root.parent.parent;
  if (ts.isParameter(root)) return bindingNeverReassigned(L, sym, decl);
  if (!ts.isVariableDeclaration(root) || !ts.isVariableDeclarationList(root.parent)) return false;
  const list = root.parent;
  if ((list.flags & ts.NodeFlags.Const) !== 0) return true;
  if ((list.flags & ts.NodeFlags.BlockScoped) === 0) return false;
  const inNamespace = ts.isVariableStatement(list.parent) && ts.isModuleBlock(list.parent.parent);
  return !inNamespace && bindingNeverReassigned(L, sym, decl);
}

/** The source binding whose slot is `id` in the function being lowered (a
 * local, a capture or a module global); null for a slot no source names. */
function symbolOfSlot(L: Lowerer, id: string): ts.Symbol | null {
  for (const slots of [...L.ctx.scopes, L.ctx.captureBySymbol, L.globalsBySymbol]) {
    for (const [sym, slot] of slots) if (slot.id === id) return sym;
  }
  return null;
}
