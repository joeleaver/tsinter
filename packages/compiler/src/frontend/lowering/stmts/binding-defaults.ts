/* The values a binding-pattern element binds: defaults (applied on the
 * undefined arm), array positions, tuple tails and object rests. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { absentFamilyFields, copyFamilyKeys, testedRead } from "../record-families.js";
import { noteRest } from "../carried-copies.js";
import { noteRecordRest } from "../class-rest.js";
import { copyAddedKeys, refuseAddedKeyRest } from "../rest-keys.js";
import { orderNoteCopy } from "../record-order/copies.js";
import { BOOL, DYN, F64, IrExpr, IrRecordShape, IrStmt, IrType, UNDEFINED_T, accessorSlotProp, shapeFieldCopy, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { bindOnce } from "../exprs/operands.js";
import { phantomRead } from "../exprs/phantom-read.js";
import { asDynOperand } from "../exprs/unary.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { patternBindingType, patternKeyNameOf } from "./destructure-common.js";

/** `x = dflt` on a pattern position whose source value always EXISTS
   * (tuple positions, record fields): JS evaluates the default exactly
   * when the value is undefined — lazily, so earlier elements' bindings
   * are referenceable and a default on a value that can never be undefined
   * is dead code that never evaluates (both JS's rules; null never
   * triggers a default). The binding's own type receives the value —
   * identifier bindings and nested patterns alike (the caller's
   * bindPatternTarget recurses through the latter). */
  export function applyBindingDefault(L: Lowerer, el: ts.BindingElement, value: IrExpr, out: IrStmt[]): IrExpr {
    const name = el.name!; // callers skip nameless elisions
    const how = undefinedIn(L, value);
    if (how === "never") return value; // dead default
    // A slot's value under a NESTED pattern keeps the slot's own type (the
    // pattern's implied type is no storage for it); a dynamic value keeps
    // its tier.
    if (how === "dynamic" || (how === "slot" && !ts.isIdentifier(name))) {
      return undefArmDefault(L, el, el.initializer!, value, value.type, out);
    }
    const bodyT = patternBindingType(L, name);
    if (!bodyT || bodyT.kind === "void") L.badType(name, L.typeOf(name));
    return undefArmDefault(L, el, el.initializer!, value, bodyT, out);
  }

/** How a value of this static type can be undefined at run time — the one
   * question a default asks. "always": the undefined type itself; "arm": a
   * union's undefined arm; "dynamic": an `unknown`/`any` slot, which holds
   * its tier's undefined (GH #644 — it has no arm to look for, yet any read
   * of it may answer undefined); "slot": a plain type on the WasmGC lanes
   * whose slot may hold undefined (SEMANTICS.md S119); "never" otherwise. */
  function undefinedIn(L: Lowerer, value: IrExpr): "always" | "arm" | "dynamic" | "slot" | "never" {
    const t = value.type;
    if (t.kind === "undefinedT") return "always";
    if (t.kind === "dyn" || t.kind === "jsval") return "dynamic";
    if (t.kind === "union" && L.armTag(t.unionId, UNDEFINED_T) >= 0) return "arm";
    return mayHoldSlotUndef(value) ? "slot" : "never";
  }

/** The undefined test of a value on the dynamic tier (`unknown`, `any`). */
  export function dynUndefinedTest(value: IrExpr): IrExpr {
    return { kind: "dynTest", test: "undefined", value: asDynOperand(value), type: BOOL, loc: value.loc };
  }

/** The default core: `init` fills `value` where it holds undefined, a
   * present value narrows, re-tags or converts into `bodyT` (a dynamic
   * value stays on its tier: the caller's coercion takes it on). Shared by
   * pattern elements, destructuring assignment, and the array-position
   * bounds machinery. `value` is read twice, so a read with an effect
   * reaches here through a temp. `out` is the statement list the pattern
   * lowers into (a default that suspends runs there). */
  export function undefArmDefault(L: Lowerer, blame: ts.Node, init: ts.Expression, value: IrExpr, bodyT: IrType, out: IrStmt[]): IrExpr {
    const read = phantomRead(L, value, blame, () => L.withUndefinedArmOf(bodyT));
    return settleDefault(L, init, undefArmValue(L, blame, init, read, bodyT), out);
  }

