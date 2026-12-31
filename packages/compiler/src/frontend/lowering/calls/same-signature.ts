/* Which of its type arguments belongs to which type parameter of the function a
 * call runs, where the two DECLARED signatures are the same but for the names
 * and the order of their type parameters (GH #1438).
 *
 * `<X, Y>(a: Y, b: X) => void` under `<A, B>(a: A, b: B) => void`: with Y for A
 * and X for B the two are one signature, word for word. So Y is A and X is B,
 * whatever the types mean, and the call's arguments for A and B are theirs. It
 * takes no look into the types and none at the call. Anything short of that
 * gives no answer, though the checker may well know one: another number of
 * parameters or type parameters, `Y` under `A | undefined`, a result that only
 * one of them writes down, a rest parameter beside a plain one.
 *
 * Every type parameter must also stand where the checker tells what it is when
 * it compares the two (places). One that stands nowhere is `unknown` to it, and
 * in `X | Y` either may be all of it. */
import * as ts from "../../ts7/adapter.js";

type Signature = ts.SignatureDeclaration;

/** For each type parameter of `own`, the index of the one of `named` that it
 * is; null if the signatures are not the same or leave one in doubt. */
export function typeParamOrder(checker: ts.TypeChecker, own: Signature, named: Signature): number[] | null {
  const [ownParams, theirs] = [own.typeParameters ?? [], named.typeParameters ?? []];
  if (ownParams.length !== theirs.length) return null;
  const symbols = (ps: readonly ts.TypeParameterDeclaration[]): (ts.Symbol | undefined)[] => ps.map((p) => checker.getSymbolAtLocation(p.name));
  const [ownSymbols, theirSymbols] = [symbols(ownParams), symbols(theirs)];
  const same = new Sameness(checker, new Set(ownSymbols), new Set(theirSymbols));
  if (!same.parameters(own.parameters, named.parameters) || !same.type(own.type, named.type)) return null;
  const order = ownSymbols.map((s) => theirSymbols.indexOf(same.names.get(s!)));
  if (order.includes(-1) || new Set(order).size !== order.length) return null;
  const alike = ownParams.every((p, i) => {
    const q = theirs[order[i]!]!;
    return (p.modifiers?.length ?? 0) === (q.modifiers?.length ?? 0) &&
      same.optional(p.constraint, q.constraint) && same.optional(p.defaultType, q.defaultType);
  });
  if (!alike) return null;
  const told = new Set([...own.parameters, own].flatMap((n) => (n.type === undefined ? [] : [...places(checker, n.type)])));
  return ownSymbols.every((s) => told.has(s!)) ? order : null;
}

/** Compares two pieces of written type, node by node. */
class Sameness {
  /** What a name that the first signature declares is called in the second. */
  readonly names = new Map<ts.Symbol, ts.Symbol>();

  constructor(private readonly checker: ts.TypeChecker,
    private readonly own: ReadonlySet<ts.Symbol | undefined>,
    private readonly theirs: ReadonlySet<ts.Symbol | undefined>) {}

  parameters(ps: readonly ts.ParameterDeclaration[], qs: readonly ts.ParameterDeclaration[]): boolean {
    return ps.length === qs.length && ps.every((p, i) => this.parameter(p, qs[i]!));
  }

  /** (A default value is code, not type: a parameter with one is like none.) */
  private parameter(p: ts.ParameterDeclaration, q: ts.ParameterDeclaration): boolean {
    const isThis = (d: ts.ParameterDeclaration): boolean => ts.isIdentifier(d.name) && d.name.text === "this";
    if (isThis(p) !== isThis(q) || p.initializer !== undefined || q.initializer !== undefined) return false;
    if ((p.dotDotDotToken === undefined) !== (q.dotDotDotToken === undefined) || (p.questionToken === undefined) !== (q.questionToken === undefined)) return false;
    if (ts.isIdentifier(p.name) && ts.isIdentifier(q.name)) this.declares(p.name, q.name);
    return this.type(p.type, q.type);
  }

  /** Both written, and the same. */
  type(a: ts.TypeNode | undefined, b: ts.TypeNode | undefined): boolean {
    return a !== undefined && b !== undefined && this.node(a, b);
  }

  optional(a: ts.TypeNode | undefined, b: ts.TypeNode | undefined): boolean {
    return (a === undefined && b === undefined) || this.type(a, b);
  }

