/* Which objects of a program may have a conversion of their own, a
 * `valueOf`, a `toString` or a `[Symbol.toPrimitive]` the program wrote
 * (SEMANTICS.md S083), from every place its source spells one of the names.
 *
 *   - a class member, or an assignment to an instance's or to the
 *     prototype's property: the class (so its subclasses too);
 *   - a static member, or an assignment to a class value's property: the
 *     class value;
 *   - an assignment to a function's property: any function;
 *   - a member of an object literal: any record that literal could be, seen
 *     through a narrower type (`Carrier`), or any at all where a spread, a
 *     rest or `Object.assign` can move the member on;
 *   - an assignment to another object's property: any record.
 *
 * A place this cannot attribute (a receiver of type `any`, a name held in a
 * string) counts for every object. Reading or calling one, a type's member
 * and a variable of that name define nothing. */
import type { Lowerer } from "../lowerer.js";
import * as ts from "../../ts7/adapter.js";
import { walkPreorder } from "../../ts7/ast.js";

export interface ConversionFacts {
  /** Any object may have one. */
  all: boolean;
  /** Any function may. */
  functions: boolean;
  /** Any record may. */
  records: boolean;
  /** The property names of each literal that has one. */
  carriers: ReadonlySet<string>[];
  /** The classes (by declKey) whose instances may, and whose values may. */
  classes: Set<string>;
  statics: Set<string>;
  /** Can the program make an object without a prototype, which converts to
   * nothing (Node's TypeError)? */
  nullProto: boolean;
  /** Does a literal have one that calling the member its type shows does not
   * settle: a `[Symbol.toPrimitive]`, which no type shows and which comes
   * first, or a function that may ask for its receiver? */
  hidden: boolean;
}

const NAME = /^(?:valueOf|toString)$/;
const SPELLED = /\b(?:valueOf|toString|toPrimitive)\b/;
/** What copies or links an object's members without spelling them. */
const MOVES: ReadonlySet<string> = new Set(["assign", "defineProperties", "fromEntries", "setPrototypeOf", "create", "__proto__"]);
/** What makes an object without a prototype (`groups` a RegExp's match). */
const NULL_PROTO: ReadonlySet<string> = new Set(["create", "setPrototypeOf", "__proto__", "groupBy", "parseArgs", "groups"]);
const MAY_MOVE = /\.\.\.|\b(?:assign|defineProperties|fromEntries|setPrototypeOf|create|__proto__)\b/;
const MAY_NULL = /\b(?:create|setPrototypeOf|__proto__|groupBy|parseArgs|groups)\b/;

const known = new WeakMap<Lowerer, ConversionFacts>();

/** A declaration's name for a set: the same node whatever handle holds it. */
export const declKey = (n: ts.Node): string => `${n.getSourceFile().fileName}:${n.pos}`;

export function conversionFacts(L: Lowerer): ConversionFacts {
  let facts = known.get(L);
  if (facts === undefined) known.set(L, (facts = new Scan(L).facts));
  return facts;
}

/** May converting an object run code the program wrote? */
export function definesConversion(L: Lowerer): boolean {
  const f = conversionFacts(L);
  return f.all || f.functions || f.records || f.carriers.length > 0 || f.classes.size > 0 || f.statics.size > 0;
}

/** May a function or a class with a dynamic form have a conversion that
 * form does not know? */
export function functionMayConvert(L: Lowerer): boolean {
  const f = conversionFacts(L);
  return f.all || f.functions || f.statics.size > 0;
}

/** `n` without the parentheses and casts around it. */
function bare(n: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertion(n)) n = n.expression;
  return n;
}

/** The parentheses and casts around `n`, and it. */
function wrapped(n: ts.Node): ts.Node {
  for (;;) {
    const p = n.parent;
    if (!(ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isSatisfiesExpression(p) || ts.isTypeAssertion(p))) return n;
    n = p;
  }
}

/** Is the member access `n` written: assigned, stepped, or a target of a
 * destructuring or a loop? */
function isWritten(n: ts.Node): boolean {
  const at = wrapped(n);
  const p = at.parent;
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    return p.left === at && op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment;
  }
  if (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) return p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken;
  if (ts.isForOfStatement(p) || ts.isForInStatement(p)) return p.initializer === at;
  if (ts.isArrayLiteralExpression(p)) return isWritten(p);
  if (ts.isSpreadElement(p) || ts.isSpreadAssignment(p)) return isWritten(p.parent);
  if (ts.isPropertyAssignment(p) && p.initializer === at) return isWritten(p.parent);
  return false;
}

const isStringNode = (n: ts.Node): n is ts.StringLiteralLike => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);

