/* V8's spelling of a call or callee in its error messages ("<x> is not a
 * function", "... is not iterable"). */
import * as ts from "../../ts7/adapter.js";
import { IrExpr, keyedReadRecv } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { chainGuardedByQuestionDot } from "../exprs/optional-chain.js";
import { hasLoneSurrogate, stripErased, v8Literal, v8LiteralText } from "./v8-fold.js";

/** V8's CallPrinter rendering of a spread source, as its nullish spread-call
 * TypeError prints it ("<x> is not iterable (cannot read property null)"),
 * from the source text — shared by every lane (unit A1 review; board #242:
 * the lanes printed the source text verbatim). Rendered: an identifier,
 * `this` or a parenthesized rendered expression, then any chain of
 * `.name`, `[name]`, a numeric-literal index (printed as its VALUE:
 * `o[99999999999999999999]` reads `o[100000000000000000000]`, `o[0x10]`
 * reads `o[16]`), a string-literal key without escapes (printed
 * `.content`: `o["0"]` reads `o.0`) and calls (printed `(...)`, the
 * arguments elided), with redundant outer parentheses dropped. Every other shape — whitespace,
 * optional chains (V8's "(intermediate value)"), literals, operators —
 * answers the EMPTY string, which each backend reads as "not rendered": a
 * nullish source there refuses by name instead of naming itself wrongly
 * (SEMANTICS.md S043, unit A1 amendment). */
export function v8SpreadSpelling(text: string): string {
  let t = text;
  for (;;) {
    if (t.length < 2 || t[0] !== "(" || matchParenClose(t, 0) !== t.length - 1) break;
    t = t.slice(1, -1);
  }
  const ident = /^[A-Za-z_$][A-Za-z0-9_$]*/;
  let out: string;
  let i: number;
  const head = ident.exec(t);
  if (head !== null) {
    out = head[0];
    i = head[0].length;
  } else if (t[0] === "(") {
    // A parenthesized head (`(o).x`): V8 prints the inner expression.
    const close = matchParenClose(t, 0);
    if (close < 0) return "";
    out = v8SpreadSpelling(t.slice(1, close));
    if (out === "") return "";
    i = close + 1;
  } else {
    return "";
  }
  while (i < t.length) {
    const ch = t[i];
    if (ch === ".") {
      const m = ident.exec(t.slice(i + 1));
      if (m === null) return "";
      out += `.${m[0]}`;
      i += 1 + m[0].length;
    } else if (ch === "[") {
      const close = t.indexOf("]", i);
      if (close < 0) return "";
      const key = t.slice(i + 1, close);
      // A string-literal key prints as `.content` whatever it holds
      // (`o["a-b"]` reads `o.a-b`, measured); an escape is left to the
      // fence. A numeric literal prints its VALUE (`o[0x10]` reads
      // `o[16]`, `o[99999999999999999999]` reads `o[100000000000000000000]`).
      const str = /^"([^"\\]*)"$|^'([^'\\]*)'$/.exec(key);
      // (numeric separators drop: `o[1_000]` reads `o[1000]`)
      const digits = /^[0-9a-zA-Z.+-]+$/.test(key.replace(/_/g, "")) && !/__|^_|_$|_\.|\._/.test(key) ? key.replace(/_/g, "") : key;
      const num = /^(?:0[xX][0-9a-fA-F]+|0[oO][0-7]+|0[bB][01]+|(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)$/.test(digits) ? Number(digits) : NaN;
      if (str !== null) out += `.${str[1] ?? str[2]}`;
      else if (!Number.isNaN(num)) out += `[${String(num)}]`;
      else if (ident.test(key) && ident.exec(key)![0] === key) out += `[${key}]`;
      else return "";
      i = close + 1;
    } else if (ch === "(") {
      const close = matchParenClose(t, i);
      if (close < 0) return "";
      out += "(...)";
      i = close + 1;
    } else {
      return "";
    }
  }
  return out;
}

/** GH #133: whether a call through `callee` (the lowered callee of
 * `expr`) is an ELEMENT call that binds `this` to the keyed read's
 * receiver — a bare `o[k](...)` (no optional token, no spread argument)
 * whose callee lowered to a plain keyed read — and the callee's V8
 * spelling for "<x> is not a function" when the callee is an element
 * access at all. */
