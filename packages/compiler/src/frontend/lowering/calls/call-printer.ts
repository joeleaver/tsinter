/* V8's CallPrinter (src/ast/prettyprinter.cc), the one printer of the
 * expression a TypeError names: "<x> is not a function", "<x> is not a
 * constructor", "<x> is not iterable", "Cannot destructure … of '<x>'" and
 * the spread-call texts (GH #790; measured on Node 24.18). Every lowering
 * that builds one of those texts asks this module, from the AST; nothing
 * spells a callee or a source from its source text.
 *
 * CallPrinter prints V8's AST, after the parser's rewrites (v8-fold.ts):
 * literals folded (`o[1 + 2]` reads `o[3]`), a run of one operator as one
 * n-ary operation (`(i + 1 + 2)`), `a != b` as `(!(a == b))`. Parentheses
 * and the wrappers type stripping erases (`as`, `satisfies`, `!`, `<T>`)
 * are not in that AST. What CallPrinter visits without printing reads
 * "(intermediate value)": a conditional's three parts, an object literal's
 * values, `await` / `yield` operands, `super`, `import.meta`, functions,
 * classes, BigInt literals and holes.
 *
 * The uses and their entries:
 *   - v8Callee: a callee, as "<x> is not a function / a constructor" names
 *     it (calls print `f(...)`: `o.g()()` reads `o.g(...)`);
 *   - v8Source: a destructured or call-spread source (the same printing,
 *     an optional chain that ended as "(intermediate value)");
 *   - v8ListSpreadMessage: the whole text for a spread V8 reads out into an
 *     argument list;
 *   - v8ForOfMessage / v8ArraySpreadMessage: the whole GetIterator text,
 *     whose printer names a call by its callee alone (`g()[0]` reads
 *     `g[0]`) and a head call as "f is not a function or its return value
 *     is not iterable".
 * Each answers null for what it does not print (a string holding a lone
 * surrogate, JSX, `import()`), never a guess; calleeNameOf refuses such a
 * callee by name (SEMANTICS.md S018). */
import * as ts from "../../ts7/adapter.js";
import { IrExpr, keyedReadRecv } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import type { Lowerer } from "../lowerer.js";
import { chainGuardedByQuestionDot } from "../exprs/optional-chain.js";
import { hasLoneSurrogate, stripErased, v8Literal, v8LiteralText } from "./v8-fold.js";

/** A callee as V8 names it in "<x> is not a function" and "<x> is not a
 * constructor" (`(o . a . b as any)` reads `o.a.b`, `o . a ["b"]` reads
 * `o.a.b`, `(c ? f : g)` reads "(intermediate value)" three times,
 * `(0, o.f)` reads `(0 , o.f)`, `(o?.f)` reads "(intermediate value)");
 * null where this printer does not print it. */
export function v8Callee(e: ts.Expression): string | null {
  return render(e, ".", false);
}

/** v8Callee, or a named refusal (SC1090, SEMANTICS.md S018) for a callee
 * this printer does not print: the TypeError would otherwise name it in a
 * form Node does not. */
export function calleeNameOf(L: Lowerer, e: ts.Expression): string {
  return v8Callee(e) ?? L.unsupported("SC1090", e, "a callee V8's TypeError names in a form this tier does not print, such as a string holding a lone surrogate (SEMANTICS.md S018)");
}

/** A source as V8 names it in "Cannot destructure property 'a' of '<x>'
 * as it is undefined." and in a nullish call spread's "<x> is not iterable
 * (cannot read property undefined)": an optional chain that ended (`o?.q`,
 * `(o?.q)`) reads "(intermediate value)", a conditional three of them, a
 * call `f(...)`. Null where this printer does not print it. */
export function v8Source(e: ts.Expression): string | null {
  return render(e, null, false);
}

