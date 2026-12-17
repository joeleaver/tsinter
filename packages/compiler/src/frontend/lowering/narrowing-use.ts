/* Does anything depend on the narrowed type of a read whose value may have
 * been replaced? (docs/design/narrowing-after-calls.md §5.3, GH #660.)
 *
 * TypeScript computes types from the narrowed type of a read: a copy's, a
 * key's, a type argument. Where the value is another member of the union,
 * all of those are false, so such a read is tested (narrowing-member.ts).
 * Where the use gives the value to something that takes any member as it is
 * — a parameter or a variable declared with the whole union, a text, a
 * comparison — nothing false is derived, and a program that only prints or
 * passes on the replaced value runs as in Node without a test.
 *
 * Default deny: a use this file does not name depends on the type. */
import * as ts from "../ts7/adapter.js";
import { isWriteTarget } from "../narrowing/syntax.js";

/** How many copies (`const c = x`) a use is followed through. */
const MAX_COPIES = 4;

/** How deep a field's type is looked into for a literal. */
const MAX_DEPTH = 4;

export class WideUses {
  constructor(private readonly checker: ts.TypeChecker) {}

  /** Is every type TypeScript gives the code around `node` still true when
   * `node`, typed narrower, holds any value of `wide`? */
  isWide(node: ts.Node, wide: ts.Type, copies = 0): boolean {
    const p = node.parent;
    if (p === undefined) return false;
    if (ts.isParenthesizedExpression(p)) return this.isWide(p, wide, copies);
    if (ts.isExpressionStatement(p) || ts.isVoidExpression(p) || ts.isTypeOfExpression(p)) return true;
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === node) return this.memberIsWide(p, wide, copies);
    if (ts.isElementAccessExpression(p)) return this.keyIsWide(p, node, wide);
    if (ts.isTemplateSpan(p)) return !ts.isTaggedTemplateExpression(p.parent.parent) && this.staysText(p.parent);
    if (ts.isBinaryExpression(p)) return this.operandIsWide(p, node, wide);
    if (ts.isCaseClause(p) || ts.isSwitchStatement(p)) return true;
    if (ts.isIfStatement(p)) return p.expression === node;
    if (ts.isConditionalExpression(p)) return p.condition === node;
    if (ts.isPrefixUnaryExpression(p)) return p.operator === ts.SyntaxKind.ExclamationToken;
    if (ts.isVariableDeclaration(p)) return p.initializer === node && this.bindingIsWide(p, wide, copies);
    if (ts.isReturnStatement(p)) return this.returnIsWide(p, wide);
    if (ts.isArrowFunction(p) && p.body === node) return !isAsync(p) && p.type !== undefined && this.takes(p.type, wide);
    if (ts.isCallExpression(p)) return this.argumentIsWide(p, node, wide);
    if (ts.isPropertyAssignment(p) || ts.isArrayLiteralExpression(p)) return this.literalIsWide(node, wide);
    return false;
  }

  /** A value of `wide` is a value of `target`. */
  private accepts(target: ts.Type, wide: ts.Type): boolean {
    return target === wide || (target.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 || this.checker.isTypeAssignableTo(wide, target);
  }

  private takes(type: ts.TypeNode, wide: ts.Type): boolean {
    return this.accepts(this.checker.getTypeFromTypeNode(type), wide);
  }

  /** `x.m`: the members' `m` have one type, or the use of `x.m` takes the
   * type they have together. */
  private memberIsWide(access: ts.PropertyAccessExpression | ts.ElementAccessExpression, wide: ts.Type, copies: number): boolean {
    let name: string;
    if (ts.isPropertyAccessExpression(access)) name = access.name.text;
    else {
      const k = access.argumentExpression;
      if (!ts.isStringLiteral(k) && !ts.isNoSubstitutionTemplateLiteral(k) && !ts.isNumericLiteral(k)) return false;
      name = k.text;
    }
    const types = this.memberTypes(wide, name);
    const at = this.checker.getTypeAtLocation(access);
    return types.length > 0 && types.every((type) => {
      // A written member keeps no type of the object it is written to.
      if (isWriteTarget(access)) return this.accepts(at, type);
      if (type === at || this.accepts(at, type)) return true;
      // A method's own parameters and result are the narrowed member's.
      if (ts.isCallExpression(access.parent) && access.parent.expression === access) return false;
      return this.isWide(access, type, copies);
    });
  }

  /** The types `name` has in the values of `wide` that have it; none where
   * they are not known. A value without it keeps its own tag or class,
   * which the read's bridge tests, so it stops there.
   *
   * Where a member lacks `name`, though, a record of that member is also
   * held as another one when it has that one's fields besides its own
   * (`{ k: 'c', n: 9 }` as a `{ k: 'c' }`), and then its `n` is any value
   * the field can store: a literal counts as its string, number or boolean,
   * and a type with a literal inside is not known. An instance is only ever
   * held as its own class. */
  private memberTypes(wide: ts.Type, name: string): readonly ts.Type[] {
    const object = this.checker.getNonNullableType(wide);
    const everywhere = this.checker.getPropertyOfType(object, name);
    if (everywhere !== undefined) return [this.checker.getTypeOfSymbol(everywhere)];
    const members = object.isUnionType() ? object.getTypes() : [object];
    const having = members.flatMap((m) => {
      const own = this.checker.getPropertyOfType(m, name);
      return own === undefined ? [] : [this.checker.getTypeOfSymbol(own)];
    });
    if (members.every(isInstance)) return having;
    const types = having.map((t) => this.checker.getBaseTypeOfLiteralType(t));
    return types.every((t) => this.holdsNoLiteral(t)) ? types : [];
  }

  /** Does `t` say no more than what a value stored as it is made of: no
   * literal in it, at any depth? */
  private holdsNoLiteral(t: ts.Type, depth = 0): boolean {
    const value = this.checker.getNonNullableType(t);
    if (value === this.checker.getStringType() || value === this.checker.getNumberType() || (value.flags & ts.TypeFlags.Boolean) !== 0 || isInstance(value)) return true;
    if (depth >= MAX_DEPTH || (value.flags & ts.TypeFlags.Object) === 0) return false;
    if (this.checker.isArrayType(value)) return this.checker.getTypeArguments(value as ts.TypeReference).every((e) => this.holdsNoLiteral(e, depth + 1));
    const fields = this.checker.getPropertiesOfType(value);
    return (
      fields.length > 0 &&
      this.checker.getCallSignatures(value).length === 0 &&
      this.checker.getConstructSignatures(value).length === 0 &&
      fields.every((f) => !this.checker.declarationsOf(f).some((d) => d.getSourceFile().isDeclarationFile) && this.holdsNoLiteral(this.checker.getTypeOfSymbol(f), depth + 1))
    );
  }

  /** `table[x.k]`: every key `x.k` may be has an entry, of one type. Only
   * for a key read from its object, which is looked up as it is; a variable
   * with one literal for a type is read as the property of that name. */
  private keyIsWide(access: ts.ElementAccessExpression, key: ts.Node, wide: ts.Type): boolean {
    if (!ts.isPropertyAccessExpression(key) || isWriteTarget(access) || access.questionDotToken !== undefined) return false;
    const table = this.checker.getTypeAtLocation(access.expression);
    const at = this.checker.getTypeAtLocation(access);
    return (wide.isUnionType() ? wide.getTypes() : [wide]).every((k) => {
      if (!k.isStringLiteralType() && !k.isNumberLiteralType()) return false;
      const entry = this.checker.getPropertyOfType(table, String(k.value));
      return entry !== undefined && this.accepts(at, this.checker.getTypeOfSymbol(entry));
    });
  }

  private operandIsWide(p: ts.BinaryExpression, node: ts.Node, wide: ts.Type): boolean {
    switch (p.operatorToken.kind) {
      case ts.SyntaxKind.EqualsEqualsToken:
      case ts.SyntaxKind.ExclamationEqualsToken:
      case ts.SyntaxKind.EqualsEqualsEqualsToken:
      case ts.SyntaxKind.ExclamationEqualsEqualsToken:
        return true;
      // A text or a number, whichever of the literals it is.
      case ts.SyntaxKind.PlusToken:
        return (wide.flags & ts.TypeFlags.Union) === 0 || this.oneScalar(wide);
      // The target's own type, when nothing uses the assignment's value;
      // a later read of the target is after-stale, so tested itself.
      case ts.SyntaxKind.EqualsToken:
        return p.right === node && ts.isExpressionStatement(p.parent) && this.accepts(this.declaredType(p.left) ?? this.checker.getNeverType(), wide);
      default:
        return false;
    }
  }

  private oneScalar(t: ts.Type): boolean {
    return this.accepts(this.checker.getStringType(), t) || this.accepts(this.checker.getNumberType(), t);
  }

  /** `${x}` is typed string, except where a template type is asked of it. */
  private staysText(template: ts.Node): boolean {
    return this.checker.getTypeAtLocation(template).flags === ts.TypeFlags.String;
  }

  private bindingIsWide(d: ts.VariableDeclaration, wide: ts.Type, copies: number): boolean {
    if (d.type !== undefined) return this.takes(d.type, wide);
    if (ts.isObjectBindingPattern(d.name)) {
      return d.name.elements.every((e) => {
        if (e.dotDotDotToken !== undefined || e.initializer !== undefined || e.name === undefined || !ts.isIdentifier(e.name)) return false;
        const key = e.propertyName ?? e.name;
        if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) return false;
        const name = e.name;
        const symbol = this.checker.getSymbolAtLocation(name);
        const types = this.memberTypes(wide, key.text);
        return symbol !== undefined && types.length > 0 && types.every((type) => this.accepts(this.checker.getTypeOfSymbol(symbol), type) || this.copyIsWide(d, name, symbol, type, copies));
      });
    }
    if (!ts.isIdentifier(d.name)) return false;
    const symbol = this.checker.getSymbolAtLocation(d.name);
    return symbol !== undefined && this.copyIsWide(d, d.name, symbol, wide, copies);
  }

  /** `const c = x`: every use of `c` is wide. A `let` takes other values,
   * which its type also came from; a name other files can see is not
   * followed. */
  private copyIsWide(d: ts.VariableDeclaration, name: ts.Identifier, symbol: ts.Symbol, wide: ts.Type, copies: number): boolean {
    const list = d.parent;
    if (copies >= MAX_COPIES || !ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0 || !ts.isVariableStatement(list.parent)) return false;
    const statement = list.parent;
    if (statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true) return false;
    const scope = statement.parent;
    let wideEverywhere = true;
    ts.walkPreorder(scope, (n) => {
      if (!wideEverywhere || !ts.isIdentifier(n) || n === name || n.text !== name.text) return undefined;
      // `{ c }` and `export { c }`, `typeof c` in a type: the symbol asked
      // at the name may be another, so the spelling decides.
      if (ts.isShorthandPropertyAssignment(n.parent) || ts.isExportSpecifier(n.parent) || ts.isExportAssignment(n.parent) || ts.isTypeQueryNode(n.parent)) wideEverywhere = false;
      else if (this.checker.getSymbolAtLocation(n) === symbol && !this.isWide(n, wide, copies + 1)) wideEverywhere = false;
      return undefined;
    });
    return wideEverywhere;
  }

  private returnIsWide(p: ts.ReturnStatement, wide: ts.Type): boolean {
    let f: ts.Node | undefined = p.parent;
    while (f !== undefined && !ts.isFunctionLike(f)) f = f.parent;
    const type = (f as ts.FunctionLikeDeclaration | undefined)?.type;
    return type !== undefined && !isAsync(f!) && (f as ts.FunctionDeclaration).asteriskToken === undefined && this.takes(type, wide);
  }

  /** An argument of the program's own function, or of one that only shows
   * its arguments. Any other library function may go by a literal's type
   * (an encoding, an event's name). */
  private argumentIsWide(call: ts.CallExpression, node: ts.Node, wide: ts.Type): boolean {
    const i = call.arguments.indexOf(node as ts.Expression);
    if (i < 0) return false;
    const callee = call.expression;
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && this.fromLibrary(callee)) {
      const named = `${callee.expression.text}.${callee.name.text}`;
      return named === "JSON.stringify" ? i === 0 : callee.expression.text === "console";
    }
    if (ts.isIdentifier(callee) && callee.text === "String" && this.fromLibrary(callee)) return true;
    const signature = this.checker.getResolvedSignature(call);
    const decl = signature === undefined ? undefined : this.checker.signatureDeclaration(signature);
    if (signature === undefined || decl === undefined || decl.getSourceFile().isDeclarationFile) return false;
    const params = signature.getParameters();
    if (call.arguments.slice(0, i + 1).some((a) => ts.isSpreadElement(a))) return false;
    const param = params[i];
    const at = (decl as ts.FunctionLikeDeclaration).parameters[i];
    if (param === undefined || at === undefined || at.dotDotDotToken !== undefined) return false;
    return this.accepts(this.checker.getTypeOfSymbol(param), wide);
  }

  private fromLibrary(callee: ts.Node): boolean {
    const at = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
    const symbol = this.checker.getSymbolAtLocation(at);
    const decls = symbol === undefined ? [] : this.checker.declarationsOf(symbol);
    return decls.length > 0 && decls.every((d) => d.getSourceFile().isDeclarationFile);
  }

  /** `{ v: x }`, `[x]` written where a type is declared for it. */
  private literalIsWide(node: ts.Node, wide: ts.Type): boolean {
    let at: ts.Node = node;
    for (;;) {
      const p: ts.Node = at.parent;
      if (ts.isPropertyAssignment(p) && p.initializer === at && ts.isObjectLiteralExpression(p.parent)) at = p.parent;
      else if (ts.isArrayLiteralExpression(p)) at = p;
      else break;
    }
    const d = at.parent;
    if (!ts.isVariableDeclaration(d) || d.initializer !== at || d.type === undefined) return false;
    const slot = this.checker.getContextualType(node);
    return slot !== undefined && this.accepts(slot, wide);
  }

  /** The type the reference `node` is declared with, without narrowing. */
  declaredType(node: ts.Node): ts.Type | null {
    const n = ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) ? node.expression : node;
    if (n !== node) return this.declaredType(n);
    const at = ts.isPropertyAccessExpression(node) ? node.name : ts.isIdentifier(node) ? node : null;
    if (at !== null) {
      const s = ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node ? this.checker.getShorthandAssignmentValueSymbol(node.parent) : this.checker.getSymbolAtLocation(at);
      return s === undefined ? null : this.checker.getTypeOfSymbol(s);
    }
    if (!ts.isElementAccessExpression(node)) return null;
    const receiver = this.checker.getNonNullableType(this.checker.getTypeAtLocation(node.expression));
    const k = node.argumentExpression;
    if (ts.isStringLiteral(k) || ts.isNoSubstitutionTemplateLiteral(k) || ts.isNumericLiteral(k)) {
      const s = this.checker.getPropertyOfType(receiver, k.text);
      if (s !== undefined) return this.checker.getTypeOfSymbol(s);
    }
    if (this.checker.isArrayType(receiver)) return this.checker.getTypeArguments(receiver as ts.TypeReference)[0] ?? null;
    const infos = this.checker.getIndexInfosOfType(receiver);
    return infos.length === 1 ? infos[0]!.valueType : null;
  }
}

const isAsync = (f: ts.Node): boolean =>
  (f as ts.FunctionDeclaration).modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;

/** The type of a class's instances. */
const isInstance = (t: ts.Type): boolean => ((t.getSymbol()?.flags ?? 0) & ts.SymbolFlags.Class) !== 0;
