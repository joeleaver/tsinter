/* Function names Node's way: the `name` a definition gives a function
 * (syntacticFnName, esDefinedFuncNameOf, a let/var binding's name for the
 * anonymous functions written to it), and the best-effort name of a value
 * boxed into a dyn slot (jsFuncNameOf, esFuncNameOf, withEsFnName). */
import * as ts from "../ts7/adapter.js";
import type { IrExpr } from "../../ir/nodes.js";
import { boxFactsOf } from "./fn-box-facts.js";
import type { Lowerer } from "./lowerer.js";

/** Parentheses and the TypeScript-only wrappers Node never sees (`as`,
 * `<T>x`, `satisfies`, `!`): the expression Node evaluates. */
function stripTsWrappers(node: ts.Node): ts.Node {
  let n: ts.Node = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isTypeAssertion(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
  return n;
}

/** Where an anonymous function (or class) written at `node` takes its name
 * from — the positions ECMA-262 evaluates by NamedEvaluation, looked for
 * through parentheses and the TypeScript-only wrappers Node never sees
 * (`let counter = function () {} as Counter`): the initializer of a
 * variable, a parameter or a destructuring element (`{ a: x = fn }` names
 * x, an assignment pattern's target too), an assignment to a plain
 * identifier, an object literal's member (its key), a default export. Null
 * anywhere else: an argument, a comma's or a conditional's operand, a
 * member's or a parenthesized target's assignment. */
export function nameHomeOf(node: ts.Node): { name: string } | { key: ts.PropertyName } | null {
  let child: ts.Node = node;
  let p: ts.Node | undefined = node.parent;
  while (p && (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isTypeAssertion(p) || ts.isSatisfiesExpression(p) || ts.isNonNullExpression(p))) {
    child = p;
    p = p.parent;
  }
  if (p === undefined) return null;
  if (ts.isVariableDeclaration(p) || ts.isBindingElement(p) || ts.isParameter(p)) {
    return p.initializer === child && p.name !== undefined && ts.isIdentifier(p.name) ? { name: p.name.text } : null;
  }
  if (ts.isShorthandPropertyAssignment(p)) return p.objectAssignmentInitializer === child ? { name: (p.name as ts.Identifier).text } : null;
  if (ts.isBinaryExpression(p)) return p.right === child && ts.isIdentifier(p.left) && isValueAssignment(p.operatorToken.kind) ? { name: p.left.text } : null;
  if (ts.isPropertyAssignment(p)) return p.initializer === child ? { key: p.name } : null;
  if (ts.isExportAssignment(p)) return p.expression === child ? { name: "default" } : null;
  return null;
}

/** The best-effort JS `Function.prototype.name` of an expression flowing
 * into a dyn slot (the boxed function kind's inspect/error name):
 * identifier and property reads answer the referenced NAME (a
 * REFERENCE-SITE approximation of JS's creation-site naming — an aliased
 * binding reports the alias; SEMANTICS.md), named function expressions
 * their own name, anonymous function/arrow expressions their
 * NamedEvaluation home (nameHomeOf). Null when nothing names the value
 * (the box stays anonymous). */
export function jsFuncNameOf(node: ts.Node): string | null {
  const n: ts.Node = stripTsWrappers(node);
  if (ts.isIdentifier(n)) return n.text;
  if (ts.isPropertyAccessExpression(n)) return n.name.text;
  if ((ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)) && n.name) return n.name.text;
  if (ts.isFunctionExpression(n) || ts.isArrowFunction(n)) {
    const home = nameHomeOf(n);
    if (home !== null) return "name" in home ? home.name : objLitKeyName(home.key);
  }
  // GH #140: an object-literal member names its function by its KEY (ES
  // SetFunctionName): a method (`{ m() {} }`, async and generator ones
  // included), and a property whose value is an anonymous function or
  // arrow (`{ f: function () {} }`, `{ "q-r": () => 0 }`); a named
  // function expression keeps its own name, an identifier its reference's.
  if (ts.isMethodDeclaration(n) && n.parent && ts.isObjectLiteralExpression(n.parent)) return objLitKeyName(n.name);
  if (ts.isPropertyAssignment(n)) return jsFuncNameOf(n.initializer);
  return null;
}

