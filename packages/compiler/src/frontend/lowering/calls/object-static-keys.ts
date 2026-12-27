/* Object.keys / Object.values / Object.entries (calls/object-static.ts
 * dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { familyStop, ofFamily, testedRead } from "../record-families.js";
import { markTypedSlot, writesGenericMember } from "../exprs/object-literal-generic.js";
import { lowerArrayExtrasKeys } from "../array-extras/keys.js";
import { lowerArrayExtrasValues } from "../array-extras/values.js";
import { accessorEnumBlocker } from "../accessor-members.js";
import { fenceNodeClassKeyWalk } from "../node-class-fence.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrLocal,
  IrStmt,
  IrType,
  STRING,
  UNDEFINED_T,
  isUnitType,
  shapeHasAccessorSlots,
  typeEquals,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { lowerObjectIterOverIndexShape } from "../containers/object-iter.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { undefToObjectGuard } from "../exprs/undef-guards.js";
import { probeLower } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import { typedErrorAsDyn } from "../typed-error-dyn.js";
import { guardPlainField, recordKeysArrayCall } from "./object-static-helpers.js";

// Object.keys / values / entries with one argument: the array-extras hook,
// the checked-dynamic runtime walk, then the record field walk.
export function lowerObjectKeysValuesEntries(L: Lowerer, call: ts.CallExpression,
  member: "keys" | "values" | "entries",): IrExpr | null {
  if (call.arguments.length !== 1 || ts.isSpreadElement(call.arguments[0]!)) return null;
  const argNode = call.arguments[0]!;
  {
    // A value that may carry named members (array-extras/).
    const xk = member === "keys" ? lowerArrayExtrasKeys(L, argNode) : lowerArrayExtrasValues(L, call, member, argNode);
    if (xk !== null) return xk;
  }
  // A CHECKED-DYNAMIC argument — the checker may still spell a record
  // type (the JS file-scope object-literal identity story stores the
  // dyn object), so the LOWERED value's kind is the dispatch: the
  // runtime walks the dyn node's own keys (integer-like keys first,
  // JS's own-key order) and answers a dyn array.
  {
    const probed = probeLower(L, argNode);
    // The one-world lanes: an island argument is the same \$dyn value.
    const isDyn = probed?.type.kind === "dyn" || (L.sharedDynamic && probed?.type.kind === "jsval");
    // Unit-typed arguments (Object.keys(null)) ride the same runtime
    // walk: it throws Node's catchable TypeError.
    const isUnit = probed !== null && probed !== undefined && isUnitType(probed.type);
    if (isDyn || isUnit) {
      const fn = member === "keys" ? "dyn.objKeys" : member === "values" ? "dyn.objValues" : "dyn.objEntries";
      let v = asDynOperand(L.lowerExpr(argNode));
      if (v.type.kind !== "dyn") v = { kind: "dynFrom", value: v, type: DYN, loc: locOf(call) };
      return { kind: "libCall", fn, args: [v], type: DYN, loc: locOf(call) };
    }
    // A typed error lists its encoding's user view, Node's own
    // enumerable keys (GH #193, typed-error-dyn.ts).
    const errDyn = typedErrorAsDyn(L, argNode);
    if (errDyn !== null) {
      const fn = member === "keys" ? "dyn.objKeys" : member === "values" ? "dyn.objValues" : "dyn.objEntries";
      return { kind: "libCall", fn, args: [errDyn], type: DYN, loc: locOf(call) };
    }
  }
  let argIr = L.mapTypeOf(L.typeOf(argNode));
  // JS: an unmappable CHECKER type over a value that lowered to a real
  // record (the narrowed export-table literal) — the lowered value's
  // shape is the honest dispatch key, exactly the identity-Set stance.
  if (argIr === null && isJsSourceFile(argNode.getSourceFile())) {
    const probed = probeLower(L, argNode);
    if (probed?.type.kind === "record") argIr = probed.type;
  }
  if (argIr?.kind !== "record") return null; // Maps, classes, arrays → the SC2020 fence
  const shape = L.shapes.get(argIr.shapeId);
  if (!shape || shape.tuple) return null; // tuple → the fence
  fenceNodeClassKeyWalk(L, argIr, argNode, `Object.${member}`);
  // Accessor-carrying shapes: keys lists the members (accessor-members.ts);
  // values/entries would invoke the getters in key order, which the
  // static field walk does not model.
  if (shapeHasAccessorSlots(shape)) {
    const why = member === "keys" ? accessorEnumBlocker(shape) : "values and entries of records carrying get/set accessors (Node invokes the getters in key order)";
    if (why !== null) L.unsupported("SC1090", call, `Object.${member} over ${why} (read the properties explicitly)`);
  }
  if (shape.indexValue) {
    // Index-signature (overflow-carrying) shapes: the runtime walk —
    // declared fields first, then the overflow in JS own-key order
    // (lowerObjectIterOverIndexShape in containers/object-iter.ts).
    return lowerObjectIterOverIndexShape(L, call, member, argIr, shape);
  }
  const loc = locOf(call);
  const resultT = L.irTypeOf(call);
  if (resultT.kind !== "array") L.badType(call, L.typeOf(call)); // defensive
  // (The values are read at their static types; the keys off the object.)
  if (member !== "keys") markTypedSlot(L, argNode);
  const receiver = undefToObjectGuard(L, L.lowerExpr(argNode), loc);
  if (member === "keys") {
    // A literal holds the generic functions its type leaves out (GH #870).
    const own = writesGenericMember(L, argNode) && receiver.type.kind === "record" ? L.shapes.get(receiver.type.shapeId) : undefined;
    if (receiver.type.kind === "record" && own !== undefined) return recordKeysArrayCall(L, receiver, receiver.type, own, loc);
    // The keys walk is shared with for-in (which iterates exactly the
    // keys Object.keys answers — one construction, one intern key).
    return recordKeysArrayCall(L, receiver, argIr, shape, loc);
  }

  // The result-element type each field's value flows into: string for
  // keys, the checker's value union for values, the [string, V] tuple's
  // "1" field for entries.
  let valueT: IrType | null = null;
  let tupleT: (IrType & { kind: "record" }) | null = null;
  if (member === "values") valueT = resultT.elem;
  if (member === "entries") {
    if (resultT.elem.kind !== "record") L.badType(call, L.typeOf(call));
    tupleT = resultT.elem;
    const tupleShape = L.shapes.get(resultT.elem.shapeId);
    if (!tupleShape?.tuple || tupleShape.fields.length !== 2) L.badType(call, L.typeOf(call));
    valueT = tupleShape.fields.find((f) => f.name === "1")!.type;
  }

  const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
  const key = `obj.${member}:${argIr.shapeId}:${typeKey(resultT)}`;
  let helper = L.arrHofHelpers.get(key);
  if (!helper) {
    helper = `%obj.${member}.${L.arrHofHelpers.size}`;
    const recT = argIr;
    const ref: IrExpr = { kind: "varRef", localId: "r.0", type: recT, loc };
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: resultT, loc }, loc },
    ];
    const outRef: IrExpr = { kind: "varRef", localId: "out.0", type: resultT, loc };
    const fast: IrStmt[] = [];
    const slowOf = new Map<string, IrStmt[]>();
    for (const name of order) {
      const f = shape.fields.find((x) => x.name === name)!;
      const raw: IrExpr = { kind: "recordGet", obj: ref, shapeId: argIr.shapeId, field: f.name, type: f.type, loc };
      // The pushed element per member; null when the field's value
      // cannot flow into the result element type.
      const elemOf = (value: IrExpr, vt: IrType): IrExpr | null => {
        if (!valueT) return null;
        if (typeEquals(vt, valueT)) return value;
        if (valueT.kind === "union" && vt.kind !== "union") {
          const tag = L.armTag(valueT.unionId, vt);
          if (tag >= 0) {
            return { kind: "unionWrap", unionId: valueT.unionId, tag, value, type: valueT, loc };
          }
        }
        return null;
      };
      // Undefined-armed fields: the push is guarded by a tag test, and
      // the pushed value is the narrowed non-undefined arm.
      let guardUndefTag: number | null = null;
      let value: IrExpr = raw;
      let vt: IrType = f.type;
      if (f.type.kind === "union") {
        const undefTag = L.armTag(f.type.unionId, UNDEFINED_T);
        if (undefTag >= 0) {
          guardUndefTag = undefTag;
          const arms = L.unions.get(f.type.unionId)?.arms ?? [];
          const others = arms.filter((a) => a.kind !== "undefinedT");
          if (typeEquals(f.type, valueT ?? f.type)) {
            // The field union IS the result union (single-field shapes):
            // push the raw box — but then the undefined skip must NOT
            // narrow. Handled below via vt === valueT.
            value = raw;
            vt = f.type;
          } else if (others.length === 1) {
            vt = others[0]!;
            // A UNIT other arm (`null | undefined` fields — the mixed-
            // defaults spread idiom; undefined was filtered above, so
            // the unit is null): units carry no payload, so the guarded
            // push writes the unit LITERAL — unionNarrow to a unit arm
            // (and unionWrap of a narrowed unit) is malformed IR; the
            // literal is the one legal unit spelling.
            value = isUnitType(vt)
              ? { kind: "unitLit", unit: "null", type: vt, loc }
              : testedRead(L, { kind: "unionNarrow", unionId: f.type.unionId, tag: L.armTag(f.type.unionId, vt), value: raw, type: vt, loc });
          } else {
            L.unsupported(
              "SC1090",
              call,
              `Object.${member} over '${L.fmt(argIr)}' (field '${f.name}' is a multi-arm union that ` +
                "cannot re-tag into the result element type — read the fields directly)",
            );
          }
        } else if (!typeEquals(f.type, valueT ?? f.type)) {
          L.unsupported(
            "SC1090",
            call,
            `Object.${member} over '${L.fmt(argIr)}' (field '${f.name}' is a union that cannot ` +
              "re-tag into the result element type — read the fields directly)",
          );
        }
      }
      const coerced = elemOf(value, vt);
      if (!coerced) {
        L.unsupported(
          "SC1090",
          call,
          `Object.${member} over '${L.fmt(argIr)}' (field '${f.name}' of type '${L.fmt(f.type)}' ` +
            `cannot flow into the '${L.fmt(valueT!)}' result element — read the fields directly)`,
        );
      }
      const pushed: IrExpr =
        member === "values"
          ? coerced
          : {
              kind: "recordLit",
              fields: [
                { name: "0", value: { kind: "strLit", value: f.name, type: STRING, loc } },
                { name: "1", value: coerced },
              ],
              type: tupleT!,
              loc,
            };
      const pushStmt: IrStmt = {
        kind: "exprStmt",
        expr: { kind: "arrIntrinsic", method: "push", receiver: outRef, args: [pushed], type: F64, loc },
        loc,
      };
      // Board #178: a REQUIRED field holding undefined is still an own
      // key — its value is pushed as undefined in the else branch, which
      // the required flag enables once the shape's flags are final.
      let elseUndef: IrStmt[] | null = null;
      let undefPush: IrStmt | null = null;
      if (guardUndefTag !== null && valueT) {
        const undefLit: IrExpr = { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
        const undefElem =
          valueT.kind === "union" && L.armTag(valueT.unionId, UNDEFINED_T) >= 0 ? L.coerceToExpected(undefLit, valueT) : null;
        if (undefElem !== null) {
          const undefPushed: IrExpr =
            member === "values"
              ? undefElem
              : {
                  kind: "recordLit",
                  fields: [
                    { name: "0", value: { kind: "strLit", value: f.name, type: STRING, loc } },
                    { name: "1", value: undefElem },
                  ],
                  type: tupleT!,
                  loc,
                };
          undefPush = {
            kind: "exprStmt",
            expr: { kind: "arrIntrinsic", method: "push", receiver: outRef, args: [undefPushed], type: F64, loc },
            loc,
          };
          elseUndef = [{
            kind: "if",
            cond: L.requiredFieldFlag(argIr.shapeId, f.name, loc),
            then: [undefPush],
            else_: null,
            loc,
          }];
        }
      }
      // GH #132: off the fast path a listed key is present, holding
      // undefined or not. (In a record family undefined may have no place in
      // the result: SEMANTICS.md S179.)
      const slowElse = undefPush ?? (ofFamily(L, argIr.shapeId, f.name) ? familyStop(loc) : null);
      slowOf.set(
        f.name,
        guardUndefTag !== null && f.type.kind === "union"
          ? [{ kind: "if", cond: { kind: "unionIsTag", unionId: f.type.unionId, tag: guardUndefTag, negated: true, value: raw, type: BOOL, loc }, then: [pushStmt], else_: slowElse === null ? null : [slowElse], loc }]
          : [pushStmt],
      );
      fast.push(
        guardUndefTag !== null && f.type.kind === "union"
          ? {
              kind: "if",
              cond: { kind: "unionIsTag", unionId: f.type.unionId, tag: guardUndefTag, negated: true, value: raw, type: BOOL, loc },
              then: [pushStmt],
              else_: elseUndef,
              loc,
            }
          : guardPlainField(raw, pushStmt, loc),
      );
    }
    const extra: IrLocal[] = [];
    body.push(...orderedFieldStmts(L, ref, argIr.shapeId, fast, (f) => slowOf.get(f.name) ?? [], (name, type) => {
      const id = `${name.slice(1)}.0`;
      extra.push({ id, name: name.slice(1), type, mutable: true });
      return id;
    }, loc));
    body.push({ kind: "return", value: outRef, loc });
    L.arrHofHelpers.set(key, helper);
    L.liftedFns.push({
      name: helper,
      params: [{ localId: "r.0", name: "r", type: recT }],
      returnType: resultT,
      locals: [
        { id: "r.0", name: "r", type: recT, mutable: true },
        { id: "out.0", name: "out", type: resultT, mutable: false },
        ...extra,
      ],
      body,
      loc,
    });
  }
  return { kind: "call", callee: helper, args: [receiver], type: resultT, loc };
}
