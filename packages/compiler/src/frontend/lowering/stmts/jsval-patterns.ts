/* Destructuring through the JS engine: the engine pattern spec, jsval
 * binding patterns and their targets, and jsval destructuring-assignment
 * chains. */
import { unprovenName } from "../exprs/literal-key.js";
import { phantomRead } from "../exprs/phantom-read.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, F64, IrExpr, IrStmt, IrType, JSVAL, STRING } from "../../../ir/nodes.js";
import { bindArmName } from "../dyn-arm.js";
import { locOf } from "../../program.js";
import { nullishPatternText, renderDestrSource } from "./destructure-nullish.js";
import { hostIsVar, hoistVarBinding, varBindingType } from "./hoisting.js";

/** The JS source text for a pattern default the ENGINE can evaluate —
   * side-effect-free literal data whose value cannot depend on compiled
   * scope: numeric/string/boolean/null literals (unary minus included),
   * provably-undefined expressions, and array/object literals of those.
   * Null for everything else (a default referencing compiled bindings or
   * calling functions has no honest engine form). */
  function transportableDefaultText(L: Lowerer, e: ts.Expression): string | null {
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (ts.isNumericLiteral(e)) return e.text;
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand)) {
      return `-${e.operand.text}`;
    }
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return JSON.stringify(e.text);
    if (e.kind === ts.SyntaxKind.TrueKeyword) return "true";
    if (e.kind === ts.SyntaxKind.FalseKeyword) return "false";
    if (e.kind === ts.SyntaxKind.NullKeyword) return "null";
    // Any pure identifier whose CHECKER type is the undefined type holds
    // undefined (shadowing included — a value of type undefined is
    // undefined).
    if (ts.isIdentifier(e) && (L.typeOf(e).flags & ts.TypeFlags.Undefined) !== 0) return "(void 0)";
    if (ts.isArrayLiteralExpression(e)) {
      const parts: string[] = [];
      for (const elem of e.elements) {
        if (ts.isOmittedExpression(elem)) { parts.push(""); continue; }
        const t = transportableDefaultText(L, elem);
        if (t === null) return null;
        parts.push(t);
      }
      return `[${parts.join(",")}]`;
    }
    if (ts.isObjectLiteralExpression(e)) {
      const parts: string[] = [];
      for (const prop of e.properties) {
        if (!ts.isPropertyAssignment(prop)) return null;
        let key: string;
        if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) || ts.isNumericLiteral(prop.name)) {
          key = JSON.stringify(prop.name.text);
        } else {
          return null;
        }
        const t = transportableDefaultText(L, prop.initializer);
        if (t === null) return null;
        parts.push(`[${key}]:${t}`);
      }
      return `{${parts.join(",")}}`;
    }
    return null;
  }

