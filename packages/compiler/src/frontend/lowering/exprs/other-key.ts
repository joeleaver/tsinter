/* The real key of an access whose type named another one (literal-key.ts).
 *
 * `%rec.other.<n>(r, k)` reads the field the key really names, at the type
 * the access was compiled for (a receiver holding its slot's undefined
 * throws Node's TypeError naming the key): the field's value where it fits, undefined
 * where the record has no such key, and a stop by name (SEMANTICS.md S162)
 * where Node's answer cannot be given: the field's type does not fit, the
 * name is an Object.prototype member's, or the record may be a copy that
 * left the key behind (S125). Cold code, one helper per file, record shape
 * and read type, passed the read's line so that a stop names the read
 * that stopped (literalKeyFence). The S125 pass reads a call of it as the
 * plain field read it is (width-uses.ts readsPart), never as a listing of
 * the record's keys: that would refuse programs whose key never changed.
 *
 * Which keys a copy may have left behind is known only once every function
 * is lowered, so the helpers are finished by settleOtherKeys, which runs
 * just before that pass. */
import { protoIndex, protoRecordType } from "../proto-literal/methods.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL, F64, type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, STRING, type SrcLoc, UNDEFINED_T,
  accessorSlotProp, isInternalField, isUnitType, typeEquals, typeKey,
} from "../../../ir/nodes.js";
import { OBJECT_PROTO_NAMES } from "./in-proto.js";
import { type FencePart, S162, literalKeyFence, siteLine, stopStmt, strIs } from "./literal-key.js";
import { isUndefExpr, undefinedAsText } from "./undef-values.js";
import { checkAnswers, convertAnswer, unitIn } from "./other-key-answer.js";
import { undefKeyGuard } from "./undef-guards.js";
import { isFieldless, refuseKeysLost } from "./fieldless-key.js";
import { FunctionCrossings } from "./function-crossings.js";

const ret = (value: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "return", value, loc });
const bool = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
const when = (cond: IrExpr, then: IrStmt[], loc: SrcLoc): IrStmt => ({ kind: "if", cond, then, else_: null, loc });
/** The helper's key text (internOther's `k`). */
const keyParam = (loc: SrcLoc): IrExpr => ({ kind: "varRef", localId: "k.0", type: STRING, loc });
/** The helper's parameter holding the calling read's line. */
const lineParam = (loc: SrcLoc): IrExpr => ({ kind: "varRef", localId: "s.0", type: F64, loc });
const anyOf = (k: IrExpr, names: Iterable<string>, loc: SrcLoc): IrExpr =>
  [...names].map((n) => strIs(k, n, loc)).reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc }));

/** The key text (keyText) a call of a helper passes: the string itself,
 * whose text the helper makes (internOther), so that each read does not
 * carry that code. */
const atHelper = (key: IrExpr): IrExpr =>
  key.kind === "toString" && key.operand.type.kind === "string" && key.hint === undefined && key.stringCall === undefined ? key.operand : key;

/** JavaScript's undefined in a slot of type `t` (S119), for a type that
 * has a place for it. */
export function undefinedIn(L: Lowerer, t: IrType, loc: SrcLoc): IrExpr {
  return unitIn(L, UNDEFINED_T, t, loc) ?? { kind: "slotUndef", type: t, loc };
}

/** Statements ending in `done(v)` with the value of `e` (a read that may
 * be repeated) at type `t` (other-key-answer.ts), or in `unfit` where it
 * has no place there. A union's arms are tested one by one. */
