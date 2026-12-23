/* The expression dispatch's entry: lowerExpr (the recursion-depth guard,
 * module TDZ checks and captured assignment values around
 * lowerExprInner) and the small predicates and leaf lowerings only the
 * dispatch (exprs/expr-inner.ts and its expr-*.ts lowerers) calls. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ModuleTdz } from "../module-tdz.js";
import { BOOL, F64, IrExpr, IrFunction, STRING, SrcLoc, funcOf } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { stubExprFence, stubMissingExport, stubTouchCheck } from "../stub-builtins.js";
import { lowerStreamProperty } from "../stream/properties.js";
import { streamSidesOf } from "../stream/shared.js";
import { captureValue } from "./assign-capture.js";
import { lowerExprInner } from "./expr-inner.js";
import { privateReceiverGuard } from "./private-dyn.js";
import { asDynOperand } from "./unary.js";
import { undefinedAsText } from "./undef-values.js";
import { noteReturnedNull } from "../thenables/void-reads.js";

/** GH #194: target-part nodes pre-evaluated into hidden locals while an
 * assignment statement lowers (bindAssignTargetParts, stmts/expr-statement-helpers.ts). */
export const boundTargetParts = new Map<ts.Node, IrExpr>();

/** Expression lowering recurses once per operand nesting level (plus the
 * recursive locOf/API walks riding each level), so a pathologically deep
 * expression — a ~3000-term left-nested binary chain (the
 * binderBinaryExpressionStress corpus pair) — overflows the JS stack as an
 * ICE. Real programs sit orders of magnitude below this floor; past it, the
 * honest answer is a named fence, not a crash. The threshold leaves ample
 * stack headroom for the fence itself: rendering the diagnostic walks the
 * node's PARENT chain (the remote layer's recursive getSourceFile), which
 * costs roughly one frame per nesting level on top of the lowering's own. */
const LOWER_EXPR_MAX_DEPTH = 200;

let lowerExprDepth = 0;

/** True when a property access names an ABSTRACT property declaration
 * (`abstract p: number` — a PropertyDeclaration, not an accessor): the
 * named-fence test for reads/writes through abstract-typed receivers. */
export function abstractPropertyDeclOf(L: Lowerer, expr: ts.PropertyAccessExpression): boolean {
  const sym = L.checker.getSymbolAtLocation(expr.name);
  if (!sym) return false;
  return L.checker
    .declarationsOf(sym)
    .some(
      (d) =>
        ts.isPropertyDeclaration(d) &&
        ts.getModifiers(d)?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) === true,
    );
}

export function lowerExpr(L: Lowerer, expr: ts.Expression): IrExpr {
    // GH #194: an assignment target's receiver/key evaluated once, ahead of
    // the right-hand side (stmts/expr-statement-helpers.ts bindAssignTargetParts).
    const bound = boundTargetParts.get(expr);
    if (bound !== undefined) return { ...bound };
    const captured = captureValue(L, expr, () => lowerExpr(L, expr));
    if (captured !== undefined) return captured;
    if (lowerExprDepth >= LOWER_EXPR_MAX_DEPTH) {
      L.unsupported("SC1090", expr, `expressions nested deeper than ${LOWER_EXPR_MAX_DEPTH} levels`);
    }
    lowerExprDepth++;
    try {
      // R2 (SEMANTICS.md S129): an expression that evaluates a stub
      // builtin binding first stops here, before any lowering path reads
      // the binding's declared type; and an expression whose lowering
      // poisoned on stub touches alone becomes the touch's run-time fence
      // when its own type maps (stubExprFence).
      // `typeof` of an export the stub module does not have in Node
      // (`const { SourceTextModule } = require("vm")`, feature detection):
      // Node's "undefined", whatever @types/node declares.
      if (ts.isTypeOfExpression(expr) && stubMissingExport(L, expr.expression)) {
        return { kind: "strLit", value: "undefined", type: STRING, loc: locOf(expr) };
      }
      const stubDiagsBefore = L.diags.length;
      let out: IrExpr;
      try {
        stubTouchCheck(L, expr);
        const tdz = L.moduleTdz;
        out = tdz !== null && tdz.occByFile.size > 0 ? guardModuleTdz(L, tdz, expr, lowerExprInner(L, expr)) : lowerExprInner(L, expr);
      } catch (e) {
        const fenced = stubExprFence(L, expr, e, stubDiagsBefore);
        if (fenced !== null) return fenced;
        throw e;
      }
      noteReturnedNull(L, expr, out);
      // The receiver of a private member access, holding a dynamic value:
      // the instance the access needs, its brand checked (private-dyn.ts).
      out = privateReceiverGuard(L, expr, out);
      // One world in JavaScript sources (U1b): an island-typed expression
      // IS the $dyn value (one representation, the retype is free), and a
      // JS source's operations on it take the checked-dynamic arms — the
      // JS lane's own JS-exact semantics, V8's error texts included.
      // Storage stays the island type (coerceInto's jsMarshal(dyn) is the
      // same retype back), so a value crossing into TypeScript is the
      // same object, never a copy.
      if (out.type.kind === "jsval" && L.sharedDynamic && !L.engine && isJsSourceFile(expr.getSourceFile())) return asDynOperand(out);
      return out;
    } finally {
      lowerExprDepth--;
    }
  }

