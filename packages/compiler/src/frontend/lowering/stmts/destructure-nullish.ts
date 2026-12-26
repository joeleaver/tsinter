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
import { v8Source } from "../calls/call-printer.js";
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

/** The same for a pattern inside another that begins with its rest
 * (`{ s: { ...r } }`): no member read before the rest throws. V8's text names
 * neither the key nor the source here, only the default a missing one took.
 *
 * Not where a throw would do something else than in Node, and the program may
 * be right without it (SEMANTICS.md S119):
 * - in a generator's parameters. They are bound at the first `next()` here and
 *   at the call in Node: a throw would miss the `try` around the call, and
 *   come for a generator nobody runs;
 * - in the head of a loop over a generator. A throw does not close the
 *   generator here (S040), a `break` in the body does. */
export function nestedRestCheck(pattern: ts.ObjectBindingPattern, read: IrExpr, out: IrStmt[]): void {
  const parent = pattern.parent;
  if (!ts.isBindingElement(parent) || !mayHoldSlotUndef(read) || throwsElsewhere(parent)) return;
  const dflt = parent.initializer === undefined ? null : renderDestrSource(parent.initializer);
  out.push(undefDestrCheck(read, dflt === null ? "Cannot read properties of undefined" : `Cannot destructure '${dflt}' as it is undefined.`, locOf(pattern)));
}

/** The loop over a generator whose head is being lowered. */
const generatorLoops = new Set<ts.Node>();

/** Runs `bind`, which lowers the head of `loop`, a loop over a generator. */
export function inGeneratorLoopHead<T>(loop: ts.ForOfStatement, bind: () => T): T {
  generatorLoops.add(loop);
  try {
    return bind();
  } finally {
    generatorLoops.delete(loop);
  }
}

function throwsElsewhere(element: ts.BindingElement): boolean {
  let at: ts.Node = element;
  while (ts.isBindingElement(at) || ts.isObjectBindingPattern(at) || ts.isArrayBindingPattern(at)) at = at.parent;
  if (ts.isParameter(at)) return (at.parent as ts.FunctionLikeDeclaration).asteriskToken !== undefined;
  // (declaration, its list, the loop)
  return ts.isVariableDeclaration(at) && generatorLoops.has(at.parent.parent);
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

/** A source expression as V8 spells it in these messages (v8Source:
 * CallPrinter's printing, "(intermediate value)" for an optional chain,
 * three of them for a conditional); null for a shape it does not print
 * (the caller stops by name). A pattern's default, where it stands for the
 * source (the header's last form), prints the same way (`= 5` reads `5`,
 * `= {}` reads `{}`, `= () => 1` reads "(intermediate value)"). */
export function renderDestrSource(e: ts.Expression): string | null {
  return v8Source(e);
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
  if (first.dflt !== null && first.intoObject) return ofSource(`property '${first.key}' of `, renderDestrSource(first.dflt));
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
