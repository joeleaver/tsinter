/* The arms lowerExprStatement delegates to: delete statements, nullish
 * member assignment, assignment-target binding, compound and
 * increment/decrement targets, and dropped pure stdlib calls. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { orderNoteDelete } from "../record-order/writes.js";
import { orderedShape } from "../record-order/shape.js";
import { noteUndecided } from "../record-order/undecided.js";
import { storesKeys } from "../record-order/makers.js";
import { BOOL, DYN, F64, IrExpr, IrJsOp, IrStmt, IrType, JSVAL, STRING, SrcLoc, isUnitType, shapeHasAccessorSlots } from "../../../ir/nodes.js";
import { lowerObjModelDelete } from "../objmodel/operators.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { bigArith, bigStep } from "../lower-bigint.js";
import { CompoundOp } from "../surfaces/syntax.js";
import { isStdlibMember, stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { sideEffectFreeOptionValue } from "../surfaces/options.js";
import { boundTargetParts } from "../exprs/dispatch.js";
import { lowerAnyIncDec } from "../exprs/unary.js";
import { readableLater } from "../exprs/operand-hold.js";
import { droppableStatic, mayReachGetter } from "../exprs/operands.js";
import { ensureConcatString } from "../exprs/to-string.js";
import { undefToObjectGuard } from "../exprs/undef-guards.js";
import { mayHoldSlotUndef, undefPlusGuard, undefinedAsText } from "../exprs/undef-values.js";
import { runTests } from "../exprs/carried-tests.js";

/** Statement-position `delete` (a process.env key is claimed earlier, by
   * builtins/process-env-write.ts): pure `Record<string, T>` keys → recordKeyDelete (the
   * overflow Map delete), declared OPTIONAL fields → the undefined-arm
   * write (absence IS the undefined arm; divergence 60). Everything else
   * fences with the honest reason — a required field is a struct slot no
   * runtime can remove. */
  export function lowerDeleteStatement(L: Lowerer, expr: ts.DeleteExpression): IrStmt {
    const loc = locOf(expr);
    let target: ts.Expression = expr.expression;
    while (ts.isParenthesizedExpression(target)) target = target.expression;
    if (!ts.isElementAccessExpression(target) && !ts.isPropertyAccessExpression(target)) {
      L.unsupported("SC1090", expr, "'delete' of non-property expressions");
    }
    {
      // Units U3 + U4: delete on a dynamic receiver (om/delete.ts).
      const om = lowerObjModelDelete(L, expr);
      if (om !== null) return { kind: "exprStmt", expr: om, loc };
    }
    const lowerKey = (): IrExpr => {
      if (ts.isPropertyAccessExpression(target)) {
        return { kind: "strLit", value: target.name.text, type: STRING, loc: locOf(target.name) };
      }
      const keyNode = (target as ts.ElementAccessExpression).argumentExpression;
      const key = L.lowerExpr(keyNode);
      if (key.type.kind !== "string") {
        L.unsupported(
          "SC1090",
          keyNode,
          `'delete' with '${L.fmt(key.type)}' keys (index-signature and env keys are strings)`,
        );
      }
      return key;
    };
    const obj0 = L.lowerExpr(target.expression);
    if (obj0.type.kind === "record") {
      const shape = L.shapes.get(obj0.type.shapeId);
      if (shape?.indexValue && shape.fields.length === 0 && !shape.tuple) {
        const key = undefinedAsText(lowerKey(), locOf(expr));
        // GH #101 (SEMANTICS.md S119): ToObject of a receiver holding
        // undefined throws Node's TypeError — after the key evaluated.
        if (mayHoldSlotUndef(obj0) && !droppableStatic(key)) {
          const o = L.declareHiddenLocal("%delobj", obj0.type);
          const k = L.declareHiddenLocal("%delkey", STRING);
          const oRef: IrExpr = { kind: "varRef", localId: o.id, type: obj0.type, loc };
          return {
            kind: "block",
            body: [
              { kind: "varDecl", localId: o.id, init: obj0, loc },
              { kind: "varDecl", localId: k.id, init: key, loc },
              { kind: "recordKeyDelete", obj: undefToObjectGuard(L, oRef, loc), shapeId: obj0.type.shapeId, key: { kind: "varRef", localId: k.id, type: STRING, loc }, loc },
            ],
            loc,
          };
        }
        return { kind: "recordKeyDelete", obj: undefToObjectGuard(L, obj0, loc), shapeId: obj0.type.shapeId, key, loc };
      }
      const obj = undefToObjectGuard(L, obj0, loc);
      if (obj.type.kind !== "record") throw new Error("lowerer bug: delete receiver");
      // `delete r.f` of a declared OPTIONAL field (undefined-armed slot) is
      // the undefined-arm write: a monomorphic shape cannot remove its
      // slot, and absence IS the undefined arm (divergences 37/56), so the
      // observable results — `in` answers false, Object.keys skips it,
      // JSON.stringify drops it — match Node's post-delete answers exactly
      // (divergence 60 documents the delete/`= undefined` collapse).
      // Constant keys only (dot access or a literal bracket); required
      // fields keep the honest fence below.
      const fieldName = ts.isPropertyAccessExpression(target)
        ? target.name.text
        : ts.isStringLiteral(target.argumentExpression)
          ? target.argumentExpression.text
          : null;
      const field = fieldName !== null && !shape?.tuple
        ? shape?.fields.find((f) => f.name === fieldName)
        : undefined;
      if (field) {
        const absent = L.wrappedUndefined(field.type, loc);
        if (absent) {
          const write: IrStmt = { kind: "recordSet", obj, shapeId: obj.type.shapeId, field: field.name, value: absent, delete: true, loc };
          noteUndecided(L, obj.type.shapeId, field.name, loc);
          storesKeys(write, obj.type.shapeId);
          // GH #132: a record keeping its own order drops the key from it.
          if (orderedShape(L, obj.type.shapeId) === null) return write;
          const t = L.declareHiddenLocal("%del", obj.type);
          const read: IrExpr = { kind: "varRef", localId: t.id, type: obj.type, loc };
          return {
            kind: "block",
            body: [
              { kind: "varDecl", localId: t.id, init: obj, loc },
              { ...write, obj: read },
              ...orderNoteDelete(L, read, obj.type.shapeId, field.name, loc),
            ],
            writePrefix: 1,
            loc,
          };
        }
      }
      if (shape?.indexValue) {
        L.unsupported(
          "SC1090",
          expr,
          "'delete' of hybrid index-signature keys (declared struct slots and overflow entries answer differently — model deletable dynamic keys with a pure Record<string, T>)",
        );
      }
      L.unsupported(
        "SC1090",
        expr,
        "'delete' of required record fields (a monomorphic shape cannot remove its slot — only optional fields delete, becoming the undefined arm)",
      );
    }
    L.unsupported(
      "SC1090",
      expr,
      `'delete' on '${L.fmt(obj0.type)}' receivers (process.env keys and pure Record<string, T> keys delete)`,
    );
  }

