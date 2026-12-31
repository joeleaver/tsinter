/* `Object.assign(record, ...sources)` in a program that is refused without it
 * (GH #1154): a source that may be undefined or null, an object literal, a
 * source whose fields enter the target's by a wrap or another step that keeps
 * the value itself, and several sources.
 *
 * The record is written in place and is the call's value. No record is built.
 *   1. The target is evaluated, then every source, in order.
 *   2. A missing target is Node's TypeError.
 *   3. Each source is copied, in order, by a helper `%obj.assign.<n>`: a
 *      record by the one there always was (recordAssignHelper: its own keys, in
 *      its own order), a literal by one that takes its values (literalHelper).
 *
 * WHAT STAYS REFUSED
 *   - an index signature on either side, an accessor, a tuple, a function with
 *     properties, a class instance
 *   - a field that can hold what its target's cannot (`Partial<T>`, `unknown`)
 *   - a source of a type without fields that is no literal. `f({})` with
 *     `f<T>(d: T): T { return JSON.parse(s) as T; }` is one: the cast to `{}`
 *     loses the keys that Node copies
 *   - a literal with a spread, an accessor, or a key that is no plain name
 *   - a call whose result is used at a type that a source might not bear out
 *     (resultFits) */
import * as ts from "../../ts7/adapter.js";
import {
  type IrExpr,
  type IrLocal,
  type IrRecordShape,
  type IrStmt,
  type IrType,
  type SrcLoc,
  BOOL,
  isArrayIndexKey,
  isUnitType,
  shapeHasAccessorSlots,
  typeEquals,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { orderedRecordWrite } from "../exprs/element-write.js";
import { undefToObjectGuard } from "../exprs/undef-guards.js";
import { armRooted } from "../dyn-arm-rooted.js";
import type { Lowerer } from "../lowerer.js";
import { noteSpreadRead } from "../record-order/live.js";
import type { Lift } from "../refusal-lifts.js";
import { entersWhole, keepsValue, listLiteralInto, typeOfValue } from "./assign-field-types.js";
import { noteAssignTarget } from "./assign-into-copy.js";
import { assignHelperName } from "./assign-helper-name.js";
import { recordAssignHelper } from "./object-static-helpers.js";

const LIFT: Lift = "Object.assign into a record";

type RecordType = IrType & { kind: "record" };
type ListType = RecordType | (IrType & { kind: "array" });

/** A source, evaluated by `decls`. */
interface Source {
  readonly decls: IrStmt[];
  /** Its keys, with the types of their values (typeOfValue). */
  readonly fields: ReadonlyMap<string, IrType | null>;
  /** Does it bring every key, on every run? */
  readonly sure: boolean;
  readonly copyInto: (target: IrExpr) => IrStmt[];
}

/** The shape of a record whose fields are all its keys. */
function plainShape(L: Lowerer, t: IrType): IrRecordShape | null {
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  if (shape === undefined || shape.tuple === true || shape.indexValue !== undefined || shapeHasAccessorSlots(shape)) return null;
  return shape.fields.some((f) => f.internal === true) ? null : shape;
}

const stripParens = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? stripParens(e.expression) : e);

const callOf = (callee: string, args: IrExpr[], type: IrType, loc: SrcLoc): IrStmt => ({ kind: "exprStmt", expr: { kind: "call", callee, args, type, loc }, loc });

/** `value` in a hidden local: its declaration, and a read of it. */
function held(L: Lowerer, value: IrExpr, loc: SrcLoc): { decl: IrStmt; read: IrExpr } {
  const local = L.declareHiddenLocal("%oas", value.type);
  return { decl: { kind: "varDecl", localId: local.id, init: value, loc }, read: { kind: "varRef", localId: local.id, type: value.type, loc } };
}

/** Are the target, and each source that is one, parsed values that the program
 * uses as they are (dyn-arm.ts), and is what the sources hold copied whole? The
 * call then writes into the value itself, as one with a single source always
 * did, and its keys keep Node's order. A source of the program's own types goes
 * in as a copy, so none may hold an object, which has to stay shared. */
export function intoParsedValue(L: Lowerer, call: ts.CallExpression): boolean {
  const [target, ...sources] = call.arguments;
  if (!L.sharedDynamic || isJsSourceFile(call.getSourceFile()) || !armRooted(L, target!)) return false;
  if (sources.some((s) => ts.isSpreadElement(s)) || !L.refusalLifts.takes(LIFT)) return false;
  const declared = (e: ts.Expression): IrRecordShape | null => {
    const type = L.mapTypeOf(L.checker.getTypeAtLocation(e));
    const records = type?.kind === "union" ? (L.unions.get(type.unionId)?.arms ?? []).filter((a) => !isUnitType(a)) : [type];
    const shape = records.length === 1 && records[0] != null ? plainShape(L, records[0]) : null;
    return shape !== null && shape.fields.length > 0 ? shape : null;
  };
  const single = (t: IrType): boolean =>
    t.kind === "f64" || t.kind === "string" || t.kind === "bool" || isUnitType(t) ||
    (t.kind === "union" && (L.unions.get(t.unionId)?.arms ?? []).every(single));
  return declared(target!) !== null && sources.every((s) => {
    const shape = declared(s);
    return shape !== null && (armRooted(L, s) || shape.fields.every((f) => single(f.type)));
  });
}

