/* Does the source only READ a value, so that nothing in it could tell a copy
 * of the value from the object JavaScript shares? For the function adapters
 * that copy (adapter-copy-judge.ts; SEMANTICS.md S125 (Q)).
 *
 * This follows one value, not a type: from the expression that has it to
 * where that expression stands, and from a name it is given to every place
 * the name is written. Each place must be one of the few named here, all of
 * which take a part of the value that is not copied, or ask whether there is
 * a value at all. No reference to a copy is ever stored, passed, returned,
 * captured, compared or listed, so there is nothing to classify by type: a
 * Set, a Map, a helper, a print, an object rest or a syntax nobody thought of
 * is a place that is not named, and the answer is no.
 *
 * It reads the source and not the IR because the IR has no trace of some
 * looks at a value (`Object.keys(s)` of a known shape, `"n" in q`). */
import * as ts from "../ts7/adapter.js";
import type { Copied } from "./adapter-copies.js";

export type FunctionNode = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration;
/** The function an identifier always names, or null. */
export type NamedFunction = (id: ts.Identifier) => FunctionNode | null;
/** Is the expression a number? (`m["index"]` is no element.) */
export type IsNumber = (e: ts.Expression) => boolean;

/** Array methods that answer an element, a number, a string, a boolean or a
 * new array of the same elements. */
const ARRAY_READS: ReadonlySet<string> = new Set(["at", "includes", "indexOf", "lastIndexOf", "join", "slice"]);
/** The same with a callback, which gets the array itself after this many
 * arguments. */
const ARRAY_LOOPS: ReadonlyMap<string, number> = new Map([
  ...["map", "filter", "forEach", "some", "every", "find", "findIndex", "findLast", "findLastIndex", "flatMap"].map((m) => [m, 2] as const),
  ["reduce", 3], ["reduceRight", 3],
]);

/** The names written in a file, without its types, by text. */
export class SourceNames {
  private readonly files = new Map<ts.SourceFile, Map<string, ts.Identifier[]>>();

  within(root: ts.Node, text: string): readonly ts.Identifier[] {
    const sf = root.getSourceFile();
    let names = this.files.get(sf);
    if (names === undefined) {
      const all = new Map<string, ts.Identifier[]>();
      ts.walkPreorder(sf, (n) => {
        if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return "skip";
        if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return "skip";
        if (!ts.isIdentifier(n)) return;
        const had = all.get(n.text);
        if (had === undefined) all.set(n.text, [n]);
        else had.push(n);
      });
      this.files.set(sf, (names = all));
    }
    return (names.get(text) ?? []).filter((n) => n.pos >= root.pos && n.end <= root.end);
  }
}

/** How long a value is followed. */
type Life =
  /** While `fn` runs: a function written inside may use it only where a loop
   * over a copied array runs that function. */
  | { until: "return"; fn: FunctionNode }
  /** For good: the copy is the only one there is. */
  | { until: "forever" }
  /** Until the expression it stands in has read it: no code runs between. */
  | { until: "read" };

const isClass = (n: ts.Node): boolean => ts.isClassDeclaration(n) || ts.isClassExpression(n);
const modified = (n: ts.Node, kind: ts.SyntaxKind): boolean =>
  ((n as unknown as { modifiers?: readonly ts.Node[] }).modifiers ?? []).some((m) => m.kind === kind);

/** Is a call of `fn` over when it returns? */
const runsThrough = (fn: FunctionNode): boolean =>
  fn.body !== undefined && !modified(fn, ts.SyntaxKind.AsyncKeyword) && (fn as { asteriskToken?: ts.Node }).asteriskToken === undefined;

const paramsOf = (fn: FunctionNode): readonly ts.ParameterDeclaration[] =>
  fn.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this"));

export class SourceReads {
  constructor(private readonly names: SourceNames, private readonly named: NamedFunction, readonly isNumber: IsNumber) {}

