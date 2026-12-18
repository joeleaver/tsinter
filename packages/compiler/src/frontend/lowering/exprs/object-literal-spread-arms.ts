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
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { PoisonError } from "../lower-errors.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { literalComputedKey, propNameText } from "./object-literal-keys.js";
import { refuseSpreadDrop, fenceAccessorSpreadSource, conditionalSpreadOf } from "./object-literal-members.js";
import { noteRecordRest } from "../class-rest.js";
import { copyAddedKeys, refuseAddedKeys } from "../rest-keys.js";
import { pureReemittable } from "./operands.js";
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
  const cond = L.lowerCondition(cs.cond);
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
// does (lowerSpreadMember's order fence): it overwrites none of them, and the
// literal's JS key order is the target shape's.
export function spreadDisjointFromEarlier(
  L: Lowerer,
  cx: ObjectLiteralBuild,
  prop: ts.SpreadAssignment,
  earlierExplicit: Exclude<ts.ObjectLiteralElementLike, ts.SpreadAssignment>[],
): boolean {
  const { expr, shape } = cx;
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
  // The record prints, serializes and lists its keys in its TYPE's
  // key order (declaredOrder), which is the checker's spread-type
  // order, not necessarily JS's (an unannotated `{ kind, ...proof }`
  // types its spread's keys FIRST). Only a literal whose JS key
  // order equals the target shape's order is exact.
  // A spread source's OPTIONAL key may be absent at runtime (or
  // added after the source was built), so a later property writing
  // it puts the key at THAT later position in JS. The literal's
  // order is then a runtime fact; only a result type whose field is
  // optional too tracks it (the per-record key-order slot), so any
  // other such shape keeps the refusal.
  const laterWrites = (from: number): Set<string> => {
    const out = new Set<string>();
    for (const q of expr.properties.slice(from + 1)) {
      if (ts.isSpreadAssignment(q)) {
        const qt = L.mapTypeOf(L.typeOf(q.expression));
        const qs = qt?.kind === "record" ? L.shapes.get(qt.shapeId) : undefined;
        for (const f of qs?.fields ?? []) out.add(f.name);
      } else if (q.name && (ts.isIdentifier(q.name) || ts.isStringLiteral(q.name) || ts.isNumericLiteral(q.name))) {
        out.add(propNameText(L, q.name));
      }
    }
    return out;
  };
  const jsOrder: string[] = [];
  for (const [pi, p] of expr.properties.entries()) {
    if (ts.isSpreadAssignment(p)) {
      const pt = L.mapTypeOf(L.typeOf(p.expression));
      const ps = pt?.kind === "record" ? L.shapes.get(pt.shapeId) : undefined;
      if (!ps || ps.indexValue) return false;
      const later = laterWrites(pi);
      for (const f of ps.fields) {
        if (f.optional === true && later.has(f.name) && shape.fields.find((g) => g.name === f.name)?.optional !== true) return false;
      }
      for (const n of ps.declaredOrder ?? ps.fields.map((f) => f.name)) if (!jsOrder.includes(n)) jsOrder.push(n);
      continue;
    }
    if (
      !p.name ||
      !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name) ||
        (ts.isComputedPropertyName(p.name) && literalComputedKey(L, p.name) !== null))
    ) {
      return false;
    }
    const n = propNameText(L, p.name);
    if (!jsOrder.includes(n)) jsOrder.push(n);
  }
  const targetOrder = shape.declaredOrder ?? shape.fields.map((f) => f.name);
  return jsOrder.length === targetOrder.length && jsOrder.every((n, i) => targetOrder[i] === n);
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
        for (const lf of L.shapes.get(lt.shapeId)?.fields ?? []) {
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
  if (type.kind === "record") copyAddedKeys(L, recArm, type, laterNames);
  for (const f of srcShape.fields) {
    if (laterNames.has(f.name)) continue;
    const targetType = fieldTypes.get(f.name);
    // No slot on the target shape: refused, as in the plain-record
    // spread in lowerSpreadMember (GH #148).
    if (!targetType && f.added === true) continue;
    if (!targetType) refuseSpreadDrop(L, prop, f.name, type);
    if (conditionalNames.has(f.name)) {
      L.unsupported(
        "SC1090",
        prop,
        `spread of '${f.name}' over an earlier conditional spread (the desugar keeps one entry per name — restructure so each name has one contributor)`,
      );
    }
    const fRead = (): IrExpr => ({
      kind: "recordGet",
      obj: { kind: "unionNarrow", unionId: srcType.unionId, tag: recTag, value: srcRef(), type: recArm, loc: locOf(prop) },
      shapeId: recArm.shapeId,
      field: f.name,
      type: f.type,
      loc: locOf(prop),
    });
    let cond: IrExpr = { kind: "unionIsTag", unionId: srcType.unionId, tag: recTag, negated: false, value: srcRef(), type: BOOL, loc: locOf(prop) };
    let thenVal: IrExpr;
    if (typeEquals(f.type, targetType)) {
      thenVal = fRead();
    } else if (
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
      thenVal = L.applyWidthLift(lift, fRead(), targetType, locOf(prop));
    }
    const at = fields.findIndex((x) => x.name === f.name && !x.drop);
    if (L.restKeysOn && at >= 0 && f.optional === true) sharedKey();
    const elseVal = at >= 0 ? fields[at]!.value : L.wrappedUndefined(targetType, locOf(prop)) ?? (targetType.kind === "dyn" ? dynUndefinedExpr(locOf(prop)) : null);
    if (!elseVal) {
      L.unsupported(
        "SC1090",
        prop,
        `object spread of '${L.fmt(srcType)}' sources where '${f.name}' has no earlier contributor (the absent arm leaves the required field unset — spread defaults first: { ...defaults, ...overrides })`,
      );
    }
    // (A spread copies every key the record has: GH #307's judgement.)
    const merged = noteRecordRest(L, { kind: "ternary", cond, then: thenVal, else_: elseVal, type: targetType, loc: locOf(prop) }, recArm);
    if (at >= 0) fields[at] = { name: f.name, value: merged };
    else fields.push({ name: f.name, value: merged });
  }
}
