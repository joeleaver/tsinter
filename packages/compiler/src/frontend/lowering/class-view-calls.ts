/* The methods a class-instance view hands to dynamic code
 * (class-views.ts): `o.m` read through `unknown`/`any` is a function
 * value whose `this` is the call's own, as in Node (SEMANTICS.md S115
 * (iv)). Its parameters take dynamic values, checked into the method's
 * parameter types; its result crosses back lifted.
 *
 * A `this` that is no instance of the method's declaring class still
 * runs the method when it is an instance of the ancestor a copy of the
 * body was lowered against (this-uses.ts, GH #300). Any other `this`
 * stops by name.
 *
 * A typed-composite parameter (a record, an array, a union carrying one)
 * takes only a value shared from that type, by reference; any other
 * dynamic value stops by name when the method is called (methodArg). */
import type { Lowerer } from "./lowerer.js";
import { PoisonError } from "./lower-errors.js";
import * as ts from "../ts7/adapter.js";
import { classUnview, fence, fencedValue, undef, userErrorClass, userErrorExitHelper } from "./class-views.js";
import { findGenericMethodOn } from "./classes/hierarchy.js";
import { lowerClassMethodBodyAs } from "./classes/members.js";
import { type ClassInfo } from "./classes/class-info.js";
import { implicitDefaultInstance } from "./calls/implicit-instances.js";
import { type GenericInstance } from "./calls/generic-instances.js";
import { sharedAncestorOf, thisAsOf, thisMembersOf } from "./this-uses.js";
import { crossesAsOwnView, ownViewExit } from "./ambient-own-view.js";
import { fmtS, isTypedComposite } from "./island-views/shared.js";
import { BOOL, DYN, JSVAL, typeEquals, typeKey, type IrExpr, type IrFunction, type IrGlobal, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";

/** An implicit-any method's all-dynamic instance (the one a function value
 * of it names), with its declaring class. */
export function implicitMethodOf(L: Lowerer, info: ClassInfo, name: string): { declarer: ClassInfo; inst: GenericInstance } | null {
  const g = findGenericMethodOn(L, info, name);
  if (g === null || g.info.implicitParams === undefined) return null;
  return { declarer: g.declarer, inst: implicitDefaultInstance(L, g.info.decl, g.info) };
}

/** A call of instance method `key` (a method name or "get:x") on `recv`,
 * dispatched like the lowering's own method calls. */
export function methodCall(L: Lowerer, info: ClassInfo, key: string, recv: IrExpr, args: IrExpr[], loc: SrcLoc): IrExpr | null {
  const found = L.findMethodOn(info, key);
  if (!found || found.sig.abstract === true) return null;
  if (L.overrideBelow(info, key)) {
    L.noteVirtualEdge(info, key);
    return { kind: "virtualCall", className: info.def.name, method: key, args: [L.upcastTo(recv, info.def.name), ...args], type: found.sig.ret, loc };
  }
  L.noteEdge(`%${found.declarer.def.name}.${key}`);
  return { kind: "call", callee: `%${found.declarer.def.name}.${key}`, args: [L.upcastTo(recv, found.declarer.def.name), ...args], type: found.sig.ret, loc };
}

/** A STATIC call of the method `key` as `info` looks it up (its nearest
 * declarer's body, whatever the receiver's runtime class overrides) — a
 * prototype method called with another `this` (`G.prototype.a.call(h)`). */
function declarerCall(L: Lowerer, info: ClassInfo, key: string, recv: IrExpr, args: IrExpr[], loc: SrcLoc): IrExpr | null {
  const found = L.findMethodOn(info, key);
  if (!found || found.sig.abstract === true) return null;
  L.noteEdge(`%${found.declarer.def.name}.${key}`);
  return { kind: "call", callee: `%${found.declarer.def.name}.${key}`, args: [L.upcastTo(recv, found.declarer.def.name), ...args], type: found.sig.ret, loc };
}

/** A typed value lifted into the dynamic world (an instance as its view,
 * a promise boxed, ...): the lowering's own crossing into `any`, or a
 * fence-carrying undefined when that crossing has no conversion. */
export function liftOut(L: Lowerer, e: IrExpr, loc: SrcLoc): IrExpr {
  const out = L.coerceToExpected(e, JSVAL);
  if (out.type.kind === "jsval") return out;
  return fencedValue(L, undef(loc), "SC1090", `a '${L.fmt(e.type)}' value reaching dynamic code from a class instance shared with it is not supported yet [SC1090 at a class instance shared with dynamic code]`, loc);
}

/** A dynamic argument converted into a typed parameter, or null when no
 * conversion exists. */
export function exitArg(L: Lowerer, v: IrExpr, t: IrType): IrExpr | null {
  if (t.kind === "jsval") return v;
  if (t.kind === "object" && userErrorClass(L, t)) {
    return { kind: "call", callee: userErrorExitHelper(L, t, v.loc), args: [v], type: t, loc: v.loc };
  }
  const out = L.coerceToExpected(v, t);
  return typeEquals(out.type, t) ? out : null;
}

/** A dynamic argument converted into a typed parameter of a method a
 * class view hands out (boundMethodFn), or null when no conversion
 * exists (the call then stops by name). A typed-composite parameter
 * never takes a copy, which the island-view pass would refuse at build
 * time for every viewed class with such a method, called or not
 * (SEMANTICS.md S115, the class-view method note): it takes the own-view
 * exit, so a value shared from exactly that type is the same value, and
 * any other value ends the program by name at the call. `param` names
 * the parameter in that stop. A composite union the own-view exit does
 * not serve has no conversion. */
function methodArg(L: Lowerer, v: IrExpr, t: IrType, param: string): IrExpr | null {
  if (!L.sharedDynamic || !isTypedComposite(L, t)) return exitArg(L, v, t);
  if (t.kind === "array" || t.kind === "record") {
    const what = `${param} (it takes only a value shared from a typed '${fmtS(L, t)}')`;
    return { kind: "jsUnview", value: v, typeKey: typeKey(t), what, type: t, loc: v.loc };
  }
  return crossesAsOwnView(L, t) ? ownViewExit(L, v, t) : null;
}

/** The module global holding the one method function of (declarer,
 * method) read through class views (S115 (iv)); undefined until the first
 * read. */
export function methodFnGlobal(L: Lowerer, declarer: ClassInfo, method: string): { fn: IrGlobal; made: IrGlobal } {
  const id = `%g.%mfn.${declarer.def.name}.${method.replace(/[^A-Za-z0-9_$]/g, "_")}`;
  const get = (gid: string, type: IrType): IrGlobal => {
    const have = L.globalsList.find((g) => g.id === gid);
    if (have !== undefined) return have;
    const g: IrGlobal = { id: gid, name: gid.slice(3), type, mutable: true };
    L.globalsList.push(g);
    return g;
  };
  // (a separate flag: a jsval global has no value before its first write)
  return { fn: get(id, JSVAL), made: get(`${id}.made`, BOOL) };
}

/** The shared method functions a Lowerer has lifted: name -> arity. */
const sharedMethodFnsBy = new WeakMap<Lowerer, Map<string, number>>();
function sharedMethodFns(L: Lowerer): Map<string, number> {
  let m = sharedMethodFnsBy.get(L);
  if (m === undefined) {
    m = new Map();
    sharedMethodFnsBy.set(L, m);
  }
  return m;
}

/** The bound-method FUNC for `name` on the instance captured as `x.0`:
 * every parameter takes a dynamic value (checked into the method's own
 * parameter types), the result crosses back lifted. */
export function boundMethodFn(L: Lowerer, factory: string, info: ClassInfo, name: string, x: () => IrExpr, cap: { localId: string; name: string; type: IrType }, capLocal: { id: string; name: string; type: IrType; mutable: false; boxed: true }, loc: SrcLoc, receiverFromThis = true, shared = false): IrExpr {
  const found = L.findMethodOn(info, name);
  const implicit = found === null ? implicitMethodOf(L, info, name) : null;
  const fnName = `${factory}.m.${name.replace(/[^A-Za-z0-9_$]/g, "_")}`;
  // A SHARED function (one per declaring class and method, receiver from
  // `this`) captures nothing and is lifted once.
  // (Recorded per Lowerer, before the body lowers: the lifted-function list
  // drains into the module between view factories, and a view factory built
  // while this body lowers reads the same method.)
  if (shared) {
    const made = sharedMethodFns(L).get(fnName);
    if (made !== undefined) {
      return { kind: "jsMarshal", value: { kind: "closure", fnName, captures: [], type: { kind: "func", params: Array.from({ length: made }, () => JSVAL), ret: JSVAL }, loc }, fnName: name, type: JSVAL, loc } as IrExpr;
    }
  }
  const shapes = found !== null ? found.sig.params : implicit!.inst.params;
  const fixed = shapes.filter((p) => p.mode === "required" || p.mode === "omittable");
  const body: IrStmt[] = [];
  const params = fixed.map((_, i) => ({ localId: `a.${i}`, name: `a${i}`, type: JSVAL as IrType }));
  // Recorded before the body lowers: lifting a result can build another
  // class's view, which reads this same method and must reuse the name.
  if (shared) sharedMethodFns(L).set(fnName, params.length);
  if (fixed.length !== shapes.length) {
    body.push(fence(`calling the method '${name}' (its rest parameter) through a class instance shared with dynamic code is not supported yet`, loc));
    body.push({ kind: "return", value: undef(loc), loc });
  } else {
    // Each call site converts the arguments afresh (an IR node sits at one
    // place in the tree).
    const owner = info.def.name.replace(/^%m\d+\./, "").replace(/^%/, "");
    const param = (i: number): string => `the parameter ${i + 1} of the method '${name}' of a '${owner}' instance shared with dynamic code`;
    const argsOf = (): IrExpr[] => fixed.map((p, i) => methodArg(L, { kind: "varRef", localId: `a.${i}`, type: JSVAL, loc }, p.type, param(i))!);
    const args: IrExpr[] = [];
    let ok = true;
    for (let i = 0; i < fixed.length; i++) {
      const a = methodArg(L, { kind: "varRef", localId: `a.${i}`, type: JSVAL, loc }, fixed[i]!.type, param(i));
      if (a === null) {
        ok = false;
        body.push(fence(`calling the method '${name}' through a class instance shared with dynamic code: its parameter ${i + 1} ('${L.fmt(fixed[i]!.type)}') takes no dynamic value yet`, loc));
        body.push({ kind: "return", value: undef(loc), loc });
        break;
      }
      args.push(a);
    }
    if (ok) {
      // The receiver is the call's own `this`, as in Node: `o.m(x)`
      // passes the view, `o.m.call(other, x)` another view of the class.
      // A detached call (`const f = o.m; f(x)`, `this` undefined) — or a
      // `this` that is no instance of the class — stops by name where
      // Node runs the method with that `this` (SEMANTICS.md S115 (iv)).
      // GH #191's error views keep the captured instance: their dynamic
      // value is the error encoding, never a class view, and a method
      // read as a value stops by name before any call (errv `kind` 5).
      const t = x().type as IrType & { kind: "object" };
      const label = t.className.replace(/^%m\d+\./, "").replace(/^%/, "");
      const th = (): IrExpr => ({ kind: "varRef", localId: "th.0", type: JSVAL, loc });
      if (!receiverFromThis) body.push({ kind: "varDecl", localId: "r.0", init: x(), loc });
      else body.push({ kind: "varDecl", localId: "th.0", init: { kind: "jsMarshal", value: { kind: "libCall", fn: "dyn.this", args: [], type: DYN, loc }, type: JSVAL, loc } as IrExpr, loc });
      if (receiverFromThis) body.push({
        kind: "if",
        cond: { kind: "unary", op: "!", operand: { kind: "jsViewOfClass", value: th(), className: t.className, type: BOOL, loc }, type: BOOL, loc },
        then: [
          // A `this` of another class still runs the method when it is an
          // instance of the ancestor a copy of the body was lowered
          // against (this-uses.ts): the body Node runs, reading the
          // members through that class.
          ...(found !== null && implicit === null ? otherThisCalls(L, found.declarer, name, th, argsOf, loc) : []),
          fence(`calling the method '${name}' of a '${label}' instance shared with dynamic code with a 'this' that is no '${label}' instance (a method read off the instance and called detached, or through .call/.apply with another value) is not supported yet (SEMANTICS.md S115)`, loc),
          { kind: "return", value: undef(loc), loc },
        ],
        else_: null,
        loc,
      });
      if (receiverFromThis) body.push({ kind: "varDecl", localId: "r.0", init: classUnview(L, th(), t, loc), loc });
      // Through `this`, the call runs THIS factory's method body — the
      // declarer the view's own class looks up (Node's `G.prototype.a`),
      // never a virtual dispatch on the receiver: `g.a.call(h)` with h a
      // subclass instance overriding `a` still runs G's `a` (GH #186).
      const recvRef: IrExpr = { kind: "varRef", localId: "r.0", type: t, loc };
      const call = implicit !== null
        ? (L.noteEdge(implicit.inst.name),
          { kind: "call", callee: implicit.inst.name, args: [L.upcastTo(recvRef, implicit.declarer.def.name), ...args], type: implicit.inst.returnType, loc } as IrExpr)
        : receiverFromThis
          ? declarerCall(L, info, name, recvRef, args, loc)
          : methodCall(L, info, name, recvRef, args, loc);
      if (call === null) {
        // An ABSTRACT signature: no instance has this exact class (the
        // view factory dispatches to the concrete subclass's own view
        // first, whose lookup finds the override), so this body is never
        // reached; it stops by name rather than calling nothing.
        body.push(fence(`calling the abstract method '${name}' of '${label}' through a class instance shared with dynamic code`, loc));
        body.push({ kind: "return", value: undef(loc), loc });
      } else if (call.type.kind === "void") {
        body.push({ kind: "exprStmt", expr: call, loc }, { kind: "return", value: undef(loc), loc });
      } else {
        body.push({ kind: "return", value: liftOut(L, call, loc), loc });
      }
    }
  }
  const fn: IrFunction = {
    name: fnName,
    params,
    returnType: JSVAL,
    captures: shared ? [] : [cap],
    locals: [
      ...(shared ? [] : [capLocal]),
      ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: true })),
      { id: "th.0", name: "th", type: JSVAL, mutable: true },
      { id: "r.0", name: "r", type: x().type, mutable: true },
    ],
    body,
    loc,
  };
  L.liftedFns.push(fn);
  const fnT: IrType = { kind: "func", params: params.map(() => JSVAL), ret: JSVAL };
  return { kind: "jsMarshal", value: { kind: "closure", fnName, captures: shared ? [] : [cap.localId], type: fnT, loc }, fnName: name, type: JSVAL, loc } as IrExpr;
}

