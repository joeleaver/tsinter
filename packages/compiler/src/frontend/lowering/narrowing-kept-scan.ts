/* What the code of a file does to the references whose narrowed value is
 * remembered (narrowing-kept.ts): where it reads and writes them, which
 * variables are never written again, and where a remembered value would not
 * be the one TypeScript's type came from. */
import * as ts from "../ts7/adapter.js";
import type { NarrowingFacts } from "../narrowing/index.js";
import type { Ref } from "../narrowing/refs.js";
import { isReferenceRead } from "../narrowing/stale-reads.js";
import { climb, isWriteTarget } from "../narrowing/syntax.js";
import type { WideUses } from "./narrowing-use.js";

/** One function's accesses to one reference. */
export interface Accesses {
  readonly reads: ts.Node[];
  /** `x = v` and `let x: T = v`. */
  readonly stores: ts.Node[];
}

export class KeptScan {
  /** Function, then reference key. */
  readonly accesses = new Map<ts.Node, Map<string, Accesses>>();
  /** The writes of a variable besides its declaration. */
  private readonly writes = new Map<number, ts.Node[]>();
  /** References whose remembered value can't be relied on, by key. */
  private readonly unreliable = new Set<string>();

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly facts: NarrowingFacts,
    private readonly uses: WideUses,
    private readonly file: ts.SourceFile,
  ) {
    ts.walkPreorder(file, (n) => {
      this.visit(n);
      return undefined;
    });
  }

  isUnreliable(key: string): boolean {
    return this.unreliable.has(key);
  }

  /** Can no write replace the value the variable `ref`, read at `node`, had
   * when it was narrowed? It has no write but its declaration; or the read
   * is a closure's, which is made after the last of them. */
  neverReplaced(ref: Ref, node: ts.Node): boolean {
    if (ref.rootVar === null || ref.steps.length > 0) return false;
    const symbol = this.checker.getSymbolAtLocation(node);
    const decls = symbol === undefined ? [] : this.checker.declarationsOf(symbol);
    const d = decls[0];
    if (decls.length !== 1 || d === undefined || d.getSourceFile() !== this.file) return false;
    if (!ts.isVariableDeclaration(d) && !ts.isParameterDeclaration(d) && !ts.isBindingElement(d)) return false;
    const writes = this.writes.get(ref.rootVar) ?? [];
    if (writes.length === 0) return true;
    const home = ts.isParameterDeclaration(d) ? d.parent : functionOf(d);
    const closure = closureIn(home, node);
    if (closure === null || writes.some((w) => functionOf(w) !== home || w.pos > closure.pos)) return false;
    // A loop runs a write that stands before the closure after it, too.
    for (let p = closure.parent; p !== home && p !== undefined; p = p.parent) {
      if (isLoop(p) && writes.some((w) => w.pos >= p.pos && w.end <= p.end)) return false;
    }
    return true;
  }

  private of(node: ts.Node, key: string): Accesses {
    const f = functionOf(node);
    let byKey = this.accesses.get(f);
    if (byKey === undefined) this.accesses.set(f, (byKey = new Map<string, Accesses>()));
    let a = byKey.get(key);
    if (a === undefined) byKey.set(key, (a = { reads: [], stores: [] }));
    return a;
  }

  private visit(n: ts.Node): void {
    if (ts.isVariableDeclaration(n)) this.declaration(n);
    else if (ts.isBinaryExpression(n)) this.binary(n);
    else if (ts.isSwitchStatement(n)) {
      for (const c of n.caseBlock.clauses) if (ts.isCaseClause(c)) this.comparison(n.expression, c.expression);
    } else if (ts.isCallExpression(n) && this.isTypeTest(n)) this.laterOperands([n.expression, ...n.arguments]);
    if (!isReferenceRead(n)) return;
    const ref = this.facts.refOf(n);
    if (ref === null) return;
    if (!isWriteTarget(n) && !isPatternTarget(n)) {
      this.of(n, ref.key).reads.push(n);
      return;
    }
    if (ref.steps.length === 0 && ref.rootVar !== null) {
      const known = this.writes.get(ref.rootVar);
      if (known === undefined) this.writes.set(ref.rootVar, [n]);
      else known.push(n);
    }
    const { node, parent } = climb(n);
    if (ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && !isPatternTarget(n)) this.of(n, ref.key).stores.push(n);
    else this.unreliable.add(ref.key);
  }

  private declaration(d: ts.VariableDeclaration): void {
    if (d.initializer === undefined) return;
    // `const is = isA(this.s)`, `const k = this.s.k`, `const { k } = this.s`:
    // a later test of the variable narrows the reference by the value it
    // had here, which reads in between no longer tell.
    const init = bare(d.initializer);
    const boolean = (this.checker.getTypeAtLocation(init).flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !== 0;
    if (boolean) this.distrustWithin(init);
    else if (ts.isObjectBindingPattern(d.name) || ts.isArrayBindingPattern(d.name)) this.distrustChain(init);
    else if (ts.isPropertyAccessExpression(init) || ts.isElementAccessExpression(init)) this.distrustChain(init.expression);
    if (!ts.isIdentifier(d.name) || d.type === undefined) return;
    const ref = this.facts.refOf(d.name);
    if (ref === null) return;
    this.of(d, ref.key).stores.push(d);
    if (this.typeFromStale(d.initializer)) this.unreliable.add(ref.key);
  }

  private binary(b: ts.BinaryExpression): void {
    switch (b.operatorToken.kind) {
      case ts.SyntaxKind.EqualsToken:
        if (this.typeFromStale(b.right)) this.distrust(b.left);
        return;
      // Each operand is a test of its own, made in order.
      case ts.SyntaxKind.AmpersandAmpersandToken:
      case ts.SyntaxKind.BarBarToken:
      case ts.SyntaxKind.QuestionQuestionToken:
      case ts.SyntaxKind.CommaToken:
        return;
      case ts.SyntaxKind.EqualsEqualsToken:
      case ts.SyntaxKind.EqualsEqualsEqualsToken:
      case ts.SyntaxKind.ExclamationEqualsToken:
      case ts.SyntaxKind.ExclamationEqualsEqualsToken:
        this.comparison(b.left, b.right);
        return;
      case ts.SyntaxKind.InstanceOfKeyword:
      case ts.SyntaxKind.InKeyword:
        this.laterOperands([b.left, b.right]);
        return;
      default:
        return;
    }
  }

  /** `x === y`, `x.k === y.k`: each side takes the other's type, which is
   * false where that one was itself replaced. */
  private comparison(a: ts.Expression, b: ts.Expression): void {
    if (this.typeFromStale(b)) this.distrustChain(a);
    if (this.typeFromStale(a)) this.distrustChain(b);
    this.laterOperands([a, b]);
  }

  /** A call of a type predicate or an assertion function. */
  private isTypeTest(call: ts.CallExpression): boolean {
    const signature = this.checker.getResolvedSignature(call);
    return signature !== undefined && this.checker.getTypePredicateOfSignature(signature) !== undefined;
  }

  /** `x.k === (x = other, "a")`: the test is of the value read first, and
   * the reference was read or written again before it was made. */
  private laterOperands(operands: readonly ts.Expression[]): void {
    const seen = new Set<string>();
    for (const o of operands) {
      const simple = !runsCode(o);
      const here: string[] = [];
      ts.walkPreorder(o, (n) => {
        const ref = isReferenceRead(n) ? this.facts.refOf(n) : null;
        if (ref === null) return undefined;
        if (!simple && seen.has(ref.key)) this.unreliable.add(ref.key);
        here.push(ref.key);
        return undefined;
      });
      for (const k of here) seen.add(k);
    }
  }

  /** May the type of `e` come from a narrowing that no longer holds? Only
   * where the value is handed on without a test of its own: every use that
   * depends on the type is tested where it stands. */
  private typeFromStale(e: ts.Expression): boolean {
    const n = bare(e);
    if (ts.isConditionalExpression(n)) return this.typeFromStale(n.whenTrue) || this.typeFromStale(n.whenFalse);
    if (ts.isBinaryExpression(n)) return this.typeFromStale(n.right) || (n.operatorToken.kind !== ts.SyntaxKind.CommaToken && this.typeFromStale(n.left));
    if (!ts.isIdentifier(n) && !ts.isPropertyAccessExpression(n) && !ts.isElementAccessExpression(n)) return false;
    if (this.facts.isNarrowedRead(n) && this.facts.verdictOf(n) !== "proven") return true;
    if (ts.isIdentifier(n) || !this.typeFromStale(n.expression)) return false;
    // The member has one type in every member of the union.
    const declared = this.uses.declaredType(bare(n.expression));
    const name = ts.isPropertyAccessExpression(n) ? n.name.text : null;
    const member = declared === null || name === null ? undefined : this.checker.getPropertyOfType(this.checker.getNonNullableType(declared), name);
    return member === undefined || this.checker.getTypeOfSymbol(member) !== this.checker.getTypeAtLocation(n);
  }

  private distrust(e: ts.Node): void {
    const ref = this.facts.refOf(bare(e));
    if (ref !== null) this.unreliable.add(ref.key);
  }

  /** `a.b.c` and the references it is read through. */
  private distrustChain(e: ts.Node): void {
    for (let n = bare(e); ; n = bare(n.expression)) {
      this.distrust(n);
      if (!ts.isPropertyAccessExpression(n) && !ts.isElementAccessExpression(n)) return;
    }
  }

  private distrustWithin(e: ts.Node): void {
    ts.walkPreorder(e, (n) => {
      if (isReferenceRead(n)) this.distrust(n);
      return undefined;
    });
  }
}

