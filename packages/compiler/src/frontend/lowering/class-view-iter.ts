/* The iterator of a class instance held in a dynamic value (GH #655): a
 * class-instance view (class-views.ts) and a user error's mirror
 * (class-error-views.ts) of a class with `[Symbol.iterator]()` answer the
 * reserved key ITER_PROBE with a CURSOR over a fresh iterator, and the
 * dynamic world's walks (dynb/iter-cursor.ts) drive it. Any other class
 * answers undefined there, so it stays not iterable, as in Node.
 *
 * The cursor is one function `(op, v)` closing over the open iterator:
 *
 *   0 advance: next(); answers whether there is a value;
 *   1 the value the last advance reached;
 *   2 IteratorClose: return(), unless the iterator is done or threw;
 *   3 the consumer of a `yield*` asked for `.return()`;
 *   4 the consumer of a `yield*` asked for `.throw()`;
 *   5 `v` is what the next advance passes to next() (`yield*`).
 *
 * An iterator is done from the moment next() is called until it answers a
 * value, so one that throws is never closed (the specification's
 * [[Done]]). Two families:
 *   - `[Symbol.iterator]()` answering a generator in the IR (a generator
 *     method, or one returning an `Iterator<T>`: lower-iterables.ts) is
 *     driven by genResume;
 *   - any other iterator object is lifted into the dynamic world once and
 *     driven there by its own `next` and `return`.
 * What the iterator's `return()` answers a `yield*` that a loop's close
 * unwinds goes to the generator (delegate-close.ts).
 * A form neither covers stops by name when a walk opens it. */
