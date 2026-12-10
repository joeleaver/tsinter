/* Object.defineProperties (calls/object-static.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, canBoxFuncIntoDyn } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { probeLowerDyn } from "../exprs/probes.js";

// Object.defineProperties over a CHECKED-DYNAMIC target (test/common's
// _mustCallInner copying name/length onto the mustCall wrapper): the
// runtime turns each descriptor's `value` into a plain own property on
// the dyn node (OBJ members; FUNC nodes carry an own-property table,
// increment 23 P4/board #98) — accessors throw loudly on BOTH lanes
// (SEMANTICS.md S061, C's own behavior, ported verbatim). `enumerable`
// is a CROSS-LANE SPLIT, not a shared answer: the C lane still stores
// every descriptor visibly regardless of the flag ("accepted and
// ignored", unchanged); the wasm lane HONOURS it on a FUNC target (a
// two-table split keyed on closure identity) and instead REFUSES a
// non-enumerable write on an OBJ target by name (SEMANTICS.md S062 —
// corpus-unreachable; every claimed consumer targets a FUNC). The
// result is the target, like JS. Typed targets keep the fence:
// static shapes have no property table to extend.
export function lowerObjectDefineProperties(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  // (One world, U1a: an island target is the same \$dyn value.)
  let target = probeLowerDyn(L, call.arguments[0]!);
  // A FUNCTION-typed target boxes through the dyn boundary: the
  // property table lives on the CLOSURE (shared by every box of this
  // function value), so defining through a fresh box sticks — the
  // wrapper returned later reads the same table.
  if (
    target && target.type.kind === "func" &&
    canBoxFuncIntoDyn(target.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
  ) {
    target = { kind: "dynFrom", value: target, type: DYN, loc: locOf(call.arguments[0]!) };
  }
  if (target?.type.kind === "dyn") {
    const descs = L.lowerExprExpecting(call.arguments[1]!, DYN);
    if (descs.type.kind === "dyn") {
      return { kind: "libCall", fn: "dyn.defineProps", args: [target, descs], type: DYN, loc: locOf(call) };
    }
  }
  return null;
}
