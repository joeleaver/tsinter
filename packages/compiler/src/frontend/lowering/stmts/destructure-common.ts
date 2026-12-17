/* Helpers shared by destructuring declarations and assignments: the
 * undefined/null source checks and Node's TypeError messages, parameter
 * pattern guards, pattern key names and static string sources. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, IrExpr, IrStmt, IrType, STRING, SrcLoc, typeKey } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { asDynOperand } from "../exprs/unary.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";

/** GH #86 review: V8's TypeError text for destructuring a nullish value
 * (Node v24.18.1, measured): `const { a } = o` → "Cannot destructure
 * property 'a' of 'o' as it is undefined.", an empty / rest-first /
 * computed-first pattern → "Cannot destructure 'o' as it is undefined.",
 * a first element with a default → "Cannot read properties of undefined
 * (reading 'a')", `const [a] = o` → "o is not iterable". The source
 * expression renders as V8's CallPrinter does for the shapes handled here
 * — an identifier, `this`, a property-access chain of those, and a call
 * of one (`f(...)`); null for anything else (the caller keeps the fence). */
/** Unit U (SEMANTICS.md S119): `isUndef(read)` → V8's destructuring
 * TypeError `msg`, or a named fence where its text is not known here. */
export function undefDestrCheck(read: IrExpr, msg: string | null, loc: SrcLoc): IrStmt {
  return {
    kind: "if",
    cond: { kind: "isUndef", operand: read, type: BOOL, loc },
    then: [msg !== null
      ? { kind: "throw", value: { kind: "libCall", fn: "error.new", args: [{ kind: "strLit", value: msg, type: STRING, loc }], type: { kind: "object", className: "%TypeError" }, loc }, loc }
      : { kind: "runtimeFence", code: "SC1031", message: "destructuring a value holding undefined (Node throws a catchable TypeError naming the source, which this tier does not spell here — SEMANTICS.md S119 (a))", loc }],
    else_: null,
    loc,
  };
}

/** undefDestrCheck in expression position (a destructuring assignment is
 * an expression): an interned helper over the source. */
export function undefDestrGuard(L: Lowerer, init: IrExpr, msg: string | null, loc: SrcLoc): IrExpr {
  const t = init.type;
  const key = `undefdestr:${typeKey(t)}:${msg ?? "\0"}`;
  let name = L.retagHelpers.get(key);
  if (!name) {
    name = `%undef.recv.${L.retagHelpers.size}`;
    L.retagHelpers.set(key, name);
    const x: IrExpr = { kind: "varRef", localId: "x.0", type: t, loc };
    L.liftedFns.push({
      name,
      params: [{ localId: "x.0", name: "x", type: t }],
      returnType: t,
      locals: [{ id: "x.0", name: "x", type: t, mutable: false }],
      body: [undefDestrCheck(x, msg, loc), { kind: "return", value: x, loc }],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [init], type: t, loc };
}

export function renderDestrSource(e: ts.Expression): string | null {
  const render = renderDestrSource;
    // `!` and `as` erase before V8 ever sees the source
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e)) return render(e.expression);
    if (ts.isConditionalExpression(e)) return "(intermediate value)(intermediate value)(intermediate value)";
    if (ts.isIdentifier(e)) return e.text;
    if (e.kind === ts.SyntaxKind.ThisKeyword) return "this";
    if (e.kind === ts.SyntaxKind.NullKeyword) return "null";
    if (ts.isPropertyAccessExpression(e) && !e.questionDotToken && ts.isIdentifier(e.name)) {
      const base = render(e.expression);
      return base === null || base.endsWith("(...)") ? null : `${base}.${e.name.text}`;
    }
    // V8 prints a string-literal element access as a member: o["p"] is o.p
    if (ts.isElementAccessExpression(e) && !e.questionDotToken && ts.isStringLiteral(e.argumentExpression)) {
      const base = render(e.expression);
      return base === null || base.endsWith("(...)") ? null : `${base}.${e.argumentExpression.text}`;
    }
    // ...and any other key as it is spelled: o[0], o[k]
    if (ts.isElementAccessExpression(e) && !e.questionDotToken && (ts.isNumericLiteral(e.argumentExpression) || ts.isIdentifier(e.argumentExpression))) {
      const base = render(e.expression);
      return base === null || base.endsWith("(...)") ? null : `${base}[${e.argumentExpression.getText()}]`;
    }
    if (ts.isCallExpression(e) && !e.questionDotToken) {
      const callee = render(e.expression);
      return callee === null || callee.endsWith("(...)") ? null : `${callee}(...)`;
    }
    return null;
}

