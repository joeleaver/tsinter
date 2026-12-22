/* Hand-written iterator objects behind `[Symbol.iterator]()` (GH #170).
 *
 * A class becomes iterable the hand-written way by declaring
 * `[Symbol.iterator](): Iterator<T>` (or `IterableIterator<T>`) and
 * returning an iterator object: an object literal whose `next` closes over
 * state —
 *
 *   [Symbol.iterator](): Iterator<number> {
 *     let i = 0;
 *     return { next: () => i < this.list.length ? { value: this.list[i++], done: false }
 *                                                : { value: undefined, done: true } };
 *   }
 *
 * — or an instance of a class with a `next()` method. Such a method's IR
 * result is a GENERATOR (the channels Iterator<T> spells), so every
 * consumer of generator-backed class iterables (for-of with any head,
 * `yield*`) drives it unchanged, and each `return <iterator object>` in its
 * body builds a PROTOCOL ADAPTER: a lifted generator that runs the
 * iteration protocol against the object, step for step —
 *
 *   function* (it) {
 *     while (true) {
 *       const r = it.next();
 *       if (r.done) return;
 *       let open = true;                     // only when it has return()
 *       try { yield r.value; open = false; } finally { if (open) it.return(); }
 *     }
 *   }
 *
 * Why an adapter is exact: the value `[Symbol.iterator]()` returns is
 * observable only through the iteration protocol (lower-iterables' header:
 * an explicit `x[Symbol.iterator]()` call is a fenced symbol-keyed read,
 * and a class view hands out only a cursor stepping it:
 * class-view-iter.ts). Through the protocol the adapter
 * makes exactly Node's calls, in Node's order:
 *   - next() once per step, never again once a result is done (the
 *     adapter has returned; a finished generator answers done without
 *     running anything);
 *   - `done` decides — a boolean field, or none at all (a doneless result
 *     never finishes, as in Node); `value` is read only when not done;
 *   - the `next` method is read once, at GetIterator: a literal's `next`
 *     is the closure evaluated with the literal, and a class's is its
 *     method, fixed per class;
 *   - return() runs when the consumer closes early (the adapter's own
 *     `.return()`, suspended at the yield, runs the finally), only when the
 *     iterator has one, and never on exhaustion or when next() throws.
 * A next() or return() whose result is not an object (Node's TypeError
 * "Iterator result x is not an object") cannot type-check against
 * Iterator<T>; one this lowering cannot see as an object refuses.
 * The generator for-of closes on every way out but exhaustion
 * (stmts/for-of-close.ts); a yield* does not forward a close of the outer
 * generator (SEMANTICS.md S039).
 *
 * The object literal itself is never built: being anonymous and returned
 * straight into the protocol, nothing can read it but the adapter, and
 * `this` inside its next/return (the one way to reach it) is refused. Its
 * `next`/`return` functions lower against the protocol's contextual
 * result type, IteratorResult<T> (Lowerer.lambdaRetOverrides) — so
 * `cond ? { value: x, done: false } : { value: undefined, done: true }`
 * builds the one result record instead of a union of two literal shapes.
 * Other members with initializers evaluate in order and are dropped; other
 * function members (`[Symbol.iterator]() { return this; }`, `throw(e)
 * {...}`) are never called through the protocol, so creating them is
 * unobservable and they are skipped. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { BOOL, F64, IrExpr, IrGlobal, IrLocal, IrStmt, IrType, SrcLoc, VOID, isUnitType, typeEquals, typeKey } from "../../ir/nodes.js";
import { unitEffects } from "./unit-values.js";
import { locOf } from "../program.js";
import { genResultRecord } from "../types/generators.js";
import { iteratorChannelsOf, stdlibTypeName } from "../types/iterator-slot.js";
import { accessorCall, findMethodOn } from "./classes/hierarchy.js";
import { closeIterator, dropAnswer, mayHaveReturn, throwIfUndefined, undefinedTest } from "./classes/iterator-close.js";
import { extractYieldValue } from "./lower-generators.js";

type GenType = IrType & { kind: "generator" };
type RecordType = IrType & { kind: "record" };

/* ── the method's signature ───────────────────────────────────────────── */

function stdlibName(L: Lowerer, t: ts.Type): string | null {
  return stdlibTypeName(t, L.checker, (sf) => L.isStdlibFile(sf));
}

