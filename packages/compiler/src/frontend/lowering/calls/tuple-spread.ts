/* A tuple spread among a call's arguments (`clamp(...push(3, 0))`): its
 * length is known, so each of its items is an argument of its own. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, IrType, SrcLoc } from "../../../ir/nodes.js";
import { typeKey } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { npmStaticPackageOfPath } from "../../npm-static.js";
import { locOf } from "../../program.js";
import { descendantsOf } from "../integrity-helpers.js";
import { droppableStatic, pureReemittable } from "../exprs/operands.js";
import { presentIterableObject } from "../exprs/present.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { v8ListSpreadMessage, v8Source } from "./call-printer.js";

/** One argument of a call being completed:
 *  - an expression still to be lowered, no spread;
 *  - a value lowered already: one with no node of its own (`from` null), or
 *    an item of the tuple `from` spreads. `effects`: leaving the item out
 *    would leave out something the program can see;
 *  - a spread of anything but a tuple, its source lowered. */
export type Argument =
  | { node: ts.Expression }
  | { ir: IrExpr; from: ts.SpreadElement | null; effects: boolean }
  | { spread: ts.SpreadElement; src: IrExpr };

/** V8 passes a spread that is the last argument, and the only one, to the call
 * as it is. A call with any other spread it makes through an array it builds
 * first, as `f.apply` does, and its errors read otherwise. */
export function passedAsItIs(nodes: readonly ts.Expression[]): boolean {
  return nodes.findIndex((a) => ts.isSpreadElement(a)) === nodes.length - 1;
}

const isTuple = (L: Lowerer, t: IrType | null): boolean => t?.kind === "record" && L.shapes.get(t.shapeId)?.tuple === true;

/** Is one of `nodes` a spread of a tuple? */
export function spreadsTuple(L: Lowerer, nodes: readonly ts.Expression[]): boolean {
  return nodes.some((a) => ts.isSpreadElement(a) && isTuple(L, L.mapTypeOf(L.typeOf(a.expression))));
}

/** The arguments of one call by position. A spread is lowered when its own
 * position is first asked for, so a caller that asks in ascending order, and
 * lowers what it gets before asking on, lowers in source order. */
export class ArgumentList {
  private readonly args: (Argument | ts.SpreadElement)[];
  /** A missing source has one text in a list V8 passes as it is, and another
   * in one it builds. */
  private readonly atCall: boolean;

  constructor(private readonly L: Lowerer, leading: readonly IrExpr[], nodes: readonly ts.Expression[]) {
    this.args = [
      ...leading.map((ir): Argument => ({ ir, from: null, effects: false })),
      ...nodes.map((node) => (ts.isSpreadElement(node) ? node : { node })),
    ];
    this.atCall = passedAsItIs(nodes);
  }

  at(i: number): Argument | undefined {
    const arg = this.args[i];
    if (arg === undefined || !("kind" in arg)) return arg;
    const src = this.L.lowerExpr(arg.expression);
    this.args.splice(i, 1, ...(tupleItems(this.L, arg, src, this.atCall) ?? [{ spread: arg, src }]));
    return this.args[i] as Argument;
  }

  /** `f` of each argument from position `start` on, in order. */
  mapFrom<T>(start: number, f: (arg: Argument, i: number) => T): T[] {
    const out: T[] = [];
    for (let i = start, arg = this.at(i); arg !== undefined; arg = this.at(++i)) out.push(f(arg, i - start));
    return out;
  }
}

/** The items of the tuple `src`, which `spread` spreads; null where it is no
 * tuple. The first one evaluates the source, once, and tests it where it may
 * be missing; each is a read of the whole tuple, which stops by name where
 * an array changed its length (SEMANTICS.md S164), as `[...t]` does. */
