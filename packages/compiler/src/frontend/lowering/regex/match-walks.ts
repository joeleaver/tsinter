/* GH #656: typed walks of a value that may be matchAll()'s iterator.
 *
 * In matchRows mode a drain marked as the iterator (match-iterator.ts)
 * is shared with dynamic code, so a typed walk of it must consume it as
 * Node's walk does. A typed walk of an iterable that is not an array by
 * its checker type (RegExpStringIterator, Iterable<string[]>, a type
 * parameter ...) and whose IR is a string[][] goes through typedWalkOf:
 *   - the iterable of a for-of, a `yield*`, or an array destructuring
 *     (a walk that may stop part way);
 *   - a spread element, or the iterable argument of a library call
 *     (Array.from, new Set/Map, Promise.all ...) (a walk to the end).
 * A walk of a program function's parameter is caught inside that
 * function, so handing the iterator to it is not a walk. */
import * as ts from "../../ts7/adapter.js";
import { notePassMemory } from "../../types/pass-memory.js";
import type { Lowerer } from "../lowerer.js";
import { F64, type IrExpr, type IrStmt } from "../../../ir/nodes.js";
import { isRowsType, typedWalkEnd, typedWalkOf } from "./match-iterator.js";
import { bin, num, ref } from "./ir-helpers.js";

/** Walks whose lowering takes the iterator's position itself
 * (typedWalkStart: a for-of over a stored drain). */
const selfWalked = new WeakSet<ts.Node>();

/** The walk of `node` takes the iterator's position itself. */
export function walksItself(node: ts.Expression): void {
  if (!selfWalked.has(node)) notePassMemory("walk that takes the position");
  selfWalked.add(node);
}

/** `e`, the lowering of `node`, wrapped for the typed walk it feeds. */
export function typedMatchWalk(L: Lowerer, node: ts.Expression, e: IrExpr): IrExpr {
  if (!L.matchRows || !L.sharedDynamic || !isRowsType(e.type) || selfWalked.has(node)) return e;
  const how = walkOf(L, node);
  if (how === null) return e;
  const t = L.typeOf(node);
  if (L.checker.isArrayType(t) || L.checker.isTupleType(t)) return e;
  const walk = typedWalkOf(L, e, how === "full", e.loc);
  if (how === "part" && ts.isForOfStatement(walkParent(node))) partWalks.add(walk);
  return walk;
}

function walkParent(node: ts.Node): ts.Node {
  let n = node;
  while (ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent) || ts.isNonNullExpression(n.parent) || ts.isSatisfiesExpression(n.parent)) n = n.parent;
  return n.parent;
}

function walkOf(L: Lowerer, node: ts.Expression): "part" | "full" | null {
  let n: ts.Node = node;
  while (ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent) || ts.isNonNullExpression(n.parent) || ts.isSatisfiesExpression(n.parent)) n = n.parent;
  const p = n.parent;
  if (ts.isForOfStatement(p) && p.expression === n) return "part";
  if (ts.isYieldExpression(p) && p.asteriskToken !== undefined) return "part";
  if (ts.isVariableDeclaration(p) && p.initializer === n && ts.isArrayBindingPattern(p.name)) return "part";
  if (ts.isBinaryExpression(p) && p.right === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isArrayLiteralExpression(p.left)) return "part";
  if (ts.isParameter(p) && p.initializer === n && ts.isArrayBindingPattern(p.name)) return "part";
  if (ts.isSpreadElement(p)) return "full";
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && (p.arguments ?? []).some((a) => a === n) && libraryCallee(L, p.expression)) return "full";
  return null;
}

function libraryCallee(L: Lowerer, callee: ts.Expression): boolean {
  if (ts.isPropertyAccessExpression(callee)) return L.isStdlibMember(callee);
  if (ts.isIdentifier(callee)) return L.isStdlibSymbol(L.checker.getSymbolAtLocation(callee));
  return false;
}

/** `e` without typedMatchWalk's wrapping: for a second lowering of the
 * same iterable that only tests the value (for-of's not-iterable check),
 * which must not take the iterator's matches. */
export function withoutTypedWalk(e: IrExpr): IrExpr {
  return e.kind === "call" && /^%regex\.mtyped\./.test(e.callee) ? e.args[0]! : e;
}

const isTypedPartWalk = (e: IrExpr): e is IrExpr & { kind: "call" } => e.kind === "call" && /^%regex\.mtyped\./.test(e.callee) && partWalks.has(e);
/** The typedWalkOf calls of walks that may stop part way. */
const partWalks = new WeakSet<IrExpr>();

/** `loop`, a lowered for-of, whose walk of matchAll's iterator (a part
 * walk typedMatchWalk made) counts its steps: after the loop, reached at
 * its end or by `break`, the iterator stands where the walk left it, so
 * dynamic code may walk on (typedWalkEnd). A walk left otherwise (return,
 * throw, a jump to an outer label) keeps the iterator's mark, and a
 * dynamic walk after it stops by name. */
export function countTypedForOf(L: Lowerer, loop: IrStmt): IrStmt {
  if (!L.matchRows) return loop;
  const found = findForOf(loop);
  if (found === null) return loop;
  const { stmt, holder, at } = found;
  const walk = stmt.iterable as IrExpr & { kind: "call" };
  const loc = stmt.loc;
  const rowsT = walk.type;
  const rows = L.declareHiddenLocal("%mwrows", rowsT);
  const left = L.declareHiddenLocal("%mwleft", rowsT);
  const n = L.declareHiddenLocal("%mwn", F64);
  n.mutable = true;
  const len = (x: IrExpr): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: x, args: [], type: F64, loc });
  const counted: IrStmt = {
    ...stmt,
    iterable: ref(left.id, rowsT, loc),
    body: [{ kind: "assign", localId: n.id, value: bin("+", ref(n.id, F64, loc), num(1, loc), loc), loc }, ...stmt.body],
  };
  const pos = bin("+", bin("-", len(ref(rows.id, rowsT, loc)), len(ref(left.id, rowsT, loc)), loc), ref(n.id, F64, loc), loc);
  const replaced: IrStmt[] = [
    { kind: "varDecl", localId: rows.id, init: walk.args[0]!, loc },
    { kind: "varDecl", localId: left.id, init: { ...walk, args: [ref(rows.id, rowsT, loc)] }, loc },
    { kind: "varDecl", localId: n.id, init: num(0, loc), loc },
    counted,
    typedWalkEnd(L, ref(rows.id, rowsT, loc), pos, loc),
  ];
  if (holder === null) return { kind: "block", body: replaced, loc };
  holder.splice(at, 1, { kind: "block", body: replaced, loc });
  return loop;
}

function findForOf(s: IrStmt): { stmt: IrStmt & { kind: "forOf" }; holder: IrStmt[] | null; at: number } | null {
  if (s.kind === "forOf" && isTypedPartWalk(s.iterable)) return { stmt: s, holder: null, at: 0 };
  if (s.kind !== "block") return null;
  for (let i = 0; i < s.body.length; i++) {
    const c = s.body[i]!;
    if (c.kind === "forOf" && isTypedPartWalk(c.iterable)) return { stmt: c, holder: s.body, at: i };
  }
  return null;
}