/** A non-generator `[Symbol.iterator]()` whose result type has no mapping
 * of its own gets its IR result here, before its signature maps
 * (Lowerer.lambdaRetOverrides — the signature, its overrides check and its
 * body all read it):
 *
 *   - declared `Iterator<T>` — the protocol interface itself: the generator
 *     over T that Iterator<T>'s channels spell, its returns adapted
 *     (iteratorObjectReturn);
 *   - unannotated, returning an array's `values()` — tsc infers
 *     `ArrayIterator<T>`: the same generator, exactly as if it were
 *     declared `IterableIterator<T>` (lower-iterables' values() conversion).
 *
 * `IterableIterator<T>` and `Generator<T>` already map to that generator;
 * other results keep their own mapping. */
export function prepareIteratorMethod(L: Lowerer, member: ts.MethodDeclaration): void {
  if (member.asteriskToken !== undefined) return;
  let t: ts.Type | null;
  if (member.type !== undefined) {
    t = L.checker.getTypeFromTypeNode(member.type);
    if (stdlibName(L, t) !== "Iterator") return;
  } else {
    const sig = L.checker.getSignatureFromDeclaration(member);
    t = sig ? L.checker.getReturnTypeOfSignature(sig) : null;
    const name = t ? stdlibName(L, t) : null;
    if (name !== "ArrayIterator" && name !== "Iterator" && name !== "IterableIterator") return;
  }
  L.lambdaRetOverrides.set(member, iteratorChannels(L, t!, member.type ?? member.name));
}

/** The generator type of an `Iterator<T, TReturn, TNext>`-family result:
 * T's mapping yields; a defaulted (any/unknown) or void/undefined TReturn
 * carries no value; TNext is any (dyn) or void/undefined, as the
 * generator mapping normalizes them. Anything else refuses by name. */
function iteratorChannels(L: Lowerer, t: ts.Type, blame: ts.Node): GenType {
  const genT = iteratorChannelsOf(t, L.checker, (x) => L.mapTypeOf(x), L.shapes, L.unions);
  if (typeof genT === "string") {
    return L.unsupported("SC1090", blame, `[Symbol.iterator]() answering '${L.checker.typeToString(t)}' (${genT})`);
  }
  return genT;
}

/* ── the returns ──────────────────────────────────────────────────────── */

/** `return <iterator object>;` inside a non-generator `[Symbol.iterator]()`
 * answering the generator `genT` (lower-iterables' iteratorMethodReturn
 * dispatches here once values() declined): the protocol adapter over an
 * object literal or a class instance. Null for a value that is already a
 * generator (the ordinary return lowering takes it); anything else refuses
 * by name. */
export function iteratorObjectReturn(L: Lowerer, expr: ts.Expression, genT: GenType): IrExpr | null {
  let e = expr;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isObjectLiteralExpression(e)) return literalIterator(L, e, genT);
  const mapped = L.mapTypeOf(L.typeOf(e));
  if (mapped?.kind === "generator") return null;
  if (mapped?.kind === "object" && L.classes.has(mapped.className)) return classIterator(L, e, mapped, genT);
  return L.unsupported(
    "SC1090",
    expr,
    `returning '${L.checker.typeToString(L.typeOf(e))}' from [Symbol.iterator]() as its iterator (return an object literal with a next() function, an instance of a class with a next() method, a generator, or an array's values())`,
  );
}

/** The static key of an object-literal member: its identifier/string name,
 * "sym:iterator" for `[Symbol.iterator]`, or null (runtime-keyed). */
function memberKey(L: Lowerer, name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) {
    let k = name.expression;
    while (ts.isParenthesizedExpression(k)) k = k.expression;
    if (ts.isPropertyAccessExpression(k) && L.stdlibGlobalMember(k, "Symbol") === "iterator") return "sym:iterator";
  }
  return null;
}

type FnLiteral = ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration;

function isFnLiteral(n: ts.Node): n is FnLiteral {
  return ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n);
}

/** Does a function read its OWN `this` (nested arrows share it; nested
 * functions, methods and classes have their own)? An arrow's `this` is
 * the enclosing method's, never the iterator object's. */
function readsOwnThis(fn: FnLiteral): boolean {
  if (ts.isArrowFunction(fn) || !fn.body) return false;
  let found = false;
  ts.walkPreorder(fn.body, (n) => {
    if (n.kind === ts.SyntaxKind.ThisKeyword) {
      found = true;
      return "stop";
    }
    if (ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isAccessor(n) ||
        ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      return "skip";
    }
    return undefined;
  });
  return found;
}

/** The adapter over an object-literal iterator (see the header): its
 * members evaluate in source order — `next`/`return` into hidden locals as
 * closures returning the protocol's result record — and the adapter call
 * receives the closures. */