/** `Object.assign(target, ...sources)`, the target being of the record type
 * `targetType`; null where it stays refused. */
export function lowerAssignIntoRecord(L: Lowerer, call: ts.CallExpression, targetType: RecordType): IrExpr | null {
  const into = plainShape(L, targetType);
  if (into === null || call.arguments.length < 2 || call.arguments.some((a) => ts.isSpreadElement(a))) return null;
  if (isJsSourceFile(call.getSourceFile()) || !L.refusalLifts.takes(LIFT)) return null;
  const loc = locOf(call);
  const value = L.lowerExpr(call.arguments[0]!);
  if (!typeEquals(value.type, targetType)) return null;
  const target = held(L, value, loc);
  const sources: Source[] = [];
  for (const arg of call.arguments.slice(1)) {
    const node = stripParens(arg);
    const source = ts.isObjectLiteralExpression(node) ? literalSource(L, node, targetType, into) : recordSource(L, node, targetType, into);
    if (source === null) return null;
    sources.push(source);
  }
  if (!resultFits(L, call, targetType, into, sources)) return null;
  noteAssignTarget(L, call, targetType.shapeId);
  const guarded = undefToObjectGuard(L, target.read, loc);
  return {
    kind: "seqExpr",
    stmts: [
      target.decl,
      ...sources.flatMap((s) => s.decls),
      ...(guarded === target.read ? [] : [{ kind: "exprStmt", expr: guarded, loc } as IrStmt]),
      ...sources.flatMap((s) => s.copyInto(target.read)),
    ],
    result: target.read,
    type: targetType,
    loc,
  };
}

/** A source that is a record, or one that may be undefined or null. */
function recordSource(L: Lowerer, node: ts.Expression, targetType: RecordType, into: IrRecordShape): Source | null {
  const loc = locOf(node);
  const value = L.lowerExpr(node);
  const union = value.type.kind === "union" ? value.type.unionId : null;
  const arms = union === null ? [value.type] : L.unions.get(union)?.arms ?? [];
  const records = arms.filter((a): a is RecordType => a.kind === "record");
  const type = records[0];
  if (type === undefined || records.length !== 1 || arms.some((a) => a !== type && !isUnitType(a))) return null;
  const from = plainShape(L, type);
  if (from === null || from.fields.length === 0) return null;
  for (const f of from.fields) {
    const slot = into.fields.find((x) => x.name === f.name);
    if (slot === undefined || !keepsValue(L, f.type, slot.type)) return null;
  }
  // The keys that are new to the target come in the source's own order.
  noteSpreadRead(L, type);
  const { decl, read } = held(L, value, loc);
  const copy = (target: IrExpr, source: IrExpr): IrStmt =>
    callOf(recordAssignHelper(L, targetType.shapeId, type.shapeId, loc, true), [target, source], targetType, loc);
  return {
    decls: [decl],
    fields: new Map(from.fields.map((f) => [f.name, f.type])),
    sure: union === null,
    copyInto: (target) => {
      if (union === null) return [copy(target, read)];
      const tag = L.armTag(union, type);
      return [{
        kind: "if",
        cond: { kind: "unionIsTag", unionId: union, tag, negated: false, value: read, type: BOOL, loc },
        then: [copy(target, { kind: "unionNarrow", unionId: union, tag, value: read, type, loc })],
        else_: null,
        loc,
      }];
    },
  };
}

/** An object literal as a source. Its values are lowered as those of
 * `target.key = value` are, in the order of the text, and written once every
 * source is evaluated, in the order of the literal's keys. */
