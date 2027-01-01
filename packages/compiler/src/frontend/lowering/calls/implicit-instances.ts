/* Implicit-any monomorphization: which parameters a per-call-site instance
 * binds to the caller's types, the instances of calls, tagged templates and
 * defaults, and local function bindings compiled the same way. */
import * as ts from "../../ts7/adapter.js";
import { isDynNode } from "../objmodel/shared.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrType } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import { blockedBindingUseDiag } from "../../../diagnostics/registry/type-rules.js";
import { nsPathPrefix } from "../namespaces/collect.js";
import { npmStaticPackageOfPath } from "../../npm-static.js";
import {
  instanceParent,
  instanceBoundExceeded,
  type GenericFnInfo,
  type GenericInstance,
} from "./generic-instances.js";
import { bodyReadsArguments } from "./lambdas.js";
import { bindingNeverReassigned } from "./nullish-bindings.js";
import type { ParamShape } from "./params.js";
import { iterableParamSymbolsOf, iterableSlotBinding, refuseIterableFnValue } from "./iterable-params.js";

/* ── implicit-any monomorphization (npm-static JS) ─────────────────────
 *
 * A JS function whose signature carries UNTYPED parameters is, morally, a
 * generic function: the author wrote it for whatever the call sites pass.
 * Inside an opted-in npm-static package the frontend treats each bindable
 * implicit-any parameter as an implicit TYPE parameter and instantiates
 * the body per call site over the WIDENED checker types of the arguments —
 * the generic-binding machinery verbatim, with two twists:
 *
 *   1. The checker reports `any` INSIDE the body (there is no `T` for
 *      mapType to substitute), so the binding threads through the
 *      Lowerer's typeOf instead: an identifier reference to a bound param
 *      whose checker answer is still `any` answers the bound ts.Type, and
 *      every receiver-typed lowering downstream (field targets, method
 *      dispatch, narrowing) sees the concrete type. Where tsc's own
 *      flow analysis DID narrow the `any` (typeof/instanceof guards), a
 *      narrow CONSISTENT with the binding wins (it is the binding, or an
 *      arm of it); a contradicting narrow — the statically-dead branch of
 *      a typeof dispatch this instantiation cannot take — answers the
 *      bound type, so dead branches fence honestly instead of lowering
 *      the live value under a lying type.
 *   2. The instance's RETURN type cannot come from the checker when the
 *      params poisoned it to `any`: instances lower EAGERLY at first
 *      demand (nested body lowering, the lambda discipline) and infer the
 *      return from the lowered return statements; same-key recursion
 *      observes the checker-fallback type ("pinned") and the post-pass
 *      coerces every return to the settled type — per-return fences where
 *      a value cannot ride it. Bounded: MAX_GENERIC_DEPTH and MAX_GENERIC_FN_INSTANCES per
 *      function, the polymorphic-recursion cap.
 *
 * Bindings are SOUND by construction: the bound type is the argument's own
 * checker type at the call site (never a guess), a param the body ever
 * WRITES is not bindable (it stays checked-dynamic — `options = options
 * || {}` keeps today's story), and an argument whose type does not map
 * statically binds the checked-dynamic DYN — the all-dyn instance IS
 * today's compiled body, so nothing regresses where nothing binds. */

/** The npm-static gate: implicit-any monomorphization applies to functions
   * DECLARED in an opted-in package's JS files (user JS keeps today's
   * checked-dynamic story until the corpus is re-baselined). */
  export function implicitMonoFile(sf: ts.SourceFile): boolean {
    return isJsSourceFile(sf) && npmStaticPackageOfPath(sf.fileName) !== null;
  }