export function destructureNullishMessage(decl: ts.VariableDeclaration, unit: "undefined" | "null"): string | null {
  const render = renderDestrSource;
  const init = decl.initializer;
  if (init === undefined) return null;
  const pat = decl.name;
  if (ts.isArrayBindingPattern(pat)) {
    let e: ts.Expression = init;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    return ts.isIdentifier(e) ? `${e.text} is not iterable` : null;
  }
  if (!ts.isObjectBindingPattern(pat)) return null;
  const src = render(init);
  if (src === null) return null;
  return destructurePatternMessage(pat, src, unit);
}

/** The text for an object pattern over a nullish source V8 spells `src`. */
export function destructurePatternMessage(pat: ts.ObjectBindingPattern, src: string, unit: "undefined" | "null"): string | null {
  const first = pat.elements[0];
  if (first === undefined || first.dotDotDotToken !== undefined) return `Cannot destructure '${src}' as it is ${unit}.`;
  const keyNode = first.propertyName ?? first.name;
  if (keyNode === undefined) return null;
  let key: string | null = null;
  if (ts.isIdentifier(keyNode)) key = keyNode.text;
  else if (ts.isStringLiteral(keyNode)) key = keyNode.text;
  else if (ts.isComputedPropertyName(keyNode)) return `Cannot destructure '${src}' as it is ${unit}.`;
  if (key === null) return null;
  if (first.initializer !== undefined) return `Cannot read properties of ${unit} (reading '${key}')`;
  return `Cannot destructure property '${key}' of '${src}' as it is ${unit}.`;
}

/** GH #86 review: an object-pattern PARAMETER over a nullish argument
 * throws V8's destructuring TypeError in the prologue, before any member
 * read — V8 spells the source by value there: 'undefined', 'object null'. */
export function paramPatternGuards(pattern: ts.ObjectBindingPattern, srcRef: () => IrExpr, srcType: IrType, out: IrStmt[]): void {
  const loc = locOf(pattern);
  const thrower = (msg: string): IrStmt[] => [{
    kind: "throw",
    value: { kind: "libCall", fn: "error.new", args: [{ kind: "strLit", value: msg, type: STRING, loc }], type: { kind: "object", className: "%TypeError" }, loc },
    loc,
  }];
  if (srcType.kind === "dyn" || srcType.kind === "jsval") {
    const u = destructurePatternMessage(pattern, "undefined", "undefined");
    const n = destructurePatternMessage(pattern, "object null", "null");
    if (u === null || n === null) return;
    out.push({ kind: "if", cond: { kind: "dynTest", test: "undefined", value: asDynOperand(srcRef()), type: BOOL, loc }, then: thrower(u), else_: null, loc });
    out.push({ kind: "if", cond: { kind: "dynTest", test: "null", value: asDynOperand(srcRef()), type: BOOL, loc }, then: thrower(n), else_: null, loc });
    return;
  }
  if ((srcType.kind === "record" || srcType.kind === "object") && mayHoldSlotUndef(srcRef())) {
    const u = destructurePatternMessage(pattern, "undefined", "undefined");
    if (u !== null) out.push({ kind: "if", cond: { kind: "isUndef", operand: srcRef(), type: BOOL, loc }, then: thrower(u), else_: null, loc });
  }
}

/** The type a pattern element binds at — the checker's type of the bound
   * identifier, or of the nested pattern itself (its implied type). Null
   * when the type has no static mapping (the caller fences). */
  export function patternBindingType(L: Lowerer, name: ts.BindingName): IrType | null {
    return L.mapTypeOf(L.typeOf(name));
  }

