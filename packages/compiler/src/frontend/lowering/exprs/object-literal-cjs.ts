/* A JavaScript CJS export-table literal's record value (exprs/object-literal.ts's
 * lowerObjectLiteralCore lowers it here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, isUnitType, SrcLoc } from "../../../ir/nodes.js";
import { probeLower } from "./probes.js";
import { markWritten } from "../../../ir/copied-keys.js";

// A JavaScript CJS export-table literal in value position (the core's guard
// names the case): a record of exactly the plain fields whose values lower,
// in canonical field order.
export function lowerCjsExportTableLiteral(
  L: Lowerer,
  expr: ts.ObjectLiteralExpression,
  loc: SrcLoc,
): IrExpr {
  const fields: { name: string; value: IrExpr }[] = [];
  for (const prop of expr.properties) {
    if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) continue;
    const propName = ts.isSpreadAssignment(prop) ? undefined : prop.name;
    if (!propName || !(ts.isIdentifier(propName) || ts.isStringLiteral(propName))) continue;
    const name = propName.text;
    let v: IrExpr | null = null;
    if (ts.isShorthandPropertyAssignment(prop)) {
      v = probeLower(L, propName as ts.Identifier);
    } else if (ts.isPropertyAssignment(prop)) {
      v = probeLower(L, prop.initializer);
    }
    if (!v || v.type.kind === "void" || v.type.kind === "caught" || v.type.kind === "jsval") continue;
    if (isUnitType(v.type)) continue;
    fields.push({ name, value: markWritten(v) });
  }
  // Canonical (sorted) field order — the shape registry's invariant;
  // the dropped reads are all pure, so reordering loses nothing.
  fields.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const shapeId = L.shapes.intern(fields.map((f) => ({ name: f.name, type: f.value.type })));
  return { kind: "recordLit", fields, type: { kind: "record", shapeId }, loc };
}
