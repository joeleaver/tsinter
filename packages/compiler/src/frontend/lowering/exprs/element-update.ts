/* Updates of an element in place (GH #726): `a[i] op= v` for the twelve
 * arithmetic and bitwise operators, `a[i] &&= v` / `||= v` / `??= v`, and
 * `a[i]++` / `--a[i]`, in statement and value position.
 *
 * One lowering, in Node's order:
 *   1. the receiver `a`, then the raw key `i`, evaluate once — each into a
 *      hidden local through GH #194's boundTargetParts, so every later
 *      lowering of those nodes (the read, the write, their fences) answers
 *      the local. A part stays unbound only when reading it again is the
 *      same read (stablePart, or a plain identifier nothing in the update
 *      can reassign, over a receiver whose element read runs no user code);
 *   2. the ordinary element read `a[i]` (lowerElementAccess, every receiver
 *      kind) into `%old`;
 *   3. the new value: the binary operator over (`%old`, right side) through
 *      lowerBinaryValues; ToNumeric(`%old`) ± 1; or, for the logical three,
 *      the right side only where the short-circuit does not hold — no write
 *      otherwise;
 *   4. the ordinary element write (lowerElementWriteAt) of that value,
 *      bound to the node the write stores, so the slot's own coercion (union
 *      wraps, a typed array's ToNumber/wrap, dynamic boxing, record keys)
 *      applies unchanged.
 * The key is bound RAW: the read and the write each convert it to a
 * property key, as Node does (an object key's toString runs twice). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { bigArith, bigLitOf } from "../lower-bigint.js";
import { mayWriteBindings, stablePart } from "../stmts/expr-statement-helpers.js";
import { requireSeqExprBody } from "./assign-capture.js";
import { lowerBinaryValues } from "./binary.js";
import { boundTargetParts } from "./dispatch.js";
import { readableLater } from "./operand-hold.js";
import { programSpellsGetter } from "./operands.js";
import { lowerElementWriteAt } from "./element-write.js";
import { anyIncDecSteps, asDynOperand } from "./unary.js";
import { isUndefExpr, mayHoldSlotUndef, toNumberCanon } from "./undef-values.js";

/** A compound assignment operator's binary twin (`+=` → `+`). */
export const BINARY_TWIN: Partial<Record<ts.SyntaxKind, ts.SyntaxKind>> = {
  [ts.SyntaxKind.PlusEqualsToken]: ts.SyntaxKind.PlusToken,
  [ts.SyntaxKind.MinusEqualsToken]: ts.SyntaxKind.MinusToken,
  [ts.SyntaxKind.AsteriskEqualsToken]: ts.SyntaxKind.AsteriskToken,
  [ts.SyntaxKind.SlashEqualsToken]: ts.SyntaxKind.SlashToken,
  [ts.SyntaxKind.PercentEqualsToken]: ts.SyntaxKind.PercentToken,
  [ts.SyntaxKind.AsteriskAsteriskEqualsToken]: ts.SyntaxKind.AsteriskAsteriskToken,
  [ts.SyntaxKind.LessThanLessThanEqualsToken]: ts.SyntaxKind.LessThanLessThanToken,
  [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken]: ts.SyntaxKind.GreaterThanGreaterThanToken,
  [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken]: ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  [ts.SyntaxKind.AmpersandEqualsToken]: ts.SyntaxKind.AmpersandToken,
  [ts.SyntaxKind.BarEqualsToken]: ts.SyntaxKind.BarToken,
  [ts.SyntaxKind.CaretEqualsToken]: ts.SyntaxKind.CaretToken,
};

export const LOGICAL: Partial<Record<ts.SyntaxKind, "&&" | "||" | "??">> = {
  [ts.SyntaxKind.AmpersandAmpersandEqualsToken]: "&&",
  [ts.SyntaxKind.BarBarEqualsToken]: "||",
  [ts.SyntaxKind.QuestionQuestionEqualsToken]: "??",
};

export type ElementUpdateNode = ts.BinaryExpression | ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;