function surfaced(L: Lowerer, e: IrExpr, t: IrType, loc: SrcLoc, done: (v: IrExpr) => IrStmt[], unfit: IrStmt): IrStmt[] {
  const whole = e.type.kind === "union" && !typeEquals(e.type, t) && t.kind !== "dyn" && t.kind !== "jsval" ? null : convertAnswer(L, e, t, loc);
  if (whole !== null) return done(whole);
  if (e.type.kind !== "union") return [unfit];
  const unionId = e.type.unionId;
  let chain: IrStmt[] = [unfit];
  for (const arm of [...(L.unions.get(unionId)?.arms ?? [])].reverse()) {
    const tag = L.armTag(unionId, arm);
    const value: IrExpr = isUnitType(arm)
      ? { kind: "unitLit", unit: arm.kind === "nullT" ? "null" : "undefined", type: arm, loc }
      : { kind: "unionNarrow", unionId, tag, value: e, type: arm, loc };
    const then = surfaced(L, value, t, loc, done, unfit);
    if (then.length === 1 && then[0] === unfit) continue;
    chain = [{ kind: "if", cond: { kind: "unionIsTag", unionId, tag, negated: false, value: e, type: BOOL, loc }, then, else_: chain, loc }];
  }
  return chain;
}

function internOther(L: Lowerer, key0: string, shape: IrRecordShape, first: string, type: IrType, loc: SrcLoc,
  fieldAnswer: (read: IrExpr) => IrStmt[], accessorAnswer: (slot: string) => IrStmt[], miss: IrExpr | null, what: string, undef: "get" | "in", suffix = S162): string {
  // One helper per file: each stop names the file, and the line the
  // calling read passes.
  const key = `${key0}@${loc.file}`;
  const hit = L.otherKeyHelpers.get(key);
  if (hit !== undefined) return hit;
  const name = `%rec.other.${L.otherKeyHelpers.size}`;
  L.otherKeyHelpers.set(key, name);
  const recT: IrType = { kind: "record", shapeId: shape.id };
  const r: IrExpr = { kind: "varRef", localId: "r.0", type: recT, loc };
  const k: IrExpr = { kind: "varRef", localId: "k.0", type: STRING, loc };
  // The key's text (a string slot's undefined is "undefined") is made
  // here, once for every read that shares the helper (atHelper).
  const q: IrExpr = { kind: "varRef", localId: "q.0", type: STRING, loc };
  const body: IrStmt[] = [
    // A receiver holding its slot's undefined throws Node's TypeError,
    // naming the key, before the key meets a field (GH #772).
    undefKeyGuard(L, r, undef, q, loc, true),
    { kind: "varDecl", localId: "k.0", init: undefinedAsText(q, loc), loc },
  ];
  for (const f of [...shape.fields].sort((x, y) => Number(y.name === first) - Number(x.name === first))) {
    const accessor = accessorSlotProp(f.name)?.prop ?? null;
    if (isInternalField(shape, f.name) && accessor === null) continue;
    body.push(when(strIs(k, accessor ?? f.name, loc), accessor !== null ? accessorAnswer(f.name)
      : fieldAnswer({ kind: "recordGet", obj: r, shapeId: shape.id, field: f.name, type: f.type, loc }), loc));
  }
  const locals: IrFunction["locals"] = [
    { id: "r.0", name: "r", type: recT, mutable: false },
    { id: "q.0", name: "key", type: STRING, mutable: false },
    { id: "k.0", name: "k", type: STRING, mutable: false },
    { id: "s.0", name: "line", type: F64, mutable: false },
  ];
  if (shape.indexValue) {
    const at = L.withUndefinedArmOf(shape.indexValue) ?? shape.indexValue;
    locals.push({ id: "v.0", name: "v", type: at, mutable: false });
    const v: IrExpr = { kind: "varRef", localId: "v.0", type: at, loc };
    body.push(
      { kind: "varDecl", localId: "v.0", init: { kind: "recordKeyGet", obj: r, shapeId: shape.id, key: k, overflowOnly: true, type: at, loc }, loc },
      when(present(L, v, loc), fieldAnswer(v), loc),
    );
  }
  body.push(when(protoName(L, k, loc), [literalKeyFence(`${what} a key naming an Object.prototype member the record does not own`, loc, lineParam(loc), suffix)], loc));
  // settleOtherKeys puts the lost keys' stop before the last statement.
  body.push(miss !== null ? ret(miss, loc) : literalKeyFence(`${what} a key the record does not have, whose undefined does not fit the type of the read`, loc, lineParam(loc)));
  checkAnswers(body, type, loc, lineParam(loc), what);
  L.liftedFns.push({
    name,
    params: [{ localId: "r.0", name: "r", type: recT }, { localId: "q.0", name: "key", type: STRING }, { localId: "s.0", name: "line", type: F64 }],
    returnType: type,
    locals,
    body,
    loc,
  });
  L.otherKeys.set(name, { shapeId: shape.id, what });
  return name;
}

