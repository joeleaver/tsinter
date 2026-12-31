/* Element writes, ordered record writes and the undefined-receiver write guard. */
import { refuseAddedKeyedAccess } from "../rest-keys.js";
import { lowerTupleUnionWrite, tupleIndexRefusal, tupleNumberIndices, tupleUnionIndices } from "./tuple-union-index.js";
import { lowerRecordUnionWrite, recordUnionKeys } from "./record-union-key.js";
import { wideIndex } from "../big-widen.js";
import * as ts from "../../ts7/adapter.js";
import { lateKey, symbolKeyOf } from "../objmodel/keys.js";
import type { Lowerer } from "../lowerer.js";
import { orderNoteKeyedWrite, orderNoteWrite } from "../record-order/writes.js";
import type { IrRecordShape, SrcLoc } from "../../../ir/nodes.js";
import { orderedShape } from "../record-order/shape.js";
import { noteUndecided, valueMayBeUndef } from "../record-order/undecided.js";
import { storesKeys } from "../record-order/makers.js";
import {
  DYN,
  F64,
  IrExpr,
  IrStmt,
  IrType,
  STRING,
  VOID,
  shapeHasAccessorSlots,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { THIS_BINDING } from "../fn-ctx.js";
import { dynKeyWrite } from "../dyn-key-write.js";
import { listUnderTuple, tupleLiteralIndex } from "./element-access.js";
import { symbolFieldTarget } from "./field-target.js";
import { listUnderTupleRecv } from "./narrowing.js";
import { recordKeyLiteralText, recordKeyTypeLiteralText } from "./keyed-reads.js";
import { keyIs, keyText, lowerKeyValue, provenKey, readableAfter } from "./literal-key.js";
import { otherKeyWrite } from "./other-key.js";
import { holdWriteOperands, staysInWrite } from "./operand-hold.js";
import { pureReemittable } from "./operands.js";
import { probeLower } from "./probes.js";
import { asDynOperand } from "./unary.js";
import { testsMissing } from "./present.js";
import { isThere } from "./surely-there.js";
import { mayHoldSlotUndef, undefinedAsText, isUndefExpr } from "./undef-values.js";
import { undefKeyGuard, undefKeyThrow } from "./undef-guards.js";
import { testedNow } from "./carried-tests.js";

/** An element write's parts: the target `a[i]`, the node whose lowering is
 * the stored value (`right`), and the node the write's location comes from
 * (`at`). `a[i] = v` is `{ left: a[i], right: v, at: the assignment }`; an
 * update (`a[i] += v`, `a[i]++`, exprs/element-update.ts) passes the update
 * node as `right` with its computed value bound to it. */
export interface ElementWriteSite {
  readonly left: ts.ElementAccessExpression;
  readonly right: ts.Expression;
  readonly at: ts.Node;
}

/** `a[i] = v` in statement position → arraySet (element writes, like local
   * assignment, produce no value in our subset). */
  export function lowerElementWrite(L: Lowerer, expr: ts.BinaryExpression): IrStmt {
    return lowerElementWriteAt(L, { left: expr.left as ts.ElementAccessExpression, right: expr.right, at: expr });
  }

  /** The element write of `site` (lowerElementWrite's body). */
  export function lowerElementWriteAt(L: Lowerer, site: ElementWriteSite): IrStmt {
    return undefWriteGuard(L, lowerElementWriteRaw(L, site));
  }

  function lowerElementWriteRaw(L: Lowerer, expr: ElementWriteSite): IrStmt {
    const target = expr.left;
    // Symbol-keyed property WRITES (`this[kLimit] = v`): the read path's
    // twin — a statically-resolvable unique-symbol key declared on the
    // receiver's class writes the hidden field slot; everything else keeps
    // the fence (static shapes have no symbol-keyed storage).
    if (L.mapTypeOf(L.typeOf(target.argumentExpression))?.kind === "symbol") {
      const fieldT = symbolFieldTarget(L, target);
      if (fieldT) {
        const value = L.lowerExprExpecting(expr.right, fieldT.fieldType);
        return L.fieldSetStmt(fieldT, value, locOf(expr.at), target);
      }
      // A dynamic receiver: the symbol's reserved key, through the keyed
      // write (stream-chain's `fn[flushSymbol] = 1`).
      if (L.sharedDynamic && !L.engine) {
        const rIr = L.mapTypeOf(L.typeOf(target.expression));
        if (rIr === null || rIr.kind === "dyn" || rIr.kind === "jsval") {
          const obj = asDynOperand(L.lowerExpr(target.expression));
          const key = obj.type.kind === "dyn" ? symbolKeyOf(L, target.argumentExpression) : null;
          if (key !== null) {
            const value = L.coerceToExpected(L.lowerExpr(expr.right), DYN);
            if (value.type.kind === "dyn") {
              return { kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.keySet", args: [obj, key, value], type: VOID, loc: locOf(expr.at) }, loc: locOf(expr.at) };
            }
          }
        }
      }
      L.unsupported(
        "SC1090",
        target,
        "symbol-keyed property writes outside class fields keyed by a module-level `const k = Symbol('desc')` (static shapes have no symbol-keyed storage)",
      );
    }
    const receiverIr = L.mapTypeOf(L.typeOf(target.expression));
    if (receiverIr?.kind === "jsval") {
      const obj = L.lowerExpr(target.expression);
      // Dispatch follows the RUNTIME world (383(d)): a checker-'any'
      // receiver whose value LOWERED checked-dynamic takes the dyn keyed
      // write — the routed JSVAL arm lands it on the real engine object.
      if (obj.type.kind === "dyn") {
        const loc = locOf(expr.at);
        const rawKey = L.lowerExpr(target.argumentExpression);
        const key: IrExpr =
          rawKey.type.kind === "f64" || rawKey.type.kind === "bool" || rawKey.type.kind === "dyn"
            ? { kind: "toString", operand: rawKey, type: STRING, loc: rawKey.loc }
            : rawKey;
        if (key.type.kind !== "string") {
          L.unsupported("SC1090", target.argumentExpression, `'${L.fmt(key.type)}'-typed keys in keyed writes through 'unknown' values`);
        }
        const value = L.coerceToExpected(L.lowerExpr(expr.right), DYN);
        if (value.type.kind !== "dyn") {
          L.unsupported("SC1100", expr.right, `assigning '${L.fmt(value.type)}' values through 'unknown' receivers`);
        }
        return {
          kind: "exprStmt",
          expr: { kind: "libCall", fn: "dyn.keySet", args: [obj, lateKey(key), value], type: VOID, loc },
          loc,
        };
      }
      const key = L.jsvalIn(L.lowerExpr(target.argumentExpression), target.argumentExpression);
      const value = L.jsvalIn(L.lowerExpr(expr.right), expr.right);
      const loc = locOf(expr.at);
      return { kind: "exprStmt", expr: { kind: "jsOp", op: "setIdx", args: [obj, key, value], type: VOID, loc }, loc };
    }
    // A checked-dynamic receiver TYPE (`unknown[]` and the collapsed
    // `(string | object)[]` map to DYN wholesale now): the dyn keyed
    // write — dyn.keySet. Number keys canonicalize through the JS-exact
    // formatter; ARR receivers take canonical index keys as element
    // set/extend (undefined-hole padding, JS's length growth exactly),
    // OBJ receivers set the member, and the runtime throws Node's
    // TypeErrors on every other kind. Values convert into the checked-dynamic tree;
    // unconvertible ones fence per site (the dynFrom stance).
    if (receiverIr?.kind === "dyn") {
      const obj = L.lowerExpr(target.expression);
      if (obj.type.kind === "dyn") {
        const loc = locOf(expr.at);
        let key = L.lowerExpr(target.argumentExpression);
        if (key.type.kind === "f64") key = L.ensureString(key, target.argumentExpression);
        if (key.type.kind !== "string") {
          L.unsupported("SC1090", target.argumentExpression, "indexing with non-string or non-number keys");
        }
        const value = L.coerceToExpected(L.lowerExpr(expr.right), DYN);
        if (value.type.kind !== "dyn") {
          L.unsupported(
            "SC1101",
            expr.right,
            `storing '${L.fmt(value.type)}' values in a checked-dynamic array (the value cannot convert into the checked-dynamic tree)`,
          );
        }
        return { kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.keySet", args: [obj, key, value], type: VOID, loc }, loc };
      }
    }
    // Typed-array element write `b[i] = v` — bytesSet: the value is an f64
    // the runtime coerces JS-exactly; invalid indices trap (no appends —
    // typed arrays are fixed-length; JS would ignore the write).
    if (receiverIr?.kind === "bytes") {
      const recv = L.lowerExpr(target.expression);
      // The write twin: a typed-array .d.ts surface whose VALUE is a
      // handle takes the engine keyed write.
      if (recv.type.kind === "jsval") {
        const key = L.jsvalIn(L.lowerExpr(target.argumentExpression), target.argumentExpression);
        const value = L.jsvalIn(L.lowerExpr(expr.right), expr.right);
        const loc = locOf(expr.at);
        return { kind: "exprStmt", expr: { kind: "jsOp", op: "setIdx", args: [recv, key, value], type: VOID, loc }, loc };
      }
      const index = wideIndex(L, L.lowerExpr(target.argumentExpression));
      if (index.type.kind !== "f64") {
        L.unsupported("SC1090", target.argumentExpression, "indexing with non-number keys");
      }
      const value = L.lowerExprExpecting(expr.right, F64);
      return { kind: "bytesSet", arr: recv, index, value, loc: locOf(expr.at) };
    }
    // Tuple element write `t[0] = v`: a positional-field write (recordSet)
    // — literal indices only, like the read.
    if (receiverIr?.kind === "record") {
      const shape = L.shapes.get(receiverIr.shapeId);
      // A record/tuple-typed .d.ts surface whose VALUE is an island
      // handle: the engine keyed write (the read dispatch's twin), never
      // a recordSet/recordKeySet over a jsval.
      if (shape) {
        const obj = L.lowerExpr(target.expression);
        if (obj.type.kind === "jsval") {
          const key = L.jsvalIn(L.lowerExpr(target.argumentExpression), target.argumentExpression);
          const value = L.jsvalIn(L.lowerExpr(expr.right), expr.right);
          const loc = locOf(expr.at);
          return { kind: "exprStmt", expr: { kind: "jsOp", op: "setIdx", args: [obj, key, value], type: VOID, loc }, loc };
        }
        // A record-mapped CHECKER type over a VALUE living in the checked-dynamic tree (a
        // JS file-scope object-literal global): the checked-dynamic keyed
        // write — dyn.keySet (later writes win, insertion order; Node's
        // TypeErrors on non-object receivers), the value converting into
        // the checked-dynamic tree. Literal and runtime keys alike: the checked-dynamic tree's key set is
        // open, so no declared-field collision analysis applies.
        if (obj.type.kind === "dyn") {
          const loc = locOf(expr.at);
          const litKey = recordKeyLiteralText(target.argumentExpression);
          let key: IrExpr =
            litKey !== null
              ? { kind: "strLit", value: litKey, type: STRING, loc: locOf(target.argumentExpression) }
              : L.lowerExpr(target.argumentExpression);
          if (key.type.kind === "f64") key = L.ensureString(key, target.argumentExpression);
          if (key.type.kind !== "string") {
            L.unsupported("SC1090", target.argumentExpression, "indexing records with non-string or non-number keys");
          }
          const value = L.coerceToExpected(L.lowerExpr(expr.right), DYN);
          if (value.type.kind !== "dyn") {
            L.unsupported(
              "SC1101",
              expr.right,
              `storing '${L.fmt(value.type)}' values in a checked-dynamic object (the value cannot convert into the checked-dynamic tree)`,
            );
          }
          return { kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.keySet", args: [obj, key, value], type: VOID, loc }, loc };
        }
        // A list under a tuple type (GH #1318): the list's own element.
        const list = shape.tuple === true ? listUnderTupleRecv(L, target.expression, obj, false) : null;
        if (list !== null) {
          return listElementWrite(L, expr, target, list, listUnderTuple(L, target, list.type, receiverIr, shape));
        }
      }
      if (shape?.tuple) {
        const idx = tupleLiteralIndex(target.argumentExpression);
        const union = idx === null ? tupleUnionIndices(L, target.argumentExpression, shape) : null;
        if (union !== null) return lowerTupleUnionWrite(L, expr, target, shape, union);
        const every = idx === null ? tupleNumberIndices(L, target.argumentExpression, shape) : null;
        if (every !== null) return lowerTupleUnionWrite(L, expr, target, shape, every, true);
        if (idx === null) {
          L.unsupported(
            "SC1090",
            target.argumentExpression,
            tupleIndexRefusal(target.argumentExpression),
          );
        }
        const fieldType = shape.fields.find((f) => f.name === String(idx))?.type;
        if (fieldType === undefined) L.badType(target, L.typeOf(target));
        const obj = L.lowerExpr(target.expression);
        const value = L.lowerExprExpecting(expr.right, fieldType);
        return {
          kind: "recordSet",
          obj,
          shapeId: receiverIr.shapeId,
          field: String(idx),
          value,
          loc: locOf(expr.at),
        };
      }
      // Dynamic keyed write `r[k] = v` — index-signature shapes only (a
      // declared-only shape's writable key set is closed; spell the field).
      // A LITERAL declared key is the bracket spelling of a field write.
      // Values flow into the index-value slot (dyn slots convert, typed
      // slots coerce); declared-key collisions at runtime validate against
      // the field's type through the emitted helper (a mismatch throws the
      // catchable TypeError — SEMANTICS.md).
      if (shape && !shape.tuple) {
        // Literal keys — string literals AND numeric literals in their
        // canonical string spelling (`b[1] = v` writes field/key "1", JS's
        // own key derivation) — name declared fields directly. A key
        // IDENTIFIER whose TYPE proves one literal (a literal-typed const,
        // a keyof-constrained type parameter bound to a literal inside a
        // generic instance — `set(o, "a", v)`'s body writing `o[k] = v`)
        // is the same static field write.
        refuseAddedKeyedAccess(L, target.argumentExpression, shape);
        const typedKey = recordKeyLiteralText(target.argumentExpression) ??
          recordKeyTypeLiteralText(L, target.argumentExpression);
        // On a record with no declared field, a key that may not hold its
        // type's literal is the run-time key it is: nothing to collide with.
        const litKey = typedKey !== null && shape.fields.length === 0 && !provenKey(L, target.argumentExpression, typedKey) ? null : typedKey;
        if (litKey !== null) {
          const field = shape.fields.find((f) => f.name === litKey);
          if (field) {
            const obj = L.lowerExpr(target.expression);
            const loc = locOf(expr.at);
            const write = (o: IrExpr, name: string, value: IrExpr, guard = false): IrStmt =>
              orderedRecordWrite(L, { kind: "recordSet", obj: o, shapeId: receiverIr.shapeId, field: name, value, loc }, guard);
            if (provenKey(L, target.argumentExpression, litKey)) return write(obj, litKey, L.lowerExprExpecting(expr.right, field.type), true);
            return unprovenKeyWrite(L, target.expression, keySetReceiver(L, obj, receiverIr, target), shape, target.argumentExpression, litKey, loc,
              () => L.lowerExprExpecting(expr.right, field.type), (o, v) => write(o, litKey, v), write);
          }
        }
        // A key whose TYPE is a union of literals naming declared fields
        // (`out[k] = v`, `k: "step" | "snap"`) cannot miss: one static field
        // write per key, whatever the other fields' types.
        const unionKeys = litKey === null ? recordUnionKeys(L, target.argumentExpression, shape) : null;
        if (unionKeys !== null) return lowerRecordUnionWrite(L, expr, target, shape, unionKeys);
        if (!shape.indexValue) {
          // A SIGNATURE-FREE shape whose declared fields share ONE type
          // writes through the same per-shape dispatch (the mockable-clock
          // module shape: `mocked[functionality] = implementation` over a
          // table of same-signature closures). A key naming no declared
          // field throws the catchable TypeError — JS would ADD the
          // property, which a monomorphic struct cannot (the SEMANTICS.md
          // keyed-write-miss divergence). Mixed-type and accessor-carrying
          // shapes keep the fence.
          const common =
            shape.fields.length > 0 &&
            !shapeHasAccessorSlots(shape) &&
            shape.fields.every((f) => typeEquals(f.type, shape.fields[0]!.type))
              ? shape.fields[0]!.type
              : null;
          if (!common) {
            L.unsupported(
              "SC1090",
              target,
              "dynamic keyed writes to records without an index signature (declared fields of ONE shared type dispatch by key — spell the field name otherwise)",
            );
          }
          const obj = keySetReceiver(L, L.lowerExpr(target.expression), receiverIr, target);
          let key: IrExpr =
            litKey !== null && provenKey(L, target.argumentExpression, litKey)
              ? { kind: "strLit", value: litKey, type: STRING, loc: locOf(target.argumentExpression) }
              : L.lowerExpr(target.argumentExpression);
          // Runtime number/boolean/dyn keys stringify — ToPropertyKey,
          // exactly the index-signature path's rule.
          if (key.type.kind === "f64") key = L.ensureString(key, target.argumentExpression);
          if (key.type.kind === "bool" || key.type.kind === "dyn") {
            key = { kind: "toString", operand: key, type: STRING, loc: locOf(target.argumentExpression) };
          }
          if (key.type.kind !== "string") {
            L.unsupported("SC1090", target.argumentExpression, "indexing records with non-string or non-number keys");
          }
          const value = L.coerceInto(expr.right, L.lowerExpr(expr.right), common);
          if (!typeEquals(value.type, common)) L.badType(expr.right, L.typeOf(expr.right));
          const asText = undefinedAsText(key, key.loc);
          const keyed: IrStmt = { kind: "recordKeySet", obj, shapeId: receiverIr.shapeId, key: asText, value, written: true, loc: locOf(expr.at) };
          if (valueMayBeUndef(L, value)) noteUndecided(L, receiverIr.shapeId, null, keyed.loc);
          storesKeys(keyed, receiverIr.shapeId);
          // (#235 review) an ordered record gets a deleted key back
          if (orderedShape(L, receiverIr.shapeId) !== null) {
            const kloc = locOf(expr.at);
            const stmts: IrStmt[] = [];
            const [o2, k2, v2] = holdWriteOperands(L, [obj, asText, value], "%kw", kloc, stmts) as [IrExpr, IrExpr, IrExpr];
            // (the caller's guard does not look into a block)
            stmts.push(undefWriteGuard(L, { ...keyed, obj: o2, key: k2, value: v2 } as IrStmt), ...orderNoteKeyedWrite(L, o2, receiverIr.shapeId, k2, kloc));
            return { kind: "block", body: stmts, loc: kloc };
          }
          return keyed;
        }
        // A LITERAL key naming no declared field is a pure overflow insert
        // — no collision to validate. Runtime keys must be able to collide
        // with every declared field: dyn slots validate through the
        // dynCheck walker (fields must be dyn-convertible — the same
        // convertibility the read needs); typed slots write through
        // directly, so every field must BE the index-value type.
        const overflowOnly = litKey !== null;
        const writable =
          overflowOnly ||
          (shape.indexValue.kind === "dyn"
            ? shape.fields.every((f) => L.dynConvertible(f.type))
            : shape.fields.every((f) => typeEquals(f.type, shape.indexValue!)));
        if (!writable) {
          L.unsupported(
            "SC1090",
            target,
            `dynamic keyed writes to '${L.fmt(receiverIr)}' (a declared field's type cannot take the index signature's value at runtime)`,
          );
        }
        const obj = keySetReceiver(L, L.lowerExpr(target.expression), receiverIr, target);
        let key =
          litKey !== null
            ? ({ kind: "strLit", value: litKey, type: STRING, loc: locOf(target.argumentExpression) } satisfies IrExpr)
            : L.lowerExpr(target.argumentExpression);
        // Runtime NUMBER keys canonicalize through the JS-exact formatter
        // (o[n] = v writes o[String(n)] — the number-keyed-signature path).
        if (key.type.kind === "f64") key = L.ensureString(key, target.argumentExpression);
        if (key.type.kind !== "string") {
          L.unsupported("SC1090", target.argumentExpression, "indexing records with non-string or non-number keys");
        }
        const indexValue = shape.indexValue;
        if (litKey !== null && !provenKey(L, target.argumentExpression, litKey)) {
          const loc = locOf(expr.at);
          return unprovenKeyWrite(L, target.expression, obj, shape, target.argumentExpression, litKey, loc,
            () => L.intoIndexValueSlot(L.lowerExpr(expr.right), indexValue, expr.right),
            (o, v) => ({ kind: "recordKeySet", obj: o, shapeId: shape.id, key, value: v, overflowOnly: true, loc }),
            (o, name, v) => orderedRecordWrite(L, { kind: "recordSet", obj: o, shapeId: shape.id, field: name, value: v, loc }, false));
        }
        const value = L.intoIndexValueSlot(L.lowerExpr(expr.right), indexValue, expr.right);
        return {
          kind: "recordKeySet",
          obj,
          shapeId: receiverIr.shapeId,
          key,
          value,
          ...(overflowOnly ? { overflowOnly: true as const } : {}),
          loc: locOf(expr.at),
        };
      }
    }
    // Keyed write `d[k] = v` on a CHECKED-DYNAMIC receiver (a JS `any`
    // dictionary — the Object.create(null) memo-table idiom writes
    // `result[key] = value`): dyn.keySet (dyn-key-write.ts). An UNMAPPED
    // checker type (static `any` — mapTypeOf answers null without
    // --dynamic) probes the receiver's own lowered world: a dyn value takes
    // the same write, anything else falls through to the fences.
    if (receiverIr?.kind === "dyn" || receiverIr === null) {
      const obj = receiverIr !== null ? L.lowerExpr(target.expression) : probeLower(L, target.expression);
      if (obj !== null && obj.type.kind === "dyn") return dynKeyWrite(L, obj, target, expr);
    }
    if (receiverIr?.kind !== "array") {
      L.unsupported("SC1090", target, "assignment to non-array elements");
    }
    const arr = L.lowerExpr(target.expression);
    // An array-typed receiver whose value is the dynamic value itself in
    // this pass (a read off a JavaScript literal holding a dynamic-arm
    // value): the same dynamic write (dyn-key-write.ts).
    if (arr.type.kind === "dyn") return dynKeyWrite(L, arr, target, expr);
    // The write twin of the island element read: an array-typed .d.ts
    // surface whose VALUE is a handle takes the engine keyed write, never
    // a static arraySet over a jsval.
    if (arr.type.kind === "jsval") {
      const key = L.jsvalIn(L.lowerExpr(target.argumentExpression), target.argumentExpression);
      const value = L.jsvalIn(L.lowerExpr(expr.right), expr.right);
      const loc = locOf(expr.at);
      return { kind: "exprStmt", expr: { kind: "jsOp", op: "setIdx", args: [arr, key, value], type: VOID, loc }, loc };
    }
    return listElementWrite(L, expr, target, arr, receiverIr.elem);
  }

/** `arr[i] = v`, `arr` the lowered receiver of `target` and `elem` its element
   * type. */
  function listElementWrite(L: Lowerer, expr: ElementWriteSite, target: ts.ElementAccessExpression, arr: IrExpr, elem: IrType): IrStmt {
    const index = wideIndex(L, L.lowerExpr(target.argumentExpression));
    if (index.type.kind !== "f64") {
      L.unsupported("SC1090", target.argumentExpression, "indexing with non-number keys");
    }
    // The value flows into the element slot like an assignment: union
    // elements wrap plain arm values.
    const value = L.lowerExprExpecting(expr.right, elem);
    if (!typeEquals(value.type, elem)) {
      L.badType(expr.right, L.typeOf(expr.right));
    }
    return { kind: "arraySet", arr, index, value, loc: locOf(expr.at) };
  }

/** GH #239: a keyed write whose receiver's static type (a cast such as
 * `x as Record<string, unknown>`) names an index-signature shape while the
 * value is a record of another shape — a closed record keeps its own struct
 * through the cast, so the key has nowhere to go. Node adds the property;
 * the write refuses by name rather than miscompiling. */
export function keySetReceiver(L: Lowerer, obj: IrExpr, receiverIr: IrType, at: ts.Node): IrExpr {
  // Only a RECORD of another shape is the ICE's case; a dynamic receiver
  // (a JavaScript value the lowering keeps dynamic) writes as before.
  if (typeEquals(obj.type, receiverIr) || obj.type.kind !== "record") return obj;
  L.unsupported(
    "SC1090",
    at,
    `a key added to a '${L.fmt(obj.type)}' through a cast to '${L.fmt(receiverIr)}' (the value keeps its own fixed fields, so the new key has nowhere to go — JavaScript adds the property)`,
  );
}

/** `r[k] = v` with `k` typed as the one literal `name`, which it may no
 * longer hold (literal-key.ts): the receiver, the key and the value
 * evaluate once each, in that order; `same` stores where the key is
 * `name`, and `store` writes the field another key names. */
function unprovenKeyWrite(
  L: Lowerer, recvNode: ts.Expression, obj: IrExpr, shape: IrRecordShape, keyNode: ts.Expression, name: string, loc: SrcLoc,
  lowerValue: () => IrExpr, same: (o: IrExpr, v: IrExpr) => IrStmt, store: (o: IrExpr, field: string, v: IrExpr) => IrStmt,
): IrStmt {
  const body: IrStmt[] = [];
  const bind = (label: string, init: IrExpr): IrExpr => {
    const t = L.declareHiddenLocal(label, init.type);
    body.push({ kind: "varDecl", localId: t.id, init, loc });
    return { kind: "varRef", localId: t.id, type: init.type, loc };
  };
  const key = lowerKeyValue(L, keyNode);
  const value = lowerValue();
  const o = readableAfter(L, recvNode, obj, [key, value]) ? testedNow(obj, body) : bind("%rko", obj);
  const k = bind("%rkk", key);
  const v = bind("%rkv", value);
  const other = otherKeyWrite(L, o, shape, keyText(L, k, keyNode, loc), v, [name], loc, (field, value) => store(o, field, value));
  body.push(...keyWriteGuard(L, obj, o, k, loc), { kind: "if", cond: keyIs(k, name, loc), then: [same(o, v)], else_: [other], loc });
  return { kind: "block", body, loc };
}

/** The receiver test of a write by a key its type may not name
 * (SEMANTICS.md S162), after the receiver, the key and the value
 * evaluated: where `obj` (held in `o`) may hold its slot's undefined,
 * Node's TypeError naming the key `k`, before the key meets a field. `this` never holds it. */
export function keyWriteGuard(L: Lowerer, obj: IrExpr, o: IrExpr, k: IrExpr, loc: SrcLoc): IrStmt[] {
  if (!mayHoldSlotUndef(obj) || (obj.kind === "varRef" && obj.localId === L.bindingIn(L.ctx, THIS_BINDING)?.id)) return [];
  // (the shared helper spells the key: none of that code at each write)
  return [undefKeyGuard(L, o, "set", k, loc, true)];
}

export function orderedRecordWrite(L: Lowerer, write: IrStmt & { kind: "recordSet" }, receiverGuard: boolean): IrStmt {
  const wrap = (w: IrStmt): IrStmt => (receiverGuard ? undefWriteGuard(L, w) : w);
  if (valueMayBeUndef(L, write.value)) noteUndecided(L, write.shapeId, write.field, write.loc);
  storesKeys(write, write.shapeId);
  const shape = orderedShape(L, write.shapeId);
  // (#235 review: a required field too — a `delete` can have removed its key)
  if (shape === null || !shape.fields.some((f) => f.name === write.field)) return wrap(write);
  const loc = write.loc;
  const stmts: IrStmt[] = [];
  const [o, value] = holdWriteOperands(L, [write.obj, write.value], "%ordw", loc, stmts) as [IrExpr, IrExpr];
  const writePrefix = stmts.length; // S156: guarded together past here (IrStmt block)
  const note = orderNoteWrite(L, o, write.shapeId, write.field, value, loc);
  if (note.length > 0) {
    // A receiver holding undefined throws in the write itself, below.
    stmts.push(...(mayHoldSlotUndef(o) ? [{ kind: "if", cond: isUndefExpr(o, true, loc), then: note, else_: null, loc } as IrStmt] : note));
  }
  stmts.push(wrap({ ...write, obj: o, value }));
  return { kind: "block", body: stmts, writePrefix, loc };
}

/** `write` with its operands held where the key or the value may change
 * which record the receiver reads. The passes that wrap a keyed write
 * (record-order/, record-attrs/, integrity-writes.ts) read the receiver
 * after both. */
export function steadyKeyWrite(L: Lowerer, write: IrStmt & { kind: "recordKeySet" }): IrStmt {
  const { obj, key, value, loc } = write;
  if (!pureReemittable(obj) || staysInWrite(L, obj, [key, value])) return write;
  const body: IrStmt[] = [];
  const [o, k, v] = holdWriteOperands(L, [obj, key, value], "%kw", loc, body) as [IrExpr, IrExpr, IrExpr];
  return { kind: "block", body: [...body, { ...write, obj: o, key: k, value: v }], loc };
}

/** Unit U (SEMANTICS.md S119 (a)): a write through a receiver that may hold
 * its slot's undefined throws Node's catchable `Cannot set properties of
 * undefined (setting '<key>')`, after the key and the value evaluated, as
 * V8 does. `this` never holds it. The test is inline; the throw is an
 * interned helper per key spelling (a run-time key's helper takes it). */
export function undefWriteGuard(L: Lowerer, write: IrStmt): IrStmt {
  if (write.kind !== "arraySet" && write.kind !== "recordSet" && write.kind !== "fieldSet" && write.kind !== "recordKeySet") return write;
  // ToPropertyKey of a key holding undefined is the text "undefined".
  if (write.kind === "recordKeySet") write = { ...write, key: undefinedAsText(write.key, write.loc) };
  // (backend/shared/missing/ tests a record written by a key, each operand at its place)
  if (write.kind === "recordKeySet" && write.written === true && (isThere(write.obj) || testsMissing(L))) return steadyKeyWrite(L, write);
  const obj = write.kind === "arraySet" ? write.arr : write.obj;
  if (!mayHoldSlotUndef(obj)) return write.kind === "recordKeySet" ? steadyKeyWrite(L, write) : write;
  // The current function's OWN this-binding, looked up without
  // resolveThis's capture threading: a write through `this` already
  // resolved it while lowering `obj`. A speculative resolveThis from a
  // JavaScript function instance lowered nested inside a method (commander's
  // suggestSimilar → editDistance, first called from a Command method)
  // walked down to the method's `this`, threaded it through the
  // capture-less instance and reached a fence on the synthetic
  // this-binding — a compiler crash.
  if (obj.kind === "varRef" && obj.localId === L.bindingIn(L.ctx, THIS_BINDING)?.id) return write;
  const loc = write.loc;
  const stmts: IrStmt[] = [];
  const keyed = write.kind === "arraySet" ? write.index : write.kind === "recordKeySet" ? write.key : null;
  const held = holdWriteOperands(L, keyed === null ? [obj, write.value] : [obj, keyed, write.value], "%undef", loc, stmts);
  const o = held[0]!;
  const key = keyed === null ? null : held[1]!;
  const value = held[held.length - 1]!;
  let call: IrExpr;
  const staticKey = write.kind === "recordSet" || write.kind === "fieldSet" ? write.field : key?.kind === "numLit" ? String(key.value) : key?.kind === "strLit" ? key.value : null;
  if (staticKey !== null) {
    const name = `undefset:${staticKey}`;
    let fn = L.retagHelpers.get(name);
    if (!fn) {
      fn = `%undef.set.${L.retagHelpers.size}`;
      L.retagHelpers.set(name, fn);
      const message: IrExpr = { kind: "strLit", value: `Cannot set properties of undefined (setting '${staticKey}')`, type: STRING, loc };
      L.liftedFns.push({
        name: fn, params: [], returnType: VOID, locals: [], loc,
        body: [{ kind: "throw", value: { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc }, loc }],
      });
    }
    call = { kind: "call", callee: fn, args: [], type: VOID, loc };
  } else call = undefKeyThrow(L, "set", key!, loc);
  stmts.push({ kind: "if", cond: isUndefExpr(o, false, loc), then: [{ kind: "exprStmt", expr: call, loc }], else_: null, loc });
  if (write.kind === "arraySet") stmts.push({ ...write, arr: o, index: key!, value });
  else if (write.kind === "recordKeySet") stmts.push({ ...write, obj: o, key: key!, value });
  else stmts.push({ ...write, obj: o, value });
  return { kind: "block", body: stmts, loc };
}
