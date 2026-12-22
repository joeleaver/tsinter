/* Tuples as array-method receivers: the array copy the plain methods read,
 * taken after their arguments run, and the read-only tuple methods (slice
 * here; the callback methods walk the positions live in tuple-hofs.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrStmt, IrType, SrcLoc, arrayOf, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { afterArgs, bindOnce, pureReemittable } from "../exprs/operands.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { isTupleWalkMethod, lowerTupleWalk } from "./tuple-hofs.js";
import { holdLengths, isLengthConstant } from "../tuple-length.js";

/* Array methods a tuple receiver (`const S = ["a", "b"] as const;
 * S.join(",")`) runs on a fresh array copy of its positions: the plain
 * methods below, which neither mutate nor return their receiver. The copy
 * must be unobservable, so it is taken where Node's method reads the
 * positions: AFTER the arguments run (deferTupleRecvCopy), in source order.
 * An argument may run program code (a getter, a call) that writes the tuple
 * through another name; the method then sees that write, as in Node. This
 * holds for READONLY tuples too: `readonly` bars writes through that name
 * only (GH #712). The callback methods read the tuple live
 * (tuple-hofs.ts, GH #117's f22-f24), and so does slice. */
const TUPLE_PLAIN_METHODS = new Set(["join", "includes", "indexOf", "lastIndexOf", "at", "slice", "concat"]);

/** True when `method` runs on a tuple receiver's deferred array copy. */
export function tupleCopyMethod(method: string): boolean {
  return TUPLE_PLAIN_METHODS.has(method);
}

/** The array element type a tuple receiver's copy reads as for
 * `method`, or null (positions of differing IR types, a method that is
 * no plain reader, or a join whose element conversion could run code). */
export function tupleArrayElem(L: Lowerer, access: ts.PropertyAccessExpression, method: string): IrType | null {
  const checkerT = L.typeOf(access.expression);
  if (!L.checker.isTupleType(checkerT)) {
    // A type parameter constrained to a READONLY array (`<T extends
    // readonly number[]>(presets: T)`, paperclip's presetSchema) that
    // this instantiation binds to a tuple.
    if (!(checkerT.flags & ts.TypeFlags.TypeParameter) || L.typeParamTsResolver(checkerT) === null) return null;
    const tpSym = checkerT.getSymbol();
    const decl = tpSym === undefined ? undefined : L.checker.declarationsOf(tpSym).find(ts.isTypeParameterDeclaration);
    const c = decl?.constraint;
    if (c === undefined || !ts.isTypeOperatorNode(c) || c.operator !== ts.SyntaxKind.ReadonlyKeyword ||
        !(ts.isArrayTypeNode(c.type) || ts.isTupleTypeNode(c.type))) return null;
  }
  if (method === "slice" || !tupleCopyMethod(method)) return null;
  const t = L.mapTypeOf(checkerT);
  if (t?.kind !== "record") return null;
  const shape = L.shapes.get(t.shapeId);
  if (!shape?.tuple || shape.fields.length === 0) return null;
  const elem = shape.fields[0]!.type;
  if (!shape.fields.every((f) => f.optional !== true && typeEquals(f.type, elem))) return null;
  return method !== "join" || elem.kind === "f64" || elem.kind === "string" || elem.kind === "bool" ? elem : null;
}

/** lowerMemberRecv's receiver for a tuple read as an array
 * (L.tupleArrayRecv): `tuple`, the receiver's lowered (and checked) value,
 * is bound to a hidden local, and the array copy of its positions reads
 * that local. The pair is registered for deferTupleRecvCopy, which moves
 * the copy after the call's arguments. */
export function tupleRecvCopy(L: Lowerer, access: ts.PropertyAccessExpression, tuple: IrExpr, elem?: IrType): IrExpr {
  const loc = locOf(access);
  const t = L.declareHiddenLocal("%tuprecv", tuple.type);
  const read: IrExpr = { kind: "varRef", localId: t.id, type: tuple.type, loc };
  const copy = tupleAsArray(L, read, loc, elem);
  const bound: IrExpr = { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: tuple, loc }], result: copy, type: copy.type, loc };
  L.tupleRecvCopies.set(access, bound);
  return bound;
}

