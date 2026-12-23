/* IteratorClose of an iterator held as a class: what its instances have
 * under `return`, and the call an early close makes of it.
 *
 * As in Node, a close reads the member once: a method, a getter's answer or
 * a field's value. Undefined and null are no return() at all, a function is
 * called, and anything else throws a TypeError. The call passes nothing, so
 * each parameter holds undefined (SEMANTICS.md S119 in a slot whose type
 * has no undefined) and a rest parameter an empty array. An answer that is
 * no object throws a TypeError. The class itself may have no `return` while
 * a subclass declares one: the instance's class decides.
 *
 * A program refused for what a return() contains is lowered again with a
 * stop in its place (close-refusals.ts), so each close first asks for its
 * class.
 *
 * The close is one function per set of members (`%iclose.<n>(it)`), so the
 * loops over one class share it. */
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "./class-info.js";
import type { ParamShape } from "../calls/params.js";
import {
  BOOL, DYN, JSVAL, STRING, VOID, type IrExpr, type IrLocal, type IrStmt, type IrType, type SrcLoc, isUnitType, spellsRest,
} from "../../../ir/nodes.js";
import { liftOut } from "../class-view-calls.js";
import { viewableClass } from "../class-views.js";
import { undefinedIn } from "../exprs/other-key.js";
import { isUndefExpr } from "../exprs/undef-values.js";
import { asDynOperand } from "../exprs/unary.js";
import { concatAll, throwTypeError } from "../lower-dyn-walks.js";
import { closingCall } from "./close-adapters.js";
import { type GenericReturn, genericReturnCall, genericReturnOf, redeclaring } from "./close-generic.js";
import { accessorCall, findMethodOn } from "./hierarchy.js";

/** What the instances of `info` have under `return`. */
interface Closer {
  info: ClassInfo;
  /** A method, a generic one, or a value read (a field, or a getter's
   * answer). */
  member: { params: ParamShape[]; ret: IrType } | GenericReturn | { read: (it: IrExpr, loc: SrcLoc) => IrExpr };
}

function closerOf(L: Lowerer, info: ClassInfo): Closer | null {
  const className = info.def.name;
  const method = findMethodOn(L, info, "return");
  if (method !== null && method.sig.abstract !== true) {
    // (A generator method called and dropped runs nothing.)
    return method.sig.gen !== undefined ? null : { info, member: method.sig };
  }
  const generic = genericReturnOf(L, info);
  if (generic !== null) return { info, member: generic };
  const field = info.fields.get("return");
  if (field !== undefined) {
    if (isUnitType(field) || field.kind === "void") return null;
    return { info, member: { read: (it, loc) => ({ kind: "fieldGet", obj: it, className, field: "return", type: field, loc }) } };
  }
  const getter = findMethodOn(L, info, "get:return");
  if (getter === null || getter.sig.abstract === true) return null;
  return { info, member: { read: (it, loc) => accessorCall(L, className, "get:return", it, [], getter.sig.ret, loc) } };
}

/** The classes at and below `info` whose instances have a return(), each
 * the first on its chain, a generic one after those that redeclare it. */
function closersOf(L: Lowerer, info: ClassInfo): Closer[] {
  const own = closerOf(L, info);
  if (own !== null && "generic" in own.member) return [...redeclaring(info).flatMap((s) => closerOf(L, s) ?? []), own];
  return own !== null ? [own] : info.subclasses.flatMap((s) => closersOf(L, s));
}

/** Can an iterator of the class `info` have a return() that shows? */
export const mayHaveReturn = (L: Lowerer, info: ClassInfo): boolean => closersOf(L, info).length > 0;

const when = (cond: IrExpr, then: IrStmt[], loc: SrcLoc): IrStmt => ({ kind: "if", cond, then, else_: null, loc });
const not = (operand: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand, type: BOOL, loc });
const text = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
export const isNullish = (v: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "dynTest", test: "nullish", value: asDynOperand(v), type: BOOL, loc });
const typeofIs = (v: IrExpr, t: string, loc: SrcLoc): IrExpr =>
  ({ kind: "strEq", negated: false, left: { kind: "jsOp", op: "typeof", args: [v], type: STRING, loc }, right: text(t, loc), type: BOOL, loc });