  private node(a: ts.Node, b: ts.Node): boolean {
    if (a.kind !== b.kind) return false;
    // `this` and a path are the same words for another type in another place.
    if (a.kind === ts.SyntaxKind.ThisType || a.kind === ts.SyntaxKind.ThisKeyword || ts.isImportTypeNode(a)) return false;
    if (ts.isIdentifier(a) && ts.isIdentifier(b)) return this.identifier(a, b);
    if (ts.isParameter(a) && ts.isParameter(b)) return this.parameter(a, b);
    const [as, bs] = [childrenOf(a), childrenOf(b)];
    if (as.length !== bs.length) return false;
    if (as.length === 0) return a.getText() === b.getText();
    const [aBetween, bBetween] = [wordsBetween(a, as), wordsBetween(b, bs)];
    return aBetween.every((w, i) => w === bBetween[i]) && as.every((c, i) => this.node(c, bs[i]!));
  }

  private identifier(a: ts.Identifier, b: ts.Identifier): boolean {
    if (isNameOf(a.parent, a)) return ts.isTypeParameterDeclaration(a.parent) ? this.declares(a, b) : a.text === b.text;
    const [s, t] = [symbolOf(this.checker, a), symbolOf(this.checker, b)];
    const known = s && this.names.get(s);
    if (known !== undefined) return known === t;
    if (!this.own.has(s)) return s !== undefined && s === t;
    return this.theirs.has(t) && this.renames(s, t);
  }

  private declares(a: ts.Identifier, b: ts.Identifier): boolean {
    return this.renames(this.checker.getSymbolAtLocation(a), this.checker.getSymbolAtLocation(b));
  }

  private renames(s: ts.Symbol | undefined, t: ts.Symbol | undefined): boolean {
    return s !== undefined && t !== undefined && this.names.set(s, t) !== undefined;
  }
}

/** The type parameters in `type` that the checker matches when it finds the
 * same type with others in their place. Not those of a union or an intersection
 * with more than one part that has any: its parts have no order. Nor an argument
 * of an alias that makes nothing of it, as `T` in `type N<T> = number`.
 * `ofAliases`: those in the aliases met so far; none yet for one that is still
 * being looked into. */
function places(checker: ts.TypeChecker, type: ts.Node, ofAliases = new Map<ts.Symbol, Set<ts.Symbol>>()): Set<ts.Symbol> {
  if (ts.isIdentifier(type)) {
    const s = checker.getSymbolAtLocation(type);
    return new Set(s !== undefined && isTypeParam(s) ? [s] : []);
  }
  if ((ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type)) && type.types.filter((t) => namesTypeParam(checker, t)).length > 1) return new Set();
  let parts = childrenOf(type);
  if (ts.isTypeReferenceNode(type) && type.typeArguments !== undefined) {
    const alias = symbolOf(checker, type.typeName);
    if (alias !== undefined && alias.flags & ts.SymbolFlags.TypeAlias) {
      const decl = checker.declarationsOf(alias).find(ts.isTypeAliasDeclaration);
      let used = ofAliases.get(alias) ?? new Set();
      if (decl !== undefined && !ofAliases.has(alias)) {
        ofAliases.set(alias, used);
        used = places(checker, decl.type, ofAliases);
        ofAliases.set(alias, used);
      }
      const usedAt = (decl?.typeParameters ?? []).map((p) => used.has(checker.getSymbolAtLocation(p.name)!));
      parts = type.typeArguments.filter((_, i) => usedAt[i]);
    }
  }
  return new Set(parts.flatMap((c) => [...places(checker, c, ofAliases)]));
}

const isTypeParam = (s: ts.Symbol): boolean => (s.flags & ts.SymbolFlags.TypeParameter) !== 0;

function namesTypeParam(checker: ts.TypeChecker, n: ts.Node): boolean {
  if (!ts.isIdentifier(n)) return childrenOf(n).some((c) => namesTypeParam(checker, c));
  const s = checker.getSymbolAtLocation(n);
  return s !== undefined && isTypeParam(s);
}

/** The symbol a name stands for, an import's own. */
function symbolOf(checker: ts.TypeChecker, name: ts.Node): ts.Symbol | undefined {
  const s = checker.getSymbolAtLocation(name);
  return s !== undefined && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s;
}

const isNameOf = (parent: ts.Node, name: ts.Node): boolean => !ts.isQualifiedName(parent) && (parent as { name?: ts.Node }).name === name;

function childrenOf(n: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  ts.forEachChild(n, (c) => {
    out.push(c);
  });
  return out;
}

/** What `n` says before, between and after `children`, without the spaces:
 * keywords, marks, brackets. */
function wordsBetween(n: ts.Node, children: readonly ts.Node[]): string[] {
  const text = n.getSourceFile().text;
  const starts = [...children.map((c) => c.getStart()), n.end];
  const ends = [n.getStart(), ...children.map((c) => c.end)];
  return starts.map((s, i) => text.slice(ends[i], s).replace(/\s+/g, ""));
}
