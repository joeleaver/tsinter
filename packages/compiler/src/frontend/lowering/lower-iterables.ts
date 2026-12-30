/* Iterable classes (GH #170): the pieces of the iteration protocol that
 * let a program make its own class iterable the usual ways, and the
 * loop-head binding every protocol-driven for-of shares.
 *
 *   - A class whose `[Symbol.iterator]()` answers a GENERATOR — written
 *     `*[Symbol.iterator]() { ... }`, or declared `IterableIterator<T>` /
 *     `Generator<T>` and returning one — iterates through the generator
 *     protocol (lowerForOfGenerator): the method call is GetIterator, and
 *     the loop drives genResume exactly as over any generator.
 *   - `return this.list.values()` in such a method builds the array's
 *     iterator as a generator over the array (arrayValuesGenerator).
 *   - `yield* array` delegates to the array's iterator
 *     (lowerYieldStarArray), and over a dynamic value to the live walk a
 *     for-of takes (lowerYieldStarDyn).
 *   - protocolForOfHead binds a for-of head — identifier, destructuring
 *     pattern, var binding, or pre-declared target — from the value each
 *     protocol step produces.
 *
 * Why the array iterator may be a generator here: the value a
 * `[Symbol.iterator]()` method returns is observable only through the
 * iteration protocol (an explicit `x[Symbol.iterator]()` call is a symbol-
 * keyed read, which the tier fences, and a class view of the instance
 * hands out only a cursor that steps it: class-view-iter.ts). Through the protocol an ArrayIterator and a
 * generator walking the array are indistinguishable: both read the
 * length and each element live at every next(), both stay done once
 * done, and neither close is observable — the ArrayIterator has no
 * return(), and the generator's has no finally to run. Anywhere else the
 * value would be observable (inspection prints "Object [Array Iterator]",
 * `it.return` is undefined), so the conversion is confined to the
 * returns of `[Symbol.iterator]()` methods. */
import * as ts from "../ts7/adapter.js";
import type { FnCtx } from "./fn-ctx.js";
import { notePassMemory } from "../types/pass-memory.js";
import type { Lowerer } from "./lowerer.js";
import { BOOL, DYN, F64, ITERATOR_SLOT, ITER_CURSOR, IrExpr, type IrGlobal, IrStmt, IrType, STRING, SrcLoc, VOID, iteratorSlotOf, typeEquals, typeKey } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { accessorCall, findMethodOn } from "./classes/hierarchy.js";
import { iteratorObjectReturn } from "./lower-iterator-objects.js";
import { destructurePatternMessage, undefDestrCheck } from "./stmts/destructure-nullish.js";
import { forOfVarTarget } from "./stmts/hoisting.js";
import { dynWalk, iterClose } from "./stmts/dynamic-walk.js";
import { dynamicWalkMayClose } from "./class-view-iter.js";
import { dynUndefinedExpr } from "./binding-types.js";
import { asDynOperand } from "./exprs/unary.js";
import { presentIterableObject } from "./exprs/present.js";
import { lowerDestructuringAssign } from "./stmts/destructuring-assign.js";

type GenType = IrType & { kind: "generator" };

/** A class type whose `[Symbol.iterator]()` (the "sym:iterator" method
 * slot, declared or inherited) takes no parameters and answers a
 * generator. Null otherwise — classIteratorOf covers the hand-written
 * iterator-class shape. */
export interface ClassGenIterator {
  className: string;
  genT: GenType;
}

export function classGenIteratorOf(L: Lowerer, t: IrType): ClassGenIterator | null {
  if (t.kind !== "object") return null;
  const info = L.classes.get(t.className);
  if (!info) return null;
  const found = findMethodOn(L, info, "sym:iterator");
  if (!found || found.sig.params.length !== 0 || found.sig.abstract === true) return null;
  const ret = found.sig.ret;
  return ret.kind === "generator" ? { className: t.className, genT: ret } : null;
}

/** `recv[Symbol.iterator]()` — GetIterator — as an ordinary method call
 * answering the generator (a generator method's call is its gen-spawn
 * wrapper: the body runs at the first next(), exactly JS). A missing `recv`
 * throws `message` (presentIterableObject's). */
