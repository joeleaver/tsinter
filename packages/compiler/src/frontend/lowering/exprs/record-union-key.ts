/* Record indexing by a union of literal keys: `out[k]` with
 * `k: "step" | "snap"` (or `0 | 1` on a record with numeric keys). Neither
 * the read nor the write needs the dynamic keyed machinery and its
 * one-shared-field-type rule: the checker types the
 * read as the union of the named fields' types, and the write's value as
 * the intersection of them, so every branch is an ordinary field access.
 * The receiver, the key and (for a write) the value evaluate once, in
 * that order; a run-time test of the key picks the field, and a key that is
 * none of the named ones (a type is not a proof: literal-key.ts) goes the
 * way of other-key.ts. Each branch of
 * a write goes through orderedRecordWrite, so an optional field's key
 * takes Node's place in the key order (SEMANTICS.md S091). The tuple twin
 * is tuple-union-index.ts. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, F64, type IrExpr, type IrRecordShape, type IrStmt, STRING, type SrcLoc, shapeHasAccessorSlots, typeEquals } from "../../../ir/nodes.js";
import { keySetReceiver, keyWriteGuard, orderedRecordWrite, type ElementWriteSite } from "./element-write.js";
import { keyText, receiverThenKey } from "./literal-key.js";
import { otherKeyRead, otherKeyWrite } from "./other-key.js";
import { phantomRead } from "./phantom-read.js";

/** The keys a union-of-literals key names, all of them declared data
 * fields of `shape`, and whether they are numbers (else strings). */
export interface RecordUnionKeys {
  names: string[];
  values: (string | number)[];
  numeric: boolean;
}

/** The keys `node`'s type allows when it is a union of string literals or
 * of number literals, each naming a declared field of `shape` (a record
 * without get/set accessors); else null. */
export function recordUnionKeys(L: Lowerer, node: ts.Expression, shape: IrRecordShape): RecordUnionKeys | null {
  if (shape.tuple || shapeHasAccessorSlots(shape)) return null;
  let t: ts.Type = L.typeOf(node);
  if (t.flags & ts.TypeFlags.TypeParameter) {
    const bound = L.typeParamTsResolver(t);
    if (!bound) return null;
    t = bound;
  }
  const parts: readonly ts.Type[] = t.isUnionType() ? t.getTypes() : [t];
  const names: string[] = [];
  const values: (string | number)[] = [];
  let strings = 0;
  for (const p of parts) {
    let value: string | number;
    if (p.isStringLiteralType()) {
      value = p.value;
      strings++;
    } else if (p.isNumberLiteralType() && Number.isFinite(p.value)) {
      value = p.value;
    } else {
      return null;
    }
    const name = String(value);
    if (!shape.fields.some((f) => f.name === name && f.internal !== true) || names.includes(name)) return null;
    names.push(name);
    values.push(value);
  }
  if (names.length < 2 || (strings !== 0 && strings !== names.length)) return null;
  return { names, values, numeric: strings === 0 };
}

const keyIs = (key: IrExpr, value: string | number, loc: SrcLoc): IrExpr =>
  typeof value === "number"
    ? { kind: "bin", op: "===", left: key, right: { kind: "numLit", value, type: F64, loc }, type: BOOL, loc }
    : { kind: "strEq", negated: false, left: key, right: { kind: "strLit", value, type: STRING, loc }, type: BOOL, loc };

function lowerKey(L: Lowerer, node: ts.Expression, keys: RecordUnionKeys): IrExpr {
  const key = L.lowerExpr(node);
  if (key.type.kind !== (keys.numeric ? "f64" : "string")) L.badType(node, L.typeOf(node));
  return key;
}

/** `r[k]`: the named field, as the read's checker type. */
export function lowerRecordUnionRead(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr, shape: IrRecordShape, keys: RecordUnionKeys): IrExpr {
  const loc = locOf(expr);
  const resultT = L.irTypeOf(expr);
  const key = lowerKey(L, expr.argumentExpression, keys);
  return receiverThenKey(L, expr, obj, key, (o, k) => {
    const field = (j: number): IrExpr => {
      const f = shape.fields.find((x) => x.name === keys.names[j])!;
      const read = phantomRead(L, { kind: "recordGet", obj: o, shapeId: shape.id, field: f.name, type: f.type, loc }, () => resultT);
      return L.coerceInto(expr, read, resultT);
    };
    let chain = otherKeyRead(L, o, shape, keyText(L, k, expr.argumentExpression, loc), resultT, loc);
    for (let j = keys.names.length - 1; j >= 0; j--) {
      chain = { kind: "ternary", cond: keyIs(k, keys.values[j]!, loc), then: field(j), else_: chain, type: resultT, loc };
    }
    return chain;
  });
}

/** `r[k] = v`: the receiver, the key, then the value, evaluated once
 * each; the value stored into the named field. A receiver holding its
 * slot's undefined throws first (keyWriteGuard). */
export function lowerRecordUnionWrite(L: Lowerer, expr: ElementWriteSite, target: ts.ElementAccessExpression, shape: IrRecordShape, keys: RecordUnionKeys): IrStmt {
  const loc = locOf(expr.at);
  const fields = keys.names.map((n) => shape.fields.find((f) => f.name === n)!);
  // A record of another shape behind a cast refuses by name (its fields
  // are not these).
  const obj = keySetReceiver(L, L.lowerExpr(target.expression), { kind: "record", shapeId: shape.id }, target);
  const key = lowerKey(L, target.argumentExpression, keys);
  // One field type for every key: the value lowers into it, as the
  // single-key write's does; otherwise each branch coerces it.
  const common = fields.every((f) => typeEquals(f.type, fields[0]!.type)) ? fields[0]!.type : null;
  const value = common !== null ? L.lowerExprExpecting(expr.right, common) : L.lowerExpr(expr.right);
  const body: IrStmt[] = [];
  const bind = (label: string, init: IrExpr): IrExpr => {
    const local = L.declareHiddenLocal(label, init.type);
    body.push({ kind: "varDecl", localId: local.id, init, loc });
    return { kind: "varRef", localId: local.id, type: init.type, loc };
  };
  const o = bind("%rk", obj);
  const k = bind("%rkk", key);
  const v = bind("%rkv", value);
  const store = (j: number): IrStmt =>
    orderedRecordWrite(L, { kind: "recordSet", obj: o, shapeId: shape.id, field: fields[j]!.name, value: L.coerceInto(expr.right, v, fields[j]!.type), loc }, false);
  let chain: IrStmt = otherKeyWrite(L, o, shape, keyText(L, k, target.argumentExpression, loc), v, keys.names, loc, (field, value) =>
    orderedRecordWrite(L, { kind: "recordSet", obj: o, shapeId: shape.id, field, value, loc }, false));
  for (let j = fields.length - 1; j >= 0; j--) {
    chain = { kind: "if", cond: keyIs(k, keys.values[j]!, loc), then: [store(j)], else_: [chain], loc };
  }
  body.push(...keyWriteGuard(L, obj, o, k, loc), chain);
  return { kind: "block", body, loc };
}
