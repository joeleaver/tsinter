/* What an options argument that is a binding names (`new Readable(opts)`):
 * the literal its `const` holds (followOptionsArg), and the property writes
 * of the program (propWrites), since a write to the object after the
 * literal must be known. Built once, lazily (the emitterEvents pre-pass
 * precedent). The scan walks code that may never run, so it asks only
 * peekValueSymbol: it reports nothing and changes nothing. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isCheckerPanic } from "../../../diagnostics/registry/process.js";

export interface PropWrites {
  /** The symbols an assignment or a `delete` goes through (`opts.read =
   * f`, `opts["x"] op= v`, `delete opts.y`): a const-initialized options
   * record whose symbol appears here cannot be followed to its literal --
   * the runtime record and the compile-time walk would split-brain. */
  symbols: Set<ts.Symbol>;
  /** The names written on any object, `++` and `--` and the targets of a
   * destructuring included: an alias (`change(opts)`, where `change`
   * writes `p.highWaterMark`) may write a member of that name. */
  names: Set<string>;
  /** Is a member written whose name the text does not give (`o[k] = v`,
   * Object.assign, Object.defineProperty, Reflect.set)? */
  anyName: boolean;
}

/** The names whose mention means a builtin may write a member the text does
 * not name, however it is reached (`const { assign } = Object`). */
const WRITERS: ReadonlySet<string> = new Set([
  "assign", "defineProperty", "defineProperties", "setPrototypeOf", "Reflect", "__defineGetter__", "__defineSetter__",
]);

type Member = ts.PropertyAccessExpression | ts.ElementAccessExpression;
const isMember = (e: ts.Node): e is Member => ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e);

export function propWrites(L: Lowerer): PropWrites {
  const holder = L as unknown as { streamPropWrites?: PropWrites };
  if (holder.streamPropWrites) return holder.streamPropWrites;
  const out: PropWrites = { symbols: new Set(), names: new Set(), anyName: false };
  const noteName = (target: Member): void => {
    if (ts.isPropertyAccessExpression(target)) out.names.add(target.name.text);
    else if (target.argumentExpression !== undefined && ts.isStringLiteralLike(target.argumentExpression)) out.names.add(target.argumentExpression.text);
    else if (target.argumentExpression === undefined || !ts.isNumericLiteral(target.argumentExpression)) out.anyName = true;
  };
  const noteSymbol = (target: ts.Expression): void => {
    let base = target;
    while (isMember(base)) base = base.expression;
    if (!ts.isIdentifier(base)) return;
    try {
      const sym = L.peekValueSymbol(base);
      if (sym) out.symbols.add(sym);
    } catch (e) {
      if (!isCheckerPanic(e)) throw e; // else: not a candidate
    }
  };
  /** The members a target writes: itself (`(o.x) = v`, `o!.x = v`), or
   * every one inside a pattern (its defaults' reads too, which only makes
   * the answer larger). */
  const noteTargets = (target: ts.Node): void => {
    let e = target;
    while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertion(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (isMember(e)) noteName(e);
    else if (ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e)) {
      ts.walkPreorder(e, (n) => {
        if (isMember(n)) noteName(n);
      });
    }
  };
  const walk = (node: ts.Node): void => {
    ts.forEachChild(node, walk);
    if (ts.isBinaryExpression(node)
      && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      noteTargets(node.left);
      if (isMember(node.left)) noteSymbol(node.left);
    } else if (ts.isDeleteExpression(node)) {
      noteTargets(node.expression);
      noteSymbol(node.expression);
    } else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      noteTargets(node.operand);
    } else if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      noteTargets(node.initializer);
    } else if (ts.isIdentifier(node) && WRITERS.has(node.text)) {
      out.anyName = true;
    }
  };
  for (const sf of L.program.getSourceFiles()) if (!sf.isDeclarationFile) walk(sf);
  holder.streamPropWrites = out;
  return out;
}

/** Follows a non-literal options argument to its compile-time object
 * literal: a chain of const-declared, initialized variables ending at an
 * object literal (`const opts = { read() {} }; new Readable(opts)`).
 * Lowering the literal's callbacks at every construction site is sound for
 * scoping — the declaration's scope is an ancestor of every use site, so
 * each identifier in a callback body resolves to the identical binding
 * and captures it the ordinary way — and sound for identity because a
 * followed symbol is checked against the program's property mutations
 * (propWrites). An option's value whose expression may answer otherwise the
 * second time is read where the literal put it (option-capture.ts).
 * Returns the argument unchanged when the chain breaks; `undefined`/null
 * arguments answer null (Node's `if (options)` guard — all defaults).
 * `holders` collects the bindings followed, the argument's own first.
 * `scan`: the construction is only looked at, not lowered, so nothing is
 * reported for the bindings (peekValueSymbol). */
export function followOptionsArg(L: Lowerer, arg: ts.Expression | undefined, holders: ts.Identifier[] = [], scan = false): ts.Expression | null | undefined {
  let node: ts.Expression | undefined = arg;
  for (let hops = 0; node !== undefined && hops < 16; hops++) {
    if (ts.isObjectLiteralExpression(node)) return node;
    if (ts.isParenthesizedExpression(node)) {
      node = node.expression;
      continue;
    }
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (!ts.isIdentifier(node)) return node;
    if (node.text === "undefined") return null;
    let sym: ts.Symbol | null;
    try {
      sym = scan ? L.peekValueSymbol(node) : L.resolveValueSymbol(node);
    } catch {
      return node;
    }
    const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (!sym || !decl || !ts.isVariableDeclaration(decl) || decl.initializer === undefined) return node;
    if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return node;
    if (propWrites(L).symbols.has(sym)) return node;
    holders.push(node);
    node = decl.initializer;
  }
  return node;
}
