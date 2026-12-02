/* The narrowing analysis' view of the program: symbols as variable ids,
 * which function scope owns each variable, which declarations are library
 * code, and the type questions the analysis asks (is a value certainly a
 * primitive, so converting it runs no user code?). docs/design/
 * narrowing-after-calls.md §5.1 is the design; index.ts the entry. */
import * as ts from "../ts7/adapter.js";

/** A function scope: what owns a variable, and what a call runs. */
export type ScopeNode = ts.Node;

/** A function-like node with a body of code: one unit of the call graph. */
export function isCodeFunction(n: ts.Node): n is ts.FunctionLikeDeclaration {
  return (
    (ts.isFunctionDeclaration(n) ||
      ts.isFunctionExpression(n) ||
      ts.isArrowFunction(n) ||
      ts.isMethodDeclaration(n) ||
      ts.isGetAccessorDeclaration(n) ||
      ts.isSetAccessorDeclaration(n) ||
      ts.isConstructorDeclaration(n)) &&
    (n as ts.FunctionLikeDeclaration).body !== undefined
  );
}

/** The scope a node's code runs in: the nearest enclosing function with a
 * body, class static block, or the source file. Instance field initializers
 * run in their class' construction, static ones and static blocks when the
 * class is evaluated: both are reported as the class element itself, which
 * the program index maps to the class' construct or evaluation unit. */
export function scopeOf(node: ts.Node): ScopeNode {
  let n: ts.Node | undefined = node.parent;
  let child: ts.Node = node;
  while (n !== undefined) {
    if (isCodeFunction(n)) {
      // A parameter's default and the body run in the function; its name
      // (a computed method name) runs outside it.
      if (ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n)) {
        if (child === n.name) {
          child = n;
          n = n.parent;
          continue;
        }
      }
      return n;
    }
    if (ts.isClassStaticBlockDeclaration(n)) return n;
    if (ts.isPropertyDeclaration(n) && child === n.initializer) return n;
    if (ts.isSourceFile(n)) return n;
    child = n;
    n = n.parent;
  }
  return child;
}

export function isStaticMember(n: ts.Node): boolean {
  return ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
}

const PRIMITIVE_FLAGS =
  ts.TypeFlags.String |
  ts.TypeFlags.Number |
  ts.TypeFlags.Boolean |
  ts.TypeFlags.BigInt |
  ts.TypeFlags.StringLiteral |
  ts.TypeFlags.NumberLiteral |
  ts.TypeFlags.BooleanLiteral |
  ts.TypeFlags.BigIntLiteral |
  ts.TypeFlags.EnumLiteral |
  ts.TypeFlags.Enum |
  ts.TypeFlags.Null |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Void |
  ts.TypeFlags.Never |
  ts.TypeFlags.ESSymbol |
  ts.TypeFlags.UniqueESSymbol |
  ts.TypeFlags.TemplateLiteral |
  ts.TypeFlags.StringMapping;

export class Cx {
  private readonly ids = new Map<ts.Symbol, number>();
  private readonly symbols: ts.Symbol[] = [];
  private readonly libMemo = new Map<ts.Symbol, boolean>();

  constructor(
    readonly checker: ts.TypeChecker,
    /** The program's code: every source file that is not a declaration file. */
    readonly files: readonly ts.SourceFile[],
  ) {}

  /** The value symbol a name stands for, through import aliases. */
  symbolAt(node: ts.Node): ts.Symbol | undefined {
    let s =
      node.parent !== undefined && ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? this.checker.getShorthandAssignmentValueSymbol(node.parent)
        : this.checker.getSymbolAtLocation(node);
    for (let hop = 0; s !== undefined && (s.flags & ts.SymbolFlags.Alias) !== 0 && hop < 16; hop++) {
      const t = this.checker.getAliasedSymbol(s);
      if (t === s) break;
      s = t;
    }
    return s;
  }

  /** A stable small number per symbol, for reference keys. */
  idOf(s: ts.Symbol): number {
    let id = this.ids.get(s);
    if (id === undefined) {
      id = this.symbols.length;
      this.ids.set(s, id);
      this.symbols.push(s);
    }
    return id;
  }

  symbolOfId(id: number): ts.Symbol {
    return this.symbols[id]!;
  }

  declarations(s: ts.Symbol): readonly ts.Node[] {
    return this.checker.declarationsOf(s);
  }

  /** A symbol that only declaration files declare (or nothing declares):
   * the library's, whose code is not the program's. */
  isLibrary(s: ts.Symbol): boolean {
    let v = this.libMemo.get(s);
    if (v === undefined) {
      v = this.declarations(s).every((d) => d.getSourceFile().isDeclarationFile);
      this.libMemo.set(s, v);
    }
    return v;
  }

