/* `t.length` on a TUPLE: the arity constant, with the receiver evaluated
 * exactly when JavaScript's evaluation of it could be observed; or a live
 * read, where the tuple is also an array (tuple-open-pass.ts), which can
 * be resized. The lowering makes a `tupleLength` for both, and
 * tuple-length-settle.ts settles which it is.
 *
 * Tuples are fixed-shape records and the checker types `t.length` as the
 * literal arity, so without an array the read itself is a constant. The
 * receiver is not:
 * `new C().t.length` runs C's getter (and logs, throws or counts) before
 * the length is read, and so does a getter anywhere along a chain
 * (`a.g.t.length`), a static getter, an object-literal accessor, or a
 * Proxy behind an `any`. The fold therefore drops the receiver's
 * evaluation only when every link is PROVEN a plain data read, twice
 * over:
 *
 *   - by the checker: the root is `this` or a binding past its temporal
 *     dead zone (a read that may throw Node's ReferenceError is a side
 *     effect too: tdzLocal), and every member
 *     of the chain resolves to a property declared with storage in this
 *     program's source (a class field, a constructor parameter property,
 *     an object-literal property, a namespace or module binding) on a
 *     receiver the checker types (not `any`/`unknown`). An accessor, an
 *     `accessor` field, a member known only from a type (an interface or
 *     type-literal member, which a getter may implement) or from a
 *     declaration file (whose JavaScript may define it as an accessor)
 *     proves nothing;
 *   - by the lowering: the receiver lowered to plain binding, `this` and
 *     field reads only, so nothing the lowering itself routes through a
 *     call, an accessor slot or a dynamic read is skipped.
 *
 * The folded constant keeps the receiver it lowered as `tupleOf`, a read
 * nothing evaluates, so the S125 width pass still sees the tuple observed
 * (S125 amendment (J)). Any other receiver is evaluated once,
 * for effect, before the constant: a discarded expression statement the
 * width pass counts as a read too (width-uses.ts). A folded receiver that
 * later gains a TDZ check (a module binding read before its declaration)
 * is evaluated after all, by module-tdz-guards.ts, so Node's ReferenceError
 * throws. Only a number constant has a `tupleOf`: the bigint folded from
 * one (`BigInt(t.length)`) is a plain literal, no read of the tuple to
 * anything, and its TDZ check is placed by the lowering, like that of any
 * other read a fold leaves out (`leftOut`, tuple-length-settle.ts).
 * GH #274. */
import * as ts from "../ts7/adapter.js";
import { F64, type IrExpr, type IrStmt, type SrcLoc } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { presentRecv } from "./exprs/present.js";
import type { Lowerer } from "./lowerer.js";

/** The length of the tuple `tuple` (a pure read) for code the lowering
 * writes itself: its arity, unless its shape turns out to open as an array
 * (tuple-open-pass.ts). The arity comes from the type alone, so the
 * constant is a plain literal: no analysis takes it for a read. */
export function tupleArity(L: Lowerer, tuple: IrExpr, loc: SrcLoc): IrExpr {
  if (tuple.type.kind !== "record") throw new Error("lowerer bug: the arity of a non-tuple");
  return { kind: "tupleLength", tuple, arity: L.shapes.get(tuple.type.shapeId)!.fields.length, dropped: true, fromType: true, type: F64, loc };
}

/** Stops the program when the tuple's length is not its arity: ahead of an
 * answer the lowering takes from the type alone. Gone again where the
 * tuple's shape does not open (tuple-open-pass.ts). */
export function tupleCheckStmt(tuple: IrExpr, loc: SrcLoc): IrStmt {
  return { kind: "exprStmt", expr: { kind: "tupleCheck", tuple, type: tuple.type, loc }, loc };
}

/** The value of `expr` (`<recv>.length`) when `recv` is a tuple of
 * `arity` elements. */
export function lowerTupleLength(L: Lowerer, expr: ts.PropertyAccessExpression, arity: number): IrExpr {
  const loc = locOf(expr);
  const value = L.lowerExpr(expr.expression);
  const plain = plainDataChain(L, expr.expression) && pureRead(value);
  const recv = plain && holdsLiteral(L, expr.expression) ? value : presentRecv(L, expr, value);
  // A test is evaluated: the length is then the number after it.
  const dropped = plain && recv === value;
  const tuple: IrExpr = plain && recv.kind === "present" ? { ...recv, only: "length" } : recv;
  return { kind: "tupleLength", tuple, arity, ...(dropped && { dropped }), type: F64, loc };
}

/** Does `e` name a `const` that an array literal initialized? It is never
 * missing: read too early, it throws. */
function holdsLiteral(L: Lowerer, e: ts.Expression): boolean {
  const bare = (x: ts.Expression): ts.Expression =>
    ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x) ? bare(x.expression) : x;
  const id = bare(e);
  if (!ts.isIdentifier(id)) return false;
  let sym = L.checker.getSymbolAtLocation(id);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = L.checker.getAliasedSymbol(sym);
  const decls = sym === undefined ? [] : L.checker.declarationsOf(sym);
  return decls.length === 1 && decls.every((d) =>
    ts.isVariableDeclaration(d) && d.initializer !== undefined && ts.isArrayLiteralExpression(bare(d.initializer)) &&
    (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) !== 0);
}

