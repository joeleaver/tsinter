/* checkStmt segment: stores into arrays, bytes, fields and records. */
import { type IrStmt, F64, STRING, typeEquals } from "../nodes.js";
import type { CheckCx } from "./context.js";

/** checkStmt's stores into arrays, bytes, fields and records (arraySet …
 * recordKeySet). */
export function checkStoreStmts(cx: CheckCx, s: IrStmt): void {
  const { classes, records, undefSlots, err, expectType, checkExpr } = cx;
  switch (s.kind) {
      case "arraySet": {
        checkExpr(s.arr);
        checkExpr(s.index);
        checkExpr(s.value);
        expectType(s.index, F64, "arraySet index");
        if (s.arr.type.kind !== "array") {
          err(`arraySet on non-array ${s.arr.type.kind}`, s.loc);
        } else {
          expectType(s.value, s.arr.type.elem, "arraySet value");
        }
        break;
      }
      case "bytesSet": {
        checkExpr(s.arr);
        checkExpr(s.index);
        checkExpr(s.value);
        expectType(s.index, F64, "bytesSet index");
        expectType(s.value, F64, "bytesSet value");
        if (s.arr.type.kind !== "bytes") {
          err(`bytesSet on non-bytes ${s.arr.type.kind}`, s.loc);
        }
        break;
      }
      case "fieldSet": {
        checkExpr(s.obj);
        checkExpr(s.value);
        if (s.seedOnly === true) err("a seedOnly fieldSet reached the backend (the S156 integrity pass removes every one)", s.loc);
        const cls = classes.get(s.className);
        const field = cls?.fields.find((f) => f.name === s.field);
        if (!cls) err(`fieldSet on undeclared class "${s.className}"`, s.loc);
        else if (!field) err(`class ${s.className} has no field "${s.field}"`, s.loc);
        else {
          expectType(s.obj, { kind: "object", className: s.className }, "fieldSet receiver");
          expectType(s.value, field.type, `fieldSet ${s.className}.${s.field}`);
        }
        break;
      }
      case "recordSet": {
        checkExpr(s.obj);
        checkExpr(s.value);
        const shape = records.get(s.shapeId);
        const field = shape?.fields.find((f) => f.name === s.field);
        if (!shape) err(`recordSet on undeclared shape "${s.shapeId}"`, s.loc);
        else if (!field) err(`shape ${s.shapeId} has no field "${s.field}"`, s.loc);
        else {
          expectType(s.obj, { kind: "record", shapeId: s.shapeId }, "recordSet receiver");
          expectType(s.value, field.type, `recordSet ${s.shapeId}.${s.field}`);
        }
        break;
      }
      case "recordOrderSet": {
        checkExpr(s.obj);
        checkExpr(s.value);
        if (!undefSlots) err("recordOrderSet outside an undefSlots module", s.loc);
        if (!records.get(s.shapeId)) err(`recordOrderSet on undeclared shape "${s.shapeId}"`, s.loc);
        expectType(s.obj, { kind: "record", shapeId: s.shapeId }, "recordOrderSet receiver");
        expectType(s.value, s.hi === true ? { kind: "f64" } : { kind: "array", elem: { kind: "f64" } }, "recordOrderSet value");
        break;
      }
      case "recordKeyDelete": {
        checkExpr(s.obj);
        checkExpr(s.key);
        const shape = records.get(s.shapeId);
        if (!shape) {
          err(`recordKeyDelete on undeclared shape "${s.shapeId}"`, s.loc);
          break;
        }
        if (!shape.indexValue || (shape.fields.length > 0 && s.overflowOnly !== true)) {
          err(`recordKeyDelete on non-pure-index-signature shape ${s.shapeId}`, s.loc);
          break;
        }
        expectType(s.obj, { kind: "record", shapeId: s.shapeId }, "recordKeyDelete receiver");
        expectType(s.key, STRING, "recordKeyDelete key");
        break;
      }
      case "recordKeySet": {
        checkExpr(s.obj);
        checkExpr(s.key);
        checkExpr(s.value);
        const shape = records.get(s.shapeId);
        if (!shape) {
          err(`recordKeySet on undeclared shape "${s.shapeId}"`, s.loc);
          break;
        }
        if (!shape.indexValue) {
          // Signature-free dispatch: every declared field shares ONE type
          // (the frontend's gate), the value IS that type, and a key miss
          // traps at runtime — so overflowOnly writes cannot exist here.
          const common = shape.fields[0]?.type;
          if (!common || !shape.fields.every((f) => typeEquals(f.type, common))) {
            err(`recordKeySet on non-index-signature shape ${s.shapeId} without one shared field type`, s.loc);
            break;
          }
          if (s.overflowOnly) {
            err(`recordKeySet overflowOnly on signature-free shape ${s.shapeId}`, s.loc);
          }
          expectType(s.obj, { kind: "record", shapeId: s.shapeId }, "recordKeySet receiver");
          expectType(s.key, STRING, "recordKeySet key");
          expectType(s.value, common, "recordKeySet value");
          break;
        }
        expectType(s.obj, { kind: "record", shapeId: s.shapeId }, "recordKeySet receiver");
        expectType(s.key, STRING, "recordKeySet key");
        expectType(s.value, shape.indexValue, "recordKeySet value");
        // A dyn value validates against declared fields at runtime; typed
        // values need every declared field to BE the index-value type (the
        // write-through stores directly). overflowOnly writes (a literal
        // key naming no declared field) never collide and skip the check.
        if (
          !s.overflowOnly &&
          shape.indexValue.kind !== "dyn" &&
          !shape.fields.every((f) => typeEquals(f.type, shape.indexValue!))
        ) {
          err(`recordKeySet on ${s.shapeId}: declared fields differ from the index-value type`, s.loc);
        }
        break;
      }
  }
}
