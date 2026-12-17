/* Questions about one read of a reference: is it stale at every read
 * (design §5.1's three: an accessor, an aliased-condition reference whose
 * member is written outside a constructor, a root that could be a Proxy),
 * does TypeScript narrow it at all, and what does a function's entry know
 * about it. */
import * as ts from "../ts7/adapter.js";
import type { Cx } from "./context.js";
import type { ProgramIndex } from "./program.js";
import { literalKey, type Ref } from "./refs.js";
import type { Summaries } from "./summaries.js";
import type { Unit } from "./units.js";

const INDEX = /^(0|[1-9]\d*)$/;

export class Reads {
  private readonly volatileMemo = new Map<ts.Node, boolean>();

  constructor(
    readonly cx: Cx,
    readonly ix: ProgramIndex,
    readonly summaries: Summaries,
  ) {}

  /** Is every read of this reference stale? */
  volatile(node: ts.Node, r: Ref): boolean {
    let v = this.volatileMemo.get(node);
    if (v === undefined) {
      v = this.computeVolatile(node, r);
      this.volatileMemo.set(node, v);
    }
    return v;
  }

  private computeVolatile(node: ts.Node, r: Ref): boolean {
    const ix = this.ix;
    if (r.dynamicStep) return true;
    if (r.rootVar !== null) {
      const s = this.cx.symbolOfId(r.rootVar);
      // The library's globals: `globalThis.x` is also the variable x.
      if (r.steps.length > 0 && this.cx.isLibrary(s)) return true;
      // A parameter `arguments` may write.
      for (const d of this.cx.declarations(s)) if (ts.isParameter(d) && ix.usesArguments.has(d.parent)) return true;
    }
    const anyGetters = ix.getters.size > 0 || ix.anyNameGetters.length > 0;
    const aliased = ix.aliasedKeys.has(r.key);
    for (const s of r.steps) {
      if (s.keyVar !== undefined) {
        if (anyGetters) return true;
        if (aliased && (ix.dynamicMemberWrites || ix.writtenOutsideCtor.size > 0)) return true;
        continue;
      }
      if (ix.getters.has(s.name) || ix.anyNameGetters.length > 0) return true;
      if (aliased && (ix.dynamicMemberWrites || ix.writtenOutsideCtor.has(s.name))) return true;
    }
    // A property the library declares: the library's code keeps it (an
    // accessor such as `size`), except an array's or string's own `length`
    // and elements, which the analysis tracks.
    for (let n = skipParens(node); ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n); n = skipParens(skipNonNull(n.expression))) {
      const name = ts.isPropertyAccessExpression(n) ? n.name.text : literalKey(n.argumentExpression);
      if (name === null) continue;
      const prop = ts.isPropertyAccessExpression(n) ? this.cx.symbolAt(n.name) : this.cx.checker.getPropertyOfType(this.cx.checker.getTypeAtLocation(n.expression), name);
      if (prop === undefined || !this.cx.isLibrary(prop)) continue;
      const recv = this.cx.checker.getTypeAtLocation(n.expression);
      const arrayish = this.cx.checker.isArrayType(recv) || this.cx.checker.isTupleType(recv) || this.cx.primitiveType(recv);
      if (arrayish && (name === "length" || INDEX.test(name))) continue;
      return true;
    }
    return false;
  }

  /** Does TypeScript give this read its declared type (no narrowing)? A
   * read it does not narrow proves the reference's value is whatever it is
   * from here on: a later narrowing comes from a later test. */
  unnarrowed(node: ts.Node): boolean {
    return isUnnarrowed(this.cx, node);
  }

  /** What a function's entry knows of a reference: nothing narrows it yet
   * (proven), except where TypeScript carries a narrowing into a closure
   * from the scope that created it — a variable of an enclosing scope, or
   * `this` in an arrow function, and constant paths through them. That
   * narrowing is from before the call: it holds only if the variable is
   * never reassigned and no step's member is written after construction. */
  entryLevel(u: Unit, r: Ref): number {
    if (r.steps.some((s) => s.keyVar !== undefined && !this.summaries.owns(u, s.keyVar))) return 2;
    const captured = r.rootVar === null ? ts.isArrowFunction(u.node) : !this.summaries.owns(u, r.rootVar);
    if (!captured) return 0;
    if (r.rootVar !== null && this.ix.reassigned.has(r.rootVar)) return 2;
    for (const s of r.steps) {
      if (this.ix.dynamicMemberWrites || s.keyVar !== undefined || this.ix.writtenOutsideCtor.has(s.name)) return 2;
    }
    return 0;
  }
}

/** Does TypeScript give this read (parentheses looked through) its
 * declared type: the variable's, parameter's or property's? In an optional
 * chain, with the `undefined` of its short circuit. */
