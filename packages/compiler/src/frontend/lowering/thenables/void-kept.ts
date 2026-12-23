/* What a `() => void` function gave, kept as a value (SEMANTICS.md S083).
 *
 * In void mode (void-mode.ts) a used void call's value has the frontend's
 * own kind voidResult, laid out as the kept type:
 *
 *   undefined | { %given, %value, %kind }
 *
 *   undefined   the function returned undefined, or nothing
 *   %given      the value as a promise adopts it (given-value.ts): its
 *               Promise<void> or void thenable, or undefined for a value a
 *               promise only fulfils with
 *   %value      the value itself, as the dynamic value it is wherever
 *               `unknown` holds it: a number, null, the live view of an
 *               object, a promise. One with no dynamic form is opaque: a
 *               Map or a generator an opaque view (stmts/throw-value.ts),
 *               a function a stand-in (`opaqueFunction`). Its `typeof`,
 *               truthiness and identity are its own, and any read inside
 *               it stops the program by name
 *   %kind       PLAIN, or ASKS, whose %given is asked of %value when a
 *               promise adopts it (a value that was dynamic already)
 *
 * So whether something else than undefined was returned is recorded where
 * the function returns it, and nothing about it is guessed at compile time.
 * `%value` is made only in a program that reads one (`readsValues`): a
 * value a promise adopts, or that is only compared with undefined, costs no
 * view. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, FN_PROTO_STUB, FORMLESS_FN, type IrExpr, type IrFunction, type IrStmt, type IrType, isUnitType, JSVAL, type SrcLoc, STRING, typeEquals, typeKey, UNDEFINED_T, VOID } from "../../../ir/nodes.js";
import { opaqueView } from "../stmts/throw-value.js";
import { unitEffects } from "../unit-values.js";
import { asGiven, givenIntoDynamic, givenType } from "./given-value.js";
import { defineHelper } from "./helper-fn.js";
import { thenableSlot } from "../../types/thenable-slot.js";
import { eachNode } from "./settle-points.js";
import { undefinedLit, whenArm, wrapArm } from "./settle.js";
import { noteKeptType } from "./kept-kinds.js";

type UnionT = IrType & { kind: "union" };
type RecordT = IrType & { kind: "record" };

const GIVEN = "%given";
const VALUE = "%value";
const KIND = "%kind";
type Kind = "plain" | "asks";

/** Whether the program's void mode is on (void-mode.ts). */
export const voidModeOn = (L: Lowerer): boolean => L.typeCtx.voidMode === true;

/** (Its fields in the canonical order, sorted by name.) */
const recordType = (L: Lowerer): RecordT => ({
  kind: "record",
  shapeId: L.shapes.intern([{ name: GIVEN, type: givenType(L) }, { name: KIND, type: STRING }, { name: VALUE, type: DYN }]),
});

/** The layout of voidResult. */
export function keptType(L: Lowerer): UnionT {
  return { kind: "union", unionId: L.unions.intern([UNDEFINED_T, recordType(L)]) };
}

/** Whether a value of type `t` is dynamic already. */
const isDynamic = (t: IrType): boolean => t.kind === "dyn" || t.kind === "jsval";

const strLit = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
const boolLit = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
const dynTest = (test: "undefined" | "nullish" | "number" | "truthy", value: IrExpr): IrExpr => ({ kind: "dynTest", test, value, type: BOOL, loc: value.loc });
const fence = (message: string, loc: SrcLoc): IrStmt => ({ kind: "runtimeFence", code: "SC1090", message, loc });
const dynUndefined = (loc: SrcLoc): IrExpr => ({ kind: "dynFrom", value: undefinedLit(loc), type: DYN, loc });

/** Nothing: what a function that returned undefined gave. */
export const keptNothing = (L: Lowerer, loc: SrcLoc): IrExpr => wrapArm(L, undefinedLit(loc), keptType(L));

function keptRecord(L: Lowerer, given: IrExpr, value: IrExpr, kind: Kind, loc: SrcLoc): IrExpr {
  const type = recordType(L);
  return wrapArm(L, { kind: "recordLit", fields: [{ name: GIVEN, value: given }, { name: KIND, value: strLit(kind, loc) }, { name: VALUE, value }], type, loc }, keptType(L));
}

