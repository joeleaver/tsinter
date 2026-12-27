/* The conditional-spread, union-source and key-order arms of an object
 * literal's spread members (object-literal-spread.ts's lowerSpreadMember). */
import * as ts from "../../ts7/adapter.js";
import { recordShapeMismatchDiag } from "../../../diagnostics/registry/type-rules.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  IrExpr,
  IrType,
  UNDEFINED_T,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { conditionalSpreadTest, spreadSnapshotEntry } from "../record-order/copies.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { PoisonError } from "../lower-errors.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { literalComputedKey, propNameText } from "./object-literal-keys.js";
import { refuseSpreadDrop, fenceAccessorSpreadSource, conditionalSpreadOf } from "./object-literal-members.js";
import { noteRecordRest } from "../class-rest.js";
import { copyFamilyKeys, familySpread } from "../record-families.js";
import { copyAddedKeys, refuseAddedKeys } from "../rest-keys.js";
import { mayRunGetter, pureReemittable } from "./operands.js";
import { probeLower } from "./probes.js";
import type { ObjectLiteralBuild } from "./object-literal-build.js";

/** A conditional spread inside the idiom (conditionalSpreadOf's parsed form). */
type ConditionalSpread = Exclude<ReturnType<typeof conditionalSpreadOf>, "unsupported" | null>;

// `...(c ? { k: v } : {})` in the field-by-field desugar: one conditional
// field at the spread's own position.
export function lowerConditionalSpreadMember(
  L: Lowerer,
  cx: ObjectLiteralBuild,
  prop: ts.SpreadAssignment,
  cs: ConditionalSpread,
): void {
  const { shape, fieldTypes, fields, conditionalNames, shapeMismatch } = cx;
  // `...(c ? { k: v } : {})` — ONE conditional field at the
  // spread's own position: cond evaluates exactly once, `v` only
  // when the non-empty arm is taken (ternary arms are lazy), and
  // the empty arm holds the interned undefined arm — exactly the
  // omitted-optional-field representation, which is also why the
  // target field must be optional (tsc types the idiom that way).
  const csProp = cs.props[0]!; // single-prop-checked in the fence pass
  const name = csProp.name.text;
  const fieldType = fieldTypes.get(name);
  if (!fieldType) {
    if (shape.indexValue) {
      L.unsupported(
        "SC1090",
        prop,
        "conditional spreads into index-signature keys (overflow entries model presence — write the key in an if statement instead)",
      );
    }
    throw shapeMismatch(prop);
  }
  const absent = L.wrappedUndefined(fieldType, locOf(prop));
  if (!absent) {
    L.unsupported(
      "SC1090",
      prop,
      `conditional spreads onto the required field '${name}' (the empty arm leaves it undefined — declare the field optional)`,
    );
  }
  if (fields.some((f) => f.name === name)) {
    L.unsupported(
      "SC1090",
      prop,
      `conditional spread of '${name}' over an earlier '${name}' (the desugar keeps one entry per name — restructure so each name has one contributor)`,
    );
  }
  const cond = conditionalSpreadTest(L, prop, L.lowerCondition(cs.cond), cs.whenTrue, shape.id, locOf(prop));
  const valueNode = ts.isPropertyAssignment(csProp) ? csProp.initializer : csProp;
  let v = ts.isPropertyAssignment(csProp)
    ? L.lowerExpr(csProp.initializer)
    : L.lowerShorthandValue(csProp);
  v = L.coerceInto(valueNode, v, fieldType);
  if (!typeEquals(v.type, fieldType)) L.badType(valueNode, L.typeOf(valueNode));
  conditionalNames.add(name);
  fields.push({
    name,
    value: {
      kind: "ternary",
      cond,
      then: cs.whenTrue ? v : absent,
      else_: cs.whenTrue ? absent : v,
      type: fieldType,
      loc: locOf(prop),
    },
  });
}

