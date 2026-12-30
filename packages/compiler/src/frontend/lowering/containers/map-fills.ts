/* `recv.map(f) as T` where T is a tuple type and the receiver certainly has
 * as many items as T has positions (GH #1318): the results fill the tuple.
 *
 * `map` answers a list, and a list is not a tuple (SEMANTICS.md S164): one
 * whose length is not known stays refused where it meets a tuple's slot. Two
 * receivers have a length nothing can change while `map` runs:
 *   - a tuple. Its positions are fixed as long as its shape does not open
 *     (tuple-open-pass.ts), which only the finished program tells:
 *     settleMapFills refuses then, unless nothing the tuple is opened for can
 *     change a length;
 *   - an array literal without a spread and without holes. Only the
 *     callback's third argument reaches it, and that one has to be read only
 *     (tuple-arr-param.ts).
 * For both, `map` notes how to call back once per position (noteMapFill), and
 * the cast builds the tuple from those calls (mapIntoTuple), in order. No list
 * is built. What only the finished program tells, settleMapFills refuses. A
 * result of another item type than T's positions is left the list
 * it is, and so refused as ever. */
import * as ts from "../../ts7/adapter.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc, F64, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { locOf } from "../../program.js";
import type { Lowerer } from "../lowerer.js";
import { FnValueSources } from "../fn-value-sources.js";
import { onlyReadAsLists } from "../tuple-read-flows.js";
import { tupleArrayParamReadOnly } from "./tuple-arr-param.js";

/** A `map` whose result has a certain length. */
interface MapFill {
  /** How many items the result has. */
  count: number;
  /** What runs before the first call (the receiver, then the callback), and
   * the calls, one per item, in order. */
  build: () => { before: IrStmt[]; calls: IrExpr[] };
  /** The local of the list the fill does without. */
  list?: string;
  /** The shape of a tuple receiver, whose length holds while it stays shut. */
  receiver?: string;
  /** The callback. */
  callback: IrExpr & { type: IrType & { kind: "func" } };
}

/** The noted maps of one lowering, and the ones that filled a tuple. */
export class MapFills {
  readonly noted = new WeakMap<IrExpr, MapFill>();
  readonly filled: { fill: MapFill; at: SrcLoc }[] = [];
}

/** Notes that `list`, a lowered `map`, answers one item per call `fill` builds. */
export function noteMapFill(L: Lowerer, list: IrExpr, fill: MapFill): IrExpr {
  L.mapFills.noted.set(list, fill);
  return list;
}

