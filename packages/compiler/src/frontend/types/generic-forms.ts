/* Generic type forms mapType resolves before its main dispatch: narrowed
 * type parameters, bound and generic indexed accesses, the Awaited and
 * utility aliases, uninhabited record arms, and hybrid callable
 * intersections. */
import * as ts from "../ts7/adapter.js";
import { type IrType, isUnitType, typeEquals, typeKey, shapeFieldCopy } from "../../ir/nodes.js";
import { mapType } from "./map-type.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { withUndefinedArm } from "./type-queries.js";

/** A union PART that no value inhabits: a plain object type (a type
 * literal or interface — never a class, whose instances exist whatever
 * their field types say) with a REQUIRED property typed `never`. An
 * optional `never` property is the absent-field spelling and stays
 * inhabited (S135). */
export function isUninhabitedRecordArm(part: ts.Type, checker: TypeMapperCtx["checker"]): boolean {
  if ((part.flags & ts.TypeFlags.Object) === 0) return false;
  // Tuples and arrays are not records: a `[string, never]` element type is
  // the checker's spelling of a JavaScript inference residue (the JS
  // `Object.entries(...).map(([k]) => [k, v])` pair), and it keeps its own
  // mapping and fences.
  if (checker.isTupleType(part) || checker.isArrayType(part)) return false;
  const sym = part.getSymbol();
  if (sym !== undefined && (sym.flags & ts.SymbolFlags.Class) !== 0) return false;
  return checker.getPropertiesOfType(part).some(
    (p) => (p.flags & ts.SymbolFlags.Optional) === 0 && (checker.getTypeOfSymbol(p).flags & ts.TypeFlags.Never) !== 0,
  );
}

/** The narrowed-type-parameter recognizer behind mapType's early return:
 * a union/intersection over exactly ONE type parameter whose companions
 * are all `{}`-empty shapes or the null/undefined units. Returns the
 * bound type filtered to the arms the companions allow, null when the
 * pattern matches but cannot map (unbound parameter, nothing left), and
 * undefined when the type is not this pattern at all (the caller falls
 * through to the ordinary mapping). */
export function mapNarrowedTypeParam(type: ts.Type, ctx: TypeMapperCtx): IrType | null | undefined {
  const { checker, unions, resolveTypeParam } = ctx;
  if (!resolveTypeParam) return undefined;
  const isEmptyShape = (t: ts.Type): boolean =>
    (t.flags & ts.TypeFlags.Object) !== 0 &&
    checker.getPropertiesOfType(t).length === 0 &&
    checker.getCallSignatures(t).length === 0 &&
    checker.getConstructSignatures(t).length === 0 &&
    checker.getIndexInfosOfType(t).length === 0;
  let tp: ts.Type | null = null;
  let allowNonUnit = false;
  let allowUndefined = false;
  let allowNull = false;
  const visitCompanion = (c: ts.Type): boolean => {
    if (isEmptyShape(c)) return (allowNonUnit = true);
    if (c.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) return (allowUndefined = true);
    if (c.flags & ts.TypeFlags.Null) return (allowNull = true);
    // A companion UNION (`T & ({} | null)`): each part is an allowance.
    if (c.isUnionType()) return c.getTypes().every(visitCompanion);
    return false;
  };
  const visitPart = (part: ts.Type): boolean => {
    if (!part.isIntersectionType()) return false;
    for (const p of part.getTypes()) {
      if (p.flags & ts.TypeFlags.TypeParameter) {
        if (tp && tp !== p) return false; // two different parameters: not this pattern
        tp = p;
        continue;
      }
      if (!visitCompanion(p)) return false;
    }
    return true;
  };
  const parts: readonly ts.Type[] = type.isUnionType() ? type.getTypes() : [type];
  if (!parts.every(visitPart) || !tp) return undefined;
  const bound = resolveTypeParam(tp);
  if (!bound) return null;
  if (bound.kind !== "union") return allowNonUnit ? bound : null;
  const def = unions.get(bound.unionId);
  if (!def) return null;
  const arms = def.arms.filter((a) =>
    a.kind === "undefinedT" ? allowUndefined : a.kind === "nullT" ? allowNull : allowNonUnit,
  );
  if (arms.length === 0) return null;
  if (arms.length === 1) return isUnitType(arms[0]!) ? null : arms[0]!;
  // Filtering preserves the canonical (typeKey-sorted) arm order.
  return { kind: "union", unionId: unions.intern(arms) };
}