// Whether a record spread after explicit properties builds exactly what JS
// does (lowerSpreadMember's order fence): it overwrites none of them. (The
// keys' order is withLiteralOrder's, object-literal-order.ts.)
export function spreadDisjointFromEarlier(
  L: Lowerer,
  cx: ObjectLiteralBuild,
  prop: ts.SpreadAssignment,
  earlierExplicit: Exclude<ts.ObjectLiteralElementLike, ts.SpreadAssignment>[],
): boolean {
  if (earlierExplicit.length === 0) return true;
  const names = new Set<string>();
  for (const p of earlierExplicit) {
    if (
      !p.name ||
      !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name) ||
        (ts.isComputedPropertyName(p.name) && literalComputedKey(L, p.name) !== null))
    ) {
      return false;
    }
    names.add(propNameText(L, p.name));
  }
  const st = L.mapTypeOf(L.typeOf(prop.expression));
  if (st?.kind !== "record") return false;
  const srcShapeEarly = L.shapes.get(st.shapeId);
  if (!srcShapeEarly || srcShapeEarly.indexValue) return false;
  if (!srcShapeEarly.fields.every((f) => !names.has(f.name))) return false;
  return true;
}

const SPREAD_SOURCE = "%sprsrc.";

/** The spread source the field copies re-read. One a getter may answer is
 * evaluated once, in the spread's place among the literal's entries: a
 * dropped entry assigns it to a hidden local (as the GH #132 key snapshot
 * is taken, record-order/copies.ts), and the copies read the local. */
export function holdSpreadSource(L: Lowerer, cx: ObjectLiteralBuild, src: IrExpr): IrExpr {
  return mayRunGetter(src) ? assignInPlace(L, cx, SPREAD_SOURCE, src, null) : src;
}

/** Whether `src` is a local holdSpreadSource made. */
export function heldSpreadSource(cx: ObjectLiteralBuild, src: IrExpr | null): boolean {
  return src?.kind === "varRef" && cx.fields.some((f) => f.name === SPREAD_SOURCE + src.localId);
}

/** The entry at `at`, which a held spread source's copy replaces: its value
 * is still evaluated in its own place, into the local answered here, and
 * the copy goes after the entry that holds the source. */
export function holdEarlierEntry(L: Lowerer, cx: ObjectLiteralBuild, prop: ts.Node, at: number): IrExpr {
  const { value } = cx.fields[at]!;
  if (isUnitType(value.type)) L.unsupported("SC1090", prop, "object spread of a getter's answer over an earlier null or undefined value (bind it to a const first)");
  return assignInPlace(L, cx, "%sprEarlier.", value, at);
}

/** Evaluates `value` in an entry the record does not keep, at `at` (at the
 * end when null), into a hidden local: its read. */
function assignInPlace(L: Lowerer, cx: ObjectLiteralBuild, label: string, value: IrExpr, at: number | null): IrExpr {
  const { type, loc } = value;
  const t = L.declareHiddenLocal(label.slice(0, -1), type);
  t.mutable = true; // assigned by the dropped entry, in place
  const entry = { name: label + t.id, value: { kind: "assignExpr", localId: t.id, value, type, loc } as IrExpr, drop: true as const };
  if (at === null) cx.fields.push(entry);
  else cx.fields[at] = entry;
  return { kind: "varRef", localId: t.id, type, loc };
}

