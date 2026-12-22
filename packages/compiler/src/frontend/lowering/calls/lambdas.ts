/* Lambdas (arrows and function expressions): their signatures, `this` and
 * `arguments` captures, and lowering. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, IrFunction, IrParam, IrStmt, IrType, UNDEFINED_T, VOID, hidesRest, isUnitType } from "../../../ir/nodes.js";
import { droppedUnit } from "../thenables/void-results.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { evaluatedOnce } from "../fn-box-facts.js";
import { THIS_BINDING, lexThisEntry, newFnCtx } from "../fn-ctx.js";
import { isIteratorLambda, markIteratorMethodCtx } from "../lower-iterables.js";
import { dynArmResultType } from "../dyn-arm.js";
import { enforceLibBoundary } from "../lib-boundary.js";
import { isStreamUndefCallExpr } from "../server/http-req.js";
import { voidModeOn } from "../thenables/void-kept.js";
import { takesGiven } from "../thenables/given-value.js";
import { lowerVoidTernaryStatement, returned } from "../stmts/expr-statement.js";
import { onlyStubTouches } from "../stub-builtins.js";
import { scopeEntryFences, blockBodyOf } from "./fn-decls.js";
import { isGenericAnyLiteral, stoppedLiteral, withDynamicTypeParams } from "./generic-any-value.js";
import { funcTypeOfShapes, type ParamShape } from "./params.js";
import { appendImplicitUndefinedReturn } from "./signatures.js";
import { isThenableMethod } from "../thenables/literal.js";
import { returnedGenericMember } from "../exprs/object-literal-generic.js";
import { ownResult } from "../island-views/forwarded.js";

/** Signature checks + param shapes + IR func type for any lambda-like
   * node. The func type's params are the ABI types, so a lambda with
   * optional/default params has the same IR type as one spelling the
   * `T | undefined` unions with required params — exactly the exact-arity
   * value rule (admitFunctionValue, fn-value-arity.ts, decides who may become a value). */
  export function lambdaSignature(L: Lowerer, node: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration,): { shapes: ParamShape[]; funcType: IrType & { kind: "func" } } {
    if (!node.body) L.unsupported("SC1090", node, "function overload signatures");
    if (
      node.asteriskToken &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
    ) {
      L.unsupported("SC1071", node, "async generators (async function*)");
    }
    if (node.typeParameters && !isThenableMethod(node) && !isGenericAnyLiteral(L, node)) {
      // Generic function-like forms monomorphize only where a static home
      // exists: top-level generic function declarations, generic methods
      // (class and object-literal), and module-scope never-reassigned
      // bindings initialized with a generic arrow/function expression —
      // all collected before this path. Everything else lambda-shaped
      // (arguments, IIFEs, default exports, nested declarations) has no
      // per-instantiation story and stays out.
      L.unsupported(
        "SC1090",
        node,
        ts.isMethodDeclaration(node)
          ? "generic methods"
          : ts.isFunctionDeclaration(node)
            ? "generic nested functions (only top-level generic function declarations are supported)"
            : "generic arrow/function expressions outside a never-reassigned module-scope binding (only `const f = <T>(x: T) => ...` bindings and top-level generic function declarations monomorphize)",
      );
    }
    const shapes = L.paramShapes(node.parameters);
    // A concise arrow over an h2-only stream/session call (`() =>
    // req.stream.destroy()`): the call ALWAYS throws on this lowering
    // (stream is undefined — the streamUndefCall precedent), so the body
    // is throw-only and the declared return type (ServerHttp2Stream,
    // unmappable) must not decide the ABI — void, the `never` stance.
    // Board #301: a function replacer's ABI returns string whatever its
    // body infers (an implicit-any capture parameter infers `any`).
    let ret =
      L.lambdaRetOverrides.get(node) ??
      (ts.isArrowFunction(node) && !ts.isBlock(node.body) && isStreamUndefCallExpr(L, node.body)
        ? VOID
        : L.declaredReturnType(node, node));
    // A contextually-typed arrow/function EXPRESSION whose slot signature
    // returns a UNION the inferred return doesn't spell adopts the slot's
    // return as its ABI: `(n) => work()` (inferring Promise<void>) against
    // an `(n) => Promise<void> | void` field must RETURN that union — the
    // body's returns coerce into it per return site (arm values wrap;
    // width-coercible records rebuild into their arm — the runJobs
    // `{ data, id }` literal against `Buffer | string | GeneratedOutput`),
    // a void body's implicit completion becomes the undefined arm, and the
    // closure VALUE matches the slot exactly (no runtime re-tag exists for
    // func returns). tsc vetted the assignability — a return the coercion
    // path can't carry fences per site with its own actionable message.
    // ASYNC lambdas adopt through the promise: an inferred Promise<record>
    // against a Promise<union> slot returns the union promise (the fiber's
    // returns coerce; the spawn-wrapper ABI still returns a promise).
    // jsval-returning bodies stay out (adoption would force validated
    // exits the writer never asked for).
    const isAsyncLike =
      !ts.isMethodDeclaration(node) &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;
    const innerRet = isAsyncLike && ret.kind === "promise" ? ret.inner : ret;
    // Union-inferred returns adopt too (a mixed-return body inferring a
    // SUB-union of the slot's union — adopting is a no-op when the two
    // already agree); only jsval stays out.
    if (
      (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
      (!isAsyncLike || ret.kind === "promise") &&
      innerRet.kind !== "jsval"
    ) {
      // The slot's signature: the contextual type stripped of its nullish
      // parts (an OPTIONAL callback field's context is the whole
      // `(...) | undefined` union) with exactly one call signature — and
      // declared in USER code: stdlib callback slots (flatMap's
      // `U | readonly U[]`, sort comparators) have intrinsic lowerings
      // that inspect the INFERRED type, so they must not widen.
      const ctxType = L.checker.getContextualType(node);
      const ctxSigs = ctxType
        ? L.checker.getCallSignatures(L.checker.getNonNullableType(ctxType))
        : [];
      const ctxDecl = ctxSigs.length === 1 ? L.checker.signatureDeclaration(ctxSigs[0]!) : undefined;
      const ctxRetRaw =
        ctxDecl && !ctxDecl.getSourceFile().isDeclarationFile
          ? L.mapTypeOf(L.checker.getReturnTypeOfSignature(ctxSigs[0]!))
          : null;
      const ctxRet =
        isAsyncLike && ctxRetRaw?.kind === "promise" ? ctxRetRaw.inner : ctxRetRaw;
      if (
        ctxRet?.kind === "union" &&
        (innerRet.kind === "void" ? L.armTag(ctxRet.unionId, UNDEFINED_T) >= 0 : true)
      ) {
        ret = isAsyncLike ? { kind: "promise", inner: ctxRet } : ctxRet;
      }
      // GH #870: the inferred result of a body that returns a literal with
      // generic functions leaves them out; the slot's holds them (that of
      // the call, for a function called where it is written).
      const returned = node.type ? null : returnedGenericMember(L, node);
      if (returned !== null) {
        const slot = ctxSigs.length > 0 || isAsyncLike ? undefined : L.checker.getContextualType(returned);
        const slotRet = slot === undefined ? ctxRetRaw : L.mapTypeOf(slot);
        if (slotRet !== null && slotRet.kind !== "void") ret = slotRet;
      }
      // A VOID slot discards the callback's result (TS's void-returning
      // assignability rule; JS ignores the value), so an UNANNOTATED
      // sync lambda adopts void regardless of what its body infers —
      // `() => socket.destroy()` infers Socket (destroy returns `this`
      // for chaining) but the error-listener slot never looks. Stdlib
      // slots included: no intrinsic lowering inspects an inferred
      // return where its own declared slot is void. Async lambdas stay
      // out (the spawn-wrapper ABI must still return a promise), and an
      // explicit return annotation keeps its word.
      if (
        !isAsyncLike &&
        !node.type &&
        ret.kind !== "void" &&
        ctxSigs.length === 1 &&
        !!(L.checker.getReturnTypeOfSignature(ctxSigs[0]!).flags & ts.TypeFlags.Void)
      ) {
        ret = VOID;
      }
    }
    // VARIADIC JS functions: a dynRest param (above), or a plain function
    // whose body reads `arguments` (test/common's mustCall wrapper —
    // `function() { ...; return fn.apply(this, arguments); }`). Both mark
    // the func type `rest`: the lifted body takes one trailing dyn-array
    // param, filled by the boxed call thunk with the call's arguments
    // from index params.length on. `arguments` is only claimed in
    // ZERO-param functions (there it IS the surplus array); alongside
    // declared params the alias story has no model — the fence says to
    // use a rest parameter. Arrows never claim it (JS: an arrow's
    // `arguments` is the enclosing function's).
    // A function literal whose composite result crossed into dynamic code
    // as a refused copy (S125 (c)) returns on the dynamic arm in this pass:
    // the result is the dynamic value itself, as in Node (dyn-arm.ts).
    const armRet = ret.kind !== "void" ? dynArmResultType(L, node) : null;
    if (armRet !== null) ret = armRet;
    const hasDynRest = shapes.some((s) => s.mode === "dynRest");
    const usesArguments =
      !hasDynRest &&
      !ts.isArrowFunction(node) &&
      isJsSourceFile(node.getSourceFile()) &&
      bodyReadsArguments(node);
    if (usesArguments && node.parameters.length > 0) {
      L.unsupported(
        "SC1090",
        node,
        "'arguments' in functions with declared parameters (use a rest parameter: (...args))",
      );
    }
    // dynRest is EXCLUDED from the params (the boxed thunk fills the
    // trailing dyn array — no spelled slot); islandRest and a typed rest
    // are INCLUDED (the trailing param IS the rest array — funcTypeOfShapes).
    return { shapes, funcType: funcTypeOfShapes(shapes, ret, usesArguments) };
  }

/** Does this function's OWN body read `arguments`? Nested plain functions
   * and methods have their own `arguments` (the walk skips them); arrows
   * see the enclosing one (the walk descends). Exported for the lowerer's
   * dynFallbackType: tsgo does not synthesize the `arguments` rest
   * parameter into inferred signatures (5.9.3 did — its param-count
   * mismatch was the detector), so the 7 world asks the BODY directly. */
  export function bodyReadsArguments(fn: { body?: ts.Node | undefined }): boolean {
    let found = false;
    if (fn.body === undefined) return false;
    // Iterative walk (walkPreorder): function bodies can hold pathologically
    // deep expression chains that a recursive visit would die on.
    ts.walkPreorder(fn.body, (n) => {
      if (ts.isIdentifier(n) && n.text === "arguments" && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
        found = true;
        return "stop";
      }
      if (
        (ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) &&
        n !== fn
      ) {
        return "skip"; // own `arguments` scope
      }
      return undefined;
    });
    return found;
  }

/** docs/design/vue-object-model.md (C): a TypeScript arrow whose `this`
   * the checker types `any` (an implicit-any receiver of the plain function
   * creating it) captures that receiver at creation, as a JavaScript arrow
   * does (S042's GH #133 amendment). */
  function tsArrowCapturesThis(L: Lowerer, node: ts.ArrowFunction): boolean {
    let found: ts.Node | undefined;
    ts.walkPreorder(node.body, (n) => {
      if (found === undefined && n.kind === ts.SyntaxKind.ThisKeyword) found = n;
    });
    return found !== undefined && (L.checker.getTypeAtLocation(found).flags & ts.TypeFlags.Any) !== 0;
  }

/** Lifts an arrow function / function expression / nested declaration /
   * object-literal shorthand method to a module-level function and yields
   * the `closure` expression creating it. */
  export function lowerLambda(L: Lowerer, node: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration, opts?: { selfBinding?: boolean }): IrExpr {
    // GH #870: a generic literal an `any` slot takes (generic-any-value.ts).
    if (node.typeParameters && !isThenableMethod(node) && isGenericAnyLiteral(L, node)) {
      const why = L.generics.stops.get(node);
      return why !== undefined ? stoppedLiteral(L, node, why) : withDynamicTypeParams(L, node, () => lowerLambdaValue(L, node, opts));
    }
    return lowerLambdaValue(L, node, opts);
  }

function lowerLambdaValue(L: Lowerer, node: Parameters<typeof lowerLambda>[1], opts?: { selfBinding?: boolean }): IrExpr {
    // GH #133 review: a JavaScript ARROW's `this` is lexical — the `this`
    // of the code that CREATES it, fixed then. Where no binding is in
    // scope (the creator is a plain function or the module, whose `this`
    // is the ambient receiver dyn.this reads), the creator reads its
    // receiver into a hidden local as the arrow is created, and the
    // arrow's `this` reads that local through the ordinary capture
    // machinery — so no call made later (a helper invoking it, an element
    // or method call through it, a plain-call bracket) can change it.
    // A creator whose body assembly supports it (FnCtx.lexThisOk: lambdas,
    // declarations, module inits) reads its receiver ONCE, at entry, into
    // `%lexthis` — its own `this` reads resolve there too; any other
    // creator reads it as each arrow is created.
    if (ts.isArrowFunction(node) && (isJsSourceFile(node.getSourceFile()) || tsArrowCapturesThis(L, node)) && arrowReadsThis(node) && L.resolveThis() === null) {
      if (L.ctx.lexThisOk) {
        L.ctx.lexThis ??= L.declareHiddenLocal("%lexthis", DYN);
        L.ctx.scopes[0]!.set(THIS_BINDING, L.ctx.lexThis);
        return lowerLambdaInner(L, node, opts);
      }
      const scope = L.ctx.scopes[L.ctx.scopes.length - 1]!;
      const lexThis = L.declareHiddenLocal("%lexthis", DYN);
      scope.set(THIS_BINDING, lexThis);
      let closure: IrExpr;
      try {
        closure = lowerLambdaInner(L, node, opts);
      } finally {
        scope.delete(THIS_BINDING);
      }
      const loc = locOf(node);
      return {
        kind: "seqExpr",
        stmts: [{ kind: "varDecl", localId: lexThis.id, init: { kind: "libCall", fn: "dyn.this", args: [], type: DYN, loc }, loc }],
        result: closure,
        type: closure.type,
        loc,
      };
    }
    const lam = freshLiteral(L, node, lowerLambdaInner(L, node, opts));
    // S125 A4 extension: a capture-free function literal, remembered so a
    // const binding holding it can cross into dynamic code as the closure
    // itself (its dynamic-arm parameters and result included).
    if (lam.kind === "closure" && lam.captures.length === 0 && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))) L.lambdaClosures.set(node, lam);
    return lam;
  }

