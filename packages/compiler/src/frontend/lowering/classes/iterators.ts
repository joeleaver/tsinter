/* Class iterables: a class's statically resolved iterator protocol and
 * the open, next and drain calls over it. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { typeKey } from "../../../ir/nodes.js";
import { findMethodOn, accessorCall } from "./hierarchy.js";

/** A class type's ITERATOR PROTOCOL shape, statically resolved: the
   * receiver declares (or inherits) `[Symbol.iterator]()` (the
   * "sym:iterator" method slot) returning a class whose zero-parameter
   * `next()` returns a record with a `value` field and an optional
   * boolean `done` field (`{ value, done: false }` — the self-iterator
   * idiom returns `this`, so the iterator class is usually the receiver
   * itself). A MISSING done field never terminates — exactly JS, where
   * `undefined` is falsy forever (Node loops forever too; corpus
   * iterators of that shape are deliberately infinite). Iterator classes
   * declaring `return`/`throw` members stay out — the desugars below
   * never call IteratorClose, and silently skipping a declared return()
   * would drop user cleanup. Null when the shape doesn't hold — callers
   * keep their fences. */
  export interface ClassIteratorInfo {
    /** The `[Symbol.iterator]()` call's receiver class + its declarer. */
    className: string;
    /** The iterator object's type (the method's return). */
    iterT: IrType & { kind: "object" };
    /** next()'s result record type. */
    resultT: IrType & { kind: "record" };
    valueT: IrType;
    /** False: no done field — the protocol never terminates. */
    hasDone: boolean;
  }

  export function classIteratorOf(L: Lowerer, t: IrType): ClassIteratorInfo | null {
    if (t.kind !== "object") return null;
    const info = L.classes.get(t.className);
    if (!info) return null;
    const iter = findMethodOn(L, info, "sym:iterator");
    if (!iter || iter.sig.params.length !== 0 || iter.sig.abstract === true) return null;
    const iterT = iter.sig.ret;
    if (iterT.kind !== "object") return null;
    const itInfo = L.classes.get(iterT.className);
    if (!itInfo) return null;
    // IteratorClose honesty: a declared return()/throw() would be called
    // by JS on abrupt completion; these desugars never close.
    if (findMethodOn(L, itInfo, "return") || findMethodOn(L, itInfo, "throw")) return null;
    const next = findMethodOn(L, itInfo, "next");
    if (!next || next.sig.params.length !== 0 || next.sig.abstract === true) return null;
    const resultT = next.sig.ret;
    if (resultT.kind !== "record") return null;
    const shape = L.shapes.get(resultT.shapeId);
    const value = shape?.fields.find((f) => f.name === "value");
    if (!shape || !value) return null;
    const done = shape.fields.find((f) => f.name === "done");
    if (done && done.type.kind !== "bool") return null;
    return { className: t.className, iterT, resultT, valueT: value.type, hasDone: done !== undefined };
  }

/** The `it.next()` step of a class iterator as an ordinary (possibly
   * virtual) method call. */
  export function classIteratorNextCall(L: Lowerer, cit: ClassIteratorInfo, itRef: IrExpr, loc: SrcLoc): IrExpr {
    return accessorCall(L, cit.iterT.className, "next", itRef, [], cit.resultT, loc);
  }

/** `recv[Symbol.iterator]()` as an ordinary method call. */
  export function classIteratorOpenCall(L: Lowerer, cit: ClassIteratorInfo, recv: IrExpr, loc: SrcLoc): IrExpr {
    return accessorCall(L, cit.className, "sym:iterator", recv, [], cit.iterT, loc);
  }

