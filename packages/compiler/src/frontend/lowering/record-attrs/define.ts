/* `Object.defineProperty(r, key, { value?, writable?, enumerable?,
 * configurable? })` onto a record typed with a string index signature
 * (a `Record<string, V>`, Playweft's `PwHeard`, the instance of a generic
 * `defineField` helper): the key's value goes into the record's overflow
 * map like an assigned key's, its attributes into the record's attribute
 * table (table.ts), so Node's defaults and TypeErrors come from the
 * object model's own define over the table. The result is `r` itself.
 *
 * In order, as Node's [[DefineOwnProperty]] decides:
 *
 *   1. a key the record does not hold, on a record that is not
 *      extensible: "Cannot define property k, object is not extensible";
 *   2. the table, made on first use, and the key's entry brought up to
 *      date with the record (prepHelper);
 *   3. a key that is non-writable and non-configurable takes a value only
 *      when it is SameValue to the one it holds, else "Cannot redefine
 *      property: k";
 *   4. the table's own define checks the rest (making a locked key
 *      configurable, enumerable or writable again throws the same
 *      message) and records the attributes;
 *   5. the value is stored (an absent key with no `value` member holds
 *      undefined).
 *
 * The key may be a run-time string. A key naming a member the record's
 * type declares in a struct slot (a member that does not fit the index
 * value: a method beside the signature) is not a key of the overflow: a
 * literal one refuses at build time, a run-time one stops by name when it
 * turns out to be one (SEMANTICS.md S160). The descriptor must be an
 * object literal of data members; an accessor (get/set) or a non-literal
 * descriptor refuses at build time. */
import * as ts from "../../ts7/adapter.js";
import { BOOL, F64, JSVAL, STRING, UNDEFINED_T, VOID, type IrExpr, type IrRecordShape, type IrStmt, type IrType, type SrcLoc, typeEquals } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { defineMessage, redefineMessage } from "../integrity-messages.js";
import { descriptorMembers, literalKey } from "../array-extras/define.js";
import { at, bindLocal, hasOwn, tableOf, throwType } from "../array-extras/table.js";
import { noteExtrasCore } from "../array-extras/live.js";
import { internHelper } from "../stdlib-members/shared.js";
import { noteKeyedIndex } from "./live.js";
import { noteEnvDefine } from "../builtins/env-live.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { present } from "../exprs/present.js";
import { exemptWrite } from "./writes.js";
import { attrShapeOf, bool, cmp, declaredKeys, entryFlag, js, jsBool, jsKey, namesOneOf, not, num, ref, truthy } from "./table.js";

/** prepHelper's answers. */
const PRESENT = 0;
const LOCKED = 1;
const ABSENT = 2;

/** The S160 description of a key the type declares in a struct slot. */
const S160_WHAT = "a member the record's type declares beside its index signature";

/** `%ra.prep(r, k) -> f64`: steps 1 and 2 of the define. Throws Node's
 * not-extensible TypeError for an absent key of a non-extensible record;
 * makes the table if the record has none; gives a present key the table
 * does not hold its assignment attributes, and a present key of a sealed
 * or frozen record the level's (non-configurable; non-writable too when
 * frozen). Answers PRESENT, LOCKED (present, non-writable and
 * non-configurable) or ABSENT. */