const field = (L: Lowerer, record: IrExpr, name: string, type: IrType): IrExpr =>
  ({ kind: "recordGet", obj: record, shapeId: recordType(L).shapeId, field: name, type, loc: record.loc });
const isKind = (L: Lowerer, record: IrExpr, kind: Kind): IrExpr =>
  ({ kind: "strEq", negated: false, left: field(L, record, KIND, STRING), right: strLit(kind, record.loc), type: BOOL, loc: record.loc });

/* ── into the kept type ─────────────────────────────────────────────── */

const reading = new WeakSet<Lowerer>();

/** Notes that the program reads a kept value itself. */
export function noteValueRead(L: Lowerer): void {
  reading.add(L);
}
/** Whether it does. Only once everything is lowered (void-results.ts). */
export const readsValues = (L: Lowerer): boolean => reading.has(L);

/** A returned value nobody reads must never refuse the program, so what
 * its dynamic form runs into is that form's loss, not the program's: the
 * value is kept opaque instead. Three ways, from the finest:
 *
 *   - a conversion that refuses on the spot (`dynamicForm`);
 *   - a pass after lowering that refuses the form where it is made
 *     (`keepWithoutForm`: S125's copy judge, S156's integrity pass);
 *   - any other refusal in a program with such forms: it is lowered again
 *     with none (`madeForms`, asked by lower-entry.ts, and the lowerer's
 *     `keptOpaque`). */

/** `value` as a dynamic value, or null where it has no dynamic form. */
function dynamicForm(L: Lowerer, value: IrExpr): IrExpr | null {
  if (L.keptOpaque && !SCALAR.has(value.type.kind)) return null;
  const before = L.diags.length;
  const lifted = L.coerceToExpected(value, DYN);
  const refused = L.diags.length > before;
  L.diags.length = before;
  if (refused || lifted.type.kind !== "dyn") return null;
  // (A function whose parameters or result cannot cross is one that stops
  // by name once it is anywhere at all: class-views.ts fencedValue.)
  let fenced = false;
  eachNode(lifted, (n) => {
    if (n["kind"] === "call" && String(n["callee"]).startsWith("%fenced.")) fenced = true;
  });
  if (fenced) return null;
  if (!SCALAR.has(value.type.kind)) forms.add(L);
  return lifted;
}
/** The kinds whose dynamic form is the value itself. */
const SCALAR: ReadonlySet<string> = new Set(["f64", "bool", "string", "bigint", "symbol", "nullT"]);

const forms = new WeakSet<Lowerer>();

/** Whether the program holds a dynamic form made only to keep a value. */
export const madeForms = (L: Lowerer): boolean => forms.has(L);

/** The mark on a function's form (a `dynFrom` of it), which stays where the
 * function is returned: an enumerable symbol, so a pass that rebuilds the
 * node by spreading it keeps the mark, and none that walks a node's keys
 * sees it. */
const KEPT_FUNCTION = Symbol("a kept function's dynamic form");

const formHelpers = new WeakMap<Lowerer, Map<string, () => void>>();

const withoutForm = new WeakMap<Lowerer, number>();
/** How many forms `keepWithoutForm` took from the program. */
export const formsTaken = (L: Lowerer): number => withoutForm.get(L) ?? 0;

/** The dynamic form of `v`, whose type it is that has one: made in a helper
 * of its own, so that whatever a later pass makes of its nodes, a refusal
 * in that function is this form's. The form that takes its place there is
 * opaque. */
