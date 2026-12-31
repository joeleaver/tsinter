/* `"k" in v` where v's union has a primitive arm (GH #1104): one of the new
 * forms (lowering-rounds.ts), so only a program refused without it has it.
 *
 * The checker's narrowing keeps the primitive out, which a write it does not
 * track can undo. The record and class arms answer as in a union without the
 * primitive; at a primitive arm the program takes Node's TypeError.
 *
 * Never in a JavaScript file, whatever is on: a refusal there stops only the
 * statement that runs it, so programs build with such an `in` in them, and
 * compiling it can refuse one (S125). */
import type * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrType, SrcLoc } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { PRIMITIVE_ARMS } from "../lower-class-unions.js";
import type { Lowerer } from "../lowerer.js";
import { armHasKey } from "./in-class-arm.js";
import { unionInGuard } from "./private-in.js";

/** An arm of a union that holds no object. */
interface PrimitiveArm {
  readonly arm: IrType;
  readonly tag: number;
}

/** The primitive arms of `recv`'s union where `"key" in recv` is compiled with
 * them. None where it has none or the test is refused as ever. */
export function primitiveArmsTaken(L: Lowerer, expr: ts.BinaryExpression, unionId: string, key: string): readonly PrimitiveArm[] {
  const primitives: PrimitiveArm[] = [];
  const others: IrType[] = [];
  for (const arm of L.unions.get(unionId)?.arms ?? []) {
    if (PRIMITIVE_ARMS.has(arm.kind)) primitives.push({ arm, tag: L.armTag(unionId, arm) });
    else others.push(arm);
  }
  if (primitives.length === 0 || others.length === 0 || isJsSourceFile(expr.getSourceFile())) return [];
  // Without the others' answers the test is refused with the lift too.
  // Asked before `takes`, so in the older rounds too, where the use was refused
  // without a look at a class arm. That is harmless: armHasKey reads
  // declarations and asks the checker for symbols, and writes nothing in `L`.
  if (primitives.some((p) => p.tag < 0) || others.some((arm) => armHasKey(L, unionId, arm, key) === null)) return [];
  return L.refusalLifts.takes("in beside a primitive", expr) ? primitives : [];
}

/** `value`, or Node's TypeError where it is at one of `primitives`. */
export function objectOnly(L: Lowerer, key: string, value: IrExpr, primitives: readonly PrimitiveArm[], loc: SrcLoc): IrExpr {
  const { type } = value;
  if (primitives.length === 0 || type.kind !== "union") return value;
  return { kind: "call", callee: unionInGuard(L, key, type, primitives, loc), args: [value], type, loc };
}
