/* Tuples as array-method receivers: when a fresh array copy of the tuple is
 * unobservable, and the read-only tuple methods (slice here; the callback
 * methods walk the positions live in tuple-hofs.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrType, SrcLoc, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { afterArgs, evaluateArgsFirst, bindOnce, pureReemittable } from "../exprs/operands.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { isTupleWalkMethod, lowerTupleWalk } from "./tuple-hofs.js";

/** Ambient array method calls. `push`/`pop`/`indexOf`/`includes`/`join`
   * lower to arrIntrinsic; the HOF family — `map`/`filter`/`forEach`/
   * `find`/`some`/`every`/`flatMap`/`reduce`/`reduceRight` — desugars to a
   * direct call of a synthetic loop function (see lowerArrayHofCall and
   * friends). Null when this isn't an ambient array method call. tsc has
   * already checked arity and argument types against ambient/scriptc.d.ts. */
  /* Array methods a READONLY tuple receiver (`const S = ["a", "b"] as
   * const; S.join(",")`) runs on a fresh array copy of its positions. The
   * copy is unobservable only when nothing can write the tuple between
   * the copy and the method's reads: a readonly tuple has no writes the
   * checker admits, none of these methods mutates or returns its
   * receiver, the arguments are side-effect-free (a call argument could
   * still run first in JS), and a callback is an inline arrow that does
   * not declare the array parameter. A MUTABLE tuple takes the copy only
   * for the plain methods, with arguments that run no code at all (no
   * member reads: a getter could write the tuple) and, for join, elements
   * whose string conversion runs no program code; its callback methods
   * read it live (tuple-hofs.ts, GH #117's f22-f24), and so does slice. */
  const TUPLE_PLAIN_METHODS = new Set(["join", "includes", "indexOf", "lastIndexOf", "at", "slice", "concat"]);

  const TUPLE_CALLBACK_METHODS = new Map<string, number>([
    ["map", 2], ["filter", 2], ["forEach", 2], ["some", 2], ["every", 2], ["find", 2], ["findIndex", 2],
    ["findLast", 2], ["findLastIndex", 2], ["flatMap", 2], ["reduce", 3], ["reduceRight", 3],
  ]);

  /** The array element type a tuple receiver's copy reads as for
   * `method`, or null (positions of differing IR types, or a call form
   * whose copy could be observed — see TUPLE_PLAIN_METHODS). */
  export function tupleArrayElem(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression, method: string): IrType | null {
    const checkerT = L.typeOf(access.expression);
    const tuple = L.checker.isTupleType(checkerT);
    const mutable = tuple && !tupleIsReadonly(checkerT);
    if (mutable) {
      if (!TUPLE_PLAIN_METHODS.has(method) || method === "slice" || !call.arguments.every((a) => pureTupleArg(a, false))) return null;
    } else if (!tuple) {
      // A type parameter constrained to a READONLY array (`<T extends
      // readonly number[]>(presets: T)`, paperclip's presetSchema) that
      // this instantiation binds to a tuple: the checker admits no write
      // through `T`, so the copy is as unobservable as a readonly tuple's.
      if (!(checkerT.flags & ts.TypeFlags.TypeParameter) || L.typeParamTsResolver(checkerT) === null) return null;
      const tpSym = checkerT.getSymbol();
      const decl = tpSym === undefined ? undefined : L.checker.declarationsOf(tpSym).find(ts.isTypeParameterDeclaration);
      const c = decl?.constraint;
      if (c === undefined || !ts.isTypeOperatorNode(c) || c.operator !== ts.SyntaxKind.ReadonlyKeyword ||
          !(ts.isArrayTypeNode(c.type) || ts.isTupleTypeNode(c.type))) return null;
    }
    const t = L.mapTypeOf(checkerT);
    if (t?.kind !== "record") return null;
    const shape = L.shapes.get(t.shapeId);
    if (!shape?.tuple || shape.fields.length === 0) return null;
    const elem = shape.fields[0]!.type;
    if (!shape.fields.every((f) => f.optional !== true && typeEquals(f.type, elem))) return null;
    if (mutable) return method !== "join" || elem.kind === "f64" || elem.kind === "string" || elem.kind === "bool" ? elem : null;
    return tupleCopyUnobservable(call, method, true) ? elem : null;
  }

  /** Whether a tuple type is readonly, from the checker's tuple target
   * (an alias such as `type RP = readonly [number, number]` prints as
   * `RP`, so the printed name cannot tell). */
  function tupleIsReadonly(t: ts.Type): boolean {
    const ref = t as ts.TupleTypeReference;
    const shape = (ref.elementFlags as ts.ElementFlags[] | undefined) !== undefined ? ref : (ref.getTarget() as ts.TupleType | undefined);
    return shape?.readonly === true;
  }

  /** A side-effect-free argument: a literal, an identifier, a negated
   * numeric literal, an array literal of those; with `members`, also a
   * member read off one (readonly receivers only — a getter cannot write
   * a readonly tuple). */
  function pureTupleArg(a: ts.Expression, members = true): boolean {
    let e = a;
    // a type assertion is no evaluation of its own (`opts.source as T`)
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    // a member read off a plain binding (`opts.source`, `d.phase`): no
    // write to a readonly tuple can come out of it
    if (members && ts.isPropertyAccessExpression(e) && !e.questionDotToken) return pureTupleArg(e.expression);
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken) e = e.operand;
    if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => !ts.isSpreadElement(x) && pureTupleArg(x, members));
    return ts.isIdentifier(e) || ts.isStringLiteral(e) || ts.isNumericLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ||
      e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword;
  }

  /** True when `method` called this way cannot observe that its receiver
   * is a copy (see TUPLE_PLAIN_METHODS); `callbacks` admits the callback
   * methods (readonly tuples only). */
  export function tupleCopyUnobservable(call: ts.CallExpression, method: string, callbacks: boolean): boolean {
    if (TUPLE_PLAIN_METHODS.has(method)) return call.arguments.every((a) => pureTupleArg(a));
    const maxParams = callbacks ? TUPLE_CALLBACK_METHODS.get(method) : undefined;
    if (maxParams === undefined) return false;
    const [cb, ...rest] = call.arguments;
    return cb !== undefined && ts.isArrowFunction(cb) && cb.parameters.length <= maxParams && rest.every((a) => pureTupleArg(a));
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
      // which may write the tuple (GH #119 sweep).
      const bound = evaluateArgsFirst(L, [receiver, ...rawArgs], loc);
      const recv = bound.values[0]!;
      const snapshot: IrExpr = {
        kind: "arrayLit",
        elems: byIndex.map((f) => {
          const read: IrExpr = { kind: "recordGet", obj: recv, shapeId: receiverIr.shapeId, field: f.name, type: f.type, loc };
          return typeEquals(f.type, snapshotElem) ? read : L.coerceInto(access.expression, read, snapshotElem);
        }),
        type: arrayOf(snapshotElem),
        loc,
      };
      return afterArgs(bound.stmts, { kind: "arrIntrinsic", method: "slice", receiver: snapshot, args: bound.values.slice(1), type: arrayOf(snapshotElem), loc }, loc);
    }
    return lowerTupleWalk(L, call, access, name, { receiver, shapeId: receiverIr.shapeId, byIndex, elemT: snapshotElem });
  }