export function elementCallOf(expr: ts.CallExpression, callee: IrExpr): { recvThis: boolean; elemSpelling: string | undefined } {
  const elemRead = ts.isElementAccessExpression(expr.expression) && !expr.expression.questionDotToken && !expr.questionDotToken;
  // A JavaScript member call `o.m()` over a checked-dynamic receiver binds
  // `this` the same way (S042's JS residue, GH #145; unit U2 review).
  const memberRead = ts.isPropertyAccessExpression(expr.expression) && !expr.expression.questionDotToken && !expr.questionDotToken &&
    isJsSourceFile(expr.getSourceFile());
  const recvThis = (elemRead || memberRead) && !expr.arguments.some((a) => ts.isSpreadElement(a)) && keyedReadRecv(callee) !== null;

  const elemSpelling = elemRead ? v8CalleeSpelling(expr.expression as ts.ElementAccessExpression) : undefined;
  return { recvThis, elemSpelling };
}

/** The callee as V8 spells it in "<x> is not a function" and "<x> is not
 * a constructor", for the dynamic call sites: parentheses and the wrappers
 * Node's type stripping erases (`as`, `satisfies`, `!`, `<T>`) are not
 * part of it, so `(x as any)()` is `x`, as on Node. An identifier is its
 * name, a member read its source text, an element read as V8's
 * CallPrinter prints it (v8CalleeSpelling); any other shape has none
 * (undefined). */
export function v8CallSpelling(e: ts.Expression): string | undefined {
  let n = e;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n) || ts.isTypeAssertion(n)) n = n.expression;
  if (ts.isIdentifier(n)) return n.text;
  if (ts.isPropertyAccessExpression(n)) return n.getText();
  if (ts.isElementAccessExpression(n)) return v8CalleeSpelling(n);
  return undefined;
}

/** GH #133: an element callee as V8's CallPrinter spells it in
 * "<callee> is not a function" — v8SpreadSpelling's forms first, then the
 * computed keys it does not render, from the AST: a key that is an
 * operator expression prints parenthesized (`a[(i + 7)]`, `a[((i * 2) + 1)]`,
 * `a[(-i)]`, `a[(typeof k)]`, `a[(i++)]`), a string literal inside one
 * double-quoted (`a[("x" + i)]`), a call `f(...)` (all measured on Node).
 * A shape neither renders keeps its source text, as before. */
function v8CalleeSpelling(callee: ts.ElementAccessExpression): string {
  return v8SpreadSpelling(callee.getText()) || v8Render(callee, true) || callee.getText();
}

/** The callee of the method call through `access`, for "<recv>.m is not a
 * function": v8MemberSpelling, or the source text of a shape it does not
 * render. */
export function v8MethodCallee(access: ts.PropertyAccessExpression): string {
  return v8MemberSpelling(access) ?? access.getText();
}

/** A method callee `recv.m` as V8 spells it in "<recv>.m is not a
 * function": rendered from the AST with the wrappers Node's type stripping
 * erases left out (`arr[0]!.m` reads `arr[0].m`); undefined for a shape not
 * rendered (V8 prints `(c ? a : b).m` as "(intermediate value)…", which
 * this does not model), never a guess. */
export function v8MemberSpelling(access: ts.PropertyAccessExpression): string | undefined {
  return v8Render(access, true) ?? undefined;
}