/** The method call `x` lowered over `access`'s tuple receiver copy
 * (tupleRecvCopy), rebuilt so the receiver is evaluated first, then the
 * arguments in order, and only then the copy of the positions — Node's
 * order: the method reads the tuple when it runs. `x` is the call itself,
 * as the array method lowerings build it: an arrIntrinsic whose receiver
 * holds the copy, or a helper call whose first argument does (possibly
 * through a hole fence's pass-through call). */
export function deferTupleRecvCopy(L: Lowerer, access: ts.PropertyAccessExpression, x: IrExpr): IrExpr {
  const bound = L.tupleRecvCopies.get(access);
  if (bound === undefined) return x;
  L.tupleRecvCopies.delete(access);
  if (bound.kind !== "seqExpr") throw new Error("lowerer bug: tuple receiver copy is not bound");
  const unbind = (r: IrExpr): IrExpr | null => {
    if (r === bound) return bound.result;
    if (r.kind !== "call" || r.args.length === 0) return null;
    const inner = unbind(r.args[0]!);
    return inner === null ? null : { ...r, args: [inner, ...r.args.slice(1)] };
  };
  const rebuild = (recv: IrExpr | null, args: IrExpr[], make: (recv: IrExpr, args: IrExpr[]) => IrExpr): IrExpr | null => {
    if (recv === null) return null;
    const stmts: IrStmt[] = [...bound.stmts];
    const values = args.map((v) => bindArg(L, v, stmts));
    return afterArgs(stmts, make(recv, values), x.loc);
  };
  const out =
    x.kind === "arrIntrinsic"
      ? rebuild(unbind(x.receiver), x.args, (receiver, args) => ({ ...x, receiver, args }))
      : x.kind === "call" && x.args.length > 0
        ? rebuild(unbind(x.args[0]!), x.args.slice(1), (recv, args) => ({ ...x, args: [recv, ...args] }))
        : null;
  if (out === null) throw new Error(`lowerer bug: '.${access.name.text}' on a tuple receiver lowered to no call over its copy`);
  return out;
}

/** `v`, evaluated now into `stmts`: a literal stays, anything else is bound
 * to a hidden local. Every non-literal is bound, a field read included: a
 * dual member's read (types/dual-members.ts) is a plain field read until
 * the dual pass makes it call the getter. */
function bindArg(L: Lowerer, v: IrExpr, stmts: IrStmt[]): IrExpr {
  if (v.kind === "numLit" || v.kind === "strLit" || v.kind === "boolLit" || v.kind === "unitLit") return v;
  if (isLengthConstant(v)) return holdLengths(L, v, stmts, v.loc);
  if (isUnitType(v.type)) {
    stmts.push({ kind: "exprStmt", expr: v, loc: v.loc });
    return { kind: "unitLit", unit: v.type.kind === "nullT" ? "null" : "undefined", type: v.type, loc: v.loc };
  }
  const t = L.declareHiddenLocal("%argfirst", v.type);
  stmts.push({ kind: "varDecl", localId: t.id, init: v, loc: v.loc });
  return { kind: "varRef", localId: t.id, type: v.type, loc: v.loc };
}

/** A tuple receiver's fresh array copy (its positions in order). */
/** `elem`, when given, is the array element type the use site expects
 * (a tuple cast to `readonly string[]`): each position coerces to it. */
export function tupleAsArray(L: Lowerer, receiver: IrExpr, loc: SrcLoc, elem?: IrType): IrExpr {
  if (receiver.type.kind !== "record") return receiver;
  const shape = L.shapes.get(receiver.type.shapeId);
  if (!shape?.tuple || shape.fields.length === 0) return receiver;
  const elemT = elem ?? shape.fields[0]!.type;
  const recT = receiver.type;
  return bindOnce(L, receiver, loc, (read) => ({
    kind: "arrayLit",
    elems: shape.fields.map((f) =>
      L.coerceToExpected({ kind: "recordGet", obj: read, shapeId: recT.shapeId, field: f.name, type: f.type, loc }, elemT),
    ),
    type: arrayOf(elemT),
    loc,
  }));
}