function unparen(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** The element `a[i]` an update writes, or null when `node` is not an
 * update of an element (operator and target both checked). */
export function elementUpdateTarget(node: ts.Expression): ts.ElementAccessExpression | null {
  let target: ts.Expression;
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (BINARY_TWIN[op] === undefined && LOGICAL[op] === undefined) return null;
    target = node.left;
  } else if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    if (node.operator !== ts.SyntaxKind.PlusPlusToken && node.operator !== ts.SyntaxKind.MinusMinusToken) return null;
    target = node.operand;
  } else {
    return null;
  }
  target = unparen(target);
  return ts.isElementAccessExpression(target) && !target.questionDotToken ? target : null;
}

/** The update in statement position. */
export function lowerElementUpdateStmt(L: Lowerer, node: ElementUpdateNode): IrStmt {
  const out = lowerElementUpdate(L, node, false);
  return { kind: "block", body: out.stmts, loc: locOf(node) };
}

/** The update in value position: Node's value of the expression — the new
 * value (compound, prefix), ToNumeric of the old one (postfix), or for the
 * logical three the right side's value when it was written, the old value
 * when it was not. */
export function lowerElementUpdateValue(L: Lowerer, node: ElementUpdateNode): IrExpr {
  const loc = locOf(node);
  const out = lowerElementUpdate(L, node, true);
  const body: IrStmt = { kind: "block", body: out.stmts, loc };
  requireSeqExprBody(L, node, body);
  const value = out.value!;
  return { kind: "seqExpr", stmts: [body], result: value, type: value.type, loc };
}