/** The source of a value V8 names in "<src> is not iterable" (`iter`: a
 * for...of head) or "Cannot destructure property 'a' of '<src>' as it is
 * undefined." (an object pattern's source), as its CallPrinter prints it
 * (all measured on Node 24): v8Render's forms (identifiers, `this`,
 * literals, member, element and call chains, `o[16]` for `o[0x10]`, `o.k`
 * for `o['k']`, keys and operands as `o[(i + 1)]`, `(void 0)`,
 * `(0 , o.q)`), with parentheses and the wrappers type stripping erases
 * left out. A conditional, a `new` or an optional chain that ended is
 * "(intermediate value)" (three times for a conditional) as a receiver or
 * a key. The two messages part company on these shapes:
 *   - a call: `f(...)` in a pattern's source, but its callee alone in a
 *     for...of head (`g()[0]` reads `g[0]`, `o[f()]` reads `o[f]`, and
 *     `new F().q` reads `F.q`);
 *   - a whole source that is an optional chain (`o?.q`, `(o?.q)`), a
 *     conditional, a logical operation (`a || b`) or a `!`: in a pattern's
 *     source "(intermediate value)", three of them, and `(a || b)`; in a
 *     for...of head V8 prints nothing and describes the value instead
 *     ("undefined is not iterable (cannot read property
 *     Symbol(Symbol.iterator))"), which this answers as "".
 * A for...of head that is itself a call is not a source but a callee
 * (v8ForOfMessage). v8Render folds literals as V8's parser does
 * (`o[1 + 2]` reads `o[3]`), prints an assignment as its target and an
 * object literal as one "(intermediate value)" per property. Null for any
 * shape not rendered here (a string holding a lone surrogate, JSX, a call
 * further down an optional chain): never a guess. */
export function v8SourceSpelling(e: ts.Expression, iter: boolean): string | null {
  let n = e;
  while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertion(n)) n = n.expression;
  if (ts.isConditionalExpression(n)) return iter ? "" : "(intermediate value)(intermediate value)(intermediate value)";
  if (chainGuardedByQuestionDot(n)) return iter ? "" : "(intermediate value)";
  // A for...of head that is a logical operation or a `!`: the value's kind.
  if (iter && ts.isBinaryExpression(n) && ["||", "&&", "??"].includes(n.operatorToken.getText())) return "";
  if (iter && ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.ExclamationToken) return "";
  return v8Render(n, false, ".", iter);
}

/** V8's TypeError for a for...of over `e` that is not iterable: "<src> is
 * not iterable", "<f> is not a function or its return value is not
 * iterable" where the head is a call, "" where V8 describes the value
 * instead (an optional chain: "undefined is not iterable (cannot read
 * property Symbol(Symbol.iterator))"); null where v8SourceSpelling does not
 * render the head. */
export function v8ForOfMessage(e: ts.Expression): string | null {
  let n = e;
  while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertion(n)) n = n.expression;
  if (ts.isCallExpression(n)) {
    // The callee in its own place: `(o?.f)()` reads "(intermediate value)".
    const callee = v8Render(n.expression, true, ".", true);
    if (callee === null) return null;
    if (!chainGuardedByQuestionDot(n)) return `${callee} is not a function or its return value is not iterable`;
    // An optional call (`o?.f()`, `o.f?.()`) names its callee, link by
    // link, with the value's hint, whatever it answered; a call further
    // down a chain (`o?.f().g()`) is not rendered.
    const own = n.questionDotToken !== undefined ||
      ((ts.isPropertyAccessExpression(n.expression) || ts.isElementAccessExpression(n.expression)) && n.expression.questionDotToken !== undefined);
    return own ? `${callee} is not iterable (cannot read property Symbol(Symbol.iterator))` : null;
  }
  const src = v8SourceSpelling(n, true);
  return src === null || src === "" ? src : `${src} is not iterable`;
}

/** `link`: what `n` is the receiver of, a `.` or a `?.` step (or the callee
 * itself, a `.` step's place); null for an operand or a key. V8 prints an
 * optional chain link by link (`x?.a.m`, `x?.[k]`, though `f?.()` as
 * `f(...)`) only where the chain goes on: one that ended, as an operand, a
 * key or in parentheses (`(x?.a).m`, not `(x?.a)?.m`), is
 * "(intermediate value)". `iter`: the printer of a GetIterator error,
 * which prints a call as its callee alone (v8SourceSpelling).
 *
 * This mirrors CallPrinter (V8's src/ast/prettyprinter.cc) over the AST
 * V8's parser builds: literals as the parser folds them (v8-fold.ts), a
 * chain of one operator as one n-ary operation (`(i + 1 + 2)`, not
 * `((i + 1) + 2)`), `a != b` as `(!(a == b))`, an assignment as its target,
 * and "(intermediate value)" for what CallPrinter visits without printing
 * (an object literal's values, a hole, a function, a class, `await`,
 * `yield`, `super`, `import.meta`). Measured on Node 24. */