/** A declaration pattern rebuilt as ENGINE source with every bound name
   * renamed __0..__n (pattern order): holes, nesting, rest, and
   * transportable defaults all survive verbatim, so the engine runs the
   * REAL pattern — the iterator protocol on array patterns,
   * RequireObjectCoercible on object patterns, JS's own default rule.
   * Null when any element has no engine form (computed keys — a compiled
   * expression the pattern text cannot carry — or untransportable
   * defaults). */
  export function enginePatternSpec(L: Lowerer, pattern: ts.ArrayBindingPattern | ts.ObjectBindingPattern,
  ): { text: string; binds: ts.Identifier[]; extras: ts.Expression[] } | null {
    const binds: ts.Identifier[] = [];
    const extras: ts.Expression[] = [];
    // Every name the pattern itself binds, by text: a default referencing
    // one is JS's earlier-element-in-scope (or TDZ) rule, which the
    // pre-evaluated extras below cannot honor — those defaults have no
    // engine form here.
    const ownNames = new Set<string>();
    const collectOwn = (p: ts.ArrayBindingPattern | ts.ObjectBindingPattern): void => {
      for (const el of p.elements) {
        if (ts.isOmittedExpression(el) || el.name === undefined) continue;
        if (ts.isIdentifier(el.name)) ownNames.add(el.name.text);
        else collectOwn(el.name);
      }
    };
    collectOwn(pattern);
    // A key or default with no literal engine text but a COMPILED-SCOPE
    // form the engine can run exactly:
    // - a plain identifier the pattern does not itself bind (`{ p: {} =
    //   a } = a` with `a: any`) passes in as an extra parameter —
    //   pre-evaluation of a bare variable read is unobservable (no side
    //   effects, and the engine call is atomic);
    // - an identifier bound by an EARLIER element of this pattern spells
    //   its own temp (`[{ ...a }, b = a]` — the engine's mid-pattern
    //   scope IS JS's, so the reference reads the just-bound value);
    //   same-element and later names have no honest form (TDZ vs the
    //   temps' var-undefined) and bail;
    // - a CALL of such an identifier over transportable arguments
    //   (`{ [order(1)]: x } = order(0)` — the evaluation-order corpus)
    //   spells the call itself, so the engine runs it at exactly JS's
    //   pattern position: keys in pattern order, defaults lazily. The
    //   callee marshals through the host-function trampoline.
    // `boundBefore` is the bind count when the current element's key/
    // default began — the earlier-element boundary.
    const tempIndexOf = (name: string, boundBefore: number): number => {
      for (let i = 0; i < boundBefore; i++) {
        if (binds[i]!.text === name) return i;
      }
      return -1;
    };
    const exprText = (init: ts.Expression, boundBefore: number): string | null => {
      const t = transportableDefaultText(L, init);
      if (t !== null) return t;
      let e = init;
      while (ts.isParenthesizedExpression(e)) e = e.expression;
      if (ts.isIdentifier(e)) {
        if (ownNames.has(e.text)) {
          const idx = tempIndexOf(e.text, boundBefore);
          return idx >= 0 ? `__${idx}` : null;
        }
        extras.push(e);
        return `__d${extras.length - 1}`;
      }
      if (ts.isCallExpression(e) && !e.questionDotToken && ts.isIdentifier(e.expression) && e.typeArguments === undefined) {
        const callee = exprText(e.expression, boundBefore);
        if (callee === null) return null;
        const args: string[] = [];
        for (const a of e.arguments) {
          if (ts.isSpreadElement(a)) return null;
          const at = exprText(a, boundBefore);
          if (at === null) return null;
          args.push(at);
        }
        return `${callee}(${args.join(",")})`;
      }
      return null;
    };
    const target = (name: ts.BindingName): string | null => {
      if (ts.isIdentifier(name)) {
        binds.push(name);
        return `__${binds.length - 1}`;
      }
      return build(name);
    };
    const build = (p: ts.ArrayBindingPattern | ts.ObjectBindingPattern): string | null => {
      if (ts.isArrayBindingPattern(p)) {
        const parts: string[] = [];
        for (const el of p.elements) {
          if (ts.isOmittedExpression(el) || el.name === undefined) { parts.push(""); continue; }
          const boundBefore = binds.length;
          let sub = target(el.name);
          if (sub === null) return null;
          if (el.initializer) {
            const d = exprText(el.initializer, boundBefore);
            if (d === null) return null;
            sub += `=${d}`;
          }
          parts.push(el.dotDotDotToken ? `...${sub}` : sub);
        }
        return `[${parts.join(",")}]`;
      }
      const parts: string[] = [];
      for (const el of p.elements) {
        if (el.name === undefined) continue;
        if (el.dotDotDotToken) {
          const sub = target(el.name);
          if (sub === null) return null;
          parts.push(`...${sub}`);
          continue;
        }
        const boundBefore = binds.length;
        const prop = el.propertyName ?? el.name;
        let key: string | null = null;
        if (ts.isIdentifier(prop) || ts.isPrivateIdentifier(prop)) {
          key = JSON.stringify(prop.text);
        } else if (ts.isStringLiteral(prop) || ts.isNumericLiteral(prop) || ts.isNoSubstitutionTemplateLiteral(prop)) {
          key = JSON.stringify(prop.text);
        } else if (ts.isComputedPropertyName(prop)) {
          // A computed key: a FOLDABLE one (pure single-name expression)
          // spells its static name; anything else takes the transportable
          // form — extras for compiled-scope identifiers, temps for
          // earlier-bound names, calls run at exactly JS's key position
          // (pattern order, before the element's read).
          // (A key whose type names a literal it may no longer hold is a
          // run-time key: exprs/literal-key.ts.)
          const folded = L.foldedStringKeyOf(prop.expression);
          key = folded !== null && !unprovenName(L, prop, folded) ? JSON.stringify(folded) : exprText(prop.expression, boundBefore);
        }
        if (key === null) {
          return null; // an unfoldable computed key with no engine form
        }
        let sub = target(el.name);
        if (sub === null) return null;
        if (el.initializer) {
          const d = exprText(el.initializer, boundBefore);
          if (d === null) return null;
          sub += `=${d}`;
        }
        parts.push(`[${key}]:${sub}`);
      }
      return `{${parts.join(",")}}`;
    };
    const text = build(pattern);
    return text === null ? null : { text, binds, extras };
  }

