/* `Reflect.get(target, key)`: the keyed read `target[key]` (Playweft's
 * body.ts reads a layer-name list's hidden `HELD` member this way).
 *
 * The result is `any`, so the read is the dynamic keyed read over the
 * target: a target that lowered dynamic is read as it is, and an array or
 * tuple core is read through its view, which aliases the core and consults
 * its extras table (dynb/view-extras.ts), so a named or symbol-keyed
 * member reads as `target[key]` does. A target that is not an object
 * throws Node's `TypeError: Reflect.get called on non-object` before the
 * key is read. A symbol key is its reserved key (objmodel/keys.ts), an own
 * read with no inherited-member fence (S015's user-symbol amendment); a
 * string or number key takes the dynamic keyed read's own route
 * (keyed-reads.ts checkedDynKeyGet, S015).
 *
 * Refused by name: the third (receiver) argument, which only a getter or
 * a proxy observes; a spread argument; a target of any other static
 * representation (a record or a class instance, whose crossing into
 * dynamic code is not a view); a key that is not a string, number or
 * symbol. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, DYN, STRING, type IrExpr, type IrStmt } from "../../../ir/nodes.js";
import { asDynOperand } from "../exprs/unary.js";
import { checkedDynKeyGet } from "../exprs/keyed-reads.js";
import { bindLocal, coreValue, throwType } from "../array-extras/table.js";
import { str } from "../integrity-messages.js";
import { isLengthConstant } from "../tuple-length.js";
import { testedNow } from "../exprs/carried-tests.js";

/** Reflect.get(target, key), or null when this is not a Reflect.get call. */
export function lowerReflectGetCall(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
  if (call.questionDotToken || L.stdlibGlobalMember(access, "Reflect") !== "get") return null;
  if (!L.sharedDynamic || L.engine) return null;
  if (call.arguments.some(ts.isSpreadElement)) L.unsupported("SC1090", call, "Reflect.get with a spread argument");
  if (call.arguments.length === 3) {
    L.unsupported("SC1090", call.arguments[2]!, "Reflect.get with a receiver argument (the third argument; read target[key] instead)");
  }
  if (call.arguments.length !== 2) L.unsupported("SC1090", call, `Reflect.get with ${call.arguments.length} arguments`);
  const [targetNode, keyNode] = call.arguments as unknown as [ts.Expression, ts.Expression];
  const loc = locOf(call);
  const target = L.lowerExpr(targetNode);
  // The target as the dynamic value the read takes: itself when it lowered
  // dynamic (it may be a primitive, so it is checked), else an array or a
  // tuple core's view (always an object).
  const dynTarget = target.type.kind === "dyn" || target.type.kind === "jsval";
  if (!dynTarget && !coreValue(L, target)) {
    L.unsupported("SC1090", targetNode, `Reflect.get on a value that lowers to '${L.fmt(target.type)}' (read target[key] instead)`);
  }
  const [declT, t] = bindLocal(L, dynTarget ? asDynOperand(target) : asDynOperand(L.jsvalIn(target, targetNode)), "%rgt");
  const stmts: IrStmt[] = [declT];
  // Both arguments are evaluated before the target is checked: a key
  // with effects is bound first (a literal key stays literal, so its read
  // keeps the literal routes).
  const key1 = L.lowerExpr(keyNode);
  // (Nothing with effects runs between a key left in place and its read.)
  const literal = key1.kind === "strLit" || key1.kind === "numLit" || isLengthConstant(key1);
  const key2 = literal ? testedNow(key1, stmts) : key1;
  const [declK, kv] = literal ? [null, () => key2] : bindLocal(L, key1, "%rgk");
  if (declK !== null) stmts.push(declK);
  const key0 = kv();
  let key: IrExpr;
  if (key0.type.kind === "symbol") {
    key = { kind: "libCall", fn: "sym.keyStr", args: [key0], type: STRING, loc } as IrExpr;
  } else if (key0.type.kind === "string") {
    key = key0;
  } else if (key0.type.kind === "f64") {
    key = { kind: "toString", operand: key0, type: STRING, loc: key0.loc } as IrExpr;
  } else {
    L.unsupported("SC1090", keyNode, `Reflect.get with a key that lowers to '${L.fmt(key0.type)}' (a string, number or symbol key is supported)`);
  }
  if (dynTarget) {
    const test = (test: string, negated = false): IrExpr => ({ kind: "dynTest", test, ...(negated ? { negated } : {}), value: t(), type: BOOL, loc }) as IrExpr;
    const isObject: IrExpr = {
      kind: "logical",
      op: "||",
      left: { kind: "logical", op: "&&", left: test("object"), right: test("null", true), type: BOOL, loc },
      right: test("function"),
      type: BOOL,
      loc,
    };
    stmts.push({
      kind: "if",
      cond: { kind: "unary", op: "!", operand: isObject, type: BOOL, loc },
      then: [throwType(str("Reflect.get called on non-object", loc), loc)],
      else_: null,
      loc,
    });
  }
  const read = checkedDynKeyGet(L, { kind: "dynKeyGet", key, value: t(), type: DYN, loc });
  return { kind: "seqExpr", stmts, result: read, type: DYN, loc };
}