export function classGenIteratorOpenCall(L: Lowerer, cgi: ClassGenIterator, recv: IrExpr, loc: SrcLoc, message: string | null): IrExpr & { type: GenType } {
  return accessorCall(L, cgi.className, "sym:iterator", presentIterableObject(L, recv, message), [], cgi.genT, loc) as IrExpr & { type: GenType };
}

/** A RECORD whose shape carries the `[Symbol.iterator]()` slot
 * (types/iterator-slot.ts): the generator its closure answers, or null. */
export function recordGenIteratorOf(L: Lowerer, t: IrType): GenType | null {
  if (t.kind !== "record") return null;
  const shape = L.shapes.get(t.shapeId);
  const slot = shape ? iteratorSlotOf(shape) : null;
  return slot !== null && slot.params.length === 0 && slot.ret.kind === "generator" ? (slot.ret as GenType) : null;
}

/** GetIterator over a GENERATOR-BACKED iterable — a class whose
 * `[Symbol.iterator]()` answers a generator (classGenIteratorOf), or an
 * iterable record (recordGenIteratorOf): the method call answering the
 * generator the protocol then drives. `recv` is evaluated once; missing, it
 * throws `message` (presentIterableObject's). Null for any other value. */
export function genIterableOpenCall(L: Lowerer, recv: IrExpr, loc: SrcLoc, message: string | null): (IrExpr & { type: GenType }) | null {
  const cgi = classGenIteratorOf(L, recv.type);
  if (cgi) return classGenIteratorOpenCall(L, cgi, recv, loc, message);
  const genT = recordGenIteratorOf(L, recv.type);
  if (genT === null || recv.type.kind !== "record") return null;
  const slotT = iteratorSlotOf(L.shapes.get(recv.type.shapeId)!)!;
  return {
    kind: "callValue",
    callee: { kind: "recordGet", obj: presentIterableObject(L, recv, message), shapeId: recv.type.shapeId, field: ITERATOR_SLOT, type: slotT, loc },
    args: [],
    type: genT,
    loc,
  } as IrExpr & { type: GenType };
}

/** The first labeled `break`/`continue` in a for-of's body whose target
 * lies OUTSIDE the loop (neither one of the loop's own `labels` nor a label
 * declared inside the body), or null. Nested functions and classes are
 * their own label scopes and are skipped. */
