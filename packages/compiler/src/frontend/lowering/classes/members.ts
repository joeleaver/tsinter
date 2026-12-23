/* Member lowering: a class's methods, accessors and static methods as
 * module functions, member names, and synthesized throwing setters. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { newFnCtx } from "../fn-ctx.js";
import { IrFunction, IrLocal, IrParam, IrType, STRING, VOID } from "../../../ir/nodes.js";
import { appendImplicitUndefinedReturn } from "../calls/signatures.js";
import { blockBodyOf } from "../calls/fn-decls.js";
import { locOf } from "../../program.js";
import { markIteratorMethodCtx } from "../lower-iterables.js";
import type { ClassInfo } from "./class-info.js";
import { withInstanceBindings } from "./generics.js";
import { lowerBody } from "../close-refusals.js";

/** Constructor and methods become module functions `%C.name` whose first
   * param is `this`. Field initializers run in declaration order at the top
   * of a base class's constructor; a derived class's run right after its
   * super() call returns (tsc/JS initialization order). Reachability gates
   * each member independently: an unreached method body never lowers and
   * never emits (pinned by the corpus), while every override a reachable
   * virtualCall can dispatch to was marked by the discovery pass. */
  /** True when a MIXIN class's constructor is the pure forwarding shape:
   * exactly one rest parameter, `super(...args)` as the first statement,
   * and no other reference to the parameter — the one rest-constructor
   * form with an exact static story under monomorphization (the
   * instantiation adopts the base's ABI; see collectClassShapeInner). */
  export function mixinForwardingCtor(L: Lowerer, ctor: ts.ConstructorDeclaration): boolean {
    if (ctor.parameters.length !== 1 || !ctor.body) return false;
    const p = ctor.parameters[0]!;
    if (!p.dotDotDotToken || !ts.isIdentifier(p.name)) return false;
    const paramName = p.name;
    const paramSym = L.checker.getSymbolAtLocation(paramName);
    if (!paramSym) return false;
    const first = ctor.body.statements[0];
    if (!first || !ts.isExpressionStatement(first) || !ts.isCallExpression(first.expression)) return false;
    const call = first.expression;
    if (call.expression.kind !== ts.SyntaxKind.SuperKeyword) return false;
    if (call.arguments.length !== 1) return false;
    const a = call.arguments[0]!;
    if (!ts.isSpreadElement(a) || !ts.isIdentifier(a.expression)) return false;
    const spreadIdent = a.expression;
    if (L.checker.getSymbolAtLocation(spreadIdent) !== paramSym) return false;
    let extraRef = false;
    ts.walkPreorder(ctor.body, (n) => {
      if (n === spreadIdent) return undefined;
      if (ts.isIdentifier(n) && n.text === paramName.text && L.checker.getSymbolAtLocation(n) === paramSym) {
        extraRef = true;
        return "stop";
      }
      return undefined;
    });
    return !extraRef;
  }

export function lowerClassMembers(L: Lowerer, info: ClassInfo): IrFunction[] {
    const out: IrFunction[] = [];
    const className = info.def.name;
    // Generic-class INSTANTIATIONS (and mixin instantiations) are
    // demand-driven like generic-fn instances, not reachability units:
    // they are never registered as units, so wantBody's name-keyed gate
    // cannot apply — every member of a demanded instantiation lowers.
    const always = info.genericInstance !== undefined || info.mixinInstance !== undefined;
    // A FAMILY has no constructor function at all (nothing constructs it;
    // construction resolves to instantiations) and declares no instance
    // members — only its statics lower below.
    // A poison OUTSIDE the per-statement catches (a fenced parameter
    // default — declareParams lowers it before any statement-level catch
    // exists): the diagnostic is recorded — the member skips like a
    // signature-blocked function (lowerStaticMethod's rule) instead of
    // crashing the whole lowering.
    if (!info.generic && (always || L.wantBody(`%${className}.constructor`))) {
      try {
        out.push(always ? L.lowerClassCtor(info) : lowerBody(L, `%${className}.constructor`, () => L.lowerClassCtor(info)));
      } catch (e) {
        if (!(e instanceof PoisonError)) throw e;
      }
    }
    for (const { mName, member } of L.classMethodMembers(info)) {
      if (!always && !L.wantBody(`%${className}.${mName}`)) continue;
      try {
        // (Of an instantiation, whose members all lower, none is a close's.)
        const fn = always ? L.lowerClassMethodMember(info, member) : lowerBody(L, `%${className}.${mName}`, () => L.lowerClassMethodMember(info, member));
        if (fn) out.push(fn);
      } catch (e) {
        if (!(e instanceof PoisonError)) throw e;
      }
    }
    for (const name of info.staticMethods?.keys() ?? []) {
      if (!L.wantBody(`%${className}.static:${name}`)) continue;
      const fn = lowerBody(L, `%${className}.static:${name}`, () => lowerStaticMethod(L, info, name));
      if (fn) out.push(fn);
    }
    for (const prop of info.throwingSetters) {
      if (always || L.wantBody(`%${className}.set:${prop}`)) out.push(L.throwingSetterFn(info, prop));
    }
    return out;
  }

