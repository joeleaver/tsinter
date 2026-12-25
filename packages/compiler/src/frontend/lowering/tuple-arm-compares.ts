/* A deep equality from node:assert compares a union value under the arm it is
 * held by: two different tags are two different values, whatever they contain
 * (lower-assert-deep.ts). That is wrong for two arms that can have equal
 * contents, and for one object that two arms can hold: a shared tuple is held
 * as the tuple or as the array it also is (SEMANTICS.md S164). Comparisons by
 * identity know such arms (ir/tuple-pairs.ts sharedArms).
 *
 * The deep equality of two Maps looks each key of one up in the other, so it
 * takes an object key by identity where Node goes by its contents. (Sets have
 * no deep equality but for primitive elements.)
 *
 * A program that builds with its tuples as copies has these gaps (GH #1025).
 * Asked once of the finished functions of a refused program's second
 * lowering (tuple-arms.ts), which is not used where the answer is yes. */
import { type IrExpr, type IrFunction, type IrType, isUnitType, typeKey } from "../../ir/nodes.js";
import { tuplePairs } from "../../ir/tuple-pairs.js";
import type { Lowerer } from "./lowerer.js";
import { eachNode } from "./tuple-length-settle.js";
import { isScalar } from "./width-copy-tables.js";

const DEEP_EQUAL = /^%assert\.deq\.\d+$/;

/** Does the program ask for a deep equality (`%assert.deq.N`) that would be
 * newly wrong in it?
 *
 *   - Of two values of a union two of whose arms can have equal contents.
 *   - Of two Maps with object keys, where the program also compares by
 *     identity a union that can hold one object as a tuple and as its array.
 *     Such programs were refused for that comparison until it became right.
 *     Other programs with such Maps already build, and are right when the
 *     keys are the same objects, so they keep building.
 *
 * Each type inside a compared one has a helper of its own, so this finds
 * them at any depth. */
export function comparesDeepByArm(L: Lowerer, functions: IrFunction[]): boolean {
  const compared = functions.filter((f) => DEEP_EQUAL.test(f.name)).flatMap((f) => f.params.map((p) => p.type));
  return compared.some((t) => overlaps(L, t)) ||
    (compared.some((t) => t.kind === "map" && holdsObject(L, t.key)) && comparesShared(L, functions));
}

/** Can two values of different arms of the union `t` have equal contents? Two
 * arrays (a tuple is one) can, and so can two records, Maps or Sets. */
function overlaps(L: Lowerer, t: IrType): boolean {
  if (t.kind !== "union") return false;
  const kinds = (L.unions.get(t.unionId)?.arms ?? []).filter((a) => !isUnitType(a) && !isScalar(a))
    .map((a) => a.kind === "record" && L.shapes.get(a.shapeId)?.tuple === true ? "array" : a.kind);
  return new Set(kinds).size < kinds.length;
}

/** Can a value of type `t` be an object that Node compares by its contents?
 * Functions and symbols it compares by identity, as a Map's lookup does. */
function holdsObject(L: Lowerer, t: IrType): boolean {
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => holdsObject(L, a));
  return !isUnitType(t) && !isScalar(t) && t.kind !== "func" && t.kind !== "symbol";
}

/** Does the program compare by identity (`===` and its kin, a search, a Set
 * or a Map) two values of a union that can hold one object under two of its
 * arms, a tuple and its array or two tuples over one? */
function comparesShared(L: Lowerer, functions: IrFunction[]): boolean {
  const partners = tuplePairs(L.shapes.shapes).keys;
  if (partners.size === 0) return false;
  const holdsTwice = (t: IrType | undefined): boolean => {
    if (t?.kind !== "union") return false;
    const arms = new Set((L.unions.get(t.unionId)?.arms ?? []).map((a) => typeKey(a)));
    return [...arms].some((k) => partners.get(k)?.some((p) => arms.has(p)) === true);
  };
  let found = false;
  eachNode(functions, (node) => {
    if (found) return;
    const e = node as unknown as IrExpr;
    if (e.kind === "unionEq") found = !onePlain(e.left) && !onePlain(e.right) && holdsTwice({ kind: "union", unionId: e.unionId });
    const t = (node as { type?: IrType }).type;
    if (t?.kind === "map") found ||= holdsTwice(t.key);
    else if (t?.kind === "set") found ||= holdsTwice(t.elem);
  });
  return found;
}

/** Is `e` a primitive put into the union (`u === "all"`)? No object equals
 * it, under any arm. */
const onePlain = (e: IrExpr): boolean => e.kind === "unionWrap" && (isUnitType(e.value.type) || isScalar(e.value.type));