/** Module-TDZ guard (module-tdz.ts): whatever a guarded source read
 * lowered to — a global read the IR pass guards, or a FOLDED/ALIASED form
 * with no global read left (`late === undefined`, `void late`, `typeof
 * late`, `Alias.scale` through a class alias, `new C`) — the lowered
 * expression owes one check per binding read inside it that left no
 * access behind; the check runs before the expression. `x instanceof C`
 * evaluates `x` first: exact only when `x` cannot have effects, anything
 * else refuses by name. */
function guardModuleTdz(L: Lowerer, tdz: ModuleTdz, expr: ts.Expression, lowered: IrExpr): IrExpr {
  // A unit literal is a pseudo-value its PARENT coerces by kind (the
  // unionWrap of `undefined`): leave the debt to the parent's hook, which
  // sees the same deficit (the statement hook is the backstop).
  if (lowered.kind === "unitLit") return lowered;
  const owed = tdz.owedChecks(expr, lowered);
  if (owed === null) return lowered;
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) {
    let left: ts.Expression = expr.left;
    while (ts.isParenthesizedExpression(left)) left = left.expression;
    let right: ts.Expression = expr.right;
    while (ts.isParenthesizedExpression(right)) right = right.expression;
    if (ts.isIdentifier(right) && tdz.guardedRef(L, right) !== null && !ts.isIdentifier(left) && left.kind !== ts.SyntaxKind.ThisKeyword) {
      L.unsupported(
        "SC1090",
        expr,
        `'instanceof ${right.getText()}' with an effectful left operand where '${right.getText()}' may still be uninitialized (bind the left operand to a const first)`,
      );
    }
  }
  const loc = locOf(expr);
  return { kind: "seqExpr", stmts: owed, result: lowered, type: lowered.type, loc };
}

/** Object statics that list, copy, describe, freeze or read the
 * prototype of their argument (units U3 + U4: stopped over globalThis). */
export const GLOBAL_REFLECT_STATICS = new Set([
  "assign", "keys", "values", "entries", "getOwnPropertyNames", "getOwnPropertySymbols",
  "getOwnPropertyDescriptor", "getOwnPropertyDescriptors", "getPrototypeOf", "freeze", "seal",
  "preventExtensions", "isFrozen", "isSealed", "isExtensible",
]);

/** True when `paren` (through further parentheses) is the receiver of a
 * member/element write: an assignment or compound-assignment target,
 * `++`/`--`, or `delete`. */
export function parenIsWriteReceiver(paren: ts.Expression): boolean {
  let n: ts.Node = paren;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const access = n.parent;
  if (!(ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access)) || access.expression !== n) return false;
  let target: ts.Node = access;
  while (ts.isParenthesizedExpression(target.parent)) target = target.parent;
  const p = target.parent;
  if (ts.isBinaryExpression(p) && p.left === target) {
    const k = p.operatorToken.kind;
    return k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
  }
  if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
    (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) return true;
  return ts.isDeleteExpression(p);
}

