/* A computed key of a destructuring pattern (`{ [k]: x } = o`) whose value
 * may not be the name its type spelled (exprs/literal-key.ts). */
import type * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { type IrExpr, type IrRecordShape, type IrStmt, STRING } from "../../../ir/nodes.js";
import { constantGuard, keyIs, keyText, lowerKeyValue, unprovenName } from "../exprs/literal-key.js";
import { otherKeyRead } from "../exprs/other-key.js";

type Key = ts.PropertyName | ts.BindingName;

/** Stops the program, at the element's place in the pattern, unless the
 * key holds `name`: for a source or a pattern (a rest element, which
 * leaves the named keys out) that only the one name fits. */
export function guardPatternKey(L: Lowerer, prop: Key, name: string, out: IrStmt[]): void {
  if (unprovenName(L, prop, name)) out.push(...constantGuard(L, prop.expression, name, "a computed key of a destructuring pattern"));
}

/** An element's read of `obj`, a record: `read` where the key holds
 * `name`, the field it really names otherwise. The key is evaluated once,
 * before the read. */
export function patternRead(L: Lowerer, prop: Key, name: string, read: IrExpr, obj: IrExpr, shape: IrRecordShape, hasRest: boolean, out: IrStmt[]): IrExpr {
  if (!unprovenName(L, prop, name)) return read;
  if (hasRest || shape.tuple) {
    guardPatternKey(L, prop, name, out);
    return read;
  }
  const loc = locOf(prop);
  const init = lowerKeyValue(L, prop.expression);
  const key = L.declareHiddenLocal("%rkk", init.type);
  out.push({ kind: "varDecl", localId: key.id, init, loc });
  const k: IrExpr = { kind: "varRef", localId: key.id, type: init.type, loc };
  return { kind: "ternary", cond: keyIs(k, name, loc), then: read, else_: otherKeyRead(L, obj, shape, keyText(L, k, prop.expression, loc), read.type, loc), type: read.type, loc };
}

/** The key text an element reads a dynamic source with. */
export function patternKeyText(L: Lowerer, prop: Key, name: string): IrExpr {
  const loc = locOf(prop);
  return unprovenName(L, prop, name)
    ? keyText(L, lowerKeyValue(L, prop.expression), prop.expression, loc)
    : { kind: "strLit", value: name, type: STRING, loc };
}