/** What `boundMethodFn` does for a `this` that is no instance of the
 * method's declaring class `declarer` (the view's own class: one shared
 * function per declarer): when a copy of the body runs on an ancestor
 * (thisAsCopy), an `if` that unviews an instance of it and returns the
 * copy's lifted result. */
function otherThisCalls(L: Lowerer, declarer: ClassInfo, name: string, th: () => IrExpr, argsOf: () => IrExpr[], loc: SrcLoc): IrStmt[] {
  const sig = declarer.methods.get(name);
  if (sig === undefined || sig.abstract === true) return [];
  const copy = thisAsCopy(L, declarer, name);
  if (copy === null) return [];
  // The call answers the method's own type (an async copy's body returns
  // the promise's inner type; its callers see the promise).
  const t: IrType & { kind: "object" } = { kind: "object", className: copy.ancestor.def.name };
  const call: IrExpr = { kind: "call", callee: copy.fnName, args: [classUnview(L, th(), t, loc), ...argsOf()], type: sig.ret, loc };
  return [{
    kind: "if",
    cond: { kind: "jsViewOfClass", value: th(), className: t.className, type: BOOL, loc },
    then: call.type.kind === "void"
      ? [{ kind: "exprStmt", expr: call, loc }, { kind: "return", value: undef(loc), loc }]
      : [{ kind: "return", value: liftOut(L, call, loc), loc }],
    else_: null,
    loc,
  }];
}