/** V8's TypeError for a for...of over `e` that is not iterable: "<src> is
 * not iterable", "<f> is not a function or its return value is not
 * iterable" where the head is a call, "" where V8 describes the value
 * instead (a head that is an optional chain, a conditional, a logical
 * operation or a `!`: "undefined is not iterable (cannot read property
 * Symbol(Symbol.iterator))"); null where the head is not printed. A call
 * ending an optional chain (`o?.f()`, `o.f?.()`, `o?.f().g()`) names its
 * callee link by link with the value's hint, whatever it answered, a call
 * inside it printed `(...)` (`o?.f(...).g`). */
export function v8ForOfMessage(e: ts.Expression): string | null {
  const n = stripErased(e);
  if (ts.isCallExpression(n) && chainGuardedByQuestionDot(n)) {
    const callee = render(n.expression, ".", false);
    return callee === null ? null : `${callee} is not iterable (cannot read property Symbol(Symbol.iterator))`;
  }
  if (ts.isConditionalExpression(n) || chainGuardedByQuestionDot(n)) return "";
  if (ts.isBinaryExpression(n) && LOGICAL_OPS.has(n.operatorToken.kind)) return "";
  if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.ExclamationToken) return "";
  return iteratorMessage(n);
}

/** V8's TypeError for an array literal's spread of `e` that is not
 * iterable (`[...e]`): v8ForOfMessage's texts, except that V8 prints every
 * head here (`[...o?.f]` reads "(intermediate value) is not iterable",
 * `[...a || b]` "(a || b) is not iterable"); null where the head is not
 * printed. */
export function v8ArraySpreadMessage(e: ts.Expression): string | null {
  return iteratorMessage(stripErased(e));
}

/** V8's TypeError for a source of undefined, `e`, spread among a builtin
 * call's arguments where V8 first builds the argument list as an array (a
 * spread that is not the last argument, or not the only one: `f(...e, 1)`):
 * it describes the value, or names the callee of a call that does not end
 * an optional chain; null where the callee is not printed. */
export function v8ListSpreadMessage(e: ts.Expression): string | null {
  const head = listSpreadHead(e);
  return head === null ? null : `${head} is not iterable (cannot read property Symbol(Symbol.iterator))`;
}

/** What v8ListSpreadMessage names: a comma's last operand decides; which
 * operand of a logical operation V8 names where one is a call is not
 * known here (null). */
function listSpreadHead(e: ts.Expression): string | null {
  const n = stripErased(e);
  if (ts.isCallExpression(n) && !chainGuardedByQuestionDot(n)) return render(n.expression, ".", false);
  if (!ts.isBinaryExpression(n)) return "undefined";
  if (n.operatorToken.kind === ts.SyntaxKind.CommaToken) return listSpreadHead(n.right);
  if (!LOGICAL_OPS.has(n.operatorToken.kind)) return "undefined";
  return listSpreadHead(n.left) === "undefined" && listSpreadHead(n.right) === "undefined" ? "undefined" : null;
}

/** GetIterator's TypeError over `n` (wrappers stripped): a call not ending
 * an optional chain names its callee (`(o?.f)()` reads "(intermediate
 * value)", a call inside it its callee alone: `g().h()` reads `g.h`). */
function iteratorMessage(n: ts.Expression): string | null {
  if (ts.isCallExpression(n) && !chainGuardedByQuestionDot(n)) {
    const callee = render(n.expression, ".", true);
    return callee === null ? null : `${callee} is not a function or its return value is not iterable`;
  }
  const src = render(n, null, true);
  return src === null ? null : `${src} is not iterable`;
}

const LOGICAL_OPS = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken]);

/** GH #133: whether a call through `callee` (the lowered callee of
 * `expr`) is an ELEMENT call that binds `this` to the keyed read's
 * receiver — a bare `o[k](...)` (no optional token, no spread argument)
 * whose callee lowered to a plain keyed read. The callee's own token
 * counts as absent once its chain has handled it (`handled`): past the
 * guard of `o?.[k]()` the call is the plain `o[k]()` over the bound `o`
 * (exprs/optional-chain.ts). */