function formOf(L: Lowerer, v: IrExpr): IrExpr {
  const { loc, type } = v;
  const form = dynamicForm(L, v);
  if (form === null) {
    noteKeptType(L, type, "opaque");
    return opaqueForm(L, v);
  }
  if (SCALAR.has(type.kind)) return form;
  const name = defineHelper(L, `void.form:${typeKey(type)}`, loc, { params: [type], ret: DYN }, (_, held) => [{ kind: "return", value: dynamicForm(L, held!)!, loc }]);
  let helpers = formHelpers.get(L);
  if (helpers === undefined) formHelpers.set(L, (helpers = new Map()));
  if (!helpers.has(name)) {
    const fn = L.liftedFns.find((f) => f.name === name)!;
    const held: IrExpr = { kind: "varRef", localId: fn.params[0]!.localId, type, loc };
    helpers.set(name, () => {
      fn.body = [{ kind: "return", value: opaqueForm(L, held), loc }];
    });
  }
  return { kind: "call", callee: name, args: [v], type: DYN, loc };
}

/** `v`, kept without a dynamic form (a function: `opaqueFunction`). */
const opaqueForm = (L: Lowerer, v: IrExpr): IrExpr =>
  ({ kind: "dynFromJsval", value: opaqueView(L, v, v.loc, "returned"), type: DYN, loc: v.loc });

/** The function `f` as a dynamic value that only stands for it: a function
 * equal to `f` (an adapter of it, IrFunction.adapterOf), whose call, name,
 * length, text and `prototype` stop by name. (Made by a helper, so that presence.ts
 * does not read the adapter's own facts off the box.) */
function opaqueFunction(L: Lowerer, f: IrExpr): IrExpr {
  const { loc } = f;
  noteKeptType(L, f.type, "opaqueFunction");
  const type: IrType & { kind: "func" } = { kind: "func", params: [], ret: VOID };
  const name = defineHelper(L, `${FORMLESS_FN}:${typeKey(f.type)}`, loc, { params: [f.type], ret: type }, (fn, held) => [
    { kind: "return", value: fn.closure([held!], type, () => [fence("calling a '() => void' function's result that is a function with no dynamic form is not supported yet (SEMANTICS.md S083)", loc)], held), loc },
  ]);
  return { kind: "dynFrom", value: { kind: "call", callee: name, args: [f], type, loc }, fnProto: FN_PROTO_STUB, type: DYN, loc };
}

/** Whether a refusal of `node`, in the function `where`, is one of a kept
 * value's dynamic form, which the value then does without. (Such a form is
 * a copy where it is an object's own data, and one the program could tell
 * from the object is refused, SEMANTICS.md S125 and S156. The program never
 * asked for the copy, so it is not the program that is refused.) */
export function keepWithoutForm(L: Lowerer, where: string, node: unknown): boolean {
  const helper = formHelpers.get(L)?.get(where);
  const ofFunction = typeof node === "object" && node !== null && KEPT_FUNCTION in node;
  if (helper === undefined && !ofFunction) return false;
  withoutForm.set(L, formsTaken(L) + 1);
  if (helper !== undefined) {
    helper();
    return true;
  }
  const form = node as Record<string, unknown>;
  const other = opaqueFunction(L, form["value"] as IrExpr);
  for (const k of Reflect.ownKeys(form)) delete form[k as string];
  Object.assign(form, other);
  return true;
}

/** `value`, what a function returned, kept. With `lifts` off (a program
 * that reads no kept value itself) its `%value` only stands for it. */