/** A default's conditional as the pattern uses it. A default that awaits
   * or yields cannot suspend inside a conditional expression (the state
   * machine linearizes statements), so the choice moves ahead of the
   * element's binding as an `if` filling a hidden local. */
  function settleDefault(L: Lowerer, init: ts.Expression, picked: IrExpr, out: IrStmt[]): IrExpr {
    if (picked.kind !== "ternary" || !suspends(init)) return picked;
    const { loc, type } = picked;
    const local = L.declareHiddenMutableLocal("%dflt", type);
    const set = (value: IrExpr): IrStmt => ({ kind: "assign", localId: local.id, value, loc });
    out.push({ kind: "varDecl", localId: local.id, init: null, loc });
    out.push({ kind: "if", cond: picked.cond, then: [set(picked.then)], else_: [set(picked.else_)], loc });
    return { kind: "varRef", localId: local.id, type, loc };
  }

/** Does evaluating this expression await or yield in the function holding
   * it? */
  function suspends(e: ts.Expression): boolean {
    let found = false;
    ts.walkPreorder(e, (n) => {
      if (ts.isFunctionLike(n)) return "skip";
      if (!ts.isAwaitExpression(n) && !ts.isYieldExpression(n)) return undefined;
      found = true;
      return "stop";
    });
    return found;
  }

  function undefArmValue(L: Lowerer, blame: ts.Node, init: ts.Expression, value: IrExpr, bodyT: IrType): IrExpr {
    const fieldType = value.type;
    const loc = value.loc;
    const how = undefinedIn(L, value);
    if (how === "never") return value; // dead default
    if (how === "always") return L.lowerExprExpecting(init, bodyT);
    if (how === "dynamic") {
      const dflt = L.coerceInto(init, L.lowerExprExpecting(init, fieldType), fieldType);
      return { kind: "ternary", cond: dynUndefinedTest(value), then: dflt, else_: value, type: fieldType, loc };
    }
    if (how === "slot") {
      return bindOnce(L, value, loc, (read) => ({
        kind: "ternary",
        cond: isUndefExpr(read, false, loc),
        then: L.coerceInto(init, L.lowerExprExpecting(init, bodyT), bodyT),
        else_: L.coerceInto(blame, read, bodyT),
        type: bodyT,
        loc,
      }));
    }
    if (fieldType.kind !== "union") throw new Error(`lowerer bug: an undefined arm on '${fieldType.kind}'`);
    // Unit U: isUndef also sees the reserved-tag undefined (an array hole).
    const isUndef: IrExpr = { kind: "isUndef", operand: value, type: BOOL, loc };
    if (typeEquals(bodyT, fieldType)) {
      // The default may ITSELF be undefined-armed: the binding keeps the
      // full union, present values pass through unchanged.
      const dflt = L.lowerExprExpecting(init, bodyT);
      return { kind: "ternary", cond: isUndef, then: dflt, else_: value, type: bodyT, loc };
    }
    let present: IrExpr | null = null;
    if (bodyT.kind === "union") {
      const retag = L.unionRetagHelper(fieldType.unionId, bodyT.unionId, loc);
      if (retag) present = { kind: "call", callee: retag, args: [value], type: bodyT, loc };
    } else if (bodyT.kind === "dyn" || bodyT.kind === "jsval") {
      // An `unknown`/`any` binding holds every arm.
      present = L.coerceInto(blame, value, bodyT);
    } else {
      // Single-arm binding: sound only when the field is exactly
      // `bodyT | undefined` — a wider field keeps the fence (a narrow
      // would misread a stranded arm).
      const def = L.unions.get(fieldType.unionId);
      const tag = L.armTag(fieldType.unionId, bodyT);
      if (def && def.arms.length === 2 && tag >= 0) {
        present = testedRead(L, { kind: "unionNarrow", unionId: fieldType.unionId, tag, value, type: bodyT, loc });
      }
    }
    if (!present) {
      L.unsupported(
        "SC1031",
        blame,
        `defaults binding '${L.fmt(fieldType)}' fields as '${L.fmt(bodyT)}'`,
      );
    }
    const dflt = L.coerceInto(init, L.lowerExprExpecting(init, bodyT), bodyT);
    return { kind: "ternary", cond: isUndef, then: dflt, else_: present, type: bodyT, loc };
  }