  /** Does `fn` only read its parameter `index`, whoever calls it? */
  parameter(fn: FunctionNode, index: number, copied: Copied): boolean {
    if (!runsThrough(fn) || this.readsArguments(fn)) return false;
    const p = paramsOf(fn)[index];
    if (p === undefined) return true; // (an argument it does not take)
    if (p.dotDotDotToken !== undefined) return false;
    return new Follow(this, this.names, { until: "return", fn }).binding(p.name, copied, fn);
  }

  /** Is the value of `call` only read? `fresh`: nothing else holds the
   * object, so a constant may hold the copy. */
  result(call: ts.CallExpression, copied: Copied, fresh: boolean): boolean {
    return new Follow(this, this.names, { until: fresh ? "forever" : "read" }).value(call, copied);
  }

  /** Does every `return` of `fn` build its result there, with everything in
   * it that is copied? */
  builds(fn: FunctionNode, copied: Copied): boolean {
    if (!runsThrough(fn)) return false;
    if (!ts.isBlock(fn.body!)) return this.made(fn.body as ts.Expression, copied);
    let all = true;
    ts.walkPreorder(fn.body!, (n) => {
      if (ts.isFunctionLike(n) || isClass(n)) return "skip";
      if (ts.isReturnStatement(n) && n.expression !== undefined && !this.made(n.expression, copied)) all = false;
      return;
    });
    return all;
  }

  private made(e: ts.Expression, copied: Copied): boolean {
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) return this.made(e.expression, copied);
    if (ts.isConditionalExpression(e)) return this.made(e.whenTrue, copied) && this.made(e.whenFalse, copied);
    if (isNothing(e)) return true;
    if (copied.kind === "array") return ts.isArrayLiteralExpression(e);
    if (!ts.isObjectLiteralExpression(e)) return false;
    const inside = [...copied.fields.values()].some((c) => c !== null);
    return e.properties.every((p) => {
      if (ts.isSpreadAssignment(p)) return !inside;
      if (ts.isMethodDeclaration(p)) return true;
      if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) return false; // (an accessor answers anew)
      if (!ts.isIdentifier(p.name) || p.name.text === "__proto__") return false;
      const sub = copied.fields.get(p.name.text) ?? null;
      return sub === null || (ts.isPropertyAssignment(p) && this.made(p.initializer, sub));
    });
  }

  /** May `fn` reach its arguments without naming a parameter? */
  readsArguments(fn: FunctionNode): boolean {
    return this.names.within(fn, "arguments").length > 0 || this.names.within(fn, "eval").length > 0;
  }

  /** Does a loop hand this callback no more than its first `most` arguments,
   * as far as the callback can tell? `inline`: it is written there. */
  callback(e: ts.Expression | undefined, most: number): { inline: FunctionNode | null } | null {
    const inline = e !== undefined && (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) ? e : null;
    const fn = inline ?? (e !== undefined && ts.isIdentifier(e) ? this.named(e) : null);
    if (fn === null || fn.body === undefined || this.readsArguments(fn)) return null;
    if (fn.parameters.length > most || fn.parameters.some((p) => p.dotDotDotToken !== undefined)) return null;
    return { inline };
  }
}

const isNothing = (e: ts.Node): boolean => e.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(e) && e.text === "undefined");

/** One value followed through the source. */
class Follow {
  /** What each name was followed for. One name can hold several parts that
   * are copied differently (`const m = back ? q.undo : q.redo`), and what is
   * only read of the one may be the copied field of the other: each part is
   * followed. The parts are the finitely many objects inside the `Copied`
   * asked about, so this ends. */
  private readonly bound = new Map<ts.BindingName, Set<Copied>>();
  /** Functions a loop runs, and is then done with. */
  private readonly runNow = new Set<ts.Node>();

  constructor(private readonly reads: SourceReads, private readonly names: SourceNames, private readonly life: Life) {}