/** The exact `Object.defineProperty(exports|module.exports, "__esModule",
 * { value: true })` interop stamp (see the no-op lowering above). */
/** A side-effect-free member chain: identifiers, `this`, literals, and
 * property / element reads over those (no calls, no optional chaining).
 * Re-evaluating it reads the same storage again, unless a getter answers
 * a read of it (lowerMemberNullishAssign holds the target's parts then). */
function pureMemberChain(L: Lowerer, e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  if (ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword || ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) return true;
  if (ts.isPropertyAccessExpression(e)) return !e.questionDotToken && noAccessor(L, e) && pureMemberChain(L, e.expression);
  if (ts.isElementAccessExpression(e)) return !e.questionDotToken && pureMemberChain(L, e.expression) && pureMemberChain(L, e.argumentExpression);
  return false;
}

/** The property read is a plain slot: the receiver's shape declares no
 * get/set accessor under that name (an accessor would make the second read
 * of the desugared form observable). */
function noAccessor(L: Lowerer, e: ts.PropertyAccessExpression): boolean {
  const recv = L.mapTypeOf(L.typeOf(e.expression));
  if (recv?.kind !== "record") return recv?.kind !== "object"; // class instances: getters possible
  const shape = L.shapes.get(recv.shapeId);
  return shape !== undefined && !shapeHasAccessorSlots(shape);
}