/** Does `k` name an Object.prototype member? One function for every
 * helper of the program. */
function protoName(L: Lowerer, k: IrExpr, loc: SrcLoc): IrExpr {
  let callee = L.keyStops.get("\0proto");
  if (callee === undefined) {
    callee = `%key.proto.${L.keyStops.size}`;
    L.keyStops.set("\0proto", callee);
    const q: IrExpr = { kind: "varRef", localId: "k.0", type: STRING, loc };
    L.liftedFns.push({
      name: callee, params: [{ localId: "k.0", name: "k", type: STRING }], returnType: BOOL,
      locals: [{ id: "k.0", name: "k", type: STRING, mutable: false }], loc,
      // One test and return per name: fewer bytes than one `||` chain.
      body: [...[...OBJECT_PROTO_NAMES].map((n) => when(strIs(q, n, loc), [ret(bool(true, loc), loc)], loc)), ret(bool(false, loc), loc)],
    });
  }
  return { kind: "call", callee, args: [k], type: BOOL, loc };
}

/** Does an overflow read that answers undefined for a missing key hold a
 * value? */
function present(L: Lowerer, v: IrExpr, loc: SrcLoc): IrExpr {
  if (v.type.kind === "union") {
    const tag = L.armTag(v.type.unionId, UNDEFINED_T);
    if (tag >= 0) return { kind: "unionIsTag", unionId: v.type.unionId, tag, negated: true, value: v, type: BOOL, loc };
  }
  if (v.type.kind === "dyn") {
    return { kind: "unary", op: "!", operand: { kind: "dynTest", test: "undefined", value: v, type: BOOL, loc }, type: BOOL, loc };
  }
  return isUndefExpr(v, true, loc);
}

/** `r[k]` at type `t`, for a key that is not the one its type named, or
 * may still be it (`first`, tested before the others). */
export function otherKeyRead(L: Lowerer, obj: IrExpr, shape: IrRecordShape, key: IrExpr, t: IrType, loc: SrcLoc, first = ""): IrExpr {
  const what = "a keyed read with";
  // A field's stop names the field by the key itself (the arm compared
  // the two), so the stops of every field share their text (GH #751).
  const unfit = (name: FencePart): IrStmt =>
    literalKeyFence([`${what} a key naming the field '`, name, "', which does not fit the type of the read"], loc, lineParam(loc));
  const callee = internOther(L, `get:${shape.id}:${first}:${typeKey(t)}`, shape, first, t, loc,
    (read) => surfaced(L, read, t, loc, (v) => [ret(v, loc)], unfit(read.kind === "recordGet" ? { held: keyParam(loc), text: read.field } : "of the index signature")),
    (slot) => [unfit(slot)],
    unitIn(L, UNDEFINED_T, t, loc), what, "get");
  return { kind: "call", callee, args: [obj, atHelper(key), siteLine(L, loc)], type: t, loc };
}

/** `r[k]` at type `t`, for a record type without fields: no key is there
 * (fieldless-key.ts, which refuses it where one may have been). Its type has a
 * place for undefined always: a slot's own where it has no other (S119). */
