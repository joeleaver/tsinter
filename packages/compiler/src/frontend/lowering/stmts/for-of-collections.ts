/* `for (const c of [aSet, bSet, aMap]) c.clear();`, a loop over a literal of
 * Sets and Maps of different types (GH #1176). `c` has no one compiled type, so
 * it gets no variable: the elements go into hidden locals before the first turn,
 * the loop counts, and each use of `c` picks the element by the turn.
 *
 * That works where every use of `c` is `c.clear();` as a statement or a read of
 * `c.size`, outside nested functions. A loop with any other use is left to
 * lowerForOf, which refuses it. So is one whose elements compile to one type: it
 * is a loop over a list. It compiles only behind its refusal lift
 * (refusal-lifts.ts), and never in a JavaScript file. */
import * as ts from "../../ts7/adapter.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { BOOL, F64, type IrExpr, type IrStmt, type IrType, VOID, typeEquals } from "../../../ir/nodes.js";
import type { SrcLoc } from "../../../ir/nodes.js";
import { privateUseOf } from "../exprs/private-guard.js";
import type { FnCtx } from "../fn-ctx.js";
import type { Lowerer } from "../lowerer.js";
import { compiledBy } from "../lift-evidence.js";
import type { Lift } from "../refusal-lifts.js";

const LIFT: Lift = "loop over Sets and Maps of different types";

type Collection = IrType & { kind: "map" | "set" };

/** The hidden locals of a loop whose body is being lowered. */
interface Turns {
  /** Counts the turns, from 0. */
  readonly turn: string;
  readonly elements: readonly { readonly id: string; readonly type: Collection }[];
}

/** By the function being lowered and the symbol of the loop variable: another
 * instance of a generic function has the same symbol, but not these locals. */
const running = new WeakMap<FnCtx, Map<ts.Symbol, Turns>>();

/** The loop variable and the literal of a head this form may take, as far as the
 * syntax tells. */
function headOf(stmt: ts.ForOfStatement): { name: ts.Identifier; list: ts.ArrayLiteralExpression } | null {
  const list = stmt.initializer;
  if (stmt.awaitModifier || !ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return null;
  const name = list.declarations[0]!.name;
  let source = stmt.expression;
  while (ts.isParenthesizedExpression(source)) source = source.expression;
  if (!ts.isIdentifier(name) || !ts.isArrayLiteralExpression(source) || source.elements.length < 2) return null;
  if (source.elements.some((e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e))) return null;
  return { name, list: source };
}

/** Is this use of the loop variable `c.clear();` or a read of `c.size`? */
function isServed(c: ts.Identifier): boolean {
  const access = c.parent;
  if (!ts.isPropertyAccessExpression(access) || access.expression !== c || access.questionDotToken) return false;
  if (access.name.text === "size") return privateUseOf(access) === "read" && !ts.isDeleteExpression(outerOf(access).parent);
  const call = access.parent;
  return access.name.text === "clear" && ts.isCallExpression(call) && call.expression === access && !call.questionDotToken &&
    call.arguments.length === 0 && ts.isExpressionStatement(outerOf(call).parent);
}

/** `n` with the parentheses around it. */
function outerOf(n: ts.Node): ts.Node {
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  return n;
}

/** Is every use of `symbol` in the loop's body one that is served here? */
function onlyServedUses(L: Lowerer, body: ts.Statement, name: string, symbol: ts.Symbol): boolean {
  const fine = (n: ts.Node, nested: boolean): boolean => {
    if (ts.isIdentifier(n) && n.text === name) {
      const p = n.parent;
      const read = ts.isShorthandPropertyAssignment(p) && p.name === n ? L.checker.getShorthandAssignmentValueSymbol(p) : L.checker.getSymbolAtLocation(n);
      if (read === symbol && (nested || !isServed(n))) return false;
    }
    const within = nested || ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n);
    return ts.forEachChild(n, (child) => (fine(child, within) ? undefined : true)) !== true;
  };
  return fine(body, false);
}