export function elementCallBindsThis(expr: ts.CallExpression, callee: IrExpr, handled: ReadonlySet<ts.Node>): boolean {
  const plainStep = (m: ts.PropertyAccessExpression | ts.ElementAccessExpression): boolean =>
    (!m.questionDotToken || handled.has(m)) && !expr.questionDotToken;
  const elemRead = ts.isElementAccessExpression(expr.expression) && plainStep(expr.expression);
  // A JavaScript member call `o.m()` over a checked-dynamic receiver binds
  // `this` the same way (S042's JS residue, GH #145; unit U2 review).
  const memberRead = ts.isPropertyAccessExpression(expr.expression) && plainStep(expr.expression) &&
    isJsSourceFile(expr.getSourceFile());
  return (elemRead || memberRead) && !expr.arguments.some((a) => ts.isSpreadElement(a)) && keyedReadRecv(callee) !== null;
}

/** CallPrinter over `n`. `link`: what `n` is the receiver of, a `.` or a
 * `?.` step (or the callee itself, a `.` step's place); null for an
 * operand, a key or a whole source. V8 prints an optional chain link by
 * link (`x?.a.m`, `x?.[k]`, though `f?.()` as `f(...)`) only where the
 * chain goes on: one that ended, as an operand, a key or in parentheses
 * (`(x?.a).m`, not `(x?.a)?.m`), is "(intermediate value)". `iter`: the
 * printer of a GetIterator error, which prints a call as its callee alone
 * and `new F()` as `F`. */