/** Binds one declared name to an `any` value read by a pattern: a name
   * whose declared type is a primitive exits to it, a module global or a
   * hoisted `var` is assigned, and a block-scoped name declares its local. */
  export function bindJsvalName(L: Lowerer, name: ts.Identifier, read: IrExpr, isLet: boolean, out: IrStmt[]): void {
    const bindLoc = locOf(name);
    // The island property-read stance: a name the checker declares as a
    // primitive exits eagerly to the static type; everything else stays
    // a handle.
    const declared = L.mapTypeOf(L.typeOf(name));
    const primitive =
      declared &&
      (declared.kind === "f64" || declared.kind === "bool" || declared.kind === "string");
    const value: IrExpr = primitive
      ? { kind: "jsExit", value: read, type: declared, loc: bindLoc }
      : read;
    const symbol = L.checker.getSymbolAtLocation(name);
    const g = symbol ? L.globalsBySymbol.get(symbol) : undefined;
    if (g) {
      out.push({ kind: "assign", localId: g.id, value: L.coerceInto(name, value, g.type), loc: bindLoc });
      return;
    }
    if (symbol && hostIsVar(name)) {
      const hoisted = hoistVarBinding(L, symbol, name);
      out.push({ kind: "assign", localId: hoisted.id, value: L.coerceInto(name, value, hoisted.type), loc: bindLoc });
      return;
    }
    // A block-scoped name on the dynamic arm (bindArmName) is the handle;
    // any other holds its declared type as the hoisted slot above does: a
    // handle under a record type would reach typed reads.
    if (bindArmName(L, name, value, isLet, out)) return;
    const type = varBindingType(L, name) ?? L.badType(name, L.typeOf(name));
    const local = L.declareLocal(name, name.text, type, isLet);
    out.push({ kind: "varDecl", localId: local.id, init: L.coerceInto(name, value, type), loc: bindLoc });
  }

/** Declaration-position destructuring over an ISLAND source: the ENGINE
   * runs the real pattern — a synthesized strict-mode
   * `new Function("v", ...)` exactly like the assignment chain's
   * (lowerJsvalDestructuringChain) — and the extracted values bind the
   * declared names: a name whose declared type is a primitive exits
   * eagerly (the island property-read rule), everything else stays a
   * HANDLE whose use sites dispatch to engine ops. Holes, nesting, empty
   * patterns (the object coercion check and the array iterator get+close
   * both run — destructuring undefined throws Node's TypeError at Node's
   * exit), rest, and transportable defaults all ride. False when the
   * pattern has no engine form (the caller fences). */
  export function lowerJsvalBindingPattern(L: Lowerer, pattern: ts.ArrayBindingPattern | ts.ObjectBindingPattern,
    srcRef: () => IrExpr,
    isLet: boolean,
    out: IrStmt[],): boolean {
    const spec = enginePatternSpec(L, pattern);
    if (!spec) return false;
    const loc = locOf(pattern);
    const temps = spec.binds.map((_, i) => `__${i}`);
    const body =
      `"use strict";` +
      (temps.length > 0 ? `var ${temps.join(",")};` : "") +
      `(${spec.text} = v);return [${temps.join(",")}];`;
    // Compiled-scope defaults (enginePatternSpec's extras) enter the
    // synthesized function as additional parameters __d0..__dn, their
    // values evaluated here and marshaled across.
    const paramNames = ["v", ...spec.extras.map((_, i) => `__d${i}`)];
    const helper: IrExpr = {
      kind: "jsOp",
      op: "construct",
      args: [
        { kind: "jsOp", op: "globalGet", name: "Function", args: [], type: JSVAL, loc },
        ...paramNames.map((p): IrExpr => ({ kind: "jsMarshal", value: { kind: "strLit", value: p, type: STRING, loc }, type: JSVAL, loc })),
        { kind: "jsMarshal", value: { kind: "strLit", value: body, type: STRING, loc }, type: JSVAL, loc },
      ],
      type: JSVAL,
      loc,
    };
    const extraArgs = spec.extras.map((e) => L.jsvalIn(L.lowerExpr(e), e));
    const run: IrExpr = { kind: "jsOp", op: "callFn", args: [helper, srcRef(), ...extraArgs], type: JSVAL, loc };
    if (spec.binds.length === 0) {
      out.push({ kind: "exprStmt", expr: run, loc });
      return true;
    }
    const res = L.declareHiddenLocal("%dres", JSVAL);
    out.push({ kind: "varDecl", localId: res.id, init: run, loc });
    spec.binds.forEach((name, i) => {
      const bindLoc = locOf(name);
      const read: IrExpr = {
        kind: "jsOp",
        op: "getIdx",
        args: [
          { kind: "varRef", localId: res.id, type: JSVAL, loc: bindLoc },
          { kind: "jsMarshal", value: { kind: "numLit", value: i, type: F64, loc: bindLoc }, type: JSVAL, loc: bindLoc },
        ],
        type: JSVAL,
        loc: bindLoc,
      };
      bindJsvalName(L, name, read, isLet, out);
    });
    return true;
  }