/** The lowered method-map name of a class member: identifier text, a
   * COMPUTED name that folds to one compile-time string
   * (foldedStringKeyOf — the object-literal computed-key machinery
   * applied to method positions; tsc late-bound the member under exactly
   * that name), or the reserved slot "sym:iterator" for
   * `[Symbol.iterator]` (a name no user identifier can spell — the
   * accessor "get:x" convention; for-of, spreads, and array destructuring
   * dispatch to it through the iterator protocol). Null for genuinely
   * runtime-keyed names — the computed-member fences stay. */
  export function classMemberNameOf(L: Lowerer, name: ts.PropertyName): string | null {
    if (ts.isIdentifier(name)) return name.text;
    // #private methods key by their spelled name ('#m') — '#' is
    // unspellable in public identifiers, the accessor-colon precedent.
    if (ts.isPrivateIdentifier(name)) return name.text;
    if (!ts.isComputedPropertyName(name)) return null;
    let e = name.expression;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (ts.isPropertyAccessExpression(e) && L.stdlibGlobalMember(e, "Symbol") === "iterator") {
      return "sym:iterator";
    }
    return L.foldedStringKeyOf(name.expression);
  }

/** One method or accessor body as its module function `%C.name`
   * (accessors are methods with property syntax: "get:x"/"set:x" entries —
   * see collectClassShape). */
  export function lowerClassMethodMember(L: Lowerer, info: ClassInfo,
    fnLike: ts.MethodDeclaration | ts.AccessorDeclaration,): IrFunction | null {
    return withInstanceBindings(L, info, () => lowerClassMethodMemberInner(L, info, fnLike, null));
  }

  /** The same method body once more as `fnName`, with `this` typed as the
   * ancestor `thisClass` (this-uses.ts: a body that uses only members the
   * ancestor declares, run on a `this` of another class under it). Its
   * statements were counted with the method's own lowering. */
  export function lowerClassMethodBodyAs(L: Lowerer, info: ClassInfo,
    fnLike: ts.MethodDeclaration, thisClass: ClassInfo, fnName: string): IrFunction | null {
    const prevSuppress = L.suppressStats;
    L.suppressStats = true;
    try {
      return withInstanceBindings(L, info, () => lowerClassMethodMemberInner(L, info, fnLike, { thisClass, fnName }));
    } finally {
      L.suppressStats = prevSuppress;
    }
  }

  function lowerClassMethodMemberInner(L: Lowerer, info: ClassInfo,
    fnLike: ts.MethodDeclaration | ts.AccessorDeclaration,
    as: { thisClass: ClassInfo; fnName: string } | null): IrFunction | null {
    const className = info.def.name;
    const thisType: IrType = { kind: "object", className: as?.thisClass.def.name ?? className };
    const memberName = ts.isMethodDeclaration(fnLike) ? classMemberNameOf(L, fnLike.name) : ts.isIdentifier(fnLike.name) || ts.isPrivateIdentifier(fnLike.name) ? fnLike.name.text : null;
    if (memberName === null) return null;
    const mName = ts.isMethodDeclaration(fnLike)
      ? memberName
      : `${ts.isGetAccessor(fnLike) ? "get" : "set"}:${memberName}`;
    const sig = info.methods.get(mName);
    if (!sig || !fnLike.body) return null;
    const prevClass = L.currentClass;
    L.currentClass = info;
    // ASYNC methods: the module function is an async IrFunction — its
    // body returns the promise's INNER type (a `return v` fulfills with
    // v) and every call enters through the emitted fiber spawn wrapper
    // (callTargetC routes by fn.async; `this` rides as param 0 in the
    // spawn's argument pack). Dispatch is static by construction — the
    // override fence at collection keeps async methods out of vtables.
    const isAsync = sig.async === true && sig.ret.kind === "promise";
    // GENERATOR methods (#private, *[Symbol.iterator]): the module
    // function is a generator IrFunction — the body returns the TReturn
    // channel, yields ride ctx.generator, and every call (direct by
    // construction — privates never virtualize, and no override chain may
    // touch a generator method) enters through the emitted gen-spawn
    // wrapper with `this` in the argument pack, answering the suspended
    // generator.
    const genCh = sig.gen !== undefined && sig.ret.kind === "generator" ? sig.gen : null;
    const bodyReturn = isAsync && sig.ret.kind === "promise"
      ? sig.ret.inner
      : genCh !== null
        ? L.genBodyReturnType(sig.ret)
        : sig.ret;
    const fnCtx = newFnCtx(false, null, null, bodyReturn);
    fnCtx.isAsync = isAsync;
    if (genCh !== null) fnCtx.generator = genCh;
    // A non-generator `[Symbol.iterator]()` declared IterableIterator<T>
    // may return an array's own values(): iteratorMethodReturn answers
    // that return as a generator over the array (lower-iterables).
    if (genCh === null && mName === "sym:iterator" && sig.ret.kind === "generator") markIteratorMethodCtx(fnCtx);
    L.fnStack.push(fnCtx);
    try {
      const thisLocal = L.declareThis(thisType);
      const params: IrParam[] = [{ localId: thisLocal.id, name: "this", type: thisType }];
      // `this` is declared first, so method parameter DEFAULTS may use it
      // (JS allows this in method defaults; it is param 0 here).
      const declared = L.declareParams(fnLike.parameters, sig.params);
      params.push(...declared.params);
      // blockBodyOf, never `.body`: a JSDoc `@type` on a method or setter
      // makes tsgo's client AST answer the TYPE node as `.body` (an
      // upstream typescript-go decoding bug; GH #107 — the lowerStmts
      // crash). The real Block is still among the children.
      const block = blockBodyOf(fnLike);
      if (!block) L.unsupported("SC1090", fnLike, "methods whose block body the frontend cannot locate");
      const body = [...declared.prologue, ...L.lowerStmts(block.statements)];
      // GH #126: a body the checker proved always returns can still complete
      // when a value lied about its type (an exhaustive switch over a bad
      // discriminant) — the plain functions' completion, for methods too,
      // generator methods included (a dyn return channel — `Generator<any>`
      // — completes with the dyn undefined, as a function* declaration's).
      appendImplicitUndefinedReturn(L, body, bodyReturn, locOf(fnLike));
      const fn: IrFunction = {
        name: as?.fnName ?? `%${className}.${mName}`,
        params,
        returnType: bodyReturn,
        locals: L.ctx.locals,
        body,
        loc: locOf(fnLike),
      };
      if (isAsync) fn.async = true;
      if (genCh !== null) fn.generator = genCh;
      return fn;
    } finally {
      L.fnStack.pop();
      L.currentClass = prevClass;
    }
  }