export function asKept(L: Lowerer, value: IrExpr, lifts = true): IrExpr {
  const kept = keptType(L);
  const { loc, type } = value;
  if (typeEquals(type, kept)) return value;
  noteKeptType(L, type);
  if (isUnitType(type)) {
    const none = wrapArm(L, undefinedLit(loc), givenType(L));
    const result = type.kind === "undefinedT" ? keptNothing(L, loc) : keptRecord(L, none, { kind: "dynFrom", value: { kind: "unitLit", unit: "null", type, loc }, type: DYN, loc }, "plain", loc);
    const stmts = unitEffects(value, loc);
    return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: kept, loc };
  }
  // A function's dynamic form carries its name and length, which only the
  // returned expression shows (lowererb/presence.ts).
  if (type.kind === "func" && lifts) {
    const form = dynamicForm(L, value);
    if (form?.kind === "dynFrom") return asKept(L, { ...form, [KEPT_FUNCTION]: true } as IrExpr);
    if (form !== null) return asKept(L, form);
  }
  const given = givenType(L);
  const how = isDynamic(type) || lifts ? "" : "unread:";
  const name = defineHelper(L, `void.kept:${how}${typeKey(type)}`, loc, { params: [type], ret: kept }, (_, held) => {
    const none: IrStmt = { kind: "return", value: keptNothing(L, loc), loc };
    const give = (g: IrExpr, v: IrExpr, kind: Kind): IrStmt => ({ kind: "return", value: keptRecord(L, g, v, kind, loc), loc });
    if (isDynamic(type)) {
      const v: IrExpr = type.kind === "dyn" ? held! : { kind: "dynFromJsval", value: held!, type: DYN, loc };
      return [
        { kind: "if", cond: dynTest("undefined", v), then: [none], else_: null, loc },
        give(wrapArm(L, undefinedLit(loc), given), v, "asks"),
      ];
    }
    const one = (v: IrExpr): IrStmt[] => {
      if (v.type.kind === "undefinedT") return [none];
      const g = v.type.kind === "nullT" ? wrapArm(L, undefinedLit(loc), given) : asGiven(L, v);
      if (!lifts) return [give(g, { kind: "dynFrom", value: boolLit(true, loc), type: DYN, loc }, "plain")];
      return [give(g, v.type.kind === "func" ? opaqueFunction(L, v) : formOf(L, v), "plain")];
    };
    // A given value is what an earlier function gave, kept by a place of
    // the given type (a field, an element). Its thenable may stand for an
    // object asked for its `then` later (late-given.ts), so it is seen but
    // not read.
    if (typeEquals(type, given)) {
      return [
        ...whenArm(L, held!, UNDEFINED_T, () => [none]),
        ...whenArm(L, held!, thenableSlot(L, VOID).record, (r) => [give(held!, { kind: "dynFromJsval", value: opaqueView(L, r, loc, "returned"), type: DYN, loc }, "plain")]),
        give(held!, givenIntoDynamic(L, held!, DYN), "plain"),
      ];
    }
    // A plain slot may hold its undefined (SEMANTICS.md S119).
    const absent: IrStmt[] = [{ kind: "if", cond: { kind: "isUndef", operand: held!, type: BOOL, loc }, then: [none], else_: null, loc }];
    if (type.kind !== "union") return [...absent, ...one(held!)];
    return [...absent, ...L.unions.get(type.unionId)!.arms.flatMap((arm) => whenArm(L, held!, arm, one)), none];
  });
  return { kind: "call", callee: name, args: [value], type: kept, loc };
}

/* ── out of the kept type ───────────────────────────────────────────── */

/** A helper over the kept value `held`: what `read` answers for the record
 * of a value that is not undefined, and `none` for undefined. */
function over(L: Lowerer, name: string, held: IrExpr, ret: IrType, read: (record: IrExpr) => IrStmt[], none: IrExpr | null): IrExpr {
  const { loc } = held;
  const callee = defineHelper(L, `void.${name}:`, loc, { params: [keptType(L)], ret }, (_, k) => [
    ...whenArm(L, k!, recordType(L), read),
    { kind: "return", value: none, loc },
  ]);
  return { kind: "call", callee, args: [held], type: ret, loc };
}

/** What a promise that adopts `held` adopts, as the given type. */
export function keptGiven(L: Lowerer, held: IrExpr): IrExpr {
  const { loc } = held;
  const given = givenType(L);
  return over(L, "given", held, given, (r) => [
    { kind: "if", cond: isKind(L, r, "asks"), then: [{ kind: "return", value: asGiven(L, field(L, r, VALUE, DYN)), loc }], else_: null, loc },
    { kind: "return", value: field(L, r, GIVEN, given), loc },
  ], wrapArm(L, undefinedLit(loc), given));
}

/** `held`, or nothing where a promise adopts something of it. */
export function keptUnlessAdopted(L: Lowerer, held: IrExpr): IrExpr {
  const { loc } = held;
  const type = keptType(L);
  const callee = defineHelper(L, "void.fulfils:", loc, { params: [type], ret: type }, (_, k) => [
    ...whenArm(L, keptGiven(L, k!), UNDEFINED_T, () => [{ kind: "return", value: k!, loc }]),
    { kind: "return", value: keptNothing(L, loc), loc },
  ]);
  return { kind: "call", callee, args: [held], type, loc };
}

