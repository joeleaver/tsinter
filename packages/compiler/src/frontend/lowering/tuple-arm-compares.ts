/* A union value is compared under the arm it is held by: two different tags
 * are two different values. That is wrong for an object that two arms of one
 * union can hold, and a shared tuple is one: `number[] | [number, number]`
 * holds it as the tuple or as the array it also is (SEMANTICS.md S164).
 *
 * Asked once of the finished functions of a refused program's second
 * lowering (tuple-arms.ts), which is not used where the answer is yes. */
import { type IrExpr, type IrFunction, type IrType, isUnitType, typeKey } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { eachNode } from "./tuple-length-settle.js";
import { tuplePairs } from "./tuple-pairs.js";
import { isScalar } from "./width-copy-tables.js";

const SEARCHES = new Set(["includes", "indexOf", "lastIndexOf"]);

/** Does the program compare two values of a union that can hold one object
 * under two of its arms? Everything that compares a union by its arms is one
 * of these:
 *
 *   unionEq          `===`, `!==`, `==`, `!=`, `case`, `Object.is`, a search
 *                    of an array of unions, a property's redefinition;
 *   a Map or Set     whose key or element is the union: its operations, the
 *                    set operations and `Map.groupBy` hash and compare it;
 *   arrIntrinsic     a search the backend does itself.
 *
 * Dynamic code compares the object, not the arm it came from. */
export function comparesSharedByArm(L: Lowerer, functions: IrFunction[]): boolean {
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
    else if (e.kind === "arrIntrinsic") found = SEARCHES.has(e.method) && e.receiver.type.kind === "array" && holdsTwice(e.receiver.type.elem);
    const t = (node as { type?: IrType }).type;
    if (t?.kind === "map") found ||= holdsTwice(t.key);
    else if (t?.kind === "set") found ||= holdsTwice(t.elem);
  });
  return found;
}

/** Is `e` a primitive put into the union (`u === "all"`)? No object equals
 * it, under any arm. */
const onePlain = (e: IrExpr): boolean => e.kind === "unionWrap" && (isUnitType(e.value.type) || isScalar(e.value.type));