/** Binds one destructured name to its value — the identifier tail of
   * lowerVarDecl (module-global assignment for pre-registered file-scope
   * names, declareLocal otherwise), or a nested pattern through its own
   * hidden temp. */
  /** An island-world ('any'-flavored) checker spelling: bare jsval or an
   * array of jsvals (`(string | object)[]` absorbed by its jsval arm) —
   * the shapes the runtime-world local rule keeps DYN when the value
   * lowered checked-dynamic. */
  export function jsvalFlavoredType(t: IrType): boolean {
    return t.kind === "jsval" || (t.kind === "array" && t.elem.kind === "jsval");
  }

  export function bindPatternTarget(L: Lowerer, name: ts.BindingName,
    read: IrExpr,
    isLet: boolean,
    out: IrStmt[],): void {
    const value = ts.isIdentifier(name) ? phantomRead(L, read, () => L.mapTypeOf(L.typeOf(name))) : read;
    const loc = value.loc;
    if (ts.isIdentifier(name)) {
      // S125 / (K): a for-of loop binding or a `const` pattern's name on
      // the dynamic arm holds the dynamic element itself.
      if (bindArmName(L, name, value, isLet, out)) return;
      const symbol = L.checker.getSymbolAtLocation(name);
      const g = symbol ? L.globalsBySymbol.get(symbol) : undefined;
      if (g) {
        out.push({ kind: "assign", localId: g.id, value: L.coerceInto(name, value, g.type), loc });
        return;
      }
      // A `var`-declared pattern name assigns its function-scoped hoisted
      // slot — `var [a, b] = pair` writes the same bindings a plain
      // `var a = pair[0]` would (hoistVarBinding merges redeclarations).
      // VariableDeclaration hosts only: parameter patterns (also routed
      // here by declareParams) carry no block-scope flag either, but their
      // bindings are the parameters' own.
      if (symbol && hostIsVar(name)) {
        const hoisted = hoistVarBinding(L, symbol, name);
        out.push({ kind: "assign", localId: hoisted.id, value: L.coerceInto(name, value, hoisted.type), loc });
        return;
      }
      // The runtime-world local rule, dyn side (383(d)'s dispatch stance):
      // a pattern binding whose VALUE lowered checked-dynamic stays dyn
      // where the checker spells an island-world type (`function f({
      // plugins = [] } = {})` over a JSDoc '(string | object)[]=' member —
      // the read is a dyn keyed read whose members may be wrapped island
      // values) or a type with no mapping at all (the varDecl rule's
      // unmappable-declared-type stance, `string | object` bindings
      // included). Marshaling here would fence or deep-copy; the value's
      // world is the honest dispatch.
      const dynStays =
        value.type.kind === "dyn" &&
        (() => {
          const mapped = L.mapTypeOf(L.typeOf(name));
          return mapped === null || (L.dynamic && jsvalFlavoredType(mapped));
        })();
      const type = dynStays ? DYN : L.irTypeOf(name);
      if (type.kind === "void") L.badType(name, L.typeOf(name));
      const coerced = L.coerceInto(name, value, type);
      const local = L.declareLocal(name, name.text, type, isLet);
      out.push({ kind: "varDecl", localId: local.id, init: coerced, loc });
      return;
    }
    const tmp = L.declareHiddenLocal("%destr", value.type);
    out.push({ kind: "varDecl", localId: tmp.id, init: value, loc });
    L.lowerBindingPattern(
      name,
      () => ({ kind: "varRef", localId: tmp.id, type: value.type, loc }),
      value.type,
      isLet,
      out,
    );
  }