function tupleItems(L: Lowerer, spread: ts.SpreadElement, src: IrExpr, atCall: boolean): Argument[] | null {
  if (src.type.kind !== "record") return null;
  const { shapeId } = src.type;
  const shape = L.shapes.get(shapeId);
  if (shape === undefined || !isTuple(L, src.type)) return null;
  const loc = locOf(spread);
  const stmts: IrStmt[] = [];
  let tuple = src;
  if (!pureReemittable(src)) {
    const held = L.declareHiddenLocal("%spread", src.type);
    stmts.push({ kind: "varDecl", localId: held.id, init: src, loc });
    tuple = { kind: "varRef", localId: held.id, type: src.type, loc };
  }
  const spelled = v8Source(spread.expression);
  const message = !atCall ? v8ListSpreadMessage(spread.expression) : spelled === null ? null : `${spelled} is not iterable (cannot read property undefined)`;
  const tested = presentIterableObject(L, tuple, message);
  if (tested.kind === "present") stmts.push({ kind: "exprStmt", expr: { ...tested, only: "test" }, loc });
  const effects = !droppableStatic(src) || mayHoldSlotUndef(src);
  return [...shape.fields].sort((a, b) => Number(a.name) - Number(b.name)).map((f, i): Argument => {
    const item: IrExpr = { kind: "recordGet", obj: tuple, shapeId, field: f.name, type: f.type, loc };
    return i === 0 && stmts.length > 0
      ? { ir: { kind: "seqExpr", stmts, result: item, type: f.type, loc }, from: spread, effects }
      : { ir: item, from: spread, effects: i === 0 && effects };
  });
}

/** `arg` as a value of the slot type `type`. `blame` stands for a value with
 * no node of its own. */
export function argumentInto(L: Lowerer, arg: Exclude<Argument, { spread: unknown }>, type: IrType, blame: ts.Node): IrExpr {
  if ("node" in arg) return L.lowerExprExpecting(arg.node, type);
  if (arg.from === null) return L.coerceInto(blame, arg.ir, type);
  const dynamic = (t: IrType): boolean => t.kind === "jsval" || t.kind === "dyn";
  // Whether a dynamic value may leave into a typed object is judged by the
  // expression it comes from (S115), and an item has none.
  if (dynamic(arg.ir.type) && L.copiesOnCrossing(type)) {
    L.unsupported("SC1090", arg.from, `spreading an 'any' item of a tuple into a '${L.fmt(type)}' parameter`);
  }
  // A function entering dynamic code takes its name from that expression too.
  if (dynamic(type)) refuseFunctionItem(L, arg.from, arg.ir.type);
  return L.coerceInto(arg.from, arg.ir, type);
}

const FUNCTION_ITEM = "spreading a function in a tuple into an 'any' parameter (its name would be lost)";

/** The items that hold an instance of a class, checked again when every class
 * is known: a class expression that extends the item's may come later. */
const classItems = new WeakMap<Lowerer, { type: IrType; loc: SrcLoc }[]>();

/** Refuses an item of type `t` that can be, or hold, a function. */
function refuseFunctionItem(L: Lowerer, spread: ts.SpreadElement, t: IrType): void {
  if (reaches(L, t, "func")) L.unsupported("SC1090", spread, FUNCTION_ITEM);
  if (!reaches(L, t, "object")) return;
  // A package's own code stops where it runs, which a refusal at the end of
  // the build cannot do.
  if (npmStaticPackageOfPath(spread.getSourceFile().fileName) !== null) L.unsupported("SC1090", spread, FUNCTION_ITEM);
  const items = classItems.get(L) ?? [];
  items.push({ type: t, loc: locOf(spread) });
  classItems.set(L, items);
}

/** refuseFunctionItem for the classes registered since. */
export function finishClassItems(L: Lowerer): void {
  for (const { type, loc } of classItems.get(L) ?? []) {
    if (reaches(L, type, "func")) L.pushDiag(unsupportedDiag("SC1090", loc, FUNCTION_ITEM));
  }
  classItems.delete(L);
}

/** Can a value of type `t` be, or hold, one of type kind `kind`? An instance
 * may be one of any subclass known so far. */
function reaches(L: Lowerer, t: IrType, kind: IrType["kind"], seen = new Set<string>()): boolean {
  if (t.kind === kind) return true;
  const key = typeKey(t);
  if (seen.has(key)) return false;
  seen.add(key);
  const go = (u: IrType): boolean => reaches(L, u, kind, seen);
  switch (t.kind) {
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      return shape !== undefined && (shape.fields.some((f) => go(f.type)) || (shape.indexValue !== undefined && go(shape.indexValue)));
    }
    case "array":
    case "set":
      return go(t.elem);
    case "map":
      return go(t.key) || go(t.value);
    case "union":
      return (L.unions.get(t.unionId)?.arms ?? []).some(go);
    case "object": {
      const info = L.classes.get(t.className);
      return info !== undefined && [info, ...descendantsOf(info)].some((c) => c.def.fields.some((f) => go(f.type)));
    }
    default:
      return false;
  }
}
