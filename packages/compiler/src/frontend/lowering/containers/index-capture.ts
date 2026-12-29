/* Index-signature records: the capture reshape into one (width coercion) and
 * Object.assign into one. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrLocal,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  arrayOf,
  shapeHasReservedFields,
  typeEquals,
} from "../../../ir/nodes.js";
import { hasOwnField } from "../record-order/copies.js";
import { orderFromKeys, ownKeysHelper } from "../record-order/own-keys.js";
import { whenHeld } from "../record-order/ir.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { noteSpreadRead } from "../record-order/live.js";
import { orderedShape } from "../record-order/shape.js";
import { noteUndecided } from "../record-order/undecided.js";
import { afterArgs, evaluateArgsFirst } from "../exprs/operands.js";
import { undefToObjectGuard } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { addedKeyWalk } from "../rest-keys.js";
import { WidthLift } from "../width-lift.js";
import { isIndexTargetRecord } from "../index-targets.js";

/** Interned `%rec.capture.<n>(s)` — the INDEX-SIGNATURE reshape behind
   * `Object.fromEntries(entries) as ModelPricing` (hybrid→hybrid width
   * coercion) and `const r: Record<string, number> = { a: 1, b: 2 }`
   * (a DECLARED-fields shape narrowing into a pure overflow shape — the
   * record becomes width-free key/value storage), both called from
   * widthCoerce after recordWidthHelper declines: builds the target shape
   * fresh — declared fields default to their undefined arms — then
   * keyed-writes every source key into it, declared fields first in the
   * source's DECLARATION order (skipping ones holding the undefined arm,
   * the unset convention — insertion order is what Object.keys/JSON
   * answer, stance 37), then the source overflow in JS own-key order. A
   * key colliding with a target DECLARED field validates through the
   * keyed write's dynCheck (a mismatch throws the catchable TypeError —
   * divergence 34), which is exactly what makes the `as` honest. The
   * result is a COPY (divergence 36's stance). Null when the pair is
   * outside the supported matrix: the target needs an index signature,
   * every source value (declared fields, and the overflow slot when the
   * source carries one) must enter the target's value slot (identity, a
   * width lift — arm wrap/re-tag/nested reshape, or JSON-safe into a dyn
   * slot), and every target field must either be initialized directly by
   * a same-named source declared field (the rule that admits REQUIRED
   * declared members) or be optional-flavored (the fresh record's
   * default) and writable at runtime. */
  export function lowerRecordOvfCaptureHelper(L: Lowerer, fromId: string, toId: string, loc: SrcLoc,): string | null {
    const from = L.shapes.get(fromId);
    const to = L.shapes.get(toId);
    if (!from || !to?.indexValue || from.tuple || to.tuple || isIndexTargetRecord(L, to)) return null;
    const fIv = from.indexValue ?? null;
    const tIv = to.indexValue;
    // How a source value enters the target's value slot: identity, the
    // dyn conversion, or a width lift (wrap/retag/nested reshape).
    const slotLift = (t: IrType): WidthLift | "dyn" | null => {
      if (typeEquals(t, tIv)) return { how: "copy" };
      if (tIv.kind === "dyn" && (t.kind === "dyn" || L.dynConvertible(t))) return "dyn";
      return L.widthLiftPlan(t, tIv);
    };
    // The overflow value slot must line up (sources without an index
    // signature have no overflow to carry over).
    if (fIv && slotLift(fIv) === null) return null;
    // Target declared fields initialize one of two ways. A same-named
    // SOURCE declared field whose type lifts initializes the slot DIRECTLY
    // (consumed — no keyed write below): the declared half of a width flow
    // into a hybrid target (`{ a: 1, b: 2 }` into `{ a: number;
    // [k: string]: number }`), which is also what admits REQUIRED declared
    // target fields — tsc guarantees the source declares them (an index
    // signature alone never satisfies a required member), and an
    // index-signature source's OVERFLOW can never collide with them (its
    // own declared name owns the key). Every other target field defaults
    // to its undefined arm (fresh record), so it must be optional-flavored
    // and must accept a runtime collision (dyn slots validate via dynCheck
    // — fields must be dyn-convertible; typed slots write through
    // directly).
    type FieldInit =
      | { name: string; kind: "undef"; unionId: string; utag: number }
      | { name: string; kind: "direct"; src: IrType; lift: WidthLift };
    const inits: FieldInit[] = [];
    const consumed = new Set<string>();
    for (const tf of to.fields) {
      const sf = from.fields.find((f) => f.name === tf.name);
      const directLift = sf ? L.widthLiftPlan(sf.type, tf.type) : null;
      if (sf && directLift) {
        inits.push({ name: tf.name, kind: "direct", src: sf.type, lift: directLift });
        consumed.add(tf.name);
        continue;
      }
      if (tf.type.kind !== "union") return null;
      const utag = L.armTag(tf.type.unionId, UNDEFINED_T);
      if (utag < 0) return null;
      if (tIv.kind === "dyn" ? !L.dynConvertible(tf.type) : !typeEquals(tf.type, tIv)) return null;
      inits.push({ name: tf.name, kind: "undef", unionId: tf.type.unionId, utag });
    }
    // Every source declared field must flow into the keyed-write slot —
    // in DECLARATION order (insertion order below; declaredOrder omits
    // internal '%'-fields, which never enter the copy).
    const orderedFields = from.declaredOrder
      ? from.declaredOrder.flatMap((n) => {
          const f = from.fields.find((x) => x.name === n);
          return f ? [f] : [];
        })
      : from.fields;
    const fieldLifts = new Map<string, WidthLift | "dyn">();
    for (const ff of orderedFields) {
      if (consumed.has(ff.name)) continue; // direct-initialized above
      const lift = slotLift(ff.type);
      if (lift === null) return null;
      fieldLifts.set(ff.name, lift);
    }
    // DISPATCH writes — keys that can hit a declared target slot: the
    // overflow loop's runtime keys, and a literal source-field name the
    // target also declares. Non-dyn slots store THROUGH on a collision, so
    // such writes need every declared field to BE the slot type (the
    // validator's recordKeySet rule); dyn slots validate per field
    // (dynCheck), so each field must be dyn-convertible. Writes to
    // literal names the target does NOT declare are overflowOnly and
    // exempt — which is what lets a direct-initialized required field
    // (`id: number` beside a `number | undefined` slot) coexist with a
    // declared-only source, while an index-signature source declines.
    const dispatchWrites =
      fIv !== undefined ||
      orderedFields.some((ff) => !consumed.has(ff.name) && to.fields.some((f) => f.name === ff.name));
    if (dispatchWrites) {
      if (tIv.kind === "dyn" ? !to.fields.every((f) => L.dynConvertible(f.type)) : !to.fields.every((f) => typeEquals(f.type, tIv))) {
        return null;
      }
    }
    const key = `ovf:${fromId}:${toId}`;
    const existing = L.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%rec.capture.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    const fromT: IrType = { kind: "record", shapeId: fromId };
    const toT: IrType = { kind: "record", shapeId: toId };
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const sRef = ref("s.0", fromT);
    const outRef = ref("out.0", toT);
    const intoSlot = (v: IrExpr, lift: WidthLift | "dyn"): IrExpr =>
      lift === "dyn"
        ? { kind: "dynFrom", value: v, type: DYN, loc }
        : L.applyWidthLift(lift, v, tIv, loc);
    const body: IrStmt[] = [
      {
        kind: "varDecl",
        localId: "out.0",
        init: {
          kind: "recordLit",
          fields: inits.map((d) => ({
            name: d.name,
            value:
              d.kind === "direct"
                ? L.applyWidthLift(
                    d.lift,
                    { kind: "recordGet", obj: sRef, shapeId: fromId, field: d.name, type: d.src, loc },
                    to.fields.find((f) => f.name === d.name)!.type,
                    loc,
                  )
                : ({
                    kind: "unionWrap",
                    unionId: d.unionId,
                    tag: d.utag,
                    value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
                    type: to.fields.find((f) => f.name === d.name)!.type,
                    loc,
                  } satisfies IrExpr),
          })),
          type: toT,
          loc,
        },
        loc,
      },
    ];
    // Source declared fields in declaration order, skipping unset
    // optionals (stance 37) and the direct-initialized (consumed) names.
    for (const ff of orderedFields) {
      if (consumed.has(ff.name)) continue;
      const raw: IrExpr = { kind: "recordGet", obj: sRef, shapeId: fromId, field: ff.name, type: ff.type, loc };
      const utag = ff.type.kind === "union" ? L.armTag(ff.type.unionId, UNDEFINED_T) : -1;
      const write: IrStmt = {
        kind: "recordKeySet",
        obj: outRef,
        shapeId: toId,
        key: { kind: "strLit", value: ff.name, type: STRING, loc },
        value: intoSlot(raw, fieldLifts.get(ff.name)!),
        // A literal name the target does not declare can only land in the
        // overflow — skip the declared dispatch (and its validator gate).
        ...(to.fields.some((f) => f.name === ff.name) ? {} : { overflowOnly: true as const }),
        loc,
      };
      // (A record of a family tells an absent key from one that holds
      // undefined: SEMANTICS.md S179.)
      const hasKey = from.family === true ? hasOwnField(L, sRef, fromId, ff.name, loc) : null;
      body.push(
        utag >= 0 && ff.type.kind === "union"
          ? {
              kind: "if",
              cond: hasKey ?? { kind: "unionIsTag", unionId: ff.type.unionId, tag: utag, negated: true, value: raw, type: BOOL, loc },
              then: [write],
              else_: null,
              loc,
            }
          : write,
      );
    }
    // The source overflow, in JS own-key order (only index-signature
    // sources carry one).
    const ksT = arrayOf(STRING);
    if (fIv) {
      const ovfLift = slotLift(fIv)!;
      body.push(
        { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: sRef, shapeId: fromId, type: ksT, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: {
            kind: "bin",
            op: "<",
            left: ref("i.0", F64),
            right: { kind: "arrIntrinsic", method: "length", receiver: ref("ks.0", ksT), args: [], type: F64, loc },
            type: BOOL,
            loc,
          },
          update: {
            kind: "assign",
            localId: "i.0",
            value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc },
            loc,
          },
          body: [
            { kind: "varDecl", localId: "k.0", init: { kind: "arrayGet", arr: ref("ks.0", ksT), index: ref("i.0", F64), type: STRING, loc }, loc },
            {
              kind: "recordKeySet",
              obj: outRef,
              shapeId: toId,
              key: ref("k.0", STRING),
              value: intoSlot({ kind: "recordKeyGet", obj: sRef, shapeId: fromId, key: ref("k.0", STRING), overflowOnly: true, type: fIv, loc }, ovfLift),
              loc,
            },
          ],
          loc,
        },
      );
    }
    // GH #227: the copy answers the source's own keys in the source's order
    // (Node's cast shares the object).
    body.push(...orderFromKeys(L, outRef, toId, { kind: "call", callee: ownKeysHelper(L, fromId, loc), args: [sRef], type: arrayOf(STRING), loc }, loc));
    body.push({ kind: "return", value: outRef, loc });
    L.liftedFns.push({
      name,
      params: [{ localId: "s.0", name: "s", type: fromT }],
      returnType: toT,
      locals: [
        { id: "s.0", name: "s", type: fromT, mutable: true },
        { id: "out.0", name: "out", type: toT, mutable: false },
        ...(fIv
          ? [
              { id: "ks.0", name: "ks", type: ksT, mutable: false },
              { id: "i.0", name: "i", type: F64, mutable: true },
              { id: "k.0", name: "k", type: STRING, mutable: false },
            ]
          : []),
      ],
      body,
      loc,
    });
    return name;
  }