export function keylessRead(L: Lowerer, obj: IrExpr, shape: IrRecordShape, key: IrExpr, t: IrType, loc: SrcLoc): IrExpr & { kind: "call" } {
  const callee = internOther(L, `none:${shape.id}:${typeKey(t)}`, shape, "", t, loc, () => [], () => [], undefinedIn(L, t, loc),
    "a keyed read of a record without fields, with", "get", "(Node answers the inherited member — SEMANTICS.md S162)");
  return { kind: "call", callee, args: [obj, atHelper(key), siteLine(L, loc)], type: t, loc };
}

/** `k in r`, for a key that is not the one its type named. `has` answers
 * for a declared field's read. */
export function otherKeyIn(L: Lowerer, obj: IrExpr, shape: IrRecordShape, key: IrExpr, has: (read: IrExpr) => IrExpr, loc: SrcLoc): IrExpr {
  const callee = internOther(L, `in:${shape.id}`, shape, "", BOOL, loc,
    (read) => [ret(has(read), loc)],
    () => [ret(bool(true, loc), loc)],
    bool(false, loc), "'in' with", "in");
  return { kind: "call", callee, args: [obj, atHelper(key), siteLine(L, loc)], type: BOOL, loc };
}

/** `r[k] = v` for a key that is not the one its type named: the value goes
 * into the field the key names where it fits (`store` builds that write),
 * or beside the fields of an index-signature record; a new key has no
 * place in any other. */
export function otherKeyWrite(L: Lowerer, obj: IrExpr, shape: IrRecordShape, key: IrExpr, value: IrExpr, not: readonly string[], loc: SrcLoc, store: (field: string, v: IrExpr) => IrStmt): IrStmt {
  // (stops are calls, so that a write used as a value stays straight-line)
  const none = stopStmt(L, "a keyed write with a key that names no field of the record the value fits", loc);
  let chain: IrStmt[] = !shape.indexValue ? [none] : surfaced(L, value, shape.indexValue, loc,
    (v) => [{ kind: "recordKeySet", obj, shapeId: shape.id, key, value: v, overflowOnly: true, loc }], none);
  for (const f of [...shape.fields].reverse()) {
    if (not.includes(f.name) || isInternalField(shape, f.name) || accessorSlotProp(f.name) !== null) continue;
    const into = surfaced(L, value, f.type, loc, (v) => [store(f.name, v)], none);
    if (into.length === 1 && into[0] === none) continue;
    chain = [{ kind: "if", cond: strIs(key, f.name, loc), then: into, else_: chain, loc }];
  }
  // A store the program text does not show must not count as one for the
  // S125 pass: it would refuse copies that are right while the key keeps
  // its value. Where the record takes part in a copy, the store stops
  // instead (settleOtherKeys).
  L.otherKeyStores = true;
  const perInstance = L.instantiationContext !== null || L.emitSpecCtx !== null;
  return { kind: "block", body: chain, otherKeyWrite: shape.id, ...(perInstance ? { perInstance } : {}), loc };
}

/** Expression kinds whose record, if they answer one, is another
 * expression's or one the program itself built: they leave no key behind.
 * A record from any other kind (the runtime, the host, a dynamic value
 * checked into a type) may have had keys its type does not name. */
const KEEPS_KEYS = new Set([
  "varRef", "recordLit", "recordGet", "recordKeyGet", "fieldGet", "arrayGet", "unionWrap", "unionNarrow", "unionDisc", "unionKeyGet",
  "ternary", "logical", "nullish", "orDefault", "seqExpr", "optChain", "chainRecv", "assignExpr", "call", "callValue", "virtualCall", "new",
  "newValue", "arrayLit", "arrayNewLen", "arrIntrinsic", "mapIntrinsic", "mapNew", "setIntrinsic", "setNew", "awaitExpr", "awaitUnionExpr",
  "closure", "slotUndef", "upcast", "present", "downcast", "genResume", "yieldExpr", "newPromise", "promiseWithResolvers", "promiseVoidWiden",
  "classRef", "selfRef", "arityWiden", "dynFrom",
]);