/** `o.f ??= e` / `o[k] ??= e` in statement position, over a pure member
 * chain (n8n's `foundIssues.parameters ??= {}` and
 * `issues.parameters[name] ??= []`): JS reads the target once and writes
 * only when it is nullish, so the statement is `if (target == null)
 * target = e` with the receiver and key re-read (pure: same storage) and e
 * evaluated only on the write path. Where the target's read may run a
 * getter, the receiver and the key are read into locals first. */
export function lowerMemberNullishAssign(L: Lowerer, expr: ts.BinaryExpression): IrStmt | null {
  const left = expr.left;
  if (!ts.isPropertyAccessExpression(left) && !ts.isElementAccessExpression(left)) return null;
  if (!pureMemberChain(L, left)) return null;
  const read = L.lowerExpr(left);
  if (!mayReachGetter(read)) return nullishMemberWrite(L, expr, left, read);
  const parts: ts.Expression[] = [left.expression];
  if (ts.isElementAccessExpression(left)) parts.push(left.argumentExpression);
  const bound = bindParts(L, parts.filter((p) => bindablePart(L, p, true)), locOf(expr), (_, v) => readableLater(L, v));
  if (bound === null) return nullishMemberWrite(L, expr, left, read);
  try {
    const write = nullishMemberWrite(L, expr, left, L.lowerExpr(left));
    return write === null ? null : { kind: "block", body: [...bound.stmts, write], loc: locOf(expr) };
  } finally {
    for (const n of bound.nodes) boundTargetParts.delete(n);
  }
}

/** lowerMemberNullishAssign's test and write, over the lowered target. */
function nullishMemberWrite(L: Lowerer, expr: ts.BinaryExpression, left: ts.PropertyAccessExpression | ts.ElementAccessExpression, read: IrExpr): IrStmt | null {
  const loc = locOf(expr);
  let cond: IrExpr;
  if (read.type.kind === "union") {
    const def = L.unions.get(read.type.unionId);
    if (!def) return null;
    const tests: IrExpr[] = [];
    def.arms.forEach((arm, tag) => {
      if (isUnitType(arm)) {
        tests.push({ kind: "unionIsTag", unionId: (read.type as IrType & { kind: "union" }).unionId, tag, negated: false, value: read, type: BOOL, loc });
      }
    });
    if (tests.length === 0) {
      if (!mayHoldSlotUndef(read)) return { kind: "block", body: [], loc };
      cond = { kind: "isUndef", operand: read, type: BOOL, loc };
    } else if (tests.length === 1) cond = tests[0]!;
    else return null; // both units: the read would evaluate twice
  } else if (read.type.kind === "dyn" || read.type.kind === "jsval") {
    return null;
  } else {
    // The checker says never nullish; a plain slot can still hold
    // undefined on the WasmGC lanes (S119).
    if (!mayHoldSlotUndef(read)) return { kind: "block", body: [], loc };
    cond = { kind: "isUndef", operand: read, type: BOOL, loc };
  }
  let write: IrStmt;
  if (ts.isElementAccessExpression(left)) {
    write = L.lowerElementWrite(expr);
  } else {
    const target = L.fieldTarget(left);
    if (!target) return null;
    write = L.fieldSetStmt(target, L.lowerExprExpecting(expr.right, target.fieldType), loc, left);
  }
  return { kind: "if", cond, then: [write], else_: null, loc };
}

/** Can evaluating `e` run code that writes a binding (a call, `new`, an
 * assignment, `++`/`--`, `delete`, `await`, `yield`, a tagged template)?
 * Nested function bodies do not run here. Not asked here: a member read a
 * getter answers, and a call in the key. The lowered operands tell both
 * (mayRunCode), and holdWriteOperands asks them. */
export function mayWriteBindings(e: ts.Node): boolean {
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e) || ts.isClassExpression(e)) return false;
  if (
    ts.isCallExpression(e) || ts.isNewExpression(e) || ts.isTaggedTemplateExpression(e) ||
    ts.isDeleteExpression(e) || ts.isAwaitExpression(e) || ts.isYieldExpression(e) ||
    ts.isPrefixUnaryExpression(e) && (e.operator === ts.SyntaxKind.PlusPlusToken || e.operator === ts.SyntaxKind.MinusMinusToken) ||
    ts.isPostfixUnaryExpression(e) ||
    ts.isBinaryExpression(e) && e.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && e.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  ) return true;
  let found = false;
  ts.forEachChild(e, (c) => {
    if (!found && mayWriteBindings(c)) found = true;
  });
  return found;
}