import type { Lowerer } from "./lowerer.js";
import * as ts from "../ts7/adapter.js";
import { chainOf, fence, undef } from "./class-views.js";
import { liftOut, methodCall } from "./class-view-calls.js";
import type { ClassInfo } from "./classes/class-info.js";
import { extractYieldValue, resultRecordOf } from "./lower-generators.js";
import { isNullish, needCallable, needObjectAnswer } from "./classes/iterator-close.js";
import { ANSWER, RETURNS, closingResume, delegateMayClose, noteAnswer, noteIs, readNote, setDelegated, setNote, setTarget } from "./delegate-close.js";
import { BOOL, DYN, F64, ITER_CURSOR, JSVAL, STRING, type IrExpr, type IrLocal, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";

type GenType = IrType & { kind: "generator" };

/** Is `name` spelled `[Symbol.iterator]`? */
function namesSymbolIterator(name: ts.Node | undefined): boolean {
  if (name === undefined || !ts.isComputedPropertyName(name)) return false;
  let e = name.expression;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return ts.isPropertyAccessExpression(e) && e.name.text === "iterator" && ts.isIdentifier(e.expression) && e.expression.text === "Symbol";
}

/** Does this class declare an instance member `[Symbol.iterator]`? */
function declaresIterator(decl: ts.ClassLikeDeclaration): boolean {
  return (decl.members as ts.NodeArray<ts.ClassElement>).some(
    (m) =>
      namesSymbolIterator((m as { name?: ts.Node }).name) &&
      !(ts.canHaveModifiers(m) && ts.getCombinedModifierFlags(m as unknown as ts.Declaration) & (ts.ModifierFlags.Static | ts.ModifierFlags.Abstract)),
  );
}

const iterableClassSeen = new WeakMap<Lowerer, boolean>();

/** Does the program declare a class whose instances iterate, or share a
 * match with dynamic code (LowererMode.matchRows: matchAll's one-shot
 * iterator may be among them, regex/match-iterator.ts)? Only then can a
 * dynamic value's walk meet an iterator it must step position by
 * position, so only then do the dynamic for-of and destructuring carry
 * the steps that close an iterator. */
export function dynamicWalkMayClose(L: Lowerer): boolean {
  if (!L.sharedDynamic) return false;
  if (L.matchRows) return true;
  let seen = iterableClassSeen.get(L);
  if (seen === undefined) {
    seen = false;
    for (const sf of L.moduleOrder) {
      ts.walkPreorder(sf, (n) => {
        if (!seen && (ts.isClassDeclaration(n) || ts.isClassExpression(n)) && declaresIterator(n)) seen = true;
        return seen ? "skip" : undefined;
      });
      if (seen) break;
    }
    iterableClassSeen.set(L, seen);
  }
  return seen;
}

/** A cursor of an instance of exactly class `info`: `%citer.<n>(x)`, or
 * null when the class has no `[Symbol.iterator]`. */
export function classCursorOf(L: Lowerer, info: ClassInfo, x: IrExpr, loc: SrcLoc): IrExpr | null {
  if (!chainOf(info).some((c) => c.decl !== null && declaresIterator(c.decl))) return null;
  const key = `citer:${info.def.name}`;
  let name = L.jsinHelpers.get(key);
  if (!name) {
    name = `%citer.${L.jsinHelpers.size}`;
    L.jsinHelpers.set(key, name);
    buildOpener(L, info, name, loc);
  }
  return { kind: "call", callee: name, args: [x], type: JSVAL, loc };
}

const OP: IrType = { kind: "func", params: [F64, JSVAL], ret: JSVAL };

function buildOpener(L: Lowerer, info: ClassInfo, name: string, loc: SrcLoc): void {
  const t: IrType = { kind: "object", className: info.def.name };
  const label = info.def.name.replace(/^%m\d+\./, "").replace(/^%/, "");
  const x = (): IrExpr => ({ kind: "varRef", localId: "x.0", type: t, loc });
  const ret = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
  const found = L.findMethodOn(info, "sym:iterator");
  const xLocal: IrLocal = { id: "x.0", name: "x", type: t, mutable: false };
  const push = (body: IrStmt[], locals: IrLocal[] = []): void => {
    L.liftedFns.push({ name, params: [{ localId: "x.0", name: "x", type: t }], returnType: JSVAL, locals: [xLocal, ...locals], body, loc });
  };
  const sig = found?.sig;
  const open = sig !== undefined && sig.params.length === 0 && sig.async !== true ? methodCall(L, info, "sym:iterator", x(), [], loc) : null;
  const driver = open === null ? null : open.type.kind === "generator" ? generatorDriver(L, open, loc) : objectDriver(L, open, label, loc);
  if (driver === null) {
    push([
      fence(`iterating a '${label}' instance held in a dynamic value through this form of '[Symbol.iterator]' is not supported yet`, loc),
      ret(undef(loc)),
    ]);
    return;
  }
  const state: IrLocal[] = [
    { id: "it.0", name: "it", type: driver.itT, mutable: false, boxed: true },
    { id: "cur.0", name: "cur", type: JSVAL, mutable: true, boxed: true },
    { id: "done.0", name: "done", type: BOOL, mutable: true, boxed: true },
    { id: "sent.0", name: "sent", type: JSVAL, mutable: true, boxed: true },
  ];
  const done = (): IrExpr => ({ kind: "varRef", localId: "done.0", type: BOOL, loc });
  const setDone = (value: boolean): IrStmt => ({ kind: "assign", localId: "done.0", value: { kind: "boolLit", value, type: BOOL, loc }, loc });
  const answer = (b: boolean): IrStmt => ret({ kind: "jsMarshal", value: { kind: "boolLit", value: b, type: BOOL, loc }, type: JSVAL, loc });
  const onOp = (op: number, then: IrStmt[]): IrStmt => ({
    kind: "if",
    cond: { kind: "bin", op: "===", left: { kind: "varRef", localId: "op.0", type: F64, loc }, right: { kind: "numLit", value: op, type: F64, loc }, type: BOOL, loc },
    then,
    else_: null,
    loc,
  });
  const ifDone = (then: IrStmt[]): IrStmt => ({ kind: "if", cond: done(), then, else_: null, loc });
  const fnName = `${name}.cur`;
  L.liftedFns.push({
    name: fnName,
    params: [{ localId: "op.0", name: "op", type: F64 }, { localId: "v.0", name: "v", type: JSVAL }],
    returnType: JSVAL,
    captures: state.map((s) => ({ localId: s.id, name: s.name, type: s.type })),
    locals: [
      ...state,
      { id: "op.0", name: "op", type: F64, mutable: false },
      { id: "v.0", name: "v", type: JSVAL, mutable: false },
      ...driver.locals,
    ],
    body: [
      onOp(ITER_CURSOR.advance, [
        ifDone([answer(false)]),
        setDone(true),
        ...driver.advance([answer(false)]),
        { kind: "assign", localId: "cur.0", value: driver.value, loc },
        setDone(false),
        answer(true),
      ]),
      onOp(ITER_CURSOR.value, [ret({ kind: "varRef", localId: "cur.0", type: JSVAL, loc })]),
      onOp(ITER_CURSOR.send, [{ kind: "assign", localId: "sent.0", value: { kind: "varRef", localId: "v.0", type: JSVAL, loc }, loc }, ret(undef(loc))]),
      ifDone([ret(undef(loc))]),
      setDone(true),
      onOp(ITER_CURSOR.close, [...driver.close, ret(undef(loc))]),
      ...(delegateMayClose(L) ? [onOp(ITER_CURSOR.delegateReturn, [...driver.delegateReturn(label), ret(undef(loc))])] : []),
      ...driver.delegateThrow(label),
      ret(undef(loc)),
    ],
    loc,
  });
  push(
    [
      { kind: "varDecl", localId: "it.0", init: driver.open, loc },
      ...driver.opened,
      { kind: "varDecl", localId: "cur.0", init: undef(loc), loc },
      { kind: "varDecl", localId: "done.0", init: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
      { kind: "varDecl", localId: "sent.0", init: undef(loc), loc },
      ret({ kind: "jsMarshal", value: { kind: "closure", fnName, captures: state.map((s) => s.id), type: OP, loc }, type: JSVAL, loc }),
    ],
    state,
  );
}

/** One family's steps, over the captured iterator `it.0`. */
interface Driver {
  itT: IrType;
  open: IrExpr;
  /** Checks run once, after the open. */
  opened: IrStmt[];
  locals: IrLocal[];
  /** next(), running `finished` when its result is done. */
  advance: (finished: IrStmt[]) => IrStmt[];
  /** The value of the result `advance` read. */
  value: IrExpr;
  close: IrStmt[];
  /** A `yield*`'s consumer returned; the parameter `v` says whether it
   * passed the delegating generator a return value (delegate-close.ts,
   * whose %delegate this leaves for a loop's close). */
  delegateReturn: (label: string) => IrStmt[];
  delegateThrow: (label: string) => IrStmt[];
}

/** The stop for a `yield*` whose delegate answered a `.return()` with a
 * result the delegating generator would have to act on. */
function returnResultFence(label: string, loc: SrcLoc): IrStmt {
  return fence(`'yield*' over a '${label}' instance held in a dynamic value whose iterator answers '.return()' with a value, or keeps going, is not supported yet`, loc);
}

function when(cond: IrExpr, then: IrStmt[], loc: SrcLoc): IrStmt {
  return { kind: "if", cond, then, else_: null, loc };
}
const not = (operand: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand, type: BOOL, loc });
const truthy = (v: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "jsOp", op: "truthy", args: [v], type: BOOL, loc });
const typeofIs = (v: IrExpr, t: string, loc: SrcLoc): IrExpr => ({
  kind: "strEq",
  negated: false,
  left: { kind: "jsOp", op: "typeof", args: [v], type: STRING, loc },
  right: { kind: "strLit", value: t, type: STRING, loc },
  type: BOOL,
  loc,
});

