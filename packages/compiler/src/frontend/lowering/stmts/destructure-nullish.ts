/* Destructuring a null or undefined source: Node's TypeError texts
 * (v24.18.1, measured) and the checks that throw them, for declarations,
 * assignments and parameters.
 *
 * V8 names what its code was doing when it met the nullish value, so the
 * text depends on the pattern's FIRST element alone:
 *   - none, a rest, or a computed key (`{}`, `{ ...r }`, `{ [k]: a }`):
 *     "Cannot destructure 'SRC' as it is null.";
 *   - a key: "Cannot destructure property 'KEY' of 'SRC' as it is null.";
 *   - a key with a default, or one assigned to a member (`{ a: o.p }`):
 *     "Cannot read properties of null (reading 'KEY')";
 *   - a key whose defaulted target is an object pattern (`{ a: { b } = D }`):
 *     the second form, SRC being the default D.
 * SRC is the source expression as V8's CallPrinter spells it
 * (renderDestrSource). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, IrExpr, IrStmt, IrType, STRING, SrcLoc, typeKey } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { asDynOperand } from "../exprs/unary.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";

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

/** A source expression as V8 spells it in these messages: an identifier,
 * `this`, a property-access chain of those, a call of one (`f(...)`), a
 * conditional; null for anything else (the caller keeps a fence). */
export function renderDestrSource(e: ts.Expression): string | null {
  const render = renderDestrSource;
    // `!` and `as` erase before V8 ever sees the source
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) return render(e.expression);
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

/** A pattern's default as V8 spells it where it stands for the source (the
 * header's last form); null where its spelling is not reproduced. */
function renderDestrDefault(e: ts.Expression): string | null {
  if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) return renderDestrDefault(e.expression);
  if (ts.isNumericLiteral(e)) return String(Number(e.text));
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return `"${e.text}"`;
  if (e.kind === ts.SyntaxKind.TrueKeyword) return "true";
  if (e.kind === ts.SyntaxKind.FalseKeyword) return "false";
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand)) return String(-Number(e.operand.text));
  if (ts.isFunctionExpression(e) || ts.isArrowFunction(e) || ts.isClassExpression(e) || ts.isNewExpression(e)) return "(intermediate value)";
  if (ts.isObjectLiteralExpression(e)) return `{${"(intermediate value)".repeat(e.properties.length)}}`;
  if (ts.isArrayLiteralExpression(e)) {
    const parts = e.elements.map((x) => (ts.isOmittedExpression(x) ? "(intermediate value)" : ts.isSpreadElement(x) ? null : renderDestrDefault(x)));
    return parts.includes(null) ? null : `[${parts.join(",")}]`;
  }
  return renderDestrSource(e);
}

/** What these messages ask of a pattern's first element. */
type FirstElement =
  | { kind: "whole" }
  | { kind: "key"; key: string; member: boolean; dflt: ts.Expression | null; intoObject: boolean };

/** A written key's property name; null for a spelling not handled. */
function writtenKey(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  if (ts.isNumericLiteral(name)) return String(Number(name.text));
  return null;
}

function firstElementOf(pat: ts.ObjectBindingPattern | ts.ObjectLiteralExpression): FirstElement | null {
  if (ts.isObjectBindingPattern(pat)) {
    const first = pat.elements[0];
    if (first === undefined || first.dotDotDotToken !== undefined) return { kind: "whole" };
    const name = first.propertyName ?? first.name;
    if (name === undefined || ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) return null;
    if (ts.isComputedPropertyName(name)) return { kind: "whole" };
    const key = writtenKey(name);
    if (key === null) return null;
    return { kind: "key", key, member: false, dflt: first.initializer ?? null, intoObject: first.name !== undefined && ts.isObjectBindingPattern(first.name) };
  }
  const first = pat.properties[0];
  if (first === undefined || ts.isSpreadAssignment(first)) return { kind: "whole" };
  if (ts.isShorthandPropertyAssignment(first)) {
    return { kind: "key", key: (first.name as ts.Identifier).text, member: false, dflt: first.objectAssignmentInitializer ?? null, intoObject: false };
  }
  if (!ts.isPropertyAssignment(first)) return null;
  if (ts.isComputedPropertyName(first.name)) return { kind: "whole" };
  const key = writtenKey(first.name);
  if (key === null) return null;
  // `{ a: t = 1 }`: the renamed target with a default parses as `t = 1`.
  let target: ts.Expression = first.initializer;
  let dflt: ts.Expression | null = null;
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    dflt = target.right;
    target = target.left;
  }
  while (ts.isParenthesizedExpression(target) || ts.isNonNullExpression(target) || ts.isAsExpression(target)) target = target.expression;
  return {
    kind: "key",
    key,
    member: ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target),
    dflt,
    intoObject: ts.isObjectLiteralExpression(target),
  };
}