/** A target part that re-reads the same value however the right-hand side
 * runs: `this`, a literal, a `const` binding (or a parameter-free import). */
export function stablePart(L: Lowerer, e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (e.kind === ts.SyntaxKind.ThisKeyword || ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) return true;
  if (!ts.isIdentifier(e)) return false;
  const sym = L.resolveValueSymbol(e);
  const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
  if (!decl) return false;
  if (ts.isVariableDeclaration(decl)) {
    const list = decl.parent;
    return ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.Const) !== 0;
  }
  return ts.isFunctionDeclaration(decl) || ts.isClassDeclaration(decl) || ts.isImportSpecifier(decl) || ts.isNamespaceImport(decl) || ts.isImportClause(decl);
}

/** GH #194: for `recv.f = rhs` / `recv[k] = rhs` (and `??=`) whose rhs may
 * write a binding, the receiver (and key) evaluate into hidden locals
 * first; lowerExpr answers those locals for the part nodes while the
 * statement lowers. Only value-typed parts bind (bindablePart): module
 * objects, process.env and other builtin roots keep their own lowering.
 * A key that binds runs ahead of a receiver left in place, so there any
 * other value binds too (a typed array, an island value), unless reading
 * it later is the same read. Null when nothing needs binding. */
export function bindAssignTargetParts(L: Lowerer, expr: ts.BinaryExpression): { stmts: IrStmt[]; nodes: ts.Node[] } | null {
  const left = expr.left;
  if (!ts.isPropertyAccessExpression(left) && !ts.isElementAccessExpression(left)) return null;
  if (left.questionDotToken) return null;
  if (!mayWriteBindings(expr.right)) return null;
  const receiver = left.expression;
  const key = ts.isElementAccessExpression(left) && bindablePart(L, left.argumentExpression) ? left.argumentExpression : null;
  const always = bindablePart(L, receiver);
  const parts = always || (key !== null && bindablePart(L, receiver, true)) ? [receiver] : [];
  if (key !== null) parts.push(key);
  return bindParts(L, parts, locOf(expr), (p, v) => p === receiver && !always && readableLater(L, v));
}

/** Can a hidden local stand for the target part `e`, and is one needed?
 * `anyValue` takes every kind that is a value of its own. */
function bindablePart(L: Lowerer, e: ts.Expression, anyValue = false): boolean {
  if (stablePart(L, e) || boundTargetParts.has(e)) return false;
  if (L.isProcessEnv(e)) return false;
  const t = L.mapTypeOf(L.typeOf(e));
  if (anyValue && t && ["union", "bytes", "set", "jsval", "bool", "bigint", "symbol"].includes(t.kind)) return true;
  return t !== null && t !== undefined &&
    (t.kind === "record" || t.kind === "object" || t.kind === "array" || t.kind === "map" ||
      t.kind === "string" || t.kind === "f64" || t.kind === "dyn");
}

/** Evaluates `parts` into hidden locals, in order, and has lowerExpr answer
 * those for their nodes until the caller deletes them from
 * boundTargetParts. A part `leave` accepts, given its lowered value, stays
 * in place. Null when no part is bound. */
function bindParts(L: Lowerer, parts: readonly ts.Expression[], loc: SrcLoc, leave: (part: ts.Expression, value: IrExpr) => boolean): { stmts: IrStmt[]; nodes: ts.Node[] } | null {
  const stmts: IrStmt[] = [];
  const bound: [ts.Node, IrExpr][] = [];
  // (The tests of a part left in place run ahead of the parts behind it.)
  let ahead: IrStmt[] = [];
  for (const p of parts) {
    const v = L.lowerExpr(p);
    if (leave(p, v)) {
      ahead.push(...runTests(v));
      continue;
    }
    stmts.push(...ahead);
    ahead = [];
    const t = L.declareHiddenLocal("%asg.part", v.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: v, loc });
    bound.push([p, { kind: "varRef", localId: t.id, type: v.type, loc: v.loc }]);
  }
  // Only once every part is lowered: a key that refuses throws, no caller
  // learns of the receiver's entry then, and one left behind would answer
  // for the receiver in a later pass, whose function has no such local.
  for (const [n, v] of bound) boundTargetParts.set(n, v);
  return bound.length === 0 ? null : { stmts, nodes: bound.map(([n]) => n) };
}