/** `lam`, the closure of the literal `node`, which in void mode is a
 * function of its own at each evaluation (IrExpr closure's `fresh`): there
 * a void call hands out functions, and `g() === g()` asks whether two of
 * them are one (SEMANTICS.md S083). */
function freshLiteral(L: Lowerer, node: ts.Node, lam: IrExpr): IrExpr {
  if (!voidModeOn(L) || lam.kind !== "closure" || lam.captures.length > 0 || evaluatedOnce(node)) return lam;
  return { ...lam, fresh: true };
}

/** The closure `lam` of a function literal, read again through `bound`, the
 * binding that holds it: the same node, so that whatever knows the literal
 * by its closure knows this one. A `fresh` literal's is the function
 * `bound` holds now (IrExpr closure's `heldIn`), not another evaluation. */
export function literalAgain(lam: IrExpr & { kind: "closure" }, bound: IrExpr): IrExpr {
  if (lam.fresh !== true) return { ...lam, loc: bound.loc };
  return { kind: "closure", fnName: lam.fnName, captures: [], heldIn: bound, type: lam.type, loc: bound.loc };
}

/** Does this arrow read `this` — its own body or a nested arrow's (nested
 * functions, methods and classes have their own)? */
export function arrowReadsThis(fn: ts.ArrowFunction): boolean {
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

function lowerLambdaInner(L: Lowerer, node: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration, opts?: { selfBinding?: boolean }): IrExpr {
    const loc = locOf(node);
    const { shapes, funcType } = L.lambdaSignature(node);
    // A lambda IS a value: the value rule (fn-value-arity.ts) applies at
    // birth. The contextual (target) type decides — `(x?: number) => void`
    // flows into a `(x: number | undefined) => void` slot or one passing
    // fewer arguments. Nested function declarations and object-literal
    // methods aren't expressions: their completed signature types them.
    L.admitFunctionValue(
      node,
      ts.isArrowFunction(node) || ts.isFunctionExpression(node) ? node : null,
      shapes,
      funcType,
    );
    const nameIdent =
      !ts.isArrowFunction(node) && node.name && ts.isIdentifier(node.name) ? node.name : null;
    const baseName = nameIdent ? nameIdent.text : "";
    const fnName = `%fn${L.lambdaCounter++}${baseName ? `_${baseName}` : ""}`;
    if (L.sharedDynamic) {
      L.dynArmFnParams.set(fnName, node.parameters);
      L.dynArmFnNodes.set(fnName, node);
    }
    // Named function expressions/declarations can self-reference by name; an
    // object-literal method's name is a PROPERTY, not a binding — no self.
    // A reassigned nested declaration (selfBinding false) reads its name
    // through the enclosing binding instead (lowerNestedFunctionDecl).
    const selfSymbol =
      nameIdent && !ts.isMethodDeclaration(node) && !ts.isAccessor(node) && opts?.selfBinding !== false
        ? (L.checker.getSymbolAtLocation(nameIdent) ?? null)
        : null;

    // Async lambdas — object-literal async METHODS included (a method in
    // an object literal is a function value in a record field; no vtable
    // exists to dispatch through): the VALUE's type returns Promise<T>,
    // the lifted body returns the inner T (a `return v` fulfills with v).
    const isAsync =
      !ts.isAccessor(node) &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;
    if (isAsync && funcType.ret.kind !== "promise") L.badType(node, L.typeOf(node));
    // Generator lambdas (function* expressions and object-literal
    // *methods): the VALUE's type returns the generator; the lifted body
    // returns the TReturn channel (a `return v` is the done-value).
    const isGenerator = node.asteriskToken !== undefined;
    if (isGenerator && funcType.ret.kind !== "generator") L.badType(node, L.typeOf(node));
    const bodyReturn = isGenerator
      ? L.genBodyReturnType(funcType.ret)
      : L.bodyReturnType(isAsync, funcType.ret);

    const fnCtx = newFnCtx(true, selfSymbol, funcType, bodyReturn);
    // A plain function owns its `this` (JavaScript, and TypeScript under
    // docs/design/vue-object-model.md (C)): the search for an enclosing
    // binding stops here, and its arrows capture its receiver.
    if (!ts.isArrowFunction(node) && (isJsSourceFile(node.getSourceFile()) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node))) fnCtx.lexThisOk = true;
    fnCtx.isAsync = isAsync;
    if (isGenerator && funcType.ret.kind === "generator") {
      fnCtx.generator = { yieldT: funcType.ret.yieldT, nextT: funcType.ret.nextT };
    }
    // An iterable record's `[Symbol.iterator]()` (object-literal-iterator.ts):
    // its returns adapt iterator objects, as a class method's do.
    if (!isGenerator && funcType.ret.kind === "generator" && isIteratorLambda(node)) markIteratorMethodCtx(fnCtx);
    const diagsBefore = L.diags.length;
    const fencesBefore = L.runtimeFences.length;
    L.fnStack.push(fnCtx);
    try {
      const { params, prologue } = L.declareParams(node.parameters, shapes);
      // The VARIADIC `arguments` form (rest-marked with no declared rest
      // param): a synthetic trailing dyn-array param carries the call's
      // arguments; `arguments` reads resolve to it (identifier lowering).
      if (funcType.rest && !shapes.some((s) => s.mode === "dynRest" || s.mode === "islandRest" || s.mode === "rest")) {
        const argsLocal = L.declareHiddenLocal("%arguments", DYN);
        params.push({ localId: argsLocal.id, name: "%arguments", type: DYN });
        fnCtx.argumentsLocal = argsLocal;
      }

      let body: IrStmt[];
      // Only an ARROW has an expression body; every other function-like's
      // body is its Block, recovered by kind (blockBodyOf — a JSDoc @type
      // makes tsgo's client AST answer the type node as `.body`).
      const block = ts.isArrowFunction(node) ? (ts.isBlock(node.body) ? node.body : null) : blockBodyOf(node);
      if (!ts.isArrowFunction(node) && !block) L.unsupported("SC1090", node, "functions whose block body the frontend cannot locate");
      if (block) {
        body = [...scopeEntryFences(L, node), ...L.lowerStmts(block.statements)];
      } else {
        // Bare-expression arrow body: `x => e` is `x => { return e; }`
        // (or an expression statement when the signature returns void — or
        // when a union-returning signature wraps a void expression, whose
        // value is the implicit undefined arm appended below).
        const bodyExpr = node.body as ts.Expression;
        if (bodyReturn.kind === "void") {
          // `() => undefined` — the return type maps to void (standalone
          // undefined IS void in the type mapping) and the body value is a
          // bare unit literal: a pure no-op, dropped rather than tripping
          // the validator's bare-unitLit rule (typeCheckReturnExpression).
          // A `void e` body rides the statement lowering (the value is
          // discarded here, so the operand evaluates for effect alone —
          // `(name) => void doThing(name)`, the fire-and-forget arrow).
          let stripped: ts.Expression = bodyExpr;
          while (ts.isParenthesizedExpression(stripped)) stripped = stripped.expression;
          // A ternary with a void arm (`(er, v) => er ? rej(er) : res(v)`)
          // is likewise a statement here (lowerVoidTernaryStatement).
          const voidTernary = isAsync ? null : lowerVoidTernaryStatement(L, stripped);
          if (ts.isVoidExpression(stripped)) {
            body = [L.lowerExprStatement(stripped)];
          } else if (voidTernary) {
            body = [returned(voidTernary)];
          } else {
            let value = L.lowerExpr(bodyExpr);
            const delegated = L.resolvedByThenable(bodyExpr, value);
            // `async (): Promise<void> => p`: the function's promise is
            // RESOLVED with p, so it adopts p (Lowerer.adoptPromise) —
            // dropping the value would settle before p does.
            if (isAsync && value.type.kind === "promise") value = L.adoptPromise(value);
            body = delegated !== null ? [{ kind: "return", value: delegated, loc: locOf(node.body!) }] : isUnitType(value.type) ? droppedUnit(L, value, locOf(node.body!)) : [{ kind: "exprStmt", expr: value, gives: true, loc: locOf(node.body!) }];
          }
        } else {
          let value = ownResult(L, bodyExpr, L.lowerExpr(bodyExpr), bodyReturn);
          const delegated = L.resolvedByThenable(bodyExpr, value);
          // An async concise body whose value is itself a promise
          // (`async () => p`): the async machinery RESOLVES the returned
          // thenable into the function's own promise — lowerReturnValue's
          // adoption (Lowerer.adoptPromise), applied to the implicit return.
          if (isAsync && value.type.kind === "promise" && bodyReturn.kind !== "promise") {
            value = L.adoptPromise(value);
          }
          body =
            delegated !== null
              ? [{ kind: "return", value: delegated, loc: locOf(node.body!) }]
              : value.type.kind === "void" && !takesGiven(L, bodyReturn) && L.wrappedUndefined(bodyReturn, locOf(node.body!))
              ? [{ kind: "exprStmt", expr: value, loc: locOf(node.body!) }]
              : [
                  {
                    kind: "return",
                    value: L.coerceInto(bodyExpr, value, bodyReturn),
                    loc: locOf(node.body!),
                  },
                ];
        }
      }
      body = [...(fnCtx.lexThis ? [lexThisEntry(fnCtx.lexThis, loc)] : []), ...prologue, ...body];
      // Bare-expression bodies never pass through lowerStmts, so the
      // lib-boundary chokepoint runs here (idempotent for block bodies,
      // whose statements were already walked). A fence poisons the
      // enclosing statement — the lambda IS part of it.
      enforceLibBoundary(L, body);
      appendImplicitUndefinedReturn(L, body, bodyReturn, loc);

      const ctx = L.ctx;
      const lifted: IrFunction = {
        name: fnName,
        params,
        returnType: bodyReturn,
        locals: ctx.locals,
        captures: ctx.captures!,
        body,
        loc,
      };
      if (isAsync) lifted.async = true;
      if (fnCtx.generator) lifted.generator = fnCtx.generator;
      L.liftedFns.push(lifted);
      return { kind: "closure", fnName, captures: ctx.captureSources, type: funcType, loc };
    } catch (e) {
      // JS sources defer LAMBDA poisons like function declarations
      // (lowerFunction's catch, lambda form — entry the function-level
      // deferral): a fenced concise body (`(list) => new Intl.ListFormat
      // (...).format(list)` — the error-message list-join idiom) would
      // otherwise poison the ENCLOSING statement, stopping module init
      // where Node only stops when the lambda is CALLED. The value
      // compiles as a capture-free closure over a runtimeFence body —
      // calling throws the first captured diagnostic at its source
      // position. ICEs (SC9001) stay compile errors, exactly like
      // lowerStmts; probe mode (diagSink) keeps the poison.
      if (!(e instanceof PoisonError)) throw e;
      if (
        (!isJsSourceFile(node.getSourceFile()) && !onlyStubTouches(L, L.diags.slice(diagsBefore))) ||
        L.diagSink !== null ||
        L.diags.length <= diagsBefore ||
        L.diags.slice(diagsBefore).some((d) => d.code === "SC9001")
      ) {
        throw e;
      }
      const captured = L.diags.splice(diagsBefore);
      L.runtimeFences.discardNode(node, fencesBefore);
      L.runtimeFences.record("rejected", ...captured);
      const first = captured[0]!;
      const pos = ts.getLineAndCharacterOfPosition(
        L.program.getSourceFile(first.loc.file) ?? node.getSourceFile(),
        first.loc.start,
      );
      const params: IrParam[] = funcType.params.map((t, i) => ({ localId: `%pf${i}`, name: `%pf${i}`, type: t }));
      // A REST-MARKED value type hides one synthetic trailing dyn-array
      // param in the lifted function (the boxed call thunk fills it) —
      // the fence lambda must spell that slot too or the validator's
      // closure-signature check trips (SC9001). Island rest types SPELL
      // their trailing engine-array param, so funcType.params already
      // covers those.
      if (hidesRest(funcType)) {
        params.push({ localId: "%pfrest", name: "%pfrest", type: DYN });
      }
      const lifted: IrFunction = {
        name: fnName,
        params,
        returnType: bodyReturn,
        locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
        captures: [],
        body: [
          {
            kind: "runtimeFence",
            code: first.code,
            message: `${first.message} [${first.code} at ${first.loc.file}:${pos.line + 1}]`,
            loc,
          },
        ],
        loc,
      };
      if (isAsync) lifted.async = true;
      if (fnCtx.generator) lifted.generator = fnCtx.generator;
      L.liftedFns.push(lifted);
      return { kind: "closure", fnName, captures: [], type: funcType, loc };
    } finally {
      L.fnStack.pop();
    }
  }
