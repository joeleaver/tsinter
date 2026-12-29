/* Board #301's regex lowering: `re.lastIndex` reads and writes, and the
 * flag accessors (`re.global` …) over `.flags`. The backends implement
 * the regex intrinsics with the spec's lastIndex rules
 * (backend/wasm/regex-state.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, REGEX, STRING, SrcLoc, VOID } from "../../../ir/nodes.js";
import { mayBeMissing, present, presentRecv } from "../exprs/present.js";
import { checkAfterArgs } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { unparen, strLit, num, ref } from "./ir-helpers.js";

/* ── lastIndex and the flag accessors ─────────────────────────────────── */

const FLAG_GETTERS: Record<string, string> = {
  global: "g",
  ignoreCase: "i",
  multiline: "m",
  dotAll: "s",
  unicode: "u",
  sticky: "y",
  hasIndices: "d",
  unicodeSets: "v",
};

/** `re.lastIndex` and the flag accessors on a regex receiver; null for
 * any other member. */
export function lowerRegexMemberRead(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  const name = expr.name.text;
  const loc = locOf(expr);
  if (name === "lastIndex") {
    const receiver = L.lowerExpr(expr.expression);
    return { kind: "regexIntrinsic", method: "lastIndex", receiver, args: [], type: F64, loc };
  }
  const flag = FLAG_GETTERS[name];
  if (flag !== undefined && Object.prototype.hasOwnProperty.call(FLAG_GETTERS, name)) {
    const receiver = presentRecv(L, expr, L.lowerExpr(expr.expression));
    const flags: IrExpr = { kind: "regexIntrinsic", method: "flags", receiver, args: [], type: STRING, loc };
    return { kind: "strIntrinsic", method: "includes", receiver: flags, args: [strLit(flag, loc)], type: BOOL, loc };
  }
  return null;
}

/** `re.lastIndex = v` / `re.lastIndex op= v` in statement position. */
export function lowerRegexLastIndexWrite(L: Lowerer, expr: ts.BinaryExpression): IrStmt | null {
  const op = expr.operatorToken.kind;
  const kind: "=" | "+" | "-" | null =
    op === ts.SyntaxKind.EqualsToken ? "=" :
    op === ts.SyntaxKind.PlusEqualsToken ? "+" :
    op === ts.SyntaxKind.MinusEqualsToken ? "-" : null;
  if (kind === null) return null;
  return lowerRegexLastIndexUpdate(L, expr.left, kind, expr.right, locOf(expr));
}

/** `re.lastIndex++` / `--` in statement position. */
export function lowerRegexLastIndexIncDec(L: Lowerer, operand: ts.Expression, op: "+" | "-", loc: SrcLoc): IrStmt | null {
  return lowerRegexLastIndexUpdate(L, operand, op, null, loc);
}

function lowerRegexLastIndexUpdate(L: Lowerer, target: ts.Expression, op: "=" | "+" | "-", rhsNode: ts.Expression | null, loc: SrcLoc): IrStmt | null {
  const left = unparen(target);
  if (!ts.isPropertyAccessExpression(left) || left.name.text !== "lastIndex" || left.questionDotToken) return null;
  if (L.mapTypeOf(L.typeOf(left.expression))?.kind !== "regex") return null;
  const write = (receiver: IrExpr, value: IrExpr): IrExpr => ({ kind: "regexIntrinsic", method: "setLastIndex", receiver, args: [value], type: VOID, loc });
  const set = (receiver: IrExpr, value: IrExpr): IrStmt => ({ kind: "exprStmt", expr: write(receiver, value), loc });
  if (op === "=") {
    const receiver = L.lowerExpr(left.expression);
    const value = L.lowerExprExpecting(rhsNode!, F64);
    if (!mayBeMissing(L, receiver)) return set(receiver, value);
    // GH #1199 (SEMANTICS.md S119): a missing RegExp throws once v has run.
    const expr = checkAfterArgs(L, receiver, [value], loc,
      (re) => present(L, re, { text: "Cannot set properties of undefined (setting 'lastIndex')" }),
      (re, [v]) => write(re, v!));
    return { kind: "exprStmt", expr, loc };
  }
  // The receiver evaluates once: a hidden local holds it. The read comes
  // first, so a missing one throws there, ahead of the right side.
  const reLocal = L.declareHiddenLocal("%re", REGEX);
  const reRef = ref(reLocal.id, REGEX, loc);
  const init = present(L, L.lowerExpr(left.expression), { read: "lastIndex" });
  const rhs = rhsNode === null ? num(1, loc) : L.lowerExprExpecting(rhsNode, F64);
  const read: IrExpr = { kind: "regexIntrinsic", method: "lastIndex", receiver: reRef, args: [], type: F64, loc };
  return {
    kind: "block",
    body: [
      { kind: "varDecl", localId: reLocal.id, init, loc },
      set(reRef, { kind: "bin", op, left: read, right: rhs, type: F64, loc }),
    ],
    loc,
  };
}