  /** A binding `name` that is given the value, visible in `scope`. */
  binding(name: ts.BindingName, copied: Copied, scope: ts.Node): boolean {
    return this.bind(name, copied, scope) && this.insideTheCall();
  }

  private readonly mentions: ts.Identifier[] = [];

  /** Is every function around a mention one that is over by then? */
  private insideTheCall(): boolean {
    const { life } = this;
    if (life.until !== "return") return true;
    return this.mentions.every((m) => {
      for (let n: ts.Node = m; n !== life.fn; n = n.parent) {
        if ((ts.isFunctionLike(n) || isClass(n)) && !this.runNow.has(n)) return false;
      }
      return true;
    });
  }

  private bind(name: ts.BindingName, copied: Copied, scope: ts.Node): boolean {
    let parts = this.bound.get(name);
    if (parts === undefined) this.bound.set(name, (parts = new Set()));
    if (parts.has(copied)) return true; // (a no to it is a no to the whole)
    parts.add(copied);
    if (ts.isIdentifier(name)) {
      if (this.names.within(name.getSourceFile(), "eval").length > 0) return false;
      return this.names.within(scope, name.text).every((id) => {
        if (id === name || isPropertyName(id)) return true;
        this.mentions.push(id);
        return this.value(id, copied);
      });
    }
    if (ts.isArrayBindingPattern(name)) return copied.kind === "array";
    if (copied.kind !== "record") return false;
    return name.elements.every((el) => {
      const key = el.propertyName ?? el.name;
      if (el.dotDotDotToken !== undefined || key === undefined || el.name === undefined || !ts.isIdentifier(key) || !copied.fields.has(key.text)) return false;
      const sub = copied.fields.get(key.text)!;
      return sub === null || this.bind(el.name, sub, scope);
    });
  }

  /** Is the value of the expression `at` only read where it stands? */
  value(at: ts.Node, copied: Copied): boolean {
    const up = at.parent;
    if (ts.isParenthesizedExpression(up) || ts.isNonNullExpression(up)) return this.value(up, copied);
    if (ts.isPropertyAccessExpression(up)) return up.expression === at && this.member(up, copied);
    if (ts.isElementAccessExpression(up)) {
      return up.expression === at && copied.kind === "array" && this.life.until !== "read" &&
        this.reads.isNumber(up.argumentExpression) && isPlainRead(up);
    }
    if (ts.isBinaryExpression(up)) {
      const other = up.left === at ? up.right : up.left;
      switch (up.operatorToken.kind) {
        case ts.SyntaxKind.QuestionQuestionToken:
        case ts.SyntaxKind.BarBarToken:
          return this.value(up, copied);
        case ts.SyntaxKind.AmpersandAmpersandToken:
          return up.left === at || this.value(up, copied);
        case ts.SyntaxKind.EqualsEqualsToken:
        case ts.SyntaxKind.EqualsEqualsEqualsToken:
        case ts.SyntaxKind.ExclamationEqualsToken:
        case ts.SyntaxKind.ExclamationEqualsEqualsToken:
          return isNothing(other);
        default:
          return false;
      }
    }
    if (ts.isConditionalExpression(up)) return up.condition === at || this.value(up, copied);
    if (ts.isPrefixUnaryExpression(up)) return up.operator === ts.SyntaxKind.ExclamationToken;
    if (ts.isIfStatement(up) || ts.isExpressionStatement(up)) return true;
    if (this.life.until === "read") return false;
    if (ts.isVariableDeclaration(up)) {
      const scope = up.initializer === at ? scopeOf(up) : null;
      return scope !== null && this.bind(up.name, copied, scope);
    }
    if (copied.kind !== "array") return false;
    if (ts.isForOfStatement(up)) return up.expression === at && up.awaitModifier === undefined;
    if (!ts.isSpreadElement(up)) return false;
    const into = up.parent;
    return isPlainRead(up) && (ts.isArrayLiteralExpression(into) || ts.isCallExpression(into) || ts.isNewExpression(into));
  }