/** The loop, or null where it is not of this form or its lift is off. */
export function lowerForOfCollections(L: Lowerer, stmt: ts.ForOfStatement): IrStmt | null {
  const head = headOf(stmt);
  if (head === null || isJsSourceFile(stmt.getSourceFile())) return null;
  const { elements: written } = head.list;
  const types = written.map((e) => L.typeOf(e));
  const isCollection = (t: ts.Type): boolean => {
    const s = t.getSymbol();
    return (s?.name === "Set" || s?.name === "Map") && L.isStdlibSymbol(s);
  };
  if (!types.every(isCollection) || types.every((t) => t === types[0])) return null;
  const symbol = L.checker.getSymbolAtLocation(head.name);
  if (symbol === undefined || !onlyServedUses(L, stmt.statement, head.name.text, symbol)) return null;
  // Asked before a type is mapped, which leaves traces (refusal-lifts.ts).
  // (lowerForOf refuses the literal, whose elements have no one type.)
  const at = [stmt.expression, head.list];
  if (!L.refusalLifts.takes(LIFT, at)) return null;
  const mapped = types.map((t) => L.mapTypeOf(t)).filter((t) => t?.kind === "map" || t?.kind === "set");
  if (mapped.length < types.length || mapped.every((t) => typeEquals(t!, mapped[0]!))) return null;

  const labels = L.takeLabels();
  const loc = locOf(stmt);
  const elements: { id: string; type: Collection }[] = [];
  const evaluated = written.map((e, i): IrStmt => {
    const init = L.lowerExprExpecting(e, mapped[i]!);
    const type = init.type;
    if (type.kind !== "map" && type.kind !== "set") L.badType(e, types[i]!);
    const { id } = L.declareHiddenLocal("%each", type);
    elements.push({ id, type });
    return { kind: "varDecl", localId: id, init, loc: locOf(e) };
  });
  const turn = L.declareHiddenMutableLocal("%turn", F64).id;
  const turnNow: IrExpr = { kind: "varRef", localId: turn, type: F64, loc };
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });

  const loops = running.get(L.ctx) ?? new Map<ts.Symbol, Turns>();
  running.set(L.ctx, loops);
  loops.set(symbol, { turn, elements });
  let body: IrStmt[];
  try {
    body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
  } finally {
    loops.delete(symbol);
  }
  const loop: IrStmt = {
    kind: "for",
    init: { kind: "varDecl", localId: turn, init: num(0), loc },
    cond: { kind: "bin", op: "<", left: turnNow, right: num(elements.length), type: BOOL, loc },
    update: { kind: "assign", localId: turn, value: { kind: "bin", op: "+", left: { ...turnNow }, right: num(1), type: F64, loc }, loc },
    body,
    ...(labels && { labels }),
    loc,
  };
  compiledBy(L, LIFT, at);
  return { kind: "block", body: [...evaluated, loop], loc };
}

/** The loop whose variable `access` reads `member` of. */
function turnsOf(L: Lowerer, access: ts.Expression, member: string): Turns | undefined {
  if (!ts.isPropertyAccessExpression(access) || access.name.text !== member || !ts.isIdentifier(access.expression)) return undefined;
  const loops = running.get(L.ctx);
  if (loops === undefined || loops.size === 0) return undefined;
  const symbol = L.checker.getSymbolAtLocation(access.expression);
  return symbol && loops.get(symbol);
}

/** `clear` or `size` of element `i`. One that is missing throws there
 * (backend/shared/missing/). */
function ofElement({ elements }: Turns, i: number, method: "clear" | "size", loc: SrcLoc): IrExpr {
  const { id, type } = elements[i]!;
  const receiver: IrExpr = { kind: "varRef", localId: id, type, loc };
  return { kind: type.kind === "map" ? "mapIntrinsic" : "setIntrinsic", method, receiver, args: [], type: method === "size" ? F64 : VOID, loc };
}

const isTurn = ({ turn }: Turns, i: number, loc: SrcLoc): IrExpr =>
  ({ kind: "bin", op: "===", left: { kind: "varRef", localId: turn, type: F64, loc }, right: { kind: "numLit", value: i, type: F64, loc }, type: BOOL, loc });

/** The statement `c.clear();` for the variable of such a loop, else null. */
export function clearOfTurn(L: Lowerer, expr: ts.Expression): IrStmt | null {
  const turns = ts.isCallExpression(expr) ? turnsOf(L, expr.expression, "clear") : undefined;
  if (turns === undefined) return null;
  const loc = locOf(expr);
  const last = turns.elements.length - 1;
  const clear = (i: number): IrStmt => ({ kind: "exprStmt", expr: ofElement(turns, i, "clear", loc), loc });
  let out = clear(last);
  for (let i = last - 1; i >= 0; i--) out = { kind: "if", cond: isTurn(turns, i, loc), then: [clear(i)], else_: [out], loc };
  return out;
}

/** `c.size` for the variable of such a loop, else null. */
export function sizeOfTurn(L: Lowerer, access: ts.PropertyAccessExpression): IrExpr | null {
  const turns = turnsOf(L, access, "size");
  if (turns === undefined) return null;
  const loc = locOf(access);
  const last = turns.elements.length - 1;
  let out = ofElement(turns, last, "size", loc);
  for (let i = last - 1; i >= 0; i--) out = { kind: "ternary", cond: isTurn(turns, i, loc), then: ofElement(turns, i, "size", loc), else_: out, type: F64, loc };
  return out;
}
