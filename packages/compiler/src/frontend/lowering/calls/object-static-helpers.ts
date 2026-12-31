/* Helpers of the Object.* static calls (calls/object-static*.ts): keys over
 * records, Object.assign, Object.is over disjoint kinds. */
import { refuseAddedKeysCopy } from "../rest-keys.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrLocal,
  IrRecordShape,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  accessorSlotProp,
  arrayOf,
  shapeHasAccessorSlots,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { isTypedComposite } from "../island-views/shared.js";
import { declaredFields, orderedShape } from "../record-order/shape.js";
import { whenHeld } from "../record-order/ir.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { plainFieldPresent } from "../exprs/holes.js";
import { orderedRecordWrite } from "../exprs/element-write.js";
import { droppableStatic } from "../exprs/operands.js";
import { assignHelperName } from "./assign-helper-name.js";
import { accessorMemberOrder } from "../accessor-members.js";
import { afterStmts, runTests } from "../exprs/carried-tests.js";

  /** The interned keys-array helper over a FIXED record shape: a call of a
   * lifted helper whose body pushes each declared field name in first-seen
   * DECLARATION order, skipping fields currently holding the undefined arm
   * of their union at runtime (Node's missing key — an unset optional
   * never made it into the object). ONE
   * construction, interned per shape, shared by Object.keys and for-in —
   * for-in iterates exactly the keys Object.keys answers. */
  export function guardPlainField(read: IrExpr, stmt: IrStmt, loc: SrcLoc): IrStmt {
    const cond = plainFieldPresent(read, loc);
    return cond === null ? stmt : { kind: "if", cond, then: [stmt], else_: null, loc };
  }

  export function recordKeysArrayCall(
    L: Lowerer,
    receiver: IrExpr,
    argIr: IrType & { kind: "record" },
    shape: IrRecordShape,
    loc: SrcLoc,
  ): IrExpr {
    const resultT = arrayOf(STRING);
    const key = `obj.keys:${argIr.shapeId}:${typeKey(resultT)}`;
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = `%obj.keys.${L.arrHofHelpers.size}`;
      const ref: IrExpr = { kind: "varRef", localId: "r.0", type: argIr, loc };
      const outRef: IrExpr = { kind: "varRef", localId: "out.0", type: resultT, loc };
      const body: IrStmt[] = [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: resultT, loc }, loc },
      ];
      // An accessor-carrying shape's keys are its members (accessor-members.ts).
      const accessors = shapeHasAccessorSlots(shape);
      const order = accessors ? accessorMemberOrder(shape) : shape.declaredOrder ?? shape.fields.map((f) => f.name);
      const fast: IrStmt[] = [];
      const pushName = (name: string): IrStmt => ({
        kind: "exprStmt",
        expr: { kind: "arrIntrinsic", method: "push", receiver: outRef, args: [{ kind: "strLit", value: name, type: STRING, loc }], type: F64, loc },
        loc,
      });
      for (const name of order) {
        const f = shape.fields.find((x) => x.name === name);
        if (f === undefined || (accessors && shape.fields.some((x) => accessorSlotProp(x.name)?.prop === name))) {
          // An accessor (or a dual member): an own key whatever it holds.
          fast.push(pushName(name));
          continue;
        }
        const pushStmt: IrStmt = {
          kind: "exprStmt",
          expr: {
            kind: "arrIntrinsic",
            method: "push",
            receiver: outRef,
            args: [{ kind: "strLit", value: f.name, type: STRING, loc }],
            type: F64,
            loc,
          },
          loc,
        };
        // Undefined-armed fields: the push is guarded by a tag test (an
        // OPTIONAL field is an own key exactly when it does not hold
        // undefined; a required one always is — L.markPresence, board
        // #178).
        const utag = f.type.kind === "union" ? L.armTag(f.type.unionId, UNDEFINED_T) : -1;
        fast.push(
          utag >= 0 && f.type.kind === "union"
            ? {
                kind: "if",
                cond: L.markPresence(
                  {
                    kind: "unionIsTag",
                    unionId: f.type.unionId,
                    tag: utag,
                    negated: true,
                    value: { kind: "recordGet", obj: ref, shapeId: argIr.shapeId, field: f.name, type: f.type, loc },
                    type: BOOL,
                    loc,
                  },
                  argIr.shapeId,
                  f.name,
                ),
                then: [pushStmt],
                else_: null,
                loc,
              }
            : guardPlainField({ kind: "recordGet", obj: ref, shapeId: argIr.shapeId, field: f.name, type: f.type, loc }, pushStmt, loc),
        );
      }
      // GH #132: off the fast path the record's own order decides.
      const extra: IrLocal[] = [];
      body.push(...orderedFieldStmts(L, ref, argIr.shapeId, fast, (f) => [pushName(f.name)], (name, type) => {
        const id = `${name.slice(1)}.0`;
        extra.push({ id, name: name.slice(1), type, mutable: true });
        return id;
      }, loc));
      body.push({ kind: "return", value: outRef, loc });
      L.arrHofHelpers.set(key, helper);
      L.liftedFns.push({
        name: helper,
        params: [{ localId: "r.0", name: "r", type: argIr }],
        returnType: resultT,
        locals: [
          { id: "r.0", name: "r", type: argIr, mutable: true },
          { id: "out.0", name: "out", type: resultT, mutable: false },
          ...extra,
        ],
        body,
        loc,
      });
    }
    return { kind: "call", callee: helper, args: [receiver], type: resultT, loc };
  }

  /** Interned `%obj.assign.<n>(t, s)` — Object.assign's per-field copy
   * over signature-free records (every source field lands on a same-named
   * target field, of the same type or of one that takes the value as it is —
   * the caller's gate): undefined-armed source
   * fields copy behind the not-undefined guard, everything else straight,
   * and the TARGET returns (JS's aliasing). A missing source copies
   * nothing. `inOrder`: the fields in the order the source's type declares
   * them, also where its records carry no order; a key that is new to the
   * target takes its place by it. */
  export function recordAssignHelper(L: Lowerer, targetShapeId: string, srcShapeId: string, loc: SrcLoc, inOrder = false): string {
    const key = `obj.assign${inOrder ? ".in-order" : ""}:${targetShapeId}:${srcShapeId}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const helper = assignHelperName(L, L.arrHofHelpers);
    L.arrHofHelpers.set(key, helper);
    L.assignFlows.push({ from: { kind: "record", shapeId: srcShapeId }, to: { kind: "record", shapeId: targetShapeId } });
    const sShape = L.shapes.get(srcShapeId)!;
    const tT: IrType = { kind: "record", shapeId: targetShapeId };
    const sT: IrType = { kind: "record", shapeId: srcShapeId };
    const tRef: IrExpr = { kind: "varRef", localId: "t.0", type: tT, loc };
    const sRef: IrExpr = { kind: "varRef", localId: "s.0", type: sT, loc };
    const body: IrStmt[] = [];
    const fast: IrStmt[] = [];
    const extra: IrLocal[] = [];
    // GH #132: the copy writes the source's keys in the SOURCE's key order
    // (declared order on the fast path), each write keeping the target's
    // own order Node's.
    const srcOrdered = orderedShape(L, srcShapeId) !== null;
    const tShape = L.shapes.get(targetShapeId)!;
    const copyOf = (f: { name: string; type: IrType }): IrStmt => {
      const get: IrExpr = { kind: "recordGet", obj: sRef, shapeId: srcShapeId, field: f.name, spreadCopy: true, type: f.type, loc };
      const slotType = tShape.fields.find((x) => x.name === f.name)!.type;
      if (!typeEquals(slotType, f.type)) {
        const lift = L.widthLiftPlan(f.type, slotType);
        if (lift === null) throw new Error(`lowerer bug: Object.assign's field '${f.name}' does not enter its target's`);
        const local: IrLocal = { id: `x${extra.length}.0`, name: `x${extra.length}`, type: slotType, mutable: false };
        extra.push(local);
        const value: IrExpr = { kind: "varRef", localId: local.id, type: slotType, loc };
        return {
          kind: "block",
          body: [
            { kind: "varDecl", localId: local.id, init: L.applyWidthLift(lift, get, slotType, loc), loc },
            orderedRecordWrite(L, { kind: "recordSet", obj: tRef, shapeId: targetShapeId, field: f.name, value, loc }, false),
          ],
          loc,
        };
      }
      return orderedRecordWrite(L, { kind: "recordSet", obj: tRef, shapeId: targetShapeId, field: f.name, value: get, loc }, false);
    };
    for (const f of srcOrdered || inOrder ? declaredFields(sShape) : sShape.fields) {
      const get: IrExpr = { kind: "recordGet", obj: sRef, shapeId: srcShapeId, field: f.name, spreadCopy: true, type: f.type, loc };
      const set: IrStmt = copyOf(f);
      const utag = f.type.kind === "union" ? L.armTag(f.type.unionId, UNDEFINED_T) : -1;
      // S119 (i): a missing key copies nothing.
      const plainPresent = utag >= 0 ? null : plainFieldPresent(get, loc);
      if (plainPresent !== null) {
        fast.push({ kind: "if", cond: plainPresent, then: [set], else_: null, loc });
        continue;
      }
      fast.push(
        utag >= 0 && f.type.kind === "union"
          ? {
              kind: "if",
              cond: L.markPresence(
                { kind: "unionIsTag", unionId: f.type.unionId, tag: utag, negated: true, value: get, type: BOOL, loc },
                srcShapeId,
                f.name,
              ),
              then: [set],
              else_: null,
              loc,
            }
          : set,
      );
    }
    body.push(whenHeld(sRef, orderedFieldStmts(L, sRef, srcShapeId, fast, (f) => [copyOf(f)], (name, type) => {
      const id = `${name.slice(1)}.0`;
      extra.push({ id, name: name.slice(1), type, mutable: true });
      return id;
    }, loc), loc));
    body.push({ kind: "return", value: tRef, loc });
    L.liftedFns.push({
      name: helper,
      params: [
        { localId: "t.0", name: "t", type: tT },
        { localId: "s.0", name: "s", type: sT },
      ],
      returnType: tT,
      locals: [
        { id: "t.0", name: "t", type: tT, mutable: true },
        { id: "s.0", name: "s", type: sT, mutable: true },
        ...extra,
      ],
      body,
      loc,
    });
    return helper;
  }

  /** Object.is over statically disjoint kinds: the constant false, with
   * both operands still evaluated for their effects (droppable statics
   * fold away — JS evaluates arguments, but nothing observes a pure one). */
  export function objectIsDisjointFalse(left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr {
    const stmts: IrStmt[] = [];
    for (const e of [left, right]) {
      if (droppableStatic(e)) stmts.push(...runTests(e));
      else stmts.push({ kind: "exprStmt", expr: e, loc });
    }
    return afterStmts(stmts, { kind: "boolLit", value: false, type: BOOL, loc }, loc);
  }

/** `r.f(args)` where `r` is a record and `f` a func-typed field: an
   * ordinary indirect call through the field's closure value. Deliberately
   * record-only — calling a func-typed CLASS field stays rejected (the
   * generic method-call rejection in lowerCall). */
/** `Object.assign(fn, { bold, ... })` → a HYBRID record literal: the
   * reserved %call field takes the function, each source object literal's
   * properties fill their declared fields (later sources override, JS's
   * last-write-wins — one entry per name, source values still evaluate in
   * order through the literal lowering's shared rules). Bounded to the
   * chalk shape on purpose: the RESULT type must map to a %call-carrying
   * record, sources must be plain object literals (an `as` cast unwraps),
   * and every declared field must be filled. REPRESENTATION NOTE
   * (SEMANTICS.md): the result is a FRESH record, not the mutated `fn` —
   * `assigned === fn` is false here where JS answers true, and `typeof`
   * would answer object; portless's colors.ts never observes either.
   * Null (→ the stdlib fence) for every other Object.assign form. */
  export function lowerObjectAssignHybrid(L: Lowerer, call: ts.CallExpression): IrExpr | null {
    const mapped = L.mapTypeOf(L.typeOf(call));
    if (mapped?.kind !== "record") return null;
    const shape = L.shapes.get(mapped.shapeId);
    const callField = shape?.fields.find((f) => f.name === "%call" && f.internal === true);
    if (!shape || !callField || callField.type.kind !== "func") return null;
    if (call.arguments.length < 2 || call.arguments.some((a) => ts.isSpreadElement(a))) return null;
    const loc = locOf(call);
    const values = new Map<string, IrExpr>();
    values.set("%call", L.lowerExprExpecting(call.arguments[0]!, callField.type));
    for (const argNode of call.arguments.slice(1)) {
      let src: ts.Expression = argNode;
      while (ts.isParenthesizedExpression(src) || ts.isAsExpression(src) || ts.isTypeAssertion(src)) src = src.expression;
      if (!ts.isObjectLiteralExpression(src)) {
        L.unsupported(
          "SC1090",
          argNode,
          "Object.assign sources other than plain object literals when building a function-with-properties value",
        );
      }
      for (const prop of src.properties) {
        const nameOk =
          (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
          (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name));
        if (!nameOk) {
          L.unsupported(
            "SC1090",
            prop,
            "this property form in an Object.assign source building a function-with-properties value",
          );
        }
        const name = (prop.name as ts.Identifier | ts.StringLiteral).text;
        const fieldType = shape.fields.find((f) => f.name === name)?.type;
        if (!fieldType) {
          L.unsupported(
            "SC1090",
            prop,
            `the property '${name}' missing from the assigned result type '${L.fmt(mapped)}'`,
          );
        }
        const value = ts.isPropertyAssignment(prop)
          ? L.lowerExprExpecting(prop.initializer, fieldType)
          : L.coerceInto(prop, L.lowerShorthandValue(prop as ts.ShorthandPropertyAssignment), fieldType);
        values.set(name, value);
      }
    }
    const fields: { name: string; value: IrExpr }[] = [];
    for (const f of shape.fields) {
      const v = values.get(f.name);
      if (!v) {
        const absent = L.wrappedUndefined(f.type, loc);
        if (!absent) {
          L.unsupported(
            "SC1090",
            call,
            `Object.assign leaving the required field '${f.name}' of '${L.fmt(mapped)}' unfilled`,
          );
        }
        fields.push({ name: f.name, value: absent });
        continue;
      }
      fields.push({ name: f.name, value: v });
    }
    return { kind: "recordLit", fields, type: mapped, loc };
  }

/** An Object.assign SOURCE entering the dyn copy walk. Under --dynamic a
 * typed array/tuple/record source crosses as its live VIEW (unit H,
 * SEMANTICS.md S115): the walk then copies its own members as JS does —
 * nested composites by reference — where the checked-dynamic conversion
 * would deep-copy them. */
export function assignSourceDyn(L: Lowerer, src: IrExpr, node: ts.Node): IrExpr {
  refuseAddedKeysCopy(L, src.type, node);
  // (--dynamic: the source's view, as main built it; the one dynamic world
  // without the flag keeps main's checked-dynamic source conversion.)
  if (L.engine && isTypedComposite(L, src.type)) {
    return { kind: "dynFromJsval", value: L.jsvalIn(src, node), type: DYN, loc: src.loc };
  }
  return L.coerceToExpected(src, DYN);
}