export function isUnnarrowed(cx: Pick<Cx, "checker" | "symbolAt">, node: ts.Node): boolean {
  const n = skipParens(node);
  const checker = cx.checker;
  const at = checker.getTypeAtLocation(n);
  const declared = declaredTypeOf(checker, (x) => cx.symbolAt(x), n);
  if ((n.flags & ts.NodeFlags.OptionalChain) !== 0 && (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n))) {
    const receiver = checker.getTypeAtLocation(n.expression);
    if (declared !== undefined && checker.getNonNullableType(receiver) !== receiver) {
      // The chain may have answered `undefined` itself. A property that can
      // be undefined, too, may have been narrowed behind it.
      return (
        !hasArm(declared, ts.TypeFlags.Undefined) &&
        hasArm(declared, ts.TypeFlags.Null) === hasArm(at, ts.TypeFlags.Null) &&
        checker.getNonNullableType(declared) === checker.getNonNullableType(at)
      );
    }
  }
  return declared !== undefined && declared === at;
}

/** Is `t`, or a member of the union `t`, of kind `flag`? (`any` and
 * `unknown` hold every value.) */
function hasArm(t: ts.Type, flag: ts.TypeFlags): boolean {
  const parts = t.isUnionType() ? t.getTypes() : [t];
  return parts.some((p) => (p.flags & (flag | ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0);
}

export function skipParens(n: ts.Node): ts.Node {
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  return n;
}

function skipNonNull(n: ts.Node): ts.Node {
  return ts.isNonNullExpression(n) ? n.expression : n;
}


/** The type the reference `n` was declared with: the variable's,
 * parameter's or property's, the last without the `undefined` an optional
 * chain adds. */
export function declaredTypeOf(checker: ts.TypeChecker, symbolAt: (n: ts.Node) => ts.Symbol | undefined, n: ts.Node): ts.Type | undefined {
  if (ts.isIdentifier(n)) {
    const s = symbolAt(n);
    return s === undefined ? undefined : checker.getTypeOfSymbol(s);
  }
  if (!ts.isPropertyAccessExpression(n) && !ts.isElementAccessExpression(n)) return undefined;
  const name = ts.isPropertyAccessExpression(n) ? n.name.text : literalKey(n.argumentExpression);
  if (name === null) return undefined;
  const receiver = checker.getTypeAtLocation(n.expression);
  const inChain = (n.flags & ts.NodeFlags.OptionalChain) !== 0;
  const prop = checker.getPropertyOfType(inChain ? checker.getNonNullableType(receiver) : receiver, name);
  return prop === undefined ? undefined : checker.getTypeOfSymbol(prop);
}

const leaves = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);

/** The members of the type the reference `n` is declared with
 * (declaredTypeOf), or, for an element whose key is no literal in the text,
 * of what the key's type picks out: the properties it names, or the index
 * signature's type. Undefined where neither says. */
export function declaredMembers(checker: ts.TypeChecker, symbolAt: (n: ts.Node) => ts.Symbol | undefined, n: ts.Node): ReadonlySet<ts.Type> | undefined {
  const declared = declaredTypeOf(checker, symbolAt, n);
  if (declared !== undefined) return new Set(leaves(declared));
  if (!ts.isElementAccessExpression(n)) return undefined;
  const receiver = checker.getNonNullableType(checker.getTypeAtLocation(n.expression));
  const infos = checker.getIndexInfosOfType(receiver);
  const out = new Set<ts.Type>();
  for (const key of leaves(checker.getTypeAtLocation(n.argumentExpression))) {
    const name = key.isStringLiteralType() || key.isNumberLiteralType() ? String(key.value) : null;
    const prop = name === null ? undefined : checker.getPropertyOfType(receiver, name);
    const numeric = (key.flags & ts.TypeFlags.NumberLike) !== 0;
    const info = (numeric ? infos.find((i) => (i.keyType.flags & ts.TypeFlags.Number) !== 0) : undefined) ?? infos.find((i) => (i.keyType.flags & ts.TypeFlags.String) !== 0);
    const t = prop !== undefined ? checker.getTypeOfSymbol(prop) : info?.valueType;
    if (t === undefined) return undefined;
    for (const leaf of leaves(t)) out.add(leaf);
  }
  return out;
}

/** Does the checker give the reference `n` every member of its declared
 * type? */
export function hasDeclaredType(checker: ts.TypeChecker, symbolAt: (n: ts.Node) => ts.Symbol | undefined, n: ts.Node): boolean {
  if (isUnnarrowed({ checker, symbolAt }, n)) return true;
  const declared = (n.flags & ts.NodeFlags.OptionalChain) !== 0 ? undefined : declaredMembers(checker, symbolAt, skipParens(n));
  if (declared === undefined) return false;
  const at = new Set(leaves(checker.getTypeAtLocation(n)));
  return [...declared].every((t) => at.has(t));
}
