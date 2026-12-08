/* What the node:assert members share: the statement-position check for
 * their void results and the optional trailing message argument. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, IrExpr, STRING, SrcLoc } from "../../../ir/nodes.js";

/** VOID/never results are usable as statements and concise arrow bodies
 * only (the lower-dgram stance): nothing downstream can consume them. */
export function requireStatementPosition(L: Lowerer, call: ts.CallExpression, what: string): void {
  if (ts.isExpressionStatement(call.parent) || ts.isArrowFunction(call.parent)) return;
  L.noLowering(
    `using the result of ${what}`,
    call,
    "the result is void — call it as its own statement",
  );
}

/** The optional trailing message argument: Node accepts a string or an
 * Error (throwing the Error itself) — the STRING form lowers; a literal
 * `undefined` counts as omitted (Node's `message == null` test). Returns
 * the libCall's (msg, hasMsg) pair — a "" dummy when omitted, so the
 * runtime can distinguish an omitted message from an empty one. */
export function lowerMessageArg(
  L: Lowerer,
  node: ts.Expression | undefined,
  loc: SrcLoc,
): { msg: IrExpr; hasMsg: IrExpr } {
  const flag = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  if (!node || (ts.isIdentifier(node) && node.text === "undefined")) {
    return { msg: { kind: "strLit", value: "", type: STRING, loc }, hasMsg: flag(false) };
  }
  const msg = L.lowerExpr(node);
  if (msg.type.kind !== "string") {
    L.noLowering(
      `assert messages of type '${L.fmt(msg.type)}'`,
      node,
      "only string messages lower (Node also accepts an Error to throw — construct and throw it directly)",
    );
  }
  return { msg, hasMsg: flag(true) };
}
