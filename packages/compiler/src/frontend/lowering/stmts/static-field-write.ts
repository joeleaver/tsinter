/* `C.x = v` statements: a static-field write through the class's own name
 * or through a class value that can only be the declaring class. */
import * as ts from "../../ts7/adapter.js";
import type { IrStmt } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { refuseFrozenStaticWrite } from "../integrity-classes.js";
import { classWrite } from "../classes/missing-class.js";
import type { Lowerer } from "../lowerer.js";
import { askBelow } from "../classes/late-classes.js";

/** `C.x = v` — a static-field write through the DECLARING class's
 * own name: the field's module global assigns. Writes through a
 * SUBCLASS name (`D.x = v` creates an OWN property on D in JS —
 * different storage) and through class VALUES (the same dynamic
 * story) are named fences, never a silently-wrong global write. A
 * write to a class the program freezes refuses by name
 * (integrity-classes.ts). Null when the receiver is no class, or the
 * member no static field (the caller's fences answer). */
export function lowerStaticFieldWrite(L: Lowerer, expr: ts.BinaryExpression, left: ts.PropertyAccessExpression): IrStmt | null {
  if (left.questionDotToken || !ts.isIdentifier(left.expression)) return null;
  // The receiver must BE the class exactly (its name, or a
  // const binding holding a class expression) — a general class
  // VALUE could hold a subclass, where JS creates an own
  // property instead of writing this storage.
  const classInfo = L.exactClassOfReceiver(left.expression);
  if (classInfo) {
    const found = L.findStaticOn(classInfo, left.name.text);
    if (found?.field !== undefined) {
      if (found.declarer !== classInfo) {
        L.unsupported(
          "SC1090",
          left,
          `assigning the inherited static '${left.name.text}' through a subclass name (JS creates an OWN property on the subclass — assign through '${found.declarer.def.jsName ?? found.declarer.def.name}' instead)`,
        );
      }
      if (found.field.readonly) {
        L.unsupported(
          "SC1090",
          left,
          `assigning the readonly static '${left.name.text}'`,
        );
      }
      refuseFrozenStaticWrite(L, found.declarer, left.name.text, left);
      const value = L.lowerExprExpecting(expr.right, found.field.type);
      return { kind: "assign", localId: found.field.globalId, value, loc: locOf(expr) };
    }
  } else {
    const recvT = L.mapTypeOf(L.typeOf(left.expression));
    if (recvT?.kind === "classval") {
      // A static write through a class VALUE: sound exactly when
      // the value can only BE the declaring class — a LEAF class
      // (no strict descendants can flow into the slot, so JS's
      // own-property creation lands on the declarer) whose OWN
      // field it is. That is the decorator-mutates-statics shape
      // (`t.count = 0` inside `@count`). Everything else keeps
      // the pointed dynamic-story fences.
      const vInfo = L.classes.get(recvT.className);
      const vFound = vInfo ? L.findStaticOn(vInfo, left.name.text) : null;
      if (
        vInfo && vFound?.field !== undefined && vFound.declarer === vInfo &&
        !askBelow(L, vInfo, "any body", () => vInfo.subclasses.length > 0) && !vFound.field.readonly
      ) {
        refuseFrozenStaticWrite(L, vInfo, left.name.text, left);
        const { globalId, type } = vFound.field;
        return classWrite(L, left, globalId, () => L.lowerExprExpecting(expr.right, type));
      }
      if (vInfo && vFound?.field !== undefined && vFound.field.readonly) {
        L.unsupported(
          "SC1090",
          left,
          `assigning the readonly static '${left.name.text}'`,
        );
      }
      L.unsupported(
        "SC1090",
        left,
        `assigning the static '${left.name.text}' through a class value (JS creates an OWN property on the runtime class — assign through the declaring class's name${vInfo && vInfo.subclasses.length > 0 ? ", which subclasses here" : ""})`,
      );
    }
  }
  return null;
}
