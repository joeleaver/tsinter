/* A console the program puts on globalThis (SEMANTICS.md S155).
 *
 * Node reads the global `console` at every `console.log(...)`, so a
 * program that assigns `globalThis.console = mine` has every later console
 * call (its own, and a JavaScript library's) call `mine.log(...)`. The only
 * way to write that property here is through the globalThis box (a program
 * typed against the standard library cannot assign `console` itself: the
 * declaration is a const), and the box exists only in a program that takes
 * `globalThis` as a value. So:
 *
 *  - consoleMaySwap: does any source of the program take `globalThis` (or
 *    `global`, or an alias of either) as a value? Decided once, over the
 *    whole program, before the first console call lowers. A program that
 *    does not keeps its console calls exactly as before.
 *  - lowerSwappableConsoleCall: in a program that does, a console call
 *    checks the box's `console` before its arguments run, as Node reads
 *    `console.log` first: still the builtin one, the builtin call runs
 *    (console.builtin; in library mode, which has no console, that stops
 *    by name); otherwise the program's console and its member are read,
 *    the arguments evaluated, and the member called with the console as
 *    `this` (console.call; Node's TypeError when it is no function, Node's
 *    ReferenceError when `console` was deleted). A call whose value is
 *    read as `unknown` / `any` answers the member's result; one read where
 *    its type is `void` stops by name unless that result is `undefined`
 *    (console.voidResult).
 *  - guardConsoleValue: `console.log` read as a function value stops by
 *    name once the program's console is in place (the value lowered is the
 *    builtin's).
 *
 * The run-time pieces are backend/wasm/console-swap.ts's. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { PoisonError } from "./lower-errors.js";
import { locOf } from "../program.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { BOOL, JSVAL, STRING, VOID, type IrExpr, type IrStmt, type SrcLoc } from "../../ir/nodes.js";
import { builtinBoxPosition } from "./objmodel/builtin-box.js";
import { evaluateArgsFirst } from "./exprs/operands.js";

const maySwap = new WeakMap<Lowerer, boolean>();

/** Does some source of the program take the globalThis box as a value? */
export function consoleMaySwap(L: Lowerer): boolean {
  const known = maySwap.get(L);
  if (known !== undefined) return known;
  let found = false;
  const visit = (n: ts.Node): boolean => {
    // A member's name (`re.global`, RegExp's own flag) names no global.
    const memberName = n.parent !== undefined && ts.isPropertyAccessExpression(n.parent) && n.parent.name === n;
    if (ts.isIdentifier(n) && !memberName && (n.text === "globalThis" || n.text === "global") && builtinBoxPosition(L, n) === "globalThis") return true;
    return ts.forEachChild(n, visit) === true;
  };
  for (const sf of L.program.getSourceFiles()) {
    if (sf.isDeclarationFile || !sf.text.includes("global")) continue;
    if (visit(sf)) {
      found = true;
      break;
    }
  }
  maySwap.set(L, found);
  return found;
}

/** The text a run-time stop prints, recorded in the fence ledger:
 * "tsinter: unsupported: <feature> is not supported yet (SEMANTICS.md S155)
 * [SC1090 at …]". */
function stopText(L: Lowerer, feature: string, node: ts.Node): IrExpr {
  const loc = locOf(node);
  const d = unsupportedDiag("SC1090", loc, feature);
  L.runtimeFences.record("ladder", d);
  const pos = ts.getLineAndCharacterOfPosition(node.getSourceFile(), loc.start);
  return { kind: "strLit", value: `${d.message} (SEMANTICS.md S155) [${d.code} at ${loc.file}:${pos.line + 1}]`, type: STRING, loc } as IrExpr;
}

const lib = (fn: string, args: IrExpr[], type: IrExpr["type"], loc: SrcLoc): IrExpr => ({ kind: "libCall", fn, args, type, loc }) as IrExpr;

/** The check and reads that run before the arguments: the swapped flag,
 * and (when swapped) the program's console and its member. */