/** `T[K]` inside a generic body, resolved through the instantiation's BOUND
 * checker types (the checker keeps indexed accesses over type parameters
 * symbolic). Object and index sides each resolve through resolveTypeParamTs
 * when they are type parameters; when the index lands on ONE literal key
 * (`K extends keyof T` bound to `"a"` — inference preserves the literal
 * there), the named property's type maps like a concrete member read. A
 * non-literal index (K bound to `string` or a key union) answers null: the
 * access has no one property type, and the per-site keyed-read machinery
 * (or its fences) owns the story. */
export function mapBoundIndexedAccess(type: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const { checker, resolveTypeParamTs } = ctx;
  if (!resolveTypeParamTs || !type.isIndexedAccessType()) return null;
  const resolveSide = (t: ts.Type): ts.Type | null =>
    t.flags & ts.TypeFlags.TypeParameter ? resolveTypeParamTs(t) : t;
  const objT = resolveSide(type.getObjectType());
  const idxT = resolveSide(type.getIndexType());
  if (!objT || !idxT) return null;
  const key = idxT.isStringLiteralType()
    ? idxT.value
    : idxT.isNumberLiteralType()
      ? String(idxT.value)
      : null;
  if (key === null) return null;
  const prop = checker.getPropertyOfType(objT, key);
  if (!prop) return null;
  return mapType(checker.getTypeOfSymbol(prop), ctx);
}

/** `t` as the instance being lowered has it, for the rules that ask whether
 * a type IS `unknown`, `any` or `object` (all three map to jsval, so the IR
 * type cannot say): a type parameter is the checker type bound to it, a
 * `T[K]` its named property's, and a union with an `unknown` or `any` part is
 * that part, as the checker collapses it where the caller's types are
 * concrete. Without this `{ a: T }` with T = unknown is a dynamic value
 * inside the instance and a record at its call (GH #735).
 * `t` itself when no binding answers. */
export function instanceTypeOf(t: ts.Type, ctx: TypeMapperCtx): ts.Type {
  const { checker, resolveTypeParamTs } = ctx;
  if (!resolveTypeParamTs) return t;
  if (t.flags & ts.TypeFlags.TypeParameter) return resolveTypeParamTs(t) ?? t;
  if (t.isUnionType()) {
    const parts = t.getTypes().map((p) => instanceTypeOf(p, ctx));
    return parts.find((p) => (p.flags & ts.TypeFlags.Any) !== 0) ?? parts.find((p) => (p.flags & ts.TypeFlags.Unknown) !== 0) ?? t;
  }
  if (t.isIndexedAccessType()) {
    const key = instanceTypeOf(t.getIndexType(), ctx);
    const name = key.isStringLiteralType() ? key.value : key.isNumberLiteralType() ? String(key.value) : null;
    const prop = name === null ? undefined : checker.getPropertyOfType(instanceTypeOf(t.getObjectType(), ctx), name);
    return prop ? instanceTypeOf(checker.getTypeOfSymbol(prop), ctx) : t;
  }
  // `Awaited<T>` and `T & {}` (NonNullable<T>) of one of the three stay it.
  const inner = awaitedTypeParam(t, ctx) ?? nonNullableTypeParam(t, ctx);
  if (inner !== null) {
    const bound = instanceTypeOf(inner, ctx);
    if ((bound.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive)) !== 0) return bound;
  }
  return t;
}

/** The `T` of `T & {}`, which is what `NonNullable<T>` resolves to; null for
 * any other type. */
function nonNullableTypeParam(t: ts.Type, ctx: TypeMapperCtx): ts.Type | null {
  if (!t.isIntersectionType()) return null;
  const [param, ...others] = [...t.getTypes()].sort((a, b) => (b.flags & ts.TypeFlags.TypeParameter) - (a.flags & ts.TypeFlags.TypeParameter));
  if (param === undefined || !(param.flags & ts.TypeFlags.TypeParameter)) return null;
  const empty = (o: ts.Type): boolean =>
    (o.flags & ts.TypeFlags.Object) !== 0 && ctx.checker.getPropertiesOfType(o).length === 0 &&
    ctx.checker.getCallSignatures(o).length === 0 && ctx.checker.getConstructSignatures(o).length === 0 &&
    ctx.checker.getIndexInfosOfType(o).length === 0;
  return others.every(empty) ? param : null;
}