/** True when the body (or a nested function capturing it) ever WRITES the
   * parameter symbol — assignment, compound assignment, ++/--, a
   * destructuring-assignment target, or a for-in/of cursor. A written
   * param's binding could lie after the write, so it stays dyn. */
  export function paramWrittenInBody(L: Lowerer, body: ts.Node, sym: ts.Symbol, name: string): boolean {
    let written = false;
    const targetsSym = (e: ts.Expression): boolean => {
      let n: ts.Expression = e;
      while (ts.isParenthesizedExpression(n)) n = n.expression;
      if (ts.isIdentifier(n) && n.text === name) {
        return L.checker.getSymbolAtLocation(n) === sym;
      }
      // Destructuring-assignment patterns ([a] = xs, {a} = o): any
      // identifier inside the target literal counts (conservative — a
      // nested `a.b` member write through the pattern is a write THROUGH,
      // not a rebind, but patterns are rare enough to over-approximate).
      if (ts.isArrayLiteralExpression(n) || ts.isObjectLiteralExpression(n)) {
        let hit = false;
        const scan = (m: ts.Node): void => {
          if (hit) return;
          if (ts.isIdentifier(m) && m.text === name && L.checker.getSymbolAtLocation(m) === sym) {
            hit = true;
            return;
          }
          m.forEachChild(scan);
        };
        scan(n);
        return hit;
      }
      return false;
    };
    const walk = (n: ts.Node): void => {
      if (written) return;
      if (ts.isBinaryExpression(n)) {
        const k = n.operatorToken.kind;
        const isAssign = k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
        if (isAssign && targetsSym(n.left)) {
          written = true;
          return;
        }
      }
      if (
        (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
        (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) &&
        targetsSym(n.operand)
      ) {
        written = true;
        return;
      }
      if (
        (ts.isForInStatement(n) || ts.isForOfStatement(n)) &&
        !ts.isVariableDeclarationList(n.initializer) &&
        ts.isExpression(n.initializer) &&
        targetsSym(n.initializer)
      ) {
        written = true;
        return;
      }
      n.forEachChild(walk);
    };
    walk(body);
    return written;
  }

/** The implicit-type-parameter slots of a JS function-like: parallel to
   * decl.parameters, the param SYMBOL where the slot is a bindable
   * implicit-any param (identifier-named, no annotation/JSDoc type, not
   * rest/optional/defaulted, never written), null elsewhere. Null overall
   * when nothing qualifies — the declaration keeps today's path. */
  export function implicitAnyParamSymbolsOf(L: Lowerer,
    decl: ts.FunctionDeclaration | ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction,): (ts.Symbol | null)[] | null {
    if (!decl.body) return null;
    if (decl.asteriskToken) return null;
    if (decl.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return null;
    if (decl.typeParameters !== undefined) return null; // real generics own the machinery
    if (decl.parameters.length === 0) return null;
    // The variadic-`arguments` form keeps its dynRest story whole.
    if (bodyReadsArguments(decl)) return null;
    let any = false;
    const out = decl.parameters.map((param): ts.Symbol | null => {
      if (!ts.isIdentifier(param.name)) return null;
      if (param.dotDotDotToken || param.questionToken) return null;
      if (param.name.text === "this") return null;
      // S125 (fast-string-truncated-width's `truncationOptions = {}`): a
      // JavaScript parameter defaulted to an empty object literal is typed
      // `{}` by inference, which no caller's options fit without a copy; in
      // a function that already instantiates per call site, it binds the
      // argument's own record type too (the caller's object, Node's
      // sharing; a key the record lacks reads undefined, S128), and an
      // omitted argument keeps the default.
      if (param.initializer) {
        if (param.type !== undefined || !isJsSourceFile(param.getSourceFile()) || !emptyObjectDefault(param.initializer)) return null;
        const sym = L.checker.getSymbolAtLocation(param.name);
        if (!sym || paramWrittenInBody(L, decl.body!, sym, param.name.text)) return null;
        return sym;
      }
      const t = L.typeOf(param.name);
      if ((t.flags & ts.TypeFlags.Any) === 0) return null;
      const sym = L.checker.getSymbolAtLocation(param.name);
      if (!sym) return null;
      if (paramWrittenInBody(L, decl.body!, sym, param.name.text)) return null;
      any = true;
      return sym;
    });
    return any ? out : null;
  }

  /** `= {}` (parentheses aside). */
  function emptyObjectDefault(e: ts.Expression): boolean {
    let x = e;
    while (ts.isParenthesizedExpression(x)) x = x.expression;
    return ts.isObjectLiteralExpression(x) && x.properties.length === 0;
  }

  /** An identifier argument naming a local the current function holds as
   * the dynamic value (a forwarded defaulted parameter on its dynamic
   * slot — fast-string-width's `options` into the measuring function). */
  function dynLocalArg(L: Lowerer, arg: ts.Expression): boolean {
    let a = arg;
    while (ts.isParenthesizedExpression(a)) a = a.expression;
    if (!ts.isIdentifier(a)) return false;
    const local = L.resolveWritable(a);
    return local !== null && (local.type.kind === "dyn" || local.type.kind === "jsval");
  }

  /** An implicit slot that is a defaulted parameter (emptyObjectDefault). */
  function defaultedImplicit(param: ts.ParameterDeclaration): boolean {
    return param.initializer !== undefined;
  }

/** The checker-fallback return type an implicit instance PROMISES before
   * its body lowers: the declared/inferred return when it maps statically
   * (JSDoc @returns, `void`, concrete inference the any-params didn't
   * poison) — used as the expected return, no inference — or null, which
   * selects return INFERENCE with DYN as the recursion pin. */
  export function implicitDeclaredReturn(L: Lowerer, info: GenericFnInfo): IrType | null {
    try {
      const declSig = L.checker.getSignatureFromDeclaration(info.decl);
      if (!declSig) return null;
      const retTs = L.checker.getReturnTypeOfSignature(declSig);
      if (retTs.flags & ts.TypeFlags.Any) return null;
      return L.mapTypeOf(retTs);
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
      return null;
    }
  }

/** True when an IR type may BIND an implicit param (a concrete static
   * type — the checked-dynamic kinds keep the dyn slot, units have no
   * standalone representation). */
  function bindableImplicitIr(t: IrType | null): t is IrType {
    return (
      t !== null &&
      t.kind !== "void" && t.kind !== "dyn" && t.kind !== "jsval" &&
      t.kind !== "caught" && t.kind !== "undefinedT" && t.kind !== "nullT"
    );
  }

/** The instance a CALL of an implicit-any function-like names: each
   * bindable implicit param takes the call's WIDENED argument checker type
   * when it maps statically (DYN otherwise — today's slot), typed params
   * keep their declared shapes, and the param-type tuple is the
   * instantiation key. New keys lower EAGERLY (return inference — see the
   * section comment); a same-key re-demand mid-lowering pins the fallback
   * return type. */
  export function implicitCallInstance(L: Lowerer, call: ts.CallExpression, info: GenericFnInfo): GenericInstance {
    const shapes: ParamShape[] = [];
    const argTypes = new Map<ts.Symbol, ts.Type>();
    // From the first spread on, an argument's index is not its parameter's:
    // those parameters bind no type.
    const spreadAt = call.arguments.findIndex((a) => ts.isSpreadElement(a));
    info.decl.parameters.forEach((param, i) => {
      const sym = info.implicitParams![i];
      if (!sym) {
        shapes.push(L.paramShape(param));
        return;
      }
      const arg = call.arguments[spreadAt >= 0 ? Math.min(i, spreadAt) : i];
      if (defaultedImplicit(param)) {
        // Only an argument whose own type maps to a record binds; an omitted
        // or possibly-undefined one keeps the declared shape (its default).
        let mapped: IrType | null = null;
        let t: ts.Type | undefined;
        if (arg && !ts.isSpreadElement(arg)) {
          // An object literal lowers against its contextual type (a viewed
          // package's declared options type, S133): the slot takes that
          // record, so the literal is built into it, not copied.
          let a: ts.Expression = arg;
          while (ts.isParenthesizedExpression(a)) a = a.expression;
          const ctx = ts.isObjectLiteralExpression(a) ? L.checker.getContextualType(a) : undefined;
          t = ctx !== undefined ? L.checker.getNonNullableType(ctx) : L.checker.getBaseTypeOfLiteralType(L.typeOf(arg));
          try {
            mapped = L.mapTypeOf(t);
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
          }
        }
        if (arg === undefined || ts.isSpreadElement(arg)) {
          // An item of a spread: the dynamic slot holds it as it is.
          // Omitted: the default `{}` is a fresh object of the body's own —
          // the dynamic slot holds it, so the body may add keys to it as
          // Node does (`opts.seen = 1`).
          shapes.push({ type: DYN, mode: "omittable", bodyType: DYN });
        } else if (isDynNode(L, arg) || dynLocalArg(L, arg)) {
          // A dynamic argument (a JavaScript module's object literal on the
          // checked-dynamic tree — fast-string-truncated-width's own
          // NO_TRUNCATION): the slot holds that object itself.
          shapes.push({ type: DYN, mode: "omittable", bodyType: DYN });
        } else if (mapped !== null && mapped.kind === "record" && t !== undefined) {
          argTypes.set(sym, t);
          shapes.push({ type: mapped, mode: "required" });
        } else {
          shapes.push(L.paramShape(param));
        }
        return;
      }
      if (info.iterableParams) {
        const b = iterableSlotBinding(L, call, arg, param);
        argTypes.set(sym, b.ts);
        shapes.push({ type: b.ir, mode: "required" });
        return;
      }
      let bound: IrType = DYN;
      if (arg && !ts.isSpreadElement(arg)) {
        // The argument's own checker type, literal-widened ('add' binds
        // string) — typeOf consults the ACTIVE instance's bindings, so a
        // bound param forwarded into another implicit call transitively
        // instantiates it (this._initCommandGroup(command)).
        const t = L.checker.getBaseTypeOfLiteralType(L.typeOf(arg));
        const mapped = L.mapTypeOf(t);
        // A TemplateStringsArray argument (a tag function called directly,
        // `t(["q"] as unknown as TemplateStringsArray, 1)`) keeps the
        // dynamic slot, as a tagged call's strings array does (S080): the
        // tag's body reads it as Node's array (out of range: undefined),
        // never through a static string[] whose element type hides it.
        const tsa = (t.getAliasSymbol() ?? t.getSymbol())?.name === "TemplateStringsArray";
        if (bindableImplicitIr(mapped) && !tsa) {
          bound = mapped;
          argTypes.set(sym, t);
        }
      }
      shapes.push({ type: bound, mode: "required" });
    });
    return internImplicitInstance(L, call, info, shapes, argTypes);
  }

/** The instance a TAGGED-TEMPLATE call of an implicit-any JavaScript tag
   * names: its strings parameter keeps the dynamic slot (the site's
   * tplStringsDyn value), every other implicit parameter binds the matching
   * substitution's widened checker type — implicitCallInstance's rules over
   * the tag's argument list. */
  export function implicitTagInstance(L: Lowerer, expr: ts.TaggedTemplateExpression, info: GenericFnInfo, values: readonly ts.Expression[]): GenericInstance {
    if (info.iterableParams) refuseIterableFnValue(L, expr, info);
    const shapes: ParamShape[] = [];
    const argTypes = new Map<ts.Symbol, ts.Type>();
    info.decl.parameters.forEach((param, i) => {
      const sym = info.implicitParams![i];
      if (!sym) {
        shapes.push(L.paramShape(param));
        return;
      }
      let bound: IrType = DYN;
      const arg = i === 0 ? undefined : values[i - 1];
      if (arg !== undefined) {
        const t = L.checker.getBaseTypeOfLiteralType(L.typeOf(arg));
        const mapped = L.mapTypeOf(t);
        if (bindableImplicitIr(mapped)) {
          bound = mapped;
          argTypes.set(sym, t);
        }
      }
      shapes.push({ type: bound, mode: "required" });
    });
    return internImplicitInstance(L, expr, info, shapes, argTypes);
  }

/** The all-dyn DEFAULT instance — today's compiled body exactly: what a
   * VALUE reference of an implicit-any function names (indirect calls
   * carry no per-site types to bind). */
  export function implicitDefaultInstance(L: Lowerer, blame: ts.Node, info: GenericFnInfo): GenericInstance {
    if (info.iterableParams) refuseIterableFnValue(L, blame, info);
    // A defaulted JavaScript parameter with no annotation (`references(ref,
    // config = {})`) takes whatever dynamic callers pass, its default when
    // that is undefined: the dynamic slot, never its initializer's type.
    const shapes: ParamShape[] = info.decl.parameters.map((param, i) =>
      info.implicitParams![i]
        ? defaultedImplicit(param) ? { type: DYN, mode: "omittable" as const, bodyType: DYN } : { type: DYN, mode: "required" as const }
        : ts.isMethodDeclaration(info.decl) && param.initializer !== undefined && param.type === undefined && ts.isIdentifier(param.name) &&
            param.dotDotDotToken === undefined && isJsSourceFile(param.getSourceFile())
          ? { type: DYN, mode: "omittable" as const, bodyType: DYN }
          : L.paramShape(param),
    );
    return internImplicitInstance(L, blame, info, shapes, new Map());
  }

  function internImplicitInstance(L: Lowerer, blame: ts.Node,
    info: GenericFnInfo,
    shapes: ParamShape[],
    argTypes: Map<ts.Symbol, ts.Type>,): GenericInstance {
    const key = shapes.map((s) => typeKey(s.type)).join(",");
    let inst = info.instances.get(key);
    if (inst?.implicitState === "failed") {
      // The instance's body did not compile (its own diagnostic is
      // recorded where the body failed): this use inherits that blocker.
      L.pushDiag(blockedBindingUseDiag(info.baseName, locOf(blame)));
      throw new PoisonError();
    }
    if (inst) {
      // Same-key recursion while the body is still lowering: this caller
      // types its call with the fallback return the instance promised, so
      // that type is now the ABI — lock it (resolveInferredReturn coerces
      // every return onto it instead of adopting the inferred one; GH #107:
      // an unlocked instance settled on `func` under a `dyn`-typed call).
      if (inst.implicitState === "lowering") inst.returnPinned = true;
      return inst;
    }
    const bound = instanceBoundExceeded(info, "implicit-any");
    if (bound !== null) L.unsupported("SC1090", blame, bound);
    const rendered = shapes.map((s) => L.fmt(s.type)).join(", ");
    const declared = implicitDeclaredReturn(L, info);
    inst = {
      name: `${info.qualifiedName}%${info.instances.size}`,
      ordinal: info.instances.size,
      ...instanceParent(),
      params: shapes,
      // The promise callers rely on before the body settles it: the
      // declared truth when it maps, else DYN (the recursion pin — and
      // exactly today's checked-dynamic result slot).
      returnType: declared ?? DYN,
      bindings: new Map(),
      typeArgsText: `(${rendered.length > 80 ? rendered.slice(0, 77) + "..." : rendered})`,
      implicitArgTypes: argTypes,
      implicitState: "lowering",
      ...(declared === null ? { implicitInferReturn: true as const } : {}),
    };
    info.instances.set(key, inst);
    // EAGER lowering (nested, the lambda discipline): the call site needs
    // the settled return type NOW. A body-level poison (a fenced parameter
    // form) skips the function like lowerFunction's rule — calls then meet
    // the pinned signature over a missing body, which the linker never
    // sees because the poison also fenced the call statement.
    const fencesBefore = L.runtimeFences.length;
    try {
      const fn = L.lowerGenericInstance(info, inst);
      L.implicitFns.push(fn);
      L.runtimeFences.keepSince(fencesBefore);
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
      L.runtimeFences.discardNode(info.decl, fencesBefore);
      inst.implicitState = "failed";
      throw e;
    }
    inst.implicitState = "done";
    return inst;
  }

/** S125 (a): does the body cast the parameter itself (`p as T`, `<T>p`)?
 * A cast keeps the DECLARED type where a per-call-site instance binds the
 * caller's own type, so such a parameter is not bound (the call keeps the
 * judged copy and its named refusal). */
export function castsParam(L: Lowerer, body: ts.Node, sym: ts.Symbol, name: string): boolean {
  let hit = false;
  const walk = (n: ts.Node): void => {
    if (hit) return;
    if (ts.isAssertionExpression(n)) {
      let e: ts.Expression = n.expression;
      while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
      if (ts.isIdentifier(e) && e.text === name && L.checker.getSymbolAtLocation(e) === sym) {
        hit = true;
        return;
      }
    }
    n.forEachChild(walk);
  };
  walk(body);
  return hit;
}

/** S125 (a), an array-of-record parameter bound to the caller's wider
   * elements: only where every use of the parameter keeps the checker's
   * declared element type out of the body's IR — `xs.length`, an inline
   * callback handed to `xs.map`/`xs.forEach`, or `xs.filter(cb).length`
   * (paperclip's toKeySet and summarizePlanCounts). Any other use (an
   * element read, iteration, `slice`, `sort`, a filter result kept) would
   * type a derived value by the declared element, so the parameter keeps
   * the judged copy. */
  export function arrayParamUsesBindable(L: Lowerer, body: ts.Node, sym: ts.Symbol, name: string): boolean {
    let ok = true;
    const assignTarget = (n: ts.Node): boolean => {
      const q = n.parent;
      if (ts.isBinaryExpression(q)) {
        const k = q.operatorToken.kind;
        return q.left === n && k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
      }
      return ((ts.isPrefixUnaryExpression(q) && (q.operator === ts.SyntaxKind.PlusPlusToken || q.operator === ts.SyntaxKind.MinusMinusToken)) ||
        ts.isPostfixUnaryExpression(q) || ts.isDeleteExpression(q));
    };
    const inlineFn = (c: ts.CallExpression): boolean =>
      c.arguments.length === 1 && (ts.isArrowFunction(c.arguments[0]!) || ts.isFunctionExpression(c.arguments[0]!));
    const useOk = (ref: ts.Identifier): boolean => {
      const p = ref.parent;
      if (!ts.isPropertyAccessExpression(p) || p.expression !== ref || p.questionDotToken) return false;
      const m = p.name.text;
      if (m === "length") {
        return !assignTarget(p);
      }
      const c = p.parent;
      if (!ts.isCallExpression(c) || c.expression !== p || !inlineFn(c)) return false;
      // (the callback's element parameter must bind too — hofCallbackArg:
      // unannotated, never written or cast)
      const fn = c.arguments[0] as ts.ArrowFunction | ts.FunctionExpression;
      const ep = fn.parameters[0];
      if (ep !== undefined) {
        const esym = ts.isIdentifier(ep.name) ? L.checker.getSymbolAtLocation(ep.name) : undefined;
        if (!ts.isIdentifier(ep.name) || ep.type || ep.initializer || ep.dotDotDotToken || esym === undefined ||
            paramWrittenInBody(L, fn.body, esym, ep.name.text) || castsParam(L, fn.body, esym, ep.name.text)) return false;
      }
      if (m === "forEach") return true;
      if (m === "map") {
        // (a primitive result only: a mapped element would be typed by the
        // declared element type)
        const sig = L.checker.getCallSignatures(L.checker.getTypeAtLocation(c.arguments[0]!))[0];
        let r: IrType | null = null;
        try {
          r = sig ? L.mapTypeOf(L.checker.getReturnTypeOfSignature(sig)) : null;
        } catch (e) {
          if (!(e instanceof PoisonError)) throw e;
        }
        return r !== null && (r.kind === "string" || r.kind === "f64" || r.kind === "bool");
      }
      if (m !== "filter") return false;
      const q = c.parent;
      return ts.isPropertyAccessExpression(q) && q.expression === c && q.name.text === "length" && !q.questionDotToken && !assignTarget(q);
    };
    const walk = (n: ts.Node): void => {
      if (!ok) return;
      if (ts.isIdentifier(n) && n.text === name && L.checker.getSymbolAtLocation(n) === sym && !useOk(n)) {
        ok = false;
        return;
      }
      n.forEachChild(walk);
    };
    walk(body);
    return ok;
  }

/** The implicit-any twin of bindingGenericFnNodeOf, for LOCAL and module
   * bindings alike (`const knownBy = (cmd) => [cmd.name()].concat(...)`
   * inside a method body — commander's _registerCommand shape): the
   * initializer function-like when the WHOLE declaration qualifies for
   * implicit monomorphization, else null — non-qualifying shapes keep
   * today's closure story silently (never a fence: the flag must not make
   * working code worse). Qualification: an npm-static JS file (or a
   * TypeScript one whose initializer has `Iterable<T>` parameters,
   * iterable-params.ts), a const (or
   * never-reassigned, never-redeclared) identifier binding, an
   * arrow/function-expression initializer with bindable implicit-any
   * params, and a body with NO captures — no `this`/`super`, and no
   * reference to a function-scoped declaration outside itself (compiled
   * instances are module functions; module-scope references are fine).
   * Cached per declaration on L.implicitLocalFns. */
  export function implicitLocalFnNodeOf(L: Lowerer, decl: ts.VariableDeclaration): ts.FunctionExpression | ts.ArrowFunction | null {
    const cached = L.implicitLocalFns.get(decl);
    if (cached !== undefined) return cached ? (cached.decl as ts.FunctionExpression | ts.ArrowFunction) : null;
    const probe = (): ts.FunctionExpression | ts.ArrowFunction | null => {
      if (!ts.isIdentifier(decl.name) || decl.initializer === undefined) return null;
      let init: ts.Expression = decl.initializer;
      while (ts.isParenthesizedExpression(init)) init = init.expression;
      if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) return null;
      if (init.typeParameters !== undefined || init.body === undefined) return null;
      if (!implicitSlotsOf(L, decl, init)) return null;
      const sym = L.checker.getSymbolAtLocation(decl.name);
      if (!sym) return null;
      const isConst = (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) !== 0;
      const redeclared = L.checker
        .declarationsOf(sym)
        .some((d) => d !== decl && ts.isVariableDeclaration(d) && d.initializer !== undefined);
      if (redeclared) return null;
      if (!isConst && !bindingNeverReassigned(L, sym, decl)) return null;
      // The capture scan: instances are module functions with no frame.
      let captures = false;
      const scan = (n: ts.Node): void => {
        if (captures) return;
        if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) {
          // Arrow bodies see the ENCLOSING this; function expressions
          // rebind their own — but a bare `this` there is untyped JS
          // dynamism either way. Reject both, cheaply and soundly.
          captures = true;
          return;
        }
        if (ts.isIdentifier(n)) {
          const s = L.checker.getSymbolAtLocation(n);
          const d = s ? L.checker.valueDeclarationOf(s) : undefined;
          if (d && d.getSourceFile() === decl.getSourceFile() && !(d.pos >= init.pos && d.end <= init.end)) {
            // Declared outside the initializer, in this file: a capture
            // exactly when some enclosing FUNCTION scope declares it —
            // module-scope declarations are reachable from any module
            // function.
            for (let p: ts.Node | undefined = d.parent; p !== undefined && !ts.isSourceFile(p); p = p.parent) {
              if (ts.isFunctionLike(p)) {
                captures = true;
                return;
              }
            }
          }
        }
        n.forEachChild(scan);
      };
      scan(init.body);
      return captures ? null : init;
    };
    const node = probe();
    if (node === null) {
      L.implicitLocalFns.set(decl, null);
      return null;
    }
    return node;
  }

