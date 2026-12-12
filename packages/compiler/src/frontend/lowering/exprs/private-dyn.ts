/* A private member read, written or called through a dynamic value on the
 * one-world lanes (`o.#k`, `o.#k = v`, `o.#m()` with `o` an `unknown` tsc
 * narrowed to the class, or an `any`): Node's own brand check, where Node
 * makes it (exprs/private-guard.ts), then the class's own access on the
 * instance the value's view holds. How tsc narrowed the value does not
 * matter — `instanceof`, `#k in`, a type predicate or an assertion function
 * alike — since the check is the access's own, as in Node.
 *
 * Three ways in:
 *   - a read or a call whose receiver the island test claims (typed `any`,
 *     or an `unknown` binding held as the dynamic value itself): lowered
 *     here against the declaring class (lowerDynPrivateRead /
 *     lowerDynPrivateCall), a result tsc types `any` crossing back into it;
 *   - any other receiver lowering to a dynamic value (an `unknown` local or
 *     field tsc narrowed to the class): the guard wraps the receiver's
 *     lowering (privateReceiverGuard, called from the expression dispatch),
 *     and the class's typed lowerings do the read, the call, the update
 *     (`+=`, `++`) as for any instance;
 *   - a plain assignment, either way: lowered here (lowerDynPrivateAssign),
 *     since Node writes — and checks — only after the right side ran.
 * Any other use of a private member through a dynamic value (an update
 * through `any`, a destructuring target) stops by name at compile time: the
 * guard never lets one through unchecked. (tsc rejects a private name in an
 * optional chain.) */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { JSVAL, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import type { FieldTarget } from "./field-target.js";
import { liftOut, methodCall } from "../class-view-calls.js";
import { privateGuard, privateMemberOf, privateUseOf, type PrivateMember } from "./private-guard.js";
import { probeLower } from "./probes.js";

type PrivateAccess = ts.PropertyAccessExpression & { name: ts.PrivateIdentifier };

/** Receivers a lowering here evaluates itself: the guard leaves them be. */
const ownedReceivers = new Set<ts.Node>();

const isDynamic = (e: IrExpr): boolean => e.type.kind === "dyn" || e.type.kind === "jsval";

function privateAccessOf(n: ts.Node): PrivateAccess | null {
  return ts.isPropertyAccessExpression(n) && ts.isPrivateIdentifier(n.name) ? (n as PrivateAccess) : null;
}

/** `lower()`, during which the receiver `node` lowers with no guard. */
function lowerOwned<T>(L: Lowerer, node: ts.Expression, lower: () => T): T {
  ownedReceivers.add(node);
  try {
    return lower();
  } finally {
    ownedReceivers.delete(node);
  }
}

/** The expression dispatch's last step for `out`, the lowering of `expr`:
 * when `expr` is the receiver of a private member access and lowered to a
 * dynamic value, the instance the access needs (guarded), or a stop by
 * name; `out` unchanged otherwise. */
export function privateReceiverGuard(L: Lowerer, expr: ts.Expression, out: IrExpr): IrExpr {
  if (!L.sharedDynamic || !isDynamic(out)) return out;
  let top: ts.Node = expr;
  while (ts.isParenthesizedExpression(top.parent)) top = top.parent;
  const access = privateAccessOf(top.parent);
  if (access === null || access.expression !== top || ownedReceivers.has(expr) || ownedReceivers.has(top)) return out;
  const m = privateMemberOf(L, access);
  const use = privateUseOf(access);
  if (use === null) {
    L.unsupported("SC1090", access, `'${m.name}' of a dynamic value as a destructuring or loop target (assign it directly)`);
  }
  // (A plain assignment is lowered whole by lowerDynPrivateAssign; one
  // reaching here is a form it does not serve.)
  if (use === "write") L.unsupported("SC1090", access, `assigning '${m.name}' of a dynamic value in this position (assign it as a statement or an expression of its own)`);
  const slot = L.mapTypeOf(L.typeOf(top as ts.Expression));
  if (slot?.kind !== "object") {
    L.unsupported("SC1090", access, `${use === "update" ? "updating" : "using"} '${m.name}' of a value typed '${L.checker.typeToString(L.typeOf(top))}' this way (read, assign or call it, or narrow the value to its class first)`);
  }
  return privateGuard(L, out, m, use, slot, access, locOf(access));
}

/** The receiver of a read or call the island test claims, lowered and
 * guarded against `m`'s brand, into the declaring class. */
function guardedIslandReceiver(L: Lowerer, access: PrivateAccess, m: PrivateMember, use: "read" | "call", loc: SrcLoc): IrExpr {
  const recv = L.lowerExpr(access.expression);
  // A typed value behind the `any` (a class instance, say) crosses as
  // itself, so the brand test answers for it as for any dynamic value.
  const js = isDynamic(recv) ? recv : L.coerceToExpected(recv, JSVAL);
  if (!isDynamic(js)) L.unsupported("SC1090", access, `'${m.name}' on a '${L.fmt(recv.type)}' value typed 'any'`);
  return privateGuard(L, js, m, use, { kind: "object", className: m.info.def.name }, access, loc);
}

/** `r` as the value tsc types `node` (an `any` result crosses back). */
function asTyped(L: Lowerer, node: ts.Node, r: IrExpr, loc: SrcLoc): IrExpr {
  return L.mapTypeOf(L.typeOf(node))?.kind === "jsval" ? liftOut(L, r, loc) : r;
}

/** The field or accessor `m` names, as a FieldTarget on `obj`. */
function memberTarget(L: Lowerer, m: PrivateMember, obj: IrExpr, use: "read" | "write", access: PrivateAccess): FieldTarget {
  const className = m.info.def.name;
  if (m.member === "field") {
    const fieldType = m.info.fields.get(m.name);
    if (fieldType === undefined) L.unsupported("SC1090", access, `the private field '${m.name}' of a class without its lowering`);
    return { container: "class", obj, className, field: m.name, fieldType };
  }
  const half = use === "read" ? L.findMethodOn(m.info, `get:${m.name}`) : L.findMethodOn(m.info, `set:${m.name}`);
  if (m.member !== "accessor" || !half) {
    L.unsupported("SC1090", access, use === "read" ? `the private method '${m.name}' read as a value through a dynamic value (call it directly)` : `assigning the private member '${m.name}' that has no setter`);
  }
  const fieldType = use === "read" ? half.sig.ret : half.sig.params[0]!.type;
  return { container: "accessor", obj, className, field: m.name, fieldType };
}

/** `o.#k` read through a receiver the island test claims; undefined for any
 * other member read. */
export function lowerDynPrivateRead(L: Lowerer, access: ts.PropertyAccessExpression, loc: SrcLoc): IrExpr | undefined {
  const a = privateAccessOf(access);
  if (a === null || !L.sharedDynamic || !L.isIslandExpr(a.expression) || privateUseOf(a) !== "read") return undefined;
  const m = privateMemberOf(L, a);
  const recv = lowerOwned(L, a.expression, () => guardedIslandReceiver(L, a, m, "read", loc));
  return asTyped(L, a, L.fieldGetExpr(memberTarget(L, m, recv, "read", a), loc, a), loc);
}

/** `o.#m(args)` through a receiver the island test claims; null for any
 * other call. */
export function lowerDynPrivateCall(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  const a = privateAccessOf(call.expression);
  if (a === null || !L.sharedDynamic || !L.isIslandExpr(a.expression)) return null;
  const m = privateMemberOf(L, a);
  const loc = locOf(call);
  const decl = m.decl.members.find((x): x is ts.MethodDeclaration => ts.isMethodDeclaration(x) && ts.isPrivateIdentifier(x.name) && x.name.text === m.name);
  if (decl === undefined || call.arguments.some(ts.isSpreadElement)) {
    L.unsupported("SC1090", call, `calling '${m.name}' through an 'any' value ${decl === undefined ? "when it is no method (narrow the value to its class first)" : "with spread arguments"}`);
  }
  const recv = lowerOwned(L, a.expression, () => guardedIslandReceiver(L, a, m, "call", loc));
  const args = L.completeArgs(call.arguments, L.paramShapes(decl.parameters), loc, call);
  const r = methodCall(L, m.info, m.name, recv, args, loc);
  if (r === null) L.unsupported("SC1090", call, `calling '${m.name}' through an 'any' value`);
  return asTyped(L, call, r, loc);
}

/** `o.#k = v` with `o` a dynamic value: the receiver, then the right side,
 * then the brand check and the class's own write (Node's order). The
 * statements and the assignment's value (the right side's); null when the
 * target is no private member of a dynamic value. */
export function lowerDynPrivateAssign(L: Lowerer, expr: ts.Expression): { stmts: IrStmt[]; value: IrExpr } | null {
  if (!L.sharedDynamic || !ts.isBinaryExpression(expr) || expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return null;
  let left: ts.Expression = expr.left;
  while (ts.isParenthesizedExpression(left)) left = left.expression;
  const a = privateAccessOf(left);
  if (a === null) return null;
  // Typed receivers keep their own lowering; the probe is dropped.
  const recv = lowerOwned(L, a.expression, () => probeLower(L, a.expression));
  if (recv === null || !isDynamic(recv)) return null;
  const m = privateMemberOf(L, a);
  const loc = locOf(expr);
  const r = L.declareHiddenLocal("%privw.recv", JSVAL);
  const js: IrExpr = recv.type.kind === "jsval" ? recv : { kind: "jsMarshal", value: recv, type: JSVAL, loc };
  const guarded = privateGuard(L, { kind: "varRef", localId: r.id, type: JSVAL, loc }, m, "write", { kind: "object", className: m.info.def.name }, a, loc);
  const target = memberTarget(L, m, guarded, "write", a);
  const value = L.lowerExprExpecting(expr.right, target.fieldType);
  const v = L.declareHiddenLocal("%privw.val", value.type);
  const vRef: IrExpr = { kind: "varRef", localId: v.id, type: value.type, loc };
  return {
    stmts: [
      { kind: "varDecl", localId: r.id, init: js, loc },
      { kind: "varDecl", localId: v.id, init: value, loc },
      L.fieldSetStmt(target, vRef, loc, a),
    ],
    value: { ...vRef },
  };
}