// A spread of a record-or-unit union source (`...options.installConfig`, a
// `Partial<X> | undefined`): each target field becomes `present ? extracted :
// earlier` (lowerSpreadMember's comment above its call has the rule).
export function lowerUnionSourceSpread(
  L: Lowerer,
  cx: ObjectLiteralBuild,
  prop: ts.SpreadAssignment,
  srcNode: ts.Expression,
  srcLowered: IrExpr | null,
  srcType: IrType & { kind: "union" },
): void {
  const { expr, type, shape, fieldTypes, fields, conditionalNames } = cx;
  const def = L.unions.get(srcType.unionId);
  const recArms = def?.arms.filter((a) => a.kind === "record") ?? [];
  if (
    !def ||
    recArms.length !== 1 ||
    !def.arms.every((a) => a.kind === "record" || isUnitType(a))
  ) {
    L.unsupported(
      "SC1090",
      prop,
      `object spread of '${L.fmt(srcType)}' sources (only known record shapes spread — ${NARROW_FIRST})`,
    );
  }
  if (srcLowered && !pureReemittable(srcLowered)) {
    L.unsupported(
      "SC1090",
      prop,
      "object spread of computed sources (the field copies re-read the source — bind it to a const first)",
    );
  }
  const recArm = recArms[0]! as IrType & { kind: "record" };
  const recTag = def.arms.indexOf(recArm);
  // A checked-dynamic VALUE under the union-mapped checker type
  // (a JS dyn-holding binding): the present/absent desugar tests
  // union tags a dyn box does not carry — fence honestly instead
  // of the validator's ICE.
  const probedSrc = srcLowered ?? probeLower(L, srcNode);
  if (probedSrc?.type.kind === "dyn") {
    L.unsupported(
      "SC1090",
      prop,
      `object spread of a checked-dynamic '${L.fmt(srcType)}' source (${NARROW_FIRST})`,
    );
  }
  const srcShape = L.shapes.get(recArm.shapeId);
  if (!srcShape) throw new Error(`lowerer bug: spread of unknown shape ${recArm.shapeId}`);
  fenceAccessorSpreadSource(L, prop, srcShape);
  if (srcShape.indexValue || shape.indexValue) {
    L.unsupported(
      "SC1090",
      prop,
      "object spread involving index-signature shapes (overflow keys are runtime state — copy the fields you need explicitly)",
    );
  }
  // (GH #307: two spreads may each have or lack an optional key, and this
  // keeps one contributor; an added key may be behind any of them.)
  const sharedKey = (): never => refuseAddedKeys(L, prop, "beside an optional record's spread with the same key");
  const laterNames = new Set<string>();
  for (const later of expr.properties.slice(expr.properties.indexOf(prop) + 1)) {
    if (ts.isSpreadAssignment(later)) {
      if (conditionalSpreadOf(later.expression)) continue;
      const lt = L.mapTypeOf(L.typeOf(later.expression));
      if (lt?.kind === "record") {
        const laterShape = L.shapes.get(lt.shapeId);
        for (const lf of laterShape?.fields ?? []) {
          // (A record of a family may lack the key, whatever its type says.)
          if (laterShape!.family === true && lf.optional === true) continue;
          if (L.restKeysOn && lf.optional === true && srcShape.fields.some((f) => f.name === lf.name)) sharedKey();
          laterNames.add(lf.name);
        }
      }
      continue;
    }
    if (
      later.name &&
      (ts.isIdentifier(later.name) ||
        ts.isStringLiteral(later.name) ||
        ts.isNumericLiteral(later.name) ||
        (ts.isComputedPropertyName(later.name) && literalComputedKey(L, later.name) !== null))
    ) {
      laterNames.add(propNameText(L, later.name));
    }
  }
  const srcRef = (): IrExpr => srcLowered ?? L.lowerExpr(srcNode);
  // The source's own keys as they are here (none when it is absent): the
  // plain-record spread's GH #132 snapshot, behind the record's tag.
  {
    const held: IrExpr = { kind: "unionNarrow", unionId: srcType.unionId, tag: recTag, value: srcRef(), type: recArm, loc: locOf(prop) };
    const present: IrExpr = { kind: "unionIsTag", unionId: srcType.unionId, tag: recTag, negated: false, value: srcRef(), type: BOOL, loc: locOf(prop) };
    const entry = spreadSnapshotEntry(L, prop, held, recArm.shapeId, shape.id, locOf(prop), present);
    if (entry !== null) fields.push(entry);
  }
  if (type.kind === "record") {
    copyAddedKeys(L, recArm, type, laterNames);
    copyFamilyKeys(L, recArm, type, laterNames);
  }
  for (const f of srcShape.fields) {
    if (laterNames.has(f.name)) continue;
    const targetType = fieldTypes.get(f.name);
    // No slot on the target shape: refused, as in the plain-record
    // spread in lowerSpreadMember (GH #148).
    if (!targetType && (f.added === true || (srcShape.family === true && type.kind === "record"))) continue;
    if (!targetType) refuseSpreadDrop(L, prop, f.name, type);
    if (conditionalNames.has(f.name)) {
      L.unsupported(
        "SC1090",
        prop,
        `spread of '${f.name}' over an earlier conditional spread (the desugar keeps one entry per name — restructure so each name has one contributor)`,
      );
    }
    const fRead = (): IrExpr & { kind: "recordGet" } => ({
      kind: "recordGet",
      obj: { kind: "unionNarrow", unionId: srcType.unionId, tag: recTag, value: srcRef(), type: recArm, loc: locOf(prop) },
      shapeId: recArm.shapeId,
      field: f.name,
      type: f.type,
      loc: locOf(prop),
    });
    let cond: IrExpr = { kind: "unionIsTag", unionId: srcType.unionId, tag: recTag, negated: false, value: srcRef(), type: BOOL, loc: locOf(prop) };
    let thenVal: IrExpr;
    const at = fields.findIndex((x) => x.name === f.name && !x.drop);
    const inFamily = at < 0 ? null : familySpread(L, fRead(), targetType, locOf(prop));
    if (inFamily !== null) cond = { kind: "logical", op: "&&", left: cond, right: inFamily.present, type: BOOL, loc: locOf(prop) };
    const copied = inFamily?.value ?? fRead();
    if (typeEquals(f.type, targetType)) {
      thenVal = copied;
    } else if (
      inFamily === null &&
      f.type.kind === "union" &&
      L.armTag(f.type.unionId, UNDEFINED_T) >= 0 &&
      typeEquals(L.stripUndefinedArm(f.type), targetType)
    ) {
      // Optional source field into a required target slot: present
      // means the source holds the record AND the field its value
      // arm — the spread-override completion, union-source form.
      const ftUndef = L.armTag(f.type.unionId, UNDEFINED_T);
      cond = {
        kind: "logical",
        op: "&&",
        left: cond,
        right: { kind: "unionIsTag", unionId: f.type.unionId, tag: ftUndef, negated: true, value: fRead(), type: BOOL, loc: locOf(prop) },
        type: BOOL,
        loc: locOf(prop),
      };
      const ftDef = L.unions.get(f.type.unionId);
      if (targetType.kind === "union") {
        const retag = L.unionRetagHelper(f.type.unionId, targetType.unionId, locOf(prop));
        if (!retag) {
          L.pushDiag(recordShapeMismatchDiag(L.fmt(type), L.fmt(recArm), locOf(prop), `spread field '${f.name}': '${L.fmt(f.type)}' cannot re-tag into '${L.fmt(targetType)}' behind the present-test`));
          throw new PoisonError();
        }
        thenVal = { kind: "call", callee: retag, args: [fRead()], type: targetType, loc: locOf(prop) };
      } else if (ftDef && ftDef.arms.length === 2 && L.armTag(f.type.unionId, targetType) >= 0) {
        thenVal = { kind: "unionNarrow", unionId: f.type.unionId, tag: L.armTag(f.type.unionId, targetType), value: fRead(), type: targetType, loc: locOf(prop) };
      } else {
        L.pushDiag(recordShapeMismatchDiag(L.fmt(type), L.fmt(recArm), locOf(prop), `spread field '${f.name}': '${L.fmt(f.type)}' cannot narrow into '${L.fmt(targetType)}' behind the present-test`));
        throw new PoisonError();
      }
    } else {
      // The width-lift fallback (arm wrap, re-tag, nested
      // reshape) — the same per-field rule the slot coercion
      // applies. Runs AFTER the optional-completion branch: a
      // present-test has its own semantics a re-tag's stranded
      // undefined trap must not shadow.
      const lift = L.widthLiftPlan(f.type, targetType);
      if (!lift) {
        L.pushDiag(recordShapeMismatchDiag(L.fmt(type), L.fmt(recArm), locOf(prop), `spread field '${f.name}': '${L.fmt(f.type)}' does not lift into '${L.fmt(targetType)}'`));
        throw new PoisonError();
      }
      thenVal = L.applyWidthLift(lift, copied, targetType, locOf(prop));
    }
    if (L.restKeysOn && at >= 0 && f.optional === true) sharedKey();
    const held = at >= 0 && heldSpreadSource(cx, srcLowered);
    const elseVal = held ? holdEarlierEntry(L, cx, prop, at) : at >= 0 ? fields[at]!.value : L.wrappedUndefined(targetType, locOf(prop)) ?? (targetType.kind === "dyn" ? dynUndefinedExpr(locOf(prop)) : null);
    if (!elseVal) {
      L.unsupported(
        "SC1090",
        prop,
        `object spread of '${L.fmt(srcType)}' sources where '${f.name}' has no earlier contributor (the absent arm leaves the required field unset — spread defaults first: { ...defaults, ...overrides })`,
      );
    }
    // (A spread copies every key the record has: GH #307's judgement.)
    const merged = noteRecordRest(L, { kind: "ternary", cond, then: thenVal, else_: elseVal, type: targetType, loc: locOf(prop) }, recArm);
    if (at >= 0 && !held) fields[at] = { name: f.name, value: merged };
    else fields.push({ name: f.name, value: merged });
  }
}