function lowerElementUpdate(L: Lowerer, node: ElementUpdateNode, wantValue: boolean): { stmts: IrStmt[]; value: IrExpr | null } {
  const target = elementUpdateTarget(node);
  if (target === null) throw new Error("lowerElementUpdate: not an element update");
  const loc = locOf(node);
  const right = ts.isBinaryExpression(node) ? node.right : null;
  const stmts: IrStmt[] = [];
  const bound: ts.Node[] = [];
  const local = (name: string, init: IrExpr): IrExpr => {
    const t = L.declareHiddenLocal(name, init.type);
    stmts.push({ kind: "varDecl", localId: t.id, init, loc });
    return { kind: "varRef", localId: t.id, type: init.type, loc };
  };
  const bind = (n: ts.Node, v: IrExpr): void => {
    boundTargetParts.set(n, v);
    bound.push(n);
  };
  try {
    // 1. The receiver, then the raw key — once each.
    const recvKind = L.mapTypeOf(L.typeOf(target.expression))?.kind;
    const operands = right === null ? [target.argumentExpression] : [target.argumentExpression, right];
    const quiet = !operands.some(mayWriteBindings) && (recvKind === "array" || recvKind === "bytes");
    const getter = quiet && programSpellsGetter() && operands.some(readsMember);
    for (const part of [target.expression, target.argumentExpression]) {
      if (!needsBinding(L, part, quiet && !getter)) continue;
      // Only a getter could write the identifier: one nothing writes stays.
      if (getter && ts.isIdentifier(unparen(part)) && readableLater(L, L.lowerExpr(part))) continue;
      const kind = L.mapTypeOf(L.typeOf(part))?.kind;
      if (kind === undefined || !BINDABLE.has(kind)) {
        L.unsupported("SC1090", part, "an element update (a[i] op= v, a[i]++) whose receiver or key cannot be evaluated once here — bind it to a const first");
      }
      const v = L.lowerExpr(part);
      if (isUnitType(v.type) || v.type.kind === "void") {
        L.unsupported("SC1090", part, "an element update (a[i] op= v, a[i]++) whose receiver or key cannot be evaluated once here — bind it to a const first");
      }
      bind(part, local("%upd.part", v));
    }
    // 2. The read.
    const old = local("%upd.old", L.lowerExpr(target));
    // 3 and 4: the new value and the write.
    const write = (valueNode: ts.Expression, value: IrExpr, sure: boolean): IrStmt => {
      bind(valueNode, value);
      const stmt = lowerElementWriteAt(L, { left: target, right: valueNode, at: node });
      // A byte array's store can't see what the hidden local holds (GH #934).
      if (sure && stmt.kind === "bytesSet") stmt.sure = true;
      return stmt;
    };
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      const logical = LOGICAL[op];
      if (logical !== undefined) {
        const cond = logical === "??" ? nullishCond(L, old, node, loc) : L.ensureBool(old, target);
        const test: IrExpr = logical === "||" ? { kind: "unary", op: "!", operand: cond, type: BOOL, loc } : cond;
        // `(o[k] ??= []).push(k)`: the checker types the value without the
        // unit arms — Node's value is the old one when it was not nullish.
        const narrowed = wantValue && logical === "??" ? nullishNarrowed(L, old.type, node) : null;
        const rhs = L.lowerExprExpecting(node.right, narrowed ?? old.type);
        const r = L.declareHiddenLocal("%upd.rhs", rhs.type);
        const rRef: IrExpr = { kind: "varRef", localId: r.id, type: rhs.type, loc };
        const branch: IrStmt[] = [{ kind: "varDecl", localId: r.id, init: rhs, loc }, write(node.right, rRef, rhs.kind === "numLit")];
        if (!wantValue) {
          stmts.push({ kind: "if", cond: test, then: branch, else_: null, loc });
          return { stmts, value: null };
        }
        const expected = narrowed ?? old.type;
        if (!typeEquals(rhs.type, expected)) {
          L.unsupported("SC1090", node, `'${ts.tokenToString(op)}' on an element as an expression where the right side's '${L.fmt(rhs.type)}' differs from the element's '${L.fmt(expected)}' — write it as a statement`);
        }
        if (narrowed !== null) {
          // Written: the right side's value; kept: the old value narrowed
          // to that arm (not nullish, so the checker's type is the arm).
          stmts.push({ kind: "if", cond: test, then: branch, else_: null, loc });
          const ut = old.type as IrType & { kind: "union" };
          const kept: IrExpr = { kind: "unionNarrow", unionId: ut.unionId, tag: L.armTag(ut.unionId, narrowed), value: old, type: narrowed, loc };
          return { stmts, value: { kind: "ternary", cond: test, then: rRef, else_: kept, type: narrowed, loc } };
        }
        const res = L.declareHiddenMutableLocal("%upd.res", old.type);
        stmts.push({ kind: "varDecl", localId: res.id, init: old, loc });
        branch.push({ kind: "assign", localId: res.id, value: rRef, loc });
        stmts.push({ kind: "if", cond: test, then: branch, else_: null, loc });
        return { stmts, value: { kind: "varRef", localId: res.id, type: old.type, loc } };
      }
      const twin = BINARY_TWIN[op]!;
      const rhs = L.lowerExpr(node.right);
      const next = local("%upd.new", lowerBinaryValues(L, node, twin, loc, old, rhs));
      stmts.push(write(node, next, !readsElement(rhs)));
      return { stmts, value: next };
    }
    // ++ / --
    const plus = node.operator === ts.SyntaxKind.PlusPlusToken;
    const prefix = ts.isPrefixUnaryExpression(node);
    let oldNum: IrExpr;
    let next: IrExpr;
    if (old.type.kind === "bigint") {
      oldNum = old;
      next = local("%upd.new", bigArith(plus ? "+" : "-", old, bigLitOf(1n, loc), loc)!);
    } else if ((old.type.kind === "dyn" || old.type.kind === "jsval") && !isJsSourceFile(node.getSourceFile())) {
      const step = anyIncDecSteps(L, node, old, plus);
      stmts.push(...step.stmts);
      oldNum = step.old;
      next = step.next;
    } else if (old.type.kind === "f64" || (old.type.kind === "dyn" && isJsSourceFile(node.getSourceFile()))) {
      // A JavaScript source's checked-dynamic element: the number validates
      // out (SEMANTICS.md S009's stance, as `obj.f++` on a dyn field).
      const num: IrExpr = old.type.kind === "dyn" ? { kind: "dynCheck", value: old, type: F64, loc } : toNumberCanon(L, old);
      oldNum = local("%upd.num", num);
      next = local("%upd.new", { kind: "bin", op: plus ? "+" : "-", left: oldNum, right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc });
    } else {
      L.unsupported("SC1043", node);
    }
    stmts.push(write(node, next, true));
    return { stmts, value: prefix ? next : oldNum };
  } finally {
    for (const n of bound) boundTargetParts.delete(n);
  }
}