  /** `value.name`: a field or a method the copy has as the original does. */
  private member(at: ts.PropertyAccessExpression, copied: Copied): boolean {
    const name = at.name.text;
    if (!ts.isIdentifier(at.name) || !isWrittenNowhere(at)) return false;
    if (copied.kind === "record") {
      if (!copied.fields.has(name)) return false;
      const sub = copied.fields.get(name)!;
      return sub === null ? isPlainRead(at) : this.value(at, sub);
    }
    if (name === "length") return true;
    const call = at.parent;
    if (this.life.until === "read" || !ts.isCallExpression(call) || call.expression !== at) return false;
    if (ARRAY_READS.has(name)) return true;
    const most = ARRAY_LOOPS.get(name);
    const callback = most === undefined ? null : this.reads.callback(call.arguments[0], most);
    if (callback === null) return false;
    // (A function that knows its own name can keep itself for later.)
    const { inline } = callback;
    if (inline !== null && (ts.isArrowFunction(inline) || inline.name === undefined) && runsThrough(inline)) this.runNow.add(inline);
    return true;
  }
}

/** Is a part of a value, itself no copy, read there: not written to, and not
 * called, which would hand on the value as `this`? */
function isPlainRead(at: ts.Node): boolean {
  let n = at;
  let up = n.parent;
  while (ts.isParenthesizedExpression(up) || ts.isNonNullExpression(up) || ts.isAsExpression(up) || ts.isSatisfiesExpression(up) || ts.isTypeAssertion(up)) [n, up] = [up, up.parent];
  if ((ts.isCallExpression(up) || ts.isNewExpression(up)) && up.expression === n) return false;
  if (ts.isTaggedTemplateExpression(up) && up.tag === n) return false;
  return isWrittenNowhere(at);
}

/** Is `at` on no left side, up to the statement it is in? (What is only read
 * inside a target, an index say, counts as written.) */
function isWrittenNowhere(at: ts.Node): boolean {
  for (let n = at, up = n.parent; up !== undefined; [n, up] = [up, up.parent]) {
    if (ts.isBinaryExpression(up) && up.left === n &&
      up.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && up.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return false;
    if ((ts.isForOfStatement(up) || ts.isForInStatement(up)) && up.initializer === n) return false;
    if (ts.isPostfixUnaryExpression(up) || ts.isDeleteExpression(up)) return false;
    if (ts.isPrefixUnaryExpression(up) && (up.operator === ts.SyntaxKind.PlusPlusToken || up.operator === ts.SyntaxKind.MinusMinusToken)) return false;
    if (ts.isFunctionLike(up) || ts.isBlock(up) || ts.isSourceFile(up)) return true;
  }
  return true;
}

/** Where the names of a `const` or `let` declaration can be written, or null:
 * a `var`, a `using`, an export. */
function scopeOf(d: ts.VariableDeclaration): ts.Node | null {
  const list = d.parent;
  if (!ts.isVariableDeclarationList(list) || (list.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0 || (list.flags & ts.NodeFlags.Using) !== 0) return null;
  const at = list.parent;
  if (ts.isForStatement(at)) return at;
  if (!ts.isVariableStatement(at) || modified(at, ts.SyntaxKind.ExportKeyword)) return null;
  const around = at.parent;
  if (ts.isBlock(around) || ts.isSourceFile(around)) return around;
  return ts.isCaseClause(around) || ts.isDefaultClause(around) ? around.parent : null;
}

/** Is the identifier a property's name, no use of a variable? */
function isPropertyName(id: ts.Identifier): boolean {
  const up = id.parent;
  if (ts.isPropertyAccessExpression(up)) return up.name === id;
  if (ts.isBindingElement(up)) return up.propertyName === id;
  return (ts.isPropertyAssignment(up) || ts.isMethodDeclaration(up) || ts.isPropertyDeclaration(up) || ts.isGetAccessor(up) || ts.isSetAccessor(up)) && up.name === id;
}