function v8Render(n: ts.Expression, top = false, link: "." | "?." | null = top ? "." : null, iter = false): string | null {
  const render = (x: ts.Expression, t = false, l: "." | "?." | null = t ? "." : null): string | null => v8Render(x, t, l, iter);
  if (ts.isParenthesizedExpression(n)) return render(n.expression, top, link === "?." ? link : null);
  // Type stripping erases these: V8 never sees them.
  if (ts.isNonNullExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertion(n)) return render(n.expression, top, link);
  if (link === null && chainGuardedByQuestionDot(n)) return "(intermediate value)";
  if (ts.isIdentifier(n)) return n.text;
  if (n.kind === ts.SyntaxKind.ThisKeyword) return "this";
  // The parser's literal, folded (`1 + 2` is 3, `!0` is true); as a callee
  // only a literal as written.
  const lit = top && (ts.isBinaryExpression(n) || ts.isPrefixUnaryExpression(n)) ? null : v8Literal(n);
  if (lit !== null) return v8LiteralText(lit);
  if (ts.isPropertyAccessExpression(n)) {
    const dot = n.questionDotToken ? "?." : ".";
    const o = render(n.expression, false, dot);
    return o === null ? null : `${o}${dot}${n.name.text}`;
  }
  if (ts.isElementAccessExpression(n)) {
    const dot = n.questionDotToken ? "?." : ".";
    const o = render(n.expression, false, dot);
    if (o === null) return null;
    const k = n.argumentExpression;
    // A key that is a plain string literal prints as `.` and its cooked
    // value (`o["a\"b"]` reads `o.a"b`); a concatenated one prints quoted
    // in brackets (`o["a" + "b"]` reads `o["ab"]`).
    const kl = v8Literal(k);
    if (kl !== null && kl.kind === "string" && !kl.cons) return hasLoneSurrogate(kl.value) ? null : `${o}${dot}${kl.value}`;
    const kr = render(k);
    return kr === null ? null : `${o}${n.questionDotToken ? dot : ""}[${kr}]`;
  }
  if (ts.isCallExpression(n)) {
    const c = render(n.expression, false, n.questionDotToken ? "?." : ".");
    return c === null ? null : iter ? c : `${c}(...)`;
  }
  if (top) return null;
  // A tagged template is a call of its tag.
  if (ts.isTaggedTemplateExpression(n)) {
    const c = render(n.tag, false, ".");
    return c === null ? null : iter ? c : `${c}(...)`;
  }
  // What CallPrinter visits without printing.
  if (n.kind === ts.SyntaxKind.SuperKeyword || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isClassExpression(n) ||
      ts.isAwaitExpression(n) || ts.isYieldExpression(n) || ts.isOmittedExpression(n)) return "(intermediate value)";
  if (ts.isMetaProperty(n)) return n.keywordToken === ts.SyntaxKind.NewKeyword ? ".new.target" : "(intermediate value)";
  if (ts.isRegularExpressionLiteral(n)) return n.text;
  // A conditional as a receiver or a key (`(c ? a : b).m`, `o[c ? 1 : 2]`).
  if (ts.isConditionalExpression(n)) return "(intermediate value)(intermediate value)(intermediate value)";
  // Literals as receivers: `[1, 2][5]` reads `[1,2][5]`, `[, x]` reads
  // `[(intermediate value),x]`, `[...a]` reads `[(...a)]`; an object
  // literal prints one "(intermediate value)" per property (`{}.q`,
  // `{(intermediate value)}.q`).
  if (ts.isArrayLiteralExpression(n)) {
    const parts = n.elements.map((x) => {
      if (!ts.isSpreadElement(x)) return render(x);
      const s = render(x.expression);
      return s === null ? null : `(...${s})`;
    });
    return parts.includes(null) ? null : `[${parts.join(",")}]`;
  }
  if (ts.isObjectLiteralExpression(n)) return `{${"(intermediate value)".repeat(n.properties.length)}}`;
  // `new F().q`: "(intermediate value).q"; a GetIterator error prints the
  // constructor, as it prints a call's callee ("F.q").
  if (ts.isNewExpression(n)) return iter ? render(n.expression, false, ".") : "(intermediate value)";
  if (ts.isBinaryExpression(n)) return renderBinary(n, render);
  if (ts.isPrefixUnaryExpression(n)) {
    const op = n.operator === ts.SyntaxKind.MinusToken ? "-" : n.operator === ts.SyntaxKind.ExclamationToken ? "!"
      : n.operator === ts.SyntaxKind.TildeToken ? "~" : n.operator === ts.SyntaxKind.PlusToken ? "+"
      : n.operator === ts.SyntaxKind.PlusPlusToken ? "++" : n.operator === ts.SyntaxKind.MinusMinusToken ? "--" : null;
    const o = op === null ? null : render(n.operand);
    return o === null ? null : `(${op}${o})`;
  }
  if (ts.isPostfixUnaryExpression(n)) {
    const o = render(n.operand);
    return o === null ? null : `(${o}${n.operator === ts.SyntaxKind.PlusPlusToken ? "++" : "--"})`;
  }
  if (ts.isTypeOfExpression(n) || ts.isVoidExpression(n) || ts.isDeleteExpression(n)) {
    const o = render(n.expression);
    return o === null ? null : `(${ts.isTypeOfExpression(n) ? "typeof" : ts.isVoidExpression(n) ? "void" : "delete"} ${o})`;
  }
  if (ts.isTemplateExpression(n)) {
    // V8 prints a template's substitutions run together (`a[`x${i}y${a}z`]`
    // reads `a[ia]`).
    const parts = n.templateSpans.map((s) => render(s.expression));
    return parts.some((p) => p === null) ? null : parts.join("");
  }
  return null;
}

