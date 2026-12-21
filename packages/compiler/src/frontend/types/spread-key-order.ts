/* The key order of a spread literal's TYPE (GH #633).
 *
 * The checker lists a spread result's properties by where each one was
 * DECLARED in the source (`{ ...late, ...head }` lists head's keys first
 * when head's are declared first), an order no value has. Node creates the
 * literal's keys as it runs: each spread's keys in its source's order, each
 * property at its place, a key keeping the place it was first created at.
 * This module reads that order off the literal, so the shape the type
 * interns lists its keys as the literal's records do. Where one shape
 * cannot answer for every record, lowering/record-order/live.ts gives its
 * records their own order. */
import * as ts from "../ts7/adapter.js";

/** `props`, the properties of `t`, in the order the object literal behind
 * `t` creates them when that literal has spread members (a rest object of
 * one keeps the literal's symbol, and the order of what is left); as given
 * for any other type. A property the literal's walk does not name keeps its
 * place after the ones it does. */
export function inSpreadOrder(t: ts.Type, props: readonly ts.Symbol[], checker: ts.TypeChecker, walking: ReadonlySet<ts.Node> = new Set()): readonly ts.Symbol[] {
  if (props.length < 2) return props;
  const lit = spreadLiteralOf(t, checker);
  if (lit === null || walking.has(lit)) return props;
  const rank = new Map<string, number>();
  const add = (n: string): void => {
    if (!rank.has(n)) rank.set(n, rank.size);
  };
  const inside = new Set([...walking, lit]);
  for (const p of lit.properties) {
    if (ts.isSpreadAssignment(p)) {
      const st = checker.getTypeAtLocation(p.expression);
      for (const part of st.isUnionType() ? st.getTypes() : [st]) {
        if ((part.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) === 0) continue;
        for (const q of inSpreadOrder(part, checker.getPropertiesOfType(part), checker, inside)) add(q.name);
      }
      continue;
    }
    const name = p.name;
    if (name === undefined) continue;
    if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) add(name.text);
    else {
      const s = checker.getSymbolAtLocation(name);
      if (s !== undefined) add(s.name);
    }
  }
  const at = (s: ts.Symbol): number => rank.get(s.name) ?? rank.size;
  return props.map((s, i) => ({ s, i })).sort((a, b) => at(a.s) - at(b.s) || a.i - b.i).map((x) => x.s);
}

/** The object literal with spread members behind `t`, whose key order
 * inSpreadOrder gives `t`'s properties, or null. */
export function spreadLiteralOf(t: ts.Type, checker: ts.TypeChecker): ts.ObjectLiteralExpression | null {
  const sym = t.getSymbol();
  const lit = sym === undefined ? undefined : checker.declarationsOf(sym).find((d) => ts.isObjectLiteralExpression(d));
  if (lit === undefined || !ts.isObjectLiteralExpression(lit)) return null;
  return lit.properties.some((p) => ts.isSpreadAssignment(p)) ? lit : null;
}
