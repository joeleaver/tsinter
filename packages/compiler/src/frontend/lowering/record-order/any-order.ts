/* No record's keys may follow from which type was mapped first (GH #1047).
 *
 * The records of a shape list their keys in one order, that of the type
 * mapped first (SEMANTICS.md S041). A `let` typed by its writes
 * (stmts/written-lets.ts) maps types where nothing did before, so in such a
 * build "first" would be the rule's doing, and there is no telling what it
 * would have been without. So there no shape with more than one candidate for
 * its order keeps to one order:
 *
 * - `KeyOrders` (types/key-orders.ts) holds every order each shape was mapped
 *   with, and live.ts's notes the records built in another. Each such shape
 *   gets the order slot of GH #132 (`ownOrderShapes`), with which a record
 *   answers the order it was built in.
 * - A record without a stored order still answers the shape's. So every place
 *   that builds one has to have decided its order: `orderDecided` marks the
 *   record there. What the finished module holds of a shape with two orders is
 *   checked (`recordsByFirstType`): one that cannot have the slot, a record
 *   nobody marked, or one the library builds in another order than the
 *   shape's, and the build is refused.
 *
 * The check reads the module that is kept and the registry it was lowered
 * with, whatever passes came before: nothing has to be carried from one to
 * the next, but what the registry itself carries (ShapeRegistry.adopt). A
 * path that builds records and is not known here refuses; it cannot answer
 * wrongly. */
import type { IrExpr, IrModule, IrRecordShape, IrStmt } from "../../../ir/nodes.js";
import type { ClassInfo } from "../classes/class-info.js";
import type { Lowerer } from "../lowerer.js";
import { eachNode } from "../thenables/settle-points.js";
import { keyOrderOf } from "../../types/key-orders.js";
import { orderShapeKey } from "./live.js";
import { orderedShape } from "./shape.js";

/** The record literals whose order was decided: stored in the record where it
 * is not the shape's. */
const decided = new WeakSet<object>();

/** Marks the record `e` builds, inside whatever stores its order. */
export function orderDecided<T extends IrExpr>(e: T): T {
  const mark = (x: IrExpr): void => {
    if (x.kind === "recordLit") decided.add(x);
    else if (x.kind === "seqExpr") mark(x.result);
    else if (x.kind === "ternary") for (const arm of [x.then, x.else_]) mark(arm);
    else if (x.kind === "call" && x.callee.startsWith("%ord.") && x.args[0] !== undefined) mark(x.args[0]);
  };
  mark(e);
  return e;
}

/** A copy of the literal `from` for the same record. */
export function sameDecision<T extends IrExpr>(from: IrExpr, copy: T): T {
  if (decided.has(from)) decided.add(copy);
  return copy;
}

/** Marks a copy of an instance of `info` into a record of shape `to`, where
 * the instance prints the shape's fields in the shape's order. (In any other
 * order the copy could not answer it, and stays unmarked.) */
export function classCopyDecided(copy: IrExpr, info: ClassInfo, to: IrRecordShape): IrExpr {
  for (let c: ClassInfo | null = info; c; c = c.base) if (c.fieldOrder.some((f) => f.late === true)) return copy;
  const own = keyOrderOf(to);
  const printed = keyOrderOf({ fields: info.def.fields }).filter((n) => own.includes(n));
  return printed.join("\0") === own.join("\0") ? orderDecided(copy) : copy;
}

const accessorLiterals = new WeakMap<object, Set<string>>();

/** An accessor record's literal spells its members in another order than its
 * type, whose order it answers (S041). */
export function noteAccessorOrder(L: Lowerer, shapeId: string): void {
  if (!L.writtenLets) return;
  let s = accessorLiterals.get(L);
  if (s === undefined) accessorLiterals.set(L, (s = new Set()));
  s.add(shapeId);
}

/** The shapes (orderShapeKey) whose records are to keep their own order, as
 * far as `L` has mapped types; none in a build without the rule. */
export function ownOrderShapes(L: Lowerer): ReadonlySet<string> {
  const orders = L.shapes.keyOrders;
  if (orders === null) return new Set();
  return new Set(L.shapes.shapes.filter((s) => orders.contested(s.id)).map((s) => orderShapeKey(s.fields)));
}

/** Does some record of `module`, lowered by `L`, list its keys in an order
 * that hangs on which type came first? Only asked where the rule is on. */
export function recordsByFirstType(L: Lowerer, module: IrModule): boolean {
  const orders = L.shapes.keyOrders;
  if (orders === null) return false;
  const contested = new Set<string>();
  for (const { id } of module.records ?? []) {
    if (accessorLiterals.get(L)?.has(id) === true) return true;
    if (!orders.contested(id)) continue;
    const shape = L.shapes.get(id);
    if (shape === undefined || !keepsOwnOrder(L, shape)) return true;
    const own = keyOrderOf(shape);
    // (a slot added since, GH #307, is no key of the library's records)
    if (orders.library(id).some((names) => names.join("\0") !== own.filter((n) => names.includes(n)).join("\0"))) return true;
    contested.add(id);
  }
  if (contested.size === 0) return false;
  let found = false;
  eachNode([module.functions, module.classes, module.globals], (n) => {
    const e = n as unknown as IrExpr | IrStmt;
    if (e.kind === "recordLit" && e.type.kind === "record" && contested.has(e.type.shapeId) && !decided.has(e)) found = true;
  });
  return found;
}

/** Do the shape's records keep their order however they are built, by a
 * dynamic value checked into the shape too (backend dyn/check.ts)? */
function keepsOwnOrder(L: Lowerer, shape: IrRecordShape): boolean {
  return orderedShape(L, shape.id) !== null && (shape.literalKeys === true || shape.indexValue !== undefined);
}
