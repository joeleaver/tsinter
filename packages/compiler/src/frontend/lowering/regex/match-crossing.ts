/* GH #656: a match result, or matchAll's iterator, shared with dynamic
 * code.
 *
 * A typed value whose checker type holds RegExpExecArray,
 * RegExpMatchArray or RegExpStringIterator entering an `any`/`unknown`
 * slot is noted; lower-entry.ts then lowers the program again in
 * matchRows mode, where every match row carries its named members
 * (match-extras.ts), so its view in dynamic code is Node's match array.
 * A match only handed to console.log or util.inspect is not noted
 * (printedOnly).
 *
 * matchAll's iterator itself is an eager drain in typed code. The call
 * crossing directly (`const it: any = s.matchAll(re)`, an argument of an
 * `any` parameter) becomes the one-shot iterator (match-iterator.ts). One
 * held in a typed binding first may already have been walked there (the
 * drain does not record it), so it crossing later stops by name. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { directMatchAllCallOf } from "../stmts/for-of-iterators.js";
import { matchIteratorOf } from "./match-iterator.js";
import { consoleCallMember } from "../builtins/timers-console.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";

const noted = new WeakSet<object>();

/** Did the pass `L` (a Lowerer) share a match with dynamic code? */
export function matchRowsNoted(L: object): boolean {
  return noted.has(L);
}

const MATCH_TYPES = new Set(["RegExpExecArray", "RegExpMatchArray", "RegExpStringIterator"]);

/** Which match type the checker type `t` holds (itself, a union arm, a
 * type argument, a tuple element), or null. */
function matchTypeIn(L: Lowerer, t: ts.Type, depth = 0): string | null {
  if (depth > 4) return null;
  if (t.isUnionType() || t.isIntersectionType()) {
    for (const p of t.getTypes()) {
      const found = matchTypeIn(L, p, depth + 1);
      if (found !== null) return found;
    }
    return null;
  }
  const sym = t.getSymbol() ?? t.getAliasSymbol();
  if (sym !== undefined && MATCH_TYPES.has(sym.name) && L.isStdlibSymbol(sym)) return sym.name;
  if ((t.flags & ts.TypeFlags.Object) !== 0 && ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0) {
    for (const a of L.checker.getTypeArguments(t as ts.TypeReference)) {
      const found = matchTypeIn(L, a, depth + 1);
      if (found !== null) return found;
    }
  }
  return null;
}

/** Can a value of IR type `t` hold a match row (a string[] somewhere)? */
function mayHoldRow(L: Lowerer, t: IrType, depth = 0): boolean {
  if (depth > 4) return false;
  if (t.kind === "array") return t.elem.kind === "string" || mayHoldRow(L, t.elem, depth + 1);
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => mayHoldRow(L, a, depth + 1));
  if (t.kind === "record") return (L.shapes.get(t.shapeId)?.fields ?? []).some((f) => mayHoldRow(L, f.type, depth + 1));
  return false;
}

/** Is `node` an argument of a console print or of util.inspect/format?
 * Printing a match shows only its elements (SEMANTICS.md S116 (c)), so it
 * alone does not put a program in matchRows mode: a program that only
 * prints its matches keeps its size. */
function printedOnly(L: Lowerer, node: ts.Expression): boolean {
  let n: ts.Node = node;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const call = n.parent;
  if (!ts.isCallExpression(call) || !call.arguments.some((a) => a === n)) return false;
  if (consoleCallMember(L, call) !== null) return true;
  const callee = call.expression;
  return ts.isPropertyAccessExpression(callee) && (callee.name.text === "inspect" || callee.name.text === "format") && L.isStdlibMember(callee);
}

/** The typed value `expr` of `node` entering a dynamic slot as `crossed`:
 * notes a match crossing, and answers matchAll's iterator for the call
 * itself in matchRows mode. */
export function matchCrossing(L: Lowerer, node: ts.Expression, expr: IrExpr, crossed: IrExpr): IrExpr {
  if (!L.sharedDynamic || !mayHoldRow(L, expr.type)) return crossed;
  const found = matchTypeIn(L, L.typeOf(node));
  // (An iterator printed is the iterator, never its matches: it crosses.)
  if (found === null || (found !== "RegExpStringIterator" && printedOnly(L, node))) return crossed;
  noted.add(L);
  if (found !== "RegExpStringIterator" || !L.matchRows) return crossed;
  if (directMatchAllCallOf(L, node) !== null) return matchIteratorOf(L, expr, expr.loc);
  L.unsupported(
    "SC1090",
    node,
    "a matchAll() iterator held in a typed binding, then shared with dynamic code (only the matchAll() call itself crosses as Node's one-shot iterator)",
  );
  return crossed;
}
