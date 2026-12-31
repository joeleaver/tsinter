/* SEMANTICS.md S156: the out-of-line halves of typed integrity, as lifted IR
 * functions (`%ti.<n>`), interned per representation, field, operation and
 * mode.
 *
 *   - a WRITE helper decides one refused-or-not write on a value whose level
 *     is not 0 (the inline guard, integrity-writes.ts, has already read
 *     that): it answers true when the write goes ahead, and otherwise throws
 *     Node's TypeError (strict code, and every define) or answers false
 *     (sloppy code, where the write is silently skipped);
 *   - a PRESENCE helper answers what an isSealed/isFrozen answer needs of a
 *     record beyond its level: 0 when no own property is present, 1 when
 *     only accessor properties are, 2 when a data property is.
 *
 * Presence follows the representation's own rules: a required field is own
 * (or answers through S119 (i)'s flags, plainFieldPresent), an optional one
 * on a shape keeping its GH #132 order answers exactly (orderedPresence),
 * and an optional one on any other shape that holds undefined stops by name
 * (S091: absent and undefined are one state there).
 *
 * A dual member (dual-shape.ts) is an accessor property while either slot is
 * set, and only then: the presence helper reads the slots, and asks about
 * the data field (GH #886: no getter runs) only when both are unset. Below
 * sealed, one accessor already decides the answer, so no data field is
 * asked about (nor stopped on). */
import {
  BOOL, F64, JSVAL, STRING, arrayOf, isUnitType, messageClassName, messageText,
  type IrExpr, type IrRecordShape, type IrStmt, type IrType, type SrcLoc,
} from "../../ir/nodes.js";
import type { ClassInfo } from "./classes/class-info.js";
import { dualMembersOf } from "./dual-shape.js";
import { plainFieldPresent } from "./exprs/holes.js";
import { asDynOperand } from "./exprs/unary.js";
import type { Presence, PresenceTable } from "./integrity-presence.js";
import type { Lowerer } from "./lowerer.js";
import { orderedPresence } from "./record-order/key-walk.js";
import { orderedShape } from "./record-order/shape.js";
import { noteUndecided } from "./record-order/undecided.js";
import {
  S091_STOP, addMessage, defineMessage, deleteMessage, readOnlyMessage, redefineMessage, str,
} from "./integrity-messages.js";

type Field = IrRecordShape["fields"][number];

/** A write the guard may refuse: an assignment, a delete, or a class field
 * initializer's define (of a new field, or of one a base already has). */
export type WriteOp = "set" | "delete" | "defineAdd" | "defineRedefine";

const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const bool = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
const not = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand: e, type: BOOL, loc });
const ge = (left: IrExpr, n: number, loc: SrcLoc): IrExpr => ({ kind: "bin", op: ">=", left, right: num(n, loc), type: BOOL, loc });
const ifThen = (cond: IrExpr, then: IrStmt[], loc: SrcLoc): IrStmt => ({ kind: "if", cond, then, else_: null, loc });
const ret = (value: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "return", value, loc });
const decl = (localId: string, init: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "varDecl", localId, init, loc });
const fence = (message: string, loc: SrcLoc): IrStmt => ({ kind: "runtimeFence", code: "SC1090", message, loc });

/** The level of `o`: 0 extensible, 1 non-extensible, 2 sealed, 3 frozen. */
export const levelOf = (o: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "typedLevel", value: o, type: F64, loc });
/** "The level of `o` is not 0". */
export const leveled = (o: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "typedLevel", value: o, nonzero: true, type: BOOL, loc });

/** Can this field type be asked "do you hold undefined"? */
const testable = (t: IrType): boolean => !isUnitType(t) && t.kind !== "void" && t.kind !== "caught";

/** Is a record or class field a property of the object (not compiler
 * bookkeeping, an accessor's closure slot, or a `#private` field)? */
export const isPropField = (name: string, internal?: true): boolean =>
  internal !== true && !name.startsWith("%") && !name.startsWith("#");

