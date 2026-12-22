/* voidResult leaves the frontend as the kept type (SEMANTICS.md S083).
 *
 * voidResult (ir/nodes/types.ts) is the kept type's layout (void-kept.ts: a
 * union of undefined and a record) under its own kind, so that the
 * frontend's consumers have to be taught about it (void-narrow.ts,
 * void-verify.ts). Once the verifier has checked the
 * lowered program, every voidResult type is rewritten in place to the
 * kept type, and voidValue (that union's arm, and an arm of the places
 * that hold such a value, types/void-slot.ts) to its record: the passes after it (void-results.ts reads the register
 * where a source marks a call) and the backends see only the union.
 * Applied to the lowered functions, the globals and the record and union
 * registries before those passes, and to the module's class, record and
 * union tables as the module assembles (a class's method types). */
import type { Lowerer } from "../lowerer.js";
import type { IrType } from "../../../ir/nodes.js";
import { keptType, valueRecordType } from "./void-kept.js";

/** Rewrites every voidResult type reachable from `roots` (plain IR data:
 * no cycles) to the kept type, in place. */
export function eraseVoidResults(L: Lowerer, roots: readonly unknown[]): void {
  const kept: IrType = keptType(L);
  const seen = new Set<object>();
  const isVoidResult = (v: unknown): boolean => typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "voidResult";
  const record = valueRecordType(L);
  const isValue = (v: unknown): boolean => typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "voidValue";
  const sweep = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        if (isVoidResult(node[i])) node[i] = kept;
        else if (isValue(node[i])) node[i] = record;
        else sweep(node[i]);
      }
      return;
    }
    const rec = node as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (key === "loc") continue;
      if (isVoidResult(rec[key])) rec[key] = kept;
      else if (isValue(rec[key])) rec[key] = record;
      else sweep(rec[key]);
    }
  };
  roots.forEach(sweep);
}