/** Is `v` undefined? Null when its type has no undefined at all. */
export function undefinedTest(v: IrExpr, loc: SrcLoc): IrExpr | null {
  const k = v.type.kind;
  if (k === "undefinedT") return { kind: "boolLit", value: true, type: BOOL, loc };
  if (k === "dyn" || k === "jsval") return { kind: "dynTest", test: "undefined", value: asDynOperand(v), type: BOOL, loc };
  return isUnitType(v.type) || k === "void" || k === "caught" ? null : isUndefExpr(v, false, loc);
}

/** Node's TypeError for a return() whose answer is no object. */
const noObject = (shown: IrExpr, loc: SrcLoc): IrStmt =>
  throwTypeError(concatAll([text("Iterator result ", loc), shown, text(" is not an object", loc)], loc), loc);

const value = (v: IrExpr, loc: SrcLoc): IrExpr => (v.type.kind === "jsval" ? v : { kind: "jsMarshal", value: v, type: JSVAL, loc });
const shown = (v: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "jsOp", op: "toStr", args: [v], type: STRING, loc });

/** A call of the function `%iclose.<key>(v)`, which checks a dynamic value
 * and returns nothing. */
function check(L: Lowerer, key: string, body: (v: IrExpr) => IrStmt[], v: IrExpr, loc: SrcLoc): IrStmt {
  const name = `%iclose.${key}`;
  if (!L.jsinHelpers.has(name)) {
    L.jsinHelpers.set(name, name);
    L.liftedFns.push({
      name,
      params: [{ localId: "v.0", name: "v", type: JSVAL }],
      returnType: VOID,
      locals: [{ id: "v.0", name: "v", type: JSVAL, mutable: false }],
      body: body({ kind: "varRef", localId: "v.0", type: JSVAL, loc }),
      loc,
    });
  }
  return { kind: "exprStmt", expr: { kind: "call", callee: name, args: [value(v, loc)], type: VOID, loc }, loc };
}

/** The TypeError when the dynamic value `v`, neither undefined nor null, is
 * no function, naming it as V8 does. */
export function needCallable(L: Lowerer, v: IrExpr, loc: SrcLoc): IrStmt {
  const throws = (parts: (string | IrExpr)[]): IrStmt =>
    throwTypeError(concatAll([...parts, " is not a function"].map((p) => (typeof p === "string" ? text(p, loc) : p)), loc), loc);
  return check(L, "callable", (x) => [
    when(typeofIs(x, "function", loc), [{ kind: "return", value: null, loc }], loc),
    when(typeofIs(x, "string", loc), [throws(['string "', shown(x, loc), '"'])], loc),
    when(typeofIs(x, "number", loc), [throws(["number ", shown(x, loc)])], loc),
    when(typeofIs(x, "boolean", loc), [throws(["boolean ", shown(x, loc)])], loc),
    throws([{ kind: "jsOp", op: "typeof", args: [x], type: STRING, loc }]),
  ], v, loc);
}

/** The TypeError when the dynamic value `v`, a return()'s answer, is no
 * object. */
export function needObjectAnswer(L: Lowerer, v: IrExpr, loc: SrcLoc): IrStmt {
  return check(L, "object", (x) => {
    const ok = (t: string): IrStmt => when(typeofIs(x, t, loc), [{ kind: "return", value: null, loc }], loc);
    return [
      when({ kind: "dynTest", test: "null", value: asDynOperand(x), type: BOOL, loc }, [noObject(text("null", loc), loc)], loc),
      ok("object"),
      ok("function"),
      // (ToString throws on a symbol, whose own toString() shows it.)
      when(typeofIs(x, "symbol", loc), [noObject(shown({ kind: "jsOp", op: "callMethod", name: "toString", args: [x], type: JSVAL, loc }, loc), loc)], loc),
      noObject(shown(x, loc), loc),
    ];
  }, v, loc);
}

/** The TypeError when `answer` (a read that may be repeated) is no object.
 * `lax`: its type may not say so, as a function that was passed undefined
 * for a parameter can hand it back. */
