/* Step 2B (round-3 survey, `stdlib:js`): standard-library members that had
 * no lowering, each desugared onto machinery that already exists, so every
 * lane gets the same behavior from one place. Every form here is Node's
 * algorithm spelled over existing intrinsics; where a form cannot be exact
 * the function returns null and the member fence keeps the site.
 *
 *   - strings: startsWith/endsWith with a position, split with a limit,
 *     lastIndexOf with a fromIndex, substr, concat, codePointAt,
 *     String.fromCodePoint.
 *   - arrays: unshift, reverse, splice with inserted items.
 *
 * This module: the plumbing the other modules of this directory share
 * (the IR spelling helpers, the interned-helper builder internHelper,
 * and the argument readers optionalNumber, stringArg and guardedRecv). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, F64, type IrExpr, type IrLocal, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { droppableStatic } from "../exprs/operands.js";
import { optionalArmOf, undefinedAsAbsent, undefinedAsText } from "../exprs/undef-values.js";
import { undefRecvGuard } from "../exprs/undef-guards.js";
import { type LibArgument, voidArgument } from "../thenables/void-argument.js";

/* ── IR spelling helpers ─────────────────────────────────────────────── */

export const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });

export const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });

export const bin = (op: "+" | "-" | "*" | "/" | "%" | "<" | "<=" | ">" | ">=" | "===" | "!==" | ">>>", left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({
  kind: "bin",
  op,
  left,
  right,
  type: op === "+" || op === "-" || op === "*" || op === "/" || op === "%" || op === ">>>" ? F64 : BOOL,
  loc,
});

export const or = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc } as IrExpr);

export const and = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc } as IrExpr);

export const isNaNOf = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "libCall", fn: "num.isNaN", args: [e], type: BOOL, loc });

export const truncOf = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "libCall", fn: "math.trunc", args: [e], type: F64, loc });

export const floorOf = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "libCall", fn: "math.floor", args: [e], type: F64, loc });

export const ternary = (cond: IrExpr, then: IrExpr, else_: IrExpr, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "ternary", cond, then, else_, type, loc });

export const strLen = (s: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "strIntrinsic", method: "length", receiver: s, args: [], type: F64, loc });

export const arrLen = (a: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: a, args: [], type: F64, loc });

export const decl = (localId: string, init: IrExpr | null, loc: SrcLoc): IrStmt => ({ kind: "varDecl", localId, init, loc });

export const assign = (localId: string, value: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "assign", localId, value, loc });

export const ifThen = (cond: IrExpr, then: IrStmt[], loc: SrcLoc, else_: IrStmt[] | null = null): IrStmt => ({ kind: "if", cond, then, else_, loc });

export const ret = (value: IrExpr | null, loc: SrcLoc): IrStmt => ({ kind: "return", value, loc } as IrStmt);

export const exprStmt = (expr: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "exprStmt", expr, loc });

export const whileLoop = (cond: IrExpr, body: IrStmt[], loc: SrcLoc): IrStmt => ({ kind: "while", cond, body, loc });

/** A lifted helper, interned by `key`: `build` returns the body over the
 * named parameters/locals. Returns the helper's name. */
export function internHelper(
  L: Lowerer,
  key: string,
  prefix: string,
  params: { id: string; type: IrType }[],
  locals: { id: string; type: IrType }[],
  returnType: IrType,
  loc: SrcLoc,
  build: () => IrStmt[],
): string {
  const existing = L.arrHofHelpers.get(key);
  if (existing) return existing;
  const name = `%${prefix}.${L.arrHofHelpers.size}`;
  L.arrHofHelpers.set(key, name);
  const all: IrLocal[] = [
    ...params.map((p) => ({ id: p.id, name: p.id.split(".")[0]!, type: p.type, mutable: true })),
    ...locals.map((p) => ({ id: p.id, name: p.id.split(".")[0]!, type: p.type, mutable: true })),
  ];
  L.liftedFns.push({
    name,
    params: params.map((p) => ({ localId: p.id, name: p.id.split(".")[0]!, type: p.type })),
    returnType,
    locals: all,
    body: build(),
    loc,
  });
  return name;
}

/** An optional numeric argument: a number (whose slot's undefined is the
 * absent value), the `undefined` literal, `number | undefined`, or a
 * `() => void` call's value (what the function returned, S083, which the
 * method converts once every argument is evaluated: withArguments) — each
 * answering `absent` where the argument is undefined. Null for anything
 * else (the caller keeps its fence). */
export function optionalNumber(L: Lowerer, node: ts.Expression, absent: IrExpr): LibArgument | null {
  if (ts.isSpreadElement(node)) return null;
  const v = L.lowerExpr(node);
  if (v.type.kind === "f64") return { value: undefinedAsAbsent(L, v, absent) };
  if (v.type.kind === "undefinedT" || v.type.kind === "void") {
    if (droppableStatic(v)) return { value: absent };
    return { value: { kind: "seqExpr", stmts: [exprStmt(v, v.loc)], result: absent, type: F64, loc: v.loc } };
  }
  if (v.type.kind === "voidResult") return voidArgument(L, v, node, F64, absent);
  if (optionalArmOf(L, v.type)?.kind === "f64") return { value: undefinedAsAbsent(L, v, absent) };
  return null;
}

/** A string argument, ToString'd where its slot holds undefined. */
export function stringArg(L: Lowerer, node: ts.Expression): IrExpr | null {
  if (ts.isSpreadElement(node)) return null;
  const v = L.lowerExpr(node);
  if (v.type.kind !== "string") return null;
  return undefinedAsText(v, locOf(node));
}

/** The member's receiver, a slot holding undefined throwing Node's
 * `Cannot read properties of undefined (reading '<member>')` ahead of the
 * arguments. An explicit test, never lowerMemberRecv's binding mark: the
 * mark is honored by the intrinsic operations only, and these members
 * lower to helper calls and concatenation. */
export function guardedRecv(L: Lowerer, access: ts.PropertyAccessExpression): IrExpr {
  const r = L.lowerExpr(access.expression);
  if (access.questionDotToken || access.expression.kind === ts.SyntaxKind.ThisKeyword) return r;
  return undefRecvGuard(L, r, access.name.text, locOf(access));
}