function literalIterator(L: Lowerer, lit: ts.ObjectLiteralExpression, genT: GenType): IrExpr {
  const loc = locOf(lit);
  const resT = genResultRecord(genT.yieldT, genT.retT, L.shapes, L.unions)!;
  const fnT: IrType = { kind: "func", params: [], ret: resT };
  const stmts: IrStmt[] = [];
  const slots = new Map<string, IrLocal>();
  const refuse = (node: ts.Node, what: string): never =>
    L.unsupported("SC1090", node, `an iterator object literal with ${what} (returned from [Symbol.iterator]())`);
  for (const p of lit.properties) {
    if (ts.isSpreadAssignment(p)) return refuse(p, "a spread member");
    if (ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) refuse(p, "an accessor member");
    const key = memberKey(L, p.name!);
    if (key === null) refuse(p.name!, "a computed member key");
    const value: ts.Node = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : p;
    if (key === "next" || key === "return") {
      if (!isFnLiteral(value)) {
        refuse(value, `a '${key}' that is not written as a function in the literal (write ${key}: () => ... or ${key}() { ... })`);
      }
      const fn = value as FnLiteral;
      if (fn.asteriskToken !== undefined || fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
        refuse(fn, `an async or generator '${key}'`);
      }
      if (fn.parameters.length !== 0) refuse(fn, `a '${key}' that takes a parameter (the for-of protocol passes none)`);
      if (readsOwnThis(fn)) refuse(fn, `a '${key}' that reads 'this' (the iterator object itself — keep the state in closure variables)`);
      L.lambdaRetOverrides.set(fn, resT);
      const closure = L.lowerLambda(fn);
      const slot = L.declareHiddenLocal(`%it.${key}`, fnT);
      stmts.push({ kind: "varDecl", localId: slot.id, init: L.coerceInto(fn, closure, fnT), loc: locOf(fn) });
      slots.set(key, slot);
    } else if (!isFnLiteral(value)) {
      // Never read through the protocol, but its initializer runs.
      const v = L.lowerExpr(value as ts.Expression);
      if (isUnitType(v.type)) stmts.push(...unitEffects(v, locOf(value)));
      else stmts.push({ kind: "exprStmt", expr: v, loc: locOf(value) });
    }
  }
  const next = slots.get("next");
  if (!next) refuse(lit, "no next member");
  const ret = slots.get("return");
  const ref = (s: IrLocal): IrExpr => ({ kind: "varRef", localId: s.id, type: fnT, loc });
  const callOf = (fnRef: IrExpr): IrExpr => ({ kind: "callValue", callee: fnRef, args: [], type: resT, loc });
  const adapter = protocolAdapter(L, {
    key: `lit:${typeKey(genT)}:${ret ? "r" : "-"}`,
    params: [{ name: "next", type: fnT }, ...(ret ? [{ name: "return", type: fnT }] : [])],
    resT,
    genT,
    next: (refs) => callOf(refs[0]!),
    close: ret ? (refs) => closeCall(L, callOf(refs[1]!), "c.0", loc) : null,
    blame: lit,
    loc,
  });
  const call: IrExpr = { kind: "call", callee: adapter, args: [ref(next!), ...(ret ? [ref(ret)] : [])], type: genT, loc };
  return { kind: "seqExpr", stmts, result: call, type: genT, loc };
}

/** The adapter over an instance of an iterator class: next() each step
 * and, when the instance has one, return() on an early close — both ordinary
 * (possibly virtual) method calls. throw() is never called by for-of. */