/** One destructuring-assignment pattern the island can run: empty object/
   * array patterns and flat identifier targets — shorthand `{ x }`,
   * renamed `{ a: x }`, FOLDED computed keys `{ [k]: x }` (2105's
   * static-fold rule: a pure key expression whose checker type spells one
   * property name — skipping its evaluation is exact), array elements
   * `[x, y]`. Answers the source FIELD key (object patterns) and the
   * target identifier per binding, in pattern order; null for any other
   * pattern form (defaults, rest, nesting, holes, non-identifier targets,
   * runtime-valued keys — the existing fences own those). */
  function islandRunnablePattern(
    L: Lowerer,
    pattern: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression,
  ): { kind: "object" | "array"; binds: { field: string | number; target: ts.Identifier; shorthand: ts.ShorthandPropertyAssignment | null }[] } | null {
    if (ts.isObjectLiteralExpression(pattern)) {
      const binds: { field: string | number; target: ts.Identifier; shorthand: ts.ShorthandPropertyAssignment | null }[] = [];
      for (const prop of pattern.properties) {
        if (ts.isShorthandPropertyAssignment(prop)) {
          if (prop.objectAssignmentInitializer) return null;
          // 7 types the shorthand's name as PropertyName; the grammar
          // allows nothing but an Identifier there (lowerShorthandValue).
          const name = prop.name as ts.Identifier;
          binds.push({ field: name.text, target: name, shorthand: prop });
        } else if (
          ts.isPropertyAssignment(prop) &&
          ts.isIdentifier(prop.name) &&
          ts.isIdentifier(prop.initializer)
        ) {
          binds.push({ field: prop.name.text, target: prop.initializer, shorthand: null });
        } else if (
          ts.isPropertyAssignment(prop) &&
          ts.isComputedPropertyName(prop.name) &&
          ts.isIdentifier(prop.initializer)
        ) {
          const key = L.foldedStringKeyOf(prop.name.expression);
          if (key === null || unprovenName(L, prop.name, key)) return null; // a run-time key: the general path
          binds.push({ field: key, target: prop.initializer, shorthand: null });
        } else {
          return null;
        }
      }
      return { kind: "object", binds };
    }
    const binds: { field: string | number; target: ts.Identifier; shorthand: null }[] = [];
    for (let i = 0; i < pattern.elements.length; i++) {
      const el = pattern.elements[i]!;
      if (!ts.isIdentifier(el)) return null; // holes, spreads, nesting
      binds.push({ field: i, target: el, shorthand: null });
    }
    return { kind: "array", binds };
  }

