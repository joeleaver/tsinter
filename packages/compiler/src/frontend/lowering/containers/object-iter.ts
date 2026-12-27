/* Object.keys, values and entries over an index-signature record. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { testedRead } from "../record-families.js";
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
  arrayOf,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { orderedShape } from "../record-order/shape.js";
import { noteUndecided } from "../record-order/undecided.js";
import { undefToObjectGuard } from "../exprs/undef-guards.js";
import { plainFieldPresent } from "../exprs/holes.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";

/** `Object.keys/values/entries` over an INDEX-SIGNATURE (overflow-carrying)
   * record shape: declared fields answer first from the compile-time field
   * list (declaration order, undefined-valued fields skipped — exactly the
   * fixed-shape lowering and Node's missing-key behavior: an unset optional
   * never entered the object), then the overflow map's live
   * keys in JS OWN-KEY order (canonical array indices ascending, then
   * insertion order — recordOvfKeys). For a PURE index-signature shape
   * (Record<string, T> — no declared fields, the typical CLI config patterns) the
   * result order is Node-exact; hybrids inherit the documented
   * declared-then-overflow divergence. Values surface as the checker's
   * result element type: identity, an arm-into-union wrap, or (dyn
   * results) the dyn conversion — recordKeyGet's own surfacing rules for
   * the overflow, mirrored statically for declared fields. */
  export function lowerObjectIterOverIndexShape(L: Lowerer, call: ts.CallExpression,
    member: "keys" | "values" | "entries",
    argIr: IrType & { kind: "record" },
    shape: IrRecordShape,): IrExpr {
    const resultT = L.irTypeOf(call);
    if (resultT.kind !== "array") L.badType(call, L.typeOf(call)); // defensive
    return objectIterOverIndexShape(L, call, member, argIr, shape, undefToObjectGuard(L, L.lowerExpr(call.arguments[0]!), locOf(call)), resultT, locOf(call));
  }

  /** The construction core, receiver/result pre-resolved — `node` anchors
   * the fences. for-in reuses the "keys" arm directly (it iterates exactly
   * the keys Object.keys answers; same intern key, one helper). */
  export function objectIterOverIndexShape(L: Lowerer, node: ts.Node,
    member: "keys" | "values" | "entries",
    argIr: IrType & { kind: "record" },
    shape: IrRecordShape,
    receiver: IrExpr,
    resultT: IrType & { kind: "array" },
    loc: SrcLoc,): IrExpr {
    const iv = shape.indexValue!;

    // The result-element type values flow into (string for keys, the
    // checker's element for values, the [string, V] tuple's "1" for
    // entries).
    let valueT: IrType | null = null;
    let tupleT: (IrType & { kind: "record" }) | null = null;
    if (member === "values") valueT = resultT.elem;
    if (member === "entries") {
      if (resultT.elem.kind !== "record") L.badType(node, L.typeOf(node as ts.Expression));
      tupleT = resultT.elem;
      const tupleShape = L.shapes.get(resultT.elem.shapeId);
      if (!tupleShape?.tuple || tupleShape.fields.length !== 2) L.badType(node, L.typeOf(node as ts.Expression));
      valueT = tupleShape.fields.find((f) => f.name === "1")!.type;
    }

    // JS lists integer-like OWN keys first regardless of where they live;
    // the declared-then-overflow order can only honor that when no
    // DECLARED field name is integer-like (the overflow walk handles its
    // own). Shapes that mix one in keep a fence, not a silent reorder.
    const arrayIndexRe = /^(0|[1-9][0-9]{0,9})$/;
    if (shape.fields.some((f) => arrayIndexRe.test(f.name) && Number(f.name) <= 4294967294)) {
      L.unsupported(
        "SC1090",
        node,
        `Object.${member} over '${L.fmt(argIr)}' (a declared field name is integer-like — JS orders integer keys first, across declared and overflow keys)`,
      );
    }
    // The overflow value must surface as the element type (identity, an
    // arm of a union element, or a dyn element over a dyn signature).
    if (valueT) {
      const ivSurfaces =
        typeEquals(iv, valueT) ||
        (valueT.kind === "union" && L.armTag(valueT.unionId, iv) >= 0) ||
        (valueT.kind === "dyn" && iv.kind === "dyn");
      if (!ivSurfaces) {
        L.unsupported(
          "SC1090",
          node,
          `Object.${member} over '${L.fmt(argIr)}' (the index signature's '${L.fmt(iv)}' value cannot flow into the '${L.fmt(valueT)}' result element)`,
        );
      }
    }

    const key = `obj.${member}:ovf:${argIr.shapeId}:${typeKey(resultT)}`;
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = `%obj.${member}.${L.arrHofHelpers.size}`;
      const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
      const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
      const outRef = ref("out.0", resultT);
      const rRef = ref("r.0", argIr);
      const push = (value: IrExpr): IrStmt => ({
        kind: "exprStmt",
        expr: { kind: "arrIntrinsic", method: "push", receiver: outRef, args: [value], type: F64, loc },
        loc,
      });
      const body: IrStmt[] = [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: resultT, loc }, loc },
      ];
      // GH #227: the declared walk (the fast path's), each field's unguarded
      // push (an ordered record's own order decides presence), merged with
      // the added keys below.
      const outerBody = body;
      const declared: IrStmt[] = [];
      const eachOf = new Map<string, IrStmt[]>();

      // Declared fields, in declaration order. Undefined-valued fields
      // skip at runtime (the unset-optional convention); values surface
      // into the element type or the site fences with the field named.
      const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
      for (const name of order) {
        const f = shape.fields.find((x) => x.name === name)!;
        const raw: IrExpr = { kind: "recordGet", obj: rRef, shapeId: argIr.shapeId, field: f.name, type: f.type, loc };
        const utag = f.type.kind === "union" ? L.armTag(f.type.unionId, UNDEFINED_T) : -1;
        // The pushed value per member; null when the field cannot surface.
        // `narrows` records that it was narrowed past the undefined arm.
        let narrows = false;
        const surfaced = (): IrExpr | null => {
          if (!valueT) return null;
          if (typeEquals(f.type, valueT)) return raw;
          if (valueT.kind === "dyn") {
            return L.dynConvertible(f.type) ? { kind: "dynFrom", value: raw, type: DYN, loc } : null;
          }
          if (valueT.kind === "union") {
            const tag = L.armTag(valueT.unionId, f.type);
            if (tag >= 0) return { kind: "unionWrap", unionId: valueT.unionId, tag, value: raw, type: valueT, loc };
            // An undefined-armed field union whose ONE other arm is an
            // element arm: narrow (the undefined case is guard-skipped),
            // then wrap.
            if (utag >= 0 && f.type.kind === "union") {
              const others = (L.unions.get(f.type.unionId)?.arms ?? []).filter((a) => a.kind !== "undefinedT");
              if (others.length === 1) {
                const otherTag = L.armTag(valueT.unionId, others[0]!);
                const narrowTag = L.armTag(f.type.unionId, others[0]!);
                if (otherTag >= 0 && narrowTag >= 0) {
                  const other = others[0]!;
                  // A UNIT other arm pushes the unit LITERAL (undefined
                  // was filtered above, so the unit is null; units carry
                  // no payload and narrowing to a unit arm is malformed
                  // IR) — the fixed-shape helper's rule exactly.
                  const narrowed: IrExpr = isUnitType(other)
                    ? { kind: "unitLit", unit: "null", type: other, loc }
                    : testedRead(L, { kind: "unionNarrow", unionId: f.type.unionId, tag: narrowTag, value: raw, type: other, loc });
                  narrows = true;
                  return { kind: "unionWrap", unionId: valueT.unionId, tag: otherTag, value: narrowed, type: valueT, loc };
                }
              }
            }
          }
          return null;
        };
        let pushed: IrExpr;
        if (member === "keys") {
          pushed = { kind: "strLit", value: f.name, type: STRING, loc };
        } else {
          const s = surfaced();
          if (!s) {
            L.unsupported(
              "SC1090",
              node,
              `Object.${member} over '${L.fmt(argIr)}' (field '${f.name}' of type '${L.fmt(f.type)}' cannot flow into the '${L.fmt(valueT!)}' result element — read the fields directly)`,
            );
          }
          pushed =
            member === "values"
              ? s
              : {
                  kind: "recordLit",
                  fields: [
                    { name: "0", value: { kind: "strLit", value: f.name, type: STRING, loc } },
                    { name: "1", value: s },
                  ],
                  type: tupleT!,
                  loc,
                };
        }
        // Board #178: an OPTIONAL field holding undefined is no own key; a
        // required one is. A push that carries the raw value answers that
        // through the marked guard; one narrowed past undefined keeps the
        // guard and pushes undefined in the required-field else branch.
        let guard: IrExpr | null = null;
        let elseUndef: IrStmt[] | null = null;
        if (utag >= 0 && f.type.kind === "union") {
          guard = { kind: "unionIsTag", unionId: f.type.unionId, tag: utag, negated: true, value: raw, type: BOOL, loc };
          if (!narrows) {
            guard = L.markPresence(guard, argIr.shapeId, f.name);
          } else if (valueT && valueT.kind === "union" && L.armTag(valueT.unionId, UNDEFINED_T) >= 0) {
            const undefElem = L.coerceToExpected({ kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc }, valueT);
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
            elseUndef = [{ kind: "if", cond: L.requiredFieldFlag(argIr.shapeId, f.name, loc), then: [push(undefPushed)], else_: null, loc }];
          }
        }
        if (guard === null) guard = plainFieldPresent(raw, loc);
        declared.push(guard !== null ? { kind: "if", cond: guard, then: [push(pushed)], else_: elseUndef, loc } : push(pushed));
        // Off the fast path the field is an own key whatever it holds: a
        // narrowed push still needs its undefined answer.
        eachOf.set(f.name, narrows && guard !== null
          ? [{ kind: "if", cond: guard, then: [push(pushed)], else_: elseUndef ?? [], loc }]
          : [push(pushed)]);
      }

      // The overflow walk: a fresh key snapshot in JS own-key order, each
      // value read back through the overflow-only keyed read (declared
      // names never live in the overflow map).
      const ksT = arrayOf(STRING);
      const ksRef = ref("ks.0", ksT);
      const kRef = ref("k.0", STRING);
      const readValue: IrExpr | null = valueT
        ? { kind: "recordKeyGet", obj: rRef, shapeId: argIr.shapeId, key: kRef, overflowOnly: true, type: valueT, loc }
        : null;
      const loopPushed: IrExpr =
        member === "keys"
          ? kRef
          : member === "values"
            ? readValue!
            : {
                kind: "recordLit",
                fields: [
                  { name: "0", value: kRef },
                  { name: "1", value: readValue! },
                ],
                type: tupleT!,
                loc,
              };
      const pushedFor = (k: IrExpr): IrExpr => {
        const rv: IrExpr | null = valueT ? { kind: "recordKeyGet", obj: rRef, shapeId: argIr.shapeId, key: k, overflowOnly: true, type: valueT, loc } : null;
        return member === "keys" ? k : member === "values" ? rv! : { kind: "recordLit", fields: [{ name: "0", value: k }, { name: "1", value: rv! }], type: tupleT!, loc };
      };
      const ordLocals: IrLocal[] = [];
      noteUndecided(L, argIr.shapeId, null, loc);
      if (orderedShape(L, argIr.shapeId) !== null) {
        outerBody.push(...orderedFieldStmts(L, rRef, argIr.shapeId, declared, (f) => eachOf.get(f.name) ?? [], (name, type) => {
          const id = `${name.slice(1)}.0`;
          ordLocals.push({ id, name: name.slice(1), type, mutable: true });
          return id;
        }, loc, (k) => [push(pushedFor(k))]), { kind: "return", value: outRef, loc });
      } else outerBody.push(...declared);
      if (orderedShape(L, argIr.shapeId) === null) body.push(
        { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: rRef, shapeId: argIr.shapeId, type: ksT, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: {
            kind: "bin",
            op: "<",
            left: ref("i.0", F64),
            right: { kind: "arrIntrinsic", method: "length", receiver: ksRef, args: [], type: F64, loc },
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
            { kind: "varDecl", localId: "k.0", init: { kind: "arrayGet", arr: ksRef, index: ref("i.0", F64), type: STRING, loc }, loc },
            push(loopPushed),
          ],
          loc,
        },
        { kind: "return", value: outRef, loc },
      );
      L.arrHofHelpers.set(key, helper);
      L.liftedFns.push({
        name: helper,
        params: [{ localId: "r.0", name: "r", type: argIr }],
        returnType: resultT,
        locals: [
          { id: "r.0", name: "r", type: argIr, mutable: true },
          { id: "out.0", name: "out", type: resultT, mutable: false },
          { id: "ks.0", name: "ks", type: ksT, mutable: false },
          { id: "i.0", name: "i", type: F64, mutable: true },
          { id: "k.0", name: "k", type: STRING, mutable: false },
          ...ordLocals,
        ],
        body,
        loc,
      });
    }
    return { kind: "call", callee: helper, args: [receiver], type: resultT, loc };
  }
