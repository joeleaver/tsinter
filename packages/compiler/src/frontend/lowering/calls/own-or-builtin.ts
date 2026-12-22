/* A method call on a dynamic receiver whose built-in form has a typed
 * lowering (`v.trim()`, `v.split(re)`, `v.filter(pred)` into a typed
 * array). The receiver's VALUE decides, as in Node: only a real string (or
 * array) takes the typed lowering; every other value takes the runtime's
 * receiver-kind dispatch (dynInvoke), which calls the object's own or
 * inherited member with `this` bound and otherwise throws Node's "<x> is
 * not a function" (GH #859). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { noLoweringDiag } from "../../../diagnostics/registry/type-rules.js";
import { BOOL, DYN, JSVAL, STRING, UNDEFINED_T, isUnitType, typeEquals, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { STR_INTRINSIC_SIGS } from "../../../ir/validate/sigs.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { fencedValue } from "../class-views.js";
import { PoisonError } from "../lower-errors.js";
import { heldProbes, releaseHeldProbe } from "../exprs/probes.js";
import { readableLater } from "../exprs/operand-hold.js";
import { droppableStatic } from "../exprs/operands.js";
import { asDynOperand } from "../exprs/unary.js";
import { askTyped, ownResultTyped } from "./own-result-types.js";
import { calleeNameOf } from "./call-printer.js";

/** One lowered call: `stmts` evaluate the receiver and the arguments once,
 * `isBuiltin` tests the receiver's kind, and the arms are the typed
 * lowering and the dynamic call. */
interface OwnOrBuiltin {
  stmts: IrStmt[];
  isBuiltin: IrExpr;
  builtin: IrExpr;
  member: IrExpr;
}

/** The parts of each call this module made, by its IR: a typed slot
 * takes the arms apart again (exitOwnOrBuiltin). */
const madeCalls = new WeakMap<IrExpr, OwnOrBuiltin>();

/** Checked exits of an own member's result into a typed slot. Where the
 * checked copy would be observable, the exit stops where it RUNS
 * (judge-dyn-sites.ts): the built-in arm beside it still builds. */
export const ownMemberExits = new WeakSet<object>();

/** `call` on the dynamic `recv`: `builtin` lowers it for a real string,
 * given the validated receiver and with every argument already evaluated
 * (`L.lowerExpr` of an argument node reads that evaluation, once). A form
 * it cannot lower stops by name, at run time and for a string only; null
 * leaves a string to the runtime dispatch too. */
export function ownOrBuiltinString(
  L: Lowerer,
  call: ts.CallExpression,
  access: ts.PropertyAccessExpression,
  recv: IrExpr,
  lowerDynArg: (a: ts.Expression) => IrExpr,
  builtin: (recv: IrExpr) => IrExpr | null,
): IrExpr {
  const lowered = call.arguments.map((a) => (isCompositeLiteral(a) ? lowerDynArg(a) : L.lowerExpr(a)));
  const { stmts, r, args, member, isBuiltin } = evaluated(L, call, access, recv, lowered, "string");
  const loc = locOf(call);
  const typed = lowerHeld(L, call, args, () => builtin({ kind: "dynCheck", value: r, type: STRING, loc }));
  if (typed === null) return asAny(L, call, withStmts(stmts, member, loc));
  return joinArms(L, call, { stmts, isBuiltin, builtin: typed, member });
}

/** `call` on the dynamic `recv` with the one callback `fnArg`: `builtin`
 * walks a real array with the typed callback; any other value's own member
 * is called with that callback boxed. */
export function ownOrBuiltinArray(
  L: Lowerer,
  call: ts.CallExpression,
  access: ts.PropertyAccessExpression,
  recv: IrExpr,
  fnArg: IrExpr,
  builtin: (recv: IrExpr, fnArg: IrExpr) => IrExpr,
): IrExpr {
  const { stmts, r, args, member, isBuiltin } = evaluated(L, call, access, recv, [fnArg], "array");
  return joinArms(L, call, { stmts, isBuiltin, builtin: builtin(r, args[0]!), member });
}

/** The receiver `r` and the arguments, evaluated once for both arms, the
 * test for a built-in receiver, and the dynamic call. An argument that runs
 * in a statement of its own runs after the member is read, as in Node: a
 * getter goes first, a nullish receiver throws first, and an argument that
 * replaces the method does not change which one this call has. */