function prepHelper(L: Lowerer, shape: IrRecordShape, loc: SrcLoc): string {
  const recT: IrType = { kind: "record", shapeId: shape.id };
  return internHelper(
    L,
    `ra.prep:${shape.id}`,
    "ra.prep",
    [{ id: "r.0", type: recT }, { id: "k.0", type: STRING }],
    [{ id: "lv.0", type: F64 }, { id: "p.0", type: BOOL }, { id: "t.0", type: JSVAL }, { id: "d.0", type: JSVAL }],
    F64,
    loc,
    () => {
      const r = ref("r.0", recT, loc);
      const k = ref("k.0", STRING, loc);
      const lv = ref("lv.0", F64, loc);
      const p = ref("p.0", BOOL, loc);
      const t = ref("t.0", JSVAL, loc);
      const d = ref("d.0", JSVAL, loc);
      const keys: IrExpr = { kind: "recordOvfKeys", obj: r, shapeId: shape.id, all: true, type: { kind: "array", elem: STRING }, loc } as IrExpr;
      const set = (name: string, v: IrExpr): IrStmt => ({ kind: "exprStmt", expr: js("setProp", [d, jsBool(v, loc)], loc, { name }, VOID), loc });
      const define: IrStmt = { kind: "exprStmt", expr: { kind: "libCall", fn: "om.defineProperty", args: [t, jsKey(k, loc), d], type: JSVAL, loc } as IrExpr, loc };
      const ret = (n: number): IrStmt => ({ kind: "return", value: num(n, loc), loc });
      return [
        { kind: "assign", localId: "lv.0", value: { kind: "typedLevel", value: r, type: F64, loc } as IrExpr, loc },
        { kind: "assign", localId: "p.0", value: cmp(">=", { kind: "arrIntrinsic", method: "indexOf", receiver: keys, args: [k], type: F64, loc } as IrExpr, num(0, loc), loc), loc },
        { kind: "if", cond: { kind: "logical", op: "&&", left: not(p, loc), right: cmp(">=", lv, num(1, loc), loc), type: BOOL, loc }, then: [throwType(defineMessage(k, loc), loc)], else_: null, loc },
        { kind: "assign", localId: "t.0", value: tableOf(r, loc), loc },
        {
          kind: "if",
          cond: not(truthy(t, loc), loc),
          then: [
            { kind: "assign", localId: "t.0", value: js("objLit", [], loc), loc },
            { kind: "exprStmt", expr: { kind: "arrExtras", value: r, table: t, type: VOID, loc }, loc },
          ],
          else_: null,
          loc,
        },
        { kind: "if", cond: not(p, loc), then: [ret(ABSENT)], else_: null, loc },
        { kind: "assign", localId: "d.0", value: js("objLit", [], loc), loc },
        {
          kind: "if",
          cond: not(hasOwn(t, k, loc), loc),
          then: [
            // An assigned key: writable, enumerable and configurable, as
            // far as the record's level lets it be.
            set("writable", cmp("<", lv, num(3, loc), loc)),
            set("enumerable", bool(true, loc)),
            set("configurable", cmp("<", lv, num(2, loc), loc)),
            define,
          ],
          else_: [{
            kind: "if",
            cond: cmp(">=", lv, num(2, loc), loc),
            then: [
              set("configurable", bool(false, loc)),
              { kind: "if", cond: cmp(">=", lv, num(3, loc), loc), then: [set("writable", bool(false, loc))], else_: null, loc },
              define,
            ],
            else_: null,
            loc,
          }],
          loc,
        },
        {
          kind: "if",
          cond: { kind: "logical", op: "||", left: entryFlag(t, k, "writable", loc), right: entryFlag(t, k, "configurable", loc), type: BOOL, loc },
          then: [ret(PRESENT)],
          else_: null,
          loc,
        },
        ret(LOCKED),
      ];
    },
  );
}

/** SameValue of two values of the index value type `t`, or null when the
 * type has no typed SameValue (references, mixed unions). */
function sameValue(L: Lowerer, a: IrExpr, b: IrExpr, t: IrType, loc: SrcLoc): IrExpr | null {
  switch (t.kind) {
    case "f64":
      return { kind: "libCall", fn: "num.sameValue", args: [a, b], type: BOOL, loc };
    case "string":
      return { kind: "strEq", negated: false, left: a, right: b, type: BOOL, loc } as IrExpr;
    case "bool":
      return cmp("===", a, b, loc);
    case "union": {
      if (!L.eqComparableUnion(t.unionId)) return null;
      const arms = L.unions.get(t.unionId)?.arms ?? [];
      return { kind: "unionEq", unionId: t.unionId, negated: false, sameValue: arms.some((x) => x.kind === "f64"), left: a, right: b, type: BOOL, loc } as IrExpr;
    }
    default:
      return null;
  }
}