  /** Is a value of this type certainly a primitive, so that converting it
   * (ToPrimitive, ToString, ToNumber) or handing it to library code runs no
   * code of the program? `any`, `unknown`, objects and type parameters are
   * not. */
  primitiveType(t: ts.Type): boolean {
    if (t.isUnionType()) return t.getTypes().every((u) => this.primitiveType(u));
    return (t.flags & PRIMITIVE_FLAGS) !== 0 && (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0;
  }

  primitive(e: ts.Node): boolean {
    return this.primitiveType(this.checker.getTypeAtLocation(e));
  }

  /** A value library code may hand around without running the program's
   * code: a primitive, or an array or tuple of such. */
  inertValueType(t: ts.Type, depth = 0): boolean {
    if (this.primitiveType(t)) return true;
    if (depth > 4) return false;
    if (t.isUnionType()) return t.getTypes().every((u) => this.inertValueType(u, depth + 1));
    if (this.checker.isArrayType(t) || this.checker.isTupleType(t)) {
      return this.checker.getTypeArguments(t as ts.TypeReference).every((a) => this.inertValueType(a, depth + 1));
    }
    return false;
  }

  /** May a value of this type be a function? */
  mayBeFunctionType(t: ts.Type, depth = 0): boolean {
    if (depth > 8) return true;
    if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter | ts.TypeFlags.NonPrimitive)) !== 0) return true;
    if ((t.flags & ts.TypeFlags.UnionOrIntersection) !== 0) {
      return (t as ts.UnionOrIntersectionType).getTypes().some((u) => this.mayBeFunctionType(u, depth + 1));
    }
    if (this.primitiveType(t)) return false;
    if ((t.flags & ts.TypeFlags.Object) === 0) return true;
    if (this.checker.getCallSignatures(t).length > 0 || this.checker.getConstructSignatures(t).length > 0) return true;
    const s = t.getSymbol();
    // `Function`, `Object`, `{}`: anything.
    if (s !== undefined && this.isLibrary(s) && (s.name === "Function" || s.name === "Object" || s.name === "CallableFunction")) return true;
    // `{}` holds anything but null and undefined.
    return this.checker.getPropertiesOfType(t).length === 0 && this.checker.getIndexInfosOfType(t).length === 0;
  }

  /** May a value stored with this type hold a function at run time? Wider
   * than mayBeFunctionType: structural typing lets a function stand for
   * any object type whose members it has (`{ name: string }`), and
   * `Object.assign(fn, o)` for any object type at all, so a store's static
   * type rules a function out only when it is a primitive, or a class
   * type with a private member (which only the class' own instances
   * satisfy without a cast) whose class is not a Function. */
  mayHoldFunctionType(t: ts.Type, depth = 0): boolean {
    if (depth > 8) return true;
    if (t.isUnionType()) return t.getTypes().some((u) => this.mayHoldFunctionType(u, depth + 1));
    if (t.isIntersectionType()) return t.getTypes().every((u) => this.mayHoldFunctionType(u, depth + 1));
    if (this.primitiveType(t)) return false;
    if ((t.flags & ts.TypeFlags.Object) === 0) return true;
    return !this.nominalNonFunction(t);
  }

  /** A class type with a private or protected member, `#private` among
   * them, that no function can be an instance of. */
  private nominalNonFunction(t: ts.Type): boolean {
    if (this.checker.getCallSignatures(t).length > 0 || this.checker.getConstructSignatures(t).length > 0) return false;
    // A class that extends Function: its instances are functions.
    const apply = this.checker.getPropertyOfType(t, "apply");
    if (apply !== undefined && this.isLibrary(apply)) return false;
    return this.checker.getPropertiesOfType(t).some((p) =>
      this.declarations(p).some(
        (d) =>
          ((ts.isPropertyDeclaration(d) || ts.isMethodDeclaration(d) || ts.isGetAccessorDeclaration(d) || ts.isSetAccessorDeclaration(d)) && ts.isPrivateIdentifier(d.name)) ||
          (ts.getCombinedModifierFlags(d) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !== 0,
      ),
    );
  }

  /** `any` or `unknown`: a value of no known shape (it may be a Proxy). */
  dynamicType(t: ts.Type): boolean {
    return (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
  }

  /** The library class a type is an instance of (`Array`, `Map`, …), when
   * the type is one of the library's own. */
  libraryClassName(t: ts.Type): string | null {
    if (this.checker.isArrayType(t) || this.checker.isTupleType(t)) return "Array";
    const s = t.getSymbol();
    if (s === undefined || !this.isLibrary(s)) return null;
    return s.name;
  }
}

/** Strip what does not change which value an expression is. */
export function skipOuter(e: ts.Node): ts.Node {
  for (;;) {
    if (
      ts.isParenthesizedExpression(e) ||
      ts.isAsExpression(e) ||
      ts.isSatisfiesExpression(e) ||
      ts.isNonNullExpression(e) ||
      ts.isTypeAssertion(e) ||
      ts.isExpressionWithTypeArguments(e)
    ) {
      e = e.expression;
      continue;
    }
    return e;
  }
}

export function isClassLike(n: ts.Node): n is ts.ClassLikeDeclaration {
  return ts.isClassDeclaration(n) || ts.isClassExpression(n);
}

/** Is this node a direct-eval, `Function` or `with`: code the analysis
 * cannot see, which may write any variable in scope. */
export function isUnseeable(n: ts.Node): boolean {
  if (n.kind === ts.SyntaxKind.WithStatement) return true;
  return false;
}

/** A `using` or `await using` declaration list (`const` shares a bit with
 * `using`, so the flags are compared, not masked). */
export function isUsing(list: ts.VariableDeclarationList): boolean {
  const k = list.flags & ts.NodeFlags.BlockScoped;
  return k === ts.NodeFlags.Using || k === ts.NodeFlags.AwaitUsing;
}

export function isAwaitUsing(list: ts.VariableDeclarationList): boolean {
  return (list.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.AwaitUsing;
}