function literalSource(L: Lowerer, node: ts.ObjectLiteralExpression, targetType: RecordType, into: IrRecordShape): Source | null {
  const loc = locOf(node);
  const members: { name: string; prop: ts.PropertyAssignment | ts.ShorthandPropertyAssignment | ts.MethodDeclaration; type: IrType }[] = [];
  const fields = new Map<string, IrType | null>();
  for (const prop of node.properties) {
    if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop) && !ts.isMethodDeclaration(prop)) return null;
    if (!ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name)) return null;
    const name = prop.name.text;
    const slot = into.fields.find((f) => f.name === name);
    if (slot === undefined || name === "__proto__" || fields.has(name) || isUnitType(slot.type)) return null;
    const value = ts.isPropertyAssignment(prop) ? prop.initializer : prop.name;
    const own = typeOfValue(L, value);
    if (!entersWhole(L, value, own, slot.type)) return null;
    fields.set(name, own);
    members.push({ name, prop, type: slot.type });
  }
  const values = members.map(({ prop, type }) => {
    if (ts.isPropertyAssignment(prop)) {
      const list = listLiteralInto(L, prop.initializer, type);
      return held(L, list === null ? L.lowerExprExpecting(prop.initializer, type) : L.lowerArrayLiteral(list, type as ListType), locOf(prop));
    }
    if (ts.isMethodDeclaration(prop)) L.rejectThisInObjectMethod(prop.body ?? prop);
    const value = ts.isMethodDeclaration(prop) ? L.lowerLambda(prop) : L.lowerShorthandValue(prop);
    return held(L, L.coerceInto(prop, value, type), locOf(prop));
  });
  if (values.some((v, i) => !typeEquals(v.read.type, members[i]!.type))) return null;
  // Node lists an object's integer keys first, ascending, whatever the text.
  const rank = (i: number): number => (isArrayIndexKey(members[i]!.name) ? Number(members[i]!.name) : Infinity);
  const order = members.map((_, i) => i).sort((a, b) => (rank(a) === rank(b) ? a - b : rank(a) - rank(b)));
  return {
    decls: values.map((v) => v.decl),
    fields,
    sure: true,
    copyInto: (target) =>
      members.length === 0 ? [] : [callOf(literalHelper(L, targetType, order.map((i) => members[i]!), loc), [target, ...order.map((i) => values[i]!.read)], targetType, loc)],
  };
}

/** Interned `%obj.assign.<n>(t, v0, v1, ...)`: `t[name] = value` for each of
 * `fields`, in order; a value of undefined is written too, as its key is
 * there. The name has the passes know its writes for Object.assign's, which
 * throw on a frozen target in sloppy code as well. */
function literalHelper(L: Lowerer, targetType: RecordType, fields: readonly { name: string; type: IrType }[], loc: SrcLoc): string {
  const key = `obj.assign.literal:${targetType.shapeId}:${JSON.stringify(fields.map((f) => f.name))}`;
  const existing = L.arrHofHelpers.get(key);
  if (existing !== undefined) return existing;
  const helper = assignHelperName(L, L.arrHofHelpers);
  L.arrHofHelpers.set(key, helper);
  const params: IrLocal[] = [
    { id: "t.0", name: "t", type: targetType, mutable: false },
    ...fields.map((f, i) => ({ id: `v${i}.0`, name: `v${i}`, type: f.type, mutable: false })),
  ];
  const read = ({ id, type }: IrLocal): IrExpr => ({ kind: "varRef", localId: id, type, loc });
  const target = read(params[0]!);
  L.liftedFns.push({
    name: helper,
    params: params.map((p) => ({ localId: p.id, name: p.name, type: p.type })),
    returnType: targetType,
    locals: params,
    body: [
      ...fields.map((f, i) =>
        orderedRecordWrite(L, { kind: "recordSet", obj: target, shapeId: targetType.shapeId, field: f.name, value: read(params[i + 1]!), loc }, false)),
      { kind: "return", value: target, loc },
    ],
    loc,
  });
  return helper;
}

/** Can the call's value be used where it stands? TypeScript gives it the
 * target's type and the sources' at once: a `s: string` of a source that was
 * missing, or that a later one has overwritten with undefined, is a string
 * there, and reading it as one would stop. So where the value is used at its
 * own type, each field of that type which is not the target's has to come from
 * the last source with the key, and from one that surely brings it. */
function resultFits(L: Lowerer, call: ts.CallExpression, targetType: RecordType, into: IrRecordShape, sources: readonly Source[]): boolean {
  let used: ts.Node = call;
  while (ts.isParenthesizedExpression(used.parent) || ts.isVoidExpression(used.parent)) used = used.parent;
  if (ts.isExpressionStatement(used.parent)) return true;
  const slot = L.checker.getContextualType(call);
  const slotType = slot === undefined ? null : L.mapTypeOf(slot);
  if (slotType !== null && typeEquals(slotType, targetType)) return true;
  const result = L.mapTypeOf(L.typeOf(call));
  // No static type of its own: whoever needs one refuses it.
  if (result === null) return true;
  const shape = plainShape(L, result);
  return shape !== null && shape.fields.every((f) => {
    const at = into.fields.find((x) => x.name === f.name);
    if (at === undefined) return false;
    if (typeEquals(at.type, f.type)) return true;
    const last = sources.findLast((s) => s.fields.has(f.name));
    const brought = last?.sure === true ? last.fields.get(f.name) : undefined;
    return brought != null && brought.kind !== "undefinedT" && keepsValue(L, brought, f.type);
  });
}