/** The copies made so far, per Lowerer: (declarer, method) -> the copy,
 * or null when the method has none. */
const thisAsCopiesBy = new WeakMap<Lowerer, Map<string, { ancestor: ClassInfo; fnName: string; fn: IrFunction } | null>>();

/** The method `name` of `declarer` lowered once more with `this` typed as
 * the shared ancestor of the members its body uses (this-uses.ts), or
 * null when no ancestor has them all, the body uses `this` some other
 * way, or the copy does not lower without a diagnostic. A copy that
 * would report one is dropped (its `this` then stops by name, as before):
 * the method's own lowering already reports what is wrong with the body,
 * and nothing the ancestor reads may fail a build that compiled before. */
function thisAsCopy(L: Lowerer, declarer: ClassInfo, name: string): { ancestor: ClassInfo; fnName: string; fn: IrFunction } | null {
  let memo = thisAsCopiesBy.get(L);
  if (memo === undefined) {
    memo = new Map();
    thisAsCopiesBy.set(L, memo);
  }
  const key = `${declarer.def.name}\u0000${name}`;
  if (memo.has(key)) return memo.get(key)!;
  memo.set(key, null);
  let member: ts.MethodDeclaration | null = null;
  for (const m of L.classMethodMembers(declarer)) {
    if (m.mName === name && ts.isMethodDeclaration(m.member)) member = m.member;
  }
  if (member === null) return null;
  const names = thisMembersOf(member);
  if (names === null) return null;
  const ancestor = sharedAncestorOf(L, declarer, names);
  if (ancestor === null) return null;
  const thisAs = thisAsOf(L, member, ancestor);
  if (thisAs === null) return null;
  const fnName = `%thisas.${memo.size}`;
  const sink: ScrDiagnostic[] = [];
  const prevSink = L.diagSink;
  const prevThisAs = L.thisAs;
  const diagsBefore = L.diags.length;
  L.diagSink = sink;
  L.thisAs = thisAs;
  let fn: IrFunction | null = null;
  try {
    fn = lowerClassMethodBodyAs(L, declarer, member, ancestor, fnName);
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    fn = null;
  } finally {
    L.diagSink = prevSink;
    L.thisAs = prevThisAs;
  }
  // (A nested deferred collection resets the sink to null: what reached
  // the build's own list is taken back too.)
  if (L.diags.length > diagsBefore) {
    L.diags.splice(diagsBefore);
    fn = null;
  }
  if (fn === null || sink.length > 0) return null;
  L.liftedFns.push(fn);
  const made = { ancestor, fnName, fn };
  memo.set(key, made);
  return made;
}
