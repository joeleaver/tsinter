/* Spreads merged into a declared record shape (lowerDeclaredSpreadMerge). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { orderDecided } from "../record-order/any-order.js";
import { NUMS, decl, emptyOrder, ref as orderRef, setOrd, whenHeld } from "../record-order/ir.js";
import { orderFields, orderedShape } from "../record-order/shape.js";
import { addKey } from "../record-order/writes.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrLocal,
  IrRecordShape,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  arrayOf,
  isArrayIndexKey,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";

/** `{ ...idx, ...idx2 }` typed a DECLARED shape (no index signature) — the
   * defaults-merge idiom over runtime-keyed sources (`{ ...fromEntries(a),
   * ...fromEntries(b) }` typed AppConfig). Lowers to ONE interned helper
   * call: sources evaluate once each as arguments (source order — computed
   * sources included, JS's evaluate-once), the result starts all-undefined
   * (every target field must be optional — the runtime keys decide
   * presence), and each source's keys apply in JS own-key order with a
   * per-key dispatch onto the declared fields: a matching key writes the
   * field — identity when the source's value slot IS the field type, a
   * validated extraction otherwise (a dyn slot dynChecks; a union slot
   * re-tags arm-by-arm, and a value outside the field's arms throws the
   * catchable TypeError — divergence 34's keyed-write stance, where Node's
   * untyped copy would store the lie) — and a key naming NO declared field
   * is DROPPED (the shape cannot represent it; Node keeps it invisibly —
   * divergence 68). Later contributors overwrite earlier ones
   * (last-write-wins). Sources must be PURE index-signature records. */
  export function lowerDeclaredSpreadMerge(L: Lowerer, expr: ts.ObjectLiteralExpression,
    type: IrType & { kind: "record" },
    shape: IrRecordShape,
    loc: SrcLoc,): IrExpr {
    interface Src { value: IrExpr; shapeId: string; iv: IrType }
    const srcs: Src[] = [];
    for (const prop of expr.properties) {
      const spread = prop as ts.SpreadAssignment; // caller-checked: all spreads
      const value = L.lowerExpr(spread.expression);
      const srcShape = value.type.kind === "record" ? L.shapes.get(value.type.shapeId) : undefined;
      if (value.type.kind !== "record" || !srcShape?.indexValue || srcShape.tuple || srcShape.fields.length > 0) {
        L.unsupported(
          "SC1090",
          prop,
          `object spread of '${L.fmt(value.type)}' into '${L.fmt(type)}' (only PURE index-signature records — Object.fromEntries results, Record<string, T> values — spread into a declared shape)`,
        );
      }
      srcs.push({ value, shapeId: value.type.shapeId, iv: srcShape.indexValue });
    }
    // Every target field must be optional: absent keys leave the undefined
    // arm, exactly the unset-optional representation.
    for (const f of shape.fields) {
      if (f.type.kind !== "union" || L.armTag(f.type.unionId, UNDEFINED_T) < 0) {
        L.unsupported(
          "SC1090",
          expr,
          `object spread of runtime-keyed sources onto the required field '${f.name}' (the keys decide presence at runtime — declare the field optional or spell it explicitly)`,
        );
      }
    }
    // Per (source value slot → field) conversion, checked up front so the
    // fence fires at the literal, not inside the interned helper.
    const conv = (iv: IrType, f: { name: string; type: IrType }, v: IrExpr): { value: IrExpr } | { stmts: (write: (value: IrExpr) => IrStmt) => IrStmt[] } => {
      if (typeEquals(iv, f.type)) return { value: v };
      if (iv.kind === "dyn") {
        return { value: { kind: "dynCheck", value: v, type: f.type, loc } };
      }
      if (iv.kind === "union" && f.type.kind === "union") {
        const fUnion = f.type;
        const def = L.unions.get(iv.unionId);
        const fDef = L.unions.get(fUnion.unionId);
        if (def && fDef && def.arms.some((a) => L.armTag(fUnion.unionId, a) >= 0)) {
          // Arm-by-arm validated re-tag, inline in the helper: matching
          // arms map by identity (unit arms re-wrap, value arms narrow and
          // wrap); anything else ends the program (S122).
          return {
            stmts: (write) => {
              const chain = (i: number): IrStmt[] => {
                if (i >= def.arms.length) {
                  // GH #86 review (SEMANTICS.md S122): a check Node never
                  // makes — it ends the program (the helper is shared).
                  return [{
                    kind: "runtimeFence",
                    code: "SC1100",
                    message: `expected ${L.fmt(fUnion)} at $.${f.name} [SC1100 at an object spread's runtime-keyed source]`,
                    loc,
                  }];
                }
                const arm = def.arms[i]!;
                const toTag = L.armTag(fUnion.unionId, arm);
                if (toTag < 0) return chain(i + 1);
                const extracted: IrExpr = isUnitType(arm)
                  ? { kind: "unionWrap", unionId: fUnion.unionId, tag: toTag, value: { kind: "unitLit", unit: arm.kind === "undefinedT" ? "undefined" : "null", type: arm, loc }, type: fUnion, loc }
                  : { kind: "unionWrap", unionId: fUnion.unionId, tag: toTag, value: { kind: "unionNarrow", unionId: iv.unionId, tag: i, value: v, type: arm, loc }, type: fUnion, loc };
                return [{
                  kind: "if",
                  cond: { kind: "unionIsTag", unionId: iv.unionId, tag: i, negated: false, value: v, type: BOOL, loc },
                  then: [write(extracted)],
                  else_: chain(i + 1),
                  loc,
                }];
              };
              return chain(0);
            },
          };
        }
      }
      L.unsupported(
        "SC1090",
        expr,
        `object spread into '${L.fmt(type)}' where the source's '${L.fmt(iv)}' values cannot reach the '${L.fmt(f.type)}' field '${f.name}' (the value slot must be the field type, 'unknown', or a union covering the field's arms)`,
      );
    };
    const key = `declmerge:${type.shapeId}:${srcs.map((s) => s.shapeId).join(",")}`;
    let helper = L.widthHelpers.get(key);
    if (!helper) {
      helper = `%rec.declmerge.${L.widthHelpers.size}`;
      const ref = (localId: string, t: IrType): IrExpr => ({ kind: "varRef", localId, type: t, loc });
      const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
      const outRef = ref("out.0", type);
      const ksT = arrayOf(STRING);
      const locals: IrLocal[] = [{ id: "out.0", name: "out", type, mutable: false }];
      // Each key enters where a source first brings it (GH #633), an
      // undefined value's included: the record keeps that order.
      const ordered = orderedShape(L, type.shapeId);
      const ofields = ordered === null ? [] : orderFields(ordered);
      const order = orderRef("a.0", NUMS, loc);
      if (ordered !== null) {
        locals.push(
          { id: "a.0", name: "a", type: NUMS, mutable: true },
          { id: "c.0", name: "c", type: F64, mutable: true },
          { id: "j.0", name: "j", type: F64, mutable: true },
        );
      }
      const noteKey = (name: string): IrStmt[] => {
        const i = ofields.findIndex((f) => f.name === name);
        return i < 0 ? [] : addKey(ofields.length, order, num(i), num(isArrayIndexKey(name) ? 1 : 0), "c.0", "j.0", loc);
      };
      const params = srcs.map((s, j) => {
        locals.push({ id: `s${j}.0`, name: `s${j}`, type: s.value.type, mutable: true });
        return { localId: `s${j}.0`, name: `s${j}`, type: s.value.type };
      });
      const out: IrExpr = {
        kind: "recordLit",
        fields: shape.fields.map((f) => ({ name: f.name, value: L.wrappedUndefined(f.type, loc)! })),
        type,
        loc,
      };
      const body: IrStmt[] = [{ kind: "varDecl", localId: "out.0", init: ordered === null ? out : orderDecided(out), loc }];
      if (ordered !== null) {
        body.push(
          decl("a.0", emptyOrder(ofields.length, loc), loc),
          decl("c.0", num(0), loc),
          decl("j.0", num(0), loc),
        );
      }
      srcs.forEach((s, j) => {
        const sRef = ref(`s${j}.0`, s.value.type);
        const kRef = ref(`k${j}.0`, STRING);
        const vRef = ref(`v${j}.0`, s.iv);
        locals.push(
          { id: `ks${j}.0`, name: `ks${j}`, type: ksT, mutable: false },
          { id: `i${j}.0`, name: `i${j}`, type: F64, mutable: true },
          { id: `k${j}.0`, name: `k${j}`, type: STRING, mutable: false },
          { id: `v${j}.0`, name: `v${j}`, type: s.iv, mutable: false },
        );
        // Per-key dispatch: if (k === "a") { write a } else if ... else drop.
        const dispatch = shape.fields.reduceRight<IrStmt[]>((rest, f) => {
          const write = (value: IrExpr): IrStmt => ({ kind: "recordSet", obj: outRef, shapeId: type.shapeId, field: f.name, value, loc });
          const c = conv(s.iv, f, vRef);
          const thenBody = [...("value" in c ? [write(c.value)] : c.stmts(write)), ...noteKey(f.name)];
          return [{
            kind: "if",
            cond: { kind: "strEq", negated: false, left: kRef, right: { kind: "strLit", value: f.name, type: STRING, loc }, type: BOOL, loc },
            then: thenBody,
            else_: rest.length > 0 ? rest : null,
            loc,
          }];
        }, []);
        // (a missing source gives no keys)
        body.push(whenHeld(sRef, [
          { kind: "varDecl", localId: `ks${j}.0`, init: { kind: "recordOvfKeys", obj: sRef, shapeId: s.shapeId, type: ksT, loc }, loc },
          {
            kind: "for",
            init: { kind: "varDecl", localId: `i${j}.0`, init: num(0), loc },
            cond: { kind: "bin", op: "<", left: ref(`i${j}.0`, F64), right: { kind: "arrIntrinsic", method: "length", receiver: ref(`ks${j}.0`, ksT), args: [], type: F64, loc }, type: BOOL, loc },
            update: { kind: "assign", localId: `i${j}.0`, value: { kind: "bin", op: "+", left: ref(`i${j}.0`, F64), right: num(1), type: F64, loc }, loc },
            body: [
              { kind: "varDecl", localId: `k${j}.0`, init: { kind: "arrayGet", arr: ref(`ks${j}.0`, ksT), index: ref(`i${j}.0`, F64), type: STRING, loc }, loc },
              { kind: "varDecl", localId: `v${j}.0`, init: { kind: "recordKeyGet", obj: sRef, shapeId: s.shapeId, key: kRef, overflowOnly: true, type: s.iv, loc }, loc },
              ...dispatch,
            ],
            loc,
          },
        ], loc));
      });
      if (ordered !== null) body.push(setOrd(outRef, type.shapeId, order, loc));
      body.push({ kind: "return", value: outRef, loc });
      L.liftedFns.push({
        name: helper,
        params,
        returnType: type,
        locals,
        body,
        loc,
      });
      // Registered only after a fence-free build: a conv() fence mid-build
      // must not leave a phantom helper behind for the next literal.
      L.widthHelpers.set(key, helper);
    }
    return { kind: "call", callee: helper, args: srcs.map((s) => s.value), type, loc };
  }
