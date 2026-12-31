/* checkExpr segment: records, dynamic values, caught values, unions and intrinsics. */
import {
  type IrExpr,
  type IrType,
  canConvertToDyn,
  DYN,
  isUnitType,
  keyedReadRecv,
  STRING,
  typeEquals,
  typeKey,
} from "../nodes.js";
import { keyedReadSurface } from "../keyed-read-surface.js";
import { litHolesProblem } from "../lit-holes.js";
import type { CheckCx } from "./context.js";

/** checkExpr's records, dynamic values, caught values, unions and
 * intrinsics (recordLit … intrinsic). */
export function checkRecordDynUnionExprs(cx: CheckCx, e: IrExpr): void {
  const { classes, records, unions, undefSlots, err, hierarchy, expectType, checkExpr } = cx;
  switch (e.kind) {
      case "recordLit": {
        if (e.type.kind !== "record") {
          err(`recordLit must be record-typed, got ${e.type.kind}`, e.loc);
          break;
        }
        const shape = records.get(e.type.shapeId);
        if (!shape) {
          err(`recordLit of undeclared shape "${e.type.shapeId}"`, e.loc);
          break;
        }
        const want = new Map(shape.fields.map((f) => [f.name, f.type]));
        const seen = new Set<string>();
        for (const f of e.fields) {
          checkExpr(f.value);
          if (seen.has(f.name)) err(`recordLit initializes field "${f.name}" twice`, e.loc);
          seen.add(f.name);
          if (f.drop) {
            // A mapping-dropped field (the PromiseSettledResult honest
            // subset): evaluated, never stored — it must NOT name a
            // declared field (that would silently drop a real store),
            // and its value may be any type, void included.
            if (f.overflow) err(`recordLit drop entry "${f.name}" flagged overflow too`, e.loc);
            if (want.has(f.name)) {
              err(`recordLit drop entry "${f.name}" shadows a declared field of shape ${shape.id}`, e.loc);
            }
            continue;
          }
          if (f.overflow) {
            // Overflow entries exist only on index-signature shapes, name
            // no declared field, and carry the index-value type exactly
            // (the frontend converts/coerces before constructing).
            if (!shape.indexValue) {
              err(`recordLit overflow entry "${f.name}" on non-index-signature shape ${shape.id}`, e.loc);
            } else if (want.has(f.name)) {
              err(`recordLit overflow entry "${f.name}" shadows a declared field`, e.loc);
            } else {
              expectType(f.value, shape.indexValue, `recordLit overflow entry "${f.name}"`);
            }
            continue;
          }
          const ft = want.get(f.name);
          if (!ft) err(`shape ${shape.id} has no field "${f.name}"`, e.loc);
          else expectType(f.value, ft, `recordLit field "${f.name}"`);
        }
        if (e.fields.filter((f) => !f.overflow && !f.drop).length !== shape.fields.length) {
          err(`recordLit does not initialize every field of shape ${shape.id}`, e.loc);
        }
        break;
      }
      case "tupleLength":
      case "tupleCheck": {
        checkExpr(e.tuple);
        const shape = e.tuple.type.kind === "record" ? records.get(e.tuple.type.shapeId) : undefined;
        if (shape?.opens === undefined) err(`${e.kind} of a type that is not an opening tuple`, e.loc);
        else if (e.kind === "tupleLength" && (e.arity ?? e.dropped) !== undefined) err("tupleLength that was not settled", e.loc);
        else expectType(e, e.kind === "tupleLength" ? { kind: "f64" } : e.tuple.type, `${e.kind} result`);
        break;
      }
      case "lengthHeld":
        err("lengthHeld outside the lowering", e.loc);
        break;
      case "tupleOpen": {
        // The one way a tuple becomes an array: its own element type's.
        checkExpr(e.tuple);
        const shape = e.tuple.type.kind === "record" ? records.get(e.tuple.type.shapeId) : undefined;
        if (shape?.opens === undefined) err("tupleOpen of a type that is not an opening tuple", e.loc);
        else expectType(e, { kind: "array", elem: shape.fields[0]!.type }, "tupleOpen result");
        break;
      }
      case "recordGet": {
        checkExpr(e.obj);
        const shape = records.get(e.shapeId);
        const field = shape?.fields.find((f) => f.name === e.field);
        if (!shape) err(`recordGet on undeclared shape "${e.shapeId}"`, e.loc);
        else if (!field) err(`shape ${e.shapeId} has no field "${e.field}"`, e.loc);
        else {
          expectType(e.obj, { kind: "record", shapeId: e.shapeId }, "recordGet receiver");
          if (!typeEquals(e.type, field.type)) {
            err(`recordGet ${e.shapeId}.${e.field} type mismatch`, e.loc);
          }
        }
        break;
      }
      case "recordKeyGet": {
        checkExpr(e.obj);
        checkExpr(e.key);
        const shape = records.get(e.shapeId);
        if (!shape) {
          err(`recordKeyGet on undeclared shape "${e.shapeId}"`, e.loc);
          break;
        }
        if (shape.tuple) err(`recordKeyGet on tuple shape ${e.shapeId}`, e.loc);
        expectType(e.obj, { kind: "record", shapeId: e.shapeId }, "recordKeyGet receiver");
        expectType(e.key, STRING, "recordKeyGet key");
        // Every reachable value must SURFACE as the result type — the one
        // rule the frontend's recordKeyResultOk and the emitter also ask
        // (keyed-read-surface.ts). overflowOnly reads (a literal key
        // naming no declared field) skip the declared check and require
        // the overflow to exist.
        const surfaces = (t: IrType): boolean => keyedReadSurface(t, e.type, (id) => unions.get(id)?.arms) !== null;
        if (e.overflowOnly && !shape.indexValue) {
          err(`recordKeyGet on ${e.shapeId}: overflowOnly read of a shape without an index signature`, e.loc);
        }
        if (!e.overflowOnly && !shape.fields.every((f) => surfaces(f.type))) {
          err(`recordKeyGet on ${e.shapeId}: a declared field cannot surface as the result type`, e.loc);
        }
        if (e.type.kind === "dyn" && shape.indexValue && shape.indexValue.kind !== "dyn") {
          err(`recordKeyGet on ${e.shapeId}: dyn result over a non-dyn index value`, e.loc);
        }
        if (shape.indexValue && e.type.kind !== "dyn" && !surfaces(shape.indexValue)) {
          err(`recordKeyGet on ${e.shapeId}: the overflow value cannot surface as the result type`, e.loc);
        }
        break;
      }
      case "recordOrder": {
        checkExpr(e.obj);
        if (!undefSlots) err("recordOrder outside an undefSlots module", e.loc);
        if (!records.get(e.shapeId)) err(`recordOrder on undeclared shape "${e.shapeId}"`, e.loc);
        expectType(e.obj, { kind: "record", shapeId: e.shapeId }, "recordOrder receiver");
        if (e.hi === true ? e.type.kind !== "f64" : e.type.kind !== "array" || e.type.elem.kind !== "f64") err("recordOrder must be number[] (number with hi)", e.loc);
        break;
      }
      case "typedIntegrity":
      case "typedLevel": {
        checkExpr(e.value);
        if (!undefSlots) err(`${e.kind} outside an undefSlots module (SEMANTICS.md S156)`, e.loc);
        const vk = e.value.type.kind;
        if (vk !== "record" && vk !== "object" && vk !== "array" && vk !== "map" && vk !== "set" && vk !== "bytes") {
          err(`${e.kind} on a ${vk} value: only a typed record, tuple, class instance, array, Map, Set or byte array has a level`, e.loc);
        }
        // A byte array's level is 0/1 (shared with dynamic code, GH #382).
        if (e.kind === "typedIntegrity" && vk === "bytes" && e.level !== 0) err("typedIntegrity on a byte array raises level 0 only (its level is 0/1)", e.loc);
        if (e.kind === "typedIntegrity") expectType(e.value, e.type, "typedIntegrity result");
        else if (e.type.kind !== (e.nonzero === true || e.anyDefined === true ? "bool" : "f64")) err(`typedLevel must be ${e.nonzero === true || e.anyDefined === true ? "bool" : "number"}`, e.loc);
        if (e.kind === "typedLevel" && (e.defined !== undefined || e.anyDefined === true)) {
          if (vk !== "object" || e.nonzero === true || (e.defined !== undefined && e.anyDefined === true)) err("typedLevel defined / anyDefined reads a class instance's presence words, one way", e.loc);
          if (e.defined !== undefined && (!Number.isInteger(e.defined) || e.defined < 1 || e.defined >= 2 ** 30)) err(`typedLevel defined mask ${e.defined} out of range`, e.loc);
        }
        if (e.kind === "typedLevel" && e.word !== undefined && (e.defined === undefined || !Number.isInteger(e.word) || e.word < 1)) err(`typedLevel word ${e.word} needs a defined mask and a spill word >= 1`, e.loc);
        break;
      }
      case "arrExtras": {
        checkExpr(e.value);
        if (e.table !== undefined) checkExpr(e.table);
        if (!undefSlots) err("arrExtras outside an undefSlots module", e.loc);
        const vk = e.value.type.kind;
        const rec = vk === "record" ? records.get((e.value.type as { shapeId: string }).shapeId) : undefined;
        // An index-signature record's table holds its keys' attributes
        // (frontend/lowering/record-attrs/).
        if (vk !== "array" && rec?.tuple !== true && rec?.indexValue === undefined) {
          err(`arrExtras on a ${vk} value: only an array, a tuple or an index-signature record has an extras table`, e.loc);
        }
        if (e.table !== undefined && e.table.type.kind !== "jsval") err("arrExtras table must be a jsval", e.loc);
        if (e.type.kind !== (e.table === undefined ? "jsval" : "void")) err(`arrExtras must be ${e.table === undefined ? "a jsval" : "void"}`, e.loc);
        break;
      }
      case "typedDefined": {
        checkExpr(e.value);
        if (!undefSlots) err("typedDefined outside an undefSlots module (SEMANTICS.md S156)", e.loc);
        if (e.value.type.kind !== "object") err(`typedDefined on a ${e.value.type.kind} value: only a class instance counts its fields`, e.loc);
        if (e.type.kind !== "void") err("typedDefined must be void", e.loc);
        for (const [what, v] of [["set", e.set], ["keep", e.keep]] as const) {
          if (!Number.isInteger(v) || v < 0 || v >= 2 ** 30) err(`typedDefined ${what} ${v} out of range`, e.loc);
        }
        if (e.set === 0) err("typedDefined stores nothing", e.loc);
        if (e.member !== undefined && e.value.type.kind === "object" && classes.get(e.value.type.className)?.fields.some((f) => f.name === e.member) !== true) {
          err(`typedDefined marks '${e.member}', no field of class ${e.value.type.className}`, e.loc);
        }
        if (e.word !== undefined && (!Number.isInteger(e.word) || e.word < 1)) err(`typedDefined word ${e.word}: a spill word is >= 1`, e.loc);
        break;
      }
      case "copyOrigin": {
        checkExpr(e.value);
        const isObject = (t: IrType): boolean => t.kind === "record" || t.kind === "object";
        if (!isObject(e.value.type)) err(`copyOrigin on a ${e.value.type.kind} value: only a record or a class instance is a copy (SEMANTICS.md S083)`, e.loc);
        if (!Number.isInteger(e.n) || e.n < 1) err(`copyOrigin source ${e.n}: sources count from 1`, e.loc);
        if ((e.op === "set") !== (e.origin !== undefined)) err(`copyOrigin ${e.op}: only \`set\` has an original`, e.loc);
        if (e.origin) {
          checkExpr(e.origin);
          if (!isObject(e.origin.type)) err(`copyOrigin of a ${e.origin.type.kind} original`, e.loc);
        }
        if (e.op === "get" ? !isObject(e.type) : e.type.kind !== (e.op === "set" ? "void" : "bool")) err(`copyOrigin ${e.op} of type ${e.type.kind}`, e.loc);
        break;
      }
      case "recordProto": {
        checkExpr(e.value);
        if (!undefSlots) err("recordProto outside an undefSlots module (SEMANTICS.md S161)", e.loc);
        if (e.value.type.kind !== "record") err(`recordProto on a ${e.value.type.kind} value: only a typed record has a prototype slot`, e.loc);
        if (!Number.isInteger(e.proto) || e.proto < 1 || e.proto >= 2 ** 30) err(`recordProto id ${e.proto} out of range`, e.loc);
        if (e.type.kind !== (e.set === true ? "void" : "bool")) err(`recordProto must be ${e.set === true ? "void" : "bool"}`, e.loc);
        break;
      }
      case "recordExtras": {
        checkExpr(e.obj);
        const shape = records.get(e.shapeId);
        if (shape?.carries !== true || shape.fields.length > 0 || shape.tuple || shape.indexValue !== undefined) err(`recordExtras on "${e.shapeId}", which carries no keys`, e.loc);
        expectType(e.obj, { kind: "record", shapeId: e.shapeId }, "recordExtras receiver");
        if (e.type.kind !== "dyn") err(`recordExtras must be dyn-typed, got ${e.type.kind}`, e.loc);
        break;
      }
      case "recordOvfKeys": {
        checkExpr(e.obj);
        const shape = records.get(e.shapeId);
        if (!shape) {
          err(`recordOvfKeys on undeclared shape "${e.shapeId}"`, e.loc);
          break;
        }
        if (!shape.indexValue) err(`recordOvfKeys on ${e.shapeId}: no index signature`, e.loc);
        expectType(e.obj, { kind: "record", shapeId: e.shapeId }, "recordOvfKeys receiver");
        if (e.type.kind !== "array" || e.type.elem.kind !== "string") {
          err("recordOvfKeys must be string[]", e.loc);
        }
        break;
      }
      case "dynFrom": {
        if (e.type.kind !== "dyn") err(`dynFrom must be dyn-typed, got ${e.type.kind}`, e.loc);
        // A bare unit literal is legal exactly here (like unionWrap): the
        // dyn has first-class undefined/null values.
        if (e.value.kind === "unitLit") {
          const want = e.value.unit === "undefined" ? "undefinedT" : "nullT";
          if (e.value.type.kind !== want) {
            err(`unitLit '${e.value.unit}' typed ${e.value.type.kind}`, e.loc);
          }
          break;
        }
        checkExpr(e.value);
        if (e.fnNameKey !== undefined) {
          checkExpr(e.fnNameKey);
          if (e.fnNameKey.type.kind !== "string" || e.value.type.kind !== "func") err("a dynFrom's fnNameKey is the string key of a function value", e.loc);
        }
        // Domain: JSON-safe, bytes<u8> (the checked-dynamic tree's bytes kind — payload
        // copied), an undefined-armed union of JSON-safe arms (the
        // undefined arm becomes the undefined dyn value), or a BOXABLE
        // function type (the checked-dynamic tree's function kind — canConvertToDyn folds
        // all four in).
        const vt = e.value.type;
        // The WasmGC lanes box every promise by reference: a jsval payload
        // rides the dyn payload's slot (the emitter's promise arm).
        const wasmPromise = undefSlots && vt.kind === "promise" && (vt.inner.kind === "jsval" || vt.inner.kind === "dyn");
        // ... and box a symbol as DK.SYMBOL (symbol-keyed properties on
        // dynamic values).
        const wasmSymbol = undefSlots && vt.kind === "symbol";
        if (!wasmPromise && !wasmSymbol && !canConvertToDyn(vt, (id) => records.get(id), (id) => unions.get(id), undefSlots)) {
          err(`dynFrom of non-dyn-convertible type ${vt.kind}`, e.loc);
        }
        break;
      }
      case "dynFromJsval": {
        // The jsval→dyn crossing: exactly a jsval operand into a dyn
        // result (the by-reference island wrap; scalars normalize at
        // runtime).
        checkExpr(e.value);
        if (e.type.kind !== "dyn") err(`dynFromJsval must be dyn-typed, got ${e.type.kind}`, e.loc);
        if (e.value.type.kind !== "jsval") {
          err(`dynFromJsval operand must be jsval, got ${e.value.type.kind}`, e.loc);
        }
        break;
      }
      case "dynCall": {
        checkExpr(e.callee);
        expectType(e.callee, DYN, "dynCall callee");
        if (e.type.kind !== "dyn") err(`dynCall must be dyn-typed, got ${e.type.kind}`, e.loc);
        if (e.recvThis !== undefined && (keyedReadRecv(e.callee) === null || e.spreads !== undefined)) {
          err("dynCall recvThis requires a keyed-read callee and no spreads", e.loc);
        }
        for (const a of e.args) {
          checkExpr(a);
          if (a.type.kind !== "dyn") err(`dynCall argument of kind ${a.type.kind} (must be dyn)`, e.loc);
        }
        // The runtime-arity form: spread entries point into args (their
        // dyn values flatten at the call), strictly increasing.
        if (e.spreads !== undefined) {
          if (e.spreads.length === 0) err("dynCall spreads must be non-empty when present", e.loc);
          let prev = -1;
          for (const s of e.spreads) {
            if (!Number.isInteger(s.arg) || s.arg < 0 || s.arg >= e.args.length) {
              err(`dynCall spread index ${s.arg} out of range`, e.loc);
            }
            if (s.arg <= prev) err("dynCall spread indices must be strictly increasing", e.loc);
            prev = s.arg;
          }
        }
        break;
      }
      case "dynInvoke": {
        checkExpr(e.recv);
        expectType(e.recv, DYN, "dynInvoke receiver");
        if (e.type.kind !== "dyn") err(`dynInvoke must be dyn-typed, got ${e.type.kind}`, e.loc);
        for (const a of e.args) {
          checkExpr(a);
          if (a.type.kind !== "dyn") err(`dynInvoke argument of kind ${a.type.kind} (must be dyn)`, e.loc);
        }
        break;
      }
      case "dynObjLit":
        if (e.type.kind !== "dyn") err(`dynObjLit must be dyn-typed, got ${e.type.kind}`, e.loc);
        if (e.builtin !== undefined && (e.fields?.length ?? 0) > 0) err(`dynObjLit with builtin '${e.builtin}' must have no fields`, e.loc);
        for (const f of e.fields ?? []) {
          checkExpr(f.key);
          if (f.key.type.kind !== "string") err(`dynObjLit key of kind ${f.key.type.kind} (must be string)`, e.loc);
          checkExpr(f.value);
          if (f.value.type.kind !== "dyn") err(`dynObjLit field value of kind ${f.value.type.kind} (must be dyn)`, e.loc);
        }
        break;
      case "dynArrLit": {
        if (e.type.kind !== "dyn") err(`dynArrLit must be dyn-typed, got ${e.type.kind}`, e.loc);
        const dynHoles = litHolesProblem(e.holes, e.elems.length, undefSlots);
        if (dynHoles !== null) err(`dynArrLit: ${dynHoles}`, e.loc);
        for (const el of e.elems) {
          checkExpr(el);
          if (el.type.kind !== "dyn") err(`dynArrLit element of kind ${el.type.kind} (must be dyn)`, e.loc);
        }
        break;
      }
      case "unionWrap": {
        // A unitLit is legal exactly HERE: validate it inline (checkExpr
        // rejects bare ones) — the unit spelling must agree with its type,
        // and the generic arm/type agreement below covers the rest.
        if (e.value.kind === "unitLit") {
          const want = e.value.unit === "undefined" ? "undefinedT" : "nullT";
          if (e.value.type.kind !== want) {
            err(`unitLit '${e.value.unit}' typed ${e.value.type.kind}`, e.loc);
          }
        } else {
          checkExpr(e.value);
          if (isUnitType(e.value.type)) {
            err(`unionWrap of a non-literal unit value (${e.value.kind})`, e.loc);
          }
        }
        const def = unions.get(e.unionId);
        if (!def) {
          err(`unionWrap of undeclared union "${e.unionId}"`, e.loc);
          break;
        }
        if (!typeEquals(e.type, { kind: "union", unionId: e.unionId })) {
          err(`unionWrap type ${e.type.kind} != union ${e.unionId}`, e.loc);
        }
        const arm = def.arms[e.tag];
        if (!Number.isInteger(e.tag) || !arm) {
          err(`unionWrap tag ${e.tag} out of range for union ${e.unionId}`, e.loc);
        } else if (e.value.type.kind === "void") {
          // A VOID payload: the backends evaluate the operand for its
          // effects and produce the interned unit instance — legal only
          // against the undefined arm (JS's void value IS undefined).
          if (arm.kind !== "undefinedT") {
            err(`unionWrap of a void value against non-undefined arm ${e.tag} of ${e.unionId}`, e.loc);
          }
        } else if (!typeEquals(e.value.type, arm)) {
          err(`unionWrap value ${e.value.type.kind} != arm ${e.tag} of ${e.unionId}`, e.loc);
        }
        break;
      }
      case "dynTest": {
        checkExpr(e.value);
        expectType(e.value, { kind: "dyn" }, "dynTest operand");
        if (e.type.kind !== "bool") err("dynTest must be bool", e.loc);
        break;
      }
      case "dynKeyGet": {
        checkExpr(e.value);
        checkExpr(e.key);
        expectType(e.value, { kind: "dyn" }, "dynKeyGet operand");
        if (e.key.type.kind !== "string") err(`dynKeyGet key is ${e.key.type.kind}, not string`, e.loc);
        if (e.type.kind !== "dyn") err("dynKeyGet must be dyn", e.loc);
        break;
      }
      case "dynHasKey": {
        checkExpr(e.value);
        expectType(e.value, { kind: "dyn" }, "dynHasKey operand");
        if (e.type.kind !== "bool") err("dynHasKey must be bool", e.loc);
        break;
      }
      case "dynScalarEq": {
        checkExpr(e.left);
        checkExpr(e.right);
        const dynSide = e.left.type.kind === "dyn" ? e.left : e.right;
        const scalarSide = dynSide === e.left ? e.right : e.left;
        if (dynSide.type.kind !== "dyn") err("dynScalarEq needs a dyn side", e.loc);
        if (!["f64", "string", "bool", "dyn"].includes(scalarSide.type.kind)) {
          err(`dynScalarEq scalar side is ${scalarSide.type.kind}`, e.loc);
        }
        if (e.type.kind !== "bool") err("dynScalarEq must be bool", e.loc);
        break;
      }
      case "caughtTest": {
        checkExpr(e.value);
        expectType(e.value, { kind: "caught" }, "caughtTest operand");
        if (e.type.kind !== "bool") err("caughtTest must be bool", e.loc);
        if (e.test === "instanceof") {
          if (!e.className) err("caughtTest instanceof without a class", e.loc);
          else if (!hierarchy.has(e.className)) {
            err(`caughtTest instanceof against non-hierarchy class "${e.className}"`, e.loc);
          }
        } else if (e.className !== undefined) {
          err(`caughtTest ${e.test} with a class name`, e.loc);
        }
        break;
      }
      case "caughtCheck": {
        checkExpr(e.value);
        expectType(e.value, { kind: "caught" }, "caughtCheck operand");
        if (!hierarchy.has(e.className)) {
          err(`caughtCheck against non-hierarchy class "${e.className}"`, e.loc);
        }
        if (e.type.kind !== "object" || e.type.className !== e.className) {
          err("caughtCheck type must be the checked class's object type", e.loc);
        }
        break;
      }
      case "caughtToDyn": {
        // The caught snapshot converting to a dyn value (an unknown
        // slot): operand caught, result dyn — the runtime dispatch handles
        // every payload kind, so nothing else constrains it.
        checkExpr(e.value);
        expectType(e.value, { kind: "caught" }, "caughtToDyn operand");
        if (e.type.kind !== "dyn") err(`caughtToDyn must be dyn-typed, got ${e.type.kind}`, e.loc);
        break;
      }
      case "caughtNarrow": {
        checkExpr(e.value);
        expectType(e.value, { kind: "caught" }, "caughtNarrow operand");
        const t = e.type;
        const ok =
          t.kind === "f64" || t.kind === "bool" || t.kind === "string" ||
          (t.kind === "object" && hierarchy.has(t.className));
        if (!ok) {
          err(`caughtNarrow to ${t.kind === "object" ? `non-hierarchy class "${t.className}"` : t.kind}`, e.loc);
        }
        break;
      }
      case "unionNarrow": {
        checkExpr(e.value);
        const def = unions.get(e.unionId);
        if (!def) {
          err(`unionNarrow of undeclared union "${e.unionId}"`, e.loc);
          break;
        }
        expectType(e.value, { kind: "union", unionId: e.unionId }, "unionNarrow operand");
        const arm = def.arms[e.tag];
        if (!Number.isInteger(e.tag) || !arm) {
          err(`unionNarrow tag ${e.tag} out of range for union ${e.unionId}`, e.loc);
        } else if (!typeEquals(e.type, arm)) {
          err(`unionNarrow type ${e.type.kind} != arm ${e.tag} of ${e.unionId}`, e.loc);
        } else if (isUnitType(arm)) {
          // A unit arm has no payload: narrowing to it produces no value,
          // so the frontend never emits this (it leaves the union-typed
          // expression alone in unit-narrowed branches).
          err(`unionNarrow to unit arm ${e.tag} of ${e.unionId}`, e.loc);
        }
        break;
      }
      case "unionDisc": {
        checkExpr(e.value);
        const def = unions.get(e.unionId);
        if (!def) {
          err(`unionDisc of undeclared union "${e.unionId}"`, e.loc);
          break;
        }
        expectType(e.value, { kind: "union", unionId: e.unionId }, "unionDisc receiver");
        // Any representable field type reads through the tag switch (the
        // emitter retains ref results uniformly); units/void can never be
        // record/class field types and have no C value form.
        if (e.type.kind === "void" || e.type.kind === "undefinedT" || e.type.kind === "nullT") {
          err(`unionDisc of valueless type ${e.type.kind}`, e.loc);
        }
        def.arms.forEach((arm, i) => {
          const fieldType =
            arm.kind === "record"
              ? records.get(arm.shapeId)?.fields.find((f) => f.name === e.field)?.type
              : arm.kind === "object"
                ? classes.get(arm.className)?.fields.find((f) => f.name === e.field)?.type
                : undefined;
          if (!fieldType) {
            err(`unionDisc: arm ${i} of ${e.unionId} has no field "${e.field}"`, e.loc);
          } else if (!typeEquals(fieldType, e.type)) {
            err(`unionDisc: arm ${i} field "${e.field}" is ${fieldType.kind}, not ${e.type.kind}`, e.loc);
          }
        });
        break;
      }
      case "unionKeyGet": {
        checkExpr(e.value);
        checkExpr(e.key);
        const def = unions.get(e.unionId);
        if (!def) {
          err(`unionKeyGet of undeclared union "${e.unionId}"`, e.loc);
          break;
        }
        expectType(e.value, { kind: "union", unionId: e.unionId }, "unionKeyGet receiver");
        if (e.key.type.kind !== "string" && e.key.type.kind !== "f64") {
          err(`unionKeyGet key is ${e.key.type.kind}, not string/number`, e.loc);
        }
        if (e.type.kind === "void" || e.type.kind === "undefinedT" || e.type.kind === "nullT") {
          err(`unionKeyGet of valueless type ${e.type.kind}`, e.loc);
        }
        // Per-arm answerability: the frontend joined the answers into
        // e.type — every arm must surface as it (equal or one of its arms),
        // a unit arm throws but keeps undefined in the join (the frontend's
        // type rule), and non-record/non-array/non-unit arms have no keyed
        // read at all. Number keys read ARRAY
        // arms; string keys read RECORD arms.
        const resultUnion = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
        const surfaces = (t: IrType): boolean =>
          typeEquals(t, e.type) || !!resultUnion?.arms.some((a) => typeEquals(a, t));
        def.arms.forEach((arm, i) => {
          if (arm.kind === "undefinedT" || arm.kind === "nullT") {
            if (!resultUnion?.arms.some((a) => a.kind === "undefinedT")) {
              err(`unionKeyGet: unit arm ${i} of ${e.unionId} needs an undefined arm in the result`, e.loc);
            }
            return;
          }
          if (e.key.type.kind === "f64") {
            if (arm.kind !== "array") {
              err(`unionKeyGet: number-keyed arm ${i} of ${e.unionId} is ${arm.kind}, not an array`, e.loc);
            } else if (!surfaces(arm.elem)) {
              err(`unionKeyGet: arm ${i} element ${arm.elem.kind} cannot surface as the result`, e.loc);
            }
            return;
          }
          if (arm.kind !== "record") {
            err(`unionKeyGet: arm ${i} of ${e.unionId} is ${arm.kind}, not a record`, e.loc);
            return;
          }
          const shape = records.get(arm.shapeId);
          if (!shape) {
            err(`unionKeyGet: arm ${i} of unknown shape ${arm.shapeId}`, e.loc);
            return;
          }
          const literal = e.key.kind === "strLit" ? e.key.value : null;
          const declared = literal !== null ? shape.fields.find((f) => f.name === literal)?.type : undefined;
          if (declared) {
            if (!surfaces(declared)) {
              err(`unionKeyGet: arm ${i} field "${literal}" of type ${declared.kind} cannot surface as the result`, e.loc);
            }
            return;
          }
          if (!shape.indexValue && !(literal === null && shape.fields.length > 0)) {
            err(`unionKeyGet: arm ${i} of ${e.unionId} has no answer for the key`, e.loc);
          }
        });
        break;
      }
      case "unionIsTag": {
        checkExpr(e.value);
        const def = unions.get(e.unionId);
        if (!def) {
          err(`unionIsTag of undeclared union "${e.unionId}"`, e.loc);
          break;
        }
        expectType(e.value, { kind: "union", unionId: e.unionId }, "unionIsTag operand");
        if (!Number.isInteger(e.tag) || !def.arms[e.tag]) {
          err(`unionIsTag tag ${e.tag} out of range for union ${e.unionId}`, e.loc);
        }
        if (e.type.kind !== "bool") err("unionIsTag must be bool", e.loc);
        break;
      }
      case "intrinsic":
        if (e.name === "module.await") {
          if (e.args.length !== 1) err("module.await takes exactly one argument", e.loc);
          for (const a of e.args) {
            checkExpr(a);
            if (a.type.kind !== "promise" || a.type.inner.kind !== "void") {
              err(`${typeKey(a.type)} argument to module.await (needs promise<void>)`, a.loc);
            }
          }
          if (e.type.kind !== "void") err("module.await must be void", e.loc);
          break;
        }
        if (e.name === "promise.allSettled") {
          // ONE argument: an array of promises. The result is a promise of
          // the `PromiseSettledResult<T>` union-record array, or of void
          // (a result the program never reads).
          if (e.args.length !== 1) err("promise.allSettled takes exactly one argument", e.loc);
          for (const a of e.args) {
            checkExpr(a);
            if (a.type.kind !== "array" || a.type.elem.kind !== "promise") {
              err(`${a.type.kind} argument to promise.allSettled (needs an array of promises)`, a.loc);
            }
          }
          if (e.type.kind !== "promise") err("promise.allSettled must be promise-typed", e.loc);
          else if (e.type.inner.kind !== "void" && !(e.type.inner.kind === "array" && e.type.inner.elem.kind === "union")) {
            err("promise.allSettled result must be a promise of a union array (or void)", e.loc);
          }
          break;
        }
        if (e.name === "promise.all") {
          // ONE argument: an array of promises whose inner type is the
          // result's array element (or void, collapsing to promise<void>).
          // The exact-inner-type rule is the frontend's fence; the coarse
          // shape keeps hand-written IR honest.
          if (e.args.length !== 1) err("promise.all takes exactly one argument", e.loc);
          for (const a of e.args) {
            checkExpr(a);
            if (a.type.kind !== "array" || a.type.elem.kind !== "promise") {
              err(`${a.type.kind} argument to promise.all (needs an array of promises)`, a.loc);
            }
          }
          if (e.type.kind !== "promise") err("promise.all must be promise-typed", e.loc);
          else if (e.type.inner.kind !== "array" && e.type.inner.kind !== "void") {
            err("promise.all result must be a promise of an array (or void)", e.loc);
          }
          break;
        }
        if (e.name === "promise.reject") {
          // ONE argument: the %Error-rooted reason object (the rejection
          // payload shares the thrown-Error representation — the
          // frontend's fence pins the hierarchy; the coarse object shape
          // keeps hand-written IR honest) or a checked-dynamic reason
          // (the thrown-dyn representation — identity flows to catch and
          // unhandledRejection observers). The result is the
          // context-named promise.
          if (e.args.length !== 1) err("promise.reject takes exactly one argument", e.loc);
          for (const a of e.args) {
            checkExpr(a);
            if (a.type.kind !== "object" && a.type.kind !== "dyn") {
              err(`${a.type.kind} argument to promise.reject (needs an Error object or a dyn reason)`, a.loc);
            }
          }
          if (e.type.kind !== "promise") err("promise.reject must be promise-typed", e.loc);
          break;
        }
        if (e.name === "promise.resolve") {
          // Zero args (Promise<void>), one value of the result's inner
          // type, or a promise of the result's own type (itself, or where
          // its slot holds undefined a promise of that).
          if (e.args.length > 1) err("promise.resolve takes at most one argument", e.loc);
          for (const a of e.args) checkExpr(a);
          const given = e.args[0]?.type;
          if (e.type.kind !== "promise") err("promise.resolve must be promise-typed", e.loc);
          else if (given === undefined && e.type.inner.kind !== "void") {
            err("zero-argument promise.resolve must be promise<void>", e.loc);
          } else if (given?.kind === "promise") {
            if (!typeEquals(given, e.type)) err("a promise argument to promise.resolve must be the result's type", e.loc);
          } else if (given !== undefined && !typeEquals(given, e.type.inner)) {
            err("promise.resolve argument must be the result's inner type", e.loc);
          }
          break;
        }
        if (e.name === "promise.race") {
          // Entries are promises; the result is the combined promise. The
          // per-entry inner-type compatibility (equal to the result inner,
          // one of its union arms, or a sub-union of it) is the frontend's
          // fence; here the coarse shape keeps hand-written IR honest.
          if (e.args.length === 0) err("promise.race with no entries", e.loc);
          for (const a of e.args) {
            checkExpr(a);
            if (a.type.kind !== "promise") {
              err(`${a.type.kind} entry in promise.race`, a.loc);
            }
          }
          if (e.type.kind !== "promise") err("promise.race must be promise-typed", e.loc);
          break;
        }
        for (const a of e.args) {
          checkExpr(a);
          // Arrays/functions/records/unions stay out of console.log (and
          // its stderr twin console.error) by design (the ambient signature
          // accepts number|string|boolean; a union of those satisfies it,
          // so the frontend rejects union args explicitly) — inspect
          // formatting is unimplemented, so the backend must never see one.
          if (a.type.kind !== "f64" && a.type.kind !== "string" && a.type.kind !== "bool") {
            err(`${a.type.kind} argument to ${e.name}`, a.loc);
          }
        }
        if (e.type.kind !== "void") err(`${e.name} must be void`, e.loc);
        break;
  }
}
