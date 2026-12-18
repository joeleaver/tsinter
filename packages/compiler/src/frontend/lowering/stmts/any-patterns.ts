/* Binding patterns over an `any` source whose keys or defaults run compiled
 * code (a call, a binding read, an object holding one): lowered element by
 * element, so each key and default runs at its own place in the pattern. A
 * pattern with only literal defaults keeps the synthesized pattern
 * (jsval-patterns.ts), which would evaluate a binding read before the
 * pattern starts (GH #644: `{ a = f(), b = y }` where f writes y). */
import { unprovenName } from "../exprs/literal-key.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, IrStmt, JSVAL, STRING } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { asDynOperand } from "../exprs/unary.js";
import { applyBindingDefault } from "./binding-defaults.js";
import { lowerArrayBindingPattern } from "./binding-pattern-array.js";
import { patternKeyNameOf } from "./destructure-common.js";
import { bindJsvalName, enginePatternSpec } from "./jsval-patterns.js";

/** Lowers the pattern here when it needs to be (the file header); false,
 * with nothing emitted, leaves it to the synthesized pattern. */
export function lowerAnyPatternElements(
  L: Lowerer,
  pattern: ts.ArrayBindingPattern | ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  isLet: boolean,
  out: IrStmt[],
  dynSpell?: string,
): boolean {
  if (!L.sharedDynamic || L.engine) return false;
  const spec = enginePatternSpec(L, pattern);
  if (spec !== null && spec.extras.length === 0) return false;
  if (ts.isArrayBindingPattern(pattern)) {
    lowerArrayBindingPattern(L, pattern, () => asDynOperand(srcRef()), DYN, isLet, out, dynSpell);
    return true;
  }
  lowerObjectElements(L, pattern, srcRef, isLet, out);
  return true;
}

function lowerObjectElements(
  L: Lowerer,
  pattern: ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  isLet: boolean,
  out: IrStmt[],
): void {
  const hasRest = pattern.elements.some((el) => el.dotDotDotToken !== undefined);
  /** The property keys a rest element leaves out, on the dynamic tier. */
  const consumed: IrExpr[] = [];
  for (const el of pattern.elements) {
    if (el.name === undefined) continue;
    const loc = locOf(el);
    if (el.dotDotDotToken) {
      const rest: IrExpr = {
        kind: "libCall",
        fn: "dyn.assignExcept",
        args: [{ kind: "dynObjLit", fields: [], type: DYN, loc }, asDynOperand(srcRef()), { kind: "dynArrLit", elems: consumed, type: DYN, loc }],
        type: DYN,
        loc,
      };
      bindRead(L, el.name, L.coerceInto(el, rest, JSVAL), isLet, out);
      continue;
    }
    const prop = el.propertyName ?? (el.name as ts.Identifier);
    const name = patternKeyNameOf(L, prop);
    const folded = name !== null && unprovenName(L, prop, name) ? null : name; // a run-time key
    let read: IrExpr;
    if (folded !== null) {
      read = { kind: "jsOp", op: "getProp", name: folded, args: [srcRef()], type: JSVAL, loc };
      if (hasRest) consumed.push({ kind: "dynFrom", value: { kind: "strLit", value: folded, type: STRING, loc }, type: DYN, loc });
    } else {
      if (!ts.isComputedPropertyName(prop)) L.unsupported("SC1031", el, "destructuring with keys that are no property name");
      let key = L.jsvalIn(L.lowerExpr(prop.expression), prop.expression);
      if (hasRest) {
        // The rest leaves this key out too: one ToPropertyKey, kept.
        const kept = L.declareHiddenLocal("%dkey", DYN);
        out.push({ kind: "varDecl", localId: kept.id, init: { kind: "libCall", fn: "dyn.propKey", args: [asDynOperand(key)], type: DYN, loc }, loc });
        const keyRef: IrExpr = { kind: "varRef", localId: kept.id, type: DYN, loc };
        consumed.push(keyRef);
        key = L.coerceInto(el, keyRef, JSVAL);
      }
      read = { kind: "jsOp", op: "getIdx", args: [srcRef(), key], type: JSVAL, loc };
    }
    if (el.initializer) {
      const got = L.declareHiddenLocal("%dget", JSVAL);
      out.push({ kind: "varDecl", localId: got.id, init: read, loc });
      read = applyBindingDefault(L, el, { kind: "varRef", localId: got.id, type: JSVAL, loc }, out);
    }
    bindRead(L, el.name, read, isLet, out);
  }
}

/** Binds a read `any` value: a name, or a nested pattern through its own temp. */
function bindRead(L: Lowerer, name: ts.BindingName, read: IrExpr, isLet: boolean, out: IrStmt[]): void {
  if (ts.isIdentifier(name)) bindJsvalName(L, name, read, isLet, out);
  else L.bindPatternTarget(name, read, isLet, out);
}
