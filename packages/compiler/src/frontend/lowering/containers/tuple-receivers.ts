/* Tuples as array-method receivers: when a fresh array copy of the tuple is
 * unobservable, and the read-only tuple methods (GH #122's map callback that
 * reads `arr`). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { F64, IrExpr, IrStmt, IrType, SrcLoc, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { afterArgs, evaluateArgsFirst, bindOnce, pureReemittable } from "../exprs/operands.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { hofCallbackArg } from "./hof.js";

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
   * checker admits (a mutable tuple keeps its own lowerings, which read
   * it live: GH #117's f22-f24), none of these methods mutates or returns
   * its receiver, the arguments are side-effect-free (a call argument
   * could still run first in JS), and a callback is an inline arrow that
   * does not declare the array parameter. */
  const TUPLE_PLAIN_METHODS = new Set(["join", "includes", "indexOf", "lastIndexOf", "at", "slice", "concat"]);

  const TUPLE_CALLBACK_METHODS = new Map<string, number>([
    ["map", 2], ["filter", 2], ["forEach", 2], ["some", 2], ["every", 2], ["find", 2], ["findIndex", 2],
    ["findLast", 2], ["findLastIndex", 2], ["flatMap", 2], ["reduce", 3], ["reduceRight", 3],
  ]);

  /** The array element type a readonly tuple receiver reads as for
   * `method`, or null (not a readonly tuple, positions of differing IR
   * types, or a call form whose copy could be observed). */
  export function tupleArrayElem(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression, method: string): IrType | null {
    const checkerT = L.typeOf(access.expression);
    if (!L.checker.isTupleType(checkerT) || !L.checker.typeToString(checkerT).startsWith("readonly ")) {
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
    return tupleCopyUnobservable(call, method, true) ? elem : null;
  }

  /** A side-effect-free argument: a literal, an identifier, a negated
   * numeric literal, an array literal of those. */
  function pureTupleArg(a: ts.Expression): boolean {
    let e = a;
    // a type assertion is no evaluation of its own (`opts.source as T`)
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    // a member read off a plain binding (`opts.source`, `d.phase`): no
    // write to a readonly tuple can come out of it
    if (ts.isPropertyAccessExpression(e) && !e.questionDotToken) return pureTupleArg(e.expression);
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken) e = e.operand;
    if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => !ts.isSpreadElement(x) && pureTupleArg(x));
    return ts.isIdentifier(e) || ts.isStringLiteral(e) || ts.isNumericLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ||
      e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword;
  }

  /** True when `method` called this way cannot observe that its receiver
   * is a copy (see TUPLE_PLAIN_METHODS); `callbacks` admits the callback
   * methods (readonly tuples only). */
  export function tupleCopyUnobservable(call: ts.CallExpression, method: string, callbacks: boolean): boolean {
    if (TUPLE_PLAIN_METHODS.has(method)) return call.arguments.every(pureTupleArg);
    const maxParams = callbacks ? TUPLE_CALLBACK_METHODS.get(method) : undefined;
    if (maxParams === undefined) return false;
    const [cb, ...rest] = call.arguments;
    return cb !== undefined && ts.isArrowFunction(cb) && cb.parameters.length <= maxParams && rest.every(pureTupleArg);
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

/** READ-ONLY array methods on TUPLE receivers — `t.slice(...)` and
   * `t.map(f)`: a tuple is a fixed-shape record, but these methods never
   * write, so the positions snapshot into a fresh array (the for-of-over-
   * tuples stance — pure receivers only, since the reads re-emit per
   * position) and the ordinary array machinery runs over it. The element
   * type is the one position type, or the positions' interned union with
   * each read wrapped into its arm (exactly the checker's callback
   * parameter type). Null when this isn't a tuple slice/map — writers and
   * the rest of the surface keep their fences. */
  export function lowerTupleReadMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    const name = access.name.text;
    if (name !== "slice" && name !== "map") return null;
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
    // map
    if (call.arguments.length !== 1) {
      L.noLowering(`.map with ${call.arguments.length} arguments`, call, "the thisArg parameter has no lowering — use an arrow function");
    }
    const argNode = call.arguments[0]!;
    const { fnArg, arity } = hofCallbackArg(L, argNode, [snapshotElem], arrayOf(snapshotElem));
    const fnRet = fnArg.type.ret;
    if (fnRet.kind === "void" || fnRet.kind === "func") L.badType(call, L.typeOf(call));
    // The third parameter is the tuple itself in Node; here it is a fresh
    // array of the positions, built just before each call. GH #122: that
    // is exact when the callback can only read it while it still equals
    // the tuple (tupleArrayParamReadOnly); otherwise refused by name.
    if (arity >= 3 && !tupleArrayParamReadOnly(L, argNode)) {
      L.noLowering(
        `${L.checker.typeToString(L.typeOf(access.expression))}.map with a callback that takes the array`,
        argNode,
        "declare (value, index) only and read the tuple by name",
      );
    }
    // GH #119: Node's map reads position i just before calling back for
    // it, so a callback that writes a later position sees its write. The
    // positions are fixed, so the walk unrolls: receiver and callback
    // evaluate once, then one read-and-call per position, in order.
    const tmpT = L.declareHiddenLocal("%tuple", receiver.type);
    const tmpF = L.declareHiddenLocal("%tuplemapf", fnArg.type);
    const outT = arrayOf(fnRet);
    const tmpOut = L.declareHiddenLocal("%tuplemap", outT);
    const tRef: IrExpr = { kind: "varRef", localId: tmpT.id, type: receiver.type, loc };
    const stmts: IrStmt[] = [
      { kind: "varDecl", localId: tmpT.id, init: receiver, loc },
      { kind: "varDecl", localId: tmpF.id, init: fnArg, loc },
      { kind: "varDecl", localId: tmpOut.id, init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
    ];
    const position = (f: (typeof byIndex)[number]): IrExpr => {
      const read: IrExpr = { kind: "recordGet", obj: tRef, shapeId: receiverIr.shapeId, field: f.name, type: f.type, loc };
      return typeEquals(f.type, snapshotElem) ? read : L.coerceInto(access.expression, read, snapshotElem);
    };
    byIndex.forEach((f, k) => {
      const value = position(f);
      const live: IrExpr = { kind: "arrayLit", elems: byIndex.map(position), type: arrayOf(snapshotElem), loc };
      const called: IrExpr = {
        kind: "callValue",
        callee: { kind: "varRef", localId: tmpF.id, type: fnArg.type, loc },
        args: ([value, { kind: "numLit", value: k, type: F64, loc }, live] as IrExpr[]).slice(0, arity),
        type: fnRet,
        loc,
      };
      stmts.push({
        kind: "exprStmt",
        expr: { kind: "arrIntrinsic", method: "push", receiver: { kind: "varRef", localId: tmpOut.id, type: outT, loc }, args: [called], type: F64, loc },
        loc,
      });
    });
    return { kind: "seqExpr", stmts, result: { kind: "varRef", localId: tmpOut.id, type: outT, loc }, type: outT, loc };
  }

/** GH #122: a tuple map callback `(v, i, arr) => ...` receives a fresh
 * array of the tuple's positions in place of the tuple. That is exact while
 * the callback can only READ `arr`, and only while the reads still equal
 * the tuple:
 *   - `arr.length` anywhere (a tuple's length is fixed);
 *   - `arr[e]` (not a write target) only when nothing in the callback can
 *     write the tuple: no calls, `new`, tagged templates, await/yield,
 *     delete, `this`, nested functions, and every other identifier the
 *     body reads is a primitive, every element read is a primitive, and
 *     no member is read or written on anything else (so no object — the
 *     tuple, an element holding it, a getter or setter — is in reach, and
 *     no conversion runs program code).
 * Any other use of `arr` (passing it, storing it, comparing it, writing
 * through it, a closure over it) keeps the refusal. */
function tupleArrayParamReadOnly(L: Lowerer, fn: ts.Expression): boolean {
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
  if (fn.parameters.length !== 3) return false;
  const p = fn.parameters[2]!;
  if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken) return false;
  const sym = L.checker.getSymbolAtLocation(p.name);
  if (!sym) return false;
  const isArr = (n: ts.Node): boolean => ts.isIdentifier(n) && n !== p.name && L.checker.getSymbolAtLocation(n) === sym;
  const K = ts.SyntaxKind;
  const ASSIGN_OPS = new Set<ts.SyntaxKind>([
    K.EqualsToken, K.PlusEqualsToken, K.MinusEqualsToken, K.AsteriskEqualsToken, K.AsteriskAsteriskEqualsToken,
    K.SlashEqualsToken, K.PercentEqualsToken, K.LessThanLessThanEqualsToken, K.GreaterThanGreaterThanEqualsToken,
    K.GreaterThanGreaterThanGreaterThanEqualsToken, K.AmpersandEqualsToken, K.BarEqualsToken, K.CaretEqualsToken,
    K.AmpersandAmpersandEqualsToken, K.BarBarEqualsToken, K.QuestionQuestionEqualsToken,
  ]);
  /** A write position: an assignment's left side (through a destructuring
   * pattern's literals), an increment, a delete operand, a for-in/of head. */
  const writeTarget = (n: ts.Node): boolean => {
    let top: ts.Node = n;
    for (;;) {
      const q = top.parent;
      if (ts.isParenthesizedExpression(q) || ts.isNonNullExpression(q) || ts.isArrayLiteralExpression(q) ||
        ts.isObjectLiteralExpression(q) || ts.isPropertyAssignment(q) || ts.isShorthandPropertyAssignment(q) ||
        ts.isSpreadElement(q) || ts.isSpreadAssignment(q)) {
        top = q;
        continue;
      }
      break;
    }
    const q = top.parent;
    if (ts.isBinaryExpression(q) && q.left === top && ASSIGN_OPS.has(q.operatorToken.kind)) return true;
    if ((ts.isPrefixUnaryExpression(q) || ts.isPostfixUnaryExpression(q)) &&
      (q.operator === K.PlusPlusToken || q.operator === K.MinusMinusToken)) return true;
    if (ts.isDeleteExpression(q)) return true;
    if ((ts.isForOfStatement(q) || ts.isForInStatement(q)) && q.initializer === top) return true;
    return false;
  };
  let elementReads = false;
  let ok = true;
  const primitive = (n: ts.Node): boolean => {
    const t = L.checker.getTypeAtLocation(n);
    const flags = ts.TypeFlags.NumberLike | ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void;
    if (t.isUnionType()) return t.getTypes().every((m) => (m.flags & flags) !== 0);
    return (t.flags & flags) !== 0;
  };
  let effectful = false;
  const visit = (n: ts.Node, nested: boolean): void => {
    if (!ok) return;
    if (n !== fn && ts.isFunctionLike(n)) {
      effectful = true;
      ts.forEachChild(n, (c) => visit(c, true));
      return;
    }
    if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n) || ts.isAwaitExpression(n) ||
      ts.isYieldExpression(n) || ts.isDeleteExpression(n) || n.kind === ts.SyntaxKind.ThisKeyword) {
      effectful = true;
    }
    if (isArr(n)) {
      const q = n.parent;
      if (ts.isPropertyAccessExpression(q) && q.expression === n && q.name.text === "length" && !writeTarget(q)) return;
      if (ts.isElementAccessExpression(q) && q.expression === n && !writeTarget(q) && !nested) {
        elementReads = true;
        // An element that is an object can reach the tuple (a field
        // holding it, a getter or setter): only primitive elements read.
        if (!primitive(q)) effectful = true;
        visit(q.argumentExpression, nested);
        return;
      }
      ok = false;
      return;
    }
    // A member access or write on anything but a primitive may run a
    // getter or setter, or write an object that reaches the tuple.
    if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && !isArr(n.expression) && !primitive(n.expression)) {
      effectful = true;
    }
    if (ts.isIdentifier(n) && n !== p.name) {
      const q = n.parent;
      const nameOnly = (ts.isPropertyAccessExpression(q) && q.name === n) || (ts.isPropertyAssignment(q) && q.name === n) ||
        ts.isParameter(q) || (ts.isVariableDeclaration(q) && q.name === n) || ts.isLabeledStatement(q) ||
        ts.isBreakStatement(q) || ts.isContinueStatement(q);
      if (!nameOnly && !primitive(n)) effectful = true;
    }
    ts.forEachChild(n, (c) => visit(c, nested));
  };
  for (const prm of fn.parameters.slice(0, 2)) {
    if (prm.initializer) visit(prm.initializer, false);
  }
  visit(fn.body, false);
  return ok && (!elementReads || !effectful);
}