/** An interned lowering helper (`%rec.width.3`): a record it builds or
 * writes to gets its fields from the arguments. `%init.<n>` is a module's
 * own top-level code. */
const HELPER = /^%(?!init\.)[a-z][a-z0-9]*(\.[A-Za-z]+)*\.\d+$/;

/** Finishes the helpers above over the finished function list. */
export function settleOtherKeys(L: Lowerer, functions: readonly IrFunction[]): void {
  if (L.otherKeys.size === 0 && !L.otherKeyStores) return;
  const { lost, copied, stores, remade, crossed } = keysLeftBehind(L, functions);
  const restLost = [...L.emptyRests].some((id) => lost.has(id) || crossed.has(id));
  refuseKeysLost(L, functions, (id) => restLost || lost.has(id) || remade.has(id) || crossed.has(id));
  for (const fn of functions) {
    const helper = L.otherKeys.get(fn.name);
    const names = helper === undefined ? undefined : lost.get(helper.shapeId);
    if (helper === undefined || names === undefined) continue;
    L.runtimeFences.noteStop(`key ${fn.loc.file} ${helper.what} ${names === "any" ? "any" : [...names].sort().join()}`);
    const stop = literalKeyFence(`${helper.what} a key this record may have lost in a copy (S125)`, fn.loc, lineParam(fn.loc));
    const k: IrExpr = { kind: "varRef", localId: "k.0", type: STRING, loc: fn.loc };
    if (names === "any") fn.body.splice(-1, 1, stop);
    else fn.body.splice(-1, 0, when(anyOf(k, names, fn.loc), [stop], fn.loc));
  }
  const liftedBefore = L.liftedFns.length;
  for (const b of stores) {
    const stops = copied.has(b.otherKeyWrite!);
    L.storeStops.writes.push({ place: `${b.loc.file}\0${b.loc.start}\0${b.loc.end}`, stops, perInstance: b.perInstance === true });
    if (!stops) continue;
    L.runtimeFences.noteStop(`store ${b.loc.file} ${b.loc.start}`);
    b.body = [stopStmt(L, "a keyed write to another field of a record the program copies (S125)", b.loc)];
  }
  for (const f of L.liftedFns.slice(liftedBefore)) L.storeStops.names.add(f.name);
}

type Names = Set<string> | "any";

/** The locals a function tests with an exact jsFits, by local and target
 * type. A local also tested with `width` (keys left out) is not one. */
function exactFits(body: readonly IrStmt[]): Set<string> {
  const exact = new Set<string>();
  const wide = new Set<string>();
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const r = n as Record<string, unknown>;
    const v = r["value"] as IrExpr | undefined;
    if (r["kind"] === "jsFits" && v?.kind === "varRef") {
      (r["width"] === true ? wide : exact).add(`${v.localId}\0${typeKey(r["target"] as IrType)}`);
    }
    for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") visit(r[key]);
  };
  visit(body);
  for (const k of wide) exact.delete(k);
  return exact;
}

/** Per record shape, the keys a value of it may have had in Node besides
 * its own ("any" where they are not known by name): every copy into the
 * shape counts, the runtime's and a dynamic value's too. With the shapes
 * any copy reads or makes, the writes of other keys, and the shapes without
 * fields that something else than a literal `{}` makes a record of (`remade`):
 * what a rest or a copy without fields left behind shows in none of them.
 * `crossed`: the shapes a function's own conversion makes, and their copies
 * (function-crossings.ts). Only a read of a record without fields asks for
 * them: the others would refuse or stop what runs. */
