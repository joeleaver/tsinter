/* The operators over dynamic values: `delete`, a reference to an ES5
 * constructor, `instanceof`, `new`, and the for-in receiver and keys. */
import * as ts from "../../ts7/adapter.js";
import { PoisonError, nodeThrowExpr } from "../lower-errors.js";
import { boxFactsOf, fnProtoOfValueNode } from "../fn-box-facts.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, JSVAL, STRING, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { v8CallSpelling } from "../calls/v8-spelling.js";
import { lowerDynChainDelete } from "../exprs/dyn-chain.js";
import { isJsSourceFileName } from "../../shared.js";
import { typedErrorAsJsval } from "../typed-error-dyn.js";
import { symbolKeyOf, guardDynKey } from "./keys.js";
import { omActive, strip, isDynNode, js, lib } from "./shared.js";

/** `delete o.k` / `delete o[k]` on a dynamic receiver, or null. */
export function lowerObjModelDelete(L: Lowerer, expr: ts.DeleteExpression): IrExpr | null {
  if (!omActive(L)) return null;
  const target = strip(expr.expression);
  if (!ts.isPropertyAccessExpression(target) && !ts.isElementAccessExpression(target)) return null;
  if (!isDynNode(L, target.expression)) return null;
  return lowerDynChainDelete(L, target, () => deleteMember(L, target, locOf(expr)));
}

function deleteMember(L: Lowerer, target: ts.PropertyAccessExpression | ts.ElementAccessExpression, loc: SrcLoc): IrExpr {
  if (ts.isPropertyAccessExpression(target)) {
    return lib("om.delete", [js(L, target.expression), { kind: "strLit", value: target.name.text, type: STRING, loc }], loc, BOOL);
  }
  const recv = js(L, target.expression);
  const keyNode = target.argumentExpression;
  // a symbol key: its reserved string (stream-chain's `delete o[fListSymbol]`)
  const sym = symbolKeyOf(L, keyNode);
  if (sym !== null) return lib("om.delete", [recv, sym], loc, BOOL);
  return lowerDeleteComputed(L, recv, keyNode, loc);
}

/** `delete o[k]` with a computed key that is not a symbol. A string key is
 * itself and a number or boolean key's ToString cannot be observed, so
 * those convert here (om.delete). Any other key (an `any`, a union, an
 * object) is the dynamic value it is, converted by om.deleteDyn after the
 * receiver's ToObject, the order of Node's delete: a nullish receiver
 * throws before an object key's toString runs, and a symbol held in the
 * key is its reserved key (SEMANTICS.md S016's symbol-keys amendment). */
function lowerDeleteComputed(L: Lowerer, recv: IrExpr, keyNode: ts.Expression, loc: SrcLoc): IrExpr {
  const key = L.lowerExpr(keyNode);
  switch (key.type.kind) {
    case "string":
      return lib("om.delete", [recv, guardDynKey(L, key, keyNode)], loc, BOOL);
    case "f64":
    case "bool":
      return lib("om.delete", [recv, { kind: "toString", operand: key, type: STRING, loc: locOf(keyNode) } as IrExpr], loc, BOOL);
    default:
      return lib("om.deleteDyn", [recv, key.type.kind === "jsval" ? key : L.jsvalIn(key, keyNode)], loc, BOOL);
  }
}

let es5RefGuard: ts.Node | null = null;

/** A reference to an ES5 constructor (or a re-routed function): the
 * function as a dynamic FUNC value, so its `prototype`, its own
 * properties, `call`/`apply`/`bind` and `===` all see one value. */
export function lowerEs5Ref(L: Lowerer, expr: ts.Identifier): IrExpr | null {
  const info = L.es5;
  if (info === null || info.ctors.size === 0 || es5RefGuard === expr) return null;
  const p = expr.parent;
  if (p !== undefined && ts.isFunctionDeclaration(p) && p.name === expr) return null;
  const s = L.checker.getSymbolAtLocation(expr);
  if (s === undefined || !info.ctors.has(s)) return null;
  const saved = es5RefGuard;
  es5RefGuard = expr;
  try {
    const raw = L.lowerExpr(expr);
    const out = raw.type.kind === "jsval" || raw.type.kind === "dyn" ? raw : L.jsvalIn(raw, expr);
    // The box reports its definition's kind (a generator's
    // GeneratorFunction, an async function's) and Node's length; a
    // redefined name or length lands in its property table, read first.
    if (out.kind === "jsMarshal" || out.kind === "dynFrom") {
      const facts = boxFactsOf(L, expr, { objectWritesOk: true });
      if (facts !== null) {
        const o = out as { fnProto?: number; fnLength?: number; fnName?: string; srcText?: string };
        o.fnProto = (o.fnProto ?? 0) | facts.fnProto;
        o.fnLength = facts.fnLength;
        if (facts.fnName !== undefined) o.fnName ??= facts.fnName;
        if (facts.srcText !== undefined) o.srcText ??= facts.srcText;
      }
    }
    return out;
  } finally {
    es5RefGuard = saved;
  }
}