function classIterator(L: Lowerer, e: ts.Expression, objT: IrType & { kind: "object" }, genT: GenType): IrExpr {
  const loc = locOf(e);
  const info = L.classes.get(objT.className)!;
  const refuse = (what: string): never =>
    L.unsupported("SC1090", e, `returning a '${objT.className}' from [Symbol.iterator]() as its iterator: ${what}`);
  const next = findMethodOn(L, info, "next");
  if (!next || next.sig.abstract === true) refuse("the class has no next() method");
  if (next!.sig.params.length !== 0) refuse("its next() takes a parameter (the for-of protocol passes none)");
  if (next!.sig.gen || next!.sig.async) refuse("its next() is a generator or async method, so its result is not an IteratorResult");
  if (next!.sig.ret.kind !== "record") refuse(`its next() answers '${L.fmt(next!.sig.ret)}', not an IteratorResult record`);
  const resT = next!.sig.ret as RecordType;
  const ret = findMethodOn(L, info, "return");
  let close: AdapterSpec["close"] = null;
  if (ret) {
    if (ret.sig.abstract === true || ret.sig.params.length !== 0) {
      refuse("its return() takes a parameter (IteratorClose passes none)");
    }
    if (ret.sig.gen || ret.sig.async) refuse("its return() is a generator or async method");
    const rt = ret.sig.ret;
    // Iterator<T>'s return() answers an IteratorResult, so a class that
    // type-checks as the iterator answers an object (Node's IteratorClose
    // TypeError on a non-object result cannot arise).
    if (rt.kind !== "record" && rt.kind !== "object") {
      refuse(`its return() answers '${L.fmt(rt)}' (IteratorClose requires an object result)`);
    }
    close = (refs) => closeCall(L, accessorCall(L, objT.className, "return", refs[0]!, [], rt, loc), "c.0", loc);
  } else if (mayHaveReturn(L, info)) {
    close = (refs) => {
      const locals: IrLocal[] = [];
      const stmts = closeIterator(L, info, () => refs[0]!, (call) => {
        const made = closeCall(L, call, `c.${locals.length}`, loc);
        locals.push(...made.locals);
        return made.stmts;
      }, loc);
      return { stmts, locals };
    };
  }
  const adapter = protocolAdapter(L, {
    key: `cls:${objT.className}:${typeKey(genT)}`,
    params: [{ name: "it", type: objT }],
    resT,
    genT,
    next: (refs) => accessorCall(L, objT.className, "next", refs[0]!, [], resT, loc),
    close,
    blame: e,
    loc,
  });
  return { kind: "call", callee: adapter, args: [L.lowerExpr(e)], type: genT, loc };
}

/** The module global where an adapter notes how the return() it made on an
 * early close answered: 1 a finished result carrying no value, 2 any other.
 * The adapter's own result cannot say, and a `yield*` over a class instance
 * held in a dynamic value has to know (class-view-iter.ts sets it to 0
 * before it closes). */
export function iteratorCloseGlobal(L: Lowerer): IrGlobal {
  const id = "%g.%iterclose";
  let g = L.globalsList.find((x) => x.id === id);
  if (g === undefined) {
    g = { id, name: "%iterclose", type: F64, mutable: true };
    L.globalsList.push(g);
  }
  return g;
}

/** The early close of an adapter's iterator, and the locals it needs. */
interface Close {
  stmts: IrStmt[];
  locals: IrLocal[];
}

/** A return() call on an early close, with its answer noted in
 * iteratorCloseGlobal where a dynamic value may drive the adapter: it is
 * kept in the local `id` there. */
function closeCall(L: Lowerer, call: IrExpr, id: string, loc: SrcLoc): Close {
  if (!L.sharedDynamic) return { stmts: [dropAnswer(L, call, loc)], locals: [] };
  const note = (n: number): IrStmt => ({ kind: "assign", localId: iteratorCloseGlobal(L).id, value: { kind: "numLit", value: n, type: F64, loc }, loc });
  const t = call.type;
  const fields = t.kind === "record" ? L.shapes.get(t.shapeId)!.fields : [];
  const done = fields.find((f) => f.name === "done");
  const value = fields.find((f) => f.name === "value");
  const res: IrExpr = { kind: "varRef", localId: id, type: t, loc };
  const get = (f: { name: string; type: IrType }): IrExpr =>
    ({ kind: "recordGet", obj: res, shapeId: (t as RecordType).shapeId, field: f.name, type: f.type, loc });
  // Only a boolean `done` beside no value (or one that can show it is
  // undefined) reads as finished with nothing.
  const empty = value === undefined ? null : undefinedTest(L, get(value), loc);
  const plain: IrExpr | null = done?.type.kind !== "bool" || (value !== undefined && empty === null) ? null
    : empty === null ? get(done)
    : { kind: "logical", op: "&&", left: get(done), right: empty, type: BOOL, loc };
  const missing = throwIfUndefined(L, res, loc);
  return {
    stmts: [
      { kind: "varDecl", localId: id, init: call, loc },
      ...(missing === null ? [] : [missing]),
      plain === null ? note(2) : { kind: "if", cond: plain, then: [note(1)], else_: [note(2)], loc },
    ],
    locals: [{ id, name: "closed", type: t, mutable: false }],
  };
}

/* ── the adapter ──────────────────────────────────────────────────────── */

interface AdapterSpec {
  /** Interning key: one adapter per iterator kind and channel type. */
  key: string;
  params: { name: string; type: IrType }[];
  /** next()'s result record. */
  resT: RecordType;
  genT: GenType;
  next: (refs: IrExpr[]) => IrExpr;
  /** The early close (the return() call); null when the iterator has no
   * return(). */
  close: ((refs: IrExpr[]) => Close) | null;
  blame: ts.Node;
  loc: SrcLoc;
}

