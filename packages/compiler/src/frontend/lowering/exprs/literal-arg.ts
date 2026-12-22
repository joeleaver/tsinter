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
import { BOOL, DYN, NULL_T, STRING, UNDEFINED_T, isUnitType, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { constantValueOf, constDecl, elseStop, keyIs, keyText, keyValue, lowerKeyValue, strIs, symbolOf } from "./literal-key.js";
import { readableLater } from "./operand-hold.js";
import { droppableStatic } from "./operands.js";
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
  /** `value` may be undefined: a string slot's (S119: `e!` over an
   * optional parameter), or a held option's own (holdsUndefined). */
  mayBeUndefined: boolean;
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
 * and null as the default, which the site lowers as the literal. `read`:
 * FoldedGuardRules' (a string or number argument only). */
export function argGuard(L: Lowerer, node: ts.Expression, accepted: readonly [string | number, ...(string | number)[]] | readonly [boolean], what: string,
  { set = false, loose = false, read }: { set?: boolean; loose?: boolean; read?: (() => IrExpr) | undefined } = {}): ArgGuard | null {
  const first = accepted[0];
  const loc = locOf(node);
  let raw: IrExpr;
  if (typeof first === "boolean") {
    if (provenBoolean(L, node, first)) return null;
    raw = loose ? L.ensureBool(uncast(L.lowerExpr(unasserted(L, node, LOOSE_BOOL))), node) : L.lowerExprExpecting(node, BOOL);
  } else {
    const c = constantValueOf(L, node);
    if (c !== null && (accepted as readonly (string | number)[]).includes(c)) return null;
    raw = read ? keyValue(L, read(), node) : loose ? orDefault(L.lowerExpr(unasserted(L, node, LOOSE_STRING)), String(first)) : lowerKeyValue(L, node);
  }
  const { bind, value: held } = heldValue(L, raw, loc);
  const mayBeUndefined = mayHoldUndefined(L, raw);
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
  return { bind, value, check: [{ kind: "exprStmt", expr: stop, loc }], mayBeUndefined };
}

/** An unproven argument evaluated once (ArgGuard's `bind` and `value`),
 * for a site that decides itself what the held value does. It is read
 * after the later operands ran, whatever they write (heldValue). `read`:
 * FoldedGuardRules'. */
export function evaluatedArg(L: Lowerer, node: ts.Expression, read?: () => IrExpr): Omit<ArgGuard, "check"> {
  const raw = read ? read() : lowerKeyValue(L, node);
  return { ...heldValue(L, raw, locOf(node)), mayBeUndefined: mayHoldUndefined(L, raw) };
}

/** May the argument's value be undefined: a string slot (S119), a dynamic
 * value, or a union with that arm? */
function mayHoldUndefined(L: Lowerer, e: IrExpr): boolean {
  if (e.type.kind === "string") return mayHoldSlotUndef(e);
  return e.type.kind === "dyn" || (e.type.kind === "union" && L.armTag(e.type.unionId, UNDEFINED_T) >= 0);
}

/** Does `value`, an ArgGuard's that may be undefined, hold it? */
export function holdsUndefined(L: Lowerer, value: IrExpr, loc: SrcLoc): IrExpr {
  if (value.type.kind === "dyn") return { kind: "dynTest", test: "undefined", value, type: BOOL, loc };
  if (value.type.kind !== "union") return isUndefExpr(value, false, loc);
  const { unionId } = value.type;
  return { kind: "unionIsTag", unionId, tag: L.armTag(unionId, UNDEFINED_T), negated: false, value, type: BOOL, loc };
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
function heldValue(L: Lowerer, raw: IrExpr, loc: SrcLoc): Pick<ArgGuard, "bind" | "value"> {
  if (readableLater(L, raw)) return { bind: [], value: raw };
  const t = L.declareHiddenLocal("%argv", raw.type);
  return {
    bind: [{ kind: "varDecl", localId: t.id, init: raw, loc }],
    value: { kind: "varRef", localId: t.id, type: raw.type, loc },
  };
}

/** foldedArgGuard's site rules. `read` lowers the value where the
 * argument node is not the place to evaluate it (an options literal
 * followed through a `const`: the value kept where the literal evaluated
 * it is what the program holds, stream/held-options.ts). `undefinedOk`: the site reads undefined as it
 * reads the literal (a Buffer encoding's utf8 default; a Readable's ''
 * no-encoding), so a held undefined passes (`e!` over an optional
 * parameter). `trimAsciiWhitespace`: the site strips ASCII whitespace
 * (TAB, LF, FF, CR, SPACE) from both ends before it looks the name up, as
 * the WHATWG Encoding Standard's get-an-encoding does. */
export interface FoldedGuardRules {
  read?: (() => IrExpr) | undefined;
  undefinedOk?: boolean;
  trimAsciiWhitespace?: boolean;
}

/** argGuard for a site that folds names as Node does before it looks them
 * up (String.prototype.toLowerCase: an encoding, a decoder label): the
 * check passes when the value held, lowercased (and trimmed, under
 * `trimAsciiWhitespace`), is one of `folded` (the lower-case spellings the
 * site lowers as it lowers `literal`, the argument's literal type; the
 * literal's own lower case is always one). A value that is no string (one
 * a cast let through) is its text, which names no encoding, unless it is
 * undefined at a site that reads undefined as the literal
 * (`undefinedOk`). Null where the text proves the argument. */
export function foldedArgGuard(L: Lowerer, node: ts.Expression, literal: string, folded: readonly string[], what: string,
  rules: FoldedGuardRules = {}): ArgGuard | null {
  if (constantValueOf(L, node) === literal) return null;
  const loc = locOf(node);
  const { bind, value, mayBeUndefined } = evaluatedArg(L, node, rules.read);
  const lower = L.declareHiddenLocal("%argl", STRING);
  const lowerRef: IrExpr = { kind: "varRef", localId: lower.id, type: STRING, loc };
  const text = keyText(L, value, node, loc);
  const check: IrStmt[] = [
    { kind: "varDecl", localId: lower.id, init: { kind: "strIntrinsic", method: "toLowerCase", receiver: text, args: [], type: STRING, loc }, loc },
  ];
  const trimmed = rules.trimAsciiWhitespace ? asciiTrimmed(L, lowerRef, check, loc) : null;
  const name = trimmed?.name ?? lowerRef;
  const names = [...new Set([trimmed ? trimAscii(literal.toLowerCase()) : literal.toLowerCase(), ...folded])];
  const named = names.slice(1).reduce<IrExpr>(
    (left, a) => ({ kind: "logical", op: "||", left, right: strIs(name, a, loc), type: left.type, loc }),
    strIs(name, names[0]!, loc),
  );
  const matches: IrExpr = trimmed ? { kind: "logical", op: "&&", left: named, right: trimmed.onlyAscii, type: BOOL, loc } : named;
  const cond: IrExpr = rules.undefinedOk && mayBeUndefined
    ? { kind: "logical", op: "||", left: holdsUndefined(L, value, loc), right: matches, type: BOOL, loc }
    : matches;
  const stop = elseStop(L, cond, `${what} whose value is not '${literal}'`, loc, ARG_S162);
  check.push({ kind: "exprStmt", expr: stop, loc });
  return { bind, value, check, mayBeUndefined };
}

const trimAscii = (s: string): string => s.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "");

/** The white space String.prototype.trim strips that the WHATWG ASCII
 * whitespace (TAB, LF, FF, CR, SPACE) does not: VT, NBSP, the BOM, the
 * line and paragraph separators and the other Unicode spaces (Zs). */
const NON_ASCII_TRIM = "\v\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

/** `str` (a pure read) with ASCII whitespace stripped from both ends, as
 * the Encoding Standard strips a label, and the condition that the strip
 * is that one: String.prototype.trim (into a local, on `stmts`), and none
 * of the white space only it strips anywhere in `str` (the names compared
 * hold none, so where one is inside the name the comparison fails
 * anyway). Straight-line, as a check inside an expression must be. */
function asciiTrimmed(L: Lowerer, str: IrExpr, stmts: IrStmt[], loc: SrcLoc): { name: IrExpr; onlyAscii: IrExpr } {
  const t = L.declareHiddenLocal("%argt", STRING);
  stmts.push({ kind: "varDecl", localId: t.id, init: { kind: "strIntrinsic", method: "trim", receiver: str, args: [], type: STRING, loc }, loc });
  const lacks = (c: string): IrExpr => ({
    kind: "unary", op: "!", type: BOOL, loc,
    operand: { kind: "strIntrinsic", method: "includes", receiver: str, args: [{ kind: "strLit", value: c, type: STRING, loc }], type: BOOL, loc },
  });
  const onlyAscii = [...NON_ASCII_TRIM].slice(1).reduce<IrExpr>(
    (left, c) => ({ kind: "logical", op: "&&", left, right: lacks(c), type: BOOL, loc }),
    lacks(NON_ASCII_TRIM[0]!),
  );
  return { name: { kind: "varRef", localId: t.id, type: STRING, loc }, onlyAscii };
}

/** The operands of one call, lowered, evaluated once each in Node's order
 * around an argument `bind` evaluates (ArgGuard's; the empty list where it
 * already ran): `before` it, then `bind`, then `after` it. The statements,
 * and the operands to use after them: each in a hidden local, unless
 * nothing evaluated behind it can change it (readableLater), and a unit
 * its literal. */
export function evaluatedAround(L: Lowerer, before: readonly IrExpr[], bind: readonly IrStmt[], after: readonly IrExpr[],
  loc: SrcLoc): { stmts: IrStmt[]; before: IrExpr[]; after: IrExpr[] } {
  const stmts: IrStmt[] = [];
  const bound = bind.flatMap((s) => (s.kind === "varDecl" && s.init !== null ? [s.init] : []));
  const hold = (a: IrExpr, later: readonly IrExpr[]): IrExpr => {
    // No local holds null, undefined or a void call's answer: it runs here,
    // and its value is the unit's literal.
    if (isUnitType(a.type) || a.type.kind === "void") {
      if (!droppableStatic(a)) stmts.push({ kind: "exprStmt", expr: a, loc });
      return { kind: "unitLit", unit: a.type.kind === "nullT" ? "null" : "undefined", type: a.type.kind === "void" ? UNDEFINED_T : a.type, loc };
    }
    if (readableLater(L, a, later)) return a;
    const t = L.declareHiddenLocal("%eva", a.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: a, loc });
    return { kind: "varRef", localId: t.id, type: a.type, loc };
  };
  const b = before.map((e, i) => hold(e, [...before.slice(i + 1), ...bound, ...after]));
  stmts.push(...bind);
  const a = after.map((e, i) => hold(e, after.slice(i + 1)));
  return { stmts, before: b, after: a };
}