/** Is an element of a number[], which may be empty, an operand of `e`? */
function readsElement(e: IrExpr): boolean {
  if (e.kind === "bin") return readsElement(e.left) || readsElement(e.right);
  if (e.kind === "unary") return readsElement(e.operand);
  return e.kind === "arrayGet";
}

/** Receiver and key representations a hidden local can hold as the part's
 * own value (module objects, process.env and other builtin roots keep their
 * own lowering and are never bound). */
const BINDABLE = new Set<IrType["kind"]>(["record", "object", "array", "map", "string", "f64", "dyn", "bytes", "bigint", "union", "jsval", "bool", "symbol"]);

/** Must `part` be evaluated into a hidden local? Not when reading it again
 * is the same read: a literal, `this`, a `const`, a part already bound by
 * the statement (GH #194), process.env, or — when `quietIdent` — a plain
 * identifier nothing in the update can reassign. */
function needsBinding(L: Lowerer, part: ts.Expression, quietIdent: boolean): boolean {
  if (stablePart(L, part) || boundTargetParts.has(part) || L.isProcessEnv(part)) return false;
  if (quietIdent && ts.isIdentifier(unparen(part))) return false;
  return true;
}

/** Does `e` read a member (`.k`, `[k]`, a spread) outside the functions it
 * makes? In a program with a getter, any such read may run one: the parts
 * are bound before the right side lowers, so none is told from another
 * here, and a local that was not needed changes nothing. */
function readsMember(e: ts.Node): boolean {
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e) || ts.isClassExpression(e)) return false;
  if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isSpreadAssignment(e) || ts.isSpreadElement(e)) return true;
  let found = false;
  ts.forEachChild(e, (c) => {
    if (!found && readsMember(c)) found = true;
  });
  return found;
}

/** The value type of `a[i] ??= e` when the checker drops the element's
 * unit arms from it: an arm of the element's union. Null when the value
 * keeps the element's own type. */
function nullishNarrowed(L: Lowerer, oldType: IrType, node: ts.Expression): IrType | null {
  if (oldType.kind !== "union") return null;
  const whole = L.mapTypeOf(L.typeOf(node));
  if (whole === null || whole === undefined || typeEquals(whole, oldType)) return null;
  if (L.armTag(oldType.unionId, whole) >= 0) return whole;
  L.unsupported("SC1090", node, `'??=' on an element as an expression whose value is '${L.fmt(whole)}' while the element is '${L.fmt(oldType)}' — write it as a statement`);
}

/** `v == null` over the element's old value (a hidden local): the test
 * under which `a[i] ??= e` writes. */
function nullishCond(L: Lowerer, old: IrExpr, node: ts.Expression, loc: IrExpr["loc"]): IrExpr {
  let v = old;
  if (L.sharedDynamic) v = asDynOperand(v);
  if (isUnitType(v.type)) return { kind: "boolLit", value: true, type: BOOL, loc };
  if (v.type.kind === "dyn") return { kind: "dynTest", test: "nullish", value: v, type: BOOL, loc };
  if (v.type.kind === "union") {
    const ut = v.type;
    const def = L.unions.get(ut.unionId);
    if (!def) L.badType(node, L.typeOf(node));
    const tags = def.arms.flatMap((a, i) => (isUnitType(a) ? [i] : []));
    const tests: IrExpr[] = tags.map((tag) => ({ kind: "unionIsTag", unionId: ut.unionId, tag, negated: false, value: v, type: BOOL, loc }));
    // Unit U (S119): no undefined arm — undefined is the reserved tag.
    if (!def.arms.some((a) => a.kind === "undefinedT")) tests.unshift(isUndefExpr(v, false, loc));
    if (tests.length === 0) return { kind: "boolLit", value: false, type: BOOL, loc };
    return tests.reduce((acc, t) => ({ kind: "logical", op: "||", left: acc, right: t, type: BOOL, loc }));
  }
  if (v.type.kind === "jsval") {
    L.unsupported("SC1090", node, "'??=' on an element of an island value outside the one-world lanes");
  }
  // A plain slot can still hold its undefined on the WasmGC lanes (S119).
  return mayHoldSlotUndef(v) ? isUndefExpr(v, false, loc) : { kind: "boolLit", value: false, type: BOOL, loc };
}