function readConsole(L: Lowerer, member: string, loc: SrcLoc): { stmts: IrStmt[]; swapped: IrExpr; recv: IrExpr; fn: IrExpr } {
  const s = L.declareHiddenLocal("%console.swapped", BOOL);
  const r = L.declareHiddenMutableLocal("%console.recv", JSVAL);
  const f = L.declareHiddenMutableLocal("%console.fn", JSVAL);
  const ref = (id: string, type: IrExpr["type"]): IrExpr => ({ kind: "varRef", localId: id, type, loc }) as IrExpr;
  const undef = (): IrExpr => ({ kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }) as IrExpr;
  const stmts: IrStmt[] = [
    { kind: "varDecl", localId: s.id, init: lib("console.swapped", [], BOOL, loc), loc },
    { kind: "varDecl", localId: r.id, init: undef(), loc },
    { kind: "varDecl", localId: f.id, init: undef(), loc },
    {
      kind: "if",
      cond: ref(s.id, BOOL),
      then: [
        { kind: "assign", localId: r.id, value: lib("console.receiver", [], JSVAL, loc), loc },
        { kind: "assign", localId: f.id, value: { kind: "jsOp", op: "getProp", name: member, args: [ref(r.id, JSVAL)], type: JSVAL, loc } as IrExpr, loc },
      ],
      else_: null,
      loc,
    },
  ];
  return { stmts, swapped: ref(s.id, BOOL), recv: ref(r.id, JSVAL), fn: ref(f.id, JSVAL) };
}

/** `value` as a jsval argument of the program's console, or why it cannot
 * cross into the dynamic world (the call then stops by name at run time,
 * and only when the program's console is in place). */
function argAsJsval(L: Lowerer, node: ts.Expression, value: IrExpr): IrExpr | string {
  if (value.type.kind === "jsval") return value;
  const savedSink = L.diagSink;
  const sink: typeof L.diags = [];
  const before = L.diags.length;
  L.diagSink = sink;
  let out: IrExpr | null;
  let why: string | null = null;
  try {
    out = L.coerceInto(node, value, JSVAL);
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    out = null;
  } finally {
    L.diagSink = savedSink;
  }
  if (L.diags.length > before) why = L.diags.splice(before)[0]?.message ?? null;
  why ??= sink[0]?.message ?? null;
  if (why !== null || out === null || out.type.kind !== "jsval") return why?.replace(/ (is|are) not supported yet$/, "") ?? `a '${value.type.kind}' value`;
  return out;
}

/** A console call of a program that may have put its own console on
 * globalThis. `builtin` lowers the builtin console's call over the bound
 * arguments (undefined: it lowers them itself). */
