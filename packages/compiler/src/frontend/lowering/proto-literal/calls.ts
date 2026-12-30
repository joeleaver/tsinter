/* Calls that meet a prototype literal (SEMANTICS.md S161,
 * frontend/types/proto-literal.ts):
 *
 *   - `x.m(…)`: x's hidden prototype id is P's → P's method, directly, with
 *     x as `this`. Otherwise Node's own TypeError, "<x>.m is not a
 *     function", thrown after the arguments ran (as on Node: the callee is
 *     read, the arguments evaluate, then the call finds no function). Where
 *     V8's spelling of x is not rendered, that case stops by name instead.
 *   - `Object.setPrototypeOf(x, P)`, as a statement: sets x's id. On a
 *     non-extensible x whose prototype is not already P it throws Node's
 *     "#<Object> is not extensible".
 *   - Version 1 refuses by name: setPrototypeOf's result used as a value,
 *     `Object.getPrototypeOf` of such a record, and `x.m.call/apply/bind`. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { STRING, VOID, type IrExpr, type IrType } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { v8Callee } from "../calls/call-printer.js";
import type { CallThroughMember } from "../calls/call-callee.js";
import type { FnSig } from "../calls/params.js";
import { isObjectStatic, type ProtoLiteral } from "../../types/proto-literal.js";
import { protoIndex, protoMethodSig, protoRecordType } from "./methods.js";
import { present, presentRecv } from "../exprs/present.js";
import { protoCheckedCallee, protoSetCallee } from "./guards.js";

const S161 = "(SEMANTICS.md S161)";

/** The prototype-literal method `access` names (`x.m`), or undefined. */
export function protoMethodOf(L: Lowerer, access: ts.PropertyAccessExpression): { lit: ProtoLiteral; name: string } | undefined {
  const index = protoIndex(L);
  if (index === undefined || index.all.length === 0) return undefined;
  const sym = L.checker.getSymbolAtLocation(access.name);
  if (sym === undefined) return undefined;
  for (const d of L.checker.rawDeclarationsOf(sym)) {
    if (!ts.isMethodSignatureDeclaration(d)) continue;
    const hit = index.ofSignature(d);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** The prototype literals whose records have a value's record shape (two
 * interfaces with the same data members share one shape, so a record of
 * that shape may have either prototype), in source order; empty when
 * none. */
export function protoRecordsOf(L: Lowerer, e: ts.Expression): ProtoLiteral[] {
  const index = protoIndex(L);
  if (index === undefined || index.all.length === 0) return [];
  const t = L.mapTypeOf(L.typeOf(e));
  if (t === null || t.kind !== "record") return [];
  return index.all.filter((lit) => protoRecordType(L, lit)?.shapeId === t.shapeId);
}

/** The receiver lowered as `lit`'s record, or a refusal naming `what`. */
function lowerReceiver(L: Lowerer, lit: ProtoLiteral, recv: ts.Expression, what: string): IrExpr & { type: IrType & { kind: "record" } } {
  const recT = protoRecordType(L, lit);
  const v = L.lowerExpr(recv);
  if (recT === null || v.type.kind !== "record" || v.type.shapeId !== recT.shapeId) {
    L.unsupported("SC1090", recv, `${what} on a value that is not exactly a '${lit.iface.name}' ${S161}`);
  }
  return v as IrExpr & { type: IrType & { kind: "record" } };
}

/** A method signature's calling convention, for comparing two literals'. */
const abiOf = (sig: FnSig): string => JSON.stringify([sig.params.map((p) => [p.type, p.mode]), sig.returnType]);

/** `x.m(…)` for P's method m. */
function lowerProtoMethodCall(L: Lowerer, expr: CallThroughMember, lit: ProtoLiteral, name: string): IrExpr {
  const access = expr.expression;
  if (access.questionDotToken !== undefined || expr.questionDotToken !== undefined) {
    L.unsupported("SC1090", expr, `an optional call of the prototype-literal method '${name}' ${S161}`);
  }
  const { sig, mismatch } = protoMethodSig(L, lit, name);
  if (mismatch) {
    L.unsupported("SC1090", expr, `a call of '${lit.iface.name}.${name}', whose signature is not the one its prototype literal's method declares ${S161}`);
  }
  const loc = locOf(expr);
  const recv = presentRecv(L, access, lowerReceiver(L, lit, access.expression, `a call of the prototype-literal method '${name}'`));
  L.noteEdge(sig.name);
  // Another literal whose records share the layout may be x's prototype
  // (I's records are assignable to each other's interfaces): its m runs.
  const alts = protoRecordsOf(L, access.expression)
    .filter((o) => o !== lit && o.methods.has(name))
    .map((o) => {
      const other = protoMethodSig(L, o, name);
      // Another signature: a record that has that prototype stops by name
      // at this site (the guard's fenced branch).
      if (other.mismatch || abiOf(other.sig) !== abiOf(sig)) return { lit: o, sig: null };
      L.noteEdge(other.sig.name);
      return { lit: o, sig: other.sig };
    });
  const spelled = v8Callee(access) ?? undefined;
  const callee = protoCheckedCallee(L, lit, sig, alts, recv.type, loc, expr, spelled === undefined);
  const args = L.completeArgs(expr.arguments, sig.params, loc, expr);
  const message: IrExpr[] = spelled === undefined ? [] : [{ kind: "strLit", value: `${spelled} is not a function`, type: STRING, loc }];
  return { kind: "call", callee, args: [recv, ...args, ...message], type: sig.returnType, loc };
}

/** `Object.setPrototypeOf(x, P)` as a statement. */
function lowerSetProto(L: Lowerer, expr: ts.CallExpression, lit: ProtoLiteral): IrExpr {
  let outer: ts.Node = expr;
  while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
  if (!ts.isExpressionStatement(outer.parent)) {
    L.unsupported("SC1090", expr, `the result of Object.setPrototypeOf with a prototype literal (use it as a statement) ${S161}`);
  }
  const loc = locOf(expr);
  const x = present(L, lowerReceiver(L, lit, expr.arguments[0]!, "Object.setPrototypeOf with a prototype literal"), { text: "Object.setPrototypeOf called on null or undefined" });
  return { kind: "call", callee: protoSetCallee(L, lit, x.type, loc), args: [x], type: VOID, loc };
}

/** The call hook (lowerMemberMethodCall, calls/call-method.ts): undefined
 * for a call that meets no prototype literal. */
export function lowerProtoLiteralCall(L: Lowerer, expr: CallThroughMember): IrExpr | undefined {
  const index = protoIndex(L);
  if (index === undefined || index.all.length === 0) return undefined;
  const isStdlib = (sf: ts.SourceFile): boolean => L.isStdlibFile(sf);
  if (isObjectStatic(L.checker, isStdlib, expr, "setPrototypeOf")) {
    const lit = index.ofSetSite(expr);
    return lit === undefined ? undefined : lowerSetProto(L, expr, lit);
  }
  if (isObjectStatic(L.checker, isStdlib, expr, "getPrototypeOf") && expr.arguments.length === 1) {
    const lit = protoRecordsOf(L, expr.arguments[0]!)[0];
    if (lit !== undefined) L.unsupported("SC1090", expr, `Object.getPrototypeOf of a '${lit.iface.name}', whose prototype is a prototype literal ${S161}`);
    return undefined;
  }
  const access = expr.expression;
  const direct = protoMethodOf(L, access);
  if (direct !== undefined) return lowerProtoMethodCall(L, expr, direct.lit, direct.name);
  // `x.m.call(o, …)`, `.apply`, `.bind`: another `this`, or the method as
  // a value.
  const inner = access.expression;
  let n: ts.Expression = inner;
  while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
  if (ts.isPropertyAccessExpression(n) && ["call", "apply", "bind"].includes(access.name.text)) {
    const hit = protoMethodOf(L, n);
    if (hit !== undefined) L.unsupported("SC1090", expr, `'${access.name.text}' on the prototype-literal method '${hit.name}' ${S161}`);
  }
  return undefined;
}
