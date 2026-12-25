/* A tuple that meets an array type inside a union, or through a `??` or a
 * conditional that converts one side (SEMANTICS.md S164): the array slot
 * takes the tuple itself, as a direct flow does (tuple-open-pass.ts).
 *
 * Only a program that is refused without this is lowered with it
 * (lower-entry.ts lowerToIr): elsewhere such a tuple stays the copy S125
 * judges, and nothing here changes a program that builds. */
import * as ts from "../ts7/adapter.js";
import { BOOL, type IrExpr, type IrType, isUnitType, typeEquals } from "../../ir/nodes.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { LowerResult } from "./lower-api.js";
import type { Lowerer } from "./lowerer.js";
import { bindOnce } from "./exprs/operands.js";
import { mayHoldSlotUndef } from "./exprs/undef-values.js";
import { passValid } from "./pass-valid.js";
import { locOf } from "../program.js";
import { tupleOverArray } from "./tuple-pairs.js";

export class TupleArms {
  /** Did a lowering meet a place where a tuple could be shared? */
  found = false;
  /** Is a tuple not the one object this lowering takes it for? It stayed a
   * copy, or the program compares it by a union's arms (tuple-arm-compares.ts). */
  lost = false;
  /** Did sharing change anything here: a tuple shared, or a refusal only a
   * lowering that shares has? If not, it is the lowering without. */
  acted = false;
  /** Did one of the guards of a lowering that shares find something: `lost`,
   * a default that would be lost, an identity test on a copy? */
  guarded = false;
  /** Where the lowering that finds may refuse what sharing lowers (atKey):
   * such a `??` or conditional, a copy S125 refuses. */
  readonly places = new Set<string>();
  /** `share`: are the tuples shared, or only found? */
  constructor(readonly share: boolean) {}

  lose(): void {
    this.acted = this.guarded = this.lost = true;
  }

  /** May the refused program (`base`) be `result`, which shares? Not where
   * it stops at a place `base` does not. */
  isWhole(result: LowerResult, base: LowerResult): boolean {
    return result.module !== null && !this.lost && passValid(result) && newStops(result, base).length === 0;
  }
}

/** The stops at run time `result` has and `base` has not. */
export function newStops(result: LowerResult, base: LowerResult): ScrDiagnostic[] {
  const before = new Set(base.runtimeFences.map(fenceKey));
  return result.runtimeFences.filter((f) => !before.has(fenceKey(f)));
}

/** A place in the source. */
export const atKey = (loc: { file: string; start: number }): string => `${loc.file}\0${loc.start}`;

const fenceKey = (d: ScrDiagnostic): string => `${d.code}\0${d.message}\0${d.loc?.file}\0${d.loc?.start}`;

/** A `??` (`node`) is about to leave out its default, because `left` has a type without
 * undefined, though it can hold one: a narrowed variable a call has cleared,
 * under a cast that says so (`(t as T | undefined) ?? d`).
 * A program that builds with its tuples as copies keeps that (GH #1026); one
 * that is refused does not come to it by sharing them. */
export function refuseLostDefault(L: Lowerer, node: ts.Node, left: IrExpr): void {
  if (L.tupleArms.share && mayHoldSlotUndef(left)) {
    L.tupleArms.acted = L.tupleArms.guarded = true;
    L.unsupported("SC1090", node, "a default for a value whose type has no undefined, but which may hold one");
  }
}

/** Is a value of type `t` an array of `into`'s own elements, or a tuple that
 * can be that array? */
function entersAs(L: Lowerer, t: IrType, into: IrType & { kind: "array" }): "tuple" | "array" | null {
  if (typeEquals(t, into)) return "array";
  const tuple = tupleOverArray(L, t);
  return tuple !== null && typeEquals(tuple.elem, into.elem) ? "tuple" : null;
}

/** The left's arms where `left ?? default` puts a tuple into the array type
 * `into`: null where it has none, or an arm that is neither. */
function tupleLeft(L: Lowerer, left: IrType, into: IrType & { kind: "array" }): readonly IrType[] | null {
  const arms = left.kind === "union" ? L.unions.get(left.unionId)?.arms : undefined;
  if (arms === undefined || !arms.some(isUnitType)) return null;
  const ways = arms.filter((a) => !isUnitType(a)).map((a) => entersAs(L, a, into));
  return ways.includes("tuple") && !ways.includes(null) ? arms : null;
}

/** `left ?? default` with a tuple in `left`, as the array type `into`: the
 * left's value where it has one, else the default, evaluated only then.
 * Null where it is no such expression, or tuples are not shared. */