/** GH #246: the `name` Node gives the function a definition creates,
 * where the syntax alone fixes it: a declaration's or a function
 * expression's own name; an anonymous function or arrow by its
 * NamedEvaluation home (nameHomeOf: a computed key only where `foldKey`
 * proves it one string); an object literal's method by its key. Null
 * elsewhere (an unfolded computed key, an argument, a class member...),
 * where the box keeps its site's rule. */
export function syntacticFnName(n: ts.Node, foldKey?: (e: ts.Expression) => string | null): string | null {
  // a computed key: its value where the program text proves it
  const keyName = (k: ts.PropertyName): string | null =>
    ts.isComputedPropertyName(k) ? (foldKey?.(k.expression) ?? null) : objLitKeyName(k);
  if ((ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)) && n.name) return n.name.text;
  if (ts.isMethodDeclaration(n)) return n.parent && ts.isObjectLiteralExpression(n.parent) ? keyName(n.name) : null;
  if (!ts.isFunctionExpression(n) && !ts.isArrowFunction(n)) return null;
  const home = nameHomeOf(n);
  if (home === null) return null;
  return "name" in home ? home.name : keyName(home.key);
}

/** Is the value of the object literal's `member` a function Node names by
 * the member's key (ECMA-262's NamedEvaluation): an anonymous function or
 * arrow written directly there, or a method? A variable's
 * function, a call's result and a function with a name of its own keep
 * the name they have. */
function takesKeyName(member: ts.ObjectLiteralElementLike): boolean {
  if (ts.isMethodDeclaration(member)) return true;
  if (!ts.isPropertyAssignment(member)) return false;
  const fn = stripTsWrappers(member.initializer);
  return ts.isArrowFunction(fn) || (ts.isFunctionExpression(fn) && !fn.name);
}

type FnBox = IrExpr & { kind: "dynFrom" };

/** The box of the function value `value` is, through the conversions a
 * cast leaves around it (`(() => 1) as unknown` boxes, then crosses to
 * `any` and back): null where there is none or its site named it. */
function unnamedFnBox(value: IrExpr): FnBox | null {
  let e = value;
  while (e.kind === "dynFromJsval" || (e.kind === "jsMarshal" && e.value.type.kind !== "func")) e = e.value;
  return e.kind === "dynFrom" && e.value.type.kind === "func" && e.fnName === undefined ? e : null;
}

/** `value` with the box `box` inside it (unnamedFnBox) replaced. */
function withFnBox(value: IrExpr, box: FnBox, named: FnBox): IrExpr {
  return value === box ? named : { ...value, value: withFnBox((value as { value: IrExpr }).value, box, named) } as IrExpr;
}

/** The run-time key and the value of a computed-key member `{ [k]: v }`,
 * lowered. A function that takes the key as its name (takesKeyName) can
 * only learn it when the program runs: the value's box reads the name from
 * the key, which goes into a hidden local where it is not one already. */
export function namedByKey(L: Lowerer, member: ts.ObjectLiteralElementLike, key: IrExpr, value: IrExpr): { key: IrExpr; value: IrExpr } {
  const box = takesKeyName(member) ? unnamedFnBox(value) : null;
  if (box === null) return { key, value };
  const named = (fnNameKey: IrExpr): IrExpr => withFnBox(value, box, { ...box, fnNameKey });
  if (key.kind === "strLit" || key.kind === "varRef") return { key, value: named(key) };
  const t = L.declareHiddenLocal("%fnkey", key.type);
  const read: IrExpr = { kind: "varRef", localId: t.id, type: key.type, loc: key.loc };
  return {
    key: { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: key, loc: key.loc }], result: read, type: key.type, loc: key.loc },
    value: named(read),
  };
}

/** The value of a computed-key member whose key is compared with `name`
 * before the value evaluates (computed-member.ts): past that stop the key
 * holds `name`, so a function that takes the key's name takes it. */
export function namedByCheckedKey(member: ts.ObjectLiteralElementLike, name: string, value: IrExpr): IrExpr {
  const box = takesKeyName(member) ? unnamedFnBox(value) : null;
  return box === null ? value : withFnBox(value, box, { ...box, fnName: name });
}

/** An object-literal key's string where the source spells it: an
 * identifier, a string literal, or a plain decimal number (its canonical
 * ToString); null for a computed key or another numeric spelling. */