function labeledExitLeaving(stmt: ts.ForOfStatement, labels: readonly string[]): ts.BreakOrContinueStatement | null {
  const inner: string[] = [];
  const visit = (n: ts.Node): ts.BreakOrContinueStatement | null => {
    if (ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return null;
    if ((ts.isBreakStatement(n) || ts.isContinueStatement(n)) && n.label) {
      const name = n.label.text;
      return labels.includes(name) || inner.includes(name) ? null : n;
    }
    if (ts.isLabeledStatement(n)) {
      inner.push(n.label.text);
      try {
        return visit(n.statement);
      } finally {
        inner.pop();
      }
    }
    return ts.forEachChild(n, visit) ?? null;
  };
  return visit(stmt.statement);
}

/** A for-of over a generator-backed class or record iterable (a generator method,
 * an `Iterator<T>` object or iterator-class adapter, an array's values())
 * left by a labeled `break`/`continue` targeting a statement outside it:
 * the jump skips the desugar's IteratorClose, so the iterator's return()
 * or the generator's finally would silently not run (SEMANTICS.md S040).
 * Refused by name whether or not this particular iterator has anything to
 * close (a values() walk, a generator without a finally, an iterator with
 * no return()): the rule stays one syntactic check until the close rides
 * every abrupt exit. An unlabeled `break`, a labeled one targeting this loop,
 * and jumps to labels inside the body all reach the close and lower. */
export function refuseLabeledExitFromClassIterable(L: Lowerer, stmt: ts.ForOfStatement, labels?: readonly string[]): void {
  const jump = labeledExitLeaving(stmt, labels ?? []);
  if (!jump) return;
  const kw = ts.isBreakStatement(jump) ? "break" : "continue";
  L.unsupported(
    "SC1090",
    jump,
    `a labeled ${kw} leaving a for-of over a class or record iterable (the iterator close on that exit is not lowered, so its return() or finally would not run — SEMANTICS.md S040; restructure without a labeled jump out of this loop)`,
  );
}

/* ── the for-of head ──────────────────────────────────────────────────── */

/** How a protocol-driven for-of binds its head: the hidden or user local
 * each step's value lands in (declared by the caller's varDecl), and the
 * statements that then bind the head from it. */
export interface ProtocolForOfHead {
  valueLocal: { id: string; type: IrType };
  binds: IrStmt[];
}

/** The head of `for (<head> of <protocol iterable>)` over values of
 * `elemT`, declared in the caller's scope BEFORE the body lowers (the
 * body must see the loop bindings):
 *
 *   - `const x` / `let x`: x itself receives each value;
 *   - `var x`: a hidden per-pass local, assigned into the hoisted binding;
 *   - `const [a, b]` / `const { a }` (any declaration kind): a hidden local,
 *     then the declaration desugar over it, once per pass — the array
 *     path's own pattern rule, its V8 undefined-source text included;
 *   - a pre-declared identifier, or an array/object assignment pattern
 *     (`for ([a, b] of it)`): a hidden local, then the assignment.
 *
 * Other pre-declared targets (member writes) keep the named fence. */
export function protocolForOfHead(L: Lowerer, stmt: ts.ForOfStatement, elemT: IrType): ProtocolForOfHead {
  const loc = locOf(stmt.initializer);
  const hidden = (name: string): ProtocolForOfHead["valueLocal"] => L.declareHiddenLocal(name, elemT);
  const refOf = (v: ProtocolForOfHead["valueLocal"]): IrExpr => ({ kind: "varRef", localId: v.id, type: elemT, loc });
  if (!ts.isVariableDeclarationList(stmt.initializer)) {
    let target: ts.Node = stmt.initializer;
    while (ts.isParenthesizedExpression(target)) target = target.expression;
    if (ts.isArrayLiteralExpression(target) || ts.isObjectLiteralExpression(target)) {
      const v = hidden("%vof");
      return { valueLocal: v, binds: [lowerDestructuringAssign(L, target, refOf(v), target, loc)] };
    }
    if (ts.isIdentifier(target)) {
      const writable = L.resolveWritable(target);
      if (writable) {
        const v = hidden("%vof");
        return {
          valueLocal: v,
          binds: [{ kind: "assign", localId: writable.id, value: L.coerceInto(target, refOf(v), writable.type), loc }],
        };
      }
    }
    L.unsupported(
      "SC1090",
      stmt.initializer,
      "for-of over a pre-declared variable (declare the loop variable in the loop: for (const x of ...))",
    );
  }
  const list = stmt.initializer;
  if ((list.flags & ts.NodeFlags.Using) !== 0) {
    L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
  }
  const decl = list.declarations[0]!; // the grammar allows exactly one
  if (ts.isArrayBindingPattern(decl.name) || ts.isObjectBindingPattern(decl.name)) {
    // `var` pattern names ride the same desugar: bindPatternTarget assigns
    // their hoisted function-scoped slots instead of declaring locals.
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0 || (list.flags & ts.NodeFlags.BlockScoped) === 0;
    const v = hidden("%destr");
    const binds: IrStmt[] = [];
    // Unit U: V8 names a for-of's source '.for'.
    if (ts.isObjectBindingPattern(decl.name) && (elemT.kind === "record" || elemT.kind === "object")) {
      binds.push(undefDestrCheck(refOf(v), destructurePatternMessage(decl.name, ".for", "undefined"), loc));
    }
    L.lowerBindingPattern(decl.name, () => refOf(v), elemT, isLet, binds);
    return { valueLocal: v, binds };
  }
  if (!ts.isIdentifier(decl.name)) L.unsupported("SC1031", decl.name);
  const varTarget = forOfVarTarget(L, decl);
  if (varTarget) {
    const v = hidden("%vof");
    return {
      valueLocal: v,
      binds: [{ kind: "assign", localId: varTarget.id, value: L.coerceInto(decl.name, refOf(v), varTarget.type), loc }],
    };
  }
  const isLet = (list.flags & ts.NodeFlags.Let) !== 0;
  return { valueLocal: L.declareLocal(decl.name, decl.name.text, elemT, isLet), binds: [] };
}

/* ── array iterators as generators ────────────────────────────────────── */

/** The function contexts of `[Symbol.iterator]()` method bodies whose
 * declared result is a generator (and which are not themselves generator
 * methods): their `return <array>.values()` builds the array's iterator
 * as a generator (see the header for why only here). */
const iteratorMethodCtxs = new WeakSet<FnCtx>();

export function markIteratorMethodCtx(ctx: FnCtx): void {
  iteratorMethodCtxs.add(ctx);
}

/** An object literal's non-generator `[Symbol.iterator]()` function
 * (its method, or a function/arrow value), marked before lowerLambda
 * builds it so its body's context is marked like a class method's. */
const iteratorLambdas = new WeakSet<ts.Node>();

export function markIteratorLambda(node: ts.Node): void {
  if (!iteratorLambdas.has(node)) notePassMemory("iterator function");
  iteratorLambdas.add(node);
}

export function isIteratorLambda(node: ts.Node): boolean {
  return iteratorLambdas.has(node);
}

/** A `return` inside a marked `[Symbol.iterator]()` body: for
 * `<array>.values()`, the generator over the array; for a hand-written
 * iterator object (an object literal or an iterator-class instance), its
 * protocol adapter (lower-iterator-objects). Null when this is not such a
 * body, or the value is already a generator (the ordinary return lowering
 * runs). */
export function iteratorMethodReturn(L: Lowerer, expr: ts.Expression): IrExpr | null {
  if (!iteratorMethodCtxs.has(L.ctx)) return null;
  const genT = L.ctx.returnType;
  if (genT.kind !== "generator") return null;
  let e = expr;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (
    !ts.isCallExpression(e) ||
    e.questionDotToken ||
    e.arguments.length !== 0 ||
    !ts.isPropertyAccessExpression(e.expression) ||
    e.expression.questionDotToken ||
    e.expression.name.text !== "values" ||
    !L.isStdlibMember(e.expression) ||
    L.mapTypeOf(L.typeOf(e.expression.expression))?.kind !== "array"
  ) {
    // Not an array's values(): a hand-written iterator object, adapted
    // (lower-iterator-objects), or a generator (the ordinary return).
    return iteratorObjectReturn(L, expr, genT);
  }
  const arr = L.lowerExpr(e.expression.expression);
  if (arr.type.kind !== "array") L.unsupported("SC1090", expr, `returning a '${L.fmt(arr.type)}' value's values() from [Symbol.iterator]()`);
  if (!typeEquals(arr.type.elem, genT.yieldT)) {
    L.unsupported(
      "SC1090",
      expr,
      `returning a '${L.fmt(arr.type)}' array's values() as a '${L.fmt(genT)}' iterator (the element type must be the iterator's own — declare the method's result over '${L.fmt(arr.type.elem)}')`,
    );
  }
  if (genT.retT.kind !== "void") {
    // The array iterator finishes with an undefined value; a declared
    // TReturn channel (`IterableIterator<T, R>`) would claim an R.
    L.unsupported(
      "SC1090",
      expr,
      `returning an array's values() as an iterator whose return channel is '${L.fmt(genT.retT)}' (an array iterator finishes with undefined — declare IterableIterator<${L.fmt(genT.yieldT)}>)`,
    );
  }
  return { kind: "call", callee: arrayValuesGenerator(L, arr.type as IrType & { kind: "array" }, genT, locOf(expr)), args: [arr], type: genT, loc: locOf(expr) };
}

const valuesHelpers = new WeakMap<Lowerer, Map<string, string>>();

/** The interned generator function walking an array the way its
 * ArrayIterator does — `function* (a) { for (const x of a) yield x; }`,
 * whose for-of reads the length and each element live (the ArrayIterator
 * walk). Its channels are `genT`'s, so the call answers exactly the
 * method's declared generator type. */
function arrayValuesGenerator(L: Lowerer, arrT: IrType & { kind: "array" }, genT: GenType, loc: SrcLoc): string {
  let helpers = valuesHelpers.get(L);
  if (!helpers) {
    helpers = new Map();
    valuesHelpers.set(L, helpers);
  }
  const key = typeKey(genT);
  const known = helpers.get(key);
  if (known) return known;
  const name = `%iter.values.${helpers.size}`;
  helpers.set(key, name);
  const elemT = arrT.elem;
  L.liftedFns.push({
    name,
    params: [{ localId: "a.0", name: "a", type: arrT }],
    returnType: genT.retT,
    generator: { yieldT: genT.yieldT, nextT: genT.nextT },
    locals: [
      { id: "a.0", name: "a", type: arrT, mutable: false },
      { id: "x.0", name: "x", type: elemT, mutable: false },
    ],
    body: [
      {
        kind: "forOf",
        localId: "x.0",
        iterable: { kind: "varRef", localId: "a.0", type: arrT, loc },
        body: [{ kind: "exprStmt", expr: yieldOf(genT.nextT, { kind: "varRef", localId: "x.0", type: elemT, loc }, loc), loc }],
        loc,
      },
    ],
    loc,
  });
  return name;
}

/** `yield v` — statement position; typed by the next channel as the
 * yield lowering types it (an undefined channel makes it void). */
function yieldOf(nextT: IrType, value: IrExpr, loc: SrcLoc): IrExpr {
  return { kind: "yieldExpr", value, type: nextT.kind === "undefinedT" ? VOID : nextT, loc };
}

/* ── yield* over an array or a dynamic value ──────────────────────────── */

/** One delegated step: bind the value, then yield it. A consumer .throw()
 * meets an iterator with no throw(): Node closes it (`closing`; an array's
 * or a string's has no return()) and throws this TypeError. `resumed` takes
 * what the consumer sent in, where a delegate reads it. */
function delegatedYield(
  nextT: IrType,
  valueId: string,
  yieldT: IrType,
  value: IrExpr,
  loc: SrcLoc,
  closing: IrStmt[] = [],
  resumed?: (yielded: IrExpr) => IrStmt[],
): IrStmt[] {
  const noThrow: IrStmt = {
    kind: "throw",
    value: {
      kind: "libCall",
      fn: "error.new",
      args: [{ kind: "strLit", value: "The iterator does not provide a 'throw' method.", type: STRING, loc }],
      type: { kind: "object", className: "%TypeError" },
      loc,
    },
    loc,
  };
  const step = yieldOf(nextT, { kind: "varRef", localId: valueId, type: yieldT, loc }, loc);
  return [
    { kind: "varDecl", localId: valueId, init: value, loc },
    {
      kind: "tryCatch",
      tryBody: resumed && nextT.kind !== "undefinedT" ? resumed(step) : [{ kind: "exprStmt", expr: step, loc }],
      catchBody: [...closing, noThrow],
      catchLocalId: null,
      finallyBody: null,
      loc,
    },
  ];
}

/** Statement-position `yield* <array>` in a generator body: delegation to
 * the array's iterator,
 *
 *   for (const %ystar of <array>) {
 *     const %yval = <%ystar into the yield channel>;
 *     try { yield %yval; }
 *     catch { throw new TypeError("The iterator does not provide a 'throw' method."); }
 *   }
 *
 * Exact against Node's delegation: each step reads the live length and
 * element (ArrayIterator.next ignores the value the consumer sends in, as
 * the dropped yield result does); a consumer .return() while suspended
 * here finds no return() on the ArrayIterator and returns the outer
 * generator (the yield's own unwind — catch never sees it); a consumer
 * .throw() finds no throw() either, so Node closes the iterator (no
 * return() to call) and throws that TypeError — the catch arm. Null when
 * the operand is not an array (the caller keeps its fences). */
export function lowerYieldStarArray(L: Lowerer, expr: ts.YieldExpression, delegate: IrExpr): IrStmt | null {
  const gen = L.ctx.generator;
  if (!gen || delegate.type.kind !== "array") return null;
  const elemT = delegate.type.elem;
  const loc = locOf(expr);
  L.scopes.push(new Map());
  try {
    const x = L.declareHiddenLocal("%ystar", elemT);
    const v = L.declareHiddenLocal("%yval", gen.yieldT);
    const xRef: IrExpr = { kind: "varRef", localId: x.id, type: elemT, loc };
    const value = typeEquals(elemT, gen.yieldT) ? xRef : L.coerceInto(expr.expression!, xRef, gen.yieldT);
    return {
      kind: "forOf",
      localId: x.id,
      iterable: delegate,
      body: delegatedYield(gen.nextT, v.id, gen.yieldT, value, loc),
      loc,
    };
  } finally {
    L.scopes.pop();
  }
}

/** Whether V8 names a `yield*` operand that is not iterable by its value
 * ("number 5 is not iterable (cannot read property
 * Symbol(Symbol.iterator))"). It does for a plain name or a literal, whatever
 * surrounds the statement, when the `yield*` is a whole expression statement
 * (parentheses and `void` aside). Anywhere else the text depends on the
 * bytecode around the delegation: a member, element, call or `new` operand,
 * or a `yield*` in an arm of `c ? (yield* x) : f();`, reads
 * "yield* (intermediate value)", with "(intermediate value)" repeated by the
 * code after it in the generator. */
function delegateNamesValue(expr: ts.YieldExpression): boolean {
  let whole: ts.Node = expr.parent;
  while (ts.isParenthesizedExpression(whole) || ts.isVoidExpression(whole)) whole = whole.parent;
  if (!ts.isExpressionStatement(whole)) return false;
  let e = expr.expression!;
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return (
    ts.isIdentifier(e) || ts.isNumericLiteral(e) || e.kind === ts.SyntaxKind.ThisKeyword || e.kind === ts.SyntaxKind.NullKeyword ||
    e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword
  );
}

/** Statement-position `yield* <dynamic value>` (GH #613): lowerYieldStarArray's
 * delegation over the live walk a for-of over the same value takes
 * (dynWalk). An array reads its length and elements live, a hole as
 * undefined; a string steps by code point; an untyped Map answers its live
 * entries. None of their iterators has a return() or throw(), so each step
 * is the array's. An instance of an iterable class delegates to its own
 * iterator (GH #655): what the consumer sends reaches its next(), and the
 * consumer's .return() and .throw() close it, stopping by name where the
 * iterator's answer would change what the consumer sees. A value that is
 * not iterable throws V8's TypeError where its text is known
 * (delegateNamesValue) and stops by name otherwise, as any other object
 * does (dyn.delegateSrc). */
export function lowerYieldStarDyn(L: Lowerer, expr: ts.YieldExpression, delegate: IrExpr): IrStmt | null {
  const gen = L.ctx.generator;
  if (!gen || (delegate.type.kind !== "dyn" && delegate.type.kind !== "jsval")) return null;
  const loc = locOf(expr);
  const line = ts.getLineAndCharacterOfPosition(expr.getSourceFile(), expr.getStart()).line + 1;
  L.scopes.push(new Map());
  try {
    const src = L.declareHiddenLocal("%ydsrc", DYN);
    const pack = L.declareHiddenLocal("%ydpack", DYN);
    const idx = L.declareHiddenLocal("%ydi", F64);
    idx.mutable = true;
    const raw = L.declareHiddenLocal("%ydraw", DYN);
    const v = L.declareHiddenLocal("%yval", gen.yieldT);
    const srcRef: IrExpr = { kind: "varRef", localId: src.id, type: DYN, loc };
    const rawRef: IrExpr = { kind: "varRef", localId: raw.id, type: DYN, loc };
    const value = gen.yieldT.kind === "dyn" ? rawRef : L.coerceInto(expr.expression!, rawRef, gen.yieldT);
    const unspelled: IrStmt[] = delegateNamesValue(expr) ? [] : (["nullish", "number", "boolean", "function"] as const).map((test) => ({
      kind: "if",
      cond: { kind: "dynTest", test, value: srcRef, type: BOOL, loc },
      then: [
        {
          kind: "runtimeFence",
          code: "SC1071",
          message: `the TypeError of a 'yield*' over this expression when its value is not iterable is not supported yet (bind the value to a const and make the 'yield*' its own statement) [SC1071 at ${loc.file}:${line}]`,
          loc,
        },
      ],
      else_: null,
      loc,
    }));
    const packRef = (): IrExpr => ({ kind: "varRef", localId: pack.id, type: DYN, loc });
    const undef = dynUndefinedExpr(loc);
    const mayClose = dynamicWalkMayClose(L);
    const resumed = (yielded: IrExpr): IrStmt[] => {
      const sent = L.declareHiddenLocal("%ydsent", yielded.type);
      const sentRef: IrExpr = { kind: "varRef", localId: sent.id, type: yielded.type, loc };
      return [
        { kind: "varDecl", localId: sent.id, init: yielded, loc },
        iterClose(packRef(), ITER_CURSOR.send, sentRef.type.kind === "dyn" ? sentRef : L.coerceInto(expr, sentRef, DYN), loc),
      ];
    };
    const step = delegatedYield(
      gen.nextT, v.id, gen.yieldT, value, loc,
      mayClose ? [iterClose(packRef(), ITER_CURSOR.delegateThrow, undef, loc)] : [],
      mayClose ? resumed : undefined,
    );
    // A delegating generator with a return value of its own would answer
    // .return(x) with what the iterator's return() answers, not with x. A
    // dyn return channel (`Generator<any>`, GH #677) holds the undefined
    // every internal close parks, so only once the program has passed a
    // value to `.return(v)` of such a generator (returnArgGlobal).
    const rt = L.ctx.returnType;
    const returnsValue: IrExpr = {
      kind: "dynFrom",
      value: rt.kind === "dyn"
        ? { kind: "bin", op: ">", left: { kind: "varRef", localId: returnArgGlobal(L).id, type: F64, loc }, right: { kind: "numLit", value: 0, type: F64, loc }, type: BOOL, loc }
        : { kind: "boolLit", value: rt.kind !== "void" && rt.kind !== "undefinedT", type: BOOL, loc },
      type: DYN,
      loc,
    };
    return {
      kind: "block",
      body: [
        { kind: "varDecl", localId: src.id, init: asDynOperand(delegate), loc },
        ...unspelled,
        ...dynWalk(
          { pack: pack.id, idx: idx.id, raw: raw.id },
          { kind: "libCall", fn: "dyn.delegateSrc", args: [srcRef, { kind: "strLit", value: "", type: STRING, loc }], type: DYN, loc },
          step,
          loc,
          undefined,
          mayClose
            ? (loop, done) => [{
              kind: "tryCatch",
              tryBody: [loop],
              catchBody: null,
              catchLocalId: null,
              finallyBody: [done, iterClose(packRef(), ITER_CURSOR.delegateReturn, returnsValue, loc)],
              loc,
            }]
            : undefined,
        ),
      ],
      loc,
    };
  } finally {
    L.scopes.pop();
  }
}

/** The module global a program-written `.return(v)` on a generator with a
 * dyn return channel sets to 1 before it resumes: from then on the value a
 * generator returns may be one the consumer passed, and a dynamic
 * `yield*` closed that way answers with its iterator's return() result
 * instead (Node), which lowerYieldStarDyn's close then refuses. Never
 * reset: one such call makes every later close check. */
export function returnArgGlobal(L: Lowerer): IrGlobal {
  const id = "%g.%genreturnarg";
  let g = L.globalsList.find((x) => x.id === id);
  if (g === undefined) {
    g = { id, name: "%genreturnarg", type: F64, mutable: true };
    L.globalsList.push(g);
  }
  return g;
}