class Scan {
  readonly facts: ConversionFacts = { all: false, functions: false, records: false, carriers: [], classes: new Set(), statics: new Set(), nullProto: false, hidden: false };
  /** Does an own property hold one, which a spread copies (a class's method
   * is its prototype's)? */
  private own = false;

  constructor(private readonly L: Lowerer) {
    const files = [...new Set([...L.moduleOrder, ...L.program.getSourceFiles()])].filter((sf) => !sf.isDeclarationFile);
    for (const sf of files) {
      if (SPELLED.test(sf.text)) walkPreorder(sf, (n) => this.spelled(n));
      if (MAY_NULL.test(sf.text)) walkPreorder(sf, (n) => this.nullProto(n));
    }
    if (this.own) for (const sf of files) if (MAY_MOVE.test(sf.text)) walkPreorder(sf, (n) => this.moved(n));
  }

  private nullProto(n: ts.Node): void {
    if (!(ts.isIdentifier(n) || isStringNode(n)) || !NULL_PROTO.has(n.text)) return;
    const p = n.parent;
    const access = ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p) ? p : null;
    // (The two common names count only where they are read off an object.)
    if (n.text === "groups" && access === null && !ts.isBindingElement(p)) return;
    if (n.text === "create" && !ts.isBindingElement(p) && !(access !== null && ts.isIdentifier(access.expression) && access.expression.text === "Object")) return;
    this.facts.nullProto = true;
  }

  /** A member moved on without its name, in a program where an own property
   * holds a conversion. */
  private moved(n: ts.Node): void {
    if (ts.isSpreadAssignment(n) || (ts.isBindingElement(n) && n.dotDotDotToken !== undefined && ts.isObjectBindingPattern(n.parent))) this.facts.records = true;
    if (!(ts.isIdentifier(n) || isStringNode(n)) || !MOVES.has(n.text)) return;
    this.facts.records = true;
    const access = n.parent;
    if (!ts.isPropertyAccessExpression(access) || access.name !== n) return;
    const call = wrapped(access).parent;
    if (ts.isCallExpression(call) && n.text !== "create" && n.text !== "fromEntries" && call.arguments[0] !== undefined) this.receiver(call.arguments[0]);
    if (n.text === "__proto__") this.receiver(access.expression);
  }

  private spelled(n: ts.Node): void {
    if (ts.isIdentifier(n)) {
      if (NAME.test(n.text)) this.identifier(n);
      else if (n.text === "toPrimitive") this.symbol(n);
    } else if (isStringNode(n) && SPELLED.test(n.text)) this.text(n);
  }

  private identifier(n: ts.Identifier): void {
    const p = n.parent;
    if (ts.isPropertyAccessExpression(p)) {
      if (p.name === n && isWritten(p)) this.receiver(p.expression);
    } else this.member(n);
  }

  /** `Symbol.toPrimitive`, and any other use of the name. */
  private symbol(n: ts.Identifier): void {
    const p = n.parent;
    if (ts.isPropertySignature(p)) return;
    this.facts.hidden = true;
    if (!ts.isPropertyAccessExpression(p) || p.name !== n) {
      this.facts.all = true;
      return;
    }
    this.key(p);
  }

  private text(n: ts.StringLiteralLike): void {
    if (NAME.test(n.text)) this.key(n);
    // (A sentence that mentions one is no key.)
    else if (!/\s/.test(n.text)) this.facts.all = true;
  }

  /** The key `n` (a string, or `Symbol.toPrimitive`) where it is used. */
  private key(n: ts.Expression): void {
    const at = wrapped(n);
    const p = at.parent;
    if (ts.isComputedPropertyName(p)) this.member(p);
    else if (ts.isElementAccessExpression(p) && p.argumentExpression === at) {
      if (isWritten(p)) this.receiver(p.expression);
    } else if (ts.isCallExpression(p) && p.arguments[1] === at && this.isDefine(p.expression)) this.receiver(p.arguments[0]!);
    else if (ts.isLiteralTypeNode(p) || ts.isCaseClause(p) || (ts.isBinaryExpression(p) && this.compares(p))) return;
    else if (!this.member(at)) this.facts.all = true;
  }

  private compares(p: ts.BinaryExpression): boolean {
    const op = p.operatorToken.kind;
    return op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken ||
      op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.InKeyword;
  }

  private isDefine(callee: ts.Expression): boolean {
    const f = bare(callee);
    return ts.isPropertyAccessExpression(f) && ts.isIdentifier(f.expression) && (f.expression.text === "Object" || f.expression.text === "Reflect") && (f.name.text === "defineProperty" || f.name.text === "set");
  }

  /** The member named by `name`, where it is one's name: true. */
  private member(name: ts.Node): boolean {
    const at = name.parent;
    if ((at as { name?: ts.Node }).name !== name) return false;
    if (ts.isParameter(at)) {
      // (A parameter property declares a field.)
      if (ts.isConstructorDeclaration(at.parent) && ts.getCombinedModifierFlags(at) !== 0) this.ofClass(at.parent.parent, false, true);
      return true;
    }
    const owner = at.parent;
    if (ts.isObjectLiteralExpression(owner)) this.literal(owner);
    else if (ts.isClassDeclaration(owner) || ts.isClassExpression(owner)) {
      this.ofClass(owner, (ts.getCombinedModifierFlags(at as ts.Declaration) & ts.ModifierFlags.Static) !== 0, ts.isPropertyDeclaration(at));
    }
    return true;
  }

  private ofClass(decl: ts.Node, isStatic: boolean, own: boolean): void {
    (isStatic ? this.facts.statics : this.facts.classes).add(declKey(decl));
    if (own) this.own = true;
  }

  private literal(o: ts.ObjectLiteralExpression): void {
    this.own = true;
    const names = new Set<string>();
    for (const m of o.properties) {
      // (A literal's method takes no `this`: object-literal-members.ts.)
      const plain = ts.isSpreadAssignment(m) || ts.isMethodDeclaration(m) || (ts.isPropertyAssignment(m) && ts.isArrowFunction(bare(m.initializer)));
      if (!plain && SPELLED.test(m.name.getText())) this.facts.hidden = true;
      const key = ts.isSpreadAssignment(m) ? undefined : m.name;
      const name = key === undefined ? undefined : ts.isComputedPropertyName(key) ? bare(key.expression) : key;
      if (name !== undefined && (isStringNode(name) || ts.isNumericLiteral(name) || (ts.isIdentifier(name) && name === key))) names.add(name.text);
      // (A symbol is no name a record type can ask for.)
      else if (name === undefined || !(ts.isPropertyAccessExpression(name) && name.name.text === "toPrimitive")) this.facts.records = true;
    }
    this.facts.carriers.push(names);
  }

  /** The object `e` is given a conversion. */
  private receiver(e: ts.Expression): void {
    this.own = true;
    const x = bare(e);
    if (x.kind === ts.SyntaxKind.ThisKeyword) {
      let at: ts.Node = x;
      let isStatic = false;
      while (at.parent !== undefined && !ts.isClassDeclaration(at) && !ts.isClassExpression(at)) {
        if (ts.isFunctionDeclaration(at) || ts.isFunctionExpression(at) || ts.isObjectLiteralExpression(at)) break;
        if (ts.isClassStaticBlockDeclaration(at) || (ts.getCombinedModifierFlags(at as ts.Declaration) & ts.ModifierFlags.Static) !== 0) isStatic = true;
        at = at.parent;
      }
      if (ts.isClassDeclaration(at) || ts.isClassExpression(at)) this.ofClass(at, isStatic, true);
      else this.facts.all = true;
      return;
    }
    if (ts.isPropertyAccessExpression(x) && x.name.text === "prototype" && this.isFunction(this.L.checker.getTypeAtLocation(bare(x.expression)))) {
      // A function's instances are dynamic objects, which find it at run
      // time; only a record made from one does not.
      this.facts.records = true;
      return;
    }
    this.typed(this.L.checker.getTypeAtLocation(x));
  }

  /** A function of the program that is no class? */
  private isFunction(t: ts.Type): boolean {
    const symbol = t.getSymbol();
    const decls = symbol === undefined ? [] : this.L.checker.declarationsOf(symbol);
    return decls.length > 0 && decls.every((d) => (ts.isFunctionDeclaration(d) || ts.isFunctionExpression(d)) && !d.getSourceFile().isDeclarationFile);
  }

  private typed(t: ts.Type): void {
    const F = ts.TypeFlags;
    if (t.isUnionType()) {
      for (const a of t.getTypes()) this.typed(a);
      return;
    }
    if ((t.flags & (F.Undefined | F.Null | F.Void | F.Never)) !== 0) return;
    const symbol = t.getSymbol();
    const decls = symbol === undefined ? [] : this.L.checker.declarationsOf(symbol);
    if ((t.flags & F.Object) === 0 || this.L.checker.isArrayLikeType(t) || decls.some((d) => d.getSourceFile().isDeclarationFile)) {
      this.facts.all = true;
      return;
    }
    const callable = this.L.checker.getCallSignatures(t).length > 0;
    const constructs = this.L.checker.getConstructSignatures(t).length > 0;
    const classes = decls.filter((d) => ts.isClassDeclaration(d) || ts.isClassExpression(d));
    if (classes.length > 0) for (const d of classes) (constructs ? this.facts.statics : this.facts.classes).add(declKey(d));
    // (A class value seen through another type is any class's.)
    else if (constructs) this.facts.all = true;
    else if (callable) this.facts.functions = true;
    else this.facts.records = true;
  }
}
