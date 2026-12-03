/* References: what TypeScript can narrow (design §5.1), as a root and a
 * path. A root is a variable (by symbol, through import aliases, so a
 * namespace import's `ns.h` is the exported variable `h`) or `this`; a step
 * is a property name (a literal element key is the same step: `a[0]` is
 * `a["0"]`) or an element key held by a variable (`o[k]`, which changes when
 * `k` does). */
import * as ts from "../ts7/adapter.js";
import { type Cx, skipOuter } from "./context.js";

export type Step = { readonly name: string; readonly keyVar?: undefined } | { readonly name?: undefined; readonly keyVar: number };

export interface Ref {
  /** The path as text: `v12.s.[#4]`; equal paths, equal keys. */
  readonly key: string;
  /** The root variable's id, or null for `this`. */
  readonly rootVar: number | null;
  readonly steps: readonly Step[];
  /** Some step is read from an `any`/`unknown` value: it may be a Proxy,
   * whose every read can answer something else (§5.1). */
  readonly dynamicStep: boolean;
}

const VALUE_ROOT = ts.SymbolFlags.Variable | ts.SymbolFlags.Function | ts.SymbolFlags.Class | ts.SymbolFlags.Enum | ts.SymbolFlags.ValueModule;

/** The literal text of an element key that names a property, or null. */
export function literalKey(e: ts.Expression): string | null {
  const k = skipOuter(e);
  if (ts.isStringLiteral(k) || ts.isNoSubstitutionTemplateLiteral(k)) return k.text;
  if (ts.isNumericLiteral(k)) return String(Number(k.text));
  if (ts.isPrefixUnaryExpression(k) && k.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(k.operand)) {
    return String(-Number(k.operand.text));
  }
  return null;
}

/** The property name a member access names, or null when it is computed
 * from a value that is not a variable or a literal. */
export function memberName(e: ts.PropertyAccessExpression | ts.ElementAccessExpression): string | null {
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return literalKey(e.argumentExpression);
}

/** The member symbol a member access reads, `o.m` and `o["m"]` alike;
 * undefined when the key is not spelled or the type has no such member.
 * Callers treat undefined as "not known to be the library's": an
 * unspelled key (a const, a symbol) is covered by their own fallbacks
 * (an extracting read, a call of any escaped function). */
export function memberSymbol(cx: Cx, e: ts.PropertyAccessExpression | ts.ElementAccessExpression): ts.Symbol | undefined {
  if (ts.isPropertyAccessExpression(e)) return cx.symbolAt(e.name);
  const name = literalKey(e.argumentExpression);
  if (name === null) return undefined;
  // getPropertyOfType looks through to the apparent type: `"s"["at"]` is String's.
  return cx.checker.getPropertyOfType(cx.checker.getTypeAtLocation(e.expression), name);
}

/** The variable a name is, when it is one (not a property, type or label). */
export function variableOf(cx: Cx, id: ts.Identifier): number | null {
  const s = cx.symbolAt(id);
  if (s === undefined || (s.flags & VALUE_ROOT) === 0) return null;
  return cx.idOf(s);
}

/** The reference an expression reads or writes, or null when it is not one
 * TypeScript narrows. Parentheses and type assertions are looked through
 * only at the top, where TypeScript itself looks through them. */
export function refOf(cx: Cx, node: ts.Node): Ref | null {
  return build(cx, skipParens(node), 0);
}

function skipParens(n: ts.Node): ts.Node {
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  return n;
}

function build(cx: Cx, n: ts.Node, depth: number): Ref | null {
  if (depth > 32) return null;
  if (ts.isIdentifier(n)) {
    const v = variableOf(cx, n);
    return v === null ? null : { key: `v${v}`, rootVar: v, steps: [], dynamicStep: false };
  }
  if (n.kind === ts.SyntaxKind.ThisKeyword) return { key: "this", rootVar: null, steps: [], dynamicStep: false };
  if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
    if (n.questionDotToken !== undefined && ts.isElementAccessExpression(n)) return null;
    // A namespace object's member is the module's variable itself.
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.name)) {
      const s = cx.symbolAt(n.name);
      if (s !== undefined && (s.flags & (ts.SymbolFlags.Variable | ts.SymbolFlags.Function | ts.SymbolFlags.Class)) !== 0) {
        const objSym = ts.isIdentifier(n.expression) ? cx.symbolAt(n.expression) : undefined;
        if (objSym !== undefined && (objSym.flags & ts.SymbolFlags.ValueModule) !== 0) {
          const v = cx.idOf(s);
          return { key: `v${v}`, rootVar: v, steps: [], dynamicStep: false };
        }
      }
    }
    const base = build(cx, skipParens(ts.isNonNullExpression(n.expression) ? n.expression.expression : n.expression), depth + 1);
    if (base === null) return null;
    let step: Step;
    const name = memberName(n);
    if (name !== null) step = { name: ts.isPropertyAccessExpression(n) && ts.isPrivateIdentifier(n.name) ? n.name.text : name };
    else {
      const k = skipParens((n as ts.ElementAccessExpression).argumentExpression);
      if (!ts.isIdentifier(k)) return null;
      const kv = variableOf(cx, k);
      if (kv === null) return null;
      step = { keyVar: kv };
    }
    const dyn = base.dynamicStep || cx.dynamicType(cx.checker.getTypeAtLocation(n.expression));
    const stepKey = step.name !== undefined ? `.${step.name}` : `.[#${step.keyVar}]`;
    return { key: base.key + stepKey, rootVar: base.rootVar, steps: [...base.steps, step], dynamicStep: dyn };
  }
  return null;
}

/** Does a write of `name` (null: of any member) replace part of this path?
 * A step named so, any step whose key is held by a variable (it may be that
 * name), and every path through them. */
export function memberWriteHits(r: Ref, name: string | null): boolean {
  for (const s of r.steps) {
    if (name === null || s.keyVar !== undefined || s.name === name) return true;
  }
  return false;
}

/** Element writes (array mutators, `length`): steps that may index one. */
export function elementWriteHits(r: Ref): boolean {
  for (const s of r.steps) {
    if (s.keyVar !== undefined || s.name === "length" || /^(0|[1-9]\d*)$/.test(s.name)) return true;
  }
  return false;
}

/** Does a write of variable `v` replace this path (its root, or a key)? */
export function varWriteHits(r: Ref, v: number): boolean {
  if (r.rootVar === v) return true;
  return r.steps.some((s) => s.keyVar === v);
}
