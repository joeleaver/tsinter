/* The copies of a value that keeps keys its type does not name (GH #1428;
 * carried-keys.ts has the pass this is a part of).
 *
 * ONE RULE: every reader and every copy of such a value agrees. A copy into a
 * type without fields keeps all keys; into a Record it writes them all; into a
 * type with fields it converts the ones that type names, exactly as a checked
 * conversion of the dynamic value to that type does, and only where nothing
 * reads that type's keys. A program with a copy or
 * reader that cannot do so (lossIn) keeps no such keys anywhere: it is what it
 * was before there were any.
 *
 * The lowering of a spread or a rest element leaves no trace of a source
 * without fields, so it notes its sources here (noteCarrySpread); a copy by an
 * interned helper is found by the helper's name (carried-helpers.ts). */
import * as ts from "../ts7/adapter.js";
import {
  BOOL, DYN, F64, STRING, arrayOf, canDynCheckTo, typeEquals,
  type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, type SrcLoc,
} from "../../ir/nodes.js";
import { RECORD_COPIES } from "./carried-helpers.js";
import type { Lowerer } from "./lowerer.js";
import { literalComputedKey, propNameText } from "./exprs/object-literal-keys.js";
import { pureReemittable } from "./exprs/operands.js";

/** What a record literal of the IR takes from sources without fields. */
export interface CarryCopy {
  /** In order; `later`: the names a property after the source defines. */
  sources: { recv: IrExpr; later: ReadonlySet<string> }[];
  /** Whether nothing but these and plain properties makes the literal. */
  simple: boolean;
  /** Where it is written, and what it makes. */
  at: string;
  to: IrType;
}

/** Puts the note on the literal: a property, so that it goes along where a
 * later step copies the node. One that no node of the finished functions has
 * says that a step took the literal apart (carryingShapes). */
function note(L: Lowerer, lit: IrExpr, sources: CarryCopy["sources"], simple: boolean): void {
  (lit as IrExpr & { kind: "recordLit" }).carry = L.carryCopies.push({ sources, simple, to: lit.type, at: `${lit.loc.file}:${lit.loc.start}:${JSON.stringify(sources.map((s) => s.recv.type))}` }) - 1;
}

/** Can a value of this shape keep other keys? Not a shape that means
 * something else than its fields say. */
export function canCarry(s: IrRecordShape | undefined): boolean {
  return s !== undefined && s.fields.length === 0 && s.tuple !== true && s.indexValue === undefined;
}

/** Notes the sources without fields of the literal `written` for `expr`. */
export function noteLiteralSpreads(L: Lowerer, expr: ts.ObjectLiteralExpression, written: IrExpr, taken: ReadonlyMap<ts.Node, IrExpr>): void {
  if (taken.size === 0) return;
  const named = (p: ts.ObjectLiteralElementLike): string | null =>
    (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isMethodDeclaration(p)) && (!ts.isComputedPropertyName(p.name) || literalComputedKey(L, p.name) !== null)
      ? propNameText(L, p.name) : null;
  const props = [...expr.properties];
  const sources = [...taken].map(([node, recv]) => ({ recv, later: new Set(props.slice(props.indexOf(node as ts.ObjectLiteralElementLike) + 1).map(named).filter((n) => n !== null)) }));
  note(L, written, sources, props.every((p) => taken.has(p) || named(p) !== null));
}

/** Notes the rest element `rest` of a pattern over `recv`. */
export function noteRest(L: Lowerer, rest: IrExpr, recv: IrExpr, shapeId: string, takesOthers: boolean): void {
  L.carryRests.add(shapeId);
  if (!canCarry(L.shapes.get(shapeId))) return;
  if (takesOthers) L.carryLost = true;
  else note(L, rest, [{ recv, later: new Set() }], true);
}

/** Notes a spread of a union that goes into a type with fields: with a type
 * without fields among its arms, no copy here keeps the keys. */