/** READ-ONLY array methods on TUPLE receivers — `t.slice(...)` and the
   * callback methods (`t.map(f)`, `t.every(f)`, `t.reduce(f, z)`, ...): a
   * tuple is a fixed-shape record, but these methods never write it. slice
   * snapshots the positions into a fresh array after its arguments run
   * (pure receivers only, since the reads re-emit per position) and the
   * ordinary array machinery runs over it; the callback methods walk the
   * positions live (tuple-hofs.ts). The element type is the one position
   * type, or the positions' interned union with each read wrapped into its
   * arm (exactly the checker's callback parameter type). Null when this
   * isn't one of those methods on a tuple — writers and the rest of the
   * surface keep their fences. */
  export function lowerTupleReadMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    const name = access.name.text;
    if (name !== "slice" && !isTupleWalkMethod(name)) return null;
    if (!L.isStdlibMember(access)) return null;
    const receiverIr = L.mapTypeOf(L.typeOf(access.expression));
    if (receiverIr?.kind !== "record") return null;
    const shape = L.shapes.get(receiverIr.shapeId);
    if (!shape?.tuple) return null;
    const receiver = lowerMemberRecv(L, access);
    if (receiver.type.kind !== "record") return null;
    if (name === "slice" && !pureReemittable(receiver)) {
      L.noLowering(
        `${L.checker.typeToString(L.typeOf(access.expression))}.${name}`,
        call,
        "tuple receivers snapshot per position, so only effect-free receivers lower — bind the tuple to a const first",
      );
    }
    const loc = locOf(call);
    const byIndex = [...shape.fields].sort((a, b) => Number(a.name) - Number(b.name));
    let elemT: IrType | null = null;
    {
      const arms: IrType[] = [];
      for (const f of byIndex) {
        if (f.type.kind === "union") { elemT = null; break; }
        if (!arms.some((a) => typeEquals(a, f.type))) arms.push(f.type);
        elemT = arms.length === 1 ? arms[0]! : { kind: "union", unionId: L.unions.intern(arms) };
      }
    }
    if (elemT === null || byIndex.length === 0) return null; // empty/union-position tuples keep the fence
    const snapshotElem = elemT;
    if (name === "slice") {
      if (call.arguments.length > 2) {
        L.noLowering(`.slice with ${call.arguments.length} arguments`, call);
      }
      const rawArgs = call.arguments.map((a) => L.lowerExpr(a));
      for (let i = 0; i < rawArgs.length; i++) {
        if (rawArgs[i]!.type.kind !== "f64") L.badType(call.arguments[i]!, L.typeOf(call.arguments[i]!));
      }
      // The positions are read when slice runs — after its arguments,
      // which may write the tuple (GH #119 sweep), a dual member's getter
      // included (bindArg). The receiver is saved first, a variable
      // included: an argument may reassign the variable, and slice still
      // reads the tuple the receiver evaluated to.
      const stmts: IrStmt[] = [];
      const recv = bindArg(L, receiver, stmts);
      const args = rawArgs.map((v) => bindArg(L, v, stmts));
      const snapshot: IrExpr = {
        kind: "arrayLit",
        elems: byIndex.map((f) => {
          const read: IrExpr = { kind: "recordGet", obj: recv, shapeId: receiverIr.shapeId, field: f.name, type: f.type, loc };
          return typeEquals(f.type, snapshotElem) ? read : L.coerceInto(access.expression, read, snapshotElem);
        }),
        type: arrayOf(snapshotElem),
        loc,
      };
      return afterArgs(stmts, { kind: "arrIntrinsic", method: "slice", receiver: snapshot, args, type: arrayOf(snapshotElem), loc }, loc);
    }
    return lowerTupleWalk(L, call, access, name, { receiver, shapeId: receiverIr.shapeId, byIndex, elemT: snapshotElem });
  }