/** Is a record field an accessor property's closure slot? */
const isAccessorSlot = (name: string): boolean => name.startsWith("%get:") || name.startsWith("%set:");

/** The root of `className`'s hierarchy. */
export function classRootOf(L: Lowerer, className: string): ClassInfo | undefined {
  let info = L.classes.get(className);
  while (info?.base) info = info.base;
  return info;
}

/** Every class extending `info`, shallowest first. */
export function descendantsOf(info: ClassInfo): ClassInfo[] {
  const out: ClassInfo[] = [];
  for (let level = info.subclasses; level.length > 0; level = level.flatMap((c) => c.subclasses)) out.push(...level);
  return out;
}

/** How V8 names `o`, an instance of exactly `c`, in a message: the text of
 * the first of the class's steps (class-message-steps.ts) whose member `o`
 * has, else its class's name. A field is a member once it is a property of
 * `o` (integrity-presence.ts). */
function instanceName(L: Lowerer, o: IrExpr, c: ClassInfo, presence: PresenceTable, loc: SrcLoc): IrExpr {
  let out: IrExpr = str(messageText(messageClassName(c.def)), loc);
  const pick = (cond: IrExpr, then: IrExpr, else_: IrExpr): IrExpr => ({ kind: "ternary", cond, then, else_, type: STRING, loc });
  for (const { member, when, text, noFunction } of [...(c.def.messageSteps ?? [])].reverse()) {
    const type = c.fields.get(member);
    if (when === "defined" && type === undefined) continue;
    let has: IrExpr = str(text, loc);
    if (type !== undefined && noFunction !== undefined && noFunction !== text) {
      const self: IrType = { kind: "object", className: c.def.name };
      const obj: IrExpr = o.type.kind === "object" && o.type.className !== c.def.name ? { kind: "downcast", value: o, type: self, loc } : o;
      const value = asDynOperand({ kind: "fieldGet", obj, className: c.def.name, field: member, type, loc });
      has = pick({ kind: "dynTest", test: "function", value, type: BOOL, loc }, has, str(noFunction, loc));
    }
    if (out.kind === "strLit" && has.kind === "strLit" && out.value === has.value) continue;
    const p = when === "always" ? null : presence.presenceOf(c.def.name, member);
    out = p === null ? has : pick(isProperty(o, p, loc), has, out);
  }
  return out;
}

/** "The class field whose presence `p` records is a property of `o`". */
const isProperty = (o: IrExpr, p: Presence, loc: SrcLoc): IrExpr => ({
  kind: "bin", op: ">", left: { kind: "typedLevel", value: o, defined: p.mask, ...(p.word !== undefined ? { word: p.word } : {}), type: F64, loc }, right: num(p.above, loc), type: BOOL, loc,
});

/** The receiver's name in Node's messages: `#<Object>` for a record,
 * `[object Array]` for a tuple, and for a class instance its RUN-TIME
 * class's (an instanceOf chain over the static class's subclasses, the
 * most derived tested first). */
export function receiverName(L: Lowerer, o: IrExpr, presence: PresenceTable, loc: SrcLoc): IrExpr {
  const t = o.type;
  if (t.kind === "record") return str(L.shapes.get(t.shapeId)?.tuple === true ? "[object Array]" : "#<Object>", loc);
  if (t.kind !== "object") throw new Error("lowerer bug: receiverName of a non-composite");
  const info = L.classes.get(t.className);
  if (info === undefined) throw new Error(`lowerer bug: receiverName of unknown class ${t.className}`);
  let out = instanceName(L, o, info, presence, loc);
  for (const d of descendantsOf(info)) {
    out = { kind: "ternary", cond: { kind: "instanceOf", value: o, className: d.def.name, type: BOOL, loc }, then: instanceName(L, o, d, presence, loc), else_: out, type: STRING, loc };
  }
  return out;
}

/** Whether field `f` of record `o` is an own property: statements to run
 * first (the S091 stop) and the test (null: always own). `has`, beside a
 * stop on undefined: "it holds a value", so it is own. */