function checkAnswer(L: Lowerer, answer: IrExpr, lax: boolean, loc: SrcLoc): IrStmt[] {
  const t = answer.type;
  if (t.kind === "dyn" || t.kind === "jsval") return [needObjectAnswer(L, answer, loc)];
  const undef = (): IrStmt => when(isUndefExpr(answer, false, loc), [noObject(text("undefined", loc), loc)], loc);
  if (t.kind !== "union") return lax ? [undef()] : [];
  const unionId = t.unionId;
  const out = [undef()];
  (L.unions.get(unionId)?.arms ?? []).forEach((arm, tag) => {
    const is: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value: answer, type: BOOL, loc };
    const held: IrExpr = { kind: "unionNarrow", unionId, tag, value: answer, type: arm, loc };
    if (arm.kind === "nullT") out.push(when(is, [noObject(text("null", loc), loc)], loc));
    else if (arm.kind === "string") out.push(when(is, [noObject(held, loc)], loc));
    else if (arm.kind === "f64" || arm.kind === "bool") out.push(when(is, [noObject({ kind: "toString", operand: held, type: STRING, loc }, loc)], loc));
  });
  return out;
}

/** What `made` does with the object a return() answered. */
export type Answered = (answer: IrExpr) => IrStmt[];

/** The body of a close function: its own locals beside the parameter. */
class CloseBody {
  readonly locals: IrLocal[] = [];
  constructor(readonly L: Lowerer, readonly answered: Answered, readonly loc: SrcLoc) {}

  private hold(name: string, value: IrExpr): { decl: IrStmt; ref: IrExpr } {
    const id = `${name}.${this.locals.length}`;
    this.locals.push({ id, name, type: value.type, mutable: false });
    return { decl: { kind: "varDecl", localId: id, init: value, loc: this.loc }, ref: { kind: "varRef", localId: id, type: value.type, loc: this.loc } };
  }

  /** The call of a return(), then what its answer asks for. */
  private called(call: IrExpr, lax: boolean): IrStmt[] {
    const { made, then } = this.parts(call, lax);
    return [made, ...then];
  }

  private parts(call: IrExpr, lax: boolean): { made: IrStmt; then: IrStmt[] } {
    const { L, loc } = this;
    if (call.type.kind === "void" || isUnitType(call.type)) {
      return { made: { kind: "exprStmt", expr: call, loc }, then: [noObject(text(call.type.kind === "nullT" ? "null" : "undefined", loc), loc)] };
    }
    // (A string or boolean slot's undefined reads as its text, S119.)
    const { decl, ref } = this.hold("r", call);
    if (call.type.kind === "string" || call.type.kind === "f64" || call.type.kind === "bool") {
      return { made: decl, then: [noObject({ kind: "toString", operand: ref, type: STRING, loc }, loc)] };
    }
    return { made: decl, then: [...checkAnswer(L, ref, lax, loc), ...this.answered(ref)] };
  }

  private method(info: ClassInfo, params: ParamShape[], ret: IrType, it: IrExpr): IrStmt[] {
    const args = params.map((p) => unpassedFor(this.L, p, this.loc));
    return this.called(accessorCall(this.L, info.def.name, "return", it, args, ret, this.loc), args.length > 0);
  }

  /** The close through a value `v` (a read that may be repeated) that the
   * instance `it` has under `return`. */
  private member(v: IrExpr, it: IrExpr): IrStmt[] {
    const { L, loc } = this;
    const t = v.type;
    if (t.kind === "func") {
      const args = t.params.map((p, i) => unpassed(L, p, spellsRest(t) && i === t.params.length - 1, loc));
      const { made, then } = this.parts({ kind: "callValue", callee: v, args, type: t.ret, loc }, args.length > 0);
      return [when(isUndefExpr(v, true, loc), closingCall(L, { ...v, type: t }, [made], then, loc), loc)];
    }
    if (t.kind === "dyn" || t.kind === "jsval") {
      // `this` is the iterator, for a function that reads it.
      const call: IrExpr = viewableClass(L, it.type) !== null
        ? { kind: "jsOp", op: "callMethod", name: "call", args: [value(v, loc), liftOut(L, it, loc)], type: JSVAL, loc }
        : { kind: "dynCall", callee: asDynOperand(v), calleeName: "iterator.return", args: [], type: DYN, loc };
      return [when(not(isNullish(v, loc), loc), [needCallable(L, v, loc), ...this.called(call, true)], loc)];
    }
    if (t.kind === "union") {
      const unionId = t.unionId;
      return (L.unions.get(unionId)?.arms ?? []).flatMap((arm, tag): IrStmt[] => {
        if (isUnitType(arm)) return [];
        const is: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value: v, type: BOOL, loc };
        return [when(is, this.member({ kind: "unionNarrow", unionId, tag, value: v, type: arm, loc }, it), loc)];
      });
    }
    const scalar = t.kind === "string" || t.kind === "f64" || t.kind === "bool";
    return [when(isUndefExpr(v, true, loc), [scalar ? needCallable(L, v, loc) : throwTypeError(text("object is not a function", loc), loc)], loc)];
  }

  close(c: Closer, it: IrExpr): IrStmt[] {
    const { L, loc } = this;
    const key = closeKey(c.info);
    if (L.closes.stops(key)) return [L.closes.stop(key, L.fmt({ kind: "object", className: c.info.def.name }), loc)];
    if ("params" in c.member) return this.method(c.info, c.member.params, c.member.ret, it);
    if ("generic" in c.member) {
      const call = genericReturnCall(L, c.member, it, (p) => unpassedFor(L, p, loc), loc);
      return this.called(call, call.args.length > 1);
    }
    const read = c.member.read(it, this.loc);
    // (A getter whose answer is undefined or null by type only runs.)
    if (isUnitType(read.type) || read.type.kind === "void") return [{ kind: "exprStmt", expr: read, loc: this.loc }];
    const { decl, ref } = this.hold("m", read);
    return [decl, ...this.member(ref, it)];
  }
}