/** The value itself, dynamic. */
export function keptValue(L: Lowerer, held: IrExpr): IrExpr {
  noteValueRead(L);
  const { loc } = held;
  return over(L, "value", held, DYN, (r) => [{ kind: "return", value: field(L, r, VALUE, DYN), loc }], dynUndefined(loc));
}

/** `typeof` the value. */
export function keptTypeof(L: Lowerer, held: IrExpr): IrExpr {
  noteValueRead(L);
  const { loc } = held;
  return over(L, "typeof", held, STRING, (r) => [
    { kind: "return", value: { kind: "jsOp", op: "typeof", args: [{ kind: "jsMarshal", value: field(L, r, VALUE, DYN), type: JSVAL, loc }], type: STRING, loc }, loc },
  ], strLit("undefined", loc));
}

/** Whether the value is undefined, or with `nullish` null too. */
export function keptIsUndefined(L: Lowerer, held: IrExpr, nullish: boolean): IrExpr {
  const { loc } = held;
  if (nullish) noteValueRead(L);
  return over(L, nullish ? "nullish" : "undefined", held, BOOL, (r) => [
    { kind: "return", value: nullish ? dynTest("nullish", field(L, r, VALUE, DYN)) : boolLit(false, loc), loc },
  ], boolLit(true, loc));
}

/** The value's truthiness. */
export function keptTruthy(L: Lowerer, held: IrExpr): IrExpr {
  noteValueRead(L);
  return over(L, "truthy", held, BOOL, (r) => [{ kind: "return", value: dynTest("truthy", field(L, r, VALUE, DYN)), loc: held.loc }], boolLit(false, held.loc));
}

/** Object.is over two dynamic values: SameValue, which is strict equality
 * for all but two numbers. */
export function dynSameValue(L: Lowerer, left: IrExpr, right: IrExpr): IrExpr {
  const { loc } = left;
  const callee = defineHelper(L, "void.same:", loc, { params: [DYN, DYN], ret: BOOL }, (_, a, b) => {
    const num = (value: IrExpr): IrExpr => ({ kind: "dynCheck", value, type: F64, loc });
    return [
      {
        kind: "if",
        cond: { kind: "logical", op: "&&", left: dynTest("number", a!), right: dynTest("number", b!), type: BOOL, loc },
        then: [{ kind: "return", value: { kind: "libCall", fn: "num.sameValue", args: [num(a!), num(b!)], type: BOOL, loc }, loc }],
        else_: null,
        loc,
      },
      { kind: "return", value: { kind: "dynScalarEq", left: a!, right: b!, type: BOOL, loc }, loc },
    ];
  });
  return { kind: "call", callee, args: [left, right], type: BOOL, loc };
}

/** Notes that this lowering may stop by name at `loc` over a kept value:
 * where develop builds the program, void-retry.ts takes that build. */
export function noteStop(L: Lowerer, loc: SrcLoc): void {
  L.voidReads.stops ??= loc;
}

/** The check, a void call, that `held` is undefined: anything else stops
 * the program with `message`, and with `always` undefined too.
 *
 * Whether the undefined that follows makes a difference anyone sees is not
 * known here, so only a program develop does not build runs such a check
 * (`noteStop`). */
export function keptCheck(L: Lowerer, name: string, held: IrExpr, message: string, always = false): IrExpr {
  const { loc } = held;
  noteStop(L, loc);
  const callee = defineHelper(L, `void.${name}:`, loc, { params: [keptType(L)], ret: VOID }, (_, k) => [
    ...(always ? [fence(message, loc)] : whenArm(L, k!, recordType(L), () => [fence(message, loc)])),
    { kind: "return", value: null, loc },
  ]);
  return { kind: "call", callee, args: [held], type: VOID, loc };
}

/* ── places that do not keep the value ──────────────────────────────── */

