/* Object and array literals built as the island (engine) literal
 * (lowerExprInner, exprs/expr-inner.ts, dispatches here). */
import { stubByDefinition } from "../island/marshal-in.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  FN_PROTO_STUB,
  DYN,
  IrExpr,
  IrStmt,
  JSVAL,
  STRING,
  SrcLoc,
  VOID,
  funcOf,
} from "../../../ir/nodes.js";
import { fencedValue } from "../class-views.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { anySlot, stripParens } from "../calls/generic-any-value.js";
import { boxFactsOf, evaluatedOnce, fnDefinitionOf } from "../fn-box-facts.js";
import { islandHoleStep, islandLitElems } from "../dyn-array-make.js";
import { armBag, bagPart } from "../dyn-arm-bag.js";
import { armForOfLiteral } from "../dyn-arm-forof.js";
import { v8Source } from "../calls/call-printer.js";
import { underConstAssertion } from "../../types/const-assertion.js";
import { noteSpreadRead } from "../record-order/live.js";
import { arraySpreadText } from "./array-literal.js";
import { pureCondExpr } from "./conditional.js";
import { stdlibAnyArgument } from "./dispatch.js";
import { holdOperands } from "./operand-hold.js";
import { afterArgs, holdsNarrowing, onlyRunsGetters } from "./operands.js";
import { literalComputedKey } from "./object-literal-keys.js";
import { writesGenericMember } from "./object-literal-generic.js";
import { isWrittenLiteral } from "../stmts/written-lets.js";
import { conditionalSpreadOf } from "./object-literal-members.js";

/** A literal with a generic function member and a getter: the member needs
 * the dynamic object (GH #870), whose literal form installs getters. */
function genericBesideGetter(L: Lowerer, expr: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression): boolean {
  return ts.isObjectLiteralExpression(expr) && expr.properties.some((p) => ts.isGetAccessorDeclaration(p)) && writesGenericMember(L, expr);
}

/** An array literal that writes generic members: its elements, which share
 * no static type that holds them, each enter the dynamic array as
 * themselves. */
function genericElements(L: Lowerer, expr: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression): boolean {
  return ts.isArrayLiteralExpression(expr) && writesGenericMember(L, expr);
}

/** An object or array literal that builds as the island (engine) literal:
 * one spreading an island value, one the object model or the dynamic arm
 * reaches, or one in an `any`-typed slot. Undefined for any other expression. */
export function lowerIslandLiteral(L: Lowerer, expr: ts.Expression, loc: SrcLoc): IrExpr | undefined {
  if (
    (ts.isObjectLiteralExpression(expr) || ts.isArrayLiteralExpression(expr)) &&
    islandLiteralClaims(L, expr)
  ) {
    // Its members' slots are the object's own, dynamic whatever the checker's
    // context says of them (`object`, a library's parameter, says nothing).
    L.genericAnySlots.add(expr);
    if (ts.isObjectLiteralExpression(expr)) {
      return lowerIslandObjectLiteralForm(L, expr, loc);
    }
    const firstSpread = expr.elements.findIndex(ts.isSpreadElement);
    if (firstSpread >= 0) {
      // SPREAD elements in an island array literal (`[...xs, 9]` over an
      // `any[]` — the island array itself, SEMANTICS.md S014's unit-H
      // amendment): the leading elements build the engine array, then
      // each later element appends in source order — a spread through
      // the engine's own `push(...src)` (its iterator protocol and V8's
      // spread TypeError texts), a plain element through `push(v)`.
      const acc = L.declareHiddenLocal("%arrlit", JSVAL);
      const accRef = (): IrExpr => ({ kind: "varRef", localId: acc.id, type: JSVAL, loc });
      const str = (value: string): IrExpr => ({ kind: "jsMarshal", value: { kind: "strLit", value, type: STRING, loc }, type: JSVAL, loc });
      const stmts: IrStmt[] = [{
        kind: "varDecl",
        localId: acc.id,
        init: {
          kind: "jsOp",
          op: "arrLit",
          ...islandLitElems(L, expr.elements.slice(0, firstSpread)),
          type: JSVAL,
          loc,
        },
        loc,
      }];
      for (const el of expr.elements.slice(firstSpread)) {
        if (ts.isSpreadElement(el)) {
          const lowered = L.lowerExpr(el.expression);
          // A typed array of primitives spreads VALUES: no part of it is
          // shared, so its crossing needs no copy check.
          const src = L.jsvalIn(lowered, el.expression);
          // The source drains through the iterator protocol with V8's
          // ARRAY-literal wording for a non-iterable (`n is not
          // iterable`, `f is not a function or its return value is not
          // iterable`), never the call-spread text; the drained elements
          // then append in order.
          const pack: IrExpr = {
            kind: "libCall",
            fn: "dyn.iterPack",
            args: [
              { kind: "dynFromJsval", value: src, type: DYN, loc },
              { kind: "strLit", value: arraySpreadText(L, el.expression), type: STRING, loc },
            ],
            type: DYN,
            loc,
          };
          stmts.push({
            kind: "exprStmt",
            expr: {
              kind: "jsOp",
              op: "callSpread",
              name: v8Source(el.expression) ?? "",
              args: [
                accRef(),
                { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc },
                { kind: "jsMarshal", value: pack, type: JSVAL, loc },
                str("push"),
                str("push"),
              ],
              type: JSVAL,
              loc,
            },
            loc,
          });
        } else {
          if (ts.isOmittedExpression(el)) {
            // A hole after a spread (GH #214 H3): the length steps past
            // it, as the literal's evaluation does (the next element, or
            // nothing, then lands after it).
            stmts.push(islandHoleStep(accRef(), loc));
            continue;
          }
          const v = L.jsvalIn(L.lowerExpr(el), el);
          stmts.push({
            kind: "exprStmt",
            expr: { kind: "jsOp", op: "callMethod", name: "push", args: [accRef(), v], type: JSVAL, loc },
            loc,
          });
        }
      }
      return { kind: "seqExpr", stmts, result: accRef(), type: JSVAL, loc };
    }
    return { kind: "jsOp", op: "arrLit", ...islandLitElems(L, expr.elements), type: JSVAL, loc };
  }
  return undefined;
}