function fieldPresence(L: Lowerer, o: IrExpr, shape: IrRecordShape, f: Field, what: string, loc: SrcLoc): { pre: IrStmt[]; present: IrExpr | null; has?: IrExpr } {
  const read: IrExpr = { kind: "recordGet", obj: o, shapeId: shape.id, field: f.name, type: f.type, loc };
  noteUndecided(L, shape.id, f.name, loc);
  if (f.optional !== true) return { pre: [], present: plainFieldPresent(read, loc) };
  if (!testable(f.type)) return { pre: [fence(`${what} ${S091_STOP}`, loc)], present: null };
  const has = not({ kind: "isUndef", operand: read, type: BOOL, loc }, loc);
  if (orderedShape(L, shape.id) !== null) return { pre: [], present: orderedPresence(L, o, shape.id, f.name, has, loc) };
  return { pre: [ifThen(not(has, loc), [fence(`${what} ${S091_STOP}`, loc)], loc)], present: null, has };
}

/** "A getter or a setter supplies dual member `name` of `o`". Reads the
 * two closure slots, so runs neither. */
function accessorSupplies(o: IrExpr, shape: IrRecordShape, name: string, loc: SrcLoc): IrExpr {
  const isSet = (slot: string): IrExpr => {
    const f = shape.fields.find((x) => x.name === slot)!;
    return not({ kind: "isUndef", operand: { kind: "recordGet", obj: o, shapeId: shape.id, field: slot, type: f.type, loc }, type: BOOL, loc }, loc);
  };
  return { kind: "logical", op: "||", left: isSet(`%get:${name}`), right: isSet(`%set:${name}`), type: BOOL, loc };
}

