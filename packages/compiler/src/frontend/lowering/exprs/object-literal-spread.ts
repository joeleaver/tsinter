/* Spread members of an object literal's field-by-field desugar
 * (exprs/object-literal.ts's lowerObjectLiteralCore dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { recordShapeMismatchDiag } from "../../../diagnostics/registry/type-rules.js";
import type { Lowerer } from "../lowerer.js";
import { hasOwnField, spreadSnapshotEntry } from "../record-order/copies.js";
import {
  DYN,
  IrExpr,
  STRING,
  canDynCheckTo,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { PoisonError } from "../lower-errors.js";
import { mayCarry, noteArmSpread } from "../carried-copies.js";
import { spreadFieldPresent } from "./holes.js";
import { copyFamilyKeys, familySpread } from "../record-families.js";
import { copyAddedKeys, refuseAddedKeys } from "../rest-keys.js";
import { literalComputedKey, propNameText } from "./object-literal-keys.js";
import { refuseSpreadDrop, fenceAccessorSpreadSource, conditionalSpreadOf } from "./object-literal-members.js";
import { pureReemittable } from "./operands.js";
import type { ObjectLiteralBuild } from "./object-literal-build.js";
import { heldSpreadSource, holdEarlierEntry, holdSpreadSource, lowerConditionalSpreadMember, lowerUnionSourceSpread, spreadDisjointFromEarlier } from "./object-literal-spread-arms.js";
import { isLengthConstant } from "../tuple-length.js";
import { carriesTests, inPlaceOf } from "./carried-tests.js";

// A spread member of the field-by-field desugar: a conditional spread
// (lowerConditionalSpreadMember), a spread of an optional record
// (lowerUnionSourceSpread), or the field-by-field copy of a known record shape.
export function lowerSpreadMember(L: Lowerer, cx: ObjectLiteralBuild, prop: ts.SpreadAssignment): void {
  const { expr, type, shape, fieldTypes, fields, conditionalNames } = cx;
  const cs = conditionalSpreadOf(prop.expression);
  if (cs && cs !== "unsupported") {
    lowerConditionalSpreadMember(L, cx, prop, cs);
    return;
  }
  // `{ ...base, ... }` — field-by-field copy of a known record
  // shape. Every source field must land on the target shape with an
  // equal type (a wider source would silently DROP fields JS keeps —
  // the width fence, same as literals). Later contributors override
  // earlier ones (JS last-write-wins; the reads are side-effect-free,
  // so dropping the earlier read is exact). Identifier sources
  // re-read per field (historic path); any OTHER source must be a
  // re-emittable pure read, sharing one lowered node per field.
  // The desugar's one-entry-per-name list reads spread fields
  // EAGERLY at the spread's position, so an explicit property
  // BEFORE a spread would need JS's overwrite — order-fenced (the
  // index-signature merge path, lowerIndexSignatureMergeLiteral, takes any order).
  // A spread whose source is a known record sharing NO field name
  // with the explicit properties before it overwrites nothing: its
  // keys land after theirs, in JS order, exactly what the desugar
  // builds (`{ source: "x", ...proof }`, rea's launcher-identity
  // shape). Only an overlap needs JS's overwrite.
  const earlierExplicit = expr.properties.slice(0, expr.properties.indexOf(prop)).filter((p) => !ts.isSpreadAssignment(p));
  const disjointFromEarlier = spreadDisjointFromEarlier(L, cx, prop, earlierExplicit);
  if (!disjointFromEarlier) {
    L.unsupported(
      "SC1090",
      prop,
      "object spread after explicit properties (spreads must come first — a later spread would overwrite them with JS semantics the desugar does not model)",
    );
  }
  let srcNode: ts.Expression = prop.expression;
  while (ts.isParenthesizedExpression(srcNode)) srcNode = srcNode.expression;
  const srcLowered = ts.isIdentifier(srcNode) ? null : holdSpreadSource(L, cx, L.lowerExpr(srcNode));
  const srcType = srcLowered ? srcLowered.type : L.mapTypeOf(L.typeOf(srcNode));
  // `...options.installConfig` — a spread of `Partial<X> | undefined`
  // (the optional-options merge idiom `{ ...DEFAULTS, ...overrides }`):
  // JS spreads nothing for the unit arm and copies present keys
  // otherwise. Per target field the desugar builds
  // `present ? extracted : earlier` — present tests the source's
  // record tag AND (optional source fields) the field's own value
  // arm; absent keeps the earlier contributor's value (both reads
  // are pure, so the reorder into the ternary is unobservable).
  if (srcType?.kind === "union") {
    lowerUnionSourceSpread(L, cx, prop, srcNode, srcLowered, srcType);
    if (L.carry !== null) {
      if (shape.fields.length > 0) noteArmSpread(L, L.carry, srcNode);
      cx.carried.set(prop, srcLowered ?? L.lowerExpr(srcNode));
    }
    return;
  }
  if (srcType?.kind !== "record") {
    L.unsupported(
      "SC1090",
      prop,
      `object spread of '${srcType ? L.fmt(srcType) : L.checker.typeToString(L.typeOf(srcNode))}' sources (only known record shapes spread — ${NARROW_FIRST})`,
    );
  }
  if (srcLowered && !pureReemittable(srcLowered)) {
    L.unsupported(
      "SC1090",
      prop,
      "object spread of computed sources (the field copies re-read the source — bind it to a const first)",
    );
  }
  const srcShape = L.shapes.get(srcType.shapeId);
  if (!srcShape) throw new Error(`lowerer bug: spread of unknown shape ${srcType.shapeId}`);
  fenceAccessorSpreadSource(L, prop, srcShape);
  // Index-signature shapes carry runtime-keyed overflow entries the
  // field-by-field desugar cannot enumerate — fenced on either side.
  if (srcShape.indexValue || shape.indexValue) {
    L.unsupported(
      "SC1090",
      prop,
      "object spread involving index-signature shapes (overflow keys are runtime state — copy the fields you need explicitly)",
    );
  }
  // Names a LATER contributor unconditionally defines: copying such a
  // source field is dead under JS last-write-wins (and spread reads
  // are side-effect-free), so it neither lowers nor width-checks —
  // the spread-then-override completion `{ ...config, stateDir }`
  // narrows an optional source field into a required target slot
  // exactly like Node does. Conditional spreads don't count (their
  // empty arm defines nothing) — their own collision fences hold.
  const laterNames = new Set<string>();
  for (const later of expr.properties.slice(expr.properties.indexOf(prop) + 1)) {
    if (ts.isSpreadAssignment(later)) {
      if (conditionalSpreadOf(later.expression)) continue;
      const lt = L.mapTypeOf(L.typeOf(later.expression));
      if (lt?.kind === "record") {
        // S119 (i): on the WasmGC lanes a later spread may lack a
        // key, so the earlier value stays a contributor — unless it
        // has no slot in the target, which the fence below answers.
        for (const lf of L.shapes.get(lt.shapeId)?.fields ?? []) {
          const tt = fieldTypes.get(lf.name);
          const sf = srcShape.fields.find((x) => x.name === lf.name);
          if (tt !== undefined && sf !== undefined && !typeEquals(sf.type, tt) && L.widthLiftPlan(sf.type, tt) === null) {
            if (lf.added === true || sf.added === true) refuseAddedKeys(L, prop, "where a later spread has the same key at another type");
            laterNames.add(lf.name);
          }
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
  // GH #132: the source's own keys as they are HERE, before a later
  // property can delete, add or clear one (a literal of an ordered
  // shape only).
  {
    const sobj = srcLowered ?? L.lowerExpr(srcNode);
    if (sobj.type.kind === "record" && pureReemittable(sobj)) {
      const entry = spreadSnapshotEntry(L, prop, sobj, sobj.type.shapeId, shape.id, locOf(prop));
      if (entry !== null) fields.push(entry);
    }
    if (L.carry !== null && mayCarry(srcShape)) cx.carried.set(prop, sobj);
  }
  if (type.kind === "record") {
    copyAddedKeys(L, srcType, type, laterNames);
    copyFamilyKeys(L, srcType, type, laterNames);
  }
  for (const f of srcShape.fields) {
    if (laterNames.has(f.name)) continue;
    const targetType = fieldTypes.get(f.name);
    // A source field with NO slot on the target shape. A context
    // lacking the key builds the literal at its own type (resolveObjectLiteralTarget), so
    // this is a shape that dropped a key its checker type keeps:
    // Node's object would have the key, and dropping it silently
    // would be a wrong answer (GH #148) — refused by name.
    // (an added key asks for a slot instead: copyAddedKeys)
    if (!targetType && (f.added === true || (srcShape.family === true && type.kind === "record"))) continue;
    if (!targetType) refuseSpreadDrop(L, prop, f.name, type);
    const lift = typeEquals(f.type, targetType)
      ? null
      : L.widthLiftPlan(f.type, targetType);
    if (!typeEquals(f.type, targetType) && !lift) {
      // Print the SOURCE shape, not the literal's own type: the
      // checker's own type already has later overrides applied, so
      // it can render identically to the target while the spread
      // source (the thing that actually mismatches) differs — an
      // invisible difference is a diagnostics bug.
      L.pushDiag(recordShapeMismatchDiag(L.fmt(type), L.fmt(srcType), locOf(prop), `spread field '${f.name}': '${L.fmt(f.type)}' does not lift into '${L.fmt(targetType)}'`));
      throw new PoisonError();
    }
    const obj = srcLowered ?? L.lowerExpr(srcNode);
    // A record-mapped CHECKER type whose VALUE lives in the checked-dynamic tree (a
    // JS file-scope object-literal global): read each field from
    // the checked-dynamic tree (dynKeyGet) and VALIDATE it into the source shape's
    // field type (dynCheck) — the checked-dynamic member-read
    // discipline. A missing key answers the dyn undefined, exactly
    // the undefined-armed optional's absent case; a mismatched
    // runtime value throws the catchable TypeError, never a silent
    // wrong copy. Runtime-ADDED keys drop — width subtyping in
    // spread clothing, divergence 36's stance.
    let value: IrExpr;
    if (obj.type.kind === "dyn") {
      if (!canDynCheckTo(f.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
        L.unsupported(
          "SC1100",
          prop,
          `object spread of a checked-dynamic source whose field '${f.name}' ('${L.fmt(f.type)}') cannot validate out of the checked-dynamic tree (copy the fields explicitly)`,
        );
      }
      value = {
        kind: "dynCheck",
        value: {
          kind: "dynKeyGet",
          key: { kind: "strLit", value: f.name, type: STRING, loc: locOf(prop) },
          value: obj,
          type: DYN,
          loc: locOf(prop),
        },
        type: f.type,
        loc: locOf(prop),
      };
    } else {
      value = {
        kind: "recordGet",
        obj,
        shapeId: srcType.shapeId,
        field: f.name,
        spreadCopy: true,
        type: f.type,
        loc: locOf(prop),
      };
    }
    // S119 (i): where this spread may lack the key, what an earlier
    // contributor put there stays (Node copies own keys only).
    const rawRead = value;
    const at = fields.findIndex((x) => x.name === f.name);
    const inFamily = at < 0 || rawRead.kind !== "recordGet" ? null : familySpread(L, rawRead, targetType, locOf(prop));
    if (inFamily !== null) value = inFamily.value;
    // A liftable field widens into the target slot (arm wrap,
    // re-tag, nested reshape) — the same per-field rule the slot
    // coercion applies.
    if (lift) value = L.applyWidthLift(lift, value, targetType, locOf(prop));
    if (conditionalNames.has(f.name)) {
      L.unsupported(
        "SC1090",
        prop,
        `spread of '${f.name}' over an earlier conditional spread (the desugar keeps one entry per name — restructure so each name has one contributor)`,
      );
    }
    // (GH #307: with added keys about, an optional key may be there and
    // hold undefined, which Node copies.)
    const present = at < 0 || rawRead.kind !== "recordGet" ? null
      : inFamily !== null ? inFamily.present
      : L.restKeysOn && f.optional === true ? hasOwnField(L, rawRead.obj, rawRead.shapeId, f.name, locOf(prop))
      : spreadFieldPresent(L, rawRead, locOf(prop));
    if (at >= 0 && heldSpreadSource(cx, srcLowered)) {
      const earlier = holdEarlierEntry(L, cx, prop, at);
      fields.push({ name: f.name, value: present === null ? value : { kind: "ternary", cond: present, then: value, else_: earlier, type: targetType, loc: locOf(prop) } });
    } else if (at >= 0) {
      const earlier = fields[at]!.value;
      if (present !== null) {
        const lit = earlier.kind === "numLit" || isLengthConstant(earlier) || earlier.kind === "strLit" || earlier.kind === "boolLit" || earlier.kind === "ternary" || earlier.kind === "seqExpr";
        if (lit || pureReemittable(earlier)) {
          value = { kind: "ternary", cond: present, then: value, else_: earlier, type: targetType, loc: locOf(prop) };
        } else {
          // the earlier value still evaluates, at its own position
          const tmp = L.declareHiddenLocal("%sprEarlier", targetType);
          const tmpRef: IrExpr = { kind: "varRef", localId: tmp.id, type: targetType, loc: locOf(prop) };
          value = {
            kind: "seqExpr",
            stmts: [{ kind: "varDecl", localId: tmp.id, init: earlier, loc: locOf(prop) }],
            result: { kind: "ternary", cond: present, then: value, else_: tmpRef, type: targetType, loc: locOf(prop) },
            type: targetType,
            loc: locOf(prop),
          };
        }
      }
      else if (carriesTests(earlier)) value = inPlaceOf(earlier, value);
      fields[at] = { name: f.name, value };
    } else fields.push({ name: f.name, value });
  }
}