export function noteArmSpread(L: Lowerer, e: ts.Expression): void {
  if (ts.isParenthesizedExpression(e)) noteArmSpread(L, e.expression);
  else if (ts.isConditionalExpression(e)) [e.whenTrue, e.whenFalse].forEach((x) => noteArmSpread(L, x));
  else if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
    if (e.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) noteArmSpread(L, e.left);
    noteArmSpread(L, e.right);
  } else if (!ts.isObjectLiteralExpression(e)) {
    const t = L.typeOf(e);
    const arms: readonly ts.Type[] = (t.flags & ts.TypeFlags.Union) !== 0 ? (t as ts.UnionType).getTypes() : [t];
    if (arms.some((a) => (a.flags & ts.TypeFlags.Object) !== 0 && L.checker.getPropertiesOfType(a).length === 0 && L.checker.getIndexInfosOfType(a).length === 0)) L.carryLost = true;
  }
}

type Shapes = { get(id: string): IrRecordShape | undefined };
const shapeOf = (t: IrType | undefined, shapes: Shapes): IrRecordShape | undefined => (t?.kind === "record" ? shapes.get(t.shapeId) : undefined);
const family = (name: string): string | undefined => /^%(.+)\.\d+$/.exec(name)?.[1];

/** What the scan asks of the lowering. */
export type CarryFacts = Pick<Lowerer, "shapes" | "unions" | "carryCopies" | "carryAnchors" | "carryRests" | "carryLost" | "carrySites">;

/** One copy the pass found (`merged`: an Object.assign of several sources,
 * made as a dynamic object and then checked into its type): from the shapes `from` into `to`. */
export interface CopyAt { from: string[]; to: IrType; fn?: IrFunction; lit?: CarryCopy; node?: Record<string, unknown>; gone?: true; merged?: true }

/** A helper that copies a value of a shape without fields. */
export function helperCopy(fn: IrFunction, shapes: Shapes): CopyAt | null {
  const fam = family(fn.name);
  if (fam === undefined || (RECORD_COPIES[fam] ?? "carries") === "carries") return null;
  const params = fam === "obj.assign" ? fn.params.slice(1) : fn.params;
  const from = params.flatMap((p) => (p.type.kind === "record" && canCarry(shapes.get(p.type.shapeId)) ? [p.type.shapeId] : []));
  return from.length === 0 ? null : { from, to: fn.returnType, fn };
}

/** Why this copy cannot agree with the readers, or null. `seen`: does
 * anything read the keys of a value of that shape, or copy it on? */
