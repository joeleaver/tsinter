/* The copies of a value that could keep keys its type does not name (GH #1428),
 * as the lowering notes them for carried-scan.ts. Only with
 * TSINTER_CARRY_SCAN=1; else Lowerer.carry is null and nothing is noted.
 *
 * The lowering of a spread or a rest element leaves no trace of a source
 * without fields, so it notes its sources here; a copy by an interned helper is
 * found by the helper's name (carried-helpers.ts). */
import * as ts from "../ts7/adapter.js";
import { canDynCheckTo, isCallableShape, isReservedField, type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { RECORD_COPIES } from "./carried-helpers.js";
import type { Lowerer } from "./lowerer.js";
import { literalComputedKey, propNameText } from "./exprs/object-literal-keys.js";
import { locOf } from "../program.js";
import { pureReemittable } from "./exprs/operands.js";

/** What a record literal of the IR takes from sources without fields. */
export interface CarryCopy {
  /** In order; `later`: the names a property after the source defines. */
  sources: { recv: IrExpr; later: ReadonlySet<string> }[];
  /** Whether nothing but these and plain properties makes the literal. */
  simple: boolean;
  /** Where it is written, and what it makes. */
  at: string;
  loc: SrcLoc;
  to: IrType;
}

export const carryScanOn = (): boolean => process.env["TSINTER_CARRY_SCAN"] === "1";

/** What the lowering notes, and the lines made from it. */
export interface CarryNotes {
  readonly copies: CarryCopy[];
  /** The statements of a merge helper that stand for a source ("<helper> <parameter>"). */
  readonly anchors: Map<string, IrStmt>;
  /** The shapes a rest element read. */
  readonly rests: Set<string>;
  /** The spreads and rests that no copy here could follow. */
  readonly lost: { why: string; loc: SrcLoc }[];
  /** The `in` tests answered false because the shape lacks the key: their receivers. */
  readonly sites: WeakMap<object, IrExpr>;
  lines: readonly string[];
}
export const newCarryNotes = (): CarryNotes | null =>
  carryScanOn() ? { copies: [], anchors: new Map(), rests: new Set(), lost: [], sites: new WeakMap(), lines: [] } : null;

/** Puts the note on the literal: a property, so that it goes along where a
 * later step copies the node, and carried-scan.ts takes it off again. One that
 * no node of the finished functions has says that a step took the literal
 * apart. */
function note(N: CarryNotes, lit: IrExpr, sources: CarryCopy["sources"], simple: boolean): void {
  (lit as unknown as Noted).carry = N.copies.push({ sources, simple, to: lit.type, loc: lit.loc, at: `${lit.loc.file}:${lit.loc.start}:${JSON.stringify(sources.map((s) => s.recv.type))}` }) - 1;
}
interface Noted { carry?: number }

/** The note of a literal that only copies goes along where it becomes an
 * object of dynamic code. */
export function noteMoved(from: IrExpr & { kind: "recordLit" }, to: IrExpr): void {
  const { carry } = from as unknown as Noted;
  if (carry !== undefined && to.kind === "jsOp" && to.args.length === 0) (to as unknown as Noted).carry = carry;
}

/** Can a value of this shape keep other keys? Not a shape that means
 * something else than its fields say. */
export function canCarry(s: IrRecordShape | undefined): boolean {
  return s !== undefined && s.fields.length === 0 && s.tuple !== true && s.indexValue === undefined;
}

/** The same of a shape with fields too (design-extra-keys-2, steps 2 and 3). */
export function mayCarry(s: IrRecordShape | undefined): boolean {
  return s !== undefined && s.tuple !== true && s.indexValue === undefined && (s.protoMethods ?? []).length === 0 && !isCallableShape(s) &&
    s.fields.every((f) => !isReservedField(s, f.name) && f.name !== "%sym:iterator");
}

/** Notes the sources of the literal `written` for `expr`. */
export function noteLiteralSpreads(L: Lowerer, N: CarryNotes, expr: ts.ObjectLiteralExpression, written: IrExpr, taken: ReadonlyMap<ts.Node, IrExpr>): void {
  if (taken.size === 0) return;
  const named = (p: ts.ObjectLiteralElementLike): string | null =>
    (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isMethodDeclaration(p)) && (!ts.isComputedPropertyName(p.name) || literalComputedKey(L, p.name) !== null)
      ? propNameText(L, p.name) : null;
  const props = [...expr.properties];
  const sources = [...taken].map(([node, recv]) => ({ recv, later: new Set(props.slice(props.indexOf(node as ts.ObjectLiteralElementLike) + 1).map(named).filter((n) => n !== null)) }));
  note(N, written, sources, props.every((p) => taken.has(p) || named(p) !== null));
}

/** Notes the rest element `rest` of a pattern over `recv`. */
export function noteRest(L: Lowerer, N: CarryNotes, rest: IrExpr, recv: IrExpr, shapeId: string, takesOthers: boolean): void {
  N.rests.add(shapeId);
  const shape = L.shapes.get(shapeId);
  if (canCarry(shape) && takesOthers) N.lost.push({ why: "a rest beside other names of a type without fields", loc: rest.loc });
  else if (mayCarry(shape)) note(N, rest, [{ recv, later: new Set() }], true);
}

/** Notes a spread of a union that goes into a type with fields: with a type
 * without fields among its arms, no copy here keeps the keys. */
export function noteArmSpread(L: Lowerer, N: CarryNotes, e: ts.Expression): void {
  if (ts.isParenthesizedExpression(e)) noteArmSpread(L, N, e.expression);
  else if (ts.isConditionalExpression(e)) [e.whenTrue, e.whenFalse].forEach((x) => noteArmSpread(L, N, x));
  else if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
    if (e.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) noteArmSpread(L, N, e.left);
    noteArmSpread(L, N, e.right);
  } else if (!ts.isObjectLiteralExpression(e)) {
    const t = L.typeOf(e);
    const arms: readonly ts.Type[] = (t.flags & ts.TypeFlags.Union) !== 0 ? (t as ts.UnionType).getTypes() : [t];
    if (arms.some((a) => (a.flags & ts.TypeFlags.Object) !== 0 && L.checker.getPropertiesOfType(a).length === 0 && L.checker.getIndexInfosOfType(a).length === 0)) N.lost.push({ why: "a spread of a union with a type without fields among its arms", loc: locOf(e) });
  }
}