type Drops = { bodies: { stmts: IrStmt[]; any: () => IrStmt[]; adoptable: () => IrStmt[] }[]; bindsVoid: boolean; castsVoid: boolean };
const drops = new WeakMap<Lowerer, Drops>();
function dropsOf(L: Lowerer): Drops {
  let d = drops.get(L);
  if (d === undefined) drops.set(L, (d = { bodies: [], bindsVoid: false, castsVoid: false }));
  return d;
}

/** Notes the `void` parameters (`(x: void) => …`) of `functions`, the whole
 * lowered program before voidResult is erased. A function nothing reaches is
 * not lowered, and develop built a program with a `void` parameter in one. */
export function noteVoidParameters(L: Lowerer, functions: readonly IrFunction[]): void {
  if (functions.some((fn) => fn.params.some((p) => p.type.kind === "voidResult"))) dropsOf(L).bindsVoid = true;
}

/** Notes a cast of a void value to `undefined` (`g() as undefined`). */
export function noteVoidCast(L: Lowerer): void {
  dropsOf(L).castsVoid = true;
}

/** Whether `callee` is a `keptCheck` helper: its call reads a result, and
 * gives none of its own. */
export const isCheckHelper = (callee: string): boolean => callee.startsWith("%void.narrow.");

/** Whether `callee` is `keptDrop`'s helper for a place that keeps nothing. */
export const isDropHelper = (callee: string): boolean => callee.startsWith("%void.drop.");

/** `held`, whose value goes to a union, field or element that has no place
 * for it and holds undefined instead (`[g()]`, `{ a: g() }`): a void call.
 * With `lost` "other" the place keeps what a promise adopts, and only
 * another value is lost; "cast" says that `held` may have been cast to
 * `undefined`.
 *
 * Reading undefined there is wrong, and still to be fixed: the containers
 * are to hold the value itself (#806). Until then a program without a
 * `void` parameter reads what it did before void mode existed, where the
 * value is often never read at all (`[g()].length`), and one with a `void`
 * parameter, which had no build before, stops by name instead (finishDrops
 * writes the stop). So does one that casts a void value to `undefined`,
 * where such a value loses a promise or a thenable: the type of the place
 * no longer says `void`, so lost-void.ts cannot see that a promise may
 * adopt from it.
 * Those are rules about which programs exist, not guesses about what `held`
 * is: what stops is decided where it runs. (A program of either kind that
 * develop builds is as develop: `noteStop`.) */
export function keptDrop(L: Lowerer, held: IrExpr, lost: "all" | "other" | "cast"): IrExpr {
  const { loc } = held;
  const callee = defineHelper(L, lost === "other" ? "void.dropOther:" : `void.drop:${lost}`, loc, { params: [keptType(L)], ret: VOID }, (_, k) => {
    const stmts: IrStmt[] = [{ kind: "return", value: null, loc }];
    const stop = fence("a '() => void' function's result kept in a union, a field or an element that has no place for the value it returned is not supported yet (SEMANTICS.md S083)", loc);
    dropsOf(L).bodies.push({
      stmts,
      any: () => whenArm(L, k!, recordType(L), () => (lost === "other" ? whenArm(L, keptGiven(L, k!), UNDEFINED_T, () => [stop]) : [stop])),
      adoptable: () => (lost !== "cast" ? [] : [...whenArm(L, keptGiven(L, k!), UNDEFINED_T, () => [{ kind: "return", value: null, loc }]), stop]),
    });
    return stmts;
  });
  return { kind: "call", callee, args: [held], type: VOID, loc };
}

/** Writes the stops of `keptDrop`'s helpers, in a program that has a `void`
 * parameter or a cast to `undefined`. Once everything is lowered. */
export function finishDrops(L: Lowerer): void {
  const d = drops.get(L);
  if (d === undefined || !(d.bindsVoid || d.castsVoid)) return;
  noteStop(L, L.moduleOrder[0] === undefined ? { file: "", start: 0, end: 0 } : { file: L.moduleOrder[0].fileName, start: 0, end: 0 });
  for (const { stmts, any, adoptable } of d.bodies.splice(0)) stmts.unshift(...(d.bindsVoid ? any() : adoptable()));
}

