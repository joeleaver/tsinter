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
import { plainDataLink } from "../tuple-length.js";

/** Ambient array method calls. `push`/`pop`/`indexOf`/`includes`/`join`
   * lower to arrIntrinsic; the HOF family — `map`/`filter`/`forEach`/
   * `find`/`some`/`every`/`flatMap`/`reduce`/`reduceRight` — desugars to a
   * direct call of a synthetic loop function (see lowerArrayHofCall and
   * friends). Null when this isn't an ambient array method call. tsc has
   * already checked arity and argument types against ambient/scriptc.d.ts. */
  /* Array methods a tuple receiver (`const S = ["a", "b"] as const;
   * S.join(",")`) runs on a fresh array copy of its positions. The copy is
   * unobservable only when no program code runs between the copy and the
   * method's reads: the plain methods below, which neither mutate nor
   * return their receiver, with arguments that run no code (literals,
   * bindings, plain data member reads) and, for join, elements whose
   * string conversion runs no program code. READONLY tuples take the same
   * rule: `readonly` bars writes through that name only, and a mutable
   * alias of the same tuple can still write it (GH #712). The callback
   * methods always read the tuple live (tuple-hofs.ts, GH #117's
   * f22-f24), and so does slice. */
  const TUPLE_PLAIN_METHODS = new Set(["join", "includes", "indexOf", "lastIndexOf", "at", "slice", "concat"]);

  /** The array element type a tuple receiver's copy reads as for
   * `method`, or null (positions of differing IR types, or a call form
   * whose copy could be observed — see TUPLE_PLAIN_METHODS). */
  export function tupleArrayElem(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression, method: string): IrType | null {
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
    if (method === "slice" || !tupleCopyUnobservable(L, call, method)) return null;
    const t = L.mapTypeOf(checkerT);
    if (t?.kind !== "record") return null;
    const shape = L.shapes.get(t.shapeId);
    if (!shape?.tuple || shape.fields.length === 0) return null;
    const elem = shape.fields[0]!.type;
    if (!shape.fields.every((f) => f.optional !== true && typeEquals(f.type, elem))) return null;
    return method !== "join" || elem.kind === "f64" || elem.kind === "string" || elem.kind === "bool" ? elem : null;
  }

  /** An argument that runs no program code: a literal, a binding, a
   * negated numeric literal, an array literal of those, or a data member
   * read off one (`opts.source`, `d.phase`). */
  function pureTupleArg(L: Lowerer, a: ts.Expression): boolean {
    let e = a;
    // a type assertion is no evaluation of its own (`opts.source as T`)
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (ts.isPropertyAccessExpression(e)) return !e.questionDotToken && dataMemberRead(L, e) && pureTupleArg(L, e.expression);
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken) e = e.operand;
    if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => !ts.isSpreadElement(x) && pureTupleArg(L, x));
    return ts.isIdentifier(e) || ts.isStringLiteral(e) || ts.isNumericLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ||
      e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword;
  }

  /** A member read that runs no program code: a property the program
   * declares with storage (tuple-length.ts plainDataLink), or a data field
   * of a receiver held as a record whose shape has no getter for it. An
   * object literal that meets the member with an accessor makes it dual
   * across the whole program (types/dual-members.ts: a `%get:` slot
   * beside the field), and a receiver typed by an interface may hold a
   * class instance (its IR type is then the class): either read can run a
   * getter that writes the tuple. */
  function dataMemberRead(L: Lowerer, e: ts.PropertyAccessExpression): boolean {
    if (plainDataLink(L, e)) return true;
    const recvT = L.typeOf(e.expression);
    if ((recvT.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return false;
    const ir = L.mapTypeOf(recvT);
    if (ir?.kind !== "record") return false;
    const fields = L.shapes.get(ir.shapeId)?.fields ?? [];
    const name = e.name.text;
    return fields.some((f) => f.name === name && f.internal !== true) && !fields.some((f) => f.name === `%get:${name}`);
  }

  /** True when `method` called this way cannot observe that its receiver
   * is a copy (see TUPLE_PLAIN_METHODS). */
  export function tupleCopyUnobservable(L: Lowerer, call: ts.CallExpression, method: string): boolean {
    return TUPLE_PLAIN_METHODS.has(method) && call.arguments.every((a) => pureTupleArg(L, a));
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