type Shapes = { get(id: string): IrRecordShape | undefined };
const shapeOf = (t: IrType | undefined, shapes: Shapes): IrRecordShape | undefined => (t?.kind === "record" ? shapes.get(t.shapeId) : undefined);
/** The family of an interned helper: `rec.width` of `%rec.width.3`. */
export const helperFamily = (name: string): string | undefined => /^%(.+)\.\d+$/.exec(name)?.[1];

/** What the scan asks of the lowering. */
export type CarryFacts = Pick<Lowerer, "shapes" | "unions"> & { readonly notes: CarryNotes };

/** One copy the pass found (`merged`: an Object.assign of several sources,
 * made as a dynamic object and then checked into its type): from the shapes `from` into `to`. */
export interface CopyAt { from: string[]; to: IrType; loc: SrcLoc; fn?: IrFunction; lit?: CarryCopy; node?: Record<string, unknown>; gone?: true; merged?: true }

/** A helper that copies a value of a shape that `can` keep keys. */
export function helperCopy(fn: IrFunction, shapes: Shapes, can: typeof canCarry): CopyAt | null {
  const fam = helperFamily(fn.name);
  if (fam === undefined || (RECORD_COPIES[fam] ?? "carries") === "carries") return null;
  const params = fam === "obj.assign" ? fn.params.slice(1) : fn.params;
  const from = params.flatMap((p) => (p.type.kind === "record" && can(shapes.get(p.type.shapeId)) ? [p.type.shapeId] : []));
  return from.length === 0 ? null : { from, to: fn.returnType, loc: fn.loc, fn };
}

/** Why this copy cannot agree with the readers, or null. `seen`: does
 * anything read the keys of a value of that shape, or copy it on? */
export function lossIn(L: CarryFacts, at: CopyAt, seen: (shapeId: string) => boolean): string | null {
  if (at.gone === true) return "by a step that took the literal apart";
  if (at.to.kind === "jsval") return null;
  const to = shapeOf(at.to, L.shapes);
  const fam = at.fn === undefined ? undefined : helperFamily(at.fn.name);
  const fits = (t: IrType): boolean => t.kind === "dyn" || canDynCheckTo(t, (id) => L.shapes.get(id), (id) => L.unions.get(id), true);
  if (to === undefined || to.tuple === true || (fam !== undefined && RECORD_COPIES[fam] !== "copies")) return "by a helper that reads fields only";
  if (canCarry(to)) return null;
  if (fam === "rec.capture") return fits(at.to) ? null : "into a type no dynamic value converts to";
  if (to.indexValue !== undefined) {
    if (!fits(to.indexValue)) return "into a Record no dynamic value converts to";
    const anchored = (p: { localId: string; type: IrType }): boolean => !canCarry(shapeOf(p.type, L.shapes)) || at.fn!.body.includes(L.notes.anchors.get(`${at.fn!.name} ${p.localId}`)!);
    return fam === "obj.assign" || (fam === "rec.merge" && at.fn!.params.every(anchored)) ? null : "into a Record";
  }
  // A type with fields has no place for the other keys: only while nothing
  // reads the copy's keys does it not matter that they are missing.
  if (seen(to.id)) return "into a type with fields whose keys are read";
  if (at.merged === true) return null;
  if (fam === "rec.width") return fits(at.to) ? null : "into a type no dynamic value converts to";
  if (fam === "obj.assign") return to.fields.every((f) => fits(f.type)) ? null : "into a type no dynamic value converts to";
  if (at.lit === undefined || !at.lit.simple) return "beside another spread";
  const before = at.node!["fields"] as { name: string; value: IrExpr; drop?: true }[];
  const literal = (e: IrExpr): boolean => e.kind === "numLit" || e.kind === "strLit" || e.kind === "boolLit" || e.kind === "unitLit" || (e.kind === "unionWrap" && literal(e.value)) || pureReemittable(e);
  return to.fields.every((f) => at.lit!.sources.every((s) => s.later.has(f.name)) || fits(f.type)) && before.every((f) => literal(f.value)) ? null : "beside a value with effects";
}