export function lossIn(L: CarryFacts, at: CopyAt, seen: (shapeId: string) => boolean): string | null {
  if (at.gone === true) return "by a step that took the literal apart";
  if (at.to.kind === "jsval") return null;
  const to = shapeOf(at.to, L.shapes);
  const fam = at.fn === undefined ? undefined : family(at.fn.name);
  const fits = (t: IrType): boolean => t.kind === "dyn" || canDynCheckTo(t, (id) => L.shapes.get(id), (id) => L.unions.get(id), true);
  if (to === undefined || to.tuple === true || (fam !== undefined && RECORD_COPIES[fam] !== "copies")) return "by a helper that reads fields only";
  if (canCarry(to)) return null;
  if (fam === "rec.capture") return fits(at.to) ? null : "into a type no dynamic value converts to";
  if (to.indexValue !== undefined) {
    if (!fits(to.indexValue)) return "into a Record no dynamic value converts to";
    const anchored = (p: { localId: string; type: IrType }): boolean => !canCarry(shapeOf(p.type, L.shapes)) || at.fn!.body.includes(L.carryAnchors.get(`${at.fn!.name} ${p.localId}`)!);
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

/** Operations of dynamic code that add or take away a key and that S125's
 * judgement of copies does not count as writes (it refuses a program whose
 * other writes could reach a copied value: width-copy-tables.ts DYN_WRITER). */
const KEY_CHANGES = new Set(["om.delete", "om.deleteDyn", "om.defineProperty", "om.defineProperties"]);

/** Can this node change the keys of an object made earlier? Object.assign
 * onto a literal written there makes a new one, and one onto the answer of
 * another changes what that one did. */
export function changesKeys(e: Record<string, unknown>): boolean {
  if (e["kind"] === "libCall") return KEY_CHANGES.has(e["fn"] as string);
  const assigns = (x: Record<string, unknown>): boolean => x["kind"] === "call" && family(x["callee"] as string) === "obj.assign";
  if (!assigns(e)) return false;
  const onto = (e["args"] as IrExpr[])[0]!;
  return onto.kind !== "recordLit" && !assigns(onto as unknown as Record<string, unknown>);
}

/** Is it a copy where Node hands on the object itself? Beside a later change
 * of the object's keys the copy keeps the old ones, and a program that
 * compares the two sees it; without kept keys neither had any. */
export function standsForSource(at: CopyAt): boolean {
  return at.fn !== undefined && ["rec.width", "rec.capture"].includes(family(at.fn.name)!);
}

/** The same for a checked conversion: does it copy a dynamic value that
 * something else can hold into a record with a place for keys? */
export function convertsHeld(e: Record<string, unknown>, into: Iterable<string>, shapes: Shapes): boolean {
  const v = e["value"] as IrExpr | undefined;
  return !(v?.kind === "libCall" && v.fn === "json.parse") && [...into].some((id) => !canCarry(shapes.get(id)));
}

const local = (id: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId: id, type, loc });
const lib = (fn: string, args: IrExpr[], type: IrType, loc: SrcLoc): IrExpr => ({ kind: "libCall", fn, args, type, loc }) as IrExpr;
const str = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
/** A new dynamic object without keys, and a value checked into `type`. */
export const emptyDyn = (loc: SrcLoc): IrExpr => ({ kind: "dynObjLit", fields: [], type: DYN, loc });
export const checked = (value: IrExpr, type: IrType, loc: SrcLoc): IrExpr => (typeEquals(type, DYN) ? value : { kind: "dynCheck", value, type, loc });
/** Copies the own members of `from` onto the new object `to`, as a spread. */
export const copyOnto = (to: IrExpr, from: IrExpr, loc: SrcLoc): IrExpr => lib("dyn.assignExcept", [to, from, { kind: "dynArrLit", elems: [], type: DYN, loc }], DYN, loc);

const keyOf = (c: IrExpr, key: IrExpr, type: IrType, loc: SrcLoc): IrExpr => checked({ kind: "dynKeyGet", key, value: c, type: DYN, loc }, type, loc);

/** The keys of `c` that the record `t` names, written into it. */
export function writeNamed(t: IrExpr, shape: IrRecordShape, c: IrExpr, later: ReadonlySet<string>, loc: SrcLoc): IrStmt[] {
  return shape.fields.filter((f) => !later.has(f.name)).map((f) => ({
    kind: "if", cond: lib("dyn.hasOwn", [c, str(f.name, loc)], BOOL, loc),
    then: [{ kind: "recordSet", obj: t, shapeId: shape.id, field: f.name, value: keyOf(c, str(f.name, loc), f.type, loc), loc }], else_: null, loc,
  }));
}

/** Every key of `c`, in its order, written into the Record `t`. */
export function writeAll(fn: IrFunction, n: number, t: IrExpr, shape: IrRecordShape, c: IrExpr, loc: SrcLoc): IrStmt[] {
  const ksT = arrayOf(STRING);
  const [ks, i, k] = [`cks${n}.0`, `ci${n}.0`, `ck${n}.0`];
  const [ksR, iR, kR] = [local(ks, ksT, loc), local(i, F64, loc), local(k, STRING, loc)];
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  fn.locals.push(
    { id: ks, name: `cks${n}`, type: ksT, mutable: false },
    { id: i, name: `ci${n}`, type: F64, mutable: true },
    { id: k, name: `ck${n}`, type: STRING, mutable: false },
  );
  return [
    { kind: "varDecl", localId: ks, init: checked(lib("dyn.objKeys", [c], DYN, loc), ksT, loc), loc },
    {
      kind: "for",
      init: { kind: "varDecl", localId: i, init: num(0), loc },
      cond: { kind: "bin", op: "<", left: iR, right: { kind: "arrIntrinsic", method: "length", receiver: ksR, args: [], type: F64, loc }, type: BOOL, loc },
      update: { kind: "assign", localId: i, value: { kind: "bin", op: "+", left: iR, right: num(1), type: F64, loc }, loc },
      body: [
        { kind: "varDecl", localId: k, init: { kind: "arrayGet", arr: ksR, index: iR, type: STRING, loc }, loc },
        { kind: "recordKeySet", obj: t, shapeId: shape.id, key: kR, value: keyOf(c, kR, shape.indexValue!, loc), loc },
      ],
      loc,
    },
  ];
}