function render(n: ts.Expression, link: "." | "?." | null, iter: boolean): string | null {
  const sub = (x: ts.Expression, l: "." | "?." | null = null): string | null => render(x, l, iter);
  if (ts.isParenthesizedExpression(n)) return sub(n.expression, link === "?." ? link : null);
  // Type stripping erases these: V8 never sees them.
  if (ts.isNonNullExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertion(n)) return sub(n.expression, link);
  if (link === null && chainGuardedByQuestionDot(n)) return "(intermediate value)";
  if (ts.isIdentifier(n)) return n.text;
  if (n.kind === ts.SyntaxKind.ThisKeyword) return "this";
  // The parser's literal, folded (`1 + 2` is 3, `!0` is true).
  const lit = v8Literal(n);
  if (lit !== null) return v8LiteralText(lit);
  if (ts.isPropertyAccessExpression(n)) {
    const dot = n.questionDotToken ? "?." : ".";
    const o = sub(n.expression, dot);
    return o === null ? null : `${o}${dot}${n.name.text}`;
  }
  if (ts.isElementAccessExpression(n)) {
    const dot = n.questionDotToken ? "?." : ".";
    const o = sub(n.expression, dot);
    if (o === null) return null;
    const k = n.argumentExpression;
    // A key that is a plain string literal prints as `.` and its cooked
    // value (`o["a\"b"]` reads `o.a"b`, `o[""]` reads `o.`); a
    // concatenated one prints quoted in brackets (`o["a" + "b"]` reads
    // `o["ab"]`).
    const kl = v8Literal(k);
    if (kl !== null && kl.kind === "string" && !kl.cons) return hasLoneSurrogate(kl.value) ? null : `${o}${dot}${kl.value}`;
    const kr = sub(k);
    return kr === null ? null : `${o}${n.questionDotToken ? dot : ""}[${kr}]`;
  }
  if (ts.isCallExpression(n)) {
    const c = sub(n.expression, n.questionDotToken ? "?." : ".");
    return c === null ? null : iter ? c : `${c}(...)`;
  }
  // A tagged template is a call of its tag.
  if (ts.isTaggedTemplateExpression(n)) {
    const c = sub(n.tag, ".");
    return c === null ? null : iter ? c : `${c}(...)`;
  }
  // What CallPrinter visits without printing.
  if (n.kind === ts.SyntaxKind.SuperKeyword || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isClassExpression(n) ||
      ts.isAwaitExpression(n) || ts.isYieldExpression(n) || ts.isOmittedExpression(n)) return "(intermediate value)";
  if (ts.isMetaProperty(n)) return n.keywordToken === ts.SyntaxKind.NewKeyword ? ".new.target" : "(intermediate value)";
  if (ts.isRegularExpressionLiteral(n)) return n.text;
  // A conditional prints its three parts unprinted (`(c ? a : b).m`,
  // `o[c ? 1 : 2]`).
  if (ts.isConditionalExpression(n)) return "(intermediate value)(intermediate value)(intermediate value)";
  // Literals: `[1, 2][5]` reads `[1,2][5]`, `[, x]` reads
  // `[(intermediate value),x]`, `[...a]` reads `[(...a)]`; an object
  // literal prints one "(intermediate value)" per property (`{}.q`,
  // `{(intermediate value)}.q`).
  if (ts.isArrayLiteralExpression(n)) {
    const parts = n.elements.map((x) => {
      if (!ts.isSpreadElement(x)) return sub(x);
      const s = sub(x.expression);
      return s === null ? null : `(...${s})`;
    });
    return parts.includes(null) ? null : `[${parts.join(",")}]`;
  }
  if (ts.isObjectLiteralExpression(n)) return `{${"(intermediate value)".repeat(n.properties.length)}}`;
  // `new F().q`: "(intermediate value).q"; a GetIterator error prints the
  // constructor, as it prints a call's callee ("F.q").
  if (ts.isNewExpression(n)) return iter ? sub(n.expression, ".") : "(intermediate value)";
  if (ts.isBinaryExpression(n)) return renderBinary(n, sub);
  if (ts.isPrefixUnaryExpression(n)) {
    const op = PREFIX_OPS.get(n.operator);
    const o = op === undefined ? null : sub(n.operand);
    return o === null ? null : `(${op}${o})`;
  }
  if (ts.isPostfixUnaryExpression(n)) {
    const o = sub(n.operand);
    return o === null ? null : `(${o}${n.operator === ts.SyntaxKind.PlusPlusToken ? "++" : "--"})`;
  }
  if (ts.isTypeOfExpression(n) || ts.isVoidExpression(n) || ts.isDeleteExpression(n)) {
    const o = sub(n.expression);
    return o === null ? null : `(${ts.isTypeOfExpression(n) ? "typeof" : ts.isVoidExpression(n) ? "void" : "delete"} ${o})`;
  }
  if (ts.isTemplateExpression(n)) {
    // V8 prints a template's substitutions run together (`a[`x${i}y${a}z`]`
    // reads `a[ia]`).
    const parts = n.templateSpans.map((s) => sub(s.expression));
    return parts.some((p) => p === null) ? null : parts.join("");
  }
  return null;
}

const PREFIX_OPS = new Map<ts.PrefixUnaryOperator, string>([
  [ts.SyntaxKind.MinusToken, "-"], [ts.SyntaxKind.ExclamationToken, "!"], [ts.SyntaxKind.TildeToken, "~"],
  [ts.SyntaxKind.PlusToken, "+"], [ts.SyntaxKind.PlusPlusToken, "++"], [ts.SyntaxKind.MinusMinusToken, "--"],
]);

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
function renderBinary(n: ts.BinaryExpression, sub: (x: ts.Expression) => string | null): string | null {
  const op = n.operatorToken.kind;
  if (op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment) return sub(n.left);
  const text = n.operatorToken.getText();
  const side = (x: ts.Expression): string | null => (ts.isPrivateIdentifier(x as ts.Node) ? (x as unknown as ts.PrivateIdentifier).text : sub(x));
  if (COMPARE_OPS.has(op)) {
    const l = side(n.left);
    const r = sub(n.right);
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
  const parts = operands.map((x) => sub(x));
  return parts.includes(null) ? null : `(${parts.join(` ${text} `)})`;
}