export function objLitKeyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isNumericLiteral(name) && /^(0|[1-9][0-9]*)$/.test(name.text)) return String(Number(name.text));
  return null;
}

/** The function's ES `name` where the source shows it: an identifier read
 * of a `const` (or a function declaration) resolves to the definition —
 * a named function expression's own name, else the binding's
 * NamedEvaluation — which is what Node's determineSpecificType renders
 * ("Received function named"). Anything else falls back to
 * jsFuncNameOf's binding spelling (SEMANTICS.md S020). Used by the
 * checked-dynamic Buffer ladders, whose dyn boxes carry the name only
 * for their error texts. */
export function esFuncNameOf(L: Lowerer, node: ts.Node): string | null {
  const name = spelledFuncNameOf(L, node);
  if (L.borrowed.objects && !L.guessedFnNames) L.guessedFnNames = !isCertainName(L, node, name);
  return name;
}

/** Is `name` certainly the name of the function `node` is: that of its
 * definition, which no write replaces? */
function isCertainName(L: Lowerer, node: ts.Node, name: string | null): boolean {
  let n = node;
  if (ts.isPropertyAssignment(n)) n = n.initializer;
  else if (ts.isShorthandPropertyAssignment(n)) n = n.name;
  const facts = boxFactsOf(L, stripTsWrappers(n));
  return facts !== null && (facts.fnName ?? null) === name;
}

function spelledFuncNameOf(L: Lowerer, node: ts.Node): string | null {
  const n: ts.Node = stripTsWrappers(node);
  if (ts.isIdentifier(n)) {
    const sym = L.resolveValueSymbol(n);
    const d = sym !== null ? L.checker.valueDeclarationOf(sym) : undefined;
    if (d !== undefined && ts.isFunctionDeclaration(d) && d.name) return d.name.text;
    if (
      d !== undefined && ts.isVariableDeclaration(d) && d.initializer !== undefined &&
      ts.isIdentifier(d.name) && (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) !== 0
    ) {
      let init: ts.Node = d.initializer;
      while (ts.isParenthesizedExpression(init)) init = init.expression;
      if (ts.isFunctionExpression(init) && init.name) return init.name.text;
      if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) return d.name.text;
    }
  }
  // GH #140: a member read (`o.h`, `o["q-r"]`) of an object literal's
  // function member answers the member's definition (its key, or a named
  // function expression's own name) — what Node fixed at definition.
  const keyNode = ts.isPropertyAccessExpression(n)
    ? n.name
    : ts.isElementAccessExpression(n) && (ts.isStringLiteral(n.argumentExpression) || ts.isNumericLiteral(n.argumentExpression))
      ? n.argumentExpression
      : null;
  if (keyNode !== null) {
    const sym = L.checker.getSymbolAtLocation(keyNode);
    const d = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (d !== undefined && (ts.isPropertyAssignment(d) || ts.isMethodDeclaration(d)) && d.parent && ts.isObjectLiteralExpression(d.parent)) {
      const own = jsFuncNameOf(d);
      if (own !== null) return own;
    }
  }
  // GH #246: an ARRAY destructuring target without a default (`[e] = [()
  // => 1]`, `const [e] = …`, `for (const [e] of …)`) boxes an element whose
  // name the pattern does not give (an array element's function has none
  // unless defined elsewhere): it names nothing.
  if (isArrayPatternTarget(n)) return null;
  return jsFuncNameOf(n);
}

/** Is `node` an element an ARRAY destructuring pattern writes, with no
 * default value (`[e]`, `[a, e]`, `const [e]`, nested `[[e]]`)? */