function generatorDriver(L: Lowerer, open: IrExpr, loc: SrcLoc): Driver | null {
  const genT = open.type as GenType;
  // A generator whose yields read typed sent values has no undefined to
  // take from a walk (the typed for-of refuses it too).
  if (genT.nextT.kind !== "undefinedT" && genT.nextT.kind !== "dyn") return null;
  const recT = resultRecordOf(L, genT);
  const valueT = L.shapes.get(recT.shapeId)!.fields.find((f) => f.name === "value")!.type;
  const it: IrExpr = { kind: "varRef", localId: "it.0", type: genT, loc };
  const r: IrExpr = { kind: "varRef", localId: "r.0", type: recT, loc };
  const value: IrExpr = { kind: "recordGet", obj: r, shapeId: recT.shapeId, field: "value", type: valueT, loc };
  const doneField: IrExpr = { kind: "recordGet", obj: r, shapeId: recT.shapeId, field: "done", type: BOOL, loc };
  const element = extractYieldValue(L, genT, valueT, value, loc);
  if (element === null) return null;
  const resume = (mode: "next" | "return", arg: IrExpr | null): IrExpr => ({ kind: "genResume", mode, gen: it, arg, type: recT, loc });
  const sent: IrExpr | null = genT.nextT.kind === "dyn" ? { kind: "dynFromJsval", value: { kind: "varRef", localId: "sent.0", type: JSVAL, loc }, type: DYN, loc } : null;
  // An adapted iterator object's return() answers inside its adapter, which
  // notes what it saw.
  const noted = (op: ">" | "===", n: number): IrExpr => noteIs(readNote(L, "%iterclose", loc), op, n, loc);
  const w: IrExpr = { kind: "varRef", localId: "w.0", type: F64, loc };
  const shownValue = liftOut(L, value, loc);
  // What the generator's own `yield*` was answered (delegate-close.ts).
  const told: IrExpr = { kind: "varRef", localId: "l.0", type: JSVAL, loc };
  return {
    itT: genT,
    open,
    opened: [],
    locals: [{ id: "r.0", name: "r", type: recT, mutable: true }, { id: "w.0", name: "w", type: F64, mutable: false }, { id: "l.0", name: "l", type: JSVAL, mutable: false }],
    advance: (finished) => [{ kind: "varDecl", localId: "r.0", init: resume("next", sent), loc }, when(doneField, finished, loc)],
    value: liftOut(L, element, loc),
    close: closingResume(L, { kind: "exprStmt", expr: resume("return", null), loc }, loc),
    delegateReturn: (label) => {
      const goesOn = [setNote(L, "%delegate", ANSWER.goesOn, loc)];
      const valued = when(not(typeofIs(shownValue, "undefined", loc), loc), [setDelegated(L, shownValue, loc), setNote(L, "%delegate", ANSWER.value, loc)], loc);
      return [
        { kind: "varDecl", localId: "w.0", init: readNote(L, "%genret", loc), loc },
        setNote(L, "%iterclose", ANSWER.none, loc),
        { kind: "varDecl", localId: "l.0", init: { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc }, loc },
        setTarget(L, told, loc),
        { kind: "varDecl", localId: "r.0", init: resume("return", null), loc },
        {
          kind: "if",
          cond: noteIs(w, ">", RETURNS.close, loc),
          then: [
            when(not(doneField, loc), [returnResultFence(label, loc)], loc),
            ...(genT.retT.kind === "void" ? [] : [when(not(typeofIs(shownValue, "undefined", loc), loc), [returnResultFence(label, loc)], loc)]),
            when(noted(">", ANSWER.plain), [returnResultFence(label, loc)], loc),
            when(noted("===", ANSWER.plain), [when(truthy({ kind: "varRef", localId: "v.0", type: JSVAL, loc }, loc), [returnResultFence(label, loc)], loc)], loc),
          ],
          else_: [
            // (The generator's own closes left %delegate as they found it
            // or not: this is the last word on this one.)
            setNote(L, "%delegate", ANSWER.none, loc),
            when(truthy({ kind: "jsOp", op: "getProp", name: "length", args: [told], type: JSVAL, loc }, loc), [setNote(L, "%delegate", ANSWER.value, loc)], loc),
            ...(genT.retT.kind === "void" ? [] : [valued]),
            when(noted("===", ANSWER.value), [setNote(L, "%delegate", ANSWER.value, loc)], loc),
            when({ kind: "logical", op: "||", left: not(doneField, loc), right: noted("===", ANSWER.goesOn), type: BOOL, loc }, goesOn, loc),
          ],
          loc,
        },
        setNote(L, "%iterclose", ANSWER.none, loc),
      ];
    },
    delegateThrow: (label) => [
      fence(`a '.throw()' into a generator suspended in a 'yield*' over a '${label}' instance held in a dynamic value is not supported yet`, loc),
    ],
  };
}