function evaluated(
  L: Lowerer,
  call: ts.CallExpression,
  access: ts.PropertyAccessExpression,
  recv: IrExpr,
  lowered: readonly IrExpr[],
  test: "string" | "array",
): { stmts: IrStmt[]; r: IrExpr; args: IrExpr[]; member: IrExpr; isBuiltin: IrExpr } {
  const loc = locOf(call);
  const stmts: IrStmt[] = [];
  const r = hold(L, recv, lowered, stmts, loc);
  const isBuiltin: IrExpr = { kind: "dynTest", test, value: r, type: BOOL, loc };
  const argStmts: IrStmt[] = [];
  const args = lowered.map((a, i) => hold(L, a, lowered.slice(i + 1), argStmts, loc));
  const invoke = { kind: "dynInvoke", recv: r, method: access.name.text, calleeName: calleeNameOf(L, access), type: DYN, loc } as const;
  let found: IrExpr | undefined;
  if (argStmts.length > 0) {
    const t = L.declareHiddenLocal("%member", DYN);
    const init: IrExpr = { ...invoke, args: [], part: "lookup" };
    stmts.push({ kind: "varDecl", localId: t.id, init, loc }, ...argStmts);
    found = { kind: "varRef", localId: t.id, type: DYN, loc };
  }
  const member: IrExpr = {
    ...invoke,
    args: call.arguments.map((a, i) => L.coerceInto(a, args[i]!, DYN)),
    ...(found !== undefined ? { found } : {}),
  };
  return { stmts, r, args, member, isBuiltin };
}

/** The two arms as one dynamic value. */
function joinArms(L: Lowerer, call: ts.CallExpression, parts: OwnOrBuiltin): IrExpr {
  const joined = ternary(parts, L.coerceToExpected(parts.builtin, DYN), parts.member, locOf(call));
  madeCalls.set(joined, parts);
  if (parts.builtin.type.kind !== "dyn" && parts.builtin.type.kind !== "jsval" && ownResultTyped(L, call)) {
    const typed = exitOwnOrBuiltin(L, joined, parts.builtin.type);
    if (typed !== null) return typed;
  }
  return asAny(L, call, joined);
}

/** The dynamic value `e` as the source's `any` reads: a TypeScript source's
 * operators and destructuring over `any` take the island value. */
function asAny(L: Lowerer, call: ts.CallExpression, e: IrExpr): IrExpr {
  return L.sharedDynamic && !isJsSourceFile(call.getSourceFile()) ? L.coerceToExpected(e, JSVAL) : e;
}

/** `e`, a call this module made, entering the typed slot `expected`:
 * the built-in arm keeps its typed value (a string's `split` is the
 * string[] it always was), and an own member's result takes the checked
 * exit. Null for any other expression or slot. */
export function exitOwnOrBuiltin(L: Lowerer, e: IrExpr, expected: IrType): IrExpr | null {
  const parts = madeCalls.get(asDynOperand(e));
  if (parts === undefined || expected.kind === "dyn" || expected.kind === "jsval" || parts.builtin.type.kind === "dyn") return null;
  const builtin = L.coerceToExpected(parts.builtin, expected);
  const member = exitOwnMember(L, parts.member, expected);
  if (member === null || !typeEquals(builtin.type, expected)) return null;
  return ternary(parts, builtin, member, e.loc);
}

/** ToBoolean of a call this module made, `truth` applied to each arm's own
 * value; null for any other expression. */
export function truthOfOwnOrBuiltin(e: IrExpr, truth: (arm: IrExpr) => IrExpr): IrExpr | null {
  const parts = madeCalls.get(asDynOperand(e));
  return parts === undefined ? null : ternary(parts, truth(parts.builtin), truth(parts.member), e.loc);
}

/** An own member's dynamic result, checked into `expected`; null where no
 * checked exit reaches it. */
function exitOwnMember(L: Lowerer, member: IrExpr, expected: IrType): IrExpr | null {
  const exit = L.coerceToExpected(member, expected);
  if (!typeEquals(exit.type, expected)) return null;
  ownMemberExits.add(exit);
  return exit;
}