/** `({} = {x, y} = a);` — destructuring assignment (chains included) from
   * an ISLAND source, statement position (--dynamic). The ENGINE runs each
   * pattern over the source value — a synthesized
   * `new Function("v", "\"use strict\"; var __0…; (<pattern> = v); return [__0…]")`
   * — so the coercions are JS-exact: object patterns RequireObjectCoercible
   * (destructuring undefined throws Node's TypeError), array patterns run
   * the real iterator protocol (empty patterns get-and-close). The
   * extracted values come back as an engine array and assign the compiled
   * targets in pattern order, inner assignment first (JS's right-
   * associativity). Null when the innermost source is not jsval-typed or
   * any pattern is outside the island-runnable set — the existing
   * record-source path and fences own those. */
  export function lowerJsvalDestructuringChain(L: Lowerer, expr: ts.BinaryExpression): IrStmt | null {
    if (!L.dynamic) return null;
    const strip = (e: ts.Expression): ts.Expression => {
      while (ts.isParenthesizedExpression(e)) e = e.expression;
      return e;
    };
    const patterns: (ts.ObjectLiteralExpression | ts.ArrayLiteralExpression)[] = [];
    let node: ts.Expression = expr;
    for (;;) {
      const s = strip(node);
      if (
        ts.isBinaryExpression(s) &&
        s.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (ts.isObjectLiteralExpression(strip(s.left)) || ts.isArrayLiteralExpression(strip(s.left)))
      ) {
        patterns.push(strip(s.left) as ts.ObjectLiteralExpression | ts.ArrayLiteralExpression);
        node = s.right;
      } else {
        break;
      }
    }
    if (patterns.length === 0) return null;
    // Two cases take the general assignment lowering (destructuring-assign.ts),
    // whose island arm throws V8's own TypeError text: a single pattern over a
    // plain variable (corpus 2074), and, where `any` is the checked-dynamic
    // value, object patterns whose text is known for this source (a call, a
    // member, a chain of patterns). The synthesized pattern's error would name
    // its parameter `v`. The rest ride the engine here (corpus 2054).
    const source0 = strip(node);
    if (patterns.length === 1 && ts.isIdentifier(source0)) return null;
    const inner = patterns[patterns.length - 1]!;
    if (
      L.sharedDynamic && !L.engine && patterns.every((p) => ts.isObjectLiteralExpression(p)) &&
      nullishPatternText(inner as ts.ObjectLiteralExpression, renderDestrSource(source0)) !== null
    ) return null;
    const shapes: NonNullable<ReturnType<typeof islandRunnablePattern>>[] = [];
    for (const p of patterns) {
      const s = islandRunnablePattern(L, p);
      if (!s) return null;
      shapes.push(s);
    }
    // Checker-type gate BEFORE lowering the source (a declined claim must
    // not leave a discarded lowering behind): only island sources ride
    // the engine; record/array sources keep their existing paths.
    if (L.mapTypeOf(L.typeOf(node))?.kind !== "jsval") return null;
    const source = L.lowerExpr(node);
    if (source.type.kind !== "jsval") return null;
    const loc = locOf(expr);
    const tmp = L.declareHiddenLocal("%dsrc", JSVAL);
    const out: IrStmt[] = [{ kind: "varDecl", localId: tmp.id, init: source, loc }];
    const srcRef = (): IrExpr => ({ kind: "varRef", localId: tmp.id, type: JSVAL, loc });
    // Inner pattern first: `A = B = v` runs B's destructure before A's.
    for (let p = patterns.length - 1; p >= 0; p--) {
      const shape = shapes[p]!;
      const temps = shape.binds.map((_, i) => `__${i}`);
      const patternSrc =
        shape.kind === "object"
          ? `({${shape.binds.map((b, i) => `[${JSON.stringify(String(b.field))}]: __${i}`).join(",")}} = v)`
          : `([${temps.join(",")}] = v)`;
      const body =
        `"use strict";` +
        (temps.length > 0 ? `var ${temps.join(",")};` : "") +
        `${patternSrc};return [${temps.join(",")}];`;
      const helper: IrExpr = {
        kind: "jsOp",
        op: "construct",
        args: [
          { kind: "jsOp", op: "globalGet", name: "Function", args: [], type: JSVAL, loc },
          { kind: "jsMarshal", value: { kind: "strLit", value: "v", type: STRING, loc }, type: JSVAL, loc },
          { kind: "jsMarshal", value: { kind: "strLit", value: body, type: STRING, loc }, type: JSVAL, loc },
        ],
        type: JSVAL,
        loc,
      };
      const run: IrExpr = { kind: "jsOp", op: "callFn", args: [helper, srcRef()], type: JSVAL, loc };
      if (shape.binds.length === 0) {
        out.push({ kind: "exprStmt", expr: run, loc });
        continue;
      }
      const res = L.declareHiddenLocal("%dres", JSVAL);
      out.push({ kind: "varDecl", localId: res.id, init: run, loc });
      shape.binds.forEach((b, i) => {
        // Shorthand names resolve to the PROPERTY symbol at their
        // location; the VALUE symbol comes from the checker's shorthand
        // query (lowerDestructuringAssign's rule).
        let target: { id: string; type: IrType } | null;
        if (b.shorthand) {
          const valueSymbol = L.checker.getShorthandAssignmentValueSymbol(b.shorthand) ?? null;
          const local = valueSymbol ? L.resolveKey(valueSymbol, b.target) : null;
          const g = valueSymbol ? L.globalsBySymbol.get(valueSymbol) : undefined;
          target = local ? { id: local.id, type: local.type } : g ? { id: g.id, type: g.type } : null;
        } else {
          target = L.resolveWritable(b.target);
        }
        if (!target) {
          L.rejectUnresolved(b.target, `assignment to '${b.target.text}' (not a writable local or module global)`);
        }
        const read: IrExpr = {
          kind: "jsOp",
          op: "getIdx",
          args: [
            { kind: "varRef", localId: res.id, type: JSVAL, loc },
            { kind: "jsMarshal", value: { kind: "numLit", value: i, type: F64, loc }, type: JSVAL, loc },
          ],
          type: JSVAL,
          loc,
        };
        out.push({
          kind: "assign",
          localId: target.id,
          value: L.coerceInto(b.target, read, target.type),
          loc,
        });
      });
    }
    return { kind: "block", body: out, loc };
  }