/** The message around its "null"/"undefined": `head` + unit + `tail`. */
export interface NullishText {
  head: string;
  tail: string;
}

/** The text for an object pattern over a nullish source V8 spells `src`
 * (null: not spelled here, which only some forms need). Null where the
 * text is not known. */
export function nullishPatternText(pat: ts.ObjectBindingPattern | ts.ObjectLiteralExpression, src: string | null): NullishText | null {
  const first = firstElementOf(pat);
  if (first === null) return null;
  const ofSource = (what: string, of: string | null): NullishText | null => (of === null ? null : { head: `Cannot destructure ${what}'${of}' as it is `, tail: "." });
  if (first.kind === "whole") return ofSource("", src);
  if (first.dflt !== null && first.intoObject) return ofSource(`property '${first.key}' of `, renderDestrDefault(first.dflt));
  if (first.dflt !== null || first.member) return { head: "Cannot read properties of ", tail: ` (reading '${first.key}')` };
  return ofSource(`property '${first.key}' of `, src);
}

/** nullishPatternText with its unit in place. */
export function destructurePatternMessage(pat: ts.ObjectBindingPattern | ts.ObjectLiteralExpression, src: string | null, unit: "undefined" | "null"): string | null {
  const text = nullishPatternText(pat, src);
  return text === null ? null : `${text.head}${unit}${text.tail}`;
}

/** The text for a declaration over a nullish source (an array pattern's is
 * "o is not iterable"). */
export function destructureNullishMessage(decl: ts.VariableDeclaration, unit: "undefined" | "null"): string | null {
  const init = decl.initializer;
  if (init === undefined) return null;
  const pat = decl.name;
  if (ts.isArrayBindingPattern(pat)) {
    let e: ts.Expression = init;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    return ts.isIdentifier(e) ? `${e.text} is not iterable` : null;
  }
  if (!ts.isObjectBindingPattern(pat)) return null;
  return destructurePatternMessage(pat, renderDestrSource(init), unit);
}

/** How V8 spells a parameter's source in paramPatternGuards' texts: the
 * argument by its value, or, where the whole pattern has a default, the
 * conditional that picks between them. */
export const PARAM_SOURCE = { undefined: "undefined", null: "object null" };
export const DEFAULTED_PARAM_SOURCE = {
  undefined: "(intermediate value)(intermediate value)(intermediate value)",
  null: "(intermediate value)(intermediate value)(intermediate value)",
};

/** GH #86 review: an object-pattern PARAMETER over a nullish argument
 * throws V8's destructuring TypeError in the prologue, before any member
 * read. */
export function paramPatternGuards(pattern: ts.ObjectBindingPattern, srcRef: () => IrExpr, srcType: IrType, out: IrStmt[], spelled: { undefined: string; null: string }): void {
  const loc = locOf(pattern);
  const thrower = (msg: string): IrStmt[] => [{
    kind: "throw",
    value: { kind: "libCall", fn: "error.new", args: [{ kind: "strLit", value: msg, type: STRING, loc }], type: { kind: "object", className: "%TypeError" }, loc },
    loc,
  }];
  const u = destructurePatternMessage(pattern, spelled.undefined, "undefined");
  if (srcType.kind === "dyn" || srcType.kind === "jsval") {
    const n = destructurePatternMessage(pattern, spelled.null, "null");
    if (u === null || n === null) return;
    out.push({ kind: "if", cond: { kind: "dynTest", test: "undefined", value: asDynOperand(srcRef()), type: BOOL, loc }, then: thrower(u), else_: null, loc });
    out.push({ kind: "if", cond: { kind: "dynTest", test: "null", value: asDynOperand(srcRef()), type: BOOL, loc }, then: thrower(n), else_: null, loc });
    return;
  }
  if ((srcType.kind === "record" || srcType.kind === "object" || srcType.kind === "union") && mayHoldSlotUndef(srcRef()) && u !== null) {
    out.push({ kind: "if", cond: { kind: "isUndef", operand: srcRef(), type: BOOL, loc }, then: thrower(u), else_: null, loc });
  }
}
