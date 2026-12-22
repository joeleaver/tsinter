/* A library argument's literal TYPE is not its value (SEMANTICS.md S162
 * item 8): an event name typed 'a', an option typed "utf8" or `false`, may
 * hold another value by the time the call runs (a write through a looser
 * alias, a cast). A site that decides its lowering from the literal takes
 * it only where the program text proves the argument (literalArgOf); for
 * any other it either lowers the real value (the site's own business) or
 * evaluates the argument once, in Node's order, and stops by name before
 * the call unless it holds a value the site lowers the same way
 * (argGuard). The key machinery of literal-key.ts does the proving and
 * the stopping; this module is its argument-shaped front. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, DYN, NULL_T, STRING, isUnitType, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { constantValueOf, constDecl, elseStop, keyIs, lowerKeyValue, symbolOf } from "./literal-key.js";
import { readableLater } from "./operand-hold.js";
import { isUndefExpr, mayHoldSlotUndef } from "./undef-values.js";

/** The literal an argument's TYPE names (null where it names none), and
 * whether the program text proves the argument holds it. */
export interface LiteralArg {
  value: string | number | boolean | null;
  proven: boolean;
}

/** `node`'s literal type and its proof. `value` is what the site used to
 * read off the type (`t.isStringLiteralType() ? t.value : null` and its
 * number and boolean forms), still the branch the site lowers; `proven`
 * is constantValueOf's verdict (provenBoolean's for a boolean). */
export function literalArgOf(L: Lowerer, node: ts.Expression): LiteralArg {
  const t = L.typeOf(node);
  if (t.isStringLiteralType() || t.isNumberLiteralType()) return { value: t.value, proven: constantValueOf(L, node) === t.value };
  if ((t.flags & ts.TypeFlags.BooleanLiteral) !== 0) {
    const value = L.checker.typeToString(t) === "true";
    return { value, proven: provenBoolean(L, node, value) };
  }
  return { value: null, proven: false };
}

/** Does the program text prove `node` holds the boolean `v`? The keyword,
 * and through parentheses, `as`, `!`, `satisfies` and a `const` whose
 * initializer is proven, as constantValueOf proves a string. Apart from
 * constantValueOf so that a boolean is never a proven key. */
export function provenBoolean(L: Lowerer, node: ts.Expression, v: boolean, depth = 0): boolean {
  if (depth > 32) return false;
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) ||
    ts.isAsExpression(node) || ts.isTypeAssertion(node)) return provenBoolean(L, node.expression, v, depth + 1);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return v;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return !v;
  if (!ts.isIdentifier(node)) return false;
  const sym = symbolOf(L, node);
  const decl = sym ? constDecl(L, sym) : null;
  return decl !== null && provenBoolean(L, decl.initializer!, v, depth + 1);
}

/** The text an argument's stop ends with (S162 item 8). */
export const ARG_S162 = "(the argument's type names one value, but the program holds another — SEMANTICS.md S162)";

/** An unproven argument, evaluated: `bind` evaluates it where the
 * argument sits (into a hidden local: a later argument may write what it
 * read), `value` reads that evaluation (pure, for every place the
 * site passes the argument on), and `check` stops by name unless it is
 * one of the accepted values. The caller places `check` after every later
 * argument, just before the library call, where Node itself would look at
 * the value. */
export interface ArgGuard {
  bind: IrStmt[];
  value: IrExpr;
  check: IrStmt[];
}

/** The guard of the argument `node` whose type names `accepted[0]`, or
 * null where the text proves it holds an accepted value (the site keeps
 * its code, and its bytes). `accepted` is every value the site lowers as
 * it lowers the literal (an alias the runtime treats the same, say), so
 * that only a value whose answer would differ stops: "<what> whose value
 * is not '<accepted[0]>'". `set` names every accepted value in the text
 * instead ("… is not 'a', 'b' or 'c'"): an argument typed as a union of
 * them, whose value the site passes on to a runtime that trusts the type.
 * A boolean is compared as itself (`false`, unquoted in the text) and
 * proven by provenBoolean. `loose`, where Node reads the argument
 * so: a boolean by its truth (`0` is `false`), and a string's undefined
 * and null as the default, which the site lowers as the literal. */
