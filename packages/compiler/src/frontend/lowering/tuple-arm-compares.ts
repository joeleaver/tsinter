/* A deep equality from node:assert compares a union value under the arm it is
 * held by: two different tags are two different values, whatever they contain
 * (lower-assert-deep.ts). That is wrong for two arms that can have equal
 * contents, and for one object that two arms can hold: a shared tuple is held
 * as the tuple or as the array it also is (SEMANTICS.md S164). Comparisons by
 * identity know such arms (ir/tuple-pairs.ts sharedArms).
 *
 * A program that builds with its tuples as copies has that gap (GH #1025).
 * Asked once of the finished functions of a refused program's second
 * lowering (tuple-arms.ts), which is not used where the answer is yes. */
import { type IrFunction, type IrType, isUnitType } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { isScalar } from "./width-copy-tables.js";

const DEEP_EQUAL = /^%assert\.deq\.\d+$/;

/** Does the program ask for the deep equality (`%assert.deq.N`) of two values
 * of a union two of whose arms can have equal contents? */
export function comparesDeepByArm(L: Lowerer, functions: IrFunction[]): boolean {
  return functions.some((f) => DEEP_EQUAL.test(f.name) && f.params.some((p) => overlaps(L, p.type)));
}

/** Can two values of different arms of the union `t` have equal contents? Two
 * arrays (a tuple is one) can, and so can two records, Maps or Sets. */
function overlaps(L: Lowerer, t: IrType): boolean {
  if (t.kind !== "union") return false;
  const kinds = (L.unions.get(t.unionId)?.arms ?? []).filter((a) => !isUnitType(a) && !isScalar(a))
    .map((a) => a.kind === "record" && L.shapes.get(a.shapeId)?.tuple === true ? "array" : a.kind);
  return new Set(kinds).size < kinds.length;
}