/** `node` without the parentheses, casts and assertions around it. */
function bare(node: ts.Expression): ts.Expression {
  let e = node;
  while (ts.isParenthesizedExpression(e) || ts.isAssertionExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  return e;
}

/** The array literal `node` is, if its length is its number of elements. */
function plainLiteral(node: ts.Expression): ts.ArrayLiteralExpression | null {
  const e = bare(node);
  if (!ts.isArrayLiteralExpression(e) || e.elements.length === 0) return null;
  return e.elements.some((x) => ts.isSpreadElement(x) || ts.isOmittedExpression(x)) ? null : e;
}

/** `list` (`recv.map(f)`, lowered to a helper's call on the receiver and the
 * callback), noted where `recv` is an array literal of a certain length. */
export function noteLiteralMap(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression, list: IrExpr): IrExpr {
  const literal = plainLiteral(access.expression);
  if (literal === null || list.kind !== "call" || call.arguments.length !== 1) return list;
  // The literal, behind the checks a `map` receiver gets: a literal written in
  // place passes them all.
  const checked = list.args[0];
  let recv = checked;
  while (recv?.kind === "call" && recv.args.length === 1) recv = recv.args[0];
  const f = list.args[1];
  if (recv?.kind !== "arrayLit" || recv.type.kind !== "array" || !typeEquals(recv.type, checked!.type) || recv.elems.length !== literal.elements.length || f?.type.kind !== "func") return list;
  const callback = f as MapFill["callback"];
  const { params, ret } = callback.type;
  if (params.length > 2 && !tupleArrayParamReadOnly(L, call.arguments[0]!, 2)) return list;
  const { elem } = recv.type;
  if (!recv.elems.every((e) => typeEquals(e.type, elem))) return list;
  const loc = locOf(call);
  const elems = recv.elems;
  const build = (): ReturnType<MapFill["build"]> => {
    const before: IrStmt[] = [];
    const hold = (label: string, init: IrExpr): IrExpr => {
      const local = L.declareHiddenLocal(label, init.type);
      before.push({ kind: "varDecl", localId: local.id, init, loc });
      return { kind: "varRef", localId: local.id, type: init.type, loc };
    };
    const items = elems.map((e) => hold("%mapitem", e));
    const callee = hold("%mapf", f);
    const calls = items.map((item, k): IrExpr => {
      const args: IrExpr[] = [item, { kind: "numLit", value: k, type: F64, loc }, { kind: "arrayLit", elems: items, type: arrayOf(elem), loc }];
      return { kind: "callValue", callee, args: args.slice(0, params.length), type: ret, loc };
    });
    return { before, calls };
  };
  return noteMapFill(L, list, { count: elems.length, build, callback });
}

/** `list as <the type of target>` as the tuple the list's items fill, or null
 * where it is not one: `list` is no noted `map`, or the type is no tuple of as
 * many positions of the items' own type. */
export function mapIntoTuple(L: Lowerer, target: ts.TypeNode, list: IrExpr): IrExpr | null {
  const fill = L.mapFills.noted.get(list);
  if (fill === undefined || list.type.kind !== "array" || !L.refusalLifts.takes("map result that fills a tuple")) return null;
  const type = L.mapTypeOf(L.checker.getTypeFromTypeNode(target));
  if (type === null || !fits(L, fill, list.type.elem, type)) return null;
  // The calls take the place of the list.
  const at = L.ctx.locals.findIndex((l) => l.id === fill.list);
  if (at >= 0) L.ctx.locals.splice(at, 1);
  const { before, calls } = fill.build();
  const { loc } = list;
  L.mapFills.filled.push({ fill, at: locOf(target.parent) });
  const result: IrExpr = { kind: "recordLit", fields: calls.map((value, k) => ({ name: String(k), value })), type, loc };
  return { kind: "seqExpr", stmts: before, result, type, loc };
}

/** Is `inner` in `inner as T`, T being `target`, a `map` under casts of its own
 * (`t.map(f) as unknown as T`)? Those are erased, so no dynamic value is bound
 * there (dyn-arm-spec.ts). */
export function castsMapToTuple(L: Lowerer, inner: ts.Expression, target: IrType): boolean {
  if (target.kind !== "record" || L.shapes.get(target.shapeId)?.tuple !== true) return false;
  const list = bare(inner);
  const isMap = list !== inner && ts.isCallExpression(list) && ts.isPropertyAccessExpression(list.expression) && list.expression.name.text === "map" &&
    (L.typeOf(list).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0;
  return isMap && L.refusalLifts.takes("map result that fills a tuple");
}

/** Is `type` a tuple of as many positions as `fill` has items, each of the
 * items' type? */
function fits(L: Lowerer, fill: MapFill, elem: IrType, type: IrType): boolean {
  const shape = type.kind === "record" ? L.shapes.get(type.shapeId) : undefined;
  return shape?.tuple === true && shape.fields.length === fill.count && shape.fields.every((f) => typeEquals(f.type, elem));
}

/** Refuses the fills that are not certain in the finished program:
 *   - the receiver may have had another length by then, where the program
 *     shares its tuples of that shape with code that can resize them, or puts
 *     arrays in their place;
 *   - the callback may take more than its type says. Node passes it the list
 *     too, which it could shorten, and here it gets what the type names. */
export function settleMapFills(L: Lowerer, functions: IrFunction[]): void {
  if (L.mapFills.filled.length === 0) return;
  const sources = new FnValueSources(L, functions);
  const uncertain = (at: SrcLoc, why: string): void => L.pushDiag(unsupportedDiag("SC1090", at, `a '.map()' result cast to a tuple type ${why}`));
  for (const { fill: { receiver, callback }, at } of L.mapFills.filled) {
    const shape = receiver === undefined ? undefined : L.shapes.get(receiver);
    if (receiver !== undefined && shape?.opens !== undefined && !(shape.opens === "tuple" && onlyReadAsLists(functions, sources, receiver))) {
      const type = L.fmt({ kind: "record", shapeId: receiver });
      uncertain(at, `where the program also uses a '${type}' as an array that may change its length (the result may then have fewer items than the tuple type names — write the positions out: '[f(t[0]), f(t[1])]')`);
    } else if (!writtenFor(functions, callback) && !sources.takesNoMore(callback.type)) {
      uncertain(at, `where the callback, a '${L.fmt(callback.type)}', may be a function that takes more parameters (JavaScript also passes it the index and the list — pass an arrow function that calls it)`);
    }
  }
}

/** Is `callback` one function of the program or a built-in, not an adapter? */
function writtenFor(functions: IrFunction[], callback: IrExpr): boolean {
  return callback.kind === "closure" && functions.some((f) => f.name === callback.fnName && f.adapterOf === undefined);
}