function isArrayPatternTarget(node: ts.Node): boolean {
  const n: ts.Node = node;
  const be = ts.isBindingElement(n) ? n : n.parent !== undefined && ts.isBindingElement(n.parent) && n.parent.name === n ? n.parent : undefined;
  if (be !== undefined) return be.initializer === undefined && be.dotDotDotToken === undefined && ts.isArrayBindingPattern(be.parent);
  if (!ts.isIdentifier(n)) return false;
  let top: ts.Node = n;
  while (top.parent !== undefined && ts.isParenthesizedExpression(top.parent)) top = top.parent;
  const arr = top.parent;
  if (arr === undefined || !ts.isArrayLiteralExpression(arr)) return false;
  // the array literal is itself an assignment pattern: the left of `=`, a
  // for-of head, or nested in such a pattern
  let pat: ts.Node = arr;
  for (;;) {
    let up: ts.Node | undefined = pat.parent;
    while (up !== undefined && ts.isParenthesizedExpression(up)) up = up.parent;
    if (up === undefined) return false;
    if (ts.isArrayLiteralExpression(up)) {
      pat = up;
      continue;
    }
    if (ts.isBinaryExpression(up)) return up.operatorToken.kind === ts.SyntaxKind.EqualsToken && (up.left === pat || stripParens(up.left) === pat);
    if (ts.isForOfStatement(up)) return up.initializer === pat || stripParens(up.initializer) === pat;
    return false;
  }
}