/** `[a = dflt]` over an ARRAY source: the default fires when the position
   * is past the end OR holds undefined (JS's one rule — both spell the
   * read as undefined there), so the defaulted read carries a bounds test
   * where the plain read would trap (the array divergence's carve-out).
   * Elements with an undefined arm land in a hidden temp first (in-bounds
   * undefined and past-the-end collapse to the same arm), then the
   * ordinary undefined-arm default applies. */
  export function arrayPositionDefault(L: Lowerer, el: ts.BindingElement, read: IrExpr,
    srcRef: () => IrExpr,
    index: number,
    elemT: IrType,
    out: IrStmt[],): IrExpr {
    const name = el.name!; // callers skip nameless elisions
    const bodyT = patternBindingType(L, name);
    if (!bodyT || bodyT.kind === "void") L.badType(name, L.typeOf(name));
    return arrayPositionDefaultValue(L, name, el.initializer!, read, srcRef, index, elemT, bodyT, out);
  }

/** The array-position default core (the bounds test + undefined-arm
   * machinery), shared with destructuring ASSIGNMENT, whose target type
   * arrives from the existing binding instead of the checker. */
  export function arrayPositionDefaultValue(L: Lowerer, blame: ts.Node, init: ts.Expression, read: IrExpr,
    srcRef: () => IrExpr,
    index: number,
    elemT: IrType,
    bodyT: IrType,
    out: IrStmt[],): IrExpr {
    const loc = read.loc;
    // The undefined-only element (a declared-empty-tuple source riding the
    // array representation): every read is undefined — the default IS the
    // binding.
    if (elemT.kind === "undefinedT") {
      return L.lowerExprExpecting(init, bodyT);
    }
    const source = srcRef();
    const length: IrExpr = source.type.kind === "bytes"
      ? {
          kind: "bytesIntrinsic",
          method: "length",
          receiver: source,
          args: [],
          type: F64,
          loc,
        }
      : {
          kind: "arrIntrinsic",
          method: "length",
          receiver: source,
          args: [],
          type: F64,
          loc,
        };
    const inRange: IrExpr = {
      kind: "bin",
      op: "<",
      left: { kind: "numLit", value: index, type: F64, loc },
      right: length,
      type: BOOL,
      loc,
    };
    const undefTag = elemT.kind === "union" ? L.armTag(elemT.unionId, UNDEFINED_T) : -1;
    if (elemT.kind === "union" && undefTag >= 0) {
      const wrapped = L.wrappedUndefined(elemT, loc);
      if (!wrapped) L.badType(blame, L.typeOf(blame)); // defensive: the arm was just found
      const tmp = L.declareHiddenLocal("%delem", elemT);
      out.push({
        kind: "varDecl",
        localId: tmp.id,
        init: { kind: "ternary", cond: inRange, then: read, else_: wrapped, type: elemT, loc },
        loc,
      });
      return undefArmDefault(L, blame, init, { kind: "varRef", localId: tmp.id, type: elemT, loc }, bodyT, out);
    }
    // An `unknown`/`any` element: in bounds it may hold undefined, past the
    // end it reads undefined, and the default fires for both (GH #644).
    if (elemT.kind === "dyn" || elemT.kind === "jsval") {
      const tmp = L.declareHiddenLocal("%delem", elemT);
      const absent: IrExpr = elemT.kind === "dyn" ? dynUndefinedExpr(loc) : { kind: "jsOp", op: "undefLit", args: [], type: elemT, loc };
      out.push({ kind: "varDecl", localId: tmp.id, init: { kind: "ternary", cond: inRange, then: read, else_: absent, type: elemT, loc }, loc });
      return undefArmDefault(L, blame, init, { kind: "varRef", localId: tmp.id, type: elemT, loc }, bodyT, out);
    }
    // Unit U (SEMANTICS.md S119): on the WasmGC lanes an in-bounds
    // plain-typed element can still hold undefined (a regex row's
    // nonparticipating capture, a hole's gap) — the default fires for it
    // too, as in JS.
    if (mayHoldSlotUndef(read)) {
      const tmp = L.declareHiddenLocal("%delem", elemT);
      out.push({
        kind: "varDecl",
        localId: tmp.id,
        init: { kind: "ternary", cond: inRange, then: read, else_: { kind: "slotUndef", type: elemT, loc }, type: elemT, loc },
        loc,
      });
      const v: IrExpr = { kind: "varRef", localId: tmp.id, type: elemT, loc };
      return settleDefault(L, init, {
        kind: "ternary",
        cond: { kind: "isUndef", operand: v, type: BOOL, loc },
        then: L.lowerExprExpecting(init, bodyT),
        else_: L.coerceInto(blame, v, bodyT),
        type: bodyT,
        loc,
      }, out);
    }
    // No undefined arm in bounds: the default fires exactly past the end.
    return settleDefault(L, init, {
      kind: "ternary",
      cond: inRange,
      then: L.coerceInto(blame, read, bodyT),
      else_: L.lowerExprExpecting(init, bodyT),
      type: bodyT,
      loc,
    }, out);
  }