/** Is `e` a literal that builds as the dynamic object? */
export function buildsDynamic(L: Lowerer, e: ts.Expression): boolean {
  const x = stripParens(e);
  return (ts.isObjectLiteralExpression(x) || ts.isArrayLiteralExpression(x)) && islandLiteralClaims(L, x);
}

/** Whether the literal builds as the island literal (lowerIslandLiteral's
 * guard). */
export function islandLiteralClaims(
  L: Lowerer,
  expr: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression,
): boolean {
  // Unit H (S115 (d)): a literal SPREADING an island value (`[...x]`,
  // `{ ...x }` with `x: any`) builds as the island literal — the
  // copy-out idiom — and enters a typed slot as a fresh value,
  // element- / field-checked by the exit.
  // Units U3 + U4: a JavaScript literal the object model reaches
  // (objmodel/es5-analysis.ts collectEs5) is a dynamic object.
  // (One with a runtime computed key — a symbol key — builds through
  // the runtime-keyed dynamic literal (dyn-object-literal.ts) instead: the island
  // literal has no computed-key form.)
  // S125-L (M4): an options bag on the dynamic arm is the dynamic
  // object Node builds, and so is every literal nested in it
  // (dyn-arm-bag.ts).
  // S125 (M) (A): so is a for-of head literal on the arm
  // (dyn-arm-forof.ts).
  if (L.sharedDynamic && ((ts.isObjectLiteralExpression(expr) && armBag(L, expr)) || (ts.isArrayLiteralExpression(expr) && armForOfLiteral(L, expr)) || bagPart(L, expr))) return true;
  if (L.es5 !== null && L.es5.lits.has(expr)) {
    return !(ts.isObjectLiteralExpression(expr) && L.sharedDynamic && !L.engine && expr.properties.some((p) => {
      const n = ts.isSpreadAssignment(p) ? undefined : p.name;
      return n !== undefined && ts.isComputedPropertyName(n) && literalComputedKey(L, n) === null;
    }));
  }
  const islandSrc = (e: ts.Expression): boolean =>
    (L.typeOf(e).flags & ts.TypeFlags.Any) !== 0 || L.mapTypeOf(L.typeOf(e))?.kind === "jsval";
  if (L.dynamic && (ts.isObjectLiteralExpression(expr)
    ? expr.properties.some((p) => ts.isSpreadAssignment(p) && islandSrc(p.expression))
    : expr.elements.some((el) => ts.isSpreadElement(el) && islandSrc(el.expression)))) {
    return true;
  }
  const ctxTs = L.checker.getContextualType(expr);
  const mapped = (ctxTs ? L.mapTypeOf(ctxTs) : null) ?? L.mapTypeOf(L.typeOf(expr));
  // An `unknown` slot (console.log's `...data`, an `unknown` binding)
  // taking a literal of island members: the island literal, which
  // the slot then wraps.
  if (L.dynamic && mapped?.kind === "dyn" && L.mapTypeOf(L.typeOf(expr))?.kind === "jsval") return true;
  // (In a literal an `any` slot takes, the checker gives a member no
  // contextual type: anySlot knows the slot.)
  if (mapped?.kind !== "jsval" && !(genericElements(L, expr) && anySlot(L, expr))) return false;
  // (A `let` typed by its writes is `any` to the checker only.)
  if (isWrittenLiteral(L, expr)) return false;
  // The one-world lanes without the engine: a literal whose own type
  // is a static composite the island cannot hold (a class instance,
  // a Map/Set, a RegExp, an accessor inside) builds statically, as
  // it did when `any` had no mapping; its consumer takes the typed
  // value (inspect, console.log) or the checked-dynamic box.
  if (L.sharedDynamic && !L.engine) {
    const own = L.mapTypeOf(L.typeOf(expr));
    if ((own?.kind === "record" || own?.kind === "array") && !L.boundarySafe(own) && !L.jsvalLiftable(own) && !genericBesideGetter(L, expr) && !genericElements(L, expr)) return false;
  }
  // With or without --dynamic (a TypeScript program on the one-world
  // lanes builds the same module either way when it never reaches
  // the engine, and refuses the same way when it cannot build):
  if (L.sharedDynamic) {
    // A computed key: the island literal has no form for it; the
    // static build (an index-signature record) does, as before U1a.
    if (ts.isObjectLiteralExpression(expr) && expr.properties.some((p) => !ts.isSpreadAssignment(p) && p.name !== undefined && ts.isComputedPropertyName(p.name))) return false;
    // An argument of a STANDARD-LIBRARY call whose parameter is
    // `any` (Object.is, util.inspect, assert, JSON.stringify): the
    // library has a static lowering over the literal's own type,
    // which it took when `any` had no mapping. (One with a generic
    // function member, which that type leaves out, is the dynamic
    // object: GH #870.)
    const own = L.mapTypeOf(L.typeOf(expr));
    if ((own?.kind === "record" || own?.kind === "array") && stdlibAnyArgument(L, expr) && !writesGenericMember(L, expr)) return false;
    // The source of a destructuring assignment (`[h, ...t] = [1, 2,
    // 3]`): its contextual type is the PATTERN's (a rest element
    // reads `any[]`), not a slot's — the literal builds its own
    // static type, as before U1a.
    const parent = expr.parent;
    if ((own?.kind === "record" || own?.kind === "array") && ts.isBinaryExpression(parent) && parent.right === expr &&
        parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (ts.isArrayLiteralExpression(parent.left) || ts.isObjectLiteralExpression(parent.left))) return false;
  }
  // The tsgo readonly-[] panic repair (see lowerArrayLiteral): an
  // EMPTY array literal under a const assertion is the empty tuple —
  // its `any` answer is a panicked query, not an island slot.
  if (ts.isArrayLiteralExpression(expr) && expr.elements.length === 0 && underConstAssertion(expr)) {
    return false;
  }
  // A JS variable INITIALIZER whose BINDING registered as a
  // checked-dynamic module global (the typedef-annotated
  // doc-builder consts whose JSDoc types degraded — DYN slots):
  // the island build could never land (no engine→dyn crossing
  // exists), so the literal takes its own world's path instead —
  // the dyn literal, or a static record the slot converts.
  if (
    isJsSourceFile(expr.getSourceFile()) &&
    ts.isVariableDeclaration(expr.parent) &&
    expr.parent.initializer === expr &&
    ts.isIdentifier(expr.parent.name)
  ) {
    const bindSym = L.checker.getSymbolAtLocation(expr.parent.name);
    const g = bindSym ? L.globalsBySymbol.get(bindSym) : undefined;
    if (g?.type.kind === "dyn") return false;
  }
  // A PROJECT-DECLARED contextual type that only ABSORBED to the
  // island (a doc-builder typedef whose field's JSDoc type
  // reference degraded to checker-`any` — the tsgo multi-file
  // value-as-type residue) is not an npm slot: when the literal's
  // OWN type maps statically, it builds that way — the binding's
  // checked-dynamic slot takes the dyn conversion. Genuinely
  // island slots (npm .d.ts provenance, plain `any`) keep the
  // native build.
  if (ctxTs !== undefined && (ctxTs.flags & ts.TypeFlags.Any) === 0 && !genericBesideGetter(L, expr) && !genericElements(L, expr)) {
    // Intersection/tuple typedefs (`Line & {readonly soft: true}`)
    // carry provenance on the ALIAS symbol.
    const sym = ctxTs.getSymbol() ?? ctxTs.getAliasSymbol();
    const decls = sym ? L.checker.declarationsOf(sym) : [];
    const projectDeclared =
      decls.length > 0 &&
      decls.every((d) => {
        const sf = d.getSourceFile();
        return !sf.isDeclarationFile && !sf.fileName.includes("/node_modules/");
      });
    if (projectDeclared) {
      const own = L.mapTypeOf(L.typeOf(expr));
      if (own?.kind === "record" || own?.kind === "array") return false;
    }
  }
  return true;
}