function ternary(parts: OwnOrBuiltin, then: IrExpr, else_: IrExpr, loc: SrcLoc): IrExpr {
  return withStmts(parts.stmts, { kind: "ternary", cond: parts.isBuiltin, then, else_, type: then.type, loc }, loc);
}

function withStmts(stmts: IrStmt[], result: IrExpr, loc: SrcLoc): IrExpr {
  return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: result.type, loc };
}

/** An object, array or function literal: no string method's typed
 * lowering over a dynamic receiver takes one, and the dynamic call wants
 * it built as the dynamic value it is. */
function isCompositeLiteral(a: ts.Expression): boolean {
  let e = a;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e) || ts.isArrowFunction(e) || ts.isFunctionExpression(e);
}

/** `e` evaluated at its place (a hidden local on `stmts`) and read by both
 * arms; read in place where nothing after it can change it. A RegExp
 * literal stays where it is used: only one arm runs, so it is still built
 * once, and the typed lowering reads its flags. */
function hold(L: Lowerer, e: IrExpr, later: readonly IrExpr[], stmts: IrStmt[], loc: SrcLoc): IrExpr {
  if (e.kind === "regexLit") return e;
  if (isUnitType(e.type) || e.type.kind === "void") {
    if (!droppableStatic(e)) stmts.push({ kind: "exprStmt", expr: e, loc });
    return e.type.kind === "nullT"
      ? { kind: "unitLit", unit: "null", type: e.type, loc }
      : { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
  }
  if (readableLater(L, e, later)) return e;
  const t = L.declareHiddenLocal("%own", e.type);
  stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
  return { kind: "varRef", localId: t.id, type: e.type, loc };
}

/** The typed lowering over the held arguments. A form it refuses is a
 * run-time stop with the same name: whether it is met depends on the
 * receiver's value. */
function lowerHeld(L: Lowerer, call: ts.CallExpression, args: readonly IrExpr[], build: () => IrExpr | null): IrExpr | null {
  const saved = L.diagSink;
  const captured: ScrDiagnostic[] = [];
  L.diagSink = captured;
  call.arguments.forEach((a, i) => heldProbes.set(a, { ir: args[i]!, diags: [], fences: [], ctx: L.ctx, owner: call }));
  let built: IrExpr | null = null;
  let refused = false;
  try {
    built = build();
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    refused = true;
  } finally {
    L.diagSink = saved;
    for (const a of call.arguments) releaseHeldProbe(L, call, a);
  }
  if (!refused) {
    if (built !== null && !argsFit(built)) {
      return stop(L, call, noLoweringDiag(`${methodText(call)} with an argument of this type on strings`, locOf(call)));
    }
    for (const d of captured) L.pushDiag(d);
    return built;
  }
  const first = captured[0];
  if (first === undefined) throw new PoisonError();
  // An argument's static type may be all it lacks (own-result-types.ts).
  if (askTyped(L, call)) {
    L.pushDiag(first);
    throw new PoisonError();
  }
  return stop(L, call, first);
}

const methodText = (call: ts.CallExpression): string => `.${(call.expression as ts.PropertyAccessExpression).name.text}`;

/** Do a string intrinsic's typed arguments have the types it takes? The
 * checker vouches for them on a string receiver, never on an untyped one.
 * (A dynamic argument is checked where it runs.) */
function argsFit(e: IrExpr): boolean {
  if (e.kind !== "strIntrinsic") return true;
  const { argTypes } = STR_INTRINSIC_SIGS[e.method];
  return e.args.every((a, i) => a.type.kind === "dyn" || a.type.kind === "jsval" || typeEquals(a.type, argTypes[i]!));
}

/** The stop `d` names, as a dynamic value. */
function stop(L: Lowerer, call: ts.CallExpression, d: ScrDiagnostic): IrExpr {
  const loc = locOf(call);
  L.runtimeFences.record("ladder", d);
  const line = ts.getLineAndCharacterOfPosition(call.getSourceFile(), loc.start).line + 1;
  const undef: IrExpr = { kind: "dynFrom", value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc }, type: DYN, loc };
  return fencedValue(L, undef, d.code, `${d.message} [${d.code} at ${loc.file}:${line}]`, loc);
}