/** The fresh tail for `[head, ...rest]` over a TUPLE source, packed under
   * the checker's own rest type: an ARRAY of the remaining positions (each
   * read coercing into the element type) or a tuple RECORD when the
   * positions stay heterogeneous. Both are fresh copies — exactly JS's
   * surplus packing, which builds a new array. */
  export function tupleRestValue(L: Lowerer, el: ts.BindingElement,
    srcRef: () => IrExpr,
    srcType: IrType & { kind: "record" },
    shape: { fields: readonly { name: string; type: IrType }[] },
    from: number,): IrExpr {
    if (el.initializer) {
      L.unsupported("SC1031", el, "defaults on rest elements"); // tsc rejects; defensive
    }
    const restT = patternBindingType(L, el.name!); // callers skip nameless elisions
    return tupleTailValue(L, el, srcRef, srcType, shape, from, restT);
  }

/** The tuple-tail packing core, shared with destructuring ASSIGNMENT
   * (whose rest type arrives from the existing binding). */
  export function tupleTailValue(L: Lowerer, blame: ts.Node,
    srcRef: () => IrExpr,
    srcType: IrType & { kind: "record" },
    shape: { fields: readonly { name: string; type: IrType }[] },
    from: number,
    restT: IrType | null,): IrExpr {
    const loc = locOf(blame);
    const reads: IrExpr[] = [];
    for (let j = from; j < shape.fields.length; j++) {
      const field = shape.fields.find((f) => f.name === String(j));
      if (!field) break; // defensive: tuple shapes are densely positional
      reads.push({ kind: "recordGet", obj: srcRef(), shapeId: srcType.shapeId, field: field.name, type: field.type, loc });
    }
    if (restT?.kind === "array") {
      return {
        kind: "arrayLit",
        elems: reads.map((r) => L.coerceInto(blame, r, restT.elem)),
        type: restT,
        loc,
      };
    }
    if (restT?.kind === "record") {
      const restShape = L.shapes.get(restT.shapeId);
      if (restShape?.tuple && restShape.fields.length === reads.length) {
        return {
          kind: "recordLit",
          fields: reads.map((r, j) => {
            const f = restShape.fields.find((x) => x.name === String(j))!;
            return { name: f.name, value: L.coerceInto(blame, r, f.type) };
          }),
          type: restT,
          loc,
        };
      }
    }
    L.unsupported(
      "SC1031",
      blame,
      restT
        ? `rest elements packing this tuple's tail as '${L.fmt(restT)}'`
        : "rest elements whose packed type has no static mapping",
    );
  }