/** The name of a close through the lowerings of one program, which may
 * number the instances of a generic class differently. */
const closeKey = (info: ClassInfo): string =>
  info.genericInstance === undefined ? info.def.name : `${info.genericInstance.family.def.name}${info.genericInstance.typeArgsText}`;

const unpassedFor = (L: Lowerer, p: ParamShape, loc: SrcLoc): IrExpr => unpassed(L, p.type, p.mode !== "required" && p.mode !== "omittable", loc);

/** What a parameter of type `t` holds when nothing is passed for it. */
function unpassed(L: Lowerer, t: IrType, rest: boolean, loc: SrcLoc): IrExpr {
  if (!rest) return undefinedIn(L, t, loc);
  if (t.kind === "dyn") return { kind: "dynArrLit", elems: [], type: DYN, loc };
  if (t.kind === "jsval") return { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc };
  if (t.kind !== "record") return { kind: "arrayLit", elems: [], type: t, loc };
  // A tuple's record: each position undefined.
  const fields = L.shapes.get(t.shapeId)!.fields.map((f) => ({ name: f.name, value: undefinedIn(L, f.type, loc) }));
  return { kind: "recordLit", fields, type: t, loc };
}

/** IteratorClose of `it`, an instance of `info`, as a call of the function
 * that makes it. `noted` names what `answered` does with the object the
 * return() answered, for the functions to be shared by. */
export function closeIterator(L: Lowerer, info: ClassInfo, it: IrExpr, loc: SrcLoc, noted = "", answered: Answered = () => []): IrStmt {
  const closers = closersOf(L, info);
  const itT: IrType = { kind: "object", className: info.def.name };
  const self: IrExpr = { kind: "varRef", localId: "it.0", type: itT, loc };
  const made = new CloseBody(L, answered, loc);
  // Built for each use: the bodies it calls belong to the caller's reach.
  const body = closers.flatMap((c): IrStmt[] => {
    if (c.info === info) return made.close(c, self);
    const className = c.info.def.name;
    return [when(
      { kind: "instanceOf", value: self, className, type: BOOL, loc },
      // (A generic return() below is asked for before the one above it.)
      [...made.close(c, { kind: "downcast", value: self, type: { kind: "object", className }, loc }), ...("generic" in c.member ? [{ kind: "return" as const, value: null, loc }] : [])],
      loc,
    )];
  });
  const key = `iclose:${noted}:${info.def.name}:${closers.map((c) => c.info.def.name).join()}`;
  let name = L.jsinHelpers.get(key);
  if (name === undefined) {
    name = `%iclose.${L.jsinHelpers.size}`;
    L.jsinHelpers.set(key, name);
    L.liftedFns.push({
      name,
      params: [{ localId: "it.0", name: "it", type: itT }],
      returnType: VOID,
      locals: [{ id: "it.0", name: "it", type: itT, mutable: false }, ...made.locals],
      body,
      loc,
    });
  }
  return { kind: "exprStmt", expr: { kind: "call", callee: name, args: [L.upcastTo(it, info.def.name)], type: VOID, loc }, loc };
}