export function lowerSwappableConsoleCall(
  L: Lowerer,
  expr: ts.CallExpression,
  member: string,
  loc: SrcLoc,
  builtin: (pre?: IrExpr[]) => IrExpr,
): IrExpr {
  const spelling = `console.${member}`;
  const head = readConsole(L, member, loc);
  const stop = (what: string): IrStmt => ({ kind: "exprStmt", expr: lib("console.stop", [stopText(L, what, expr)], VOID, loc), loc });
  if (expr.arguments.some(ts.isSpreadElement)) {
    // The builtin call lowers its spread itself, after the check.
    return {
      kind: "seqExpr",
      stmts: [...head.stmts, { kind: "if", cond: { ...head.swapped } as IrExpr, then: [stop(`${spelling}(...) with a spread argument, on a console the program put on globalThis`)], else_: null, loc }],
      result: lib("console.builtin", [{ ...head.swapped } as IrExpr, builtin()], VOID, loc),
      type: VOID,
      loc,
    } as IrExpr;
  }
  // Every argument evaluates once, in order, after the reads above and
  // before either call.
  const bound = evaluateArgsFirst(L, expr.arguments.map((a) => L.lowerExpr(a)), loc, true);
  const jsArgs: IrExpr[] = [];
  let unshareable: string | null = null;
  bound.values.forEach((v, i) => {
    if (unshareable !== null) return;
    const j = argAsJsval(L, expr.arguments[i]!, { ...v } as IrExpr);
    if (typeof j === "string") unshareable = `${spelling}(...) on a console the program put on globalThis, with argument ${i + 1} that cannot be passed to it (${j})`;
    else jsArgs.push(j);
  });
  const call = (): IrExpr =>
    lib("console.call", [{ ...head.recv } as IrExpr, { ...head.fn } as IrExpr, { kind: "strLit", value: spelling, type: STRING, loc } as IrExpr, ...jsArgs], JSVAL, loc);
  const builtinCall = lib("console.builtin", [{ ...head.swapped } as IrExpr, builtin(bound.values)], VOID, loc);
  const use = consoleValueUse(L, expr);
  if (use === "none") {
    const dispatch: IrStmt = unshareable !== null ? stop(unshareable) : { kind: "exprStmt", expr: call(), loc };
    return {
      kind: "seqExpr",
      stmts: [...head.stmts, ...bound.stmts, { kind: "if", cond: { ...head.swapped } as IrExpr, then: [dispatch], else_: null, loc }],
      result: builtinCall,
      type: VOID,
      loc,
    } as IrExpr;
  }
  // The call's value is read: Node answers what the program's member
  // returned (the builtin's is `undefined`).
  const ret = L.declareHiddenMutableLocal("%console.ret", JSVAL);
  const retRef = (): IrExpr => ({ kind: "varRef", localId: ret.id, type: JSVAL, loc }) as IrExpr;
  const then: IrStmt[] = unshareable !== null ? [stop(unshareable)] : [{ kind: "assign", localId: ret.id, value: call(), loc }];
  if (use === "void" && unshareable === null) {
    // Read where its type is `void` (an inferred binding, a conditional,
    // a function that returns void): no dynamic value lives there, so a
    // member that returned anything but `undefined` stops by name.
    const text = stopText(L, `the value ${spelling}(...) returns from a console the program put on globalThis, read where its type is 'void' (read it as 'unknown' instead)`, expr);
    then.push({ kind: "exprStmt", expr: lib("console.voidResult", [retRef(), text], VOID, loc), loc });
  }
  const stmts: IrStmt[] = [
    ...head.stmts,
    ...bound.stmts,
    { kind: "varDecl", localId: ret.id, init: { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc } as IrExpr, loc },
    { kind: "if", cond: { ...head.swapped } as IrExpr, then, else_: null, loc },
  ];
  if (use === "void") return { kind: "seqExpr", stmts, result: builtinCall, type: VOID, loc } as IrExpr;
  return { kind: "seqExpr", stmts: [...stmts, { kind: "exprStmt", expr: builtinCall, loc }], result: retRef(), type: JSVAL, loc } as IrExpr;
}

/** How the value of the console call `expr` is read: not at all (a
 * statement of its own, the operand of `void`, the left of a comma, a
 * `for` head's initializer or update); as a dynamic value (the context
 * wants `any` or `unknown`); or where its type is `void` (everything
 * else: the call's own type is void). */
function consoleValueUse(L: Lowerer, expr: ts.CallExpression): "none" | "dynamic" | "void" {
  let n: ts.Node = expr;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const p = n.parent;
  if (ts.isExpressionStatement(p) || ts.isVoidExpression(p)) return "none";
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.CommaToken && p.left === n) return "none";
  if (ts.isForStatement(p) && (p.initializer === n || p.incrementor === n)) return "none";
  const ctx = L.checker.getContextualType(n as ts.Expression);
  if (ctx !== undefined && (ctx.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return "dynamic";
  return "void";
}

/** `console.log` / `console.error` read as a function value: the builtin's
 * (lowered by the caller as `value`), which stops by name when the
 * program's console is in place (Node would read the program's member). */
export function guardConsoleValue(L: Lowerer, node: ts.Expression, member: string, value: IrExpr, loc: SrcLoc): IrExpr {
  if (!consoleMaySwap(L)) return value;
  const s = L.declareHiddenLocal("%console.swapped", BOOL);
  const fence = stopText(L, `console.${member} read as a value after the program put its own console on globalThis (call it instead: a call reads that console)`, node);
  return {
    kind: "seqExpr",
    stmts: [
      { kind: "varDecl", localId: s.id, init: lib("console.swapped", [], BOOL, loc), loc },
      { kind: "if", cond: { kind: "varRef", localId: s.id, type: BOOL, loc } as IrExpr, then: [{ kind: "exprStmt", expr: lib("console.stop", [fence], VOID, loc), loc }], else_: null, loc },
    ],
    result: value,
    type: value.type,
    loc,
  } as IrExpr;
}