/** `Object.assign(target, ...sources)` into an INDEX-SIGNATURE record:
   * the capture helper's keyed-write walk aimed at the EXISTING target —
   * each source's declared fields write in declaration order (unset
   * optionals skip, stance 37), then its overflow in JS own-key order,
   * and the result IS the target (identity, like JS — later reads through
   * the target see every merged key). One interned `%obj.assign.<n>(t, s)`
   * per (target shape, source shape) pair; multiple sources chain. Null
   * when outside the matrix: the target needs an index signature, every
   * source value must enter its value slot (identity, a width lift, or
   * the dyn conversion), and tsc's `T & U` result type must collapse back
   * to the target's own record shape (the self-shaped merges init-config
   * patterns spell). */
  export function lowerObjectAssignIndexShape(L: Lowerer, call: ts.CallExpression): IrExpr | null {
    if (call.arguments.length < 2 || call.arguments.some((a) => ts.isSpreadElement(a))) return null;
    const loc = locOf(call);
    const targetIr = L.mapTypeOf(L.typeOf(call.arguments[0]!));
    if (targetIr?.kind !== "record") return null;
    const to = L.shapes.get(targetIr.shapeId);
    if (!to?.indexValue || to.tuple) return null;
    // tsc types the call `T & U & …`; the runtime value is the TARGET
    // record (its shape, its identity). The lowering is honest exactly
    // when nothing observes the intersection: the result is DISCARDED
    // (expression-statement position — the mutate-in-place spelling), or
    // the intersection collapses back to the target's own mapped record.
    let parent: ts.Node = call.parent;
    while (ts.isParenthesizedExpression(parent) || ts.isVoidExpression(parent)) parent = parent.parent;
    const discarded = ts.isExpressionStatement(parent);
    if (!discarded) {
      const resultIr = L.mapTypeOf(L.typeOf(call));
      if (!resultIr || !typeEquals(resultIr, targetIr)) return null;
    }
    const tIv = to.indexValue;
    const slotLift = (t: IrType): WidthLift | "dyn" | null => {
      if (typeEquals(t, tIv)) return { how: "copy" };
      if (tIv.kind === "dyn" && (t.kind === "dyn" || L.dynConvertible(t))) return "dyn";
      return L.widthLiftPlan(t, tIv);
    };
    // Validate EVERY source before interning anything.
    interface SourcePlan {
      fromId: string;
      fields: { name: string; type: IrType; lift: WidthLift | "dyn" }[];
      ovfLift: (WidthLift | "dyn") | null;
    }
    const plans: SourcePlan[] = [];
    for (const argNode of call.arguments.slice(1)) {
      const srcIr = L.mapTypeOf(L.typeOf(argNode));
      if (srcIr?.kind !== "record") return null;
      const from = L.shapes.get(srcIr.shapeId);
      if (!from || from.tuple) return null;
      if (shapeHasReservedFields(from) || addedKeyWalk(L, srcIr.shapeId, tIv) === null) return null;
      const orderedFields = from.declaredOrder
        ? from.declaredOrder.flatMap((n) => {
            const f = from.fields.find((x) => x.name === n);
            return f ? [f] : [];
          })
        : from.fields;
      const fields: SourcePlan["fields"] = [];
      for (const ff of orderedFields) {
        const lift = slotLift(ff.type);
        if (lift === null) return null;
        fields.push({ name: ff.name, type: ff.type, lift });
      }
      let ovfLift: (WidthLift | "dyn") | null = null;
      if (from.indexValue) {
        ovfLift = slotLift(from.indexValue);
        if (ovfLift === null) return null;
      }
      plans.push({ fromId: srcIr.shapeId, fields, ovfLift });
      noteSpreadRead(L, srcIr);
    }
    const helperFor = (plan: SourcePlan): string => {
      const key = `assign:${targetIr.shapeId}:${plan.fromId}`;
      const existing = L.widthHelpers.get(key);
      if (existing) return existing;
      const name = `%obj.assign.${L.widthHelpers.size}`;
      L.assignFlows.push({ from: { kind: "record", shapeId: plan.fromId }, to: targetIr });
      L.widthHelpers.set(key, name);
      const toT: IrType = { kind: "record", shapeId: targetIr.shapeId };
      const fromT: IrType = { kind: "record", shapeId: plan.fromId };
      const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
      const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
      const tRef = ref("t.0", toT);
      const sRef = ref("s.0", fromT);
      const intoSlot = (v: IrExpr, lift: WidthLift | "dyn"): IrExpr =>
        lift === "dyn" ? { kind: "dynFrom", value: v, type: DYN, loc } : L.applyWidthLift(lift, v, tIv, loc);
      const body: IrStmt[] = [];
      const eachWrite = new Map<string, IrStmt>();
      for (const ff of plan.fields) {
        const raw: IrExpr = { kind: "recordGet", obj: sRef, shapeId: plan.fromId, field: ff.name, type: ff.type, loc };
        const utag = ff.type.kind === "union" ? L.armTag(ff.type.unionId, UNDEFINED_T) : -1;
        const write: IrStmt = {
          kind: "recordKeySet",
          obj: tRef,
          shapeId: targetIr.shapeId,
          key: { kind: "strLit", value: ff.name, type: STRING, loc },
          value: intoSlot(raw, ff.lift),
          loc,
        };
        eachWrite.set(ff.name, write);
        body.push(
          utag >= 0 && ff.type.kind === "union"
            ? {
                kind: "if",
                cond: { kind: "unionIsTag", unionId: ff.type.unionId, tag: utag, negated: true, value: raw, type: BOOL, loc },
                then: [write],
                else_: null,
                loc,
              }
            : write,
        );
      }
      const ksT = arrayOf(STRING);
      const fromShape = L.shapes.get(plan.fromId)!;
      const ordLocals: IrLocal[] = [];
      const ordLocal = (lname: string, type: IrType): string => {
        const id = `${lname.slice(1)}.0`;
        ordLocals.push({ id, name: lname.slice(1), type, mutable: true });
        return id;
      };
      noteUndecided(L, plan.fromId, null, loc);
      if (orderedShape(L, plan.fromId) !== null) {
        // GH #227, GH #633, GH #307: a source whose records keep their own
        // order copies its keys in it (keys its type does not declare
        // included), a hybrid its added keys among them.
        const fIv = fromShape.indexValue;
        const ovfLift = plan.ovfLift;
        const declared = body.splice(0, body.length);
        body.push(...orderedFieldStmts(L, sRef, plan.fromId, declared, (f) => {
          const w0 = eachWrite.get(f.name);
          return w0 === undefined ? [] : [w0];
        }, ordLocal, loc, fIv === undefined || ovfLift === null ? undefined : (key) => [{
          kind: "recordKeySet",
          obj: tRef,
          shapeId: targetIr.shapeId,
          key,
          value: intoSlot({ kind: "recordKeyGet", obj: sRef, shapeId: plan.fromId, key, overflowOnly: true, type: fIv, loc }, ovfLift),
          loc,
        }]));
      } else if (plan.ovfLift !== null && fromShape.indexValue) {
        const fIv = fromShape.indexValue;
        body.push(
          { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: sRef, shapeId: plan.fromId, type: ksT, loc }, loc },
          {
            kind: "for",
            init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
            cond: {
              kind: "bin",
              op: "<",
              left: ref("i.0", F64),
              right: { kind: "arrIntrinsic", method: "length", receiver: ref("ks.0", ksT), args: [], type: F64, loc },
              type: BOOL,
              loc,
            },
            update: {
              kind: "assign",
              localId: "i.0",
              value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc },
              loc,
            },
            body: [
              { kind: "varDecl", localId: "k.0", init: { kind: "arrayGet", arr: ref("ks.0", ksT), index: ref("i.0", F64), type: STRING, loc }, loc },
              {
                kind: "recordKeySet",
                obj: tRef,
                shapeId: targetIr.shapeId,
                key: ref("k.0", STRING),
                value: intoSlot({ kind: "recordKeyGet", obj: sRef, shapeId: plan.fromId, key: ref("k.0", STRING), overflowOnly: true, type: fIv, loc }, plan.ovfLift),
                loc,
              },
            ],
            loc,
          },
        );
      }
      // (a missing source gives no keys)
      const copy = whenHeld(sRef, body, loc);
      L.liftedFns.push({
        name,
        params: [
          { localId: "t.0", name: "t", type: toT },
          { localId: "s.0", name: "s", type: fromT },
        ],
        returnType: toT,
        locals: [
          { id: "t.0", name: "t", type: toT, mutable: true },
          { id: "s.0", name: "s", type: fromT, mutable: true },
          ...ordLocals,
          ...(plan.ovfLift !== null && fromShape.indexValue
            ? [
                { id: "ks.0", name: "ks", type: ksT, mutable: false },
                { id: "i.0", name: "i", type: F64, mutable: true },
                { id: "k.0", name: "k", type: STRING, mutable: false },
              ]
            : []),
        ],
        body: [copy, { kind: "return", value: tRef, loc }],
        loc,
      });
      return name;
    };
    // GH #117 sweep: every argument evaluates before any source copies (a
    // later argument that writes an earlier source is seen, as in Node).
    const bound = evaluateArgsFirst(
      L,
      [
        L.lowerExprExpecting(call.arguments[0]!, targetIr),
        ...plans.map((p, i) => L.lowerExprExpecting(call.arguments[i + 1]!, { kind: "record", shapeId: p.fromId })),
      ],
      loc,
    );
    // A missing target throws here, before any source is read.
    let acc = undefToObjectGuard(L, bound.values[0]!, loc);
    for (let i = 0; i < plans.length; i++) {
      acc = { kind: "call", callee: helperFor(plans[i]!), args: [acc, bound.values[i + 1]!], type: targetIr, loc };
    }
    return afterArgs(bound.stmts, acc, loc);
  }
