/* Object literals into a pure index-signature target, as one merge-helper call
 * (exprs/object-literal.ts's lowerObjectLiteralCore lowers them here). */
import { provenComputedKey } from "./computed-member.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  IrExpr,
  IrType,
  STRING,
  IrRecordShape,
  SrcLoc,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { indexMergeArgs, IndexMergeContributor, lowerIndexMergeHelper } from "../containers/index-merge.js";
import { noteSpreadRead } from "../record-order/live.js";
import { namedByKey } from "../fn-names.js";
import { propNameText } from "./object-literal-keys.js";
import { fenceAccessorSpreadSource, conditionalSpreadOf } from "./object-literal-members.js";
import { droppableStatic } from "./operands.js";
import { undefinedAsText } from "./undef-values.js";
import { asPropertyKey } from "./to-string.js";

/** A record shape with an index signature: the merge path's target. */
export type IndexSignatureShape = IrRecordShape & { readonly indexValue: IrType };

/** The core's merge-path guard `shape.indexValue` (truthy), as a predicate. */
export function isIndexSignatureShape(shape: IrRecordShape): shape is IndexSignatureShape {
  return !!shape.indexValue;
}

// A pure index-signature target with spreads or runtime-keyed properties (the
// core's guard names the case): ONE interned merge-helper call over the
// literal's contributors in order. Undefined when a member is none of the
// forms the merge takes (the core then keeps to the field-by-field desugar).
export function lowerIndexSignatureMergeLiteral(
  L: Lowerer,
  expr: ts.ObjectLiteralExpression,
  type: IrType & { kind: "record" },
  shape: IndexSignatureShape,
  loc: SrcLoc,
): IrExpr | undefined {
  const contributors: IndexMergeContributor[] = [];
  let mergeable = true;
  for (const prop of expr.properties) {
    if (ts.isSpreadAssignment(prop)) {
      const cs = conditionalSpreadOf(prop.expression);
      if (cs === "unsupported" || (cs && cs.props.length !== 1)) {
        L.unsupported(
          "SC1090",
          prop,
          "conditional spreads beyond `...(c ? { field: v } : {})` (exactly one property against an empty arm)",
        );
      }
      if (cs) {
        const absent = L.wrappedUndefined(shape.indexValue, locOf(prop));
        if (!absent) {
          L.unsupported(
            "SC1090",
            prop,
            `conditional spreads into '${L.fmt(shape.indexValue)}'-valued index-signature keys (the empty arm needs an undefined arm to hold — write the key in an if statement instead)`,
          );
        }
        const csProp = cs.props[0]!;
        const when = L.declareHiddenLocal("%spreadIf", BOOL);
        const held: IrExpr = { kind: "varRef", localId: when.id, type: BOOL, loc: locOf(prop) };
        const cond = L.lowerCondition(cs.cond);
        const vNode: ts.Node = ts.isPropertyAssignment(csProp) ? csProp.initializer : csProp;
        const v = L.intoIndexValueSlot(
          ts.isPropertyAssignment(csProp) ? L.lowerExpr(csProp.initializer) : L.lowerShorthandValue(csProp),
          shape.indexValue,
          vNode,
        );
        contributors.push({
          kind: "condField",
          name: csProp.name.text,
          when: {
            kind: "seqExpr",
            stmts: [{ kind: "varDecl", localId: when.id, init: cs.whenTrue ? cond : { kind: "unary", op: "!", operand: cond, type: BOOL, loc: locOf(prop) }, loc: locOf(prop) }],
            result: held,
            type: BOOL,
            loc: locOf(prop),
          },
          value: {
            kind: "ternary",
            cond: held,
            then: v,
            else_: absent,
            type: shape.indexValue,
            loc: locOf(prop),
          },
        });
        continue;
      }
      const src = L.lowerExpr(prop.expression);
      if (src.type.kind !== "record") {
        L.unsupported(
          "SC1090",
          prop,
          `object spread of '${L.fmt(src.type)}' sources into an index-signature shape (only index-signature records merge — ${NARROW_FIRST})`,
        );
      }
      fenceAccessorSpreadSource(L, prop, L.shapes.get(src.type.shapeId));
      noteSpreadRead(L, src.type);
      contributors.push({ kind: "spread", shapeId: src.type.shapeId, value: src });
      continue;
    }
    if (
      (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
      prop.name &&
      (ts.isIdentifier(prop.name) ||
        ts.isStringLiteral(prop.name) ||
        ts.isNumericLiteral(prop.name) ||
        (ts.isComputedPropertyName(prop.name) && provenComputedKey(L, prop.name)))
    ) {
      const value = ts.isPropertyAssignment(prop)
        ? L.intoIndexValueSlot(L.lowerExpr(prop.initializer), shape.indexValue, prop.initializer)
        : L.intoIndexValueSlot(L.lowerShorthandValue(prop), shape.indexValue, prop);
      contributors.push({ kind: "field", name: propNameText(L, prop.name), value });
      continue;
    }
    // A RUNTIME-keyed property (`{ ...m, ["a" + "b"]: "" }`, `{ [K]:
    // v }` where K is a runtime string): the key evaluates before its
    // value (JS's per-property order — both are helper arguments) and
    // writes through the signature exactly like a spread's keys.
    // Number/boolean/unknown keys stringify (ToPropertyKey).
    if (ts.isPropertyAssignment(prop) && ts.isComputedPropertyName(prop.name)) {
      let k = L.lowerExpr(prop.name.expression);
      if (k.type.kind === "f64" || k.type.kind === "bool" || k.type.kind === "dyn") {
        k = asPropertyKey({ kind: "toString", operand: k, type: STRING, loc: locOf(prop.name) }, "typed");
      }
      if (k.type.kind !== "string") {
        L.unsupported(
          "SC1090",
          prop.name,
          `'${L.fmt(k.type)}'-typed computed property keys (string, number, boolean, and unknown keys stringify)`,
        );
      }
      k = undefinedAsText(k, locOf(prop.name));
      const value = L.intoIndexValueSlot(L.lowerExpr(prop.initializer), shape.indexValue, prop.initializer);
      contributors.push({ kind: "keyedField", ...namedByKey(L, prop, k, value) });
      continue;
    }
    mergeable = false;
    break;
  }
  if (mergeable) {
    spreadsCopyInPlace(L, type, contributors);
    const helper = lowerIndexMergeHelper(L, type.shapeId, contributors, loc);
    if (helper === null) {
      L.unsupported(
        "SC1090",
        expr,
        `object spread into '${L.fmt(type)}' from these source shapes (spread sources must be index-signature records whose value type is, or lifts into, the target's)`,
      );
    }
    return {
      kind: "call",
      callee: helper,
      args: indexMergeArgs(contributors),
      type,
      loc,
    };
  }
  return undefined;
}

/** JavaScript copies a spread's keys before it evaluates the members after
 * it, and the merge helper reads its sources once every argument is
 * evaluated. So a spread that a later member's own code could write to
 * (`{ ...m, k: (m.x = 1) }`, `{ ...m, k: f() }`) is copied where it stands,
 * by a merge of its own. */
function spreadsCopyInPlace(L: Lowerer, type: IrType & { kind: "record" }, contributors: IndexMergeContributor[]): void {
  let inert = true;
  for (let i = contributors.length - 1; i >= 0; i--) {
    const c = contributors[i]!;
    if (c.kind === "spread" && !inert) {
      const copy = lowerIndexMergeHelper(L, type.shapeId, [c], c.value.loc);
      // (null: a source the whole literal refuses by name just after)
      if (copy !== null) contributors[i] = { kind: "spread", shapeId: type.shapeId, value: { kind: "call", callee: copy, args: [c.value], type, loc: c.value.loc } };
    }
    inert = inert && indexMergeArgs([c]).every(droppableStatic);
  }
}