/** One static method body as its module function `%C.static:m` — an
   * ordinary function with NO `this` param. `this` and `super` inside
   * name the RECEIVER class in JS (dynamic — `F.who()` sees F even when
   * who() is declared on E), which has no static story here: both are
   * named fences, with arrow functions transparent (they inherit the
   * method's `this`) and this-binding function forms opaque — the static-
   * block rule verbatim. */
  export function lowerStaticMethod(L: Lowerer, info: ClassInfo, name: string): IrFunction | null {
    const entry = info.staticMethods?.get(name);
    if (!entry?.member.body) return null;
    const checkThis = (n: ts.Node): void => {
      if (
        ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) ||
        ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) ||
        ts.isGetAccessor(n) || ts.isSetAccessor(n) ||
        ts.isClassDeclaration(n) || ts.isClassExpression(n)
      ) {
        return;
      }
      if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) {
        L.unsupported(
          "SC1090",
          n,
          `'${n.kind === ts.SyntaxKind.ThisKeyword ? "this" : "super"}' in static methods (it names the RECEIVER class — a dynamic value; reference the class by name instead)`,
        );
      }
      n.forEachChild(checkThis);
    };
    // Async statics: an async IrFunction like any module function — the
    // body returns the promise's INNER type, calls enter through the
    // fiber spawn wrapper (callTargetC routes by fn.async).
    const isAsync =
      entry.member.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true &&
      entry.ret.kind === "promise";
    const bodyReturn = isAsync && entry.ret.kind === "promise" ? entry.ret.inner : entry.ret;
    const fnCtx = newFnCtx(false, null, null, bodyReturn);
    fnCtx.isAsync = isAsync;
    L.fnStack.push(fnCtx);
    try {
      // blockBodyOf: see lowerClassMethodMemberInner (a JSDoc @type hides
      // the body from tsgo's client AST).
      const block = blockBodyOf(entry.member);
      if (!block) L.unsupported("SC1090", entry.member, "methods whose block body the frontend cannot locate");
      block.forEachChild(checkThis);
      const declared = L.declareParams(entry.member.parameters, entry.params);
      const body = [...declared.prologue, ...L.lowerStmts(block.statements)];
      if (entry.member.asteriskToken === undefined) appendImplicitUndefinedReturn(L, body, bodyReturn, locOf(entry.member));
      const fn: IrFunction = {
        name: `%${info.def.name}.static:${name}`,
        params: declared.params,
        returnType: bodyReturn,
        locals: L.ctx.locals,
        body,
        loc: locOf(entry.member),
      };
      if (isAsync) fn.async = true;
      return fn;
    } catch (e) {
      // A poison OUTSIDE the per-statement catches (the this/super fence,
      // a fenced parameter default): the diagnostic is recorded — the
      // method skips like a signature-blocked function (lowerFunction's
      // rule) instead of killing the whole analysis.
      if (!(e instanceof PoisonError)) throw e;
      return null;
    } finally {
      L.fnStack.pop();
    }
  }