function keysLeftBehind(L: Lowerer, functions: readonly IrFunction[]): {
  lost: Map<string, Names>; copied: Set<string>; stores: (IrStmt & { kind: "block" })[]; remade: Set<string>; crossed: ReadonlySet<string>;
} {
  const lost = new Map<string, Names>([...L.keysLeftOut].map((id) => [id, "any"]));
  for (const lit of protoIndex(L)?.all ?? []) { // its methods are no keys of the record
    const t = protoRecordType(L, lit);
    if (t !== null) lost.set(t.shapeId, "any");
  }
  const copied = new Set<string>();
  const remade = new Set<string>();
  const stores: (IrStmt & { kind: "block" })[] = [];
  const crossings = L.fieldlessReads.length > 0 ? new FunctionCrossings(L) : null;
  /** `own`: the source's fields the target lacks are left behind too. */
  const flows = new Map<string, { from: string; to: string; own: boolean }>();
  const flow = (from: string, to: string, own: boolean): void => {
    if (from !== to) flows.set(`${from}>${to}>${own}`, { from, to, own });
  };
  const shapesOf = new Map<string, readonly string[]>();
  const shapesIn = (t: IrType): readonly string[] => {
    const key = typeKey(t);
    const hit = shapesOf.get(key);
    if (hit) return hit;
    const out = new Set<string>();
    const seen = new Set<string>();
    const visit = (x: IrType): void => {
      if (seen.has(typeKey(x))) return;
      seen.add(typeKey(x));
      if (x.kind === "record") {
        out.add(x.shapeId);
        const s = L.shapes.get(x.shapeId);
        for (const f of s?.fields ?? []) visit(f.type);
        if (s?.indexValue) visit(s.indexValue);
      } else if (x.kind === "union") {
        for (const a of L.unions.get(x.unionId)?.arms ?? []) visit(a);
      } else if (x.kind !== "func") {
        for (const v of Object.values(x)) {
          if (v && typeof v === "object" && typeof (v as { kind?: unknown }).kind === "string") visit(v as IrType);
        }
      }
    };
    visit(t);
    const list = [...out];
    shapesOf.set(key, list);
    return list;
  };
  const unknown = (t: IrType): void => {
    for (const id of shapesIn(t)) {
      lost.set(id, "any");
      copied.add(id);
    }
  };
  /** The shapes a field's value is read out of under the field's own name
   * (a spread, a rest): what those had lost, the new record lacks too. A
   * class instance read the same way (a rest of an instance) may be a
   * subclass's: its own fields are left behind (`classes`). */
  const sources = (n: unknown, field: string, out: Set<string>, classes: Set<string>): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((x) => sources(x, field, out, classes));
    const r = n as Record<string, unknown>;
    if (r["kind"] === "recordGet" && r["field"] === field) out.add(r["shapeId"] as string);
    if (r["kind"] === "fieldGet" && r["field"] === field) classes.add(r["className"] as string);
    for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") sources(r[key], field, out, classes);
  };
  /** The own fields an instance typed as `name` may have beyond the
   * class's: its subclasses' ("any" for a runtime class). */
  const subclassFields = (name: string): Names => {
    const defs = [...L.classes.values()].map((c) => c.def);
    if (defs.find((d) => d.name === name)?.runtime) return "any";
    const mine = new Set(defs.find((d) => d.name === name)?.fields.map((f) => f.name));
    const out = new Set<string>();
    const below = (base: string): void => {
      for (const d of defs) {
        if (d.base !== base) continue;
        for (const f of d.fields) if (!mine.has(f.name)) out.add(accessorSlotProp(f.name)?.prop ?? f.name);
        below(d.name);
      }
    };
    below(name);
    return out;
  };
  const leaves = (to: string, names: Names): void => {
    const have = lost.get(to);
    if (have === "any") return;
    if (names === "any") return void lost.set(to, "any");
    if (names.size === 0) return;
    lost.set(to, new Set([...(have ?? []), ...names]));
  };
  let params: IrType[] | null = null; // of the lowering helper being walked
  let fits = new Set<string>(); // of the function being walked (exactFits)
  /** A typed copy of a dynamic value the function first tested to hold
   * exactly the type's keys (jsFits without `width`: the speculative exit
   * of `const j: M = JSON.parse(text)`) has every key the value had. */
  const exactExit = (r: Record<string, unknown>): boolean => {
    const v = r["value"] as IrExpr | undefined;
    return r["kind"] === "jsExit" && v?.kind === "varRef" && fits.has(`${v.localId}\0${typeKey(r["type"] as IrType)}`);
  };
  const built = (to: string): void => {
    if (params === null) return;
    for (const p of params) {
      for (const id of shapesIn(p)) copied.add(id);
      if (p.kind === "record") flow(p.shapeId, to, true);
      else if (p.kind === "union") {
        for (const a of L.unions.get(p.unionId)?.arms ?? []) {
          if (a.kind === "record") flow(a.shapeId, to, true);
          else if (a.kind === "object" || a.kind === "dyn" || a.kind === "jsval") lost.set(to, "any");
        }
      } else if (p.kind === "object" || p.kind === "dyn" || p.kind === "jsval") lost.set(to, "any");
      else if (p.kind === "array" || p.kind === "map") for (const id of shapesIn(p)) flow(id, to, true);
    }
    copied.add(to);
  };
  const walk = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    const r = n as Record<string, unknown>;
    const kind = r["kind"];
    if (kind === "block" && r["otherKeyWrite"] !== undefined) stores.push(n as IrStmt & { kind: "block" });
    else if (kind === "recordLit") {
      const to = (r["type"] as IrType & { kind: "record" }).shapeId;
      built(to);
      if (isFieldless(L.shapes.get(to)) && !L.keylessLiterals.has(n as IrExpr)) remade.add(to);
      for (const f of r["fields"] as { name: string; value: IrExpr }[]) {
        const from = new Set<string>();
        const classes = new Set<string>();
        sources(f.value, f.name, from, classes);
        for (const id of from) flow(id, to, false);
        for (const c of classes) leaves(to, subclassFields(c));
      }
    } else if (kind === "recordSet") built(r["shapeId"] as string);
    const type = r["type"] as IrType | undefined;
    if (type !== undefined && typeof kind === "string" && r["loc"] !== undefined && !KEEPS_KEYS.has(kind) && !exactExit(r)) unknown(type);
    if (crossings !== null && typeof kind === "string") crossings.note(r, KEEPS_KEYS.has(kind));
    for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") walk(r[key]);
  };
  for (const fn of functions) {
    if (L.otherKeys.has(fn.name)) continue;
    params = HELPER.test(fn.name) ? fn.params.map((p) => p.type) : null;
    fits = exactFits(fn.body);
    walk(fn.body);
  }
  // A copy of a copy left behind what the first one did.
  for (let changed = true; changed;) {
    changed = false;
    for (const { from, to, own } of flows.values()) {
      const have = lost.get(to) ?? new Set<string>();
      if (have === "any") continue;
      const src = L.shapes.get(from);
      const before = lost.get(from);
      if (before === "any" || src === undefined || (own && src.indexValue)) {
        lost.set(to, "any");
        changed = true;
        continue;
      }
      const target = L.shapes.get(to);
      const names = new Set(target?.fields.map((f) => accessorSlotProp(f.name)?.prop ?? f.name));
      const more = [...(own ? src.fields.map((f) => accessorSlotProp(f.name)?.prop ?? f.name) : []), ...(before ?? [])]
        .filter((n) => !names.has(n) && !have.has(n));
      if (more.length === 0) continue;
      for (const n of more) have.add(n);
      lost.set(to, have);
      changed = true;
    }
  }
  const crossed = crossings?.shapes ?? new Set<string>();
  for (const from of crossed) for (const f of flows.values()) if (f.from === from) crossed.add(f.to);
  return { lost, copied, stores, remade, crossed };
}