/** The function whose activation runs `node`, or the file. */
export function functionOf(node: ts.Node): ts.Node {
  let n = node.parent;
  while (n !== undefined && !ts.isFunctionLike(n) && !ts.isSourceFile(n) && !ts.isPropertyDeclaration(n) && !ts.isClassStaticBlockDeclaration(n)) n = n.parent;
  return n ?? node;
}

const isLoop = (n: ts.Node): boolean => ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n);

/** The outermost function in `home` whose code `node` is, or null for
 * `home`'s own code. */
function closureIn(home: ts.Node, node: ts.Node): ts.Node | null {
  let closure: ts.Node | null = null;
  for (let f = functionOf(node); f !== home; f = functionOf(f)) {
    if (ts.isSourceFile(f)) return null;
    closure = f;
  }
  return closure;
}

function bare(n: ts.Node): ts.Node {
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n) || ts.isTypeAssertion(n)) n = n.expression;
  return n;
}

/** Can evaluating `e` write something or run the program's code? */
function runsCode(e: ts.Node): boolean {
  let runs = false;
  ts.walkPreorder(e, (n) => {
    if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n) || ts.isAwaitExpression(n) || ts.isYieldExpression(n) || isWriteTarget(n)) runs = true;
    return undefined;
  });
  return runs;
}

/** `[x] = v`, `({ x } = v)`, `for (x of v)`: written without a store of its
 * own in the code. */
function isPatternTarget(n: ts.Node): boolean {
  let at = climb(n);
  if ((ts.isForOfStatement(at.parent) || ts.isForInStatement(at.parent)) && at.parent.initializer === at.node) return true;
  let inside = false;
  for (;;) {
    const p = at.parent;
    if (ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p)) inside = true;
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.left === at.node) {
      if (inside) return true;
    } else if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === at.node) return inside;
    else if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p) && !ts.isSpreadElement(p) && !ts.isSpreadAssignment(p)) return false;
    at = climb(p);
  }
}