/** The number `e` is if every tuple length in it is its tuple's arity: `e`
 * is a length nothing has to evaluate, a negated one, or a held one. Null
 * for everything else, a plain literal included.
 *
 * Whether a tuple can be resized (through an array it shares its storage
 * with) is known only when the whole program is lowered. Until then a
 * length must not be used as the number it probably is: a site that treats
 * a literal in its own way does so for a length only where that is right
 * for a live read too (dropping it, reading it in its place), holds the
 * length (holdLengths) where something with effects runs in between, or
 * leaves the literal's treatment to tuple-length-settle.ts. */
export function lengthConstant(e: IrExpr): number | null {
  if (e.kind === "tupleLength") return e.dropped === true ? e.arity ?? null : null;
  if (e.kind === "lengthHeld") return lengthConstant(e.value);
  if (e.kind !== "unary" || e.op !== "-") return null;
  const v = lengthConstant(e.operand);
  return v === null ? null : -v;
}

export const isLengthConstant = (e: IrExpr): boolean => lengthConstant(e) !== null;

/** Does evaluating `e` read a tuple's length, one already held apart? */
export function readsLength(e: unknown): boolean {
  if (e === null || typeof e !== "object") return false;
  if (Array.isArray(e)) return e.some(readsLength);
  if ((e as IrExpr).kind === "tupleLength") return true;
  if ((e as IrExpr).kind === "lengthHeld") return false;
  return Object.entries(e).some(([k, v]) => k !== "type" && k !== "loc" && k !== "tupleOf" && readsLength(v));
}

/** `e`, for a place that evaluates it after something with effects: where
 * it reads a tuple's length, evaluated now, into a hidden local declared in
 * `stmts`. An `e` that reads none is itself. */
export function holdLengths(L: Lowerer, e: IrExpr, stmts: IrStmt[], loc: SrcLoc): IrExpr {
  if (!readsLength(e)) return e;
  const t = L.declareHiddenLocal("%lenheld", e.type);
  stmts.push({ kind: "varDecl", localId: t.id, init: e, held: true, loc });
  return { kind: "lengthHeld", localId: t.id, value: e, type: e.type, loc: e.loc };
}

/** What an indexed receiver becomes once its index, made from a tuple's
 * length, settles to a constant: marked with the member's name, or the
 * helper `guard` that throws with it called on it (exprs/undef-guards.ts undefIndexRecv). */
export type SettledRecv = { index: IrExpr } & ({ member: string } | { guard: string });

/** `recv` (used at this one place), carrying `settled` to
 * tuple-length-settle.ts. */
export function withSettledRecv(recv: IrExpr, settled: SettledRecv): IrExpr {
  return Object.assign(recv, { settledRecv: settled });
}

/** Whether the checker proves evaluating `e` reads plain data only. */
export function plainDataChain(L: Lowerer, e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) return plainDataChain(L, e.expression);
  if (ts.isIdentifier(e)) return !tdzLocal(L, e);
  if (e.kind === ts.SyntaxKind.ThisKeyword) return true;
  if (!ts.isPropertyAccessExpression(e) || e.questionDotToken) return false;
  return plainDataLink(L, e) && plainDataChain(L, e.expression);
}

/** Whether `ident` reads a local that may still be in its temporal dead
 * zone: a const captured by a function lowered before its declaration
 * (predeclareForwardCapture, stmts/hoisting.ts) is a TDZ box whose every read
 * checks it, and that check runs only where the read is evaluated. A
 * module binding's TDZ check is placed after lowering, by module-tdz-guards.ts,
 * which evaluates a folded receiver that gained one. */
function tdzLocal(L: Lowerer, ident: ts.Identifier): boolean {
  if (L.peekLocal(ident)?.tdz === true) return true;
  const sym = L.checker.getSymbolAtLocation(ident);
  return sym !== undefined && L.tdzPredeclared.has(sym);
}

/** Whether the checker proves the member read `link` is a plain data
 * read: a typed receiver and a property declared with storage in this
 * program's own source. */
export function plainDataLink(L: Lowerer, link: ts.PropertyAccessExpression): boolean {
  if ((L.typeOf(link.expression).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return false;
  let sym = L.checker.getSymbolAtLocation(link.name);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = L.checker.getAliasedSymbol(sym);
  if (!sym || sym.flags & (ts.SymbolFlags.GetAccessor | ts.SymbolFlags.SetAccessor)) return false;
  const decls = L.checker.declarationsOf(sym);
  return decls.length > 0 && decls.every((d) => storageDeclaration(d));
}

/** A declaration that gives its property storage, in program source. */
function storageDeclaration(d: ts.Node): boolean {
  if (d.getSourceFile().isDeclarationFile) return false;
  if (ts.isPropertyDeclaration(d)) {
    return !(ts.getModifiers(d) ?? []).some((m) => m.kind === ts.SyntaxKind.AccessorKeyword || m.kind === ts.SyntaxKind.DeclareKeyword);
  }
  return (
    ts.isPropertyAssignment(d) ||
    ts.isShorthandPropertyAssignment(d) ||
    ts.isParameter(d) ||
    ts.isVariableDeclaration(d) ||
    ts.isEnumMember(d)
  );
}

/** Whether the lowered receiver reads bindings, `this` and data fields
 * only: no call, accessor slot, dynamic or keyed read. */
function pureRead(e: IrExpr): boolean {
  switch (e.kind) {
    case "varRef":
    case "selfRef":
    case "classRef":
      return true;
    case "upcast":
      return pureRead(e.value);
    case "fieldGet":
      return !e.field.startsWith("%") && pureRead(e.obj);
    case "recordGet":
      return !e.field.startsWith("%") && !e.spreadCopy && pureRead(e.obj);
    default:
      return false;
  }
}