/** `[...new C]` / `f(...new C)` over a CLASS ITERABLE: the eager drain —
   * an interned `%iter.drain.<n>(recv)` lifted function running the
   * whole protocol into a fresh element array (a doneless iterator loops
   * forever, exactly Node's spread of an infinite iterator). `elemT`
   * (default: the iterator's own value type) is the DESTINATION element —
   * a spread into a union-element literal (`[...numbers, ...symbols]` as
   * `(number | symbol)[]`) pushes each value wrapped into its arm. Null
   * when the value isn't a recognized class iterable or the element
   * doesn't coerce — spread fences stay. */
  export function classIteratorDrainCall(L: Lowerer, src: IrExpr, loc: SrcLoc, elemT?: IrType): IrExpr | null {
    const cit = classIteratorOf(L, src.type);
    if (!cit) return null;
    const outElem = elemT ?? cit.valueT;
    // Probe the element coercion purely: identical types, or an arm of a
    // union destination (the wrap coerceToExpected applies below).
    if (!typeEquals(outElem, cit.valueT)) {
      if (outElem.kind !== "union" || L.armTag(outElem.unionId, cit.valueT) < 0) return null;
    }
    const outT = arrayOf(outElem);
    const key = `${cit.className}:${typeKey(outElem)}`;
    let name = L.iterDrainHelpers.get(key);
    if (!name) {
      name = `%iter.drain.${L.iterDrainHelpers.size}`;
      L.iterDrainHelpers.set(key, name);
      const recvT: IrType = { kind: "object", className: cit.className };
      const recvRef: IrExpr = { kind: "varRef", localId: "r.0", type: recvT, loc };
      const itRef: IrExpr = { kind: "varRef", localId: "it.0", type: cit.iterT, loc };
      const outRef: IrExpr = { kind: "varRef", localId: "out.0", type: outT, loc };
      const resRef: IrExpr = { kind: "varRef", localId: "res.0", type: cit.resultT, loc };
      const valueRead: IrExpr = { kind: "recordGet", obj: resRef, shapeId: cit.resultT.shapeId, field: "value", type: cit.valueT, loc };
      const loop: IrStmt[] = [
        { kind: "varDecl", localId: "res.0", init: classIteratorNextCall(L, cit, itRef, loc), loc },
        ...(cit.hasDone
          ? [
              {
                kind: "if",
                cond: { kind: "recordGet", obj: resRef, shapeId: cit.resultT.shapeId, field: "done", type: BOOL, loc },
                then: [{ kind: "return", value: outRef, loc }],
                else_: null,
                loc,
              } satisfies IrStmt,
            ]
          : []),
        {
          kind: "exprStmt",
          expr: {
            kind: "arrIntrinsic",
            method: "push",
            receiver: outRef,
            args: [L.coerceToExpected(valueRead, outElem)],
            type: F64,
            loc,
          },
          loc,
        },
      ];
      L.liftedFns.push({
        name,
        params: [{ localId: "r.0", name: "r", type: recvT }],
        returnType: outT,
        locals: [
          { id: "r.0", name: "r", type: recvT, mutable: false },
          { id: "it.0", name: "it", type: cit.iterT, mutable: false },
          { id: "out.0", name: "out", type: outT, mutable: false },
          { id: "res.0", name: "res", type: cit.resultT, mutable: true },
        ],
        body: [
          { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
          { kind: "varDecl", localId: "it.0", init: classIteratorOpenCall(L, cit, recvRef, loc), loc },
          {
            kind: "while",
            cond: { kind: "boolLit", value: true, type: BOOL, loc },
            body: loop,
            loc,
          },
          // Doneless iterators never leave the loop; satisfies the
          // all-paths-return rule (the retag-helper convention).
          {
            kind: "throw",
            value: { kind: "strLit", value: "tsinter: internal error: iterator drain fell through", type: STRING, loc },
            throws: "nothing",
            loc,
          },
        ],
        loc,
      });
    }
    return { kind: "call", callee: name, args: [src], type: outT, loc };
  }

/** The tail of a class iterable's protocol from an already-open ITERATOR
   * object (`var [a, ...rest] = new C` — the rest element drains whatever
   * next() still yields): the drain loop keyed by the iterator class. */
  export function classIteratorRestDrainCall(L: Lowerer, cit: ClassIteratorInfo, itVal: IrExpr, loc: SrcLoc): IrExpr {
    const outT = arrayOf(cit.valueT);
    const key = `it:${cit.iterT.className}`;
    let name = L.iterDrainHelpers.get(key);
    if (!name) {
      name = `%iter.drain.${L.iterDrainHelpers.size}`;
      L.iterDrainHelpers.set(key, name);
      const itRef: IrExpr = { kind: "varRef", localId: "it.0", type: cit.iterT, loc };
      const outRef: IrExpr = { kind: "varRef", localId: "out.0", type: outT, loc };
      const resRef: IrExpr = { kind: "varRef", localId: "res.0", type: cit.resultT, loc };
      const loop: IrStmt[] = [
        { kind: "varDecl", localId: "res.0", init: classIteratorNextCall(L, cit, itRef, loc), loc },
        ...(cit.hasDone
          ? [
              {
                kind: "if",
                cond: { kind: "recordGet", obj: resRef, shapeId: cit.resultT.shapeId, field: "done", type: BOOL, loc },
                then: [{ kind: "return", value: outRef, loc }],
                else_: null,
                loc,
              } satisfies IrStmt,
            ]
          : []),
        {
          kind: "exprStmt",
          expr: {
            kind: "arrIntrinsic",
            method: "push",
            receiver: outRef,
            args: [{ kind: "recordGet", obj: resRef, shapeId: cit.resultT.shapeId, field: "value", type: cit.valueT, loc }],
            type: F64,
            loc,
          },
          loc,
        },
      ];
      L.liftedFns.push({
        name,
        params: [{ localId: "it.0", name: "it", type: cit.iterT }],
        returnType: outT,
        locals: [
          { id: "it.0", name: "it", type: cit.iterT, mutable: false },
          { id: "out.0", name: "out", type: outT, mutable: false },
          { id: "res.0", name: "res", type: cit.resultT, mutable: true },
        ],
        body: [
          { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
          { kind: "while", cond: { kind: "boolLit", value: true, type: BOOL, loc }, body: loop, loc },
          {
            kind: "throw",
            value: { kind: "strLit", value: "tsinter: internal error: iterator drain fell through", type: STRING, loc },
            throws: "nothing",
            loc,
          },
        ],
        loc,
      });
    }
    return { kind: "call", callee: name, args: [itVal], type: outT, loc };
  }