/** The STATIC property name of a destructuring key: identifiers spell
   * themselves, string/numeric-literal keys and COMPUTED keys fold through
   * foldedStringKeyOf — pure single-name expressions only (`{ [k]: v }`
   * where k's checker type spells one property name; tsc late-bound the
   * source's field under exactly that name, and pure keys make skipping
   * the evaluation exact). Null for runtime-valued keys — the callers
   * fence, or route island sources to the engine pattern. */
  export function patternKeyNameOf(L: Lowerer, prop: ts.PropertyName): string | null {
    if (ts.isIdentifier(prop) || ts.isPrivateIdentifier(prop)) return prop.text;
    if (ts.isComputedPropertyName(prop)) return L.foldedStringKeyOf(prop.expression);
    // A numeric-literal key spells JS's canonical ToPropertyKey form
    // directly (`{ 2: x }` names the field "2") — a pattern position is
    // not an expression, so the checker-type fold below does not apply.
    if (ts.isNumericLiteral(prop)) return String(Number(prop.text));
    if (ts.isStringLiteral(prop) || ts.isNoSubstitutionTemplateLiteral(prop)) {
      return L.foldedStringKeyOf(prop);
    }
    return null;
  }

/** True when the CHECKER types this expression as a string in every arm
   * (unions of string-likes included). The IR carries builtin IDENTITY
   * TOKENS as strings too (`globalThis.crypto` taken as a value in a JS
   * file, or a local that adopted such a value's carrier type), and those
   * must never reach the string-source destructuring lowerings — the
   * callers fence with the checker's own type name instead. */
  export function checkerStringSource(L: Lowerer, e: ts.Expression): boolean {
    const stringLike = (t: ts.Type): boolean => {
      if ((t.flags & ts.TypeFlags.StringLike) !== 0) return true;
      if (t.isUnionType()) return t.getTypes().every(stringLike);
      return false;
    };
    return stringLike(L.typeOf(e));
  }

/** True when a pattern over a STRING source lowers statically whole —
   * every element a form the chars-array/wrapper-read desugars carry.
   * Array patterns take positions, holes, defaults, rest (a nested rest
   * pattern must be an ARRAY pattern — it destructures the packed
   * string[]), and nested patterns, whose elements are single code
   * points and recurse through this same test. Object patterns take
   * `length` bindings — shorthand, renamed, or (dead-)defaulted.
   * Anything else — wrapper methods, computed keys, rest over the
   * wrapper — keeps the engine gate (--dynamic runs the real pattern;
   * a static build reports the dynamic-family choice). */
  export function staticStringPattern(L: Lowerer, pattern: ts.ArrayBindingPattern | ts.ObjectBindingPattern): boolean {
    if (ts.isArrayBindingPattern(pattern)) {
      return pattern.elements.every((el) => {
        if (ts.isOmittedExpression(el) || el.name === undefined) return true;
        if (el.dotDotDotToken) {
          // The rest binds string[]: identifier targets and nested ARRAY
          // patterns ride the array machinery; an object pattern over the
          // packed array keeps its fence.
          return ts.isIdentifier(el.name) || ts.isArrayBindingPattern(el.name);
        }
        if (ts.isIdentifier(el.name)) return true;
        return staticStringPattern(L, el.name);
      });
    }
    return pattern.elements.every((el) => {
      if (el.name === undefined) return true;
      if (el.dotDotDotToken || !ts.isIdentifier(el.name)) return false;
      const prop = el.propertyName ?? el.name;
      const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
        ? patternKeyNameOf(L, prop as ts.PropertyName)
        : null;
      return propName === "length";
    });
  }

/** The fences the island's element-wise object path shares: no rest
   * (surplus packing over a handle) and no defaults (an engine undefined
   * test) — the static positions now take both through their own
   * machinery above. */
  export function checkBindingElement(L: Lowerer, el: ts.BindingElement, allowDefault = false): void {
    if (el.dotDotDotToken) {
      L.unsupported("SC1031", el, "rest elements in destructuring patterns over island sources");
    }
    if (el.initializer && !allowDefault) {
      L.unsupported("SC1031", el, "defaults in destructuring positions over island sources");
    }
  }