function stripParens(e: ts.Node): ts.Node {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

/** `=` and the logical assignments: the operators whose value is the
 * right side's (and which name an anonymous function there by the target). */
function isValueAssignment(k: ts.SyntaxKind): boolean {
  return k === ts.SyntaxKind.EqualsToken || k === ts.SyntaxKind.BarBarEqualsToken ||
    k === ts.SyntaxKind.AmpersandAmpersandEqualsToken || k === ts.SyntaxKind.QuestionQuestionEqualsToken;
}

const anonLetNames = new WeakMap<Lowerer, Map<ts.Symbol, string | null>>();

/** GH #246: a `let`/`var` binding's name, when every FUNCTION ever written
 * to it is an anonymous function or arrow assigned straight to it (its
 * initializer or `x = …`): Node names each such function by the binding at
 * creation, for good, so any function read from it (or from a `const`
 * alias of it) answers that name. Writes of values that are certainly no
 * function (`x = 5`, `x++`) do not matter. Null when a named function
 * expression, another function value, a value of unknown type or a
 * destructuring/for-of write reaches it (S020's GH #140 amendment). */
function anonLetFnName(L: Lowerer, sym: ts.Symbol, d: ts.VariableDeclaration & { name: ts.Identifier }): string | null {
  let memo = anonLetNames.get(L);
  if (memo === undefined) anonLetNames.set(L, (memo = new Map()));
  const hit = memo.get(sym);
  if (hit !== undefined) return hit;
  memo.set(sym, null);
  if ((L.checker.declarationsOf(sym) ?? []).length !== 1) return null;
  const K = ts.SyntaxKind;
  let sawFn = false;
  let ok = true;
  const judge = (v: ts.Expression | undefined): void => {
    if (v === undefined) return;
    const e = stripTsWrappers(v);
    if (ts.isFunctionExpression(e) || ts.isArrowFunction(e)) {
      if (ts.isFunctionExpression(e) && e.name) ok = false;
      else sawFn = true;
      return;
    }
    const t = L.checker.getTypeAtLocation(e);
    if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 || L.checker.getCallSignatures(t).length > 0 ||
      (t.isUnionType() && t.getTypes().some((a: ts.Type) => (a.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 || L.checker.getCallSignatures(a).length > 0))) ok = false;
  };
  judge(d.initializer);
  const name = d.name.text;
  ts.walkPreorder(d.getSourceFile(), (n) => {
    if (!ok) return undefined;
    if (!ts.isIdentifier(n) || n.text !== name || n === d.name) return undefined;
    let top: ts.Node = n;
    for (;;) {
      const q = top.parent;
      if (q !== undefined && (ts.isParenthesizedExpression(q) || ts.isArrayLiteralExpression(q) || ts.isObjectLiteralExpression(q) ||
        ts.isShorthandPropertyAssignment(q) || ts.isSpreadElement(q) || ts.isSpreadAssignment(q) ||
        (ts.isPropertyAssignment(q) && q.initializer === top))) {
        top = q;
        continue;
      }
      break;
    }
    const q = top.parent;
    if (q === undefined) return undefined;
    const assign = ts.isBinaryExpression(q) && q.left === top && q.operatorToken.kind >= K.FirstAssignment && q.operatorToken.kind <= K.LastAssignment;
    const step = (ts.isPrefixUnaryExpression(q) || ts.isPostfixUnaryExpression(q)) && (q.operator === K.PlusPlusToken || q.operator === K.MinusMinusToken);
    const forHead = (ts.isForOfStatement(q) || ts.isForInStatement(q)) && q.initializer === top;
    if (!assign && !step && !forHead) return undefined;
    const p = n.parent;
    const s = p !== undefined && ts.isShorthandPropertyAssignment(p) ? L.checker.getShorthandAssignmentValueSymbol(p) : L.checker.getSymbolAtLocation(n);
    if (s !== sym) return undefined;
    if (step || (forHead && ts.isForInStatement(q))) return undefined; // numbers / key strings
    if (forHead || top !== n) {
      ok = false; // destructuring or for-of: values not seen here
      return undefined;
    }
    const b = q as ts.BinaryExpression;
    if (isValueAssignment(b.operatorToken.kind)) judge(b.right);
    // compound arithmetic / string assignments yield no function
    return undefined;
  });
  const out = ok && sawFn ? name : null;
  memo.set(sym, out);
  return out;
}

/** GH #246: esFuncNameOf's answer only where a DEFINITION fixes it — a
 * function or arrow in place, an identifier resolving to a function
 * declaration or to a `const` initialized with a function or arrow, an
 * object literal's member read whose member is a method or a function or
 * arrow defined there — and null where it would be only a binding's or a
 * member's spelling (a `const` holding a call's result, a conditional, an
 * alias): Node names those by the function they hold. */
export function esDefinedFuncNameOf(L: Lowerer, node: ts.Node, depth = 0): string | null {
  const n: ts.Node = stripTsWrappers(node);
  if (depth > 8) return null;
  if (ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)) return syntacticFnName(n);
  // a literal member (the island literal boxes by its property node)
  if (ts.isPropertyAssignment(n)) return esDefinedFuncNameOf(L, n.initializer, depth + 1);
  if (ts.isShorthandPropertyAssignment(n)) return esDefinedFuncNameOf(L, n.name, depth + 1);
  // an assignment's value (`(q = () => 1)`): its right side's function
  if (ts.isBinaryExpression(n) && isValueAssignment(n.operatorToken.kind)) return esDefinedFuncNameOf(L, n.right, depth + 1);
  if (ts.isIdentifier(n)) {
    const sym = L.resolveValueSymbol(n);
    const d = sym !== null ? L.checker.valueDeclarationOf(sym) : undefined;
    if (d !== undefined && ts.isFunctionDeclaration(d) && d.name) return d.name.text;
    if (d !== undefined && ts.isVariableDeclaration(d) && ts.isIdentifier(d.name)) {
      if ((ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) === 0) return sym !== null ? anonLetFnName(L, sym, d as ts.VariableDeclaration & { name: ts.Identifier }) : null;
      if (d.initializer === undefined) return null;
      const init = stripTsWrappers(d.initializer);
      if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) return syntacticFnName(init);
      // a const alias of such a binding (`const alias2 = named`, `const
      // first = x` over a let), or of an assignment's value
      if (ts.isIdentifier(init) || ts.isBinaryExpression(init)) return esDefinedFuncNameOf(L, init, depth + 1);
    }
    return null;
  }
  const keyNode = ts.isPropertyAccessExpression(n)
    ? n.name
    : ts.isElementAccessExpression(n) && (ts.isStringLiteral(n.argumentExpression) || ts.isNumericLiteral(n.argumentExpression))
      ? n.argumentExpression
      : null;
  if (keyNode !== null) {
    const sym = L.checker.getSymbolAtLocation(keyNode);
    const d = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (d !== undefined && d.parent && ts.isObjectLiteralExpression(d.parent)) {
      if (ts.isMethodDeclaration(d)) return syntacticFnName(d);
      if (ts.isPropertyAssignment(d)) {
        const init = stripTsWrappers(d.initializer);
        if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) return syntacticFnName(init);
      }
    }
  }
  return null;
}

/** A function-typed dynFrom box gets esFuncNameOf(node) as its fnName. */
export function withEsFnName(L: Lowerer, e: IrExpr & { kind: "dynFrom" }, node: ts.Node): IrExpr {
  if (e.value.type.kind !== "func") return e;
  const name = esFuncNameOf(L, node);
  return name === null ? e : { ...e, fnName: name };
}