/** A synthesized throwing setter: a getter-only override shadows the
   * inherited pair (JS), so a base-typed write dispatches HERE and must
   * throw exactly like Node's TypeError — a real instance (a typed catch's
   * `e instanceof TypeError` matches), catchable, exit 1 uncaught (message
   * text is compiler-worded; stdout and exit code are the contract). */
  export function throwingSetterFn(L: Lowerer, info: ClassInfo, prop: string): IrFunction {
    const className = info.def.name;
    const thisType: IrType = { kind: "object", className };
    const sig = info.methods.get(`set:${prop}`)!;
    const loc = locOf(info.decl!);
    const locals: IrLocal[] = [
      { id: "this.0", name: "this", type: thisType, mutable: false },
      { id: "v.0", name: "v", type: sig.params[0]!.type, mutable: false },
    ];
    return {
      name: `%${className}.set:${prop}`,
      params: locals.map((l) => ({ localId: l.id, name: l.name, type: l.type })),
      returnType: VOID,
      locals,
      body: [
        {
          kind: "throw",
          value: {
            kind: "libCall",
            fn: "error.new",
            args: [
              {
                kind: "strLit",
                value: `Cannot set property ${prop} which has only a getter`,
                type: STRING,
                loc,
              },
            ],
            type: { kind: "object", className: "%TypeError" },
            loc,
          },
          loc,
        },
      ],
      loc,
    };
  }