/** An iterator object the typed code does not see as a generator (an
 * object literal's inferred type, an instance of an iterator class): its
 * dynamic view's `next` and `return`. */
function objectDriver(L: Lowerer, open: IrExpr, label: string, loc: SrcLoc): Driver | null {
  const k = open.type.kind;
  if (k !== "record" && k !== "object" && k !== "dyn" && k !== "jsval") return null;
  const it: IrExpr = { kind: "varRef", localId: "it.0", type: JSVAL, loc };
  const r: IrExpr = { kind: "varRef", localId: "r.0", type: JSVAL, loc };
  const get = (o: IrExpr, name: string): IrExpr => ({ kind: "jsOp", op: "getProp", name, args: [o], type: JSVAL, loc });
  const call = (name: string, args: IrExpr[]): IrExpr => ({ kind: "jsOp", op: "callMethod", name, args: [it, ...args], type: JSVAL, loc });
  const sent: IrExpr = { kind: "varRef", localId: "sent.0", type: JSVAL, loc };
  const isObject = (v: IrExpr): IrExpr => ({
    kind: "logical",
    op: "&&",
    left: truthy(v, loc),
    right: { kind: "logical", op: "||", left: typeofIs(v, "object", loc), right: typeofIs(v, "function", loc), type: BOOL, loc },
    type: BOOL,
    loc,
  });
  // Iterator<T> types every result as an object, so Node's TypeErrors for
  // a result that is none need a value the types lied about.
  const needObject = (v: IrExpr, what: string): IrStmt =>
    when(not(isObject(v), loc), [fence(`the iterator of a '${label}' instance held in a dynamic value has ${what}, which is not supported yet`, loc)], loc);
  // The member is read once, and called on the iterator.
  const m: IrExpr = { kind: "varRef", localId: "m.0", type: JSVAL, loc };
  const runReturn = (answered: IrStmt[]): IrStmt[] => [
    { kind: "varDecl", localId: "m.0", init: get(it, "return"), loc },
    when(not(isNullish(m, loc), loc), [
      needCallable(L, m, loc),
      { kind: "varDecl", localId: "r.0", init: { kind: "jsOp", op: "callMethod", name: "call", args: [m, it], type: JSVAL, loc }, loc },
      needObjectAnswer(L, r, loc),
      ...answered,
    ], loc),
  ];
  const w: IrExpr = { kind: "varRef", localId: "w.0", type: F64, loc };
  return {
    itT: JSVAL,
    open: liftOut(L, open, loc),
    opened: [
      needObject(it, "no iterator object"),
      when(not(typeofIs(get(it, "next"), "function", loc), loc), [fence(`the iterator of a '${label}' instance held in a dynamic value has no next() method, which is not supported yet`, loc)], loc),
    ],
    locals: [
      { id: "r.0", name: "r", type: JSVAL, mutable: true },
      { id: "m.0", name: "m", type: JSVAL, mutable: true },
      { id: "w.0", name: "w", type: F64, mutable: false },
    ],
    advance: (finished) => [
      {
        kind: "if",
        cond: typeofIs(sent, "undefined", loc),
        then: [{ kind: "varDecl", localId: "r.0", init: call("next", []), loc }],
        else_: [{ kind: "assign", localId: "r.0", value: call("next", [sent]), loc }],
        loc,
      },
      needObject(r, "a next() result that is no object"),
      when(truthy(get(r, "done"), loc), finished, loc),
    ],
    value: get(r, "value"),
    close: runReturn([]),
    delegateReturn: () => [
      { kind: "varDecl", localId: "w.0", init: readNote(L, "%genret", loc), loc },
      setNote(L, "%delegate", ANSWER.none, loc),
      ...runReturn([{
        kind: "if",
        cond: noteIs(w, ">", RETURNS.close, loc),
        then: [
          when(not(truthy(get(r, "done"), loc), loc), [returnResultFence(label, loc)], loc),
          when(not(typeofIs(get(r, "value"), "undefined", loc), loc), [returnResultFence(label, loc)], loc),
          when(truthy({ kind: "varRef", localId: "v.0", type: JSVAL, loc }, loc), [returnResultFence(label, loc)], loc),
        ],
        else_: noteAnswer(L, "%delegate", r, loc),
        loc,
      }]),
    ],
    delegateThrow: () => [
      when(not(typeofIs(get(it, "throw"), "undefined", loc), loc), [
        fence(`a '.throw()' into a generator suspended in a 'yield*' over a '${label}' instance held in a dynamic value is not supported yet`, loc),
      ], loc),
      ...runReturn([]),
    ],
  };
}