/** Registers (or returns) the GenericFnInfo of a qualifying implicit-any
   * function-value binding — implicitLocalFnNodeOf's companion, the
   * bindingGenericFnInfoOf shape: the info enters genericFnsBySymbol under
   * the binding's symbol (and a named function expression's inner name),
   * so calls and value references resolve through genericFnOf; the
   * declaration statement emits nothing and the binding has no runtime
   * value. The declaration's source position joins the qualified name —
   * two same-named locals in one file stay distinct. */
  export function implicitLocalFnInfoOf(L: Lowerer, decl: ts.VariableDeclaration,
    fnNode: ts.FunctionExpression | ts.ArrowFunction,): GenericFnInfo {
    const existing = L.implicitLocalFns.get(decl);
    if (existing) return existing;
    const name = (decl.name as ts.Identifier).text;
    const sym = L.checker.getSymbolAtLocation(decl.name);
    if (!sym) L.unsupported("SC1090", decl.name, "this binding form");
    const implicit = implicitSlotsOf(L, decl, fnNode);
    if (!implicit) L.unsupported("SC1090", fnNode, "this function form"); // defensive: the probe proved it
    const stmt = decl.parent.parent;
    const info: GenericFnInfo = {
      decl: fnNode,
      baseName: name,
      qualifiedName: L.qualify(decl.getSourceFile(), nsPathPrefix(stmt, decl) + `${name}%l${decl.getStart()}`),
      typeParams: [],
      instances: new Map(),
      implicitParams: implicit,
      ...(implicitMonoFile(decl.getSourceFile()) ? {} : { iterableParams: true as const }),
    };
    L.implicitLocalFns.set(decl, info);
    L.genericFnsBySymbol.set(sym, info);
    if (ts.isFunctionExpression(fnNode) && fnNode.name !== undefined) {
      const inner = L.checker.getSymbolAtLocation(fnNode.name);
      if (inner) L.genericFnsBySymbol.set(inner, info);
    }
    return info;
  }

/** A function-value binding's implicit slots: implicit-any parameters in
 * an opted-in npm-static JavaScript file, `Iterable<T>` parameters in a
 * TypeScript one (iterable-params.ts), null otherwise. */
function implicitSlotsOf(L: Lowerer, decl: ts.VariableDeclaration, init: ts.FunctionExpression | ts.ArrowFunction): (ts.Symbol | null)[] | null {
  return implicitMonoFile(decl.getSourceFile()) ? implicitAnyParamSymbolsOf(L, init) : iterableParamSymbolsOf(L, init);
}