/** `v instanceof F` with a dynamic right side (an ES5 constructor, an
 * `any`): the prototype-chain walk. */
export function lowerObjModelInstanceof(L: Lowerer, expr: ts.BinaryExpression): IrExpr | null {
  if (!omActive(L) || expr.operatorToken.kind !== ts.SyntaxKind.InstanceOfKeyword) return null;
  if (!isDynNode(L, expr.right)) {
    // JavaScript: a right side that cannot be called throws Node's
    // TypeError (the helper's own check).
    if (!isJsSourceFileName(expr.getSourceFile().fileName)) return null;
    const t = L.typeOf(expr.right);
    // A JavaScript function (no class) walks the chain; a non-callable
    // throws.
    if (L.checker.getConstructSignatures(t).length > 0) return null;
    const k = L.mapTypeOf(t)?.kind;
    if (k !== "record" && k !== "f64" && k !== "string" && k !== "bool" && k !== "func") return null;
  }
  // A class or builtin on the right keeps its own lowering.
  const rt = L.checker.getTypeAtLocation(expr.right);
  if (L.checker.getConstructSignatures(rt).length > 0 && (L.typeOf(expr.right).flags & ts.TypeFlags.Any) === 0) return null;
  const loc = locOf(expr);
  return { kind: "jsOp", op: "instanceOf", args: [js(L, expr.left), js(L, expr.right)], type: BOOL, loc } as IrExpr;
}

/** `new C(...)` over a dynamic callee (an ES5 constructor, an `any`). */
export function lowerObjModelNew(L: Lowerer, expr: ts.NewExpression): IrExpr | null {
  if (!omActive(L)) return null;
  if (!isDynNode(L, expr.expression)) {
    // A JavaScript function value (no class): an ES5 constructor too.
    if (!isJsSourceFileName(expr.getSourceFile().fileName)) return null;
    const t = L.typeOf(expr.expression);
    if (L.checker.getCallSignatures(t).length === 0 || L.checker.getConstructSignatures(t).length > 0) return null;
  } else {
    // A dynamic callee that is no ES5 function: the existing lowering
    // first (a class value it can resolve), the object model only where
    // that refuses.
    const cs = ts.isIdentifier(strip(expr.expression)) ? L.checker.getSymbolAtLocation(strip(expr.expression)) : undefined;
    if (cs === undefined || L.es5 === null || !L.es5.ctors.has(cs)) {
      const saved = L.diagSink;
      const captured: typeof L.diags = [];
      L.diagSink = captured;
      let prior: IrExpr | null = null;
      try {
        prior = L.lowerNew(expr);
      } catch (e) {
        if (!(e instanceof PoisonError)) {
          L.diagSink = saved;
          throw e;
        }
      }
      L.diagSink = saved;
      if (prior !== null) {
        for (const d of captured) L.pushDiag(d);
        return prior;
      }
    }
  }
  const args = expr.arguments ?? [];
  if (args.some((a) => ts.isSpreadElement(a))) return null;
  const loc = locOf(expr);
  const spelling = v8CallSpelling(expr.expression);
  if (fnProtoOfValueNode(L, expr.expression) === 2) {
    // An arrow, method or async function: Node evaluates the callee and
    // the arguments, then throws its TypeError.
    const stmts: IrStmt[] = [expr.expression, ...args].map((a) => ({ kind: "exprStmt", expr: L.lowerExpr(a), loc: locOf(a) }) as IrStmt);
    return { kind: "seqExpr", stmts, result: nodeThrowExpr(1, "", `${spelling ?? "value"} is not a constructor`, JSVAL, loc), type: JSVAL, loc } as IrExpr;
  }
  return { kind: "jsOp", op: "construct", args: [js(L, expr.expression), ...args.map((a) => js(L, a))], type: JSVAL, loc, ...(spelling !== undefined ? { spelling } : {}) } as IrExpr;
}

/** The keys a for-in over a dynamic value visits (a fresh dynamic array),
 * or null when the operand is not dynamic. */
/** The receiver of a for-in over a dynamic value (a jsval), or null. */
export function lowerObjModelForInReceiver(L: Lowerer, operand: ts.Expression): IrExpr | null {
  if (!omActive(L)) return null;
  if (isDynNode(L, operand)) return js(L, operand);
  // a typed error walks its encoding's keys, as Node walks the error's
  // own enumerable ones (GH #193, typed-error-dyn.ts)
  return typedErrorAsJsval(L, operand);
}

/** The keys a for-in over the (jsval) receiver `recv` visits. */
export function lowerObjModelForInKeysOf(recv: IrExpr, loc: SrcLoc): IrExpr {
  return lib("om.forInKeys", [recv], loc);
}