/** True for a statement-position expression whose evaluation cannot be
   * observed once the value is discarded:
   *   - a property/element READ (`?.` included) whose receiver IS a
   *     standard-library global (`Array.toString;`, `Array["toString"];`,
   *     `global.x;`) — builtin globals have no effectful getters, and an
   *     element key must itself be side-effect-free;
   *   - a CALL of a lowered PURE method on `Array.prototype` /
   *     `String.prototype` with side-effect-free arguments
   *     (`Array.prototype.slice(0, 1);` — slice over the shared EMPTY
   *     prototype array/string allocates a copy Node discards too).
   * The receiver must be the GLOBAL itself (name + provenance, via
   * stdlibGlobalNameOf) — user shadows and computed receivers keep their
   * ordinary lowerings and fences. */
  export function droppedPureStdlibStatement(L: Lowerer, expr: ts.Expression): boolean {
    const strip = (e: ts.Expression): ts.Expression => {
      while (ts.isParenthesizedExpression(e)) e = e.expression;
      return e;
    };
    if (ts.isCallExpression(expr)) {
      const callee = strip(expr.expression);
      if (!ts.isPropertyAccessExpression(callee)) return false;
      if (!PURE_PROTOTYPE_METHODS.has(callee.name.text)) return false;
      const proto = strip(callee.expression);
      if (!ts.isPropertyAccessExpression(proto) || proto.name.text !== "prototype") return false;
      if (!isStdlibMember(L, proto) || !isStdlibMember(L, callee)) return false;
      const root = stdlibGlobalNameOf(L, strip(proto.expression));
      if (root !== "Array" && root !== "String") return false;
      return expr.arguments.every((a) => sideEffectFreeOptionValue(a));
    }
    if (ts.isPropertyAccessExpression(expr)) {
      return stdlibGlobalNameOf(L, strip(expr.expression)) !== null;
    }
    if (ts.isElementAccessExpression(expr)) {
      return (
        stdlibGlobalNameOf(L, strip(expr.expression)) !== null &&
        sideEffectFreeOptionValue(expr.argumentExpression)
      );
    }
    return false;
  }

/** The prototype-receiver methods the discard rule accepts: each is pure
   * (no receiver mutation, no user code — a fresh value from an empty
   * receiver) at every arity the lib declares. */
  const PURE_PROTOTYPE_METHODS: ReadonlySet<string> = new Set(["slice", "concat", "indexOf", "includes", "toString", "valueOf"]);

/** The shared tail of statement-position `x++` / `x--` over a resolved
   * variable/global target (pre/post is unobservable there): the
   * `x = x ± 1` desugar, serving the bare-identifier form and the
   * namespace-qualified spelling (`N.x++`). */
  export function lowerIncDecToTarget(L: Lowerer, expr: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    target: { id: string; type: IrType },): IrStmt {
    const loc = locOf(expr);
    const op = expr.operator === ts.SyntaxKind.PlusPlusToken ? "+" : "-";
    const readTarget: IrExpr = { kind: "varRef", localId: target.id, type: target.type, loc };
    // JS any-origin targets: check the read to number, convert the
    // result back into the dyn slot (the compound-assign stance).
    const dynTarget = target.type.kind === "dyn" && isJsSourceFile(expr.getSourceFile());
    if (target.type.kind === "bigint") {
      return { kind: "assign", localId: target.id, value: bigStep(L, op, readTarget, loc), loc };
    }
    if ((target.type.kind === "dyn" || target.type.kind === "jsval") && !isJsSourceFile(expr.getSourceFile())) {
      // An 'any' variable in a TypeScript source: Node's ToNumeric update
      // (exprs/unary.ts lowerAnyIncDec), the value discarded.
      return { kind: "exprStmt", expr: lowerAnyIncDec(L, expr, target, true), loc };
    }
    if (target.type.kind !== "f64" && !dynTarget) {
      L.unsupported("SC1090", expr.operand, "increment/decrement of non-number targets");
    }
    const computed: IrExpr = {
      kind: "bin",
      op,
      left: dynTarget ? { kind: "dynCheck", value: readTarget, type: F64, loc } : readTarget,
      right: { kind: "numLit", value: 1, type: F64, loc },
      type: F64,
      loc,
    };
    const value: IrExpr = dynTarget ? { kind: "dynFrom", value: computed, type: DYN, loc } : computed;
    return { kind: "assign", localId: target.id, value, loc };
  }