/** Is `expr` an argument of a call resolving to a standard-library
 * declaration (the one-world lanes' static-literal rule)? */
export function stdlibAnyArgument(L: Lowerer, expr: ts.Expression): boolean {
  let n: ts.Node = expr;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const p = n.parent;
  if (!(ts.isCallExpression(p) || ts.isNewExpression(p)) || !p.arguments?.includes(n as ts.Expression)) return false;
  const sig = L.checker.getResolvedSignature(p);
  const decl = sig ? L.checker.signatureDeclaration(sig) : undefined;
  return decl !== undefined && L.isStdlibFile(decl.getSourceFile());
}

/** GH #132: a record field write that keeps the record's own-key order
 * Node's (record-order/writes.ts) — the write itself, preceded by the order note
 * when the field is optional on an ordered shape. `receiverGuard` wraps it
 * in Unit U's undefined-receiver throw (the dot spelling's). */
/** GH #245: the names an Error-family constructor answers `in` for
 * through its own statics or its prototype chain (Function.prototype,
 * Object.prototype) beyond the five own data keys the lowering answers. */
export const ERR_CTOR_CHAIN_KEYS = new Set([
  "prepareStackTrace", "isError",
  "arguments", "caller", "constructor", "apply", "bind", "call", "toString",
  "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
  "isPrototypeOf", "propertyIsEnumerable", "valueOf", "__proto__", "toLocaleString",
]);

/** Stream-rooted receivers' property surface (readableEnded, destroyed,
 * ...): the receiver's mapped class dispatches into stream/properties.ts.
 * Null off the stream hierarchy or for names the spoke does not own. */
export function lowerStreamObjectProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  if (expr.questionDotToken && !L.chainHandled.has(expr)) return null;
  const recvT = L.mapTypeOf(L.typeOf(expr.expression));
  if (recvT?.kind !== "object") return null;
  const info = L.classes.get(recvT.className);
  if (!info || streamSidesOf(L, info) === null) return null;
  return lowerStreamProperty(L, expr, info);
}

/** The primitive-constructor closure (`String`/`Number`/`Boolean` as a
 * VALUE): interns one synthesized module function per constructor —
 * `%builtin.String` et al. — and returns the zero-capture closure over it.
 * The body IS the string-coercion the type mapping promised
 * (`(value: string) => primitive`): String is identity, Number the ECMA
 * StringToNumber (num.fromString — the same runtime call the direct
 * `Number(s)` lowering emits), Boolean the emptiness test. Interning makes
 * every reference the SAME immortal closure, so `opt.type === String`
 * compares like JS function identity. */
export function primitiveCtorClosure(
  L: Lowerer,
  name: "String" | "Number" | "Boolean",
  loc: SrcLoc,
): IrExpr {
  const ret = name === "String" ? STRING : name === "Number" ? F64 : BOOL;
  const fnT = funcOf([STRING], ret);
  let fnName = L.primitiveCtorFns.get(name);
  if (!fnName) {
    fnName = `%builtin.${name}`;
    L.primitiveCtorFns.set(name, fnName);
    const s: IrExpr = { kind: "varRef", localId: "v.0", type: STRING, loc };
    const value: IrExpr =
      name === "String"
        ? undefinedAsText(s, loc)
        : name === "Number"
          ? { kind: "libCall", fn: "num.fromString", args: [s], type: F64, loc }
          : { kind: "strEq", negated: true, left: s, right: { kind: "strLit", value: "", type: STRING, loc }, type: BOOL, loc };
    const fn: IrFunction = {
      name: fnName,
      params: [{ localId: "v.0", name: "value", type: STRING }],
      returnType: ret,
      locals: [{ id: "v.0", name: "value", type: STRING, mutable: false }],
      body: [{ kind: "return", value, loc }],
      loc,
    };
    L.liftedFns.push(fn);
  }
  return { kind: "closure", fnName, captures: [], type: fnT, loc };
}