/** The keys the other elements of `el`'s pattern take, and whether one is
   * computed. */
  function takenBeside(el: ts.BindingElement): { consumed: Set<string>; computedSibling: boolean } {
    const consumed = new Set<string>();
    let computedSibling = false;
    if (ts.isObjectBindingPattern(el.parent)) {
      for (const sib of el.parent.elements) {
        if (sib === el || sib.dotDotDotToken) continue;
        const key = sib.propertyName ?? sib.name;
        if (key && ts.isComputedPropertyName(key)) computedSibling = true;
        else if (key && (ts.isIdentifier(key) || ts.isStringLiteral(key) || ts.isNumericLiteral(key))) consumed.add(key.text);
      }
    }
    return { consumed, computedSibling };
  }

  /** The same keys where the source is a record of a family: a computed one
   * by the name it folds to (one that folds to none has been refused). */
  function namesBeside(L: Lowerer, el: ts.BindingElement): Set<string> {
    const siblings = ts.isObjectBindingPattern(el.parent) ? el.parent.elements.filter((s) => s.dotDotDotToken === undefined && s.name !== undefined) : [];
    return new Set(siblings.flatMap((s) => patternKeyNameOf(L, (s.propertyName ?? s.name) as ts.PropertyName) ?? []));
  }

  /** The fresh record for `{ a, ...rest }` over a RECORD source: the
   * checker's rest type names exactly the unconsumed fields, and each
   * copies out of the source at destructure time (JS's CopyDataProperties
   * is a fresh object of copied values too, so mutations through the rest
   * binding never reach the source). A member a get accessor satisfies on
   * the source (a dual member, dual-pass.ts) copies its VALUE: the read
   * goes through the getter, and the rest's own accessor slots stay
   * empty, so the rest holds plain data as Node's copy does.
   * Index-signature rest types keep a named fence: their entries would
   * need overflow packing, not field reads. */
  export function objectRestValue(L: Lowerer, el: ts.BindingElement,
    srcRef: () => IrExpr,
    srcType: IrType & { kind: "record" },
    shape: IrRecordShape,): IrExpr {
    const loc = locOf(el);
    const restT = patternBindingType(L, el.name!); // callers skip nameless elisions
    // A DYN rest type is the top-type spelling (`const { ...rest } = src`
    // where the checker's rest type is `{}` — every field consumed, or the
    // empty-source `const { ...empty } = {}`): CopyDataProperties still
    // builds a fresh object of the UNCONSUMED fields, so pack them as the
    // record they are and ride the ordinary record→dyn conversion into the
    // binding. Computed sibling keys would make the consumed set a runtime
    // fact, and reserved accessor slots are closures, not data — both fence.
    if (restT?.kind === "dyn") {
      const { consumed, computedSibling } = takenBeside(el);
      const rem = shape.fields.filter((f) => !consumed.has(f.name));
      if (computedSibling || shape.indexValue || rem.some((f) => f.name.startsWith("%"))) {
        L.unsupported(
          "SC1031",
          el,
          computedSibling
            ? "rest bindings beside computed keys (the consumed set is a runtime fact)"
            : "rest bindings over index-signature or accessor shapes (the entries would need overflow packing)",
        );
      }
      // (Added keys, GH #307, keep their source's order.)
      // (So do those of a record of a family, S179: one may hold undefined.)
      const added = shape.family === true || rem.some((f) => f.added === true);
      const order = added ? shape.declaredOrder?.filter((n) => rem.some((f) => f.name === n)) : undefined;
      const packedT: IrType & { kind: "record" } = { kind: "record", shapeId: L.shapes.intern(rem.map((f) => shapeFieldCopy(f)), false, undefined, order) };
      const plain: IrExpr = {
        kind: "recordLit",
        fields: rem.map((f) => ({
          name: f.name,
          value: { kind: "recordGet", obj: srcRef(), shapeId: srcType.shapeId, field: f.name, spreadCopy: true, type: f.type, loc } as IrExpr,
        })),
        type: packedT,
        loc,
      };
      if (L.carry !== null) noteRest(L, L.carry, plain, srcRef(), srcType.shapeId, consumed.size > 0);
      const packed = added ? orderNoteCopy(L, plain, packedT.shapeId, srcRef(), srcType.shapeId, loc) : plain;
      const rest = L.coerceInto(el, packed, DYN);
      return noteRecordRest(L, rest, srcType);
    }
    if (restT?.kind !== "record") {
      L.unsupported(
        "SC1031",
        el,
        restT
          ? `rest bindings packing the remaining fields as '${L.fmt(restT)}' (only plain record types pack)`
          : "rest bindings whose packed type has no static mapping (only plain record types pack)",
      );
    }
    const restShape = L.shapes.get(restT.shapeId);
    if (!restShape) throw new Error(`lowerer bug: rest binding over unknown shape ${restT.shapeId}`);
    if (restShape.indexValue || shape.indexValue) {
      L.unsupported("SC1031", el, "rest bindings over index-signature shapes (the undeclared entries would need overflow packing)");
    }
    copyAddedKeys(L, srcType, restT);
    const family = shape.family === true;
    // The rest's shape may have a slot for an added key (GH #307) that this
    // pattern takes: it stays absent here.
    const { consumed: taken, computedSibling } = family ? { consumed: namesBeside(L, el), computedSibling: false } : takenBeside(el);
    copyFamilyKeys(L, srcType, restT, taken);
    const hidden = restShape.fields.filter((f) => f.added === true && shape.fields.some((s) => s.name === f.name));
    if (hidden.length > 0 && computedSibling) refuseAddedKeyRest(L, el);
    const absent = absentFamilyFields(L, restT.shapeId, new Set(shape.fields.map((f) => f.name).filter((n) => !taken.has(n))), loc);
    const fields = restShape.fields.filter((f) => (f.added !== true || (hidden.includes(f) && !taken.has(f.name))) && !absent.some((a) => a.name === f.name)).map((f) => {
      if (accessorSlotProp(f.name) !== null) return { name: f.name, value: { kind: "slotUndef", type: f.type, loc } satisfies IrExpr };
      const srcField = shape.fields.find((s) => s.name === f.name);
      if (!srcField) {
        L.unsupported("SC1031", el, `the rest field '${f.name}' the source's shape does not carry`);
      }
      const read: IrExpr = { kind: "recordGet", obj: srcRef(), shapeId: srcType.shapeId, field: srcField.name, spreadCopy: true, type: srcField.type, loc };
      return { name: f.name, value: L.coerceInto(el, read, f.type) };
    });
    // GH #132: the rest object takes the source's remaining keys in the
    // source's own order.
    const rest: IrExpr = { kind: "recordLit", fields: [...fields, ...absent], type: restT, loc };
    if (L.carry !== null) noteRest(L, L.carry, rest, srcRef(), srcType.shapeId, taken.size > 0);
    return orderNoteCopy(L, rest, restT.shapeId, srcRef(), srcType.shapeId, loc, taken);
  }
