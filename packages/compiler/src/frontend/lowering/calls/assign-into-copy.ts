/* `Object.assign(record, ...)` in its lifted forms (object-static-assign-lift.ts)
 * into a record that may be a typed copy of a parsed value, taken only because
 * the program did not build with the value itself (dyn-arm-spec.ts,
 * dyn-arm-exits.ts).
 *
 * Such a copy can lack a required number, string or boolean (SEMANTICS.md S119
 * (i)) and has no memory of when a key came: written later, the key is listed at
 * its declared place, where Node lists it last. Written into the value itself it
 * is right. The assign may be all that kept the value from being used, and then
 * `t.key = value` in its place would be right. So the call is refused.
 *
 * Asked once the pass is lowered and its copies are judged: only then is it
 * known which copies there are. It goes by the names of the fields alone, as a
 * copy can be copied on into a record of another type. */
import * as ts from "../../ts7/adapter.js";
import type { IrFunction, IrType } from "../../../ir/nodes.js";
import { noLoweringDiag } from "../../../diagnostics/registry/type-rules.js";
import { locOf } from "../../program.js";
import type { Lowerer } from "../lowerer.js";

/** Notes a lifted call that writes into a record of the shape, unless its
 * target is a `const` that an object literal made: that one has every key. */
export function noteAssignTarget(L: Lowerer, call: ts.CallExpression, shapeId: string): void {
  let target = call.arguments[0]!;
  while (ts.isParenthesizedExpression(target)) target = target.expression;
  const symbol = ts.isIdentifier(target) ? L.checker.getSymbolAtLocation(target) : undefined;
  const whole = symbol !== undefined && L.checker.declarationsOf(symbol).some((d) => {
    if (!ts.isVariableDeclaration(d) || (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) === 0) return false;
    let made = d.initializer;
    while (made !== undefined && ts.isParenthesizedExpression(made)) made = made.expression;
    return made !== undefined && ts.isObjectLiteralExpression(made) && !made.properties.some((p) => ts.isSpreadAssignment(p));
  });
  if (!whole) L.assignTargets.push({ shapeId, loc: locOf(call.expression) });
}

/** The fields of the shape whose key such a copy can lack. */
function lackable(L: Lowerer, shapeId: string): string[] {
  return (L.shapes.get(shapeId)?.fields ?? [])
    .filter((f) => f.optional !== true && (f.type.kind === "f64" || f.type.kind === "string" || f.type.kind === "bool"))
    .map((f) => f.name);
}

/** The types of the copies of this pass that stand where the value itself
 * could. */
function copiedTypes(L: Lowerer, functions: readonly IrFunction[]): IrType[] {
  const found = [...L.specCopies];
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    const key = L.dynArmExitNodes.get(n);
    if (key !== undefined && (L.exactSites.has(key) || L.dynArmSoft.has(key) || L.dynArmRetry.has(key))) found.push((n as { type: IrType }).type);
    for (const [name, x] of Object.entries(n)) if (name !== "type" && name !== "loc") visit(x);
  };
  for (const fn of functions) visit(fn.body);
  return found;
}

/** Refuses each call noted that may write into such a copy. */
export function refuseAssignIntoCopy(L: Lowerer, functions: readonly IrFunction[]): void {
  if (L.assignTargets.length === 0) return;
  const names = new Set<string>();
  const seen = new Set<string>();
  const visit = (t: unknown): void => {
    if (t === null || typeof t !== "object") return;
    const { shapeId, unionId } = t as { shapeId?: string; unionId?: string };
    const id = shapeId ?? unionId;
    if (id === undefined) {
      Object.values(t).forEach(visit);
      return;
    }
    if (seen.has(id)) return;
    seen.add(id);
    if (shapeId === undefined) {
      L.unions.get(id)?.arms.forEach(visit);
      return;
    }
    for (const name of lackable(L, shapeId)) names.add(name);
    const shape = L.shapes.get(shapeId);
    shape?.fields.forEach((f) => visit(f.type));
    visit(shape?.indexValue);
  };
  copiedTypes(L, functions).forEach(visit);
  for (const { shapeId, loc } of L.assignTargets) {
    if (lackable(L, shapeId).some((name) => names.has(name))) L.pushDiag(noLoweringDiag("Object.assign", loc));
  }
}