/** Operators V8 builds as a CompareOperation: never folded, never n-ary. */
const COMPARE_OPS = new Set([
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanEqualsToken, ts.SyntaxKind.InKeyword,
  ts.SyntaxKind.InstanceOfKeyword,
]);

/** A binary expression that did not fold to a literal, as CallPrinter
 * prints V8's node for it:
 *   - an assignment (`=`, `+=`, `??=`, …) is its target (`a[i = 1]` reads
 *     `a[i]`, `(x = v)` reads `x`);
 *   - `a != b` and `a !== b` are `!(a == b)` and `!(a === b)`;
 *   - a run of one other operator is one n-ary operation, its operands
 *     between the operators (`i + 1 + 2` and `(i + 1) + 2` read
 *     `(i + 1 + 2)`; `**` and comparisons pair, `i < 1 < 2` reading
 *     `((i < 1) < 2)`); a comma run only where unparenthesized
 *     (`(i, 1), 2` reads `((i , 1) , 2)`);
 *   - a private name tested by `in` is its own text (`(#p in o)`). */
function renderBinary(n: ts.BinaryExpression, render: (x: ts.Expression) => string | null): string | null {
  const op = n.operatorToken.kind;
  if (op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment) return render(n.left);
  const text = n.operatorToken.getText();
  const side = (x: ts.Expression): string | null => (ts.isPrivateIdentifier(x as ts.Node) ? (x as unknown as ts.PrivateIdentifier).text : render(x));
  if (COMPARE_OPS.has(op)) {
    const l = side(n.left);
    const r = render(n.right);
    if (l === null || r === null) return null;
    if (op === ts.SyntaxKind.ExclamationEqualsToken) return `(!(${l} == ${r}))`;
    if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken) return `(!(${l} === ${r}))`;
    return `(${l} ${text} ${r})`;
  }
  const operands: ts.Expression[] = [n.right];
  let left: ts.Expression = n.left;
  if (op !== ts.SyntaxKind.AsteriskAsteriskToken) {
    for (;;) {
      const inner: ts.Expression = op === ts.SyntaxKind.CommaToken ? left : stripErased(left);
      if (!ts.isBinaryExpression(inner) || inner.operatorToken.kind !== op || v8Literal(inner) !== null) break;
      operands.unshift(inner.right);
      left = inner.left;
    }
  }
  operands.unshift(left);
  const parts = operands.map((x) => render(x));
  return parts.includes(null) ? null : `(${parts.join(` ${text} `)})`;
}

/** The index of the `)` closing the `(` at `open`, skipping string
 * literals, or -1. */
function matchParenClose(t: string, open: number): number {
  let depth = 0;
  for (let i = open; i < t.length; i++) {
    const ch = t[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const q = ch;
      i++;
      while (i < t.length && t[i] !== q) i += t[i] === "\\" ? 2 : 1;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