export function nullishIntoArray(L: Lowerer, expr: ts.BinaryExpression, left: IrExpr, into: IrType): IrExpr | null {
  if (into.kind !== "array" || left.type.kind !== "union") return null;
  const unionId = left.type.unionId;
  const arms = tupleLeft(L, left.type, into);
  if (arms === null) return null;
  L.tupleArms.found = true;
  L.tupleArms.places.add(atKey(locOf(expr)));
  if (!L.tupleArms.share) return null;
  L.tupleArms.acted = true;
  const loc = locOf(expr);
  const right = L.lowerExprExpecting(expr.right, into);
  return bindOnce(L, left, loc, (l) => arms.reduceRight((else_, arm, tag): IrExpr => (isUnitType(arm) ? else_ : {
    kind: "ternary",
    cond: { kind: "unionIsTag", unionId, tag, negated: false, value: l, type: BOOL, loc },
    then: L.coerceToExpected({ kind: "unionNarrow", unionId, tag, value: l, type: arm, loc }, into),
    else_,
    type: into,
    loc,
  }), right));
}

/** `node`, a `??` or a conditional whose own type is a union of a tuple and
 * other arrays (`c ? pair : []`), where the array type `into` is expected:
 * each side enters that type on its own. Null for any other. */
export function tupleArmsInto(L: Lowerer, node: ts.Expression, into: IrType): IrExpr | null {
  if (into.kind !== "array") return null;
  let x = node;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  const nullish = ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken;
  if (!nullish && !ts.isConditionalExpression(x)) return null;
  if (!L.tupleArms.share) return seen(L, x);
  const own = L.mapTypeOf(L.typeOf(x));
  const arms = own?.kind === "union" ? L.unions.get(own.unionId)?.arms ?? [] : [];
  if (!arms.some((a) => entersAs(L, a, into) === "tuple") || !arms.every((a) => a.kind === "array" || entersAs(L, a, into) !== null)) return null;
  L.tupleArms.acted = true;
  if (ts.isConditionalExpression(x)) {
    const cond = L.lowerCondition(x.condition);
    if (cond.kind === "boolLit") return L.lowerExprExpecting(cond.value ? x.whenTrue : x.whenFalse, into);
    return { kind: "ternary", cond, then: L.lowerExprExpecting(x.whenTrue, into), else_: L.lowerExprExpecting(x.whenFalse, into), type: into, loc: locOf(x) };
  }
  const bin = x as ts.BinaryExpression;
  const left = L.lowerExpr(bin.left);
  return nullishIntoArray(L, bin, left, into) ??
    L.unsupported("SC1090", x, "'??' over a tuple whose left is not one of the slot's arrays");
}

/** Notes that `x` may be such a place. The first lowering asks the checker
 * only: mapping a type earlier than it is mapped otherwise would number the unions
 * of a program that builds differently. */
function seen(L: Lowerer, x: ts.Expression): null {
  const t = L.checker.getTypeAtLocation(x);
  if (t.isUnionType() && t.getTypes().some((a) => L.checker.isTupleType(a))) {
    L.tupleArms.found = true;
    L.tupleArms.places.add(atKey(locOf(x)));
  }
  return null;
}

/** tupleArmsInto for an expression whose statement names the array type it
 * goes to and does nothing else with it: an annotated variable's
 * initializer, a value returned from a function with a return type, an
 * assignment that is a statement. */
export function tupleArmsInSlot(L: Lowerer, node: ts.Expression): IrExpr | null {
  if (!ts.isConditionalExpression(node) && !ts.isBinaryExpression(node)) return null;
  let at: ts.Expression = node;
  while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
  const p = at.parent;
  const stored = ts.isVariableDeclaration(p) ? p.type !== undefined && ts.isIdentifier(p.name)
    : ts.isBinaryExpression(p) ? p.right === at && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isExpressionStatement(p.parent)
    : (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === at)) && returnsAnnotated(p);
  if (!stored) return null;
  if (!L.tupleArms.share) return seen(L, node);
  const slot = L.checker.getContextualType(node);
  const into = slot === undefined ? null : L.mapTypeOf(slot);
  return into?.kind === "array" ? tupleArmsInto(L, node, into) : null;
}

/** Has the function that `node` returns from a written return type? */
function returnsAnnotated(node: ts.Node): boolean {
  let f: ts.Node | undefined = node;
  while (f !== undefined && !ts.isFunctionLike(f)) f = f.parent;
  return f !== undefined && (f as ts.SignatureDeclaration).type !== undefined;
}