/** The shared tail of `x op= e` over a resolved variable/global target —
   * desugared to `x = x op e` (x read before e, like JS). Serves the bare-
   * identifier form and the namespace-qualified spelling (`N.x += v`),
   * whose target is the member's module global. */
  export function lowerCompoundToTarget(L: Lowerer, expr: ts.BinaryExpression, compound: CompoundOp,
    target: { id: string; type: IrType },): IrStmt {
    const loc = locOf(expr);
    const read: IrExpr = { kind: "varRef", localId: target.id, type: target.type, loc: locOf(expr.left) };
    const rhs = L.lowerExpr(expr.right);
    let value: IrExpr;
    if (target.type.kind === "jsval" || rhs.type.kind === "jsval") {
      const JS_COMPOUND: Record<string, IrJsOp> = { "+": "add", "-": "sub", "*": "mul", "/": "div", "%": "mod", "**": "pow" };
      const jop = JS_COMPOUND[compound];
      if (jop === undefined) L.unsupported("SC1043", expr);
      const wrapped: IrExpr = {
        kind: "jsOp", op: jop,
        args: [L.jsvalIn(read, expr.left), L.jsvalIn(rhs, expr.right)],
        type: JSVAL, loc,
      };
      value = L.coerceInto(expr, wrapped, target.type);
    } else if (compound === "+" && target.type.kind === "string") {
      value = undefPlusGuard(L, read, rhs, loc, (l, r) => ({ kind: "strConcat", left: l, right: ensureConcatString(L, r, expr.right), type: STRING, loc }));
    } else if (target.type.kind === "f64" && rhs.type.kind === "f64") {
      value = { kind: "bin", op: compound, left: read, right: rhs, type: F64, loc };
    } else if (target.type.kind === "bigint" && rhs.type.kind === "bigint" && bigArith(compound, read, rhs, loc) !== null) {
      value = bigArith(compound, read, rhs, loc)!;
    } else if (compound === "+" && target.type.kind === "dyn" && rhs.type.kind === "string" && isJsSourceFile(expr.getSourceFile())) {
      // A JS any-origin target `+=` a string: the binary operator's
      // string-context rule — String(target) (`+`'s default hint), then
      // the concatenation, back into the dyn slot (drizzle's sql tag:
      // `let text = strings[0]; text += "$" + n + strings[i + 1]`).
      const concat: IrExpr = { kind: "strConcat", left: { kind: "toString", operand: read, hint: "default", type: STRING, loc }, right: rhs, type: STRING, loc };
      value = { kind: "dynFrom", value: concat, type: DYN, loc };
    } else if (
      (target.type.kind === "dyn" || rhs.type.kind === "dyn") &&
      (target.type.kind === "dyn" || target.type.kind === "f64") &&
      (rhs.type.kind === "dyn" || rhs.type.kind === "f64") &&
      isJsSourceFile(expr.getSourceFile())
    ) {
      // JS any-origin operands: check to number and compute natively
      // (the binary-operator stance) — the dyn target takes the result
      // back through the usual dyn conversion.
      const checkNum = (e: IrExpr): IrExpr =>
        e.type.kind === "dyn" ? { kind: "dynCheck", value: e, type: F64, loc: e.loc } : e;
      const computed: IrExpr = { kind: "bin", op: compound, left: checkNum(read), right: checkNum(rhs), type: F64, loc };
      value = target.type.kind === "dyn" ? { kind: "dynFrom", value: computed, type: DYN, loc } : computed;
    } else {
      L.unsupported("SC1043", expr);
    }
    return { kind: "assign", localId: target.id, value, loc };
  }
