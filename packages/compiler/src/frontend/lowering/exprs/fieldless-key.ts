/* `fields[k]` in an instance of a generic function whose type argument is a
 * literal `{}` (GH #1168, SEMANTICS.md S162):
 *
 *   function make<F extends { [k: string]: string }>(fields: F) { … fields[k] … }
 *   make({});
 *
 * No key such a record can have, so the read is a real undefined at the type the
 * checker gives it, and a stop by name for an Object.prototype member's name
 * (other-key.ts keylessRead). Two things would make that a wrong answer, and
 * both keep the refusal there was:
 *
 *  - The object had keys and lost them on the way into its `{}` type. A stop at
 *    the read is not enough: `for (const k of Object.keys(fields))` lists none
 *    of them, so the read never runs. Known only once every function is lowered:
 *    refuseKeysLost, called by settleOtherKeys within the same lowering, so
 *    that it is refused as at the read, and whatever else may be tried is.
 *  - The program may give Object.prototype a key, which every object then has
 *    (object-prototype.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrFunction, IrRecordShape, SrcLoc } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { locOf } from "../../program.js";
import { isJsSourceFileName } from "../../shared.js";
import { keylessRead } from "./other-key.js";
import { reachesObjectPrototype } from "./object-prototype.js";

/** Is it a record type without a field, an index signature or positions? */
export const isFieldless = (shape: IrRecordShape | undefined): boolean =>
  shape !== undefined && shape.fields.length === 0 && !shape.indexValue && !shape.tuple;

/** Is `expr` such a read, of a receiver `obj` lowered as `shape`? */
export function readsFieldless(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr, shape: IrRecordShape): boolean {
  return isFieldless(shape) && obj.type.kind === "record" && obj.type.shapeId === shape.id
    && !isJsSourceFileName(expr.getSourceFile().fileName)
    && (L.typeOf(expr.expression).flags & ts.TypeFlags.TypeParameter) !== 0
    && !reachesObjectPrototype(L.program);
}

/** The read, or null where its type has no form: it is refused as `refusal`
 * says, as it is where refuseKeysLost finds that it has to be. */
export function fieldlessRead(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr, shape: IrRecordShape, key: IrExpr, refusal: string): IrExpr | null {
  if (!readsFieldless(L, expr, obj, shape)) return null;
  const type = L.mapTypeOf(L.typeOf(expr));
  if (type === null || type.kind === "void") return null;
  const loc = locOf(expr);
  const read = keylessRead(L, obj, shape, key, type, loc);
  const diag = unsupportedDiag("SC1090", loc, refusal);
  const inInstance = L.instantiationContext === null ? diag : { ...diag, message: `${diag.message} (${L.instantiationContext})` };
  L.fieldlessReads.push({ callee: read.callee, shapeId: shape.id, refusal: inInstance });
  return read;
}

/** Refuses the reads above of every type a value may have lost keys on the way
 * into (`lost`). Only those in the finished functions: a trial's are gone. */
export function refuseKeysLost(L: Lowerer, functions: readonly IrFunction[], lost: (shapeId: string) => boolean): void {
  const reads = L.fieldlessReads.filter((r) => lost(r.shapeId));
  if (reads.length === 0) return;
  const callees = new Set(reads.map((r) => r.callee));
  const at = (callee: string, loc: SrcLoc): string => `${callee}\0${loc.file}\0${loc.start}\0${loc.end}`;
  const kept = new Set<string>();
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const r = n as Record<string, unknown>;
    if (r["kind"] === "call" && callees.has(r["callee"] as string)) kept.add(at(r["callee"] as string, r["loc"] as SrcLoc));
    for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") visit(r[key]);
  };
  for (const fn of functions) visit(fn.body);
  for (const r of reads) if (kept.has(at(r.callee, r.refusal.loc))) L.pushDiagRaw(r.refusal);
}