const adapters = new WeakMap<Lowerer, Map<string, string>>();

/** The interned lifted generator running the protocol (the header's
 * sketch) over its parameters; its name. */
function protocolAdapter(L: Lowerer, spec: AdapterSpec): string {
  let known = adapters.get(L);
  if (!known) {
    known = new Map();
    adapters.set(L, known);
  }
  const existing = known.get(spec.key);
  if (existing) return existing;
  const { resT, genT, loc } = spec;
  const shape = L.shapes.get(resT.shapeId)!;
  const valueField = shape.fields.find((f) => f.name === "value");
  const doneField = shape.fields.find((f) => f.name === "done");
  const shown = L.fmt(resT);
  if (!valueField) L.unsupported("SC1090", spec.blame, `an iterator whose next() answers '${shown}' (an IteratorResult has a value field)`);
  if (doneField && doneField.type.kind !== "bool") {
    L.unsupported("SC1090", spec.blame, `an iterator whose next() answers '${shown}' (its done field must be a boolean)`);
  }
  const params = spec.params.map((p, i) => ({ localId: `p.${i}`, name: p.name, type: p.type }));
  const refs: IrExpr[] = params.map((p) => ({ kind: "varRef", localId: p.localId, type: p.type, loc }));
  const resRef: IrExpr = { kind: "varRef", localId: "r.0", type: resT, loc };
  const valueRead: IrExpr = { kind: "recordGet", obj: resRef, shapeId: resT.shapeId, field: "value", type: valueField!.type, loc };
  const value = elementOf(L, genT, valueRead);
  if (!value) {
    L.unsupported(
      "SC1090",
      spec.blame,
      `an iterator whose next() answers '${shown}' as an iterator over '${L.fmt(genT.yieldT)}' (its value field cannot convert to the element type)`,
    );
  }
  const yieldStmt: IrStmt = {
    kind: "exprStmt",
    expr: { kind: "yieldExpr", value: value!, type: genT.nextT.kind === "undefinedT" ? VOID : genT.nextT, loc },
    loc,
  };
  const locals: IrLocal[] = [
    ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
    { id: "r.0", name: "r", type: resT, mutable: false },
  ];
  const step: IrStmt[] = [{ kind: "varDecl", localId: "r.0", init: spec.next(refs), loc }];
  if (doneField) {
    step.push({
      kind: "if",
      cond: { kind: "recordGet", obj: resRef, shapeId: resT.shapeId, field: "done", type: BOOL, loc },
      then: [{ kind: "return", value: null, loc }],
      else_: null,
      loc,
    });
  }
  if (spec.close) {
    // `open` is still true only when the consumer's .return() unwound the
    // suspended yield — the one completion that closes the iterator.
    const close = spec.close(refs);
    locals.push({ id: "o.0", name: "open", type: BOOL, mutable: true }, ...close.locals);
    step.push(
      { kind: "varDecl", localId: "o.0", init: { kind: "boolLit", value: true, type: BOOL, loc }, loc },
      {
        kind: "tryCatch",
        tryBody: [yieldStmt, { kind: "assign", localId: "o.0", value: { kind: "boolLit", value: false, type: BOOL, loc }, loc }],
        catchBody: null,
        catchLocalId: null,
        finallyBody: [
          { kind: "if", cond: { kind: "varRef", localId: "o.0", type: BOOL, loc }, then: close.stmts, else_: null, loc },
        ],
        loc,
      },
    );
  } else {
    step.push(yieldStmt);
  }
  const name = `%iter.proto.${known.size}`;
  known.set(spec.key, name);
  L.liftedFns.push({
    name,
    params,
    returnType: genT.retT,
    generator: { yieldT: genT.yieldT, nextT: genT.nextT },
    locals,
    body: [{ kind: "while", cond: { kind: "boolLit", value: true, type: BOOL, loc }, body: step, loc }],
    loc,
  });
  return name;
}

/** A not-done result's value as the iterator's element: the value itself
 * when the types agree, the generator extraction for a union slot (an
 * IteratorResult record's `T | undefined` — done was just tested false,
 * so the slot holds a T), else the ordinary coercion. Null when none
 * applies. */
function elementOf(L: Lowerer, genT: GenType, read: IrExpr): IrExpr | null {
  if (typeEquals(read.type, genT.yieldT)) return read;
  const extracted = extractYieldValue(L, genT, read.type, read, read.loc);
  if (extracted) return extracted;
  const coerced = L.coerceToExpected(read, genT.yieldT);
  return typeEquals(coerced.type, genT.yieldT) ? coerced : null;
}