export function argGuard(L: Lowerer, node: ts.Expression, accepted: readonly [string | number, ...(string | number)[]] | readonly [boolean], what: string, set = false, loose = false): ArgGuard | null {
  const first = accepted[0];
  const loc = locOf(node);
  let raw: IrExpr;
  if (typeof first === "boolean") {
    if (provenBoolean(L, node, first)) return null;
    raw = loose ? L.ensureBool(uncast(L.lowerExpr(unasserted(L, node, LOOSE_BOOL))), node) : L.lowerExprExpecting(node, BOOL);
  } else {
    const c = constantValueOf(L, node);
    if (c !== null && (accepted as readonly (string | number)[]).includes(c)) return null;
    raw = loose ? orDefault(L.lowerExpr(unasserted(L, node, LOOSE_STRING)), String(first)) : lowerKeyValue(L, node);
  }
  const { bind, value: held } = heldValue(L, raw, loc);
  let value = held;
  const absent = loose && typeof first === "string" ? absentTests(L, held, loc) : [];
  if (loose && typeof first === "string" && value.type.kind !== "string" && value.type.kind !== "f64") {
    // The value's text, made once for all the comparisons.
    const text = L.declareHiddenLocal("%argt", STRING);
    bind.push({ kind: "varDecl", localId: text.id, init: L.ensureString(held, node), loc });
    value = { kind: "varRef", localId: text.id, type: STRING, loc };
  }
  const is = (a: string | number | boolean): IrExpr =>
    typeof a !== "boolean" ? keyIs(value, String(a), loc) : a ? value : { kind: "unary", op: "!", operand: value, type: BOOL, loc };
  const cond = [...accepted.slice(1).map(is), ...absent].reduce<IrExpr>(
    (left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc }),
    is(first),
  );
  const spell = (a: string | number | boolean): string => (typeof a === "boolean" ? String(a) : `'${a}'`);
  const named = set && accepted.length > 1
    ? `${accepted.slice(0, -1).map(spell).join(", ")} or ${spell(accepted[accepted.length - 1]!)}`
    : spell(first);
  const stop = elseStop(L, cond, `${what} whose value is not ${named}`, loc, ARG_S162);
  return { bind, value, check: [{ kind: "exprStmt", expr: stop, loc }] };
}

/** An unproven argument evaluated once (ArgGuard's `bind` and `value`),
 * for a site that decides itself what the held value does. */
export function evaluatedArg(L: Lowerer, node: ts.Expression): Omit<ArgGuard, "check"> {
  return heldValue(L, lowerKeyValue(L, node), locOf(node));
}

/** The kinds a loose guard reads itself, without an assertion's check: a
 * string, and what ToBoolean answers for a boolean. */
const LOOSE_STRING: ReadonlySet<IrType["kind"]> = new Set(["string"]);
const LOOSE_BOOL: ReadonlySet<IrType["kind"]> = new Set(["bool", "f64", "string"]);

/** `node` without the assertions (`!`, `as`, `satisfies`) and parentheses
 * around a value of `kinds`, undefined or null: `o.enc!` checks that it
 * holds no null, where Node reads the null. Any other operand keeps its
 * assertion, whose own check applies. */
function unasserted(L: Lowerer, node: ts.Expression, kinds: ReadonlySet<IrType["kind"]>): ts.Expression {
  let out = node;
  for (let e = node; ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertion(e);) {
    e = e.expression;
    const t = L.mapTypeOf(L.typeOf(e));
    const arms = t?.kind === "union" ? L.unions.get(t.unionId)?.arms : t ? [t] : undefined;
    if (arms?.every((a) => kinds.has(a.kind) || isUnitType(a))) out = e;
  }
  return out;
}

/** The dynamic value a cast checks (`JSON.parse(t) as true`), or `e`. */
const uncast = (e: IrExpr): IrExpr => (e.kind === "dynCheck" && e.value.type.kind === "dyn" ? e.value : e);

/** A dynamic value cast to a string (`JSON.parse(t) as "utf8"`): null and
 * undefined as the literal whose site takes them as the default, any other
 * through the cast's own check (SEMANTICS.md S009). */
function orDefault(raw: IrExpr, literal: string): IrExpr {
  const left = uncast(raw);
  if (left === raw || raw.kind !== "dynCheck") return raw;
  const { loc } = raw;
  const right: IrExpr = { kind: "dynFrom", value: { kind: "strLit", value: literal, type: STRING, loc }, type: DYN, loc };
  return { ...raw, value: { kind: "nullish", left, right, type: DYN, loc } };
}

/** The tests that `value` holds undefined or null. */
function absentTests(L: Lowerer, value: IrExpr, loc: SrcLoc): IrExpr[] {
  const tests = mayHoldSlotUndef(value) ? [isUndefExpr(value, false, loc)] : [];
  if (value.type.kind === "union") {
    const { unionId } = value.type;
    const tag = L.armTag(unionId, NULL_T);
    if (tag >= 0) tests.push({ kind: "unionIsTag", unionId, tag, negated: false, value, type: BOOL, loc });
  }
  return tests;
}

/** The lowered argument `raw`, in a hidden local unless nothing can change
 * it before the call (readableLater). */
function heldValue(L: Lowerer, raw: IrExpr, loc: SrcLoc): Omit<ArgGuard, "check"> {
  if (readableLater(L, raw)) return { bind: [], value: raw };
  const t = L.declareHiddenLocal("%argv", raw.type);
  return {
    bind: [{ kind: "varDecl", localId: t.id, init: raw, loc }],
    value: { kind: "varRef", localId: t.id, type: raw.type, loc },
  };
}
