/* `recv.map(f) as T` where T is a tuple type and the receiver certainly has
 * as many items as T has positions (GH #1318): the results fill the tuple.
 *
 * `map` answers a list, and a list is not a tuple (SEMANTICS.md S164): one
 * whose length is not known stays refused where it meets a tuple's slot. Two
 * receivers have a length nothing can change while `map` runs:
 *   - a tuple. Its positions are fixed as long as no code holds it, or what it
 *     is a copy of or was copied into, as a list it may resize
 *     (tuple-as-list.ts), which only the finished program tells;
 *   - an array literal without a spread and without holes. Only the
 *     callback's third argument reaches it, and that one has to be read only
 *     (tuple-arr-param.ts).
 * For both, `map` notes how to call back once per position (noteMapFill), and
 * the cast builds the tuple from those calls (mapIntoTuple), in order. No list
 * is built. A result of another item type than T's positions is left the list
 * it is, and so refused as ever.
 *
 * The callback has to be readable at the call (takesNoMore). JavaScript passes
 * it the index and the list whatever its type says, and a function VALUE can be
 * one that takes more than its type names; nothing here looks for the functions
 * a value may be. settleMapFills refuses what is not certain. */
import * as ts from "../../ts7/adapter.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc, F64, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { locOf } from "../../program.js";
import type { Lowerer } from "../lowerer.js";
import { compiledBy } from "../lift-evidence.js";
import type { Lift } from "../refusal-lifts.js";
import { isBuiltinCallback } from "../builtins/builtin-callbacks.js";
import { bodyReadsArguments } from "../calls/lambdas.js";
import { bindingNeverReassigned } from "../calls/nullish-bindings.js";
import { functionBoundTo } from "../island-views/freshness.js";
import { mayChangeLength } from "../tuple-as-list.js";
import { tupleArrayParamReadOnly } from "./tuple-arr-param.js";

const LIFT: Lift = "map result that fills a tuple";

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
  /** The callback: the argument, and its lowered value. */
  callback: { node: ts.Expression; value: IrExpr };
}