/** The island object literal: its members marshalled in, getters installed,
 * spreads and conditional spreads merged in JS order. */
export function lowerIslandObjectLiteralForm(
  L: Lowerer,
  expr: ts.ObjectLiteralExpression,
  loc: SrcLoc,
): IrExpr {
  // Two engine literals when a CONDITIONAL spread participates
  // (`{ a, ...(c ? { k: v } : {}) }` — the optional-key idiom): the
  // whole literal becomes `c ? objLit(with) : objLit(without)`. The
  // shared properties' nodes ride BOTH arms (exactly one arm
  // evaluates, so each property still evaluates once). A side-effect
  // free `c` is read ahead of the earlier properties; one whose only
  // effect is a getter is held in a local, after them (`beforeSpread`).
  // The spread arm's keys are truly ABSENT when the empty arm is taken —
  // engine-exact (`"k" in o` is false), which the static record path
  // can't say.
  const argsWithout: IrExpr[] = [];
  const argsWith: IrExpr[] = [];
  const getters: { name: string; fn: IrExpr; loc: SrcLoc }[] = [];
  let spread: { cond: IrExpr; whenTrue: boolean; at: ts.Node } | null = null;
  const beforeSpread: IrStmt[] = [];
  const refuseCondition = (at: ts.Node): never =>
    L.unsupported("SC1090", at, "conditional spreads with effectful conditions in an 'any'-typed object literal (bind the condition to a const first)");
  // A MEMBER a JS file cannot lower or marshal: defer like a
  // statement fence, shaped by what the member IS. A FUNCTION-shaped
  // member (a generic function as a value, a signature with
  // checked-dynamic parameters — the doc-builder public aggregate's
  // degraded pieces) becomes a host closure that THROWS the captured
  // diagnostic when invoked — building the aggregate compiles and
  // only a CALL through the island stops the run. A DATA-shaped
  // member must NOT become a callable (the retired fence box's
  // silent wrong answers: typeof said "function", downstream errors
  // blamed the wrong thing — the withPlugins `plugins:` slot), so it
  // defines through the engine's getter machinery instead: READING
  // the member throws the diagnostic — the honest granularity, since
  // using the value is exactly what cannot be answered. `getterName`
  // null keeps the closure shape (function-shaped members, and the
  // conditional-spread arms where getters cannot combine).
  const islandMemberFence = (diagsBefore: number, err: unknown, valueNode: ts.Node, getterName: string | null = null): IrExpr | null => {
    if (
      !(err instanceof PoisonError) ||
      !isJsSourceFile(expr.getSourceFile()) ||
      // Units U3 + U4: a literal the object model reaches stops at its
      // construction, never as a getter an observer would print
      (L.es5 !== null && L.es5.lits.has(expr)) ||
      L.diagSink !== null ||
      L.diags.length <= diagsBefore ||
      L.diags.slice(diagsBefore).some((d) => d.code === "SC9001")
    ) {
      throw err;
    }
    const captured = L.diags.splice(diagsBefore);
    L.runtimeFences.record("rejected", ...captured);
    const first = captured[0]!;
    const pos = ts.getLineAndCharacterOfPosition(
      L.program.getSourceFile(first.loc.file) ?? expr.getSourceFile(),
      first.loc.start,
    );
    // One stub per definition (island/marshal-in.ts stubByDefinition): the
    // member's own function object, shared with every other crossing
    // of it.
    const defKey = fnDefinitionOf(L, valueNode);
    // A function-shaped member whose definition is not one object per
    // run (unnamed, or evaluated per call / per iteration) stops by
    // name: a shared stand-in would compare equal and share
    // properties where Node's objects do not.
    if (getterName === null && (defKey === undefined || !evaluatedOnce(defKey))) {
      const vloc = locOf(valueNode);
      return fencedValue(L, { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc: vloc } as IrExpr, "SC1090",
        `a function value defined inside a function body or a loop crossing into dynamic code (each evaluation is a new function object in Node; this build's stand-in would be one shared object) is not supported yet [SC1090 at ${vloc.file}:${ts.getLineAndCharacterOfPosition(valueNode.getSourceFile(), valueNode.getStart()).line + 1}]`, vloc);
    }
    const reused = defKey === undefined ? undefined : stubByDefinition(L).get(defKey);
    const fnName = reused ?? `%fn${L.lambdaCounter++}_islfence`;
    if (defKey !== undefined && reused === undefined) stubByDefinition(L).set(defKey, fnName);
    if (reused === undefined) L.liftedFns.push({
      name: fnName,
      params: [],
      returnType: VOID,
      locals: [],
      captures: [],
      body: [
        {
          kind: "runtimeFence",
          code: first.code,
          message: `${first.message} [${first.code} at ${first.loc.file}:${pos.line + 1}]`,
          loc: locOf(valueNode),
        },
      ],
      loc: locOf(valueNode),
    });
    const fence: IrExpr = { kind: "closure", fnName, captures: [], type: funcOf([], VOID), loc: locOf(valueNode) };
    if (getterName !== null) {
      getters.push({ name: getterName, fn: L.jsvalIn(fence, valueNode), loc: locOf(valueNode) });
      return null;
    }
    // A function-shaped member: the stub's box reports the member's
    // own definition (name, length, kind, source), as Node does; only
    // a call through it stops by name.
    const lifted = L.jsvalIn(fence, valueNode);
    const facts = boxFactsOf(L, valueNode);
    return lifted.kind === "jsMarshal" ? { ...lifted, ...(facts ?? { fnProto: FN_PROTO_STUB }) } : lifted;
  };
  // The member's SHAPE decides the fence's granularity: syntactic
  // functions and checker-callable values keep the call-time
  // closure; everything else (call results, awaits, data reads —
  // the withPlugins `plugins:` shape) fences at the READ.
  const funcShapedMember = (p: ts.ObjectLiteralElementLike): boolean => {
    if (ts.isMethodDeclaration(p)) return true;
    const src: ts.Node | null = ts.isPropertyAssignment(p)
      ? p.initializer
      : ts.isShorthandPropertyAssignment(p)
        ? p.name
        : null;
    if (!src || !ts.isExpression(src)) return true; // unknown form: keep the closure shape
    let inner: ts.Expression = src;
    while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
    if (ts.isArrowFunction(inner) || ts.isFunctionExpression(inner)) return true;
    return L.checker.getCallSignatures(L.typeOf(src)).length > 0;
  };
  // GH #181: a getter's own-key position is its SOURCE position, as
  // in Node. The literal holds a placeholder (the engine undefined)
  // at that position, and defineGetter, which runs right after the
  // literal is built, replaces its value in place (objPut keeps an
  // existing key where it is), so a data member written after the
  // getter still enumerates after it. (Getters never combine with a
  // conditional spread, so only the plain literal takes the slot.)
  const pushGetterSlot = (name: ts.Identifier | ts.StringLiteral, at: ts.Node): void => {
    argsWithout.push(
      { kind: "jsMarshal", value: { kind: "strLit", value: name.text, type: STRING, loc: locOf(name) }, type: JSVAL, loc: locOf(name) },
      { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc: locOf(at) },
    );
  };
  const pushProp = (
    name: ts.Identifier | ts.StringLiteral,
    value: IrExpr,
    valueNode: ts.Node,
    into: IrExpr[][],
  ): void => {
    const diagsBefore = L.diags.length;
    let marshaled: IrExpr;
    try {
      marshaled = L.jsvalIn(value, valueNode);
    } catch (err) {
      // A value that LOWERED but cannot cross (a promise, a class
      // instance): func-typed values keep the call-time closure;
      // data-shaped values fence at the read (the getter), unless a
      // conditional spread owns the literal (getters cannot combine).
      const asGetter = value.type.kind !== "func" && spread === null;
      const fence = islandMemberFence(diagsBefore, err, valueNode, asGetter ? name.text : null);
      if (fence === null) {
        // Registered as a fence getter: its key keeps its position.
        pushGetterSlot(name, valueNode);
        return;
      }
      marshaled = fence;
    }
    for (const args of into) {
      args.push({
        kind: "jsMarshal",
        value: { kind: "strLit", value: name.text, type: STRING, loc: locOf(name) },
        type: JSVAL, loc: locOf(name),
      });
      args.push(marshaled);
    }
  };
  const spreadSrcs: IrExpr[] = [];
  let sawPlainProp = false;
  for (const prop of expr.properties) {
    if (ts.isSpreadAssignment(prop)) {
      const cs = conditionalSpreadOf(prop.expression);
      if (cs && cs !== "unsupported" && !spread) {
        if (spreadSrcs.length > 0) {
          L.unsupported(
            "SC1090",
            prop,
            "a conditional spread mixed with plain spreads in an 'any'-typed object literal",
          );
        }
        let cond = L.lowerCondition(cs.cond);
        if (!pureCondExpr(cond)) {
          if (!onlyRunsGetters(cond, pureCondExpr)) refuseCondition(prop);
          // It runs once, at its place: after the values written before it
          // (held too), and before the engine literal is chosen.
          const held = holdOperands(L, [...argsWithout.filter((_, i) => i % 2 === 1), cond], "%spread", loc);
          beforeSpread.push(...held.stmts);
          cond = held.values.pop()!;
          held.values.forEach((value, i) => { argsWithout[2 * i + 1] = argsWith[2 * i + 1] = value; });
        }
        spread = { cond, whenTrue: cs.whenTrue, at: prop };
        for (const p of cs.props) {
          const v = ts.isPropertyAssignment(p) ? L.lowerExpr(p.initializer) : L.lowerShorthandValue(p);
          pushProp(p.name, v, p, [argsWith]);
        }
        continue;
      }
      // A PLAIN spread (`{ ...options, plugins }` — the withPlugins
      // argument-rebuild shape): the source copies into the fresh
      // engine object through the spec's CopyDataProperties (the
      // objSpread op). Spreads must precede explicit properties
      // (the composition applies explicit keys AFTER the copies —
      // JS's later-wins — which a spread after them would invert);
      // mixing with a conditional spread keeps the fence.
      if (cs === undefined || cs === null) {
        if (sawPlainProp || spread) {
          L.unsupported(
            "SC1090",
            prop,
            "object spread after explicit properties (or mixed with a conditional spread) in an 'any'-typed object literal — spreads must come first",
          );
        }
        const src = L.lowerExpr(prop.expression);
        noteSpreadRead(L, src.type);
        spreadSrcs.push(L.jsvalIn(src, prop.expression));
        continue;
      }
      L.unsupported(
        "SC1090",
        prop,
        "this spread form in an 'any'-typed object literal (one `...(c ? { k: v } : {})` conditional spread is supported — bind other shapes to a const and set keys explicitly)",
      );
    }
    sawPlainProp = true;
    // `name: value`, the shorthand `{ name }` (the value is the
    // identifier itself, resolved through the shorthand VALUE symbol
    // like the static record path), and METHODS — `{ load() {...} }`
    // is a function expression under a shorthand name, marshaled
    // like any closure value (this-uses keep the static path's
    // rejection); everything else keeps the fence. Identifier and
    // string-literal keys — engine property names have no
    // identifier restriction ("content-type").
    const name = prop.name;
    // A GET accessor (`get root() { return ROOT_INDENT; }` — the
    // doc-printer's self-referential root-indent shape): the body
    // lowers as a zero-param closure marshaled into the engine, and
    // the property defines through the engine's own getter
    // machinery AFTER the literal builds (the defineGetter op) —
    // reads through the handle invoke it natively. `this` in the
    // body keeps the object-method rejection; setters stay fenced.
    if (ts.isGetAccessorDeclaration(prop) && prop.body && name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) {
      // JavaScript: `this` is the receiver the getter runs with.
      if (!isJsSourceFile(expr.getSourceFile())) L.rejectThisInObjectMethod(prop.body);
      const gfn = L.jsvalIn(L.lowerLambda(prop), prop);
      // Units U3 + U4: an accessor's function is named `get <key>`
      {
        let box: IrExpr = gfn;
        while (box.kind === "jsMarshal" && box.value.kind !== "closure" && box.value.kind !== "varRef") box = box.value;
        if (box.kind === "jsMarshal" || box.kind === "dynFrom") (box as { fnName?: string }).fnName = `get ${name.text}`;
      }
      getters.push({ name: name.text, fn: gfn, loc: locOf(prop) });
      pushGetterSlot(name, prop);
      continue;
    }
    // A member VALUE that cannot lower at all (a generic function
    // referenced as a value — the aggregate's `align`): the same
    // call-time fence deferral pushProp applies to marshal failures.
    let value: IrExpr | null = null;
    const valueDiagsBefore = L.diags.length;
    try {
      value = ts.isPropertyAssignment(prop)
        ? L.lowerExpr(prop.initializer)
        : ts.isShorthandPropertyAssignment(prop)
          ? L.lowerShorthandValue(prop)
          : ts.isMethodDeclaration(prop) && prop.body
            ? (isJsSourceFile(expr.getSourceFile()) || L.rejectThisInObjectMethod(prop.body), L.lowerLambda(prop))
            : null;
    } catch (err) {
      const nameText =
        name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : null;
      const asGetter = nameText !== null && spread === null && !funcShapedMember(prop);
      value = islandMemberFence(valueDiagsBefore, err, prop, asGetter ? nameText : null);
      if (value === null) {
        // Registered as a fence getter: its key keeps its position.
        if (name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) pushGetterSlot(name, prop);
        continue;
      }
    }
    if (value && name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) {
      pushProp(name, value, prop, [argsWithout, argsWith]);
    } else {
      // A COMPUTED key (`{[k]: v}`) fences here regardless of what
      // `k` evaluates to at runtime — "__proto__" included, so the
      // wasm backend's own literal-key "__proto__" refusal
      // (assembler/expr/jsop/values.ts's jsOp:objLit-proto-key, review
      // round 3 R3)
      // never needs to worry about this form reaching it at all.
      L.unsupported(
        "SC1090",
        prop,
        "this property form in an 'any'-typed object literal (only `name: value`, shorthand names, methods, and get accessors are supported)",
      );
    }
  }
  const withGetters = (obj: IrExpr): IrExpr =>
    getters.reduce<IrExpr>(
      (acc, g) => ({
        kind: "jsOp",
        op: "defineGetter",
        args: [
          acc,
          { kind: "jsMarshal", value: { kind: "strLit", value: g.name, type: STRING, loc: g.loc }, type: JSVAL, loc: g.loc },
          g.fn,
        ],
        type: JSVAL,
        loc: g.loc,
      }),
      obj,
    );
  if (!spread) {
    if (spreadSrcs.length === 0) {
      return withGetters({ kind: "jsOp", op: "objLit", args: argsWithout, type: JSVAL, loc });
    }
    // Plain spreads compose left to right onto a fresh object, the
    // explicit properties merging LAST (JS's later-wins): spread
    // sources evaluate before later property values by nesting
    // order, exactly the source order.
    let acc: IrExpr = { kind: "jsOp", op: "objLit", args: [], type: JSVAL, loc };
    for (const src of spreadSrcs) {
      acc = { kind: "jsOp", op: "objSpread", args: [acc, src], type: JSVAL, loc };
    }
    if (argsWithout.length > 0) {
      acc = {
        kind: "jsOp",
        op: "objSpread",
        args: [acc, { kind: "jsOp", op: "objLit", args: argsWithout, type: JSVAL, loc }],
        type: JSVAL,
        loc,
      };
    }
    return withGetters(acc);
  }
  if (getters.length > 0) {
    L.unsupported("SC1090", expr, "get accessors combined with conditional spreads in an 'any'-typed object literal");
  }
  if (beforeSpread.length > 0 && holdsNarrowing([beforeSpread, argsWith])) refuseCondition(spread.at);
  const withLit: IrExpr = { kind: "jsOp", op: "objLit", args: argsWith, type: JSVAL, loc };
  const withoutLit: IrExpr = { kind: "jsOp", op: "objLit", args: argsWithout, type: JSVAL, loc };
  return afterArgs(beforeSpread, {
    kind: "ternary",
    cond: spread.cond,
    then: spread.whenTrue ? withLit : withoutLit,
    else_: spread.whenTrue ? withoutLit : withLit,
    type: JSVAL,
    loc,
  }, loc);
}