/** The `T` of the standard library's `Awaited<T>` over a type parameter
 * (not a user's shadowing alias); null for any other type. */
function awaitedTypeParam(type: ts.Type, ctx: TypeMapperCtx): ts.Type | null {
  const alias = type.getAliasSymbol();
  if (!alias || alias.name !== "Awaited") return null;
  const aliasArgs = type.getAliasTypeArguments();
  const arg = aliasArgs[0];
  if (aliasArgs.length !== 1 || !arg) return null;
  if (!(arg.flags & ts.TypeFlags.TypeParameter)) return null;
  const isLibAlias = ctx.checker.declarationsOf(alias).some(
    (d) => ts.isTypeAliasDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
  );
  return isLibAlias ? arg : null;
}

export function mapGenericAwaitedAlias(type: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const { resolveTypeParam } = ctx;
  if (!resolveTypeParam) return null;
  const arg = awaitedTypeParam(type, ctx);
  if (arg === null) return null;
  const bound = resolveTypeParam(arg);
  if (!bound) return null;
  let r = bound;
  while (r.kind === "promise") r = r.inner;
  return r;
}

/** `T[K]` where T is a STILL-GENERIC type parameter, resolved against the
 * lowerer's binding — the checker keeps the access symbolic inside a
 * generic body (the mockable-clock module shape: a JSDoc-generic factory
 * whose declared return carries `implementation: T[K]` members). The
 * binding decides which field types the access can name: a string-LITERAL
 * index picks its one declared field (the index signature's value type for
 * an undeclared name); an all-keys index — `keyof T` over the same
 * parameter, or an index parameter whose own binding widened to plain
 * string — covers every declared field. The mapping answers only when
 * every covered field agrees on ONE IR type (the call boundary resolved
 * the same access against the concrete T, so the shapes intern equal);
 * disagreeing fields would need a union whose arms this relation cannot
 * vouch for — those stay unmapped, keeping their fences. */