/** The noted maps of one lowering, and the ones that filled a tuple. */
export class MapFills {
  readonly noted = new WeakMap<IrExpr, MapFill>();
  readonly filled: { receiver: string | undefined; readable: boolean; at: SrcLoc }[] = [];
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

/** Does the callback take no more than the call passes it? Told from its own
 * parameters, so it is a built-in or a function literal written at the call, or
 * a name bound to one function for good. */
function takesNoMore(L: Lowerer, { node, value }: MapFill["callback"]): boolean {
  if (isBuiltinCallback(value)) return true;
  const e = bare(node);
  const fn = ts.isArrowFunction(e) || ts.isFunctionExpression(e) ? e : ts.isIdentifier(e) ? functionBoundTo(L, e) : null;
  if (fn === null || value.type.kind !== "func") return false;
  if (ts.isFunctionDeclaration(fn)) {
    const sym = L.resolveValueSymbol(e as ts.Identifier);
    if (!sym || L.checker.declarationsOf(sym).length !== 1 || !bindingNeverReassigned(L, sym, fn)) return false;
  }
  if (fn.parameters.length > value.type.params.length || fn.parameters.some((p) => p.dotDotDotToken !== undefined)) return false;
  // An arrow's `arguments` are those of the function around it.
  return ts.isArrowFunction(fn) || ![fn.body, ...fn.parameters].some((body) => bodyReadsArguments({ body }));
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
  const { params, ret } = f.type;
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
  return noteMapFill(L, list, { count: elems.length, build, callback: { node: call.arguments[0]!, value: f } });
}

/** Can `t` be a tuple type of `count` positions? Told without mapping it, which
 * would leave a trace in a lowering that goes on without the lift. Yes also for
 * a type that only its mapping tells, such as a type parameter. */
function mayHavePositions(L: Lowerer, t: ts.Type, count: number): boolean {
  if (L.checker.isTupleType(t)) return L.checker.getTypeArguments(t as ts.TypeReference).length === count;
  const no = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.NonPrimitive;
  return (t.flags & no) === 0 && !L.checker.isArrayType(t);
}

/** What the refusal of `cast` may name without the lift: the cast, parentheses
 * around it, or the declaration it is the value of. */
function placesOf(cast: ts.Node): readonly ts.Node[] {
  const at = [cast];
  let up = cast.parent;
  for (; ts.isParenthesizedExpression(up); up = up.parent) at.push(up);
  return ts.isVariableDeclaration(up) ? [...at, up] : at;
}

/** `list as <the type of target>` as the tuple the list's items fill, or null
 * where it is not one: `list` is no noted `map`, or the type is no tuple of as
 * many positions of the items' own type. */
export function mapIntoTuple(L: Lowerer, target: ts.TypeNode, list: IrExpr): IrExpr | null {
  const fill = L.mapFills.noted.get(list);
  if (fill === undefined || list.type.kind !== "array") return null;
  const targetTs = L.checker.getTypeFromTypeNode(target);
  if (!mayHavePositions(L, targetTs, fill.count) || !L.refusalLifts.takes(LIFT, placesOf(target.parent))) return null;
  const type = L.mapTypeOf(targetTs);
  if (type === null || !fits(L, fill.count, list.type.elem, type)) return null;
  compiledBy(L, LIFT, placesOf(target.parent));
  // The calls take the place of the list.
  const at = L.ctx.locals.findIndex((l) => l.id === fill.list);
  if (at >= 0) L.ctx.locals.splice(at, 1);
  const { before, calls } = fill.build();
  const { loc } = list;
  L.mapFills.filled.push({ receiver: fill.receiver, readable: takesNoMore(L, fill.callback), at: locOf(target.parent) });
  const result: IrExpr = { kind: "recordLit", fields: calls.map((value, k) => ({ name: String(k), value })), type, loc };
  return { kind: "seqExpr", stmts: before, result, type, loc };
}

/** Is `inner` in `inner as T`, T being `target`, a `map` under casts of its own
 * (`t.map(f) as unknown as T`) that fills T? Those are erased, so no dynamic
 * value is bound there (dyn-arm-spec.ts). */
export function castsMapToTuple(L: Lowerer, inner: ts.Expression, target: IrType): boolean {
  const count = tuplePositions(L, target)?.length;
  const call = bare(inner);
  if (count === undefined || call === inner || !ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== "map") return false;
  const recv = call.expression.expression;
  const literal = plainLiteral(recv);
  if (literal !== null ? literal.elements.length !== count : !mayHavePositions(L, L.typeOf(recv), count)) return false;
  if (!L.refusalLifts.takes(LIFT, placesOf(inner.parent))) return false;
  const list = L.mapTypeOf(L.typeOf(call));
  return list?.kind === "array" && fits(L, count, list.elem, target);
}

/** The positions of the tuple type `type`; undefined for any other. */
function tuplePositions(L: Lowerer, type: IrType): readonly { type: IrType }[] | undefined {
  const shape = type.kind === "record" ? L.shapes.get(type.shapeId) : undefined;
  return shape?.tuple === true ? shape.fields : undefined;
}

/** Is `type` a tuple of `count` positions, each of type `elem`? */
function fits(L: Lowerer, count: number, elem: IrType, type: IrType): boolean {
  const positions = tuplePositions(L, type);
  return positions?.length === count && positions.every((f) => typeEquals(f.type, elem));
}

/** Refuses the fills that are not certain in the finished program: the receiver
 * may have had another length by then, or the callback may take more than its
 * type says. The program then says what it says without the lift
 * (lowering-rounds.ts), so one text does for both. */
export function settleMapFills(L: Lowerer, functions: IrFunction[]): void {
  /** By shape: may a tuple of it come to have another length? */
  const known = new Map<string, boolean>();
  const resized = (shapeId: string): boolean => {
    const may = known.get(shapeId) ?? mayChangeLength(L, functions, shapeId);
    known.set(shapeId, may);
    return may;
  };
  for (const { receiver, readable, at } of L.mapFills.filled) {
    if (readable && (receiver === undefined || !resized(receiver))) continue;
    L.pushDiag(unsupportedDiag("SC1090", at, "a '.map()' result cast to a tuple type it may not fill"));
  }
}