/** A library call over operands with one guarded argument between them:
 * `before` (the receiver and the arguments ahead of the guarded one) and
 * `after` (the arguments behind it) are lowered operands in source order.
 * With a guard each operand is evaluated at its place (evaluatedAround),
 * the guarded argument where it sits, the check after the last of them,
 * and `build` makes the call over what they evaluated; without one,
 * `build` takes the operands as they are (the site's code and bytes are
 * develop's). `lateCheck`: the site has a check of its own that Node makes first (an argument's type),
 * so `build` places the guard's with `checked(e)`, which runs it before `e`
 * (and is `e` itself without a guard). */
export function guardedOperands(L: Lowerer, guard: ArgGuard | null, before: readonly IrExpr[], after: readonly IrExpr[],
  build: (before: IrExpr[], after: IrExpr[], checked: (e: IrExpr) => IrExpr) => IrExpr, loc: SrcLoc, lateCheck = false): IrExpr {
  if (guard === null) return build([...before], [...after], (e) => e);
  const { stmts, before: b, after: a } = evaluatedAround(L, before, guard.bind, after, loc);
  if (!lateCheck) stmts.push(...guard.check);
  const checked = (e: IrExpr): IrExpr => (lateCheck ? { kind: "seqExpr", stmts: guard.check, result: e, type: e.type, loc } : e);
  const result = build(b, a, checked);
  return { kind: "seqExpr", stmts, result, type: result.type, loc };
}