export function mapGenericIndexedAccess(type: ts.Type, ctx: TypeMapperCtx, asUnion = false): IrType | null {
  const { resolveTypeParam, shapes } = ctx;
  if (!resolveTypeParam || !type.isIndexedAccessType()) return null;
  const obj = type.getObjectType();
  if (!(obj.flags & ts.TypeFlags.TypeParameter)) return null;
  const bound = resolveTypeParam(obj);
  if (!bound || bound.kind !== "record") return null;
  const shape = shapes.get(bound.shapeId);
  if (!shape || shape.tuple) return null;
  const idx = type.getIndexType();
  let covered: IrType[] | null = null;
  if (idx.isStringLiteralType()) {
    const f = shape.fields.find((x) => x.name === idx.value);
    covered = f ? [f.type] : shape.indexValue ? [shape.indexValue] : null;
  } else {
    const allKeys =
      (idx.flags & ts.TypeFlags.TypeParameter && resolveTypeParam(idx)?.kind === "string") ||
      (idx.isIndexType() && idx.getTarget() === obj);
    if (allKeys) {
      covered = shape.fields.map((f) => f.type);
      if (shape.indexValue) covered.push(shape.indexValue);
    }
  }
  if (!covered || covered.length === 0) return null;
  const first = covered[0]!;
  if (covered.every((t) => typeEquals(t, first))) return first;
  // The one-world lanes, only when asked (after mapBoundIndexedAccess has
  // had its say on a K bound to one literal): an all-keys access over
  // fields of different kinds (paperclip's `removeUndefined<T>` over
  // `Object.entries(input)`, `[string, T[keyof T]][]`) is the union of the
  // field types, exactly what the checker computes for the concrete T.
  if (!asUnion || ctx.sharedDynamic !== true) return null;
  const byKey = new Map<string, IrType>();
  for (const t of covered) {
    for (const arm of t.kind === "union" ? (ctx.unions.get(t.unionId)?.arms ?? [t]) : [t]) byKey.set(typeKey(arm), arm);
  }
  const arms = [...byKey.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((e) => e[1]);
  return arms.length === 1 ? arms[0]! : { kind: "union", unionId: ctx.unions.intern(arms) };
}

export function mapGenericUtilityAlias(widened: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const { resolveTypeParam, shapes, unions } = ctx;
  if (!resolveTypeParam) return null;
  const alias = widened.getAliasSymbol();
  if (!alias || (alias.name !== "Partial" && alias.name !== "Readonly")) return null;
  const aliasArgs = widened.getAliasTypeArguments();
  const arg = aliasArgs[0];
  if (aliasArgs.length !== 1 || !arg) return null;
  if (!(arg.flags & ts.TypeFlags.TypeParameter)) return null;
  // Provenance: the STANDARD LIBRARY's alias, not a user's shadowing one.
  const isLibAlias = ctx.checker.declarationsOf(alias).some(
    (d) => ts.isTypeAliasDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
  );
  if (!isLibAlias) return null;
  const bound = resolveTypeParam(arg);
  if (!bound || bound.kind !== "record") return null;
  if (alias.name === "Readonly") return bound;
  const shape = shapes.get(bound.shapeId);
  if (!shape) return null;
  // Partial over an index-signature shape would need `V | undefined`
  // overflow arming; no generic body needs it yet — stay unmapped.
  if (shape.indexValue) return null;
  const fields: { name: string; type: IrType; optional?: true; internal?: true }[] = [];
  for (const f of shape.fields) {
    const armed = withUndefinedArm(f.type, unions);
    if (!armed) return null;
    fields.push(shapeFieldCopy(f, armed, true));
  }
  // Fields inherit the source shape's canonical (name-sorted) order — and
  // its declaration order (mapped types preserve property order in TS).
  return { kind: "record", shapeId: shapes.intern(fields, false, undefined, shape.declaredOrder) };
}

/** The chalk-shape recognizer behind mapType's hybrid branch: an
 * intersection with ONE call signature whose callable part maps to a func
 * and whose other parts are plain object refinements over data properties
 * (no construct signatures, no class identity, no index signatures). The
 * result interns a record of the data properties plus the reserved
 * `%call` slot holding the callable. `declaredOrder` lists only the DATA
 * properties — Object.keys over the hybrid answers the enumerable
 * assigned keys, which is also Node's answer for Object.assign(fn, obj)
 * (a function's own length/name are non-enumerable). Null whenever the
 * shape doesn't fit — the caller falls through to the plain-func mapping. */
export function mapHybridCallableIntersection(widened: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const { checker, shapes } = ctx;
  if (!widened.isIntersectionType()) return null;
  if (checker.getCallSignatures(widened).length !== 1) return null;
  let funcPart: ts.Type | null = null;
  for (const part of widened.getTypes()) {
    if (checker.getCallSignatures(part).length > 0) {
      if (funcPart) return null; // exactly one callable part
      funcPart = part;
      continue;
    }
    const partSym = part.getSymbol();
    if (
      (part.flags & ts.TypeFlags.Object) === 0 ||
      checker.getConstructSignatures(part).length > 0 ||
      (partSym !== undefined && (partSym.flags & ts.SymbolFlags.Class) !== 0) ||
      checker.getIndexInfosOfType(part).length > 0
    ) {
      return null;
    }
  }
  if (!funcPart) return null;
  const fn = mapType(funcPart, ctx);
  if (!fn || fn.kind !== "func") return null;
  const fields: { name: string; type: IrType; optional?: true; internal?: true }[] = [{ name: "%call", type: fn, internal: true }];
  const declaredOrder: string[] = [];
  for (const p of checker.getPropertiesOfType(widened)) {
    if (p.flags & (ts.SymbolFlags.GetAccessor | ts.SymbolFlags.SetAccessor)) return null;
    const pt = mapType(checker.getTypeOfSymbol(p), ctx);
    // No jsval absorb here: an island-entangled hybrid is not this shape.
    if (!pt || pt.kind === "void" || pt.kind === "jsval") return null;
    fields.push({ name: p.name, type: pt, ...((p.flags & ts.SymbolFlags.Optional) !== 0 ? { optional: true as const } : {}) });
    declaredOrder.push(p.name);
  }
  if (fields.length === 1) return null; // no properties — it is just F
  fields.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { kind: "record", shapeId: shapes.intern(fields, false, undefined, declaredOrder) };
}