/** Interns a lifted helper under `key`. */
export function lift(L: Lowerer, key: string, params: { id: string; type: IrType }[], locals: { id: string; type: IrType }[], retT: IrType, loc: SrcLoc, build: () => IrStmt[]): string {
  const hit = L.retagHelpers.get(key);
  if (hit !== undefined) return hit;
  const name = `%ti.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  L.liftedFns.push({
    name,
    params: params.map((p) => ({ localId: p.id, name: p.id.split(".")[0]!, type: p.type })),
    returnType: retT,
    locals: [...params, ...locals].map((p) => ({ id: p.id, name: p.id.split(".")[0]!, type: p.type, mutable: true })),
    body: build(),
    loc,
  });
  return name;
}

/** On a record whose keys Object.defineProperty gave attributes
 * (record-attrs/), a key's attributes are not its record's level: a
 * non-extensible or sealed record with keys and attributes stops by name
 * before its integrity is answered from the level (SEMANTICS.md S160). */
function attrPresenceStop(o: IrExpr, n: IrExpr, loc: SrcLoc): IrStmt {
  const lv: IrExpr = { kind: "typedLevel", value: o, type: F64, loc };
  const between: IrExpr = { kind: "logical", op: "&&", left: { kind: "bin", op: ">=", left: lv, right: num(1, loc), type: BOOL, loc }, right: { kind: "bin", op: "<", left: lv, right: num(3, loc), type: BOOL, loc }, type: BOOL, loc };
  const table: IrExpr = { kind: "jsOp", op: "truthy", args: [{ kind: "arrExtras", value: o, type: JSVAL, loc }], type: BOOL, loc } as IrExpr;
  const cond: IrExpr = { kind: "logical", op: "&&", left: { kind: "logical", op: "&&", left: between, right: table, type: BOOL, loc }, right: { kind: "bin", op: ">", left: n, right: num(0, loc), type: BOOL, loc }, type: BOOL, loc };
  const message = `Object.isFrozen/isSealed of a sealed or non-extensible index-signature record that Object.defineProperty gave attributes (SEMANTICS.md S160) is not supported yet [SC1090 at ${loc.file}]`;
  return ifThen(cond, [{ kind: "runtimeFence", code: "SC1090", message, loc } as IrStmt], loc);
}

/** `%ti` presence helper of record shape `shapeId`: (o) → 0 | 1 | 2. */
export function presenceHelper(L: Lowerer, shapeId: string, loc: SrcLoc): string {
  const shape = L.shapes.get(shapeId);
  if (shape === undefined) throw new Error(`lowerer bug: presenceHelper of unknown shape ${shapeId}`);
  const recT: IrType = { kind: "record", shapeId };
  return lift(L, `ti.p:${shapeId}`, [{ id: "o.0", type: recT }], [], F64, loc, () => {
    const o = ref("o.0", recT, loc);
    const body: IrStmt[] = [];
    const duals = dualMembersOf(shape);
    const supplied = [...duals].map((name) => accessorSupplies(o, shape, name, loc));
    // Below sealed the answers ask only "any property?": an accessor is one,
    // whatever the data fields would say.
    const unsealed: IrExpr = { kind: "bin", op: "<", left: levelOf(o, loc), right: num(2, loc), type: BOOL, loc };
    for (const accessor of supplied) body.push(ifThen({ kind: "logical", op: "&&", left: unsealed, right: accessor, type: BOOL, loc }, [ret(num(1, loc), loc)], loc));
    // A dual shape's stops come last: a value in any data field answers first.
    const stops: IrStmt[] = [];
    for (const f of shape.fields) {
      if (!isPropField(f.name, f.internal)) continue;
      const p = fieldPresence(L, o, shape, f, "Object.isFrozen/isSealed", loc);
      /** Asks about a dual member's data field only with no accessor set. */
      const asData = (stmts: IrStmt[]): IrStmt[] => (duals.has(f.name) ? [ifThen(not(accessorSupplies(o, shape, f.name, loc), loc), stmts, loc)] : stmts);
      if (p.pre.length > 0 && duals.size > 0) {
        if (p.has !== undefined) body.push(...asData([ifThen(p.has, [ret(num(2, loc), loc)], loc)]));
        stops.push(...asData(p.pre));
        continue;
      }
      body.push(...asData([...p.pre, p.present === null ? ret(num(2, loc), loc) : ifThen(p.present, [ret(num(2, loc), loc)], loc)]));
      if (p.present === null && !duals.has(f.name)) return body;
    }
    if (shape.indexValue !== undefined) {
      const keys: IrExpr = { kind: "recordOvfKeys", obj: o, shapeId, all: true, type: arrayOf(STRING), loc };
      const n: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: keys, args: [], type: F64, loc };
      if (shape.tuple !== true && L.sharedDynamic && L.extrasLive.has(recT)) body.push(attrPresenceStop(o, n, loc));
      body.push(ifThen({ kind: "bin", op: ">", left: n, right: num(0, loc), type: BOOL, loc }, [ret(num(2, loc), loc)], loc));
    }
    body.push(...stops);
    body.push(ret(num(shape.fields.some((f) => isAccessorSlot(f.name)) ? 1 : 0, loc), loc));
    return body;
  });
}

/** One write helper's site: the receiver's type, the field (null: a keyed
 * write, the key a parameter), the operation and the mode. */
export interface WriteSite {
  type: IrType;
  field: string | null;
  op: WriteOp;
  sloppy: boolean;
  /** A keyed write that never names a declared field (recordKeySet's
   * overflowOnly). */
  overflowOnly?: boolean;
  /** Where a class field's presence is recorded (integrity-presence.ts):
   * it is a property of the instance only once the instance's presence
   * word (`word`: a spill word, absent the level slot's), masked by
   * `mask`, is above `above`. Absent: always a property. */
  presence?: Presence;
}

/** SEMANTICS.md S156: the bits of a class instance's level slot that
 * record which of its public fields are properties (integrity-presence.ts);
 * the level sits above them. */
export const PRESENCE_MASK = 2 ** 30 - 1;

/** The `%ti` write helper for `site`: (o) or (o, k) → bool. `table` is the
 * program's one presence table. */
export function writeHelper(L: Lowerer, site: WriteSite, table: PresenceTable, loc: SrcLoc): string {
  const t = site.type;
  const keyed = site.field === null;
  const tag = t.kind === "record" ? `r:${t.shapeId}` : t.kind === "object" ? `c:${t.className}` : null;
  if (tag === null) throw new Error("lowerer bug: writeHelper of a non-composite");
  const sloppy = site.sloppy && (site.op === "set" || site.op === "delete");
  const key = `ti.w:${tag}:${site.field ?? "*"}:${site.op}:${sloppy ? "s" : "x"}${site.overflowOnly === true ? ":o" : ""}${site.presence !== undefined ? `:p${site.presence.mask}.${site.presence.above}${site.presence.word !== undefined ? `.w${site.presence.word}` : ""}` : ""}`;
  const params = [{ id: "o.0", type: t }, ...(keyed ? [{ id: "k.0", type: STRING }] : [])];
  return lift(L, key, params, [{ id: "lv.0", type: F64 }], BOOL, loc, () => {
    const o = ref("o.0", t, loc);
    const k = keyed ? ref("k.0", STRING, loc) : str(site.field!, loc);
    const lv = ref("lv.0", F64, loc);
    const refuse = (message: IrExpr): IrStmt => sloppy
      ? ret(bool(false, loc), loc)
      : { kind: "throw", value: { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc }, loc };
    const recv = (): IrExpr => receiverName(L, o, table, loc);
    const yes = ret(bool(true, loc), loc);
    /** The decision once presence is known (null: present). */
    const decide = (present: IrExpr | null, key: IrExpr): IrStmt[] => {
      switch (site.op) {
        case "set":
          return [
            ...(present === null ? [] : [ifThen(not(present, loc), [refuse(addMessage(key, loc))], loc)]),
            ifThen(ge(lv, 3, loc), [refuse(readOnlyMessage(key, recv(), loc))], loc),
            yes,
          ];
        case "delete":
          return [
            ...(present === null ? [] : [ifThen(not(present, loc), [yes], loc)]),
            ifThen(ge(lv, 2, loc), [refuse(deleteMessage(key, recv(), loc))], loc),
            yes,
          ];
        case "defineAdd":
          return [ifThen(ge(lv, 1, loc), [refuse(defineMessage(key, loc))], loc), yes];
        case "defineRedefine":
          // A base's field that is not a property yet (a first assignment
          // the base never reached) is defined anew.
          return [
            ...(present === null ? [] : [ifThen(not(present, loc), [ifThen(ge(lv, 1, loc), [refuse(defineMessage(key, loc))], loc), yes], loc)]),
            ifThen(ge(lv, 2, loc), [refuse(redefineMessage(key, loc))], loc),
            yes,
          ];
      }
    };
    const body: IrStmt[] = [decl("lv.0", levelOf(o, loc), loc)];
    const what = site.op === "delete" ? "a delete" : "a write";
    if (t.kind === "object") {
      const p = site.presence;
      return [...body, ...decide(p === undefined ? null : isProperty(o, p, loc), k)];
    }
    const shape = L.shapes.get((t as IrType & { kind: "record" }).shapeId)!;
    const declared = shape.fields.filter((f) => isPropField(f.name, f.internal));
    const forField = (f: Field, fk: IrExpr): IrStmt[] => {
      const p = fieldPresence(L, o, shape, f, what, loc);
      return [...p.pre, ...decide(p.present, fk)];
    };
    if (!keyed) {
      const f = declared.find((x) => x.name === site.field);
      if (f === undefined) throw new Error(`lowerer bug: writeHelper of ${shape.id} has no field ${site.field}`);
      return [...body, ...forField(f, k)];
    }
    if (site.overflowOnly !== true) {
      for (const f of declared) {
        body.push(ifThen({ kind: "strEq", negated: false, left: k, right: str(f.name, loc), type: BOOL, loc }, forField(f, str(f.name, loc)), loc));
      }
    }
    const keys: IrExpr = { kind: "recordOvfKeys", obj: o, shapeId: shape.id, all: true, type: arrayOf(STRING), loc };
    const at: IrExpr = { kind: "arrIntrinsic", method: "indexOf", receiver: keys, args: [k], type: F64, loc };
    return [...body, ...decide(ge(at, 0, loc), k)];
  });
}
