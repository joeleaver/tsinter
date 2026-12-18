/* Board #301's regex lowering: the small IR builders its modules share
 * (string and number literals, local refs, binary operators) and the
 * lifted-helper registry (one `%regex.<kind>.N` function per key per
 * Lowerer, pushed onto its liftedFns). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrFunction, IrType, STRING, SrcLoc, arrayOf } from "../../../ir/nodes.js";

export const NUMS = arrayOf(F64);

/** GH #656: the lifted match producers of matchRows mode
 * (match-extras.ts), each a call that builds the match it answers, as the
 * regexIntrinsic it wraps does: `%regex.mexec.N`, `%regex.mmatch.N`,
 * `%regex.mall.N`, and `%regex.miter.N` marking a new drain as the
 * iterator (match-iterator.ts). */
export const MATCH_PRODUCER = /^%regex\.(mexec|mmatch|mall|miter)\.\d+$/;

export function unparen(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

export function strLit(value: string, loc: SrcLoc): IrExpr {
  return { kind: "strLit", value, type: STRING, loc };
}

export function num(value: number, loc: SrcLoc): IrExpr {
  return { kind: "numLit", value, type: F64, loc };
}

export function ref(localId: string, type: IrType, loc: SrcLoc): IrExpr {
  return { kind: "varRef", localId, type, loc };
}

export function bin(op: "+" | "-" | "*" | "<" | ">=" | ">" | "===" | "!==", left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr {
  const cmp = op === "<" || op === ">=" || op === ">" || op === "===" || op === "!==";
  return { kind: "bin", op, left, right, type: cmp ? BOOL : F64, loc };
}

const companionHelpers = new WeakMap<Lowerer, Map<string, string>>();

export function helperName(L: Lowerer, key: string, build: (name: string) => IrFunction): string {
  let m = companionHelpers.get(L);
  if (!m) {
    m = new Map();
    companionHelpers.set(L, m);
  }
  let name = m.get(key);
  if (name === undefined) {
    name = `%regex.${key.split(":")[0]}.${m.size}`;
    m.set(key, name);
    L.liftedFns.push(build(name));
  }
  return name;
}
