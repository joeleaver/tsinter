/* Method calls on an array a predicate narrowed to `any[]` (isarray-
 * narrowing.ts) that could only end the program (SEMANTICS.md S115, S023),
 * refused where they are written. The checker sees `any` there; the storage
 * behind the view is typed and known: a tuple has one length, and an
 * element slot holds its declared kinds. A call that fits for some values
 * (a splice, a fill) keeps its run-time stop, and so do element writes. */
import * as ts from "../ts7/adapter.js";
import { DYN_ARRAY_UNSUPPORTED, type IrType } from "../../ir/nodes.js";
import { isArrayKind } from "./isarray-narrowing.js";
import type { Lowerer } from "./lowerer.js";

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);

/** Array methods that change the receiver's length whatever it holds, with
 * the arguments from which they do. */
const LENGTH_CHANGING: ReadonlyMap<string, number> = new Map([["push", 1], ["unshift", 1], ["pop", 0], ["shift", 0]]);

/** Refuse `call`, a method call on a narrowed name held as `storage`, when
 * it stops whatever the array holds. */
export function refuseStoppingCall(L: Lowerer, call: ts.CallExpression, name: string, storage: IrType): void {
  const arrays = armsOf(L, storage).filter((t) => isArrayKind(L, t));
  if (arrays.length === 0) return;
  if (DYN_ARRAY_UNSUPPORTED.has(name)) {
    L.unsupported("SC1090", call, `'${name}()' on a readonly array that an array predicate narrowed to 'any[]'`);
  }
  if (call.arguments.some((a) => ts.isSpreadElement(a))) return;
  const growsAt = LENGTH_CHANGING.get(name);
  if (growsAt !== undefined && call.arguments.length >= growsAt && arrays.every((t) => t.kind === "record" && (L.shapes.get(t.shapeId)?.fields.length ?? 0) > 0)) {
    L.unsupported("SC1090", call, `'${name}()' on a tuple, whose length is fixed (SEMANTICS.md S115),`);
  }
  if (name !== "push" && name !== "unshift") return;
  const elems = arrays.flatMap((t) => (t.kind === "array" ? [t.elem] : []));
  for (const arg of call.arguments) refuseMisfit(L, arg, elems);
}

/** Refuse storing `value` where no value of its type fits a slot of one of
 * the types `slots`. */
function refuseMisfit(L: Lowerer, value: ts.Expression, slots: readonly IrType[]): void {
  const t = L.typeOf(value);
  const type: IrType | null = (t.flags & ts.TypeFlags.Null) !== 0 ? { kind: "nullT" } : L.mapTypeOf(t);
  if (type === null || armsOf(L, type).some((v) => slots.some((s) => armsOf(L, s).some((arm) => mayFit(v, arm))))) return;
  L.unsupported("SC1090", value, `storing '${L.fmt(type)}' values in a typed slot that cannot hold them (SEMANTICS.md S115)`);
}

const PRIMITIVES: ReadonlySet<IrType["kind"]> = new Set(["f64", "string", "bool", "nullT"]);

/** Could a value of type `v` be stored in a slot of type `slot`? Undefined
 * fits every slot (S119). */
function mayFit(v: IrType, slot: IrType): boolean {
  if (v.kind === "undefinedT" || v.kind === "void" || v.kind === "dyn" || v.kind === "jsval" || slot.kind === "dyn" || slot.kind === "jsval") return true;
  return PRIMITIVES.has(v.kind) || PRIMITIVES.has(slot.kind) ? v.kind === slot.kind : true;
}