/** A stop by name at run time (SC1090), its message carrying the site:
 * a call of a lifted function holding the fence (a define is an
 * expression, and a fence is not a straight-line statement). */
function stopAt(L: Lowerer, call: ts.CallExpression, what: string, loc: SrcLoc): IrStmt {
  const line = ts.getLineAndCharacterOfPosition(call.getSourceFile(), call.getStart()).line + 1;
  const message = `${what} is not supported yet [SC1090 at ${loc.file}:${line}]`;
  const name = internHelper(L, `ra.stop:${message}`, "ra.stop", [], [], VOID, loc, () => [
    { kind: "runtimeFence", code: "SC1090", message, loc } as IrStmt,
  ]);
  return { kind: "exprStmt", expr: { kind: "call", callee: name, args: [], type: VOID, loc }, loc };
}

/** The Object.defineProperty hook (object-static.ts, after the array
 * define): null when the target is not an index-signature record. */
export function lowerRecordAttrsDefine(L: Lowerer, call: ts.CallExpression, member: string): IrExpr | null {
  if (member !== "defineProperty" || !L.sharedDynamic || L.engine) return null;
  if (call.arguments.length !== 3 || call.arguments.some((a) => ts.isSpreadElement(a))) return null;
  const [targetNode, keyNode, descNode] = call.arguments as unknown as [ts.Expression, ts.Expression, ts.Expression];
  const predicted = attrShapeOf(L, L.mapTypeOf(L.typeOf(targetNode)));
  if (predicted === null) return null;
  // The next pass keys the shapes with this index value (live.ts).
  noteKeyedIndex(L, predicted.indexValue!);
  const what = "Object.defineProperty onto an index-signature record";
  const members = descriptorMembers(descNode);
  if (typeof members === "string") L.unsupported("SC1090", descNode, `${what} with ${members}`);
  const lit = literalKey(keyNode);
  const loc = at(call);
  const target = L.lowerExpr(targetNode);
  const shape = attrShapeOf(L, target.type);
  if (shape === null) {
    L.unsupported("SC1090", targetNode, `${what} whose target lowers to '${L.fmt(target.type)}', not its record`);
  }
  const declared = declaredKeys(shape);
  if (lit !== null && declared.includes(lit)) {
    L.unsupported("SC1090", keyNode, `${what} with the key '${lit}', ${S160_WHAT} (SEMANTICS.md S160)`);
  }
  const iv = shape.indexValue!;
  const [declT, r] = bindLocal(L, target, "%rad");
  noteExtrasCore(L, target.type);
  const key0 = L.lowerExpr(keyNode);
  if (key0.type.kind !== "string") {
    L.unsupported("SC1090", keyNode, `${what} with a key of type '${L.fmt(key0.type)}' (only a string key is supported)`);
  }
  // A key that holds undefined is the text "undefined", as Node's ToPropertyKey has it.
  const [declK, k] = bindLocal(L, undefinedAsText(key0, loc), "%rak");
  const stmts: IrStmt[] = [declT, declK];
  // The members in source order: the value in the index value's type, the
  // attributes as jsvals for the table's define.
  let value: (() => IrExpr) | null = null;
  const attrs: { key: string; v: () => IrExpr }[] = [];
  for (const m of members) {
    if (m.key === "value") {
      const [d, v] = bindLocal(L, L.coerceInto(m.value, L.lowerExpr(m.value), iv), "%rav");
      stmts.push(d);
      value = v;
    } else {
      const [d, v] = bindLocal(L, L.jsvalIn(L.lowerExpr(m.value), m.value), "%raa");
      stmts.push(d);
      attrs.push({ key: m.key, v });
    }
  }
  stmts.push({ kind: "exprStmt", expr: present(L, r(), { text: "Object.defineProperty called on non-object" }), loc });
  if (lit === null && declared.length > 0) {
    stmts.push({ kind: "if", cond: namesOneOf(k(), declared, loc), then: [stopAt(L, call, `${what} with a key that is ${S160_WHAT} (SEMANTICS.md S160)`, loc)], else_: null, loc });
  }
  // From here on the record changes (or the define throws).
  const define: IrStmt[] = [];
  const st = L.declareHiddenLocal("%ras", F64);
  const state = (): IrExpr => ref(st.id, F64, loc);
  define.push({ kind: "varDecl", localId: st.id, init: { kind: "call", callee: prepHelper(L, shape, loc), args: [r(), k()], type: F64, loc }, loc });
  const keyGet = (): IrExpr => ({ kind: "recordKeyGet", obj: r(), shapeId: shape.id, key: k(), ...(declared.length > 0 ? { overflowOnly: true } : {}), type: iv, loc }) as IrExpr;
  const keySet = (v: IrExpr): IrStmt => exemptWrite({ kind: "recordKeySet", obj: r(), shapeId: shape.id, key: k(), value: v, ...(declared.length > 0 ? { overflowOnly: true as const } : {}), loc });
  if (value !== null) {
    const same = sameValue(L, keyGet(), value(), iv, loc);
    define.push({
      kind: "if",
      cond: cmp("===", state(), num(LOCKED, loc), loc),
      then: [same === null
        ? stopAt(L, call, `${what} that redefines the value of a read-only, non-configurable key of type '${L.fmt(iv)}' (SEMANTICS.md S160)`, loc)
        : { kind: "if", cond: not(same, loc), then: [throwType(redefineMessage(k(), loc), loc)], else_: null, loc }],
      else_: null,
      loc,
    });
  }
  const desc = L.declareHiddenLocal("%radesc", JSVAL);
  define.push({ kind: "varDecl", localId: desc.id, init: js("objLit", [], loc), loc });
  for (const { key, v } of attrs) {
    define.push({ kind: "exprStmt", expr: js("setProp", [ref(desc.id, JSVAL, loc), v()], loc, { name: key }, VOID), loc });
  }
  define.push({
    kind: "exprStmt",
    expr: { kind: "libCall", fn: "om.defineProperty", args: [tableOf(r(), loc), jsKey(k(), loc), ref(desc.id, JSVAL, loc)], type: JSVAL, loc } as IrExpr,
    loc,
  });
  if (value !== null) {
    // A locked key passed SameValue: it already holds the value.
    define.push({ kind: "if", cond: cmp("!==", state(), num(LOCKED, loc), loc), then: [keySet(value())], else_: null, loc });
  } else {
    const undef: IrExpr = { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc } as IrExpr;
    const holdsUndef = iv.kind === "union" && (L.unions.get(iv.unionId)?.arms ?? []).some((a) => a.kind === UNDEFINED_T.kind);
    define.push({
      kind: "if",
      cond: cmp("===", state(), num(ABSENT, loc), loc),
      then: [holdsUndef
        ? keySet(L.coerceToExpected(undef, iv))
        : stopAt(L, call, `${what} with no 'value' member, adding a key whose undefined the type '${L.fmt(iv)}' cannot hold (SEMANTICS.md S160)`, loc)],
      else_: null,
      loc,
    });
  }
  // process.env's own record takes Node's define for it instead (env-live.ts).
  const onEnv = declared.length === 0 && typeEquals(iv, L.envValueType());
  stmts.push(...(onEnv ? [noteEnvDefine({ kind: "block", body: define, loc }, { r: r(), k: k(), value: value?.() ?? null, attrs: attrs.map((a) => ({ key: a.key, v: a.v() })) })] : define));
  return { kind: "seqExpr", stmts, result: r(), type: target.type, loc };
}

